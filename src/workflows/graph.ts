import {
	END,
	MemorySaver,
	START,
	StateGraph,
	type BaseCheckpointSaver,
	type LangGraphRunnableConfig,
} from "@langchain/langgraph";
import type { TavilySearch } from "@langchain/tavily";
import {
	createAnalystNode,
	createAnalystRepairNode,
} from "@src/agents/analyst/node.js";
import type { AnalystReportData } from "@src/agents/analyst/schema.js";
import { createDebateNode } from "@src/agents/debate/node.js";
import type { DebateData } from "@src/agents/debate/schema.js";
import { createDecisionNode } from "@src/agents/decision/node.js";
import type { DecisionData } from "@src/agents/decision/schema.js";
import { createFinancialsNode } from "@src/agents/financials/node.js";
import type { FinancialsData } from "@src/agents/financials/schema.js";
import { createMarketNode } from "@src/agents/market/node.js";
import type { MarketData } from "@src/agents/market/schema.js";
import { createSentimentNode } from "@src/agents/sentiment/node.js";
import type { SentimentResearchData } from "@src/agents/sentiment/schema.js";
import { createSummaryNode } from "@src/agents/summary/node.js";
import type { SummaryData } from "@src/agents/summary/schema.js";
import { createTickerValidationNode } from "@src/agents/ticker/node.js";
import { createValidationNode } from "@src/agents/validation/node.js";
import { errorMessage } from "@src/utils/errors.js";
import {
	type LogFields,
	type RunLogger,
	silentLogger,
} from "@src/utils/logger.js";
import type { GraphState } from "@src/workflows/state.js";
import { WorkflowState } from "@src/workflows/state.js";
import type { AgentTypeConfig, ReactAgent } from "langchain";

/** Human-readable names for the step ids that still go into every log field. */
const STEP_LABELS: Record<string, string> = {
	tickerCheck: "Ticker validation",
	financialsAgent: "Financials research",
	analystAgent: "Analyst research",
	sentimentAgent: "Sentiment research",
	marketAgent: "Market research",
	dataValidation: "Artifact validation",
	analystRepair: "Analyst repair",
	debateAgent: "Bull/bear debate",
	decisionAgent: "Trade decision",
	summaryAgent: "Analyst note",
};

function stepLabel(step: string): string {
	return STEP_LABELS[step] ?? step;
}

/** Append the interesting structured fields to a log message. */
function detailSuffix(fields: LogFields): string {
	const parts: string[] = [];
	if (fields.status) parts.push(`status=${String(fields.status)}`);
	if (fields.issues) parts.push(`${String(fields.issues)} issue(s)`);
	if (fields.error) parts.push(`error=${String(fields.error)}`);
	return parts.length ? ` (${parts.join(", ")})` : "";
}

type NodeUpdate = Partial<GraphState>;
type NodeFn = (
	state: GraphState,
	config?: LangGraphRunnableConfig,
) => Promise<NodeUpdate>;

/**
 * One log line per step boundary. Wrapping here (instead of in each node factory)
 * covers every node, including validation and the ticker check, and measures the
 * whole step rather than just the model call.
 */
function withStepLogging(
	name: string,
	node: NodeFn,
	logger: RunLogger,
): NodeFn {
	return async (state, config) => {
		const startedAt = Date.now();
		logger.info(`Starting ${stepLabel(name)} for ${state.ticker}`, {
			step: name,
			event: "start",
			ticker: state.ticker,
		});

		try {
			const update = await node(state, config);
			const endedAt = new Date().toISOString();
			const durationMs = Date.now() - startedAt;
			const fields: LogFields = {
				step: name,
				event: "done",
				ticker: state.ticker,
				endedAt,
				durationMs,
			};
			if (update.workflowStatus) fields.status = update.workflowStatus;
			if (update.validationIssues?.length) {
				fields.issues = update.validationIssues.length;
			}
			logger.info(
				`${stepLabel(name)} completed for ${state.ticker} at ${endedAt} after ${durationMs}ms${detailSuffix(fields)}`,
				fields,
			);
			return update;
		} catch (error) {
			const endedAt = new Date().toISOString();
			const durationMs = Date.now() - startedAt;
			const fields: LogFields = {
				step: name,
				event: "failed",
				ticker: state.ticker,
				endedAt,
				durationMs,
				error: errorMessage(error),
			};
			logger.error(
				`${stepLabel(name)} failed for ${state.ticker} after ${durationMs}ms${detailSuffix(fields)}`,
				fields,
			);
			throw error;
		}
	};
}

/** Log which way a conditional edge sent the run; routing is a step too. */
function withRouteLogging(
	from: string,
	route: (state: GraphState) => string | string[],
	logger: RunLogger,
): (state: GraphState) => string | string[] {
	return (state) => {
		const next = route(state);
		const targets = Array.isArray(next) ? next : [next];
		logger.info(
			`Routing ${state.ticker} from ${stepLabel(from)} to ${targets.map(stepLabel).join(", ")}`,
			{
				step: from,
				event: "route",
				ticker: state.ticker,
				to: next,
			},
		);
		return next;
	};
}

/** Where the validation router sends a passing run, and where repair loops end. */
type Route = "debateAgent" | "analystRepair" | "summaryAgent";

type GraphAgents = {
	financials: ReactAgent<AgentTypeConfig<FinancialsData>>;
	analyst: ReactAgent<AgentTypeConfig<AnalystReportData>>;
	sentiment: ReactAgent<AgentTypeConfig<SentimentResearchData>>;
	market: ReactAgent<AgentTypeConfig<MarketData>>;
	debate: ReactAgent<AgentTypeConfig<DebateData>>;
	decision: ReactAgent<AgentTypeConfig<DecisionData>>;
	summary: ReactAgent<AgentTypeConfig<SummaryData>>;
	tickerSearch?: TavilySearch;
};

/**
 * Each round is a complete re-invocation of the analyst, so this multiplies
 * one of the most expensive branches rather than adding to it. 0 disables
 * repair, and a round that would repeat the issues it was given is not
 * attempted at all (see shouldRepairAnalyst).
 */
const DEFAULT_MAX_ANALYST_ATTEMPTS = 2;

type GraphOptions = {
	maxAnalystAttempts?: number;
	researchAttempts?: number;
	/**
	 * Where a thread's checkpoints go. Defaults to an in-memory saver: state is
	 * threaded across invocations, but nothing survives the process — so a
	 * crash costs the whole run. The context store swaps in a file-backed one.
	 */
	checkpointer?: BaseCheckpointSaver;
	/** Step logs. The workflow injects the run logger; bare graph builds stay quiet. */
	logger?: RunLogger;
};

/** The four research branches that run in parallel after ticker validation. */
const RESEARCH_BRANCHES = [
	"financialsAgent",
	"analystAgent",
	"sentimentAgent",
	"marketAgent",
] as const;

/** Set equality; the issue order is stable, but sets are what is compared. */
function sameIssues(left: string[], right: string[]): boolean {
	return (
		left.length === right.length && left.every((issue) => right.includes(issue))
	);
}

/**
 * Whether another analyst round is worth a full agent invocation.
 *
 * The repair is conditional on four things, because each of them makes the
 * re-run free of value:
 *
 * - the analyst is the only failing branch — if the financials, sentiment or
 *   market artifact is also bad, the run still ends at the summary, so fixing
 *   the analyst changes nothing;
 * - the issues are repairable — a schema blob names no firm, field or expected
 *   value, so there is nothing for the model to act on;
 * - the attempt budget is not spent;
 * - the last repair made progress — the same instruction produced the same
 *   failure, so a third identical round is the most expensive way to learn
 *   nothing.
 */
function shouldRepairAnalyst(state: GraphState, maxAttempts: number): boolean {
	const validation = state.validation;
	if (!validation) return false;
	if (!validation.analystRepairable) return false;

	const onlyAnalystFailing =
		validation.issues.length === validation.analystIssues.length;
	if (!onlyAnalystFailing) return false;

	if ((state.analystAttempts ?? 0) >= maxAttempts) return false;

	return !sameIssues(validation.analystIssues, state.analystRepairIssues ?? []);
}

function createGraph(agents: GraphAgents, options: GraphOptions = {}) {
	const maxAnalystAttempts =
		options.maxAnalystAttempts ?? DEFAULT_MAX_ANALYST_ATTEMPTS;
	const logger = options.logger ?? silentLogger;
	const logged = (name: string, node: NodeFn) =>
		withStepLogging(name, node, logger);

	const graphBuilder = new StateGraph(WorkflowState)
		.addNode(
			// Not "tickerValidation": addNode throws when a node name matches a
			// state channel. Nodes take the job name, channels the value.
			"tickerCheck",
			logged(
				"tickerCheck",
				agents.tickerSearch
					? createTickerValidationNode(agents.tickerSearch)
					: async () => ({ workflowStatus: "running" as const }),
			),
		)
		.addNode(
			"financialsAgent",
			logged("financialsAgent", createFinancialsNode(agents.financials)),
		)
		.addNode(
			"analystAgent",
			logged("analystAgent", createAnalystNode(agents.analyst)),
		)
		.addNode(
			"sentimentAgent",
			logged(
				"sentimentAgent",
				createSentimentNode(agents.sentiment, options.researchAttempts),
			),
		)
		.addNode(
			"marketAgent",
			logged("marketAgent", createMarketNode(agents.market)),
		)
		.addNode("dataValidation", logged("dataValidation", createValidationNode()))
		.addNode(
			"analystRepair",
			logged("analystRepair", createAnalystRepairNode(agents.analyst)),
		)
		.addNode(
			"debateAgent",
			logged("debateAgent", createDebateNode(agents.debate)),
		)
		.addNode(
			"decisionAgent",
			logged("decisionAgent", createDecisionNode(agents.decision)),
		)
		.addNode(
			"summaryAgent",
			logged("summaryAgent", createSummaryNode(agents.summary)),
		)
		.addEdge(START, "tickerCheck")
		.addConditionalEdges(
			"tickerCheck",
			withRouteLogging(
				"tickerCheck",
				(state: GraphState) =>
					state.workflowStatus === "invalid_ticker"
						? END
						: [...RESEARCH_BRANCHES],
				logger,
			),
		)
		.addEdge([...RESEARCH_BRANCHES], "dataValidation")
		.addEdge("analystRepair", "dataValidation")
		.addConditionalEdges(
			"dataValidation",
			withRouteLogging(
				"dataValidation",
				(state: GraphState): Route => {
					if (!state.validation) return "summaryAgent";
					if (shouldRepairAnalyst(state, maxAnalystAttempts)) {
						return "analystRepair";
					}
					if (!state.validation.pass) return "summaryAgent";
					return "debateAgent";
				},
				logger,
			),
		)
		// The debate orchestrator dispatches the bull, then the bear that
		// rebuts it, then the decision that weighs both. The graph still owns
		// the stage's place in the run: research → debate → decision → summary.
		.addEdge("debateAgent", "decisionAgent")
		.addEdge("decisionAgent", "summaryAgent")
		.addEdge("summaryAgent", END);

	return graphBuilder.compile({
		checkpointer: options.checkpointer ?? new MemorySaver(),
	});
}

export type { GraphAgents };
export { createGraph };

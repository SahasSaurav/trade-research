import { randomUUID } from "node:crypto";

import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import type { TavilyExtract, TavilySearch } from "@langchain/tavily";
import { createAnalystAgent } from "@src/agents/analyst/agent.js";
import { createDebateAgent } from "@src/agents/debate/agent.js";
import { createDecisionAgent } from "@src/agents/decision/agent.js";
import { createFinancialsAgent } from "@src/agents/financials/agent.js";
import { createMarketAgent } from "@src/agents/market/agent.js";
import {
	createExtractTool,
	createSearchTool,
	type ExtractedPage,
} from "@src/agents/search/tool.js";
import { createSentimentAgent } from "@src/agents/sentiment/agent.js";
import { createSummaryAgent } from "@src/agents/summary/agent.js";
import { loadConfig } from "@src/config/config.js";
import { createHistoryBackend } from "@src/utils/compaction.js";
import {
	type CheckpointStore,
	type ContextStore,
	openCheckpointSaver,
	openContextStore,
} from "@src/utils/context-store.js";
import { errorMessage } from "@src/utils/errors.js";
import { createRunLogger, type RunLogger } from "@src/utils/logger.js";
import { createModel } from "@src/utils/model.js";
import { createGraph, type GraphAgents } from "@src/workflows/graph.js";

type WorkflowDeps = {
	model: BaseChatModel;
	referenceSearch: TavilySearch;
	newsSearch: TavilySearch;
	extract: TavilyExtract;
	agents: GraphAgents;
	store: ContextStore | null;
	checkpoints: CheckpointStore | null;
	logger: RunLogger;
};

type Config = ReturnType<typeof loadConfig>;

/**
 * The store is an optimisation and a record, never the work — so a file that
 * cannot be opened is a warning, not a failed run. The alternative (throw) lets
 * a stale lock or a read-only volume take down a run that would otherwise
 * succeed.
 */
function openOrWarn<T>(
	logger: RunLogger,
	what: string,
	consequence: string,
	open: () => T,
): T | null {
	try {
		return open();
	} catch (error) {
		logger.warn(`${what} unavailable; ${consequence}`, {
			what,
			consequence,
			error: errorMessage(error),
		});
		return null;
	}
}

function openStore(config: Config, logger: RunLogger): ContextStore | null {
	const path = config.store.path;
	if (!path) return null;

	return openOrWarn(
		logger,
		"context store",
		"continuing without persistence",
		() =>
			openContextStore({
				path,
				pageTtlMs: config.store.pageTtlHours * 60 * 60 * 1000,
			}),
	);
}

/**
 * The checkpointer lives on the same file as the store, and opens only when the
 * store did — if the volume is not writable, a second handle fails the same way.
 */
function openCheckpoints(
	store: ContextStore | null,
	path: string | undefined,
	logger: RunLogger,
): CheckpointStore | null {
	if (!store || !path) return null;

	return openOrWarn(
		logger,
		"checkpoint store",
		"a crash will restart the run",
		() => openCheckpointSaver(path),
	);
}

/** The pipeline, wired: config, clients, tools, agents, store and graph. */
async function createWorkflow(deps: Partial<WorkflowDeps> = {}) {
	const config = loadConfig();
	const logger =
		deps.logger ?? createRunLogger(randomUUID(), config.logging.level);

	// Async because `initChatModel` resolves the provider package dynamically.
	const model = deps.model ?? (await createModel(config));

	/** Off unless CONTEXT_DB_PATH names a file. */
	const store =
		deps.store === undefined ? openStore(config, logger) : deps.store;

	const checkpoints =
		deps.checkpoints === undefined
			? openCheckpoints(store, config.store.path, logger)
			: deps.checkpoints;

	/**
	 * Two searches: the news subagents get a publication window as a starting
	 * point (the model may widen it), while filings and price history are not
	 * *published* within a month and get no filter. Reference results are
	 * deliberately smaller because every tool result is re-sent on each
	 * remaining model call; `chunksPerSource` only applies at "advanced" depth.
	 */
	const referenceSearch =
		deps.referenceSearch ??
		createSearchTool({
			tavilyApiKey: config.tavily.apiKey,
			maxResults: config.search.reference.maxResults,
			chunksPerSource: config.search.reference.chunksPerSource,
			searchDepth: config.search.reference.searchDepth,
		});

	const newsSearch =
		deps.newsSearch ??
		createSearchTool({
			tavilyApiKey: config.tavily.apiKey,
			maxResults: config.search.news.maxResults,
			timeRange: config.search.news.timeRange,
		});

	/**
	 * One page reader for every branch that cites a URL. With the store on it is
	 * backed by the `pages` table; off (or with a zero ttl) the tool builds its
	 * own in-memory cache, which still covers the branches within one run.
	 */
	const pageCache =
		store && config.store.pageTtlHours > 0
			? store.pageCache<ExtractedPage>()
			: undefined;

	const extract =
		deps.extract ??
		createExtractTool({
			tavilyApiKey: config.tavily.apiKey,
			cache: pageCache,
		});

	/**
	 * The three research agents compact against the same budget, so a run
	 * truncates the same way whichever branch fills up first. Sentiment and
	 * debate are left on deepagents' defaults: they delegate rather than read,
	 * so their transcript stays small by construction.
	 */
	const compaction = {
		triggerTokens: config.context.summaryTriggerTokens,
		keepMessages: config.context.keepMessages,
	};

	/** Compaction's own model; unset lets each agent summarise with its own. */
	const summarizer = config.context.summarizerModel
		? await createModel(config, config.context.summarizerModel)
		: undefined;

	/**
	 * Evicted conversations go into the store when it is open, so everything a
	 * run derives lives in one file; otherwise the middleware writes the same
	 * document under `.cache/` through the agent's own backend.
	 */
	const history = store ? createHistoryBackend(store.history) : undefined;

	/** `MODEL_<AGENT>` overrides one branch; subagents inherit their orchestrator. */
	const financialsModel = config.agents.financials
		? await createModel(config, config.agents.financials)
		: model;
	const analystModel = config.agents.analyst
		? await createModel(config, config.agents.analyst)
		: model;
	const marketModel = config.agents.market
		? await createModel(config, config.agents.market)
		: model;
	const sentimentModel = config.agents.sentiment
		? await createModel(config, config.agents.sentiment)
		: model;
	const debateModel = config.agents.debate
		? await createModel(config, config.agents.debate)
		: model;
	const decisionModel = config.agents.decision
		? await createModel(config, config.agents.decision)
		: model;
	const summaryModel = config.agents.summary
		? await createModel(config, config.agents.summary)
		: model;

	const financialsAgent =
		deps.agents?.financials ??
		createFinancialsAgent({
			model: financialsModel,
			search: referenceSearch,
			extract,
			compaction,
			history,
			summarizer,
		});
	const analystAgent =
		deps.agents?.analyst ??
		createAnalystAgent({
			model: analystModel,
			search: referenceSearch,
			extract,
			compaction,
			history,
			summarizer,
		});
	const sentimentAgent =
		deps.agents?.sentiment ??
		createSentimentAgent({
			model: sentimentModel,
			search: newsSearch,
			extract,
		});
	const marketAgent =
		deps.agents?.market ??
		createMarketAgent({
			model: marketModel,
			search: referenceSearch,
			extract,
			compaction,
			history,
			summarizer,
		});
	const debateAgent =
		deps.agents?.debate ?? createDebateAgent({ model: debateModel });
	const decisionAgent =
		deps.agents?.decision ?? createDecisionAgent({ model: decisionModel });
	const summaryAgent =
		deps.agents?.summary ?? createSummaryAgent({ model: summaryModel });

	const workflow = createGraph(
		{
			financials: financialsAgent,
			analyst: analystAgent,
			sentiment: sentimentAgent,
			market: marketAgent,
			debate: debateAgent,
			decision: decisionAgent,
			summary: summaryAgent,
			tickerSearch: referenceSearch,
		},
		{
			maxAnalystAttempts: config.budgets.analystAttempts,
			researchAttempts: config.budgets.researchAttempts,
			checkpointer: checkpoints?.saver,
			logger,
		},
	);

	return {
		model,
		store,
		checkpoints,
		logger,
		runId: logger.runId,
		/**
		 * What the run record says it ran on. It names the shared model; a
		 * branch override lives in the environment, not in the record.
		 */
		runMeta: { provider: config.model.provider, model: config.model.name },
		referenceSearch,
		newsSearch,
		extract,
		financialsAgent,
		analystAgent,
		sentimentAgent,
		marketAgent,
		debateAgent,
		decisionAgent,
		summaryAgent,
		workflow,
	};
}

export type { WorkflowDeps };
export { createWorkflow };

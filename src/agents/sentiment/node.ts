import type { RunnableConfig } from "@langchain/core/runnables";
import type { SentimentSubagents } from "@src/agents/sentiment/agent.js";
import { SENTIMENT_USER_MESSAGE } from "@src/agents/sentiment/prompt.js";
import { runResearch } from "@src/agents/sentiment/research.js";
import type {
	SentimentData,
	SentimentResearchData,
} from "@src/agents/sentiment/schema.js";
import { sentimentResearchSchema } from "@src/agents/sentiment/schema.js";
import { scoreSentimentSources } from "@src/agents/sentiment/score.js";
import { geopoliticalResearchSchema } from "@src/agents/sentiment/subagents/geopolitical/schema.js";
import { newsSentimentResearchSchema } from "@src/agents/sentiment/subagents/news-sentiment/schema.js";
import { innerAgentConfig } from "@src/utils/agent-config.js";
import { errorMessage } from "@src/utils/errors.js";
import { type RunLogger, silentLogger } from "@src/utils/logger.js";
import { stepLogger } from "@src/utils/step-logger.js";
import type { GraphState } from "@src/workflows/state.js";
import type { CompiledSubAgent } from "deepagents";
import type { AgentTypeConfig, ReactAgent } from "langchain";
import type { z } from "zod";

/** A total failure of the orchestrator: an empty artifact, marked failed. */
function failedSentiment(ticker: string): SentimentData {
	return {
		ticker,
		dateChecked: new Date().toISOString().slice(0, 10),
		overallSentiment: "unknown",
		sentimentScore: null,
		sentimentConfidence: "low",
		newsSentimentSources: [],
		newsSentimentSummary: null,
		geopoliticalRisks: [],
		geopoliticalSummary: null,
		sourceUrls: [],
		researchStatus: { news: "failed", geopolitical: "failed" },
	};
}

/** Every cited URL, from both the news sources and the geopolitical events. */
function sourceUrlsOf(research: SentimentResearchData): string[] {
	return [
		...new Set([
			...research.newsSentimentSources.map((source) => source.sourceUrl),
			...research.geopoliticalRisks.map((event) => event.sourceUrl),
		]),
	];
}

/**
 * Whether the artifact carries anything the debate can use.
 *
 * An orchestrator that lost both subagents still returns a valid, empty
 * artifact: the schema passes, validation passes, and the debate then argues
 * with no sentiment evidence at all — indistinguishable from a genuinely quiet
 * ticker. That is a silent failure, so it is the one case worth a second
 * orchestrator run. Partial research is a designed outcome, and must not buy
 * one.
 */
function hasUsableResearch(research: SentimentResearchData): boolean {
	return (
		research.researchStatus.news === "complete" ||
		research.researchStatus.geopolitical === "complete"
	);
}

type BranchOutcome<T> = { data: T | null; error: string | null };

/**
 * Invoke one research subagent and read its structured response directly. The
 * node stamps the ticker, so a returned ticker is never trusted or allowed to
 * fail an otherwise useful branch.
 */
async function researchBranch<T>(
	label: string,
	subagent: CompiledSubAgent,
	instruction: string,
	ticker: string,
	schema: z.ZodType<T>,
	config?: RunnableConfig,
	logger: RunLogger = silentLogger,
): Promise<BranchOutcome<T>> {
	const startedAt = Date.now();
	logger.info(`Starting ${label} subagent for ${ticker}`, {
		step: "sentimentAgent",
		event: "subagent_start",
		ticker,
		subagent: label,
	});
	const fail = (message: string): BranchOutcome<T> => {
		logger.error(`${label} subagent failed for ${ticker}: ${message}`, {
			step: "sentimentAgent",
			event: "subagent_failed",
			ticker,
			subagent: label,
			endedAt: new Date().toISOString(),
			durationMs: Date.now() - startedAt,
			error: message,
		});
		return { data: null, error: message };
	};

	try {
		const result = await (
			subagent.runnable as {
				invoke: (
					input: { messages: { role: "user"; content: string }[] },
					config?: RunnableConfig,
				) => Promise<unknown>;
			}
		).invoke(
			{
				messages: [
					{
						role: "user",
						content: `${instruction} Ticker: ${ticker}. Return only the schema fields.`,
					},
				],
			},
			config,
		);

		const raw = (result as { structuredResponse?: unknown })
			?.structuredResponse;
		const parsed = schema.safeParse(
			typeof raw === "object" && raw !== null ? { ...raw, ticker } : raw,
		);
		if (!parsed.success) {
			return fail(`invalid structured response: ${parsed.error.message}`);
		}

		logger.info(`${label} subagent completed for ${ticker}`, {
			step: "sentimentAgent",
			event: "subagent_done",
			ticker,
			subagent: label,
			endedAt: new Date().toISOString(),
			durationMs: Date.now() - startedAt,
			result: parsed.data,
		});
		return { data: parsed.data, error: null };
	} catch (error) {
		return fail(errorMessage(error));
	}
}

/**
 * The fast path: both branches start together and the node merges their parsed
 * evidence in code. No orchestrator model call re-emits the nested schema, so a
 * local model cannot lose the artifact between the subagents and the state.
 */
async function collectSentimentResearch(
	subagents: SentimentSubagents,
	ticker: string,
	config?: RunnableConfig,
	logger: RunLogger = silentLogger,
): Promise<SentimentResearchData> {
	const [news, geopolitical] = await Promise.all([
		researchBranch(
			"news_sentiment",
			subagents.news,
			"Assess recent company-specific news and investor sentiment.",
			ticker,
			newsSentimentResearchSchema,
			config,
			logger,
		),
		researchBranch(
			"geopolitical",
			subagents.geopolitical,
			"Assess geopolitical and macro risks connected to the company.",
			ticker,
			geopoliticalResearchSchema,
			config,
			logger,
		),
	]);

	const newsSources = news.data?.newsSentimentSources ?? [];
	const geopoliticalRisks = geopolitical.data?.geopoliticalRisks ?? [];
	return {
		newsSentimentSources: newsSources,
		newsSentimentSummary: newsSources.length
			? (news.data?.newsSentimentSummary ?? null)
			: null,
		geopoliticalRisks,
		geopoliticalSummary: geopoliticalRisks.length
			? (geopolitical.data?.geopoliticalSummary ?? null)
			: null,
		researchStatus: {
			news: newsSources.length ? "complete" : "failed",
			geopolitical: geopoliticalRisks.length ? "complete" : "failed",
		},
	};
}

function createSentimentNode(
	agent?: ReactAgent<AgentTypeConfig<SentimentResearchData>>,
	researchAttempts?: number,
	subagents?: SentimentSubagents,
	logger: RunLogger = silentLogger,
) {
	return async (state: GraphState, config?: RunnableConfig) => {
		const log = stepLogger(logger, "sentimentAgent", state.ticker);
		try {
			const inner = innerAgentConfig(config);
			let research: SentimentResearchData | null;
			if (subagents) {
				research = await collectSentimentResearch(
					subagents,
					state.ticker,
					inner,
					logger,
				);
			} else {
				const outcome = await runResearch(
					async () =>
						(
							await agent!.invoke(
								{
									messages: [
										{
											role: "user",
											content: SENTIMENT_USER_MESSAGE(state.ticker),
										},
									],
								},
								inner,
							)
						).structuredResponse,
					sentimentResearchSchema,
					researchAttempts,
					hasUsableResearch,
				);
				if (outcome.error !== null) {
					logger.error(`Sentiment research failed for ${state.ticker}`, {
						step: "sentimentAgent",
						event: "subagent_failed",
						ticker: state.ticker,
						error: outcome.error,
					});
					return log.done({ sentiment: failedSentiment(state.ticker) });
				}
				research = outcome.data;
			}

			if (!research) {
				logger.error(`Sentiment research failed for ${state.ticker}`, {
					step: "sentimentAgent",
					event: "subagent_failed",
					ticker: state.ticker,
					error: "no research artifact",
				});
				return log.done({ sentiment: failedSentiment(state.ticker) });
			}

			// The model collects the evidence; the node stamps the identity, the
			// date, the score and the consolidated URLs so none can be invented.
			return log.done({
				sentiment: {
					...research,
					ticker: state.ticker,
					dateChecked: new Date().toISOString().slice(0, 10),
					...scoreSentimentSources(research.newsSentimentSources),
					sourceUrls: sourceUrlsOf(research),
				},
			});
		} catch (error) {
			return log.failed(error);
		}
	};
}

export { createSentimentNode };

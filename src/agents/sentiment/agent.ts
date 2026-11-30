import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import type { TavilyExtract, TavilySearch } from "@langchain/tavily";
import { SENTIMENT_SYSTEM_PROMPT } from "@src/agents/sentiment/prompt.js";
import { sentimentResearchSchema } from "@src/agents/sentiment/schema.js";
import { createGeopoliticalSubagent } from "@src/agents/sentiment/subagents/geopolitical/agent.js";
import { createNewsSentimentSubagent } from "@src/agents/sentiment/subagents/news-sentiment/agent.js";
import type { CompiledSubAgent } from "deepagents";
import { createDeepAgent } from "deepagents";
import { toolStrategy } from "langchain";

type SentimentDeps = {
	model: BaseChatModel;
	search: TavilySearch;
	extract: TavilyExtract;
};

/** The two research branches, built once so the node can invoke them directly. */
type SentimentSubagents = {
	news: CompiledSubAgent;
	geopolitical: CompiledSubAgent;
};

/**
 * One orchestrator over two native subagents. Kept as a fallback: the production
 * path invokes these subagents in parallel in the node and merges their evidence
 * in code, so no orchestrator model call has to re-emit a large nested schema.
 */
function createSentimentSubagents(deps: SentimentDeps): SentimentSubagents {
	return {
		news: createNewsSentimentSubagent(deps),
		geopolitical: createGeopoliticalSubagent(deps),
	};
}

function createSentimentAgent(
	deps: SentimentDeps & { subagents?: SentimentSubagents },
) {
	const subagents = deps.subagents ?? createSentimentSubagents(deps);

	return createDeepAgent({
		model: deps.model,
		systemPrompt: SENTIMENT_SYSTEM_PROMPT,
		responseFormat: toolStrategy(sentimentResearchSchema),
		subagents: [subagents.news, subagents.geopolitical],
	});
}

export type { SentimentDeps, SentimentSubagents };
export { createSentimentAgent, createSentimentSubagents };

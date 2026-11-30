import type { RunnableConfig } from "@langchain/core/runnables";
import { SUMMARY_USER_MESSAGE } from "@src/agents/summary/prompt.js";
import type { SummaryData } from "@src/agents/summary/schema.js";
import { innerAgentConfig } from "@src/utils/agent-config.js";
import { type RunLogger, silentLogger } from "@src/utils/logger.js";
import { stepLogger } from "@src/utils/step-logger.js";
import type { GraphState } from "@src/workflows/state.js";
import type { AgentTypeConfig, ReactAgent } from "langchain";

function createSummaryNode(
	agent: ReactAgent<AgentTypeConfig<SummaryData>>,
	logger: RunLogger = silentLogger,
) {
	return async (state: GraphState, config?: RunnableConfig) => {
		const log = stepLogger(logger, "summaryAgent", state.ticker);
		try {
			const result = await agent.invoke(
				{
					messages: [
						{
							role: "user",
							content: SUMMARY_USER_MESSAGE(
								state.ticker,
								state.financials,
								state.analyst,
								state.sentiment,
								state.decision,
								state.market,
							),
						},
					],
				},
				innerAgentConfig(config),
			);
			return log.done({ summary: result.structuredResponse });
		} catch (error) {
			return log.failed(error);
		}
	};
}

export { createSummaryNode };

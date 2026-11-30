import type { RunnableConfig } from "@langchain/core/runnables";
import { FINANCIALS_USER_MESSAGE } from "@src/agents/financials/prompt.js";
import type { FinancialsData } from "@src/agents/financials/schema.js";
import { innerAgentConfig } from "@src/utils/agent-config.js";
import { type RunLogger, silentLogger } from "@src/utils/logger.js";
import { stepLogger } from "@src/utils/step-logger.js";
import type { GraphState } from "@src/workflows/state.js";
import type { AgentTypeConfig, ReactAgent } from "langchain";

function createFinancialsNode(
	agent: ReactAgent<AgentTypeConfig<FinancialsData>>,
	logger: RunLogger = silentLogger,
) {
	return async (state: GraphState, config?: RunnableConfig) => {
		const log = stepLogger(logger, "financialsAgent", state.ticker);
		try {
			const result = await agent.invoke(
				{
					messages: [
						{
							role: "user",
							content: FINANCIALS_USER_MESSAGE(state.ticker),
						},
					],
				},
				innerAgentConfig(config),
			);
			return log.done({ financials: result.structuredResponse });
		} catch (error) {
			return log.failed(error);
		}
	};
}

export { createFinancialsNode };

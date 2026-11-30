import type { RunnableConfig } from "@langchain/core/runnables";
import { MARKET_USER_MESSAGE } from "@src/agents/market/prompt.js";
import type { MarketData } from "@src/agents/market/schema.js";
import { innerAgentConfig } from "@src/utils/agent-config.js";
import { type RunLogger, silentLogger } from "@src/utils/logger.js";
import { stepLogger } from "@src/utils/step-logger.js";
import type { GraphState } from "@src/workflows/state.js";
import type { AgentTypeConfig, ReactAgent } from "langchain";

function createMarketNode(
	agent: ReactAgent<AgentTypeConfig<MarketData>>,
	logger: RunLogger = silentLogger,
) {
	return async (state: GraphState, config?: RunnableConfig) => {
		const log = stepLogger(logger, "marketAgent", state.ticker);
		try {
			const result = await agent.invoke(
				{
					messages: [
						{
							role: "user",
							content: MARKET_USER_MESSAGE(state.ticker),
						},
					],
				},
				innerAgentConfig(config),
			);
			return log.done({ market: result.structuredResponse });
		} catch (error) {
			return log.failed(error);
		}
	};
}

export { createMarketNode };

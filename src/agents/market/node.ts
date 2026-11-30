import type { RunnableConfig } from "@langchain/core/runnables";
import { MARKET_USER_MESSAGE } from "@src/agents/market/prompt.js";
import type { MarketData } from "@src/agents/market/schema.js";
import type { GraphState } from "@src/workflows/state.js";
import type { AgentTypeConfig, ReactAgent } from "langchain";

function createMarketNode(agent: ReactAgent<AgentTypeConfig<MarketData>>) {
	return async (state: GraphState, config?: RunnableConfig) => {
		const result = await agent.invoke(
			{
				messages: [
					{
						role: "user",
						content: MARKET_USER_MESSAGE(state.ticker),
					},
				],
			},
			config,
		);
		return { market: result.structuredResponse };
	};
}

export { createMarketNode };

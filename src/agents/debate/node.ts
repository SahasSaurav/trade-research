import type { RunnableConfig } from "@langchain/core/runnables";
import { researchBlock } from "@src/agents/debate/context.js";
import { DEBATE_USER_MESSAGE } from "@src/agents/debate/prompt.js";
import type { DebateData } from "@src/agents/debate/schema.js";
import { innerAgentConfig } from "@src/utils/agent-config.js";
import { type RunLogger, silentLogger } from "@src/utils/logger.js";
import { stepLogger } from "@src/utils/step-logger.js";
import type { GraphState } from "@src/workflows/state.js";
import type { AgentTypeConfig, ReactAgent } from "langchain";

function createDebateNode(
	agent: ReactAgent<AgentTypeConfig<DebateData>>,
	logger: RunLogger = silentLogger,
) {
	return async (state: GraphState, config?: RunnableConfig) => {
		const log = stepLogger(logger, "debateAgent", state.ticker);
		try {
			logger.info(`Debate delegating bull and bear for ${state.ticker}`, {
				step: "debateAgent",
				event: "subagent_start",
				ticker: state.ticker,
				subagents: ["bull", "bear"],
			});
			const result = await agent.invoke(
				{
					messages: [
						{
							role: "user",
							content: DEBATE_USER_MESSAGE(state.ticker, researchBlock(state)),
						},
					],
				},
				innerAgentConfig(config),
			);

			const cases = result.structuredResponse;
			for (const subagent of ["bull", "bear"] as const) {
				logger.info(`${subagent} subagent completed for ${state.ticker}`, {
					step: "debateAgent",
					event: "subagent_done",
					ticker: state.ticker,
					subagent,
					result: cases?.[subagent],
				});
			}
			return log.done({ debate: cases });
		} catch (error) {
			return log.failed(error);
		}
	};
}

export { createDebateNode };

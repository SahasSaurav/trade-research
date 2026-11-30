import type { RunnableConfig } from "@langchain/core/runnables";
import {
	ANALYST_REPAIR_USER_MESSAGE,
	ANALYST_USER_MESSAGE,
} from "@src/agents/analyst/prompt.js";
import type { AnalystReportData } from "@src/agents/analyst/schema.js";
import { innerAgentConfig } from "@src/utils/agent-config.js";
import { type RunLogger, silentLogger } from "@src/utils/logger.js";
import { stepLogger } from "@src/utils/step-logger.js";
import type { GraphState } from "@src/workflows/state.js";
import type { AgentTypeConfig, ReactAgent } from "langchain";

function createAnalystNode(
	agent: ReactAgent<AgentTypeConfig<AnalystReportData>>,
	logger: RunLogger = silentLogger,
) {
	return async (state: GraphState, config?: RunnableConfig) => {
		const log = stepLogger(logger, "analystAgent", state.ticker);
		try {
			const result = await agent.invoke(
				{
					messages: [
						{
							role: "user",
							content: ANALYST_USER_MESSAGE(state.ticker),
						},
					],
				},
				innerAgentConfig(config),
			);
			return log.done({ analyst: result.structuredResponse });
		} catch (error) {
			return log.failed(error);
		}
	};
}

function createAnalystRepairNode(
	agent: ReactAgent<AgentTypeConfig<AnalystReportData>>,
	logger: RunLogger = silentLogger,
) {
	return async (state: GraphState, config?: RunnableConfig) => {
		const log = stepLogger(logger, "analystRepair", state.ticker);
		try {
			const result = await agent.invoke(
				{
					messages: [
						{
							role: "user",
							content: ANALYST_REPAIR_USER_MESSAGE(
								state.ticker,
								state.validation?.analystIssues ?? [],
							),
						},
					],
				},
				innerAgentConfig(config),
			);
			return log.done({
				analyst: result.structuredResponse,
				analystAttempts: (state.analystAttempts ?? 0) + 1,
				// The router compares this with the next validation's issues: an
				// identical set means the round made no progress, and another
				// identical round would be a third full analyst run for nothing.
				analystRepairIssues: state.validation?.analystIssues ?? [],
			});
		} catch (error) {
			return log.failed(error);
		}
	};
}

export { createAnalystNode, createAnalystRepairNode };

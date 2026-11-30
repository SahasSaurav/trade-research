import type { TavilySearch } from "@langchain/tavily";
import { validateTicker } from "@src/agents/ticker/validate.js";
import { type RunLogger, silentLogger } from "@src/utils/logger.js";
import { stepLogger } from "@src/utils/step-logger.js";
import type { GraphState } from "@src/workflows/state.js";

function createTickerValidationNode(
	search: TavilySearch,
	logger: RunLogger = silentLogger,
) {
	return async (state: GraphState) => {
		const log = stepLogger(logger, "tickerCheck", state.ticker);
		try {
			const tickerValidation = await validateTicker(state.ticker, search);
			if (!tickerValidation.ok) {
				return log.done({
					tickerValidation,
					workflowStatus: "invalid_ticker" as const,
					validationIssues: [tickerValidation.message],
				});
			}
			return log.done({
				ticker: tickerValidation.ticker,
				tickerValidation,
				workflowStatus: "running" as const,
			});
		} catch (error) {
			return log.failed(error);
		}
	};
}

export { createTickerValidationNode };

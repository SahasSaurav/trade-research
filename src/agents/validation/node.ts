import { validateArtifacts } from "@src/agents/validation/validate.js";
import { type RunLogger, silentLogger } from "@src/utils/logger.js";
import { stepLogger } from "@src/utils/step-logger.js";
import type { GraphState } from "@src/workflows/state.js";

function createValidationNode(logger: RunLogger = silentLogger) {
	return async (
		state: GraphState,
	): Promise<
		Pick<GraphState, "validation" | "validationIssues" | "workflowStatus">
	> => {
		const log = stepLogger(logger, "dataValidation", state.ticker);
		try {
			const validation = validateArtifacts(
				state.financials,
				state.analyst,
				state.sentiment,
				state.market,
			);

			if (!validation.pass) {
				return log.done({
					validation,
					validationIssues: validation.issues,
					workflowStatus: "insufficient_data" as const,
				});
			}

			return log.done({
				validation,
				validationIssues: [],
				workflowStatus: "running" as const,
			});
		} catch (error) {
			return log.failed(error);
		}
	};
}

export { createValidationNode };

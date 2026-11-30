import { errorMessage } from "@src/utils/errors.js";
import type { LogFields, RunLogger } from "@src/utils/logger.js";

/** Human-readable names for the step ids that go into every log field. */
const STEP_LABELS: Record<string, string> = {
	tickerCheck: "Ticker validation",
	financialsAgent: "Financials research",
	analystAgent: "Analyst research",
	sentimentAgent: "Sentiment research",
	marketAgent: "Market research",
	dataValidation: "Artifact validation",
	analystRepair: "Analyst repair",
	debateAgent: "Bull/bear debate",
	decisionAgent: "Trade decision",
	summaryAgent: "Analyst note",
};

function stepLabel(step: string): string {
	return STEP_LABELS[step] ?? step;
}

/** Append the interesting structured fields to a log message. */
function detailSuffix(fields: LogFields): string {
	const parts: string[] = [];
	if (fields.status) parts.push(`status=${String(fields.status)}`);
	if (fields.issues) parts.push(`${String(fields.issues)} issue(s)`);
	if (fields.error) parts.push(`error=${String(fields.error)}`);
	return parts.length ? ` (${parts.join(", ")})` : "";
}

type StepLog = {
	/** Log the completion and attach the node's update as `result`. */
	done<T extends object>(update: T): T;
	/** Log a failure, then rethrow so the graph keeps its failure semantics. */
	failed(error: unknown): never;
};

/**
 * A node-local log handle. Each node factory creates one at entry, so the graph
 * owns orchestration but the node owns its own start/done/failed lifecycle.
 */
function stepLogger(logger: RunLogger, step: string, ticker: string): StepLog {
	const startedAt = Date.now();
	logger.info(`Starting ${stepLabel(step)} for ${ticker}`, {
		step,
		event: "start",
		ticker,
	});

	return {
		done<T extends object>(update: T): T {
			const endedAt = new Date().toISOString();
			const durationMs = Date.now() - startedAt;
			const fields: LogFields = {
				step,
				event: "done",
				ticker,
				endedAt,
				durationMs,
			};
			const record = update as LogFields;
			if (record.workflowStatus) fields.status = record.workflowStatus;
			if (
				Array.isArray(record.validationIssues) &&
				record.validationIssues.length
			) {
				fields.issues = record.validationIssues.length;
			}
			// One done line carries both the timing and the artifact, so a run
			// stays readable without a second log per step.
			fields.result = update;
			logger.info(
				`${stepLabel(step)} completed for ${ticker} at ${endedAt} after ${durationMs}ms${detailSuffix(fields)}`,
				fields,
			);
			return update;
		},
		failed(error: unknown): never {
			const endedAt = new Date().toISOString();
			const durationMs = Date.now() - startedAt;
			const fields: LogFields = {
				step,
				event: "failed",
				ticker,
				endedAt,
				durationMs,
				error: errorMessage(error),
			};
			logger.error(
				`${stepLabel(step)} failed for ${ticker} after ${durationMs}ms${detailSuffix(fields)}`,
				fields,
			);
			throw error;
		},
	};
}

/** Log which way a conditional edge sent the run; routing is a step too. */
function logRoute(
	logger: RunLogger,
	from: string,
	ticker: string,
	to: string | string[],
): void {
	const targets = Array.isArray(to) ? to : [to];
	logger.info(
		`Routing ${ticker} from ${stepLabel(from)} to ${targets.map(stepLabel).join(", ")}`,
		{
			step: from,
			event: "route",
			ticker,
			to,
		},
	);
}

export type { StepLog };
export { logRoute, stepLogger };

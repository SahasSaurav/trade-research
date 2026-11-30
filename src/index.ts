import "dotenv/config";
import { generateReport } from "@src/report/render.js";
import { errorMessage } from "@src/utils/errors.js";
import { checkpointThreadId } from "@src/utils/storage/context-store.js";
import type { GraphState } from "@src/workflows/state.js";
import { createWorkflow } from "@src/workflows/workflow.js";

const ticker = "AMZN";

const startedAt = Date.now();
const { workflow, store, checkpoints, runMeta, logger, runId } =
	await createWorkflow();

// Resume on ticker + day; without checkpoints there is nothing to resume.
const threadId = checkpoints ? checkpointThreadId(ticker) : runId;
const runConfig = { configurable: { thread_id: threadId } };

// Pending nodes mean a run died mid-way: continue it with no input, so the
// branches it already finished stay in the report.
const saved = await workflow.getState(runConfig);
const resumeAt = saved.next ?? [];
const resuming = resumeAt.length > 0;

if (resuming) {
	logger.info(
		`Resuming ${ticker} from ${resumeAt.join(", ")}; finished branches are kept`,
		{ ticker, resumeAt },
	);
} else {
	// A thread at END has nothing to resume, and its per-run counters would leak
	// into this run — a spent analyst budget would silently disable repair.
	if (checkpoints) await checkpoints.saver.deleteThread(threadId);
	logger.info(
		`Starting ${ticker} run on ${runMeta.provider}/${runMeta.model}`,
		{
			ticker,
			provider: runMeta.provider,
			model: runMeta.model,
		},
	);
}

// Streamed so the partial updates can be merged into one state for the report;
// the graph's own step logger reports each node as it starts and finishes.
const stream = await workflow.stream(resuming ? null : { ticker }, {
	...runConfig,
	streamMode: "updates",
});

const state: Partial<GraphState> = { ...saved.values };
for await (const event of stream) {
	for (const update of Object.values(event)) {
		Object.assign(state, update);
	}
}

const status = state.workflowStatus ?? "unknown";
const durationMs = Date.now() - startedAt;
logger.info(
	`Run finished for ${ticker} with status ${status} in ${durationMs}ms`,
	{
		ticker,
		status,
		durationMs,
	},
);

// Render the call from the artifacts, not from the model-written prose.
const report = generateReport({
	ticker,
	tickerValidation: state.tickerValidation,
	decision: state.decision,
	validationIssues: state.validationIssues,
	summary: state.summary?.summary,
});

console.log(report);

if (store) {
	// The report is the product and the record is the receipt: a store failure
	// here must not swallow the answer.
	try {
		store.recordRun({
			id: runId,
			ticker,
			startedAt,
			status: state.workflowStatus ?? "unknown",
			...runMeta,
			artifacts: {
				financials: state.financials,
				analyst: state.analyst,
				sentiment: state.sentiment,
				market: state.market,
				debate: state.debate,
				decision: state.decision,
				summary: state.summary,
				validation: state.validation,
			},
		});
	} catch (error) {
		logger.warn(`Could not record run ${runId} for ${ticker}`, {
			ticker,
			error: errorMessage(error),
		});
	} finally {
		store.close();
	}
}

if (checkpoints) {
	// A finished run clears its thread so the next one starts clean.
	try {
		await checkpoints.saver.deleteThread(threadId);
	} finally {
		checkpoints.close();
	}
}

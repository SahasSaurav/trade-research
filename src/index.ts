import "dotenv/config";
import { randomUUID } from "node:crypto";

import { generateReport } from "@src/report/render.js";
import { checkpointThreadId } from "@src/utils/context-store.js";
import { errorMessage } from "@src/utils/errors.js";
import type { GraphState } from "@src/workflows/state.js";
import { createWorkflow } from "@src/workflows/workflow.js";

const ticker = "AMZN";

const startedAt = Date.now();
const runId = randomUUID();
const { workflow, store, checkpoints, runMeta } = await createWorkflow();

// Resume on ticker + day; without checkpoints there is nothing to resume.
const threadId = checkpoints ? checkpointThreadId(ticker) : runId;
const runConfig = { configurable: { thread_id: threadId } };

// Pending nodes mean a run died mid-way: continue it with no input, so the
// branches it already finished stay in the report.
const saved = await workflow.getState(runConfig);
const resumeAt = saved.next ?? [];
const resuming = resumeAt.length > 0;

if (resuming) {
	console.log(`▸ resuming ${ticker} at ${resumeAt.join(", ")}`);
} else if (checkpoints) {
	// A thread at END has nothing to resume, and its per-run counters would leak
	// into this run — a spent analyst budget would silently disable repair.
	await checkpoints.saver.deleteThread(threadId);
}

// Streamed so each node reports as it finishes; the updates are merged by hand
// because the stream yields partial state.
const stream = await workflow.stream(resuming ? null : { ticker }, {
	...runConfig,
	streamMode: "updates",
});

const state: Partial<GraphState> = { ...saved.values };
for await (const event of stream) {
	for (const [node, update] of Object.entries(event)) {
		console.log(`▸ ${node}`);
		Object.assign(state, update);
	}
}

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
		console.warn(`could not record the run: ${errorMessage(error)}`);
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

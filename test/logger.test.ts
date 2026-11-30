import { createRunLogger, silentLogger } from "@src/utils/logger.js";
import type { DestinationStream } from "pino";
import { describe, expect, it } from "vitest";

function sink() {
	const lines: string[] = [];
	const stream: DestinationStream = {
		write: (line) => {
			lines.push(line);
		},
	};
	return { lines, stream };
}

describe("run logger", () => {
	it("binds the run id and emits structured pino lines", () => {
		const { lines, stream } = sink();
		const logger = createRunLogger("run-1", "info", stream);

		logger.info("financialsAgent done", {
			step: "financialsAgent",
			event: "done",
			durationMs: 42,
		});

		expect(logger.runId).toBe("run-1");
		expect(lines).toHaveLength(1);
		expect(JSON.parse(lines[0]!)).toMatchObject({
			level: "info",
			runId: "run-1",
			msg: "financialsAgent done",
			step: "financialsAgent",
			event: "done",
			durationMs: 42,
			time: expect.any(Number),
		});
	});

	it("honours the configured level", () => {
		const { lines, stream } = sink();
		const logger = createRunLogger("run-2", "warn", stream);

		logger.info("hidden");
		logger.warn("shown", { reason: "store" });

		expect(lines).toHaveLength(1);
		expect(JSON.parse(lines[0]!)).toMatchObject({
			level: "warn",
			msg: "shown",
			reason: "store",
		});
	});

	it("writes nothing when silent", () => {
		const { lines, stream } = sink();
		const logger = createRunLogger("run-3", "silent", stream);

		logger.info("hidden");
		logger.warn("hidden");
		logger.error("hidden");

		expect(lines).toEqual([]);
		expect(silentLogger.runId).toBe("");
	});
});

import pino, { type DestinationStream } from "pino";

/** Pino's levels, plus `silent` for a run that should emit nothing. */
const LOG_LEVELS = [
	"fatal",
	"error",
	"warn",
	"info",
	"debug",
	"trace",
	"silent",
] as const;

type LogLevel = (typeof LOG_LEVELS)[number];
type LogFields = Record<string, unknown>;

/**
 * A pino logger bound to one run id. Every line carries the id and structured
 * fields, so step events can be filtered or aggregated without parsing text.
 */
type RunLogger = {
	readonly runId: string;
	info(message: string, fields?: LogFields): void;
	warn(message: string, fields?: LogFields): void;
	error(message: string, fields?: LogFields): void;
};

function createRunLogger(
	runId: string,
	level: LogLevel = "info",
	destination?: DestinationStream,
): RunLogger {
	// Pino defaults to a numeric level. Keep the configured name on the line so
	// the log is readable without a lookup table.
	const options = {
		level,
		formatters: {
			level: (label: string) => ({ level: label }),
		},
	};
	const log = destination ? pino(options, destination) : pino(options);
	const child = log.child({ runId });

	return {
		runId,
		info: (message, fields) => child.info(fields ?? {}, message),
		warn: (message, fields) => child.warn(fields ?? {}, message),
		error: (message, fields) => child.error(fields ?? {}, message),
	};
}

/**
 * A no-op dependency for direct graph builds and tests that have no run to
 * report. `LOG_LEVEL=silent` is different: that is a real pino logger configured
 * to drop every line. The CLI always injects a real run logger.
 */
const silentLogger: RunLogger = {
	runId: "",
	info: () => {},
	warn: () => {},
	error: () => {},
};

export type { LogFields, LogLevel, RunLogger };
export { createRunLogger, LOG_LEVELS, silentLogger };

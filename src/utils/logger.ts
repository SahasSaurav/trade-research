import pino, { type DestinationStream } from "pino";

/** Pino's levels, plus `silent` for a run that should emit nothing. */
export const LOG_LEVELS = [
	"fatal",
	"error",
	"warn",
	"info",
	"debug",
	"trace",
	"silent",
] as const;

export type LogLevel = (typeof LOG_LEVELS)[number];
export type LogFields = Record<string, unknown>;

/**
 * A pino logger bound to one run id. Every line carries the id and structured
 * fields, so step events can be filtered or aggregated without parsing text.
 */
export type RunLogger = {
	readonly runId: string;
	info(message: string, fields?: LogFields): void;
	warn(message: string, fields?: LogFields): void;
	error(message: string, fields?: LogFields): void;
};

export function createRunLogger(
	runId: string,
	level: LogLevel = "info",
	destination?: DestinationStream,
): RunLogger {
	const log = destination ? pino({ level }, destination) : pino({ level });
	const child = log.child({ runId });

	return {
		runId,
		info: (message, fields) => child.info(fields ?? {}, message),
		warn: (message, fields) => child.warn(fields ?? {}, message),
		error: (message, fields) => child.error(fields ?? {}, message),
	};
}

/** For direct graph builds that have no run to report; the CLI always injects one. */
const silentLogger: RunLogger = {
	runId: "",
	info: () => {},
	warn: () => {},
	error: () => {},
};

export { silentLogger };

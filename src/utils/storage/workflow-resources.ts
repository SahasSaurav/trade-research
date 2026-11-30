import { loadConfig } from "@src/config/config.js";
import { errorMessage } from "@src/utils/errors.js";
import type { RunLogger } from "@src/utils/logger.js";
import {
	type CheckpointStore,
	type ContextStore,
	openCheckpointSaver,
	openContextStore,
} from "@src/utils/storage/context-store.js";

type Config = ReturnType<typeof loadConfig>;

/**
 * The store is an optimisation and a record, never the work — so a file that
 * cannot be opened is a warning, not a failed run. The alternative (throw) lets
 * a stale lock or a read-only volume take down a run that would otherwise
 * succeed.
 */
function openOrWarn<T>(
	logger: RunLogger,
	what: string,
	consequence: string,
	open: () => T,
): T | null {
	try {
		return open();
	} catch (error) {
		logger.warn(`${what} unavailable; ${consequence}`, {
			what,
			consequence,
			error: errorMessage(error),
		});
		return null;
	}
}

function openStore(config: Config, logger: RunLogger): ContextStore | null {
	const path = config.store.path;
	if (!path) return null;

	return openOrWarn(
		logger,
		"context store",
		"continuing without persistence",
		() =>
			openContextStore({
				path,
				pageTtlMs: config.store.pageTtlHours * 60 * 60 * 1000,
			}),
	);
}

/**
 * The checkpointer lives on the same file as the store, and opens only when the
 * store did — if the volume is not writable, a second handle fails the same way.
 */
function openCheckpoints(
	store: ContextStore | null,
	path: string | undefined,
	logger: RunLogger,
): CheckpointStore | null {
	if (!store || !path) return null;

	return openOrWarn(
		logger,
		"checkpoint store",
		"a crash will restart the run",
		() => openCheckpointSaver(path),
	);
}

export { openCheckpoints, openOrWarn, openStore };

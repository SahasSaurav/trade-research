/**
 * A bounded, expiring cache for page content fetched off the web.
 *
 * The four research branches overlap on the same pages, and every read is both
 * billed and re-sent on later model calls, so one reader is shared by all of
 * them. Entries expire because a quote page changes; the size is bounded because
 * a page is tens of kilobytes. Failures are the caller's problem: the extract
 * tool stores only successful reads, so an error never becomes permanent.
 */

const DEFAULT_MAX_ENTRIES = 64;
const DEFAULT_TTL_MS = 15 * 60 * 1000;

type UrlCacheOptions = {
	/** How many entries to keep before the least recently used one is dropped. */
	maxEntries?: number;
	/** How long an entry stays fresh, in milliseconds. */
	ttlMs?: number;
};

type UrlCache<T> = {
	/** The cached value, or undefined when the key is absent or expired. */
	get(key: string): T | undefined;
	set(key: string, value: T): void;
	clear(): void;
	readonly size: number;
};

function createUrlCache<T>(options: UrlCacheOptions = {}): UrlCache<T> {
	const maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
	const ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;

	// A Map iterates in insertion order, so the first key is the least recently
	// used and the last is the most recent. Re-inserting on a hit is what makes
	// eviction least-recently-used rather than first-in-first-out.
	const entries = new Map<string, { value: T; storedAt: number }>();

	return {
		get(key) {
			const entry = entries.get(key);
			if (!entry) return undefined;

			if (Date.now() - entry.storedAt > ttlMs) {
				entries.delete(key);
				return undefined;
			}

			entries.delete(key);
			entries.set(key, entry);
			return entry.value;
		},
		set(key, value) {
			entries.delete(key);
			entries.set(key, { value, storedAt: Date.now() });

			while (entries.size > maxEntries) {
				const oldest = entries.keys().next();
				if (oldest.done) break;
				entries.delete(oldest.value);
			}
		},
		clear() {
			entries.clear();
		},
		get size() {
			return entries.size;
		},
	};
}

export type { UrlCache, UrlCacheOptions };
export { createUrlCache };

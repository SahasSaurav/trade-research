import { LOG_LEVELS } from "@src/utils/logger.js";
import { z } from "zod";

const PROVIDERS = ["google-genai", "openai", "ollama", "xai"] as const;

/**
 * `provider/model`, or a bare model id that keeps the default provider.
 *
 * The split happens only when the first segment names a provider, so a model id
 * that itself contains a slash — `meta-llama/Llama-3-8b` — stays whole instead
 * of being read as a provider called `meta-llama`.
 */
const MODEL_REF = z
	.string()
	.min(1)
	.transform((value) => {
		const slash = value.indexOf("/");
		const provider = PROVIDERS.find((known) => known === value.slice(0, slash));
		return provider
			? { provider, name: value.slice(slash + 1) }
			: { provider: undefined, name: value };
	})
	.refine((ref) => ref.name.length > 0, {
		message: "a model reference needs a model id after the provider",
	});

const AppConfigSchema = z.object({
	app: z.object({
		name: z.string().min(1).default("trade-research"),
		env: z.enum(["development", "production", "test"]).default("development"),
	}),
	/** Pino's step log verbosity; `silent` turns run tracking output off. */
	logging: z.object({
		level: z.enum(LOG_LEVELS).default("info"),
	}),
	model: z.object({
		provider: z
			.enum(["google-genai", "openai", "ollama", "xai"])
			.default("ollama"),
		name: z.string().min(1).default("llama3.2"),
		temperature: z.coerce.number().min(0).max(2).default(0.7),
	}),
	/**
	 * Per-branch model overrides. Only the seven top-level agents are
	 * configurable; a subagent runs on its orchestrator's model.
	 */
	agents: z.object({
		financials: MODEL_REF.optional(),
		analyst: MODEL_REF.optional(),
		market: MODEL_REF.optional(),
		sentiment: MODEL_REF.optional(),
		debate: MODEL_REF.optional(),
		decision: MODEL_REF.optional(),
		summary: MODEL_REF.optional(),
	}),
	google: z.object({
		apiKey: z.string().min(1),
	}),
	openai: z.object({
		apiKey: z.string().min(1),
	}),
	xai: z.object({
		apiKey: z.string().min(1),
	}),
	ollama: z.object({
		baseUrl: z.string().default("http://localhost:11434"),
		/**
		 * Unset by default so the model's own context window keeps winning — a
		 * larger window still costs KV cache, which on Apple silicon decides
		 * whether a 12B model stays resident in unified memory.
		 */
		numCtx: z.coerce.number().int().min(1).optional(),
		/**
		 * Per-call output ceiling. A deep agent can otherwise generate until the
		 * server drops the request; this is a token cap, not a time limit.
		 */
		numPredict: z.coerce.number().int().min(1).default(4_096),
		/**
		 * gemma4 reasons before answering by default: its reasoning eats the
		 * generation budget and starves tool calls, so structured responses come
		 * back undefined. Off by default; a model that needs it can opt in.
		 */
		think: z
			.enum(["true", "false"])
			.default("false")
			.transform((value) => value === "true"),
	}),
	tavily: z.object({
		apiKey: z.string().min(1),
	}),
	/** Search result sizing. On a local provider Tavily credits are the whole
	 * cost model. chunksPerSource is only honoured at searchDepth "advanced". */
	search: z.object({
		reference: z.object({
			maxResults: z.coerce.number().int().min(1).default(5),
			chunksPerSource: z.coerce.number().int().min(1).default(1),
			searchDepth: z.enum(["basic", "advanced"]).default("advanced"),
		}),
		news: z.object({
			maxResults: z.coerce.number().int().min(1).default(5),
			/**
			 * The starting window for the two sentiment branches, not a ceiling:
			 * the agent's own `timeRange` wins.
			 */
			timeRange: z.enum(["day", "week", "month", "year"]).default("month"),
		}),
	}),
	/**
	 * Each budget re-runs a whole agent, so it multiplies cost rather than
	 * adding to it. researchAttempts floors at 1 — zero retries is a choice,
	 * zero attempts is not a run at all.
	 */
	budgets: z.object({
		analystAttempts: z.coerce.number().int().min(0).max(5).default(2),
		researchAttempts: z.coerce.number().int().min(1).max(5).default(3),
	}),
	/**
	 * Where the research agents compact their transcript. The trigger is in
	 * tokens because local models publish no window, and deepagents' 170k
	 * fallback is reached only after the request overflows. Set it to roughly
	 * 40% of OLLAMA_NUM_CTX for a local model.
	 */
	context: z.object({
		summaryTriggerTokens: z.coerce.number().int().min(1_000).default(60_000),
		/** Messages kept verbatim after a compaction; everything older is summarised. */
		keepMessages: z.coerce.number().int().min(1).default(6),
		/** The model that writes the summary; unset inherits the agent's own. */
		summarizerModel: MODEL_REF.optional(),
	}),
	/**
	 * The SQLite context store. Off unless a path is given, because a cache that
	 * outlives the process changes what the next run sees. `pageTtlHours: 0`
	 * keeps the run record but leaves `open_url` on the in-memory cache.
	 */
	store: z.object({
		path: z.string().min(1).optional(),
		pageTtlHours: z.coerce.number().min(0).default(12),
	}),
});

type AppConfig = z.infer<typeof AppConfigSchema>;

class ConfigError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "ConfigError";
	}
}

function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
	const configs = {
		app: {
			name: env.APP_NAME,
			env: env.APP_ENV,
		},
		logging: {
			level: env.LOG_LEVEL,
		},
		model: {
			provider: env.MODEL_PROVIDER,
			name: env.MODEL_NAME,
			temperature: env.MODEL_TEMPERATURE,
		},
		agents: {
			financials: env.MODEL_FINANCIALS,
			analyst: env.MODEL_ANALYST,
			market: env.MODEL_MARKET,
			sentiment: env.MODEL_SENTIMENT,
			debate: env.MODEL_DEBATE,
			decision: env.MODEL_DECISION,
			summary: env.MODEL_SUMMARY,
		},
		google: {
			apiKey: env.GOOGLE_API_KEY,
		},
		openai: {
			apiKey: env.OPENAI_API_KEY,
		},
		xai: {
			apiKey: env.XAI_API_KEY,
		},
		ollama: {
			baseUrl: env.OLLAMA_BASE_URL,
			numCtx: env.OLLAMA_NUM_CTX,
			numPredict: env.OLLAMA_NUM_PREDICT,
			think: env.OLLAMA_THINK,
		},
		tavily: {
			apiKey: env.TAVILY_API_KEY,
		},
		search: {
			reference: {
				maxResults: env.SEARCH_REFERENCE_MAX_RESULTS,
				chunksPerSource: env.SEARCH_REFERENCE_CHUNKS_PER_SOURCE,
				searchDepth: env.SEARCH_REFERENCE_DEPTH,
			},
			news: {
				maxResults: env.SEARCH_NEWS_MAX_RESULTS,
				timeRange: env.SEARCH_NEWS_TIME_RANGE,
			},
		},
		budgets: {
			analystAttempts: env.BUDGET_ANALYST_ATTEMPTS,
			researchAttempts: env.BUDGET_RESEARCH_ATTEMPTS,
		},
		context: {
			summaryTriggerTokens: env.CONTEXT_SUMMARY_TRIGGER_TOKENS,
			keepMessages: env.CONTEXT_KEEP_MESSAGES,
			summarizerModel: env.CONTEXT_SUMMARIZER_MODEL,
		},
		store: {
			path: env.CONTEXT_DB_PATH,
			pageTtlHours: env.CONTEXT_DB_PAGE_TTL_HOURS,
		},
	};

	const result = AppConfigSchema.safeParse(configs);
	if (!result.success) {
		throw new ConfigError(
			`Invalid environment configuration:\n${z.prettifyError(result.error)}`,
		);
	}
	return result.data;
}

const getConfig = (): AppConfig => loadConfig();

export type { AppConfig };
export { ConfigError, getConfig, loadConfig };

# AGENTS.md

Project and agent instructions for this repository. System design lives in
[ARCHITECTURE.md](ARCHITECTURE.md); the graph picture in
[WORKFLOW.md](WORKFLOW.md); setup/usage in [README.md](README.md);
conventions in [prefrence.md](prefrence.md).

## Project

`trade-research` is a multi-agent LangGraph pipeline that researches a stock ticker
and produces a cited buy/hold/avoid decision, a trade plan and a prose note,
rendered as a terminal report. Seven agents run as nodes in one explicit
`StateGraph`; four are deep agents (`createDeepAgent`), the other three are
plain `createAgent` or deterministic nodes.

## Commands

| Command                     | What it does                                       |
| --------------------------- | -------------------------------------------------- |
| `npm run dev` / `npm start` | Run the pipeline once (ticker hardcoded to `AMZN`) |
| `npm test`                  | Vitest suite                                       |
| `npm run check`             | Lint + format check + typecheck                    |
| `npm run typecheck`         | `tsc --noEmit`                                     |
| `npm run build`             | `tsc` compile to a runnable `dist/`                |

## Architecture rules

Invariants the pipeline depends on — do not break these:

- One folder per agent: `src/agents/<agent>/{agent,node,prompt,schema,tool}.ts`.
- Vendor and data helpers live in `src/utils/` (`src/utils/yahoo/` for the
  Yahoo payload helpers, `src/utils/indicators.ts` for the pure technical
  indicators, `src/utils/llm/provider.ts` and `src/utils/llm/model.ts` for the chat
  clients), not as a feature — they are shared plumbing, not an agent. The
  agent-facing tools stay in the feature that calls them, one `tool.ts` per
  feature (e.g. `src/agents/market/tool.ts`).
- Agents return **structured output** via `responseFormat: toolStrategy(schema)`;
  nodes read `result.structuredResponse`.
- Orchestration stays in the explicit `StateGraph` — keep it deterministic.
- One shared agent contract: langchain's `ReactAgent<AgentTypeConfig<T>>`,
  parameterised by the node's artifact type. `createAgent` and `createDeepAgent`
  both satisfy it — no widened `any`, no custom wrapper type.
- Configuration goes through `loadConfig`; never bake secrets or `.env`.
- Persistence is the opt-in SQLite context store (`src/utils/storage/context-store.ts`):
  page cache, run record, checkpoints. It is **derived data** — a run must
  produce the same artifacts with it off, and nothing in the graph may read it
  as authoritative. Tables we own carry `id`, `created_at`, `updated_at`,
  `deleted_at`, and deletes are tombstones.

All other conventions — tooling, code/comment style, determinism and failure
handling — live in [prefrence.md](prefrence.md).

## The agents

| Agent            | Path                                             | Built with                       | Tools                                                                                                     | Role                                           |
| ---------------- | ------------------------------------------------ | -------------------------------- | --------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| **financials**   | `src/agents/financials/`                         | `createDeepAgent`                | reference search + `open_url`, `compute_valuation_multiples`, Yahoo quote/fundamentals/statements/insider | Valuation multiples + statements, insiders     |
| **analyst**      | `src/agents/analyst/`                            | `createDeepAgent`                | reference search + `open_url`, Yahoo consensus                                                            | Sell-side consensus, targets, ratings          |
| **sentiment**    | `src/agents/sentiment/`                          | deterministic node               | two native subagents, invoked in parallel                                                                 | Merged sentiment artifact                      |
| ↳ news-sentiment | `src/agents/sentiment/subagents/news-sentiment/` | `createAgent` (native subagent)  | news search + `open_url`                                                                                  | Recent news tone                               |
| ↳ geopolitical   | `src/agents/sentiment/subagents/geopolitical/`   | `createAgent` (native subagent)  | news search + `open_url`                                                                                  | Geopolitical / macro risk                      |
| **market**       | `src/agents/market/`                             | `createDeepAgent`                | reference search + `open_url`, Yahoo quote/technicals                                                     | Technicals: trend, levels, indicators          |
| **debate**       | `src/agents/debate/`                             | `createDeepAgent` (orchestrator) | none — delegates to subagents                                                                             | Bull vs. bear over the evidence                |
| ↳ bull           | `src/agents/debate/subagents/bull/`              | `createAgent` (native subagent)  | none                                                                                                      | Bull case + its risk posture                   |
| ↳ bear           | `src/agents/debate/subagents/bear/`              | `createAgent` (native subagent)  | none                                                                                                      | Bear case; rebuts the bull, + its risk posture |
| **decision**     | `src/agents/decision/`                           | `createAgent`                    | none                                                                                                      | Call + fair value + execution plan             |
| **summary**      | `src/agents/summary/`                            | `createAgent`                    | none                                                                                                      | Prose analyst note                             |

### Deep vs. shallow

Four agents are deep (`createDeepAgent`): financials, analyst, market and debate.
They plan — and, for debate, delegate — inside their node. The other three nodes
are deterministic or shallow (`createAgent`): sentiment merges its two subagents'
structured evidence in code; decision and summary are transform passes. The four
native subagents (news-sentiment, geopolitical, bull, bear) are self-contained
runnables; the deep orchestrator picks bull/bear by name through the `task` tool,
while the sentiment node invokes its branches directly and in parallel. A shallow
agent may still carry tools and a skill; it has no planner. Subagents have no
model key of their own: they inherit their orchestrator's client.

### How an agent is built

```ts
createDeepAgent({
	model, // the branch's model: shared unless MODEL_<AGENT> overrides
	tools: [search, computeValuationMultiples],
	systemPrompt: FINANCIALS_SYSTEM_PROMPT,
	responseFormat: toolStrategy(financialsSchema), // structured output
	middleware: [
		// read_file only: the skill is read by path, never scanned
		createFilesystemMiddleware({
			backend: files,
			tools: SKILL_TOOLS,
			permissions: SKILL_PERMISSIONS, // read-only inside the skill folder
		}),
		// explicit token trigger; the summary keeps every figure verbatim
		createSummarizationMiddleware({ ...compaction }),
	],
	backend: files,
	skills: [`${SKILL_DIR}/`], // this agent's one skill
});
```

- **Nested subagents:** the sentiment node invokes its two branches directly and
  in parallel, then parses their structured responses in code. The debate
  orchestrator delegates through the `deepagents` `task` tool and only collects
  the two cases (see [ARCHITECTURE.md](ARCHITECTURE.md#sentiment-branches)).
- **No todo middleware.** The procedure is fixed by the prompt and skill, so the
  list only restated it while its schema rode along in every request.
- **Prompt holds the contract, skill holds the procedure.** Every agent that does
  research (financials, analyst, market, and the news-sentiment and geopolitical
  subagents) keeps its role, scope, hard rules and guardrails in
  `src/agents/<agent>/prompt.ts`, and the how-to — search strategy, sources,
  verification, grading, field rules, examples — in `skills/<name>/SKILL.md`, read
  from disk at runtime under a read-only filesystem confined to that agent's own
  folder. Deep tables live in the `references/` files beside it. Folder name must
  equal the skill's frontmatter `name`. The two sentiment branches own their
  skills; the debate orchestrator has none — it only delegates, so its prompt is
  the whole contract.

## Deep agents — when they are used

`createDeepAgent` is adopted only where planning or delegation earns its
overhead, and the `StateGraph` still owns orchestration — a deep agent only plans
inside a node. It supports `responseFormat: toolStrategy(schema)`, so the
structured-output contract holds.

The benefit is gated on model strength: the default small local models loop,
misuse the planner and emit invalid structured output, so use a frontier model
before trusting these branches. Adoption was staged one agent per commit
(`analyst` → `sentiment` → `market` → `financials` → `debate`), each
independently revertible.

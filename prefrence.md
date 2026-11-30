# Preferences / Conventions

Conventions to follow when contributing to this repo. Project instructions and
architecture invariants are in [AGENTS.md](AGENTS.md); system design in
[ARCHITECTURE.md](ARCHITECTURE.md); setup/usage in [README.md](README.md).

## Language and tooling

- **TypeScript**, `strict`, ESM (`"module": "nodenext"`).
- Run via **`tsx`** in development (`npm start`, `npm run dev`). `npm run build`
  compiles to `dist/` and rewrites the `@src/*` aliases to relative paths
  (`scripts/rewrite-src-aliases.mjs`), so the built output runs on plain `node`
  and is what the Docker image executes.
- **Lint / format:** oxlint + a local ESLint export rule + oxfmt (tabs).
  `npm run check` = lint + `format:check` + `typecheck`.
- **Tests:** vitest (`npm test`).
- **Dependencies:** anything the running code imports goes in `dependencies`; tools
  used only to build, test, lint or format (`typescript`, `vitest`, `oxlint`,
  `oxfmt`, `tsx`) go in `devDependencies`, so the Docker runtime stage
  (`npm ci --omit=dev`) stays free of them. Declare every package you import
  directly — never lean on a transitive or auto-installed peer dependency.
- **Commits:** Conventional Commits — `feat`, `fix`, `refactor`, `chore`, `perf`,
  `build`, `test`.
- **Docker:** `node:26-alpine`, multi-stage, non-root `node` user, secrets via env
  only.

## Code and comment style

- Comments explain **why**, not what; keep them short.
- Prefer named exports; avoid `default` exports. Keep all exports at the end of
  the file and split `export type { ... }` from `export { ... }`; the ESLint rule
  `local/exports-at-end` enforces both.
- Don't add a dependency unless it removes more complexity than it adds.

## Determinism

- Compute numbers in code, not in prompts: valuation multiples
  (`compute_valuation_multiples`) and sentiment scoring (`scoreSentimentSources`)
  are deterministic on purpose. The sentiment orchestrator may collect sources, but
  it never sets the score.
- Render the report from structured artifacts, never from model prose.

## Failure handling

- Nodes have no timeout; any wall-clock limit belongs to the caller. A provider
  error in a research node propagates; the sentiment orchestrator's subagent
  failures are recorded in its artifact.
- Only retry **transient** provider errors (see `runResearch`).

## Changes

- Land changes **one agent per commit** and keep each independently revertible.

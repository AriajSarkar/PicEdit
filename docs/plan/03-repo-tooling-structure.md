# 03 — Repository Tooling, Upgrades & Structure Plan

> **Scope:** Planning document only (no code or config changes applied yet, except adding `temp/` to `.gitignore`).
> **Baseline:** Branch `feat/mobile-resizer-pwa-share` at `cc94b18`, compared against `origin/main` and `origin/dev` (`50f4d97`).
> **Local toolchain observed:** `bun 1.4.5`, `rustc 1.100.1 (2026-11-25)`, `wasm-pack 0.15.2`, no `node` binary in `PATH` (Bun-only environment).

---

## 1. `winpop` Standards & Universal `AGENTS.md` Plan

Reference repo inspected: the reference template repo (`winpop`). It uses a single canonical `AGENTS.md` plus portable `.agents/skills/` definitions, mirrored via thin pointers so every AI coding harness reads identical rules.

### 1.1 What to Adopt / Adapt from `winpop`

| Source in `winpop` | Action for PicEdit | Adaptation Notes |
| --- | --- | --- |
| `AGENTS.md` | **Create** `/AGENTS.md` (single source of truth) | Replace Tauri/Vite+/Linux telemetry rules with PicEdit rules: Next.js 16 static export (`output: 'export'`), Bun-only, Tailwind v4 `@theme inline`, `motion/react`, Rust/WASM workspace (5 active crates after removing `server`), domain-module isolation, `<= 300` LOC target / `> 500` split, verification commands (`bun run lint`, `bun run tailwind:check`, `bun run format:check`, `bun run typecheck`, `bun run build:next`, `cargo fmt/clippy/test`). |
| `.agents/skills/code-quality/SKILL.md` | **Copy & adapt** to `.agents/skills/code-quality/SKILL.md` | Already conceptually descended from PicEdit's quality rules; keep DRY, SRP, `<= 300` LOC target, barrel re-exports, import hierarchy, and add PicEdit's `useBatchProcessor` / `WorkerPoolBridge` / pure `src/lib/` rules. |
| `.agents/skills/minimal-change/SKILL.md` | **Copy verbatim** (trim Tauri references in step 5 validation command list) | Enforces narrow diffs, algorithmic complexity review, stop conditions, and no speculative cleanups/comments. |
| `.agents/skills/frontend-design/SKILL.md` | **Adapt** to `.agents/skills/frontend-design/SKILL.md` | Keep render-performance, local-state, and deliberate-craft guidance; swap Windows 11 Fluent references for PicEdit's **Obsidian Studio** design system (`#09090b` / `#e07a5f` copper, Outfit + Fira Code, `@theme inline` tokens). |
| `CLAUDE.md` (`@AGENTS.md`) | **Replace** current 37-line `CLAUDE.md` with `@AGENTS.md` | Eliminates duplicated stale instructions (current `CLAUDE.md` omits `img-converter`, still references ESLint/Prettier, and points at `.github/copilot-instructions.md`). |
| `GEMINI.md` (`@AGENTS.md`) | **Create** `GEMINI.md` containing `@AGENTS.md` | Gives Gemini CLI / Antigravity the same canonical instructions. |
| `.cursor/rules/winpop.mdc` | **Adapt** to `.cursor/rules/picedit.mdc` | Short `alwaysApply: true` rule referencing `AGENTS.md` and `.agents/skills/`. |
| `.claude/skills/`, `.gemini/skills/`, `.cursor/skills/` | **Optional thin sync script or symlinks** | Prefer symlinks only if contributors stay on POSIX; on mixed Windows/Linux setups, generate copies via `bun scripts/sync-agent-skills.ts` (never hand-edit copies) OR rely on harnesses that natively read `.agents/skills/` + `@AGENTS.md`. |
| `.github/workflows/ci.yml` conventions | **Adopt** | Add `FORCE_JAVASCRIPT_ACTIONS_TO_NODE24: "true"`, `paths-ignore: ["**/*.md", "LICENSE", "NOTICE"]`, `concurrency` cancel-in-progress, `Swatinem/rust-cache@v2` with `save-if: main`, `actions/cache` for `~/.bun/install/cache`, and `cargo clippy --workspace --all-targets -- -D warnings`. |
| Repo hygiene rules in `AGENTS.md` | **Adopt verbatim** | Never commit personal usernames, absolute home paths, emails, secrets, tokens, or proprietary assets. |

**Do NOT copy from `winpop`:**
- `.lex` isolation rules, `/proc`/`/sys` telemetry rules, `VERSIONS.toml` / `build.toml` / Debian packaging / `vite-plus` (`vp`) toolchain (PicEdit uses Next.js, not Vite).
- `winpop`'s `.gitignore` pattern of ignoring `.github/PLAN.md` (PicEdit keeps public roadmaps in `docs/plan/` intentionally, while `temp/` and `progress.md` remain untracked).

### 1.2 Exact Leftover / Garbage Files to Delete in PicEdit

| Path | Tracked? | Reason to Delete |
| --- | --- | --- |
| `.claude/init/SKILL.md` | Yes | Stale Claude-specific onboarding skill (misses `img-converter`, claims 5 WASM crates while `wasm/Cargo.toml` has 6, hardcodes ESLint/Prettier and committed `public/wasm/`). |
| `.claude/skills/code-quality.md` | Yes | Duplicate of `.github/skills/code-quality.md` (already drifted: 183 vs 178 lines); replaced by `.agents/skills/code-quality/SKILL.md`. |
| `.claude/settings.json` | Yes | Claude Code plugin toggles (`typescript-lsp@claude-plugins-official`, `frontend-design@claude-plugins-official`) — personal harness preference, not repo config. |
| `.github/copilot-instructions.md` | Yes | 153-line stale Copilot-only doc (misses `img-converter`, `converter` crate, Bun migration nuances); replaced by `/AGENTS.md`. Keep a 1-line pointer only if GitHub Copilot review requires it, otherwise delete cleanly. |
| `.github/skills/code-quality.md` | Yes | Replaced by `.agents/skills/code-quality/SKILL.md`. |
| `CLAUDE.md` (existing body) | Yes | Replace body with single line `@AGENTS.md` (do not leave duplicated quick-ref docs). |
| `.prettierignore`, `.prettierrc` | Yes | Deleted during the `oxfmt` migration (Section 3). |
| `eslint.config.mjs` | Yes | Deleted during the `oxlint` migration (Section 3). |
| `.claude/settings.local.json` | No (gitignored) | Leave untouched on user's machine; keep `.claude/settings.local.json` in `.gitignore`. |
| `progress.md` | No (untracked) | **Leave untouched** per user instruction. |

---

## 2. Latest Versions & Tooling Upgrade Matrix (Late 2026)

| Package / Tool | Current in Repo | Latest Stable (Dec 2026) | Key Gains / Features | Breaking Changes & Gotchas |
| --- | --- | --- | --- | --- |
| `next` / `eslint-config-next` | `16.1.6` | `16.5.x` (Active LTS; Next 17 not yet stable) | Stable **Turbopack** default for dev & build (2–5× faster builds, persistent FS cache, up to 10× Fast Refresh); stable opt-in **React Compiler** (`reactCompiler: true`). | Set `cacheComponents: false` explicitly if needed — Next 16's `"use cache"` / partial prerendering features conflict with `output: 'export'`. Ensure `/* turbopackIgnore: true */` is on **all** dynamic runtime `import()` calls (`wasmLoader.ts`, `compressionWorker.ts`, `worker.ts`), not just `conversionWorker.ts`. Remove `eslint-config-next` after `oxlint` migration. |
| `react` / `react-dom` | `19.2.3` | `19.3.1` | React Compiler ecosystem stability, stable View Transitions, bug fixes. | Verify `motion` peer deps and `@imgly/background-removal` compatibility; bump `@types/react` (`19.3.4`) and `@types/react-dom` (`19.3.0`) together. |
| `tailwindcss` / `@tailwindcss/postcss` | `^4.2.1` | `^4.3.5` | Oxide engine perf improvements and v4 fixes (same CSS-first `@theme inline` config). | Check for deprecated utility warnings once canonical-class linting is enabled. |
| `typescript` | `^5.9.3` | `^7.1.2` | **Native Go compiler (`tsgo` folded into `tsc`)** — **8–12× faster** type-checking and drastically lower memory via shared-memory parallelism. | TS 6.0 removed legacy deprecated flags (ensure explicit `types`, clean `moduleResolution: "bundler"`, `baseUrl` absent). Test Next.js `16.5.x` build plugin compatibility with TS 7.x; if `next build` complains about JS TS API, temporarily pin `typescript` to `6.x` for Next plugin while running `oxlint --type-check` / `tsgo` for typechecking, or wait for Next 16.5 TS 7 patch. |
| `oxlint` | — (new) | `1.100.0` | Rust-based linter (50–100× faster than ESLint), `typeAware: true` & `typeCheck: true`, ESLint-compatible `jsPlugins`. | Verify React Hooks rules (`rules-of-hooks`, `exhaustive-deps`) parity with `eslint-config-next`. |
| `oxfmt` | — (new) | `0.85.0` | Rust-based Prettier replacement with **built-in `sortTailwindcss`** option (no Prettier plugin needed). | Verify tab indentation (`useTabs: true`, `tabWidth: 4`) and canonical CSS class handling (sorting ≠ canonicalizing; see Section 3.3). |
| `bun` | `1.4.5` (local) | `1.5.0` | Built-in `bun check` / `bun fmt` options, faster installs & runtime. | Keep `devEngines.packageManager` aligned if desired (like `winpop`), pin in CI via `oven-sh/setup-bun@v2` (`bun-version: "1.5.0"`). Do **not** restore `pnpm` from `dev` branch! |
| `wasm-pack` | `0.15.2` (local) | `0.15.2` | Already current. Supports `--no-gitignore --no-pack`. | Pin version in CI (`cargo-binstall` or installer script) instead of `jetli/wasm-pack-action@v0.4.0` (stale action). |
| `motion` | `^12.34.5` | `^15.0.3` | Latest React 19 compatibility, animation engine improvements. | **Major bump (v12 → v15 — 3 majors!)**: audit release notes for `AnimatePresence`, `layout`, `whileHover`, and `motion/react` import changes; test `CompareSlider`, `ComparisonResults`, and `VisualResizerModal` interactively. Do **not** bundle this with TS 7/Next upgrades. |
| `@imgly/background-removal` | `^1.7.0` | `1.7.0` | Already current. | Still requires fetch interception or custom publicPath hosting because no `customFetch` hook exists (see Doc 04). |
| `@types/node` | `^25.3.3` | `^26.6.x` | Matches latest Node APIs in build scripts. | Upgrade alongside TS 7. |
| `@huggingface/transformers` | `^3.8.1` | Audit first | **Zero imports anywhere in `src/`!** Currently listed in `package.json` `dependencies` + `trustedDependencies: ["onnxruntime-node", "protobufjs"]`. | Verify via `bun pm ls` / `bun why` whether anything needs it; if unused, remove it to shrink install time and drop `onnxruntime-node` native postinstall risk. |

### 2.1 Recommended Upgrade Order (Separate Focused PRs)

1. **PR 1 — Hygiene & Dead Code:** `AGENTS.md`, delete `.claude/*` / `.github/copilot-instructions.md`, `git worktree prune`, remove unused `src/lib/workerPool.ts` and `src/bg-remover/server/` (+ verify `@huggingface/transformers`).
2. **PR 2 — Patch/Minor Framework Bump:** `next@16.5.x`, `react@19.3.1`, `react-dom@19.3.1`, `@types/react*`, `tailwindcss@4.3.5`, `@tailwindcss/postcss@4.3.5`, add `/* turbopackIgnore: true */` to dynamic imports, set `cacheComponents: false` if needed.
3. **PR 3 — `oxlint` + `oxfmt` Migration:** replace ESLint + Prettier + Tailwind sorting plugins (Section 3).
4. **PR 4 — `tsconfig` Strictness + TS 7.x:** enable strict flags incrementally, add `tsconfig.worker.json` to remove all 8 `@ts-expect-error`, then upgrade to TypeScript `7.1.2` (Section 4).
5. **PR 5 — `motion@15` Upgrade (Isolated):** audit breaking changes, smoke-test animations across all 4 tools.
6. **PR 6 — Optional React Compiler Trial:** enable `reactCompiler: true` in `next.config.ts` with `babel-plugin-react-compiler` only after verifying zero Rules-of-React violations and benchmarking bundle size & interaction latency.
7. **PR 7 — WASM CI Architecture:** stop committing `public/wasm/` (Section 6).

---

## 3. `oxlint` + `oxfmt` Migration Plan (Replacing ESLint + Prettier)

### 3.1 Packages

**Remove:**
- `eslint`
- `eslint-config-next`
- `eslint-config-prettier`
- `eslint-plugin-tailwind-canonical-classes`
- `prettier`
- `prettier-plugin-tailwindcss-canonical-classes`

**Add (`devDependencies`):**
- `oxlint` (`^1.100.0`)
- `oxfmt` (`^0.85.0`)
- `oxlint-tailwindcss` (Tailwind v4 design-system aware canonical + conflict + unknown-class linter; fallback alternative: `tailwind-lint`, which `winpop` uses)

### 3.2 Target Configuration Files

**`.oxlintrc.json`:**
```json
{
	"$schema": "./node_modules/oxlint/configuration_schema.json",
	"ignorePatterns": [
		".next/**",
		"out/**",
		"build/**",
		"next-env.d.ts",
		"public/wasm/**",
		"public/workers/**",
		"wasm/target/**"
	],
	"plugins": ["typescript", "react", "react-perf", "import", "jsx-a11y", "nextjs"],
	"jsPlugins": ["oxlint-tailwindcss"],
	"settings": {
		"tailwindcss": {
			"entryPoint": "src/app/globals.css"
		}
	},
	"options": {
		"typeAware": true,
		"typeCheck": true
	},
	"rules": {
		"eqeqeq": "error",
		"no-var": "error",
		"no-debugger": "error",
		"no-duplicate-case": "error",
		"no-fallthrough": "error",
		"use-isnan": "error",
		"valid-typeof": "error",
		"no-empty": "warn",
		"no-unused-vars": ["error", { "argsIgnorePattern": "^_" }],
		"typescript/no-explicit-any": "warn",
		"react/rules-of-hooks": "error",
		"react/exhaustive-deps": "warn",
		"react/no-danger": "warn",
		"nextjs/no-img-element": "off",
		"import/no-cycle": "error",
		"tailwindcss/enforce-canonical": "warn",
		"tailwindcss/no-conflicting-classes": "error",
		"tailwindcss/no-unknown-classes": "error",
		"tailwindcss/no-deprecated-classes": "error"
	}
}
```
> **Note:** Turning `nextjs/no-img-element` `"off"` eliminates all 7 redundant `/* eslint-disable @next/next/no-img-element */` comments across PicEdit (static export uses `images: { unoptimized: true }` intentionally). Turning `import/no-cycle` `"error"` prevents regressions like `src/lib/` ↔ `src/hooks/`. Keep `react-hooks/refs` / React Compiler purity checks enabled if available in `oxlint@1.100` (verify rule names against `oxlint --rules` during PR 3).

**`.oxfmtrc.json`:**
```json
{
	"semi": true,
	"singleQuote": true,
	"trailingComma": "all",
	"printWidth": 100,
	"tabWidth": 4,
	"useTabs": true,
	"bracketSpacing": true,
	"arrowParens": "always",
	"endOfLine": "lf",
	"sortTailwindcss": {
		"attributes": ["class", "className"],
		"functions": ["clsx", "cn"]
	},
	"ignorePatterns": [
		".next/**",
		"out/**",
		"build/**",
		"public/wasm/**",
		"public/workers/**",
		"wasm/target/**",
		"bun.lock",
		"*.wasm"
	]
}
```

### 3.3 Tailwind Canonical Classes Gap & Solution

`oxfmt`'s built-in `sortTailwindcss` handles **class ordering**, matching `prettier-plugin-tailwindcss`, **not** canonicalization (e.g., turning `text-(--accent)` → `text-accent` or `h-[16px]` → `h-4`). Three viable options:

| Option | Canonicalization | Auto-fix | Theme `@theme inline` Aware | Speed | Recommendation |
| --- | --- | --- | --- | --- | --- |
| **`oxlint-tailwindcss`** (`jsPlugins`) | Yes (`enforce-canonical`) | Yes (`--fix`) | Yes (`entryPoint: src/app/globals.css`) | Fast (single AST pass in `oxlint`) | **Primary choice** — also catches conflicting, unknown, and deprecated v4 utilities. |
| **`oxlint-plugin-tailwind-canonical`** (`jsPlugins`) | Yes | Yes | Verify CSS path config | Fast | Backup if `oxlint-tailwindcss` has edge cases with custom utilities like `.glass` / `.card`. |
| **`tailwind-lint`** (CLI, used by `winpop`) | Yes (separate step) | Yes (`--fix`) | Yes | Fast standalone CLI | Fallback if JS plugin API drifts on `oxlint@1.100`. |

### 3.4 Updated `package.json` Scripts & CI Checks

```json
{
	"lint": "oxlint --deny-warnings src scripts",
	"lint:fix": "oxlint --fix src scripts",
	"typecheck": "tsc --noEmit -p tsconfig.json && tsc --noEmit -p tsconfig.worker.json",
	"format": "bun scripts/format.mjs",
	"format:check": "bun scripts/format.mjs --check",
	"format:web": "oxfmt src scripts next.config.ts postcss.config.mjs",
	"format:rust": "cargo fmt --manifest-path wasm/Cargo.toml --all"
}
```
Update `scripts/format.mjs` to invoke `oxfmt --check` / `oxfmt` instead of `bunx prettier`.
CI check sequence (PRs and `main`):
1. `bun run lint`
2. `bun run format:check`
3. `bun run typecheck`
4. `bun run build:next` (after fetching WASM artifact or stub check)
5. `cargo fmt --manifest-path wasm/Cargo.toml --all -- --check && cargo clippy --manifest-path wasm/Cargo.toml --workspace --all-targets -- -D warnings && cargo test --manifest-path wasm/Cargo.toml --workspace`

---

## 4. Full `tsconfig.json` Strictness Plan

### 4.1 Audit of Current `tsconfig.json`

| Flag | Current | Proposed | Why |
| --- | --- | --- | --- |
| `target` | `ES2017` | `ES2022` | Modern browsers already required for WASM + `OffscreenCanvas` + `createImageBitmap`; smaller output, native class fields & `Object.hasOwn`. |
| `lib` | `["dom", "dom.iterable", "esnext"]` | `["ESNext", "DOM", "DOM.Iterable"]` (main) / `["ESNext", "WebWorker"]` (workers!) | Separates `Window.postMessage` from `DedicatedWorkerGlobalScope.postMessage`, **eliminating all 8 `// @ts-expect-error transferable` hacks**. |
| `strict` | `true` | `true` | Keep. |
| `noUncheckedIndexedAccess` | *absent* | `true` | Catches unsafe array/record indexing in `pdfBuilder.ts`, `workerPoolBridge.ts` (`this.pool[0]`), `dimensions.ts`, etc. |
| `exactOptionalPropertyTypes` | *absent* | `true` | Matches `winpop`; prevents silent `undefined` assignment on optional config/props (notably `BatchItem.error?: string` where `useBatchProcessor.ts` currently assigns `error: undefined`). |
| `verbatimModuleSyntax` | *absent* | `true` | Forces `import type` cleanly; speeds up Bun/Turbopack/oxlint stripping. |
| `noUnusedLocals` | *absent* | `true` | Removes dead variables/helpers immediately. |
| `noUnusedParameters` | *absent* | `true` | Enforces `_` prefix convention. |
| `noImplicitOverride` | *absent* | `true` | Safe inheritance hygiene. |
| `noImplicitReturns` | *absent* | `true` | Catches missing return branches in worker handlers/encoders. |
| `noFallthroughCasesInSwitch` | *absent* | `true` | Matches `winpop` & prevents silent switch bugs in format encoders. |
| `noPropertyAccessFromIndexSignature` | *absent* | `true` | Explicit bracket access for dynamic maps (`modules['pre-refinement']`). |
| `allowUnreachableCode` / `allowUnusedLabels` | *absent* | `false` / `false` | Dead-branch protection. |
| `forceConsistentCasingInFileNames` | *absent* | `true` | Critical across Linux CI and Windows contributors. |
| `noEmitOnError` | *absent* | `true` | Safety. |
| `erasableSyntaxOnly` | *absent* | `true` (opt-in once enums checked) | Ensures compatibility with Node/Bun strip-only TS execution. Audit for `enum` declarations first. |
| `allowJs` | `true` | `false` (unless needed) | Everything in `src/` is TS/TSX; `public/coi-serviceworker.js` is excluded. |
| `skipLibCheck` | `true` | `true` | Keep for third-party `.d.ts` pragmatism. |
| `paths` | Missing `@/img-converter/*`! | Single `@/*: ["./src/*"]` (drop redundant per-feature aliases!) | Current `paths` lists `bg-remover`, `img-compressor`, `img-resizer`, omits `img-converter`, and duplicates `@/*`. Simplifying to `@/*` keeps aliases consistent. |
| `include` | `**/*.ts`, `**/*.tsx` | `src`, `next.config.ts`, `next-env.d.ts`, `.next/types/**/*.ts` (exclude `**/*Worker.ts`, `**/worker.ts` from DOM config!) | Prevents DOM globals leaking into workers. |

### 4.2 Companion `tsconfig.worker.json`

```json
{
	"extends": "./tsconfig.json",
	"compilerOptions": {
		"lib": ["ESNext", "WebWorker"],
		"types": [],
		"jsx": "preserve",
		"paths": {
			"@/*": ["./src/*"]
		}
	},
	"include": [
		"src/**/*Worker.ts",
		"src/**/worker.ts",
		"src/img-converter/lib/formatEncoders.ts",
		"src/img-converter/lib/pdfBuilder.ts",
		"src/img-converter/lib/workerTypes.ts",
		"public/wasm/**/*.d.ts"
	],
	"exclude": ["node_modules", "out", ".next"]
}
```
Include `public/wasm/**/*.d.ts` (or typed wrapper interfaces in `src/types/wasm.ts`) so `wasmModule` calls stop needing `// eslint-disable-next-line @typescript-eslint/no-explicit-any` (currently in 6 files!).

### 4.3 Incremental Fix Order

1. Clean `paths` to `@/*` and fix `include`/`exclude` + add `tsconfig.worker.json` (kills all 8 `@ts-expect-error transferable`).
2. Enable `verbatimModuleSyntax`, `noUnusedLocals`, `noUnusedParameters`, `noFallthroughCasesInSwitch`, `noImplicitReturns`, `noImplicitOverride`, `allowUnreachableCode: false`, `allowUnusedLabels: false`, `forceConsistentCasingInFileNames`.
3. Enable `noUncheckedIndexedAccess` (fix `workerPoolBridge.ts`, `pdfBuilder.ts`, `downloadUtils.ts`, `useBatchProcessor.ts`, and codec helpers).
4. Enable `exactOptionalPropertyTypes` (update `BatchItem.error?: string | undefined` or omit key via conditional spread, fix `usePersistedConfig` and component props).
5. Enable `noPropertyAccessFromIndexSignature` and test `erasableSyntaxOnly`.
6. Upgrade `typescript` to `7.1.2` and verify `tsc --noEmit` + `next build`.

---

## 5. Complete Folder Restructure & Naming Map

### 5.1 Architectural & Boundary Flaws Found

1. **Cross-feature inversion in shared component:** `src/components/ComparisonResults/index.tsx` imports types directly from **all three** feature modules (`@/img-compressor/hooks/useCompression`, `@/img-resizer/types`, `@/img-converter/hooks/useConversion`). Shared UI must only depend on `src/types/` / `src/lib/` / `src/hooks/`.
2. **Inverted `lib/` → `hooks/` dependency:** `src/lib/thumbnailUtils.ts` imports `BatchItem` from `@/hooks/useBatchProcessor`. Move `BatchItem` types into `src/types/batch.ts`.
3. **React hooks living inside `src/lib/`:** `usePersistedConfig` inside `src/lib/settingsStorage.ts` and `useCanShareFiles` inside `src/lib/shareUtils.ts`. Pure utilities stay in `src/lib/`; hooks belong in `src/hooks/`.
4. **Inconsistent naming & shadowing:** `settingsStorage.ts` (vs `*Utils.ts`), `zipUtil.ts` (singular vs plural `*Utils.ts`), `src/bg-remover/lib/imageUtils.ts` shadows `src/lib/imageUtils.ts`, `src/bg-remover/components/{DownloadButton,RetryButton}.tsx` duplicate `src/components/{DownloadButton,RetryButton}.tsx`.
5. **Duplicated helpers:** `getMimeTypeForFormat` (`shareUtils.ts:23`) duplicates `getMimeType` (`imageUtils.ts:143`); `downloadUtils.ts:33,67` duplicates `getOutputFilename` (`shareUtils.ts:51`); `resizeWorker.ts` copies `RESIZE_PRESETS` + `applyFit` instead of importing a pure relative module like `conversionWorker.ts` does.
6. **Bloated route shells (`src/app/*/page.tsx`):**
   - `src/app/img-converter/page.tsx`: **965 lines** (target `<= 50`)
   - `src/app/img-resizer/page.tsx`: **725 lines**
   - `src/app/img-compressor/page.tsx`: **333 lines**
   - `src/app/bg-remover/page.tsx`: **298 lines**
7. **Oversized feature files (> 500 LOC mandatory split, > 300 LOC split candidate):**
   - `PdfMergePanel.tsx` (696), `ResizeControls.tsx` (680), `ConversionControls.tsx` (547), `useConversion.ts` (508), `conversionWorker.ts` (499), `modelCache.ts` (468), `globals.css` (464), `TracerResults.tsx` (452), `useResizeInteraction.ts` (451), `resizeWorker.ts` (448), `VisualResizerInner.tsx` (444), `useBatchProcessor.ts` (430), `ResultRow.tsx` (429), `img-converter/types/index.ts` (417), `useResize.ts` (406), `useBackgroundRemoval.ts` (396), `TracerControls.tsx` (373), `conversionWorkerBridge.ts` (366), `useTracer.ts` (330), `workerPoolBridge.ts` (304), `useZoomPan.ts` (301).
8. **Dead / redundant code:**
   - `src/lib/workerPool.ts` (203 lines) — **zero imports anywhere in `src/`**.
   - `src/bg-remover/server/{index.ts,types.ts}` + `wasm/server/` crate (84 KB built output) — **zero imports anywhere in `src/`** (superseded by `modelCache.ts`).
   - `src/bg-remover/lib/indexedDB.ts` dead `modelCache` object store (unused; `modelCache.ts` opens a separate `'bg-remover-cache'` DB).
   - `src/img-compressor/index.ts` + `src/img-compressor/worker.ts` — legacy duplicate single-worker bridge only referenced by `compressionUtils.ts` fallback.
9. **Import style:** `src/lib/zipUtil.ts:108` puts `import { crc32 } from './crc32'` at the **bottom** of the file.

### 5.2 Target Directory Tree & Complete Current → Target Map

Use `src/features/<tool>/`? Wait: both `src/<tool>/` (PicEdit's existing convention) and `src/features/<tool>/` (`winpop`'s convention) work cleanly. Moving to `src/features/<tool>/` matches `winpop` directly and keeps `src/` top-level crisp (`app/`, `components/`, `features/`, `hooks/`, `lib/`, `types/`).

| Current Path | Target Path | Action / Notes |
| --- | --- | --- |
| `src/app/layout.tsx`, `globals.css`, `page.tsx`, `_components/*`, `_data/*`, `favicon.ico` | Keep in `src/app/` | Add `global-error.tsx`, and `error.tsx` per route (see Doc 04). Split `globals.css` if desired into `tokens.css` + `utilities.css` imported by `globals.css`. |
| `src/app/bg-remover/page.tsx` (298 LOC) | `src/app/bg-remover/page.tsx` (~20 LOC) + `src/features/bg-remover/components/BgRemoverWorkspace.tsx` | Thin route shell. |
| `src/app/img-compressor/page.tsx` (333 LOC) | `src/app/img-compressor/page.tsx` (~20 LOC) + `src/features/img-compressor/components/CompressorWorkspace.tsx` | Thin route shell. |
| `src/app/img-resizer/page.tsx` (725 LOC) | `src/app/img-resizer/page.tsx` (~20 LOC) + `src/features/img-resizer/components/ResizerWorkspace.tsx` + split hooks/parts | Thin route shell; extract preset/modal handlers. |
| `src/app/img-converter/page.tsx` (965 LOC) | `src/app/img-converter/page.tsx` (~20 LOC) + `src/features/img-converter/components/{ConverterWorkspace,ConverterModePanel,TracerModePanel}.tsx` | Thin route shell; split convert vs trace orchestration. |
| `src/lib/settingsStorage.ts` | `src/lib/storageUtils.ts` + `src/hooks/usePersistedConfig.ts` | Pure `readPersistedValue` / `writePersistedValue` / `removePersistedValue` in `storageUtils.ts`; React hook moved to `src/hooks/`. |
| `src/lib/zipUtil.ts` | `src/lib/zipUtils.ts` | Plural naming match, move `import { crc32 }` to top, upgrade to streaming ZIP + zip-slip sanitizer (Doc 04), export via `src/lib/index.ts`. |
| `src/lib/shareUtils.ts` | `src/lib/shareUtils.ts` + `src/hooks/useCanShareFiles.ts` | Move `useCanShareFiles` hook out; delete duplicate `getMimeTypeForFormat` (reuse `getMimeType` from `imageUtils.ts`). |
| `src/lib/downloadUtils.ts` | `src/lib/downloadUtils.ts` | Reuse `getOutputFilename` helper from `fileUtils.ts` (extracted from `shareUtils.ts`) and delayed URL revoke. |
| `src/lib/imageUtils.ts` | `src/lib/imageUtils.ts` + `src/lib/fileUtils.ts` | Extract `getOutputFilename`, `validateImageMagicBytes`, `sanitizeFilename` into `fileUtils.ts`. Keep `imageUtils.ts` focused on MIME/formatting/canvas helpers. |
| `src/lib/crc32.ts` | `src/lib/crc32.ts` | Keep (+ incremental streaming `crc32Update` for streaming ZIP). |
| `src/lib/thumbnailUtils.ts` | `src/lib/thumbnailUtils.ts` | Import `BatchItem` from `@/types` instead of `@/hooks/useBatchProcessor`; bounded concurrency + `createImageBitmap`. |
| `src/lib/workerPoolBridge.ts` | `src/lib/workerPoolBridge.ts` | Add mobile clamping, idle shutdown, transferable support, shared typed protocol (Doc 04). |
| `src/lib/workerPool.ts` | **DELETE** | Dead code (0 imports). |
| *(new)* | `src/lib/diagnostics.ts` | Local in-memory ring buffer for privacy-preserving diagnostics drawer (Doc 04). |
| *(new)* | `src/lib/svgSanitizer.ts` | Allowlist sanitizer for traced/uploaded SVGs (Doc 04). |
| *(new)* | `src/lib/index.ts` | Pure shared utils barrel (re-exporting pure functions only, no React). |
| `src/hooks/useBatchProcessor.ts` (430 LOC) | `src/hooks/useBatchProcessor.ts` + `src/hooks/batchProgress.ts` | Move `BatchItem`, `BatchItemStatus`, `ProcessFn` to `src/types/batch.ts`; extract throttled progress queue helper; fix `setTimeout(0)` retry race. |
| *(new)* | `src/hooks/usePersistedConfig.ts`, `src/hooks/useCanShareFiles.ts`, `src/hooks/index.ts` | Extracted from `src/lib/`. |
| `src/types/{index,image,bgRemover,compressor,worker}.ts` | `src/types/{index,image,batch,comparison,bgRemover,compressor,worker,wasm}.ts` | Add `batch.ts` (breaks `lib` → `hooks`), `comparison.ts` (generic result-item view contract breaking `ComparisonResults` → `features/*`!), `wasm.ts` (typed WASM module interfaces replacing `any`). Move single-feature types (`bgRemover.ts`, `compressor.ts`) into their feature's `types/` only if not shared across 2+ features. |
| `src/components/ComparisonResults/{index,ResultRow,ScrollContainer}.tsx` | `src/components/comparison-results/` (or keep PascalCase consistently) | Consume generic `ComparisonItemBase` from `@/types/comparison` + `renderMeta` callback — **zero feature imports**. Split `ResultRow.tsx` (429 LOC) and add list virtualization (Doc 04). |
| *(new)* | `src/components/ErrorBoundary.tsx`, `src/components/DiagnosticsDrawer.tsx` | Route-level error recovery & local debug panel (Doc 04). |
| `src/components/{CancelButton,DownloadButton,FileUploader,RetryButton,SegmentedButtons,ShareButton,StatsBar,ToggleSwitch,ToolHeader}.tsx` | Keep in `src/components/` + `src/components/index.ts` | Audit `FileUploader.tsx` to use magic-byte sniffing helper from `fileUtils.ts`. |
| `src/bg-remover/components/{DownloadButton,RetryButton}.tsx` | `src/features/bg-remover/components/{BgDownloadButton,BgRetryButton}.tsx` | Stop shadowing shared `src/components/` names (audit relative imports in `EditorToolbar.tsx` / `bg-remover`). |
| `src/bg-remover/lib/imageUtils.ts` | `src/features/bg-remover/lib/editorCanvas.ts` | Stop shadowing `src/lib/imageUtils.ts`; stop re-exporting `@/lib/imageUtils` from inside a feature module. |
| `src/bg-remover/lib/modelCache.ts` (468 LOC) | `src/features/bg-remover/lib/{modelCacheDb,modelDownloader,fetchInterceptor}.ts` | Split DB, retry/stream download, and scoped fetch interceptor; add LRU/quota handling (Doc 04). |
| `src/bg-remover/lib/indexedDB.ts` | `src/features/bg-remover/lib/sessionDb.ts` | Remove dead `modelCache` store; add `initPromise` dedupe + `onversionchange`. |
| `src/bg-remover/lib/{dataConversion,wasmLoader}.ts` | `src/features/bg-remover/lib/{dataConversion,wasmLoader}.ts` | Reset `loadPromises[name]` on failure; add `/* turbopackIgnore: true */`. |
| `src/bg-remover/{pre-refinement,post-refinement}/*` | `src/features/bg-remover/{pre-refinement,post-refinement}/*` | Type `wasmModule` via `@/types/wasm`; drop `@ts-expect-error`. |
| `src/bg-remover/server/*` + `wasm/server/` | **DELETE** (after confirming no external script references it) | Dead code (0 imports); also shrinks CI build time and removes 84 KB built WASM dir. |
| `src/bg-remover/{components,hooks,types}/*` | `src/features/bg-remover/{components,hooks,types}/*` | Add `src/features/bg-remover/index.ts` barrel. Split `useBackgroundRemoval.ts` (396 LOC) when touched. |
| `src/img-compressor/index.ts` + `src/img-compressor/worker.ts` | **DELETE / consolidate** into `compressionWorkerBridge.ts` + `compressionWorker.ts` | Legacy duplicate single-worker bridge. Have `compressionUtils.ts` run pure Canvas fallback (no second worker spawn) when pool fails. |
| `src/img-compressor/{components,hooks,lib,types}/*` | `src/features/img-compressor/{components,hooks,lib,types}/*` | Add `index.ts` barrel; split `compressionWorker.ts` if PNG native encoder from `dev` increases LOC past 350. |
| `src/img-resizer/components/ResizeControls.tsx` (680 LOC) | `src/features/img-resizer/components/resize-controls/` (`DimensionsTab`, `PercentageTab`, `PresetTab`, `OutputOptions`, `index.tsx`) | Split below 250 LOC each. |
| `src/img-resizer/lib/resizeWorker.ts` (448 LOC) | `src/features/img-resizer/lib/resizeWorker.ts` importing pure `./dimensions` & `./resizePresets` | Eliminates duplicated `RESIZE_PRESETS` and `applyFit`. |
| `src/img-resizer/{components,hooks,lib,types}/*` | `src/features/img-resizer/{components,hooks,lib,types}/*` | Keep `resizeUtils.ts` barrel; split `useResize.ts` (406), `VisualResizerInner.tsx` (444), `useResizeInteraction.ts` (451), `useZoomPan.ts` (301) during next resizer PR. |
| `src/img-converter/components/PdfMergePanel.tsx` (696 LOC) | `src/features/img-converter/components/pdf-merge/` (`PdfPageList`, `PdfSettingsForm`, `PdfMergeActions`, `index.tsx`) | Split below 250 LOC each. |
| `src/img-converter/components/ConversionControls.tsx` (547 LOC) | `src/features/img-converter/components/conversion-controls/` | Split format picker vs PDF/ICO/alpha/grayscale options. |
| `src/img-converter/lib/conversionWorkerBridge.ts` (366 LOC) | `src/features/img-converter/lib/conversionWorkerBridge.ts` | **Consolidate 3 separate `WorkerPoolBridge` instances + raw PDF worker → 1 shared typed pool** (Doc 04!). |
| `src/img-converter/{components,hooks,lib,types}/*` | `src/features/img-converter/{components,hooks,lib,types}/*` | Split `useConversion.ts` (508), `types/index.ts` (417 → `converter.ts`, `tracer.ts`, `formats.ts`, `index.ts`), `TracerResults.tsx` (452), `TracerControls.tsx` (373). |

---

## 6. WASM in CI (GitHub Actions + Vercel) Without Committing `public/wasm/`

Currently `.github/workflows/build-wasm.yml` commits binary `.wasm` files straight back to `main` and `dev`, which bloats git history, breaks branch protection rules, and still causes `deploy.yml` to rebuild WASM from scratch without `Swatinem/rust-cache@v2`.

### 6.1 Option Comparison

| Option | Git Bloat? | Works w/ Branch Protection? | Works on Vercel (no Rust)? | Works on GH Pages? | Cold Build Speed | Reliability |
| --- | --- | --- | --- | --- | --- | --- |
| **A. GitHub Release Artifacts + Hash Fetch** *(Recommended)* | **No** | **Yes** | **Yes** (downloads verified tarball in < 2s) | **Yes** (either downloads same tarball or builds from `Swatinem/rust-cache`) | **Fast** (1–2s fetch when `wasm/` unchanged) | **High** (immutable SHA-256 verified release assets) |
| **B. Vercel installs `rustup` + `wasm-pack`** | No | Yes | Fragile / slow (3–8 min cold builds, disk/timeout risk, Hobby tier limits) | N/A | Very slow | Low–Medium |
| **C. Orphan `wasm-artifacts` branch** | Moves bloat off `main` (still in repo packfile) | Yes | Needs git clone / raw fetch hack | Yes | Fast | Medium (race conditions on parallel PRs) |
| **D. GitHub Actions Cache only** | No | Yes | **No** (Vercel cannot read GH Actions cache!) | Yes (7-day eviction risk!) | Fast | Low (fails on cache miss) |

### 6.2 Recommended Architecture — Option A (Versioned GitHub Releases + Checksum Verification)

1. **Compute deterministic source hash** (`scripts/wasm-hash.mjs`): SHA-256 over sorted contents of `wasm/Cargo.toml`, `wasm/Cargo.lock`, `wasm/*/Cargo.toml`, `wasm/*/src/**/*.rs`, `scripts/build-wasm.mjs`, plus pinned `rustc` + `wasm-pack` versions → tag `wasm-<hash12>`.
2. **GitHub Actions workflow `.github/workflows/wasm-release.yml`:**
   - Runs on `push` to `main` (paths: `wasm/**`, `scripts/build-wasm.mjs`, `scripts/wasm-hash.mjs`), PRs (build + verify only, no release publish!), and `workflow_dispatch`.
   - Uses `Swatinem/rust-cache@v2` (`save-if: main`), pinned `wasm-pack 0.15.2` (not `jetli/wasm-pack-action@v0.4.0`).
   - Builds each active crate into a **staging directory** (`wasm/<crate>/pkg`) using:
     ```bash
     wasm-pack build --target web --out-dir wasm/<crate>/pkg --release --no-gitignore --no-pack
     ```
   - Copies **strictly** `*.wasm`, `*.js`, `*.d.ts` into `public/wasm/<crate>/` (so `.gitignore` containing `*`, `package.json`, and `README.md` can **never** leak into `public/wasm/` or published `out/`!).
   - Packages `public/wasm/` into `picedit-wasm-<hash12>.tar.gz` + `picedit-wasm-<hash12>.sha256` + `manifest.json` (crate names, byte sizes, SHA-256).
   - Publishes as a GitHub Release tagged `wasm-<hash12>` (and optionally updates a floating `wasm-latest` release pointer only on `main`).
   - Note: check `wasm-opt = false` in `Cargo.toml` — test `wasm-opt -O3` (binaryen pinned) in CI separately on `converter` (905 KB) once stable, since `wasm-opt` often cuts WASM size 15–30%.
3. **`scripts/fetch-wasm.mjs` (called by `bun run build:wasm` when no Rust toolchain or `PICEDIT_FETCH_WASM=1`):**
   - Computes `<hash12>` for the current checkout.
   - Downloads `picedit-wasm-<hash12>.tar.gz` + `.sha256` from GitHub Releases (uses `GITHUB_TOKEN` if set for higher rate limit, works unauthenticated on public repo).
   - Verifies SHA-256 **before** extracting; extracts only `*.wasm`, `*.js`, `*.d.ts` (rejecting any `..`, leading `/`, or `.gitignore` entry).
   - If the exact hash release doesn't exist yet (e.g., PR touching `wasm/`), falls back to local `wasm-pack` build if Rust is installed — otherwise **exits non-zero** in CI (`CI=true`) so deployments can **never** silently ship missing WASM files!
4. **GitHub Pages (`deploy.yml`):**
   - Runs `bun run fetch-wasm` (falls back to building from Rust if `<hash12>` isn't released yet — or `needs:` waits for `wasm-release`).
   - Asserts all required `.wasm` files exist in `out/wasm/<crate>/<name>_bg.wasm` **after** `next build` before uploading Pages artifact.
5. **Vercel:**
   - Build command: `bun run build` (`fetch-wasm` → `next build`). No Rust needed; fails loudly if the release asset is missing or checksum mismatches.
6. **`.gitignore`:** add `/public/wasm/` once Option A is verified on both Pages and Vercel, then `git rm -r --cached public/wasm/`.

---

## 7. `dev` Branch Diff Assessment & License Analysis

### 7.1 What Is Actually in `origin/dev` (vs `origin/main`)

Three commits ahead of `origin/main`:

| Commit | Files | Summary & Recommendation |
| --- | --- | --- |
| `b4a27f4` | `LICENSE` (AGPL-3.0, 661 lines), `README.md`, `package.json` | **Defer / Do NOT merge blindly.** (1) `package.json` sets `"packageManager": "pnpm@10.30.3+..."` which **regresses** the Bun migration done on `feat/mobile-resizer-pwa-share` (`cc94b18`). (2) `LICENSE` is AGPL-3.0 — see Section 7.2 before deciding! (3) `README.md` changes are worth selectively merging after updating for `img-converter`, `img-resizer`, Bun, and the chosen license. |
| `7e81977` | `improvements.md` (1187 lines), `wasm/compressor/{Cargo.toml,src/*}`, `wasm/Cargo.lock`, `src/img-compressor/{lib/compressionWorker.ts,worker.ts}`, `public/wasm/compressor/*` | **Cherry-pick selectively** on a clean feature branch from `main` (after normalizing CRLF line endings — `wasm/compressor/Cargo.toml` in `7e81977` has CRLF!): **KEEP** `miniz_oxide = 0.9` + `png_encoder.rs` + `png_filter.rs` (4-strategy filter) + `quantize.rs` + `ssim.rs` (MS-SSIM & heatmap) + `lib.rs` (`compress_png`, `analyze_image`) + `compressionWorker.ts` native PNG path (benchmarking PNG size & speed vs `OffscreenCanvas` first!). **SKIP** `src/img-compressor/worker.ts` (we're deleting/consolidating that legacy duplicate worker), **SKIP** `public/wasm/compressor/*` binaries (CI builds them), **MOVE** `improvements.md` into `docs/research/` or keep local rather than root clutter. |
| `50f4d97` | `public/wasm/*` (9 binary/glue files) | **DROP.** Auto-generated bot commit; obsolete once WASM leaves git (Section 6). |

### 7.2 Honest License Comparison (Not Legal Advice)

> **Disclaimer:** I am not a lawyer and this is **not legal advice**. Consult a qualified IP/software licensing attorney before enforcing commercial restrictions or drafting any custom license addendum.

**Your stated goals:**
- **(a) Attribution:** Anyone reusing or hosting PicEdit must credit you.
- **(b) No charging money for a hosted service:** Others must not monetize PicEdit as a paid SaaS.
- **(c) Force source disclosure / close SaaS loopholes:** Modifications run as a web service must publish their source code.

**Crucial legal fact:** **AGPL-3.0 satisfies (a) and (c), but explicitly ALLOWS (b) commercial charging.** Look at the AGPL-3.0 Preamble itself (*"When we speak of free software, we are referring to freedom, not price... you have the freedom to distribute copies of free software (and charge for them if you wish)"*). Every **OSI-approved open-source license** permits commercial use and charging money (OSD #1 & #6). No single off-the-shelf license gives all three of (a) + (b) + (c) cleanly without trade-offs:

| License | (a) Attribution | (b) Blocks Charging / Commercial SaaS | (c) Forces Source Disclosure on SaaS | OSI Open Source? | Software-Specific? | Key Trade-offs |
| --- | --- | --- | --- | --- | --- | --- |
| **AGPL-3.0** (currently on `dev`) | **Yes** (copyright/license notices + §7 attribution terms) | **No** (anyone can sell PicEdit SaaS as long as they share source) | **Yes** (§13 closes the SaaS loophole) | Yes | Yes | Strongest open-source defense against closed-source SaaS clones; still allows paid hosting with disclosed source. |
| **AGPL-3.0 + Commercial Dual License** | **Yes** | **Partial** (discourages closed-source commercial SaaS because they must either open-source their whole stack under AGPL or pay you — *does not stop* someone selling AGPL-compliant SaaS) | **Yes** (for non-paying users) | Yes (AGPL track) | Yes | Industry standard (Grafana, MongoDB legacy, iText) — lets *you* sell commercial exceptions while keeping public code copyleft. |
| **PolyForm Noncommercial 1.0.0** | **Yes** (copyright + license notice required) | **Yes** (strictly forbids commercial purposes, paid SaaS, and commercial internal use!) | **No** (does NOT force recipients to publish non-commercial forks/modifications) | No (source-available) | **Yes** | Cleanest, plain-English, battle-tested license that **stops charging money**. Pair with a separate paid commercial license if you ever want to monetize. |
| **CC BY-NC-SA 4.0** | **Yes** | **Yes** (NC forbids commercial use) | **Partial / Weak** (SA requires sharing adapted copies under same license, *not* clearly tailored to network SaaS, and Creative Commons explicitly **discourages** using CC for software!) | No | **No** (media/docs only) | Legally ambiguous for software, linking, WASM, and patent grants (has no patent license). Avoid for code. |
| **BSL 1.1** | **Yes** | **Yes** (until the Change Date, typically 2–4 years, when it converts to e.g. Apache-2.0/GPL) | **No** | No (delayed OS) | Yes | Time-limited protection; requires writing a custom Additional Use Grant. |
| **Elastic License 2.0 (ELv2)** | **Yes** | **Partial** (blocks reselling PicEdit *itself* as a managed/hosted service, **allows** embedding inside another commercial SaaS!) | **No** | No (source-available) | Yes | Good anti-SaaS-jacking, weaker if someone embeds PicEdit features into a larger paid suite. |

**Recommendation matching your goals:**
- **If stopping others from charging money is the #1 priority:** Switch `dev`'s `LICENSE` from AGPL-3.0 to **PolyForm Noncommercial 1.0.0** (optionally offering commercial licensing on request). Add a crisp `NOTICE` file stating authorship/copyright (like `winpop`) and explicitly link upstream dependencies' licenses (`@imgly/background-removal` license audit — check its commercial/AGPL terms too!).
- **If being true OSI Open Source + forcing all forks/SaaS to publish code matters more than blocking paid hosting:** Keep **AGPL-3.0-or-later** + **Commercial Dual License** notice in `README.md` (no custom terms).
- **Do NOT** hand-write a hybrid "PolyForm + AGPL" license without a lawyer — combining incompatible clauses creates unenforceable terms.
- Also note: check **every dependency license** (especially `@imgly/background-removal` — it uses GPL/AGPL or commercial licensing depending on version/models! Verify in Doc 01/02 or before choosing PicEdit's final license).

---

## 8. Git Hygiene & PR Workflow

### 8.1 Immediate Local Cleanup

1. **Prune dead Windows worktree** (currently blocks checking out `main` locally because `main` is locked to `<stale-windows-worktree-path>` marked `prunable`):
   ```bash
   git worktree prune --dry-run
   git worktree prune
   git fetch origin
   ```
2. **Explicitly left untouched per user request:**
   - `stash@{0}` — do NOT pop, drop, or inspect/modify.
   - `t3code/compare-image-compressor-repos` branch — do NOT delete or rebase.
   - `progress.md` — untracked, leave in place untouched.

### 8.2 Branch & PR Workflow

- **Never push directly to `main`** (including CI bots — removing `build-wasm.yml`'s auto-commit unblocks strict protection).
- Branch naming: `feat/<topic>`, `fix/<topic>`, `chore/<topic>`, `refactor/<topic>`.
- Merge strategy: **Squash and merge** PRs into `main` using Conventional Commits (`feat(converter): ...`, `chore(tooling): ...`).
- Keep `dev` synced via PRs or retire long-lived `dev` once feature branches + Vercel Preview Deployments cover staging.

### 8.3 Recommended GitHub Branch Protection (`main`)

- Require pull request before merging (even for solo work, prevents accidental pushes & triggers CI).
- Require status checks to pass before merging: `lint`, `format`, `typecheck`, `build-next`, `rust-check`, `wasm-verify`.
- Require branches to be up to date before merging.
- Disable force pushes and branch deletions.
- Require linear history (pairs with Squash and merge).
- Add `.github/PULL_REQUEST_TEMPLATE.md` with checklist (checks run, mobile/bundle impact, screenshots for UI changes, no personal paths/secrets).

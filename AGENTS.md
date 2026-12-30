# AGENTS.md — PicEdit

Static SPA image studio: **Next.js 16** (`output: 'export'`) + **React 19** + **TypeScript (strict)** + **Tailwind CSS v4** + **Motion** (`motion/react`) + **Rust/WASM** workspace.
No SSR, no API routes, no middleware, zero backend.
Package manager: **Bun only** (`bun install`, `bun run ...`). Do not introduce `npm`, `pnpm`, or `yarn` lockfiles.

## Skills (mandatory)

Before touching code, read `.agents/skills/minimal-change/SKILL.md`.
Before UI work, read `.agents/skills/frontend-design/SKILL.md`.
Before refactor or architecture work, read `.agents/skills/code-quality/SKILL.md`.
Reload them after context compaction.

(`CLAUDE.md`, `GEMINI.md`, and `.cursor/rules/picedit.mdc` point back to this single canonical file.)

## Repository Hygiene (Public GitHub Target)

- Never hardcode personal usernames (beyond repo metadata/license), home directory paths, emails, API keys, tokens, secrets, or private machine identifiers anywhere in code, docs, tests, or configs.
- Never commit `temp/`, `.claude/settings.local.json`, build outputs (`.next/`, `out/`, `wasm/target/`, `wasm/*/pkg/`), or generated binary WASM artifacts (`public/wasm/`).
- Keep LF line endings across all text files.
- Respect the repository license (**PolyForm Noncommercial 1.0.0** + `NOTICE`). Do not copy third-party code with incompatible licenses. Note: `@imgly/background-removal` (AGPL-3.0) is a temporary dependency scheduled for replacement by MIT `onnxruntime-web` + Apache-2.0/MIT models.

## Architecture & Import Hierarchy

```
src/app/<route>/page.tsx   -> thin route shells (~20-30 LOC, 'use client')
src/app/_components/       -> landing page section components
src/app/_data/             -> static landing page data
src/features/<tool>/       -> bg-remover, img-compressor, img-resizer, img-converter
                              (components/, hooks/, lib/, types/, index.ts)
src/components/            -> shared UI components (no feature imports)
src/hooks/                 -> shared React hooks only (useBatchProcessor, usePersistedConfig, useCanShareFiles)
src/lib/                   -> shared pure utilities only (no React hooks or JSX)
src/types/                 -> shared TypeScript contracts (batch.ts, comparison.ts, wasm.ts, ...)
wasm/                      -> Rust workspace (6 active crates: pre-refinement, post-refinement, compressor, resizer, converter, scanner)
scripts/                   -> Bun/ESM scripts (wasm-hash, fetch-wasm, build-wasm, format, preview)
```

Strict dependency rules:
- **No cross-feature imports**: `src/features/<a>` never imports from `src/features/<b>`.
- **No feature imports from shared code**: `src/components/`, `src/hooks/`, `src/lib/`, and `src/types/` never import from `src/features/*`.
- **Pure `src/lib/`**: zero React imports inside `src/lib/`. Hooks belong in `src/hooks/`.
- **No `lib/` -> `hooks/` inversion**: shared batch types live in `src/types/batch.ts`.
- **File size target**: `<= 300` LOC per file; split before exceeding `500` LOC.
- **Barrels**: prefer barrel exports (`index.ts`) across `src/lib/`, `src/hooks/`, `src/components/`, `src/types/`, and `src/features/<tool>/`.
- **Unit tests**: place `*.test.ts` files inside a `tests/` subfolder (e.g., `src/lib/tests/*.test.ts`, `src/features/<tool>/lib/tests/*.test.ts`), never directly beside source modules.

## Framework & Styling Conventions

- **Next.js static export**: `images: { unoptimized: true }`. GitHub Pages sets `PAGES_BASE_PATH=/PicEdit`; Vercel and local dev serve at root `/`. Use `process.env.NEXT_PUBLIC_BASE_PATH` for runtime public asset paths.
- **Turbopack dynamic imports**: keep `/* turbopackIgnore: true */` on dynamic runtime `import()` calls pointing to `/wasm/*`.
- **Tailwind CSS v4**: CSS-first `@theme inline` in `src/app/globals.css` (no `tailwind.config.js`). Use theme tokens, never hardcoded hex accents inside components.
- **Design System (Obsidian Studio / Dusk Terracotta)**:
  - Surfaces: `--bg-primary` (`#09090b`), `--bg-surface` (`#131316`), `--bg-elevated` (`#1c1c21`), `--bg-hover` (`#242429`)
  - Text: `--foreground` (`#f0eff4`), `--text-secondary` (`#a1a0ae`), `--text-muted` (`#8b8a99`, WCAG AA across dark surfaces)
  - Terracotta accent split: `--accent` (`#a8573e`, fills/borders with white text), `--accent-hover` (`#904832`), `--accent-text` (`#cf856c`, links/active text/inline icons)
  - Fonts: **Outfit** (`--font-outfit`) and **Fira Code** (`--font-fira-code`) via `next/font/google`
- **Motion**: always import from `'motion/react'` (never `'framer-motion'`). Respect `prefers-reduced-motion`.
- **Components**: start client components with `'use client'`; use named `memo(function Name(...) { ... })` for shared/list components; keep refs synced in `useEffect`.
- **Workers & Batch**: use `useBatchProcessor<T>` for batch/retry/cancel/progress and `WorkerPoolBridge<TResult>` for multi-worker ID-routed calls. Workers must live under `tsconfig.worker.json` (`lib: ["ESNext", "WebWorker"]`) with zero `@ts-expect-error` transferable hacks.
- **Memory & Security**: close `ImageBitmap` in `try/finally`, reset canvas dimensions after encoding, revoke Object URLs via delayed download helpers, validate file magic bytes, sanitize ZIP filenames and SVGs.

## Rust & WASM Pipeline

Active crates in `wasm/Cargo.toml`: `pre-refinement`, `post-refinement`, `compressor`, `resizer`, `converter`, `scanner`.
- `wasm/Cargo.toml` defines strict `[workspace.lints]` (`unsafe_code = "deny"`, `clippy::all = "deny"`, `clippy::pedantic = "warn"`). All 6 crates opt in via `[lints] workspace = true`.
- `scripts/wasm-hash.mjs` computes a deterministic 12-char SHA-256 tag (`wasm-<hash12>`) over workspace manifests, lockfile, Rust sources, `scripts/build-wasm.mjs`, and pinned toolchain versions.
- `scripts/build-wasm.mjs` compiles each crate into staging `wasm/<crate>/pkg` with `--no-gitignore --no-pack` and copies **only** `*.wasm`, `*.js`, and `*.d.ts` into `public/wasm/<crate>/` (never allow `.gitignore` inside `public/wasm/`).
- `scripts/fetch-wasm.mjs` downloads and SHA-256 verifies `picedit-wasm-<hash12>.tar.gz` from GitHub Releases (falls back to local Rust build when installed; fails loudly when `CI=true` and missing).
- `.github/workflows/wasm-release.yml` builds and publishes versioned GitHub Releases on `main` pushes touching `wasm/**` or WASM build/hash scripts.

## Tooling & Verification Commands

```bash
bun install --frozen-lockfile
bun run lint                # oxlint --deny-warnings src scripts
bun run format:check        # oxfmt --check + cargo fmt --check
bun run typecheck           # tsc --noEmit (tsconfig.json + tsconfig.worker.json)
bun run build:next          # static export to ./out (root /)
PAGES_BASE_PATH=/PicEdit bun run build:next   # verify GH Pages subpath build
bun run fetch:wasm          # download/verify hash-tagged WASM (or local Rust fallback)
bun run build:wasm          # build active crates locally into public/wasm/
bun run format              # auto-format web + Rust
bun test --coverage         # TS/JS unit test coverage (all tests/ suites)

# Rust / WASM checks & coverage (when touching wasm/)
cargo fmt --manifest-path wasm/Cargo.toml --all -- --check
cargo clippy --manifest-path wasm/Cargo.toml --workspace --all-targets --all-features -- -D warnings
cargo test --manifest-path wasm/Cargo.toml --workspace
cargo llvm-cov --manifest-path wasm/Cargo.toml --workspace --all-features --lcov --output-path wasm/lcov.info
cargo llvm-cov report --manifest-path wasm/Cargo.toml --summary-only
```

## Git & PR Workflow

- **Never push directly to `main`** (all changes go through Pull Requests).
- Branch naming: `feat/<topic>`, `fix/<topic>`, `chore/<topic>`, `refactor/<topic>`.
- Merge via **Squash and merge** using Conventional Commits (`feat(converter): ...`, `chore(tooling): ...`).
- Keep PRs focused, update `.github/PULL_REQUEST_TEMPLATE.md` checklist items honestly, and verify zero secrets/personal paths before opening a PR.

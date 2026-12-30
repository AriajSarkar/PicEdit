# PicEdit v2 Overhaul — Execution Checkpoint State

> **Resumability Rule:** If execution pauses (credits/restart/interruption), read THIS file first, run `git --no-optional-locks status -s && git log -n 5 --oneline`, and resume from the first incomplete sprint/task. Do NOT redo completed commits.

## Branch & Protected Items

- **Active branch:** `feat/v2-overhaul` (branched from `origin/main` at `5c087eb`; NO direct pushes to `main`)
- **Untouched per user instructions (NEVER modify/commit/delete):** `stash@{0}`, `t3code/compare-image-compressor-repos`, `progress.md`
- **Research corpus:** `temp/` (90 MB, gitignored — do not commit)
- **Plan docs:** `docs/plan/README.md`, `01`–`07`

## Locked Decisions

- **License:** PolyForm Noncommercial 1.0.0 (+ `NOTICE`, attribution + blocks commercial charging; replacing AGPL-3.0 `@imgly/background-removal` with MIT `onnxruntime-web` removes license conflict)
- **Palette:** Dusk Terracotta (`--accent: #a8573e`, `--accent-hover: #904832`, `--accent-text: #cf856c`, `--text-muted: #8b8a99`)
- **WASM CI:** Hash-tagged GitHub Release tarballs + SHA-256 verification (`--no-gitignore --no-pack` + `wasm/<crate>/pkg` staging)
- **Tooling:** Universal `/AGENTS.md` + `.agents/skills/*` following the canonical template convention, `oxlint` + `oxfmt`, strict `tsconfig.json` + `tsconfig.worker.json`, `src/features/<tool>/` structure, `storageUtils.ts` / `zipUtils.ts`
- **Landing:** Keep `AI Image Upscaler` card (`/img-upscaler`) in balanced 2+3 bento; always show `ShareButton` on PC across all 4 tools; programmatic `og-image.png` + `narrow`/`wide` PWA screenshots

## Sprint Progress

| Sprint | Status | Commit | Notes |
| --- | --- | --- | --- |
| **0 — Hygiene & Plan** | `done` | `16fda27` | `git worktree prune` done; `feat/v2-overhaul` created from `5c087eb`; `temp/` ignored |
| **1 — Agents, Tooling, Strict TS, Restructure & WASM CI** | `done` | `16fda27` | `oxlint` 0/0, `oxfmt` 144/144, `tsc` main+worker 0 errors, `/` + `/PicEdit` builds green, PolyForm NC 1.0.0 + `NOTICE`, WASM release CI, Cargo `[workspace.lints]` + `cargo-llvm-cov` |
| **2 — UI/UX, Converter v2, Parity, OG/PWA Assets** | `in_progress` | — | `s2-design-landing`, `s2-converter-v2`, `s2-tools-parity` launched |
| **3 — Production Hardening + Core WASM Engines** | `pending` | — | Docs 04, 02 (`wasm/scanner`), 05 (`wasm/compressor`), 06 (`wasm/post-refinement`), 07 (`wasm/resizer`) |
| **4 — Wire Scanner, BG Remover v2, Compressor v2, Resizer v2** | `pending` | — | Docs 02, 06, 05, 07 |
| **5 — Final Verification, Assets, Docs & Audit** | `pending` | — | Playwright smoke + screenshots + full build/lint/test/clippy |

## Local Toolchain (Verified)

- `bun`: `1.4.5`
- `cargo` / `rustc`: `1.100.1` (`wasm32-unknown-unknown` installed)
- `wasm-pack`: `0.15.2` (supports `--no-gitignore --no-pack`)
- `python3`: `/usr/bin/python3`
- `node`: absent on sandbox PATH (available unsandboxed when needed)

## Next Action on Resume

Wait for `s2-design-landing`, `s2-converter-v2`, and `s2-tools-parity` → run `oxlint` + `oxfmt --check` + `tsc` (main+worker) + `build:next` (root + `/PicEdit`) → commit Sprint 2 → advance to Sprint 3 (prod hardening + Rust WASM engines).

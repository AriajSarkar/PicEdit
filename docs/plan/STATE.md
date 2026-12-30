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
| **0 — Hygiene & Plan** | `done` | `7cb6380` | `git worktree prune` done; `feat/v2-overhaul` created from `5c087eb`; `temp/` ignored |
| **1 — Agents, Tooling, Strict TS, Restructure & WASM CI** | `done` | `7cb6380` | `oxlint` 0/0, `oxfmt` 144/144, `tsc` main+worker 0 errors, `/` + `/PicEdit` builds green, PolyForm NC 1.0.0 + `NOTICE`, WASM release CI, Cargo `[workspace.lints]` + `cargo-llvm-cov` |
| **2 — UI/UX, Converter v2, Parity, OG/PWA Assets** | `done` | `a25ff0e` | Dusk Terracotta AA split, single CTA, ExportSheet, mixed-format batch, all-tool parity, `og-image.png`, `robots.txt`, `sitemap.xml`, `oxlint` 0/0, `oxfmt` 160/160, `tsc` 0/0, `/` + `/PicEdit` builds green |
| **3 — Production Hardening + Core WASM Engines** | `done` | `dfb711a` | All 6 Rust crates (`pre-refinement`, `post-refinement`, `compressor`, `resizer`, `converter`, `scanner`) opted into `[workspace.lints]`, `clippy --all-targets --all-features -- -D warnings` 0/0, `cargo test --workspace` 108/108 pass, release WASM built locally (`27–892 KB`), SW/WorkerPool/ZIP/BOM/SVG/ErrorBoundary/Diagnostics + `bun test` 32/32 pass (`83.95%` lines), `oxlint` 0/0, `oxfmt` 183/183, `tsc` 0/0, `build:next` green |
| **4 — Wire Scanner, BG Remover v2, Compressor v2, Resizer v2** | `done` | `3f958e1` | Doc Scanner UI + 1€ tracker, BG Remover Tier-0 Instant + Germer/locks/halo-check/exact sizes, Compressor v2 native PNG + classifier + MS-SSIM + Target-KB + zero dataUrl copy, Resizer v2 linear-light/cover-WASM/crop fix/2026+ID presets/Pack/Carousel/Safe-Zones/Smart Fill; `oxlint` 0/0 (229), `oxfmt` 232/232, `tsc` 0/0, `bun test` 70/70 (all in `tests/`), `/` + `/PicEdit` builds green; `public/wasm/` untracked in git (kept built locally on disk) |
| **5 — Final Verification, Assets, Docs & Audit** | `done` | (this commit) | Added `scanner` to `deploy.yml` & `wasm-release.yml`, SWR `/wasm/` cache header in `vercel.json`, global `Ctrl+Shift+D` `DiagnosticsShortcut`, fixed `FileUploader` initial opacity + keyboard a11y, captured real Firefox headless `narrow.png` (`412×915`) + `wide.png` (`1280×720`) PWA screenshots + `manifest.json`, updated `README.md` + `AGENTS.md`, full web + Rust + privacy checks green |

## Local Toolchain (Verified)

- `bun`: `1.4.5`
- `cargo` / `rustc`: `1.100.1` (`wasm32-unknown-unknown` installed)
- `wasm-pack`: `0.15.2` (supports `--no-gitignore --no-pack`)
- `python3`: `/usr/bin/python3`
- `node`: absent on sandbox PATH (available unsandboxed when needed)

## Next Action on Resume

**Sprints 0–5 COMPLETE (local-only on `feat/v2-overhaul`, NOT pushed).** Ready for user local testing (`bun run dev` or `bun run preview`). Do NOT push or open a PR to `main` until user approves. Future optional follow-up PRs: replace AGPL `@imgly/background-removal` + unused `@huggingface/transformers` with MIT `onnxruntime-web` (removing 536 MB `onnxruntime-node`), optional Emscripten C++ codecs (`mozjpeg`/`jpegli`/`libwebp`/`libjxl`), and CI `cargo-llvm-cov` threshold tuning.

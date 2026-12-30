# PicEdit — Master Architecture & Execution Plan

> Status: **PLAN ONLY — Awaiting your review, edits, and approval before executing**
> Baseline: `origin/main` at `5c087eb` (live GitHub Pages + CI WASM builds green)
> Research corpus: `temp/` (`90 MB`, gitignored via `.gitignore`) — papers, RFCs, HF READMEs, and specs downloaded & read directly

This folder contains the complete, execution-ready plan for upgrading PicEdit from a working prototype into a clean, fast, production-grade, mobile-first browser image suite. **No source, config, or public files have been edited yet.**

---

## Plan Documents Index

| # | Document | Size | Scope |
| --- | --- | --- | --- |
| **01** | [01-ui-ux-and-converter.md](./01-ui-ux-and-converter.md) | 72 KB | Remove hanging pills, dimmer **Dusk Terracotta** WCAG-AA palette, single primary Convert CTA, dynamic sticky bottom bar reflecting saved settings, unified `<ExportSheet>`, **per-file mixed-format batch overrides**, landing 2+3 bento keeping `/img-upscaler`, always-on Share parity across all 4 tools, BG Remover grid comma bug fix, programmatic `og-image.png` + `narrow`/`wide` PWA screenshots + `robots.txt`/`sitemap.xml` |
| **02** | [02-document-capture-scanner.md](./02-document-capture-scanner.md) | 60 KB | Camera capture + live document quad detection (pure-Rust **`wasm/scanner/`**, ~35–55 KB raw / zero OpenCV.js) + 1€ Filter 10 Hz tracking + Hartley DLT perspective dewarp + Retinex shadow removal + Chan 2019 Sauvola B&W + interactive 4-corner drag adjustment → straight into Converter PDF → 1-tap Share |
| **03** | [03-repo-tooling-structure.md](./03-repo-tooling-structure.md) | 44 KB | `winpop` standards adoption (universal `/AGENTS.md` + `.agents/skills/*` + `@AGENTS.md` pointers), Claude Code leftover cleanup, late-2026 upgrade matrix (Next `16.5.x`, React `19.3.1`, Tailwind `4.3.5`, TS `7.1.2` Go `tsc`, `oxlint 1.100.0` + `oxfmt 0.85.0`), strict `tsconfig.json` + `tsconfig.worker.json`, full `src/` restructure & naming map (`settingsStorage.ts` → `storageUtils.ts`, `zipUtil.ts` → `zipUtils.ts`, dead code removal), **WASM in CI without committing `public/wasm/`**, `dev` branch cherry-pick audit, **honest License matrix** |
| **04** | [04-production-engineering.md](./04-production-engineering.md) | 36 KB | COOP/COEP-safe SW offline shell & WASM caching, `vercel.json` headers, shared `WebAssembly.Module` streaming compile, `model_meta` IDB fix (stops `getAll()` RAM bomb), URL & `ImageBitmap.close()` lifecycle, consolidating Converter's 13 workers → 1–4 clamped workers with idle shutdown, streaming ZIP + virtualized lists + OPFS resumable PDF (50–200+ images), route Error Boundaries, local diagnostics drawer, CSP + magic-byte + zip-slip + SVG XSS hardening |
| **05** | [05-compression-research-plan.md](./05-compression-research-plan.md) | 52 KB | Audit of `dev` `7e81977` bugs, permissive MIT/BSD codec roadmap (**`quantette`** + **`zenflate`** native indexed PNG, **`mozjpeg`**, **Google `jpegli`** −24–29% at equal Elo, **`libwebp`**, shared **`ravif`**, **`libjxl`** incl. lossless JPEG recompress), lazy per-codec WASM + SIMD128, 7-class pure-Rust auto-classifier, **SSIMULACRA2** & Target-KB closed-loop rate control, Kodak/CID22/UI/doc-scan benchmark gates |
| **06** | [06-bg-remover-research-plan.md](./06-bg-remover-research-plan.md) | 57 KB | Honest 0-MB classical CV vs tiny neural vs HD WebGPU verdict, **3-tier hybrid architecture** using direct **`onnxruntime-web` (MIT)** — Tier 0 **Instant Classic** (0 MB, LAB ΔE + chroma despill + GrabCut), Tier 1 **Fast AI** (`MODNet` INT8 6.63 MB / `u2netp` 4.57 MB, Apache-2.0), Tier 2 **Studio HD WebGPU** (`BiRefNet_lite-ONNX-webgpu` 108.5 MiB FP16, MIT, ~0.16s GPU) + optional `SlimSAM-77` INT8 (13.79 MB) tap-to-cutout; **8 real bugs in `wasm/post-refinement/`** fixed via Germer 2020 foreground color decontamination + RGB 3×3 Fast Guided Filter |
| **07** | [07-resizer-influencer-plan.md](./07-resizer-influencer-plan.md) | 68 KB | Audit of 8 real `wasm/resizer/` & UI bugs (Brasseur gamma error, `u8` intermediate loss, per-pixel `sin()`, cover-mode bypass, 1:1 visual-resizer crop bug), linear-light `f32` WASM resizer + adaptive luma USM, 0-MB pure-Rust Tier-1 saliency crop + optional lazy Apache-2.0 BlazeFace (ICAO passport math), verified **2026 social + ID/visa presets** (incl. IG `1080×1440` 3:4 grid shift), Multi-Platform Pack, Seamless Carousel Slicer, Reels/TikTok Safe-Zone Overlays, Smart Fill, Target-KB bridge |

---

## Cross-Doc Insights & Conflicts Resolved

1. **CRITICAL LICENSE CONFLICT DISCOVERED (Doc 03 × Doc 06):**
   - `@imgly/background-removal` is **AGPL-3.0**, and it also mislabels model download sizes (~2× smaller than real `42.3 / 84.1 / 168.0 MiB`).
   - If you choose **PolyForm Noncommercial 1.0.0** (to forbid charging money), shipping an AGPL-3.0 npm dependency conflicts with PolyForm NC!
   - **Resolution:** Migrating BG Remover to direct **`onnxruntime-web` (MIT)** + **`MODNet` / `u2netp` (Apache-2.0)** + **`BiRefNet_lite` (MIT)** eliminates AGPL-3.0 dependency lock-in **and** removes the need for `@huggingface/transformers` (`536 MB` `onnxruntime-node` + `17 MB` `sharp`) once Swin2SR is loaded directly via `onnxruntime-web`!
   - **Your license choice** *(not legal advice)*:
     - **PolyForm Noncommercial 1.0.0** → gives you attribution + **blocks commercial charging**, *does not* force open-sourcing private modifications.
     - **AGPL-3.0 (+ optional commercial dual license)** → gives you attribution + **forces SaaS source disclosure**, *allows* charging money unless paired with a separate trademark/commercial agreement.
2. **Co-ordinating `motion 15.0.3` and `oxlint` upgrades (Doc 01 × Doc 03):**
   - Keep visual/UI refactors (Sprint 2) separate from `motion 15` and `TS 7.1.2` upgrades (Sprint 1) so any regression is trivially isolated to one PR.
3. **`@huggingface/transformers` retention (Doc 03 × Doc 06):**
   - Kept for now per your comment until BG Remover migrates to direct `onnxruntime-web` (Sprint 5), then removable with zero functionality loss (saving **~602 MB** local / CI install weight while keeping `/img-upscaler` Swin2SR-ready).
4. **Converter bottom-bar CTA & Scanner entry point (Doc 01 × Doc 02):**
   - Doc 01's unified Converter adds a clean secondary **"Scan Document"** entry right inside `FileUploader` / Converter action row. Scanned, dewarped, enhanced pages drop directly into `useConversion.addFiles()` → existing `pdfBuilder.ts` → unified `<ExportSheet>` (no rewrite of `pdfBuilder.ts` needed!).
5. **Single shared target-KB encoder (Doc 05 × Doc 07):**
   - Resizer's Passport/ID preset target-KB mode should reuse Compression's closed-loop binary/secant search (fixing `binarySearchQuality` overshoot/no-floor bug) instead of duplicating encoding logic.

---

## Recommended Master Execution Order (All via Feature Branches + PRs to `main`)

| Sprint | PR(s) | Focus | Source Plan(s) |
| --- | --- | --- | --- |
| **0** | Repo hygiene | `git worktree prune`, apply chosen `LICENSE`, decide `dev` `7e81977` cherry-pick | Doc 03 |
| **1** | Tooling & Structure | Adopt `winpop` universal `/AGENTS.md` + `.agents/skills/`, delete `.claude/` & `.github/copilot-instructions.md`, migrate ESLint/Prettier → `oxlint` + `oxfmt`, strict `tsconfig.json` + `tsconfig.worker.json`, folder/naming restructure (`settingsStorage.ts` → `storageUtils.ts`, `zipUtil.ts` → `zipUtils.ts`, drop dead files), WASM CI GitHub Releases + `--no-gitignore --no-pack` (uncommit `public/wasm/`) | Doc 03 |
| **2** | UI/UX & Converter | **Dusk Terracotta** muted palette, remove hanging pills, single Convert CTA, dynamic bottom bar from saved settings, unified `<ExportSheet>`, **per-file mixed-format batch overrides**, landing 2+3 bento keeping `/img-upscaler`, always-on Share parity + BG Remover grid fix + Compressor persistence/Share, `StepGuide` & `FeedbackBanner` deduplication, programmatic `og-image.png` + PWA `screenshots` + `robots.txt`/`sitemap.xml` | Doc 01 |
| **3** | Production Hardening | COOP/COEP-safe SW offline caching, `vercel.json`, shared WASM streaming compile, `model_meta` IDB fix, consolidate Converter 13 → 1–4 workers, streaming ZIP, virtualization, Error Boundaries, local diagnostics, security hardening | Doc 04 |
| **4** | Document Scanner | `wasm/scanner/` pure-Rust (~35–55 KB) static photo quad detection + Hartley DLT dewarp + Sauvola/Retinex filters → live camera viewfinder + 1€ tracking → direct into Converter PDF | Doc 02 |
| **5** | BG Remover Overhaul | Direct `onnxruntime-web` (MIT) replacing `@imgly` & `@huggingface/transformers`, Tier 0 Classic (0 MB) + Tier 1 `MODNet`/`u2netp` (4.6–6.6 MB) + Tier 2 `BiRefNet_lite` WebGPU, Germer 2020 decontamination + RGB 3×3 Guided Filter fixes | Doc 06 |
| **6** | Compression Giant | Cherry-pick/fix `dev` `7e81977` native PNG (`quantette` + `zenflate` PLTE/tRNS), `mozjpeg` / Google `jpegli`, `libwebp` / shared `ravif` / `libjxl` lazy WASM, 7-class auto-classifier, SSIMULACRA2 & Target-KB rate control | Doc 05 |
| **7** | Influencer Resizer | Linear-light `f32` `wasm/resizer/` + adaptive luma USM, fix 8 audited bugs, 0-MB spectral saliency crop + optional BlazeFace, 2026 presets (IG `1080×1440` 3:4, etc.), Multi-Platform Pack, Carousel Slicer, Safe-Zone Overlays, Smart Fill | Doc 07 |

*(Optional: Upgrade Next `16.5.x`, React `19.3.1`, Tailwind `4.3.5`, TS `7.1.2`, and `motion 15.0.3` as isolated PRs inside Sprint 1 before feature work.)*

---

## Quick Approval Checklist (Edit Any Doc or Reply With Changes)

1. **License:** **PolyForm Noncommercial 1.0.0** (blocks charging, keeps attribution) OR **AGPL-3.0** (forces SaaS disclosure, allows charging) — or dual?
2. **Color palette (Doc 01):** Approve **Dusk Terracotta** (`#a8573e` fill / `#cf856c` text / `#8b8a99` muted) or pick Alternative B/C from Doc 01?
3. **WASM CI strategy (Doc 03):** Approve hash-tagged **GitHub Release tarballs + SHA-256 fetch** (removing `public/wasm/` from git, works on both GitHub Pages & Vercel with zero `.gitignore`)?
4. **Tooling upgrades (Doc 03):** Run `oxlint`/`oxfmt` + `AGENTS.md` + restructure + strict TS in Sprint 1, and upgrade Next/React/Tailwind/TS/Motion in isolated PRs?
5. **BG Remover stack (Doc 06):** Replace `@imgly/background-removal` (AGPL-3.0) with direct `onnxruntime-web` (MIT) + Tier 0/1/2 models (and drop `@huggingface/transformers` once migrated)?
6. **Execution scope:** Which sprint(s) should we launch first when you approve (e.g., **Sprint 0 + 1 + 2**, or one sprint per PR)?

> Untouched per your instructions: `stash@{0}`, `t3code/compare-image-compressor-repos`, and local `progress.md`.

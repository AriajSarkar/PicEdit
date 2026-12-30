# PicEdit Compression Research & Engine Plan

> **Scope:** Plan-only architecture document for a browser-side, zero-upload Rust/WASM compression engine targeting TinyPNG, Squoosh, and iLoveIMG parity or better.  
> **Date:** 2026-12-30  
> **Status:** Draft for review (no source/config/public files modified)  
> **Cross-references:** Builds on `origin/dev:improvements.md` (saved at `temp/compression/origin_dev_improvements.md`), coordinates caching/memory budgets with `04-production-engineering.md`, license strategy with `03-repo-tooling-structure.md`, and `DOCUMENT_SCAN` preset synergy with `02-document-capture-scanner.md`.

---

## Executive Summary

PicEdit's compression codebase currently exists in two diverged states:
- On **`HEAD` (`cc94b18`)**, `wasm/compressor` (28.8 KB) is strictly a **preprocessor**: it denoises, median-cut recolors RGBA, scores PNG filters with a single `MinSum` heuristic, and computes single-scale 8×8 luma SSIM — then hands final encoding to `OffscreenCanvas.convertToBlob()`.
- On **`dev` (`7e81977`) / `origin/dev` (`50f4d97`)**, `wasm/compressor` (98.3 KB) already owns a first-generation **pure-Rust PNG bitstream writer** (`png_encoder.rs` + `miniz_oxide 0.9`), a 4-strategy voting filter selector, weighted variance-aware median-cut + K-means quantizer, 3-scale MS-SSIM + heatmap, and `analyze_image()`. However, it still emits **full RGB/RGBA instead of indexed `PLTE`/`tRNS`**, leaves an unused `color_map`, allocates 256 KB per scanline in `png_filter.rs`, runs denoise on PNGs by default, and still relies on Canvas for all lossy formats.

**Winning strategy:** Do **not** build one monolithic multi-MB WASM blob or rewrite codecs from scratch. Instead:
1. **Land & finish the pure-Rust PNG giant** (true indexed `PLTE` + `tRNS`, 1/2/4-bit reductions, alpha RGB zeroing, palette ordering for DEFLATE, `zenflate`/`libdeflate` + optional `zopfli`, real trial-deflate filter scoring, MIT-licensed `quantette` evaluation).
2. **Ship lazy-loaded, permissively licensed (MIT/Apache/BSD) per-codec WASM modules** so users never download codecs they don't use: `mozjpeg` (BSD-3) + **`jpegli`** (BSD-3, ~28–35% smaller at equivalent human Elo, 100% standard JPEG compatible!), `libwebp` (BSD-3), `libjxl` (BSD-3, VarDCT + lossless JPEG recompression ~20% smaller), and shared `ravif`/`rav1e` (BSD-2, already in `wasm/converter`!) or optional lazy `libaom`.
3. **Avoid GPL/AGPL license lock-in** (`libimagequant` is GPLv3+/Commercial; `zenjpeg`/`zenpng`/`zenquant` are AGPL-3.0/Commercial) unless PicEdit permanently commits to pure AGPL-3.0.
4. **Wrap every codec in a pure-Rust content-type auto-classifier + closed-loop perceptual rate controller** driven by `fast-ssim2` (BSD-2, WASM SIMD128) and `butteraugli` (BSD-3, WASM SIMD128), supporting both **Target Quality** (e.g., `SSIMULACRA2 >= 80` or `>= 90`) and **strict Target-KB budgets** (`50 KB` / `100 KB` / `200 KB` / `500 KB` / `1 MB` / `2 MB`) with safe quality-floor guardrails and resize/codec escalation.

---

## 1. Research Corpus Inventory (`temp/compression/`)

All primary papers, RFCs, and official engineering docs below were downloaded locally into `temp/compression/` (gitignored via `temp/`), parsed, and read directly. Paywalled or blocked sources are noted explicitly — nothing is cited as downloaded unless present on disk.

### 1.1 Downloaded & Read Primary Sources

| File in `temp/compression/` | Size | Source URL | Type | Key Algorithmic Takeaways Read |
| :--- | ---: | :--- | :--- | :--- |
| `2403.18589_jpegli.pdf` (+ `.txt`) | 82 KB | `https://arxiv.org/pdf/2403.18589` | Peer-reviewed preprint (Bruse, Versari, Szabadka, Alakuijala, Mar 2024) | 18-rater CLIC 2024 pairwise Elo study on CID22 validation (49 images). **With XYB ICC disabled** (100% standard YCbCr JPEG!), Jpegli beats both `libjpeg-turbo` and `mozjpeg` everywhere above **1.0 bpp** (75% of web images per HTTP Archive). At web median 2.1 bpp (Elo 2238), Jpegli hits same Elo at **1.5 bpp (−28%)**. At q95-equivalent (Elo 2608), `libjpeg-turbo` = 3.77 bpp, `mozjpeg` = 3.50 bpp, **Jpegli = 2.67 bpp (−29% vs turbo, −24% vs mozjpeg)**; paper abstract notes 54% win rate at 2.8 vs 3.8/3.5 bpp. |
| `2506.05987_jpegxl_2025.pdf` (+ `.txt`) | 31 MB (73 pp) | `https://arxiv.org/pdf/2506.05987` | Comprehensive survey (Sneyers, Alakuijala, Versari, Szabadka et al., June 2025, CC BY-SA 4.0) | Companion to ISO/IEC 18181. Documents **XYB** exact equations (biased cube root `Lm = 0.3Rl + 0.622Gl + 0.078Bl + b`, `Mm = 0.23Rl + 0.692Gl + 0.078Bl + b`, `Sm = 0.2434227Rl + 0.2047674Gl + 0.5518099Bl + b`, `b = 0.00379307325527544933`, `Lg = cbrt(Lm) - cbrt(b)`, `X = (Lg - Mg)/2`, `Y = (Lg + Mg)/2`, `B' = Sg - Y`). Details VarDCT, Modular mode, MA trees + ANS/LZ77, Adaptive Quantization (`HfMul` + EPF modulation), CfL, splines, and **lossless JPEG recompression** via `jbrd` box (~**20%** size reduction, bit-exact original JPEG reconstruction!). **Killer metric example (p.10):** `libjpeg-turbo q50` vs `q10` — PSNR (36.19 vs 37.76), SSIM (0.9435 vs 0.9797), and MS-SSIM (0.9931 vs 0.9946) all falsely rank `q10` *higher*, while **SSIMULACRA 2.1 (70.75 vs 49.63)** and **Butteraugli p-norm (1.598 vs 4.281)** rank correctly! |
| `1908.03565_jpegxl_2019.pdf` (+ `.txt`) | 1.6 MB | `https://arxiv.org/pdf/1908.03565` | ISO/IEC 18181 Committee Draft (Rhatushnyak, Wassenberg, Sneyers, Alakuijala et al., Aug 2019) | Historical CD (`wg1n84043`) confirming early modular/VarDCT/Brunsli design constraints, progressive 8×8 decoding mandates, and Butteraugli-first encoder design. |
| `1703.04421_guetzli_butteraugli.pdf` (+ `.txt`) | 1.6 MB | `https://arxiv.org/pdf/1703.04421` | Paper (Alakuijala, Obryk, Stoliarchuk, Szabadka, Vandevenne, Wassenberg, Mar 2017) | Explains why YUV fails psychovisually (cone cross-talk: blue noise masked on yellow vs black; low S-cone foveal density; visual activity masking giving **up to 6× quantization difference** between sky and trees!). Shows zeroing DCT coefficients exploits JPEG RLE joint entropy; achieves **29–45% size reduction** at equal Butteraugli distance vs `libjpeg`/`mozjpeg` (Table 1: −29.25% vs `mozjpeg -q95`, −43.19% vs `libjpeg -q95`). Notes progressive JPEGs are 2–5% smaller but 17–200% slower to decode; Guetzli itself is far too slow for interactive browser use — Jpegli distills its insights into fast heuristics. |
| `wang2003_ms_ssim.pdf` (+ `.txt`) | 515 KB | `https://www.cns.nyu.edu/pub/eero/wang03b.pdf` | IEEE Asilomar 2003 invited paper (Wang, Simoncelli, Bovik) | Canonical MS-SSIM formula: `l_M^αM · ∏_{j=1..M} c_j^βj · s_j^γj` using **iterative low-pass filter + 2× downsample** and smooth sliding windows (not 8×8 boxes). Calibrated 5-scale weights: **`β1=γ1=0.0448`, `β2=γ2=0.2856`, `β3=γ3=0.3001`, `β4=γ4=0.2363`, `α5=β5=γ5=0.1333`**. On LIVE database: MS-SSIM outperforms PSNR (ROCC 0.966 vs 0.901, outlier ratio 1.16% vs 15.7%). |
| `rfc9649_webp.txt` | 95 KB | `https://www.rfc-editor.org/rfc/rfc9649.txt` | IETF RFC 9649 (Nov 2024) | Formal WebP lossy + lossless spec. Lossless WebP uses **4 reversible transforms** (Predictor 14-mode, Cross-Color, Subtract Green, **Color Indexing** ≤256 palette with delta-coded subresolution table!), **color cache coding**, LZ77, and spatially varying Huffman prefix codes; explains why lossless WebP beats even ZopfliPNG by **~26%** on web PNGs with alpha. |
| `jpegli_google_blog.html` (+ `.txt`) | 170 KB | `https://opensource.googleblog.com/2024/04/introducing-jpegli-new-jpeg-coding-library.html` | Official Google Open Source Blog (Apr 2024) | Confirms floating-point pipeline (color conv, chroma subsampling, DCT), **10+ bit dynamics** inside standard 8-bit JPEG formalism (reduces gradient banding), adaptive dead-zone quantization from `libjxl`, opt-in **XYB ICC profile** (disabled during the arXiv:2403.18589 study — safest compatibility default is YCbCr!). |
| `jpegli_readme.md` | 2.6 KB | `raw.githubusercontent.com/google/jpegli/main/README.md` | Official codec README | Confirms libjpeg62 API/ABI compat, distance parameter mirroring JPEG XL, separate Cr/Cb quant tables, Laplacian expectation-value dequantization in decoder, XYB ICC mode. |
| `ssimulacra2_readme.md` | 8.1 KB | `raw.githubusercontent.com/cloudinary/ssimulacra2/main/README.md` | Official metric README (Sneyers, Cloudinary) | Exact score anchors: `100` mathematically lossless, `90` visually lossless (flicker test), `85` excellent (in-place 1:1), `80` very high (unnoticeable side-by-side 1:1), `70` high (`cjxl -d 2.5` / turbo 4:2:0 q70), `50` medium, `30` low, `10` very low. Architecture: XYB (0..1, B−Y), 3 maps (corrected SSIM + ringing/blockiness + blur/smoothing) × 6 linear-downscaled scales × 3 channels × (L1 + L4 norms) = 108 features. **CID22 validation**: SSIMULACRA 2.1 KRCC **0.7077**, SRCC **0.8904**, PCC **0.8787** vs SSIM (0.6028/0.7871/0.7647), MS-SSIM (0.5915/0.7781/0.7601), PSNR-Y (0.4734/0.6577/0.6354), Butteraugli 3-norm (−0.6102/−0.7938/−0.7450). |
| `butteraugli_readme.md` | 2.9 KB | `raw.githubusercontent.com/google/butteraugli/master/README.md` | Official metric README | Designed for **barely noticeable differences** (~JPEG q90–95 range); returns both scalar distance (`great` / `acceptable` / `not acceptable`) and **spatial difference heatmap** suitable for localized encoder guidance. Less reliable than SSIMULACRA2 at strong distortions. |
| `mozjpeg_readme.txt` | 8.9 KB | `raw.githubusercontent.com/mozilla/mozjpeg/master/README-mozilla.txt` | Official codec doc | Documents `JBOOLEAN_TRELLIS_QUANT` (default TRUE), `TRELLIS_QUANT_DC` (TRUE), `TRELLIS_EOB_OPT`, `TRELLIS_Q_OPT`, `OPTIMIZE_SCANS` (jpgcrush-style progressive), **`OVERSHOOT_DERINGING`** (extends extreme 0/255 values to suppress ringing on text/sharp edges!), `JFLOAT_LAMBDA_LOG_SCALE1/2` (14.75/16.5), `JINT_BASE_QUANT_TBL_IDX` (default 3 = ImageMagick/psychovisual, 2 = MSSIM Kodak, 4 = PSNR-HVS-M Kodak). Asymmetric encode speed. |
| `oxipng_readme.md` | 7.6 KB | `raw.githubusercontent.com/shssoichiro/oxipng/master/README.md` | Official codec README (v10.0) | MIT license; `-o 0..6`/`max`; `--strip [safe,all]`; `--alpha` zeroes RGB of fully transparent pixels (lossy on hidden RGB, safe for rendering); explicitly notes non-brute-force nature (occasional lower level/non-Zopfli slightly smaller). Used by Squoosh & jSquash. |
| `zopfli_readme.txt` & `zopflipng_readme.txt` | 1.9 + 3.0 KB | `raw.githubusercontent.com/google/zopfli/master/` | Official codec READMEs | Apache-2.0 (archived late 2025, stable); **compress-only**, standard DEFLATE/zlib output; ZopfliPNG compares filter strategies, color-type reductions, strips ancillary chunks, alters transparent RGB; **2–3 orders of magnitude slower** than libpng; **+12% vs ImageMagick `-q 95`**, only **+0.5% vs pngout**, while **lossless WebP is 26% smaller than ZopfliPNG**. |
| `libdeflate_readme.md` | 13 KB | `raw.githubusercontent.com/ebiggers/libdeflate/master/README.md` | Official codec README | MIT license; **whole-buffer only** (no streaming — perfect for PNG IDAT buffers!); levels 1–12 including **optimal parsing** at level 12; dramatically faster than zlib/miniz_oxide; supports freestanding C builds (`-DFREESTANDING`) for WASM/Emscripten or Rust FFI. |
| `libimagequant_readme.md` | 7.0 KB | `raw.githubusercontent.com/ImageOptim/libimagequant/main/README.md` | Official codec README | v4 is now **pure Rust** (`imagequant` crate, `default-features = false` disables `threads`/`rayon` for WASM!). **CRITICAL LICENSE:** Dual-licensed **GPL v3+ OR paid commercial license** (proprietary/AppStore/non-GPL requires commercial license from ImageOptim Ltd.). |
| `jsquash_readme.md` | 6.3 KB | `raw.githubusercontent.com/jamsinclair/jSquash/main/README.md` | Official WASM suite README | Browser/Worker-focused ESM codecs derived from Squoosh (`avif`, `jpeg`/MozJPEG, `jxl`, `oxipng`, `png`, `qoi`, `resize`, `webp`). No `eval`/`TextEncoder`. Documents **nested-worker bundler issue** (single-thread-only builds avoid Vite/Turbopack headaches!). |
| `oklab_ottosson.html` (+ `.txt`) | 203 KB | `https://bottosson.github.io/posts/oklab/` | Primary technical spec (Björn Ottosson, 2020, updated 2025) | Perceptually uniform D65 color space (now CSS Color 4/5 standard) with simple matrix + cube-root form matching IPT structure and CAM16-UCS uniformity without CIELAB's blue hue shifts. Ideal working space for palette quantization (`quantette`), dithering, and edge-preserving denoising! |
| `origin_dev_improvements.md` | 31 KB | `git show origin/dev:improvements.md` | Existing PicEdit roadmap (1,187 lines) | Key thesis preserved: *"giant compressors search the coding space, not just the pixel space."* Calls out owning the bitstream, candidate lattice + R-D scoring (`bytes + λ * perceptual_penalty`), benchmark-first discipline, eliminating `compressionUtils.ts` drift, and strict CI WASM build failure. |
| `7e81977_*.{rs,ts}` | 63 KB | `git show 7e81977:...` | Existing `dev` branch snapshot | Read-only reference copies for exact line-level audit below. |

### 1.2 Attempted / Skipped / Literature-Only References
- **Tomasi & Manduchi (1998)**, *"Bilateral Filtering for Gray and Color Images"*, ICCV 1998 — Edinburgh CVonline PDF URL returned HTTP **404**; skipped gracefully. Cited as standard literature (domain × range Gaussian weighting in perceptual color space).
- **Alakuijala & Vandevenne (2013)**, *"Data Compression Using Zopfli"* whitepaper PDF — original Google Research PDF link no longer live directly; covered via downloaded `zopfli_readme.txt` / `zopflipng_readme.txt` + web search summary (**3.7–8.3% smaller than gzip**, ~80–100× slower, unaffected decode).
- **Pinho & Neves (2004)**, *"A Survey on Palette Reordering Methods for Improving the Compression of Color-Indexed Images"*, IEEE TIP 13(11):1411–1418 — IEEE/ResearchGate gated; **not downloaded**, referenced for standard LZ77/differential index-reordering heuristics (Zeng's greedy pair-frequency adjacency ordering / luminance sort).
- **Xiaolin Wu (1991)**, *"Efficient Statistical Computations for Optimal Color Quantization"*, *Graphics Gems II* — book scan only; mechanics verified via `quantette` crate documentation (variance-minimizing greedy orthogonal bipartitioning via 3D integral moment tables).

---

## 2. Honest Audit: What PicEdit Already Has (`HEAD` vs `dev` `7e81977`)

Do **not** reinvent code already written on `dev` (`7e81977` / `origin/dev` `50f4d97`). Exact gap comparison:

| Component | `HEAD` (`cc94b18`) | `dev` (`7e81977`) / `origin/dev` (`50f4d97`) | Remaining Gaps / Concrete Bugs Found |
| :--- | :--- | :--- | :--- |
| **`wasm/compressor` `.wasm` size** | 28,824 B (28.1 KB) | 98,124 B (`50f4d97`: 98,256 B) | `wasm-opt = false` in `Cargo.toml:7` misses ~10–20% shrink + speed; no `simd128` variant yet. |
| **PNG Bitstream Writer** | **Missing** (Canvas only) | `png_encoder.rs` (161 lines, `miniz_oxide 0.9`, level 6, RGB type 2 / RGBA type 6, CRC-32) | **No indexed mode (`PLTE`/`tRNS`, type 3)**, no grayscale (`0`/`4`), no 1/2/4-bit depth reduction, no transparent RGB zeroing, fixed deflate level 6 (no `zenflate`/`libdeflate`/`zopfli`), allocates per-row `Vec<u8>` + flattens copy (`png_encoder.rs:92-104`). |
| **PNG Filter Selection** | `png_filter.rs` (86 lines): single `MinSum` heuristic, hardcoded 4 bpp | `png_filter.rs` (194 lines): 4-strategy voting (`MinSum`, byte Shannon entropy, distinct bigrams, bigram entropy), `bpp`-aware | **Perf bug:** `bigram_buf = vec![0u32; 65536]` (256 KB) allocated **every row** (`7e81977_png_filter.rs:44`), plus 5 row `Vec<u8>` allocs per row! Still **proxy voting only** — zero trial-deflate or filter-strategy family comparison (`All None`, `All Sub`, `All Paeth`, `MinSum`, `Bigrams`, `Entropy`, `Adaptive`). |
| **Color Quantization** | `quantize.rs` (190 lines): raw pixel Vec, longest-axis + largest-bucket median-cut, gamma RGB, FS dither | `quantize.rs` (471 lines): weighted histogram, variance-aware median-cut, K-means ≤8 iters, alpha-aware distance, edge-sensitive FS dither | **Major waste/bug:** Builds `color_map` (`7e81977_quantize.rs:347-356`) and **never reads it**! Remap still scans all `K` palette entries per pixel (`O(N×K)`). Still returns **full RGBA** instead of `(palette, indices, tRNS)`. Gamma RGB (not Oklab). No palette ordering for DEFLATE. Uses `HashMap` with SipHash overhead (slow in WASM). |
| **Perceptual Metrics** | `ssim.rs` (82 lines): 8×8 box luma SSIM | `ssim.rs` (251 lines): adds 3-scale `compute_ms_ssim` + `compute_ssim_heatmap` | **Spec mismatch:** `compute_ms_ssim` (`7e81977_ssim.rs:169`) uses **3 scales** `[0.0448, 0.2856, 0.6696]` with 2×2 box downsampling & 8×8 box windows in gamma sRGB — **not** Wang et al. 2003's 5-scale `[0.0448, 0.2856, 0.3001, 0.2363, 0.1333]` with LPF + Gaussian 11×11 + separate `l_M/c_j/s_j`. No SSIMULACRA2 or Butteraugli. Metric is report-only, not closed-loop. |
| **Denoise / Pre-process** | `denoise.rs` (154 lines): separable bilateral + contrast-gated chroma smooth | Unchanged from `HEAD` | Runs in **gamma sRGB** (should be linear/Oklab), calls `.exp()` inside inner pixel loop (replace with LUT!), no noise estimator or tile mask. **UX/quality bug:** `compressionWorker.ts:163-164` passes default `optimizeStrength: 0.5` into `compress_png`, silently **blurring lossless PNG screenshots**! |
| **Image Analysis** | None | `analyze_image()` JSON (`unique_colors`, `has_alpha`, `is_grayscale`, `recommended_max_colors`, `alpha_coverage`) | Uses SipHash `HashSet` over every pixel (slow + unbounded memory on 12MP photos; cap/early-exit at e.g. 4096 unique colors!). No content-type classifier (`photo` vs `screenshot` vs `graphic` vs `doc_scan`). |
| **Lossy Codecs** | Canvas `convertToBlob` only | Canvas `convertToBlob` only | No MozJPEG, no Jpegli, no `libwebp`, no JXL. **Note:** `wasm/converter/Cargo.toml:15` **already depends on `ravif = "0.13"`** (`converter_bg.wasm` = 915 KB) — reuse instead of duplicating! |
| **TS Worker & Pipeline** | `compressionWorker.ts` (289 lines) + unused `worker.ts` (112 lines) + duplicated `compressionUtils.ts` (177 lines) | `compressionWorker.ts` calls `wasmModule.compress_png` for PNG; `worker.ts` adds RPC ops (`compress-png`, `analyze`, `ms-ssim`, `ssim-heatmap`) | **Confirmed drift:** `compressionWorker.ts:81` seeds `binarySearchQuality` with `lo = 0.01`, while `compressionUtils.ts:154` seeds with `hi = 1.0`. **RAM waste:** `compressionWorker.ts:220` converts every `Blob` to a base64 `dataUrl` *and* transfers `arrayBuf` (+33% RAM & CPU!). No `imageOrientation: 'from-image'`. No metadata policy UI. `worker.ts` is parallel dead/legacy code relative to `compressionWorker.ts`. |
| **Build & CI Integrity** | `scripts/build-wasm.mjs:155` marks `compressor` **optional** | Same | Silent fallback to Canvas hides broken builds and ruins benchmarks. Split `--allow-fallback` (dev) vs strict failure (CI/release/bench). |
| **Shared Worker Pool** | `src/lib/workerPoolBridge.ts:43-46` | Same | Pool size `min(max(cores, 2), 4)` spawns 2–4 full workers even on low-RAM phones (should clamp to `1–2` on mobile!). Good: message-ID routing & per-request `workerTimeout()`. |

### Summary of `origin/dev:improvements.md` Ideas Preserved
- **"Search the coding space, not just the pixel space"** — generate candidates, score by `bytes + λ * perceptual_penalty`, keep checkpoints, roll back cheaply.
- **Oracles vs crutches** — benchmark against `oxipng`, `libimagequant`, `mozjpeg`, `libwebp`, `rav1e`, `libjxl` on a reproducible corpus instead of claiming Canvas output is our codec.
- **Candidate lattice** — denoise `{none, weak, chroma}`, representation `{RGBA, RGB, Gray, GrayA, Indexed 32/64/128/256}`, filter strategy `{proxy, entropy, trial-deflate}`, transparent-RGB zero `{off, on}`.
- **Benchmark-first discipline** — measure golden outputs across 8 content buckets before tuning heuristics.
- **Single canonical pipeline** — eliminate `compressionUtils.ts` / `worker.ts` drift.
- **Trust boundary** — magic-byte signature sniffing and SVG sanitization at `FileUploader.tsx`.

*(Where this plan extends `improvements.md`: it incorporates **Jpegli**, **pure-Rust `quantette`**, **`zenflate`/`libdeflate`**, **SSIMULACRA2/Butteraugli closed-loop rate control**, **strict Target-KB budgets with guardrails**, **lazy per-codec `.wasm` splitting**, **Chrome 155+ JXL support**, and **exact license compatibility analysis**.)*

---

## 3. Codec-by-Codec Roadmap, Budgets & License Audit

### 3.1 License Compatibility Strategy (Critical Gate)

`origin/dev:LICENSE` is currently **AGPL-3.0**, while `03-repo-tooling-structure.md` evaluates non-OSI/dual options (e.g., PolyForm Noncommercial / AGPL+Commercial dual license).
- **If PicEdit ever uses a non-AGPL / noncommercial / commercial-dual license**, any **GPLv3+** or **AGPL-3.0** dependency requires buying a paid commercial license from its upstream author.
- **Recommendation:** Build the default PicEdit compression engine on **100% permissive licenses** (`MIT` / `Apache-2.0` / `BSD-2` / `BSD-3`) so PicEdit retains full licensing flexibility at $0 cost:
  - **AVOID by default:** `libimagequant`/`imagequant` (**GPL-3.0+ OR Commercial**), `zenjpeg` (**AGPL-3.0 OR Commercial**), `zenpng` (**AGPL-3.0 OR Commercial**), `zenquant` (**AGPL-3.0 OR Commercial**). *(Only reconsider if the maintainer formally locks PicEdit to pure AGPL-3.0 forever.)*
  - **SAFE & RECOMMENDED:** `oxipng` (MIT), `quantette` (MIT), `zenflate` (MIT/Apache-2.0), `libdeflate` (MIT), `zopfli` (Apache-2.0), `mozjpeg` (BSD-3/IJG/zlib), **`google/jpegli`** (BSD-3), `libwebp` (BSD-3 + Google patent grant), `ravif`/`rav1e` (BSD-2), `libavif`/`libaom` (BSD-2 + AOM Patent License 1.0), `libjxl` (BSD-3 + IP grant), `fast-ssim2` (BSD-2), `butteraugli` (BSD-3).

*(Not legal advice — verify bundled `LICENSE`/`PATENTS` notices prior to release.)*

### 3.2 Codec Matrix (Targets, WASM Budgets, Speed, Support & Licenses)

> **WASM sizes** reflect optimized release builds (`opt-level = "z"`, `lto = true`, `wasm-opt -Oz`). Download cost over HTTP Brotli is typically **35–45% of raw `.wasm`**. **Mobile encode times** are engineering target budgets for a mid-range Android phone (single-threaded WASM SIMD128) on **1080p (~2 MP) screenshot / 12 MP photo (resized to 2 MP web or full 12 MP noted)**.

| Codec / Module | Role & Implementation | Target Size Win vs Baseline | Target vs TinyPNG / Squoosh | Raw `.wasm` Budget (Brotli est.) | Mobile Encode Time Budget (2 MP, SIMD128) | Browser Decode Support (late 2026) | License |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **PNG Lossless** (`compressor` core) | Native `png_encoder.rs` (RGB/RGBA/Gray/GrayA/Indexed, 1/2/4/8-bit, alpha-zero, trial-deflate via `zenflate` MIT or `libdeflate` MIT) | **−15% to −40%** vs `OffscreenCanvas` PNG; optional `zopfli` extra −3% to −8% (slow) | Within **1–5%** of `oxipng -o 4` / Squoosh OxiPNG | **100–160 KB** (~45–65 KB br); `zopfli` lazy +60 KB | 120–450 ms (`balanced`); 2–12 s (`max`/`zopfli`) | 100% universal | MIT / Apache-2.0 |
| **PNG Palette Lossy** (`compressor` core) | `quantette` (MIT: Wu + Oklab K-means + selective FS dither) → true **`PLTE` + `tRNS`** + Zeng-style palette ordering | **−55% to −80%** vs 32-bit RGBA PNG on UI/screenshots/icons | Within **3–8%** of **TinyPNG** (`pngquant`/`libimagequant` + `oxipng`) | **+50–90 KB** inside `compressor` (~25 KB br) | 180–650 ms (2 MP); 80–250 ms (icon/UI) | 100% universal | MIT |
| **JPEG: MozJPEG** (`codec-jpeg` lazy) | C/Emscripten (BSD-3) — trellis quant (DC+AC), progressive scan opt, **`overshoot_deringing`**, Table 3/2 | **−10% to −18%** vs `OffscreenCanvas` / `libjpeg-turbo` at equal SSIMULACRA2 | **Matches Squoosh** MozJPEG; beats TinyJPG on sharp text/edges | **~240–280 KB** (~100 KB br) — ref: `@jsquash/jpeg` ~246 KB | 180–500 ms (2 MP); 1.0–2.5 s (12 MP) | 100% universal | BSD-3 / IJG / zlib |
| **JPEG: Jpegli** (`codec-jpegli` lazy) | Google `jpegli` C++/Emscripten (BSD-3) — float DCT, adaptive dead-zone quant, 10+ bit dynamics, **YCbCr default** (opt-in XYB ICC) | **−24% to −29%** vs `libjpeg-turbo` / **−15% to −24%** vs `mozjpeg` at Elo ≥2200 (`arXiv:2403.18589`!) | **Beats TinyJPG & Squoosh** while staying 100% `.jpg`! | **~350–600 KB** (~140–240 KB br) *(measure w/o Highway multi-arch bloat)* | 250–700 ms (2 MP); 1.2–3.0 s (12 MP) | 100% universal (YCbCr); opt-in XYB ICC requires ICC-aware viewer | BSD-3 |
| **WebP** (`codec-webp` lazy) | `libwebp` C/Emscripten (BSD-3) — lossy `-m 4..6`, **lossless + near-lossless** (`-near_lossless 60..90`) | Lossy: **−25% to −35%** vs baseline JPEG (note: ~5–10% at high SSIM2 85+); Lossless: **−26%** vs ZopfliPNG (RFC 9649 / `zopflipng_readme`) | **Matches Squoosh**; vastly beats Safari's missing/weak canvas WebP encode | **~275–340 KB** (~120–145 KB br) — ref: `@jsquash/webp` 275/337 KB SIMD | 180–600 ms (2 MP, SIMD128) | **~97%** (Baseline: Chrome 32+, FF 65+, Safari 16+) | BSD-3 + Patent Grant |
| **AVIF** (`codec-avif` lazy) | **Phase 3a:** reuse `ravif`/`rav1e` (BSD-2, already in `wasm/converter`!) **Phase 3b (if warranted):** `libavif` + `libaom` (`-cpu-used 6..8`, still-image intra) | **−30% to −50%** vs baseline JPEG on photos (best low-bitrate photo codec!) | Matches Squoosh AVIF (`libaom`); `rav1e` slightly trails `libaom` BD-rate but 1/3 binary size | `ravif`: **~0.85–1.0 MB** (shared w/ converter!); `libaom`: **~2.5–3.3 MB** (~1.0–1.3 MB br) | `rav1e` speed 6–8: 1.5–5 s (2 MP); `libaom` speed 6: 2–10+ s (2 MP) | **~96.5%+** (Baseline: Chrome 85+, FF 93+, Safari 16.4+) | BSD-2 (+ AOM Patent 1.0) |
| **JPEG XL** (`codec-jxl` lazy) | `libjxl` C++/Emscripten (BSD-3) — VarDCT, Modular, **lossless JPEG recompression (`jbrd`)** | Lossy: **−20% to −35%** vs baseline JPEG (superior text/edges/high-quality!); **Lossless JPEG recompress: −20% zero pixel loss!** | Matches Squoosh JXL; **unique lossless JPEG shrink** TinyPNG/iLoveIMG lack | **~1.0–1.6 MB** (~400–650 KB br) | 400–1,500 ms (effort 5–7, 2 MP); **<250 ms** JPEG transcode! | **Rapidly expanding (late 2026):** Safari 17+ (2023), **Chrome 155+** (`jxl-rs`, 2026), FF Nightly/evolving — show compatibility hint! | BSD-3 + IP Grant |
| **Perceptual Metrics** (`codec-metrics` lazy) | `fast-ssim2` (BSD-2) + `butteraugli` (BSD-3), WASM SIMD128 | Drives closed-loop rate control (eliminates over-encoding waste!) | Goes **beyond** TinyPNG/Squoosh (auto target quality!) | **~90–140 KB** (~40–60 KB br) | `fast-ssim2`: 40–150 ms (512–1024 px proxy); `butteraugli`: 100–350 ms | 100% (WASM SIMD128 + scalar fallback) | BSD-2 / BSD-3 |

> **Browser WebP Canvas note:** Always feature-detect `OffscreenCanvas.convertToBlob({ type: 'image/webp' })` and check `blob.type === 'image/webp'` — older WebKit silently emits PNG. Even when supported, browser WebP lacks lossless/near-lossless tuning and `-m 6`, so `libwebp` WASM is strictly superior when the user picks WebP.

> **Why JPEG XL in 2026 is worth Phase 3:** With Apple Safari 17+ shipping OS-level JXL since 2023 and **Google Chrome 155 shipping default JXL decoding via `jxl-rs` in 2026**, JXL is no longer flag-only deadware. For *archiving/photo sharing*, show a subtle compatibility tag (`"Safari 17+, Chrome 155+"` / offer `.jpg` fallback for WhatsApp/legacy portals).

> **JPEGli binary-size note:** Verify exact `cjpegli` Emscripten build size (`-Oz`, single-arch WASM SIMD128, strip decoder if only encoding!) during Phase 2 spike. If `jpegli` exceeds **700 KB** raw, keep **`mozjpeg`** (246 KB) as the default fast download and offer `jpegli` under `"Ultra JPEG"` lazy toggle — otherwise make `jpegli` the default JPEG giant!

---

## 4. Closed-Loop Perceptual Rate Control & Content Auto-Mode

### 4.1 Content-Type Auto-Classifier (Pure Rust, `<15 ms`, 0 KB ML Bloat)

Runs on a downscaled **256×256 max** preview thumbnail (nearest-neighbor for exact UI edges + box-downscaled copy for noise estimation) inside `wasm/compressor`:

| Extracted Feature | How Computed (Fast Integer/f32) | Signal |
| :--- | :--- | :--- |
| `unique_color_est` | Direct 16-bit/hash-cap set, **early-exit at 4,096 colors** | Icons/logos/UI (`≤256`), screenshots (`≤2,048`), photos (`>4,096`) |
| `flat_block_ratio` | Fraction of 4×4 blocks with `max - min ≤ 2` per channel | High (`>0.45`) on screenshots, slides, UI, logos |
| `axis_edge_ratio` | Ratio of strong horizontal/vertical gradients (`|gx| > 24 && |gy| < 6` or vice-versa) to total strong gradients | High (`>0.60`) on text, tables, UI chrome, document scans |
| `alpha_class` | `Opaque` / `Binary` (only `0` & `255`) / `Soft` (intermediate values) | Drives PNG `PLTE`/`tRNS` vs RGB drop vs WebP alpha |
| `is_grayscale` | All sampled pixels have `|R-G| ≤ 1 && |G-B| ≤ 1` | Drives PNG type 0/4 & JPEG 1-channel grayscale! |
| `noise_sigma` | Immerkaer-style fast 3×3 Laplacian MAD on **flat-ish blocks only** | Distinguishes clean studio photo vs noisy low-light phone photo |
| `paper_bg_ratio` | Fraction of bright low-saturation pixels (`L > 0.65, chroma < 0.12`) + high `axis_edge_ratio` | Flags photographed documents (`DOCUMENT_SCAN`) |

**Deterministic Auto-Routing Matrix:**

| Classified Class | Denoise Policy | Default Format ("Auto") | Codec & Preset |
| :--- | :--- | :--- | :--- |
| **`ICON_LOGO_FLAT`** (`unique ≤ 256` or `flat > 0.65` + alpha) | **OFF** | PNG (or WebP lossless) | Alpha-zeroed exact indexed `PLTE`/`tRNS` (1/2/4/8-bit), trial-deflate |
| **`SCREENSHOT_TEXT`** (`axis_edge > 0.60`, `flat > 0.35`, no heavy noise) | **OFF** *(never blur text!)* | PNG (lossless or 256-color) / WebP lossless | Exact PNG (`unique ≤ 256` → indexed lossless); if photo embedded + lossy allowed → `quantette` 256 or Jpegli/MozJPEG `4:4:4` + overshoot deringing |
| **`UI_GRAPHIC_ALPHA`** (`Soft` alpha + `flat > 0.30`) | **OFF** | PNG / WebP lossless | Alpha-zeroed `quantette` 256 (`tRNS`) vs RGBA trial-deflate, pick smaller within `SSIM2 ≥ 85` |
| **`GRADIENT_ILLUSTRATION`** (`flat > 0.20`, smooth ramps, low `noise_sigma`) | **OFF** or chroma-only mild | WebP / Jpegli (10+ bit!) | Avoid 4:2:0 banding & low-color PNG quantization unless dithering passes `SSIM2 ≥ 80` |
| **`PHOTO_CLEAN`** (`unique > 4096`, `noise_sigma < 2.5`) | **OFF** | Jpegli (`.jpg`) / AVIF / WebP | Jpegli `d` / MozJPEG `4:2:0` (`q≈82–88`) or `4:4:4` for `SSIM2 ≥ 85`; AVIF speed 6 when requested |
| **`PHOTO_NOISY`** (`noise_sigma ≥ 2.5`) | **Linear-light tile-gated bilateral + mild chroma smooth** | Jpegli / AVIF | Suppresses ISO grain that wastes 15–30% bitrate while preserving edges |
| **`DOCUMENT_SCAN`** (`paper_bg_ratio > 0.45` + `axis_edge > 0.55`) | Light flat-bg only (**preserve ink!**) | Grayscale JPEG (`overshoot_deringing`) or PNG | Pairs with `02-document-capture-scanner.md` presets (Magic Color / Sauvola B&W / Grayscale) |

### 4.2 Closed-Loop Rate Control Architecture

```mermaid
flowchart TD
    A["Input File (File API)"] --> B["Magic-Byte Sniff + Orientation-Safe Decode\ncreateImageBitmap(from-image) + sRGB Normalize"]
    B --> C["Metadata Inspector & Strip Policy\n(EXIF / GPS / XMP / ICC)"]
    C --> D["Fast Pure-Rust Classifier (<15 ms)\nClass + Tile Noise/Edge Mask + Alpha Class"]
    D --> E{"User Mode?"}
    E -->|Manual Quality| F["Single Encode (Selected Codec + Preset)"]
    E -->|Target Quality\ne.g. SSIMULACRA2 >= 80| G["Bracketed Secant Search (<= 6 iters)\nProxy crop/1024px -> Final Full-Res Verify"]
    E -->|Target File Size\ne.g. <= 200 KB| H["Stage 1: Lossless/Effort Opt + Strip\nStage 2: Quality Binary/Secant Search"]
    H --> I{"Fits Target &\nSSIM2 >= Floor (50)?"}
    I -->|Yes| J["Emit Best Output + TargetBudgetReport"]
    I -->|No: Quality Too Low| K["Stage 3: Downscale Ladder (0.85 -> 0.70 -> 0.55)\nOR Suggest Better Codec (e.g. WebP/AVIF)"]
    K --> J
    F --> J
    G --> J
```

#### Mode A: Target Perceived Quality (`SSIMULACRA2` presets)
Presets mapped directly to `cloudinary/ssimulacra2` README anchors:
- **Visually Lossless:** `SSIMULACRA2 >= 90` (flicker-test transparent)
- **High Quality (Default Auto):** `SSIMULACRA2 >= 80` (indistinguishable side-by-side 1:1)
- **Balanced Web:** `SSIMULACRA2 >= 70` (barely noticeable side-by-side, huge savings)
- **Compact Share:** `SSIMULACRA2 >= 55` (WhatsApp / thumbnails / mobile previews)

**Search Loop (Exact Algorithm):**
```text
target = preset.ssim2_target  // e.g. 80.0
tolerance = 1.5               // stop in [target, target + 1.5]
lo = codec.min_q, hi = codec.max_q  // e.g. JPEG [30, 98]; JXL d [0.0, 10.0]
q = initial_guess(content_class, target)  // e.g. PHOTO + 80 -> Jpegli q=83 / MozJPEG q=86
proxy = make_proxy(rgba, max_dim=1024)    // OR 3x 256x256 stratified tiles (max-entropy, edge, flat) if > 4 MP

for iter in 0..6:
    bytes = encode(proxy, codec, q)
    decoded = decode(bytes)
    score = fast_ssim2(proxy, decoded)
    track best_valid = smallest bytes with score >= target
    if target <= score <= target + tolerance:
        break
    if score < target:
        lo = q
    else:
        hi = q
    // Secant step clamped inside (lo, hi) with midpoint fallback if flat/non-monotonic
    q = clamped_secant_or_mid(history, lo, hi, target)
    if (hi - lo) <= codec.min_q_step:
        break

// Final full-resolution encode + single verification score (no re-loop unless delta > 3 pts)
final_bytes = encode(full_rgba, codec, chosen_q)
final_ssim2 = fast_ssim2(full_or_1024_downsampled, decode(final_bytes))  // report exact metric used
```
*Note on PNG quantization:* Discrete candidate search over `max_colors ∈ [256, 128, 64, 32, 16]` (highest savings passing `SSIM2 >= target` — never quantize if exact unique colors `<= target_colors`!). Always pick `min(lossless_bytes, quantized_bytes)` so compression **never inflates** a PNG!

#### Mode B: Strict Target-KB Budget (Forms / KYC / Email / WhatsApp)
Replaces the drifted `binarySearchQuality` in `compressionWorker.ts:72-110` and `compressionUtils.ts:146-175` with ONE Rust/shared implementation:
```text
Stage 0 — Sanity:
  If original file already <= targetBytes and format matches (no metadata privacy strip requested):
    optionally strip metadata only and return smaller file!

Stage 1 — Full-Resolution Quality Bracket Search (max 8 iterations):
  q_floor = 30 (JPEG/WebP), 20 (AVIF), d=8.0 (JXL), palette=16 (PNG)
  Seed test at q_hi = 95, then q_floor.
  If size(q_floor) <= targetBytes:
      Binary/secant search [q_floor, q_hi] for HIGHEST q with size <= targetBytes.
      Stop early if 0.95 * targetBytes <= size <= targetBytes OR (hi - lo) <= 1.
      Check perceptual floor:
        if fast_ssim2(ref, decoded) >= 50.0 -> DONE (fits target cleanly!)
        else -> flag qualityFloorHit = true, proceed to Stage 2 if autoResizeAllowed.

Stage 2 — Adaptive Downscale Ladder (only if enabled by user toggle "Allow resize to hit target"):
  For scale in [0.85, 0.70, 0.55, 0.42]:
      new_dim = max(round(orig_dim * scale), min_edge_guard=480)
      Re-run Stage 1 at higher quality (e.g. q_floor=55, prioritizing legibility over pixels!).
      If size <= targetBytes AND ssim2(downscaled_ref, decoded) >= 65.0 -> DONE (wasResized = true).

Stage 3 — Impossible Target Fallback (NEVER silently emit garbage!):
  Return smallest valid output achieved (prefer best legibility above hard min q=20) with:
    TargetBudgetReport {
      targetBytes, achievedBytes, fitsTarget: false,
      qualityFloorHit: true, wasResized, finalDimensions,
      ssim2, suggestedCodec: 'webp' | 'avif' | 'jxl',
      userMessage: "Couldn't fit 50 KB at full resolution without heavy blur. Try Allow Resize or WebP/AVIF."
    }
```

### 4.3 Metadata & Pre-Processing Rules
1. **EXIF Orientation FIRST:** Always decode with `createImageBitmap(file, { imageOrientation: 'from-image' })` (fallback: parse EXIF `0x0112` tag in Rust and rotate RGBA pixels before encoding!) so stripping EXIF **never** produces sideways phone photos.
2. **Metadata Policy (3 explicit choices):**
   - `strip-all` *(Default — privacy-first!)*: removes EXIF, GPS, XMP, IPTC, COM, `tEXt`/`zTXt`/`iTXt`, `eXIf`, `tIME`. Converts non-sRGB ICC (Display P3 / Adobe RGB) to sRGB via canvas/color profile transform before stripping ICC so colors don't wash out!
   - `strip-safe` *(matches `oxipng --strip safe`)*: strips non-rendering metadata while preserving ICC/cICP/gAMA/sRGB/pHYs.
   - `keep-color-profile`: preserves ICC profile only (strips GPS/camera serials).
3. **Linear-Light Edge-Preserving Denoise (`denoise.rs` upgrade):**
   - Convert sRGB → linear light via 256-entry LUT (zero `powf()` per pixel!).
   - Replace `.exp()` inside inner bilateral loop with precomputed Gaussian range LUT (`exp_lut[0..=255]`).
   - Run **only** on tiles classified as `NOISY` (flat-region variance / Laplacian MAD above threshold) — **0% touch** on `SCREENSHOT_TEXT`, `ICON_LOGO_FLAT`, and sharp ink edges!
   - Chroma-only smoothing in Oklab (`a`, `b` channels only, keeping `L` crisp) for mild photo noise.
4. **Input Trust Boundary:** Magic-byte signature sniffing (`FF D8 FF`, `89 50 4E 47`, `52 49 46 46..57 45 42 50`, `ftyp avif/heic`, `FF 0A` / `00 00 00 0C 4A 58 4C`) before decoding.

---

## 5. Crate Layout, Web Worker Plan & Benchmarking Harness

### 5.1 Proposed `wasm/` Workspace Layout (Modular + Lazy-Loaded)

```text
wasm/
├── Cargo.toml                  # Shared release profile: opt-level="z", lto=true, codegen-units=1, strip=true
├── compressor/                 # CORE (~100–160 KB raw, always loaded on /img-compressor)
│   ├── Cargo.toml              # MIT/Apache-2 deps: wasm-bindgen, zenflate (or miniz_oxide), quantette (no_std, no threads)
│   └── src/
│       ├── lib.rs              # Unified API: sniff_format, analyze_and_classify, compress_png, plan_rate_control
│       ├── classify.rs         # Fast 256px content-type classifier + tile noise/edge map
│       ├── metadata.rs         # EXIF orientation parser, PNG chunk stripper, JPEG APP marker stripper
│       ├── preprocess/
│       │   ├── color.rs        # sRGB↔Linear LUT, Oklab & XYB conversions (exact JXL equations!)
│       │   └── denoise.rs      # Tile-gated linear/Oklab bilateral + LUT exp + chroma smooth
│       ├── quant/
│       │   ├── mod.rs          # QuantizedImage { palette, indices, tRNS, err_stats }
│       │   ├── quantette_adp.rs# MIT Wu + Oklab K-means adapter (eval vs upgraded native quantize.rs)
│       │   └── order.rs        # Palette reordering (luminance + Zeng greedy co-occurrence) for DEFLATE
│       ├── png/
│       │   ├── encoder.rs      # Color types 0/2/3/4/6, bit depths 1/2/4/8, tRNS, alpha-RGB zeroing
│       │   ├── filters.rs      # Reused scratch buffers! MinSum, Entropy, Bigrams, BigEnt + filter families
│       │   ├── deflate.rs      # Pluggable backend: fast (zenflate/miniz) | balanced | optimal (zopfli optional)
│       │   └── evaluate.rs     # Trial-deflate candidate scoring (oxipng mentality!)
│       └── rate_control.rs     # Candidate lattice, R-D scoring, secant/binary Target-KB + Quality state machine
├── codec-metrics/              # LAZY (~90–140 KB raw, loaded only for Auto Quality / Verify toggle)
│   ├── Cargo.toml              # fast-ssim2 (BSD-2), butteraugli (BSD-3), wasm-bindgen
│   └── src/lib.rs              # ssim2_score, butteraugli_score, butteraugli_map, ms_ssim_5scale (Wang 2003 exact!)
├── codec-zopfli/               # LAZY (~60 KB raw, optional "Max PNG (Slow)" toggle)
│   └── ...                     # zopfli (Apache-2.0) wrapper for raw zlib IDAT squeezing
├── codec-avif/                 # LAZY (shared with wasm/converter — DO NOT duplicate rav1e!)
│   └── ...                     # Move ravif (BSD-2) out of converter OR expose shared encode_avif()
└── external-codecs/            # Build script compiles C/C++ Emscripten artifacts -> staging -> public/wasm/codecs/
    ├── mozjpeg/                # BSD-3 (~246 KB raw, single-thread + SIMD128)
    ├── jpegli/                 # BSD-3 (~350–600 KB raw, spike-verified size, YCbCr default)
    ├── libwebp/                # BSD-3 (~275–337 KB raw, lossy + lossless + near-lossless)
    └── libjxl/                 # BSD-3 (~1.0–1.6 MB raw, VarDCT + lossless JPEG recompression)
```

*(Single canonical TS core: delete duplicate logic from `src/img-compressor/lib/compressionUtils.ts` and retire unused `src/img-compressor/worker.ts`, keeping one `compressionWorker.ts` orchestrating lazy codec imports via `CodecRegistry`!)*

### 5.2 Web Worker, SIMD & Memory Strategy

1. **Lazy Per-Codec Loading (`CodecRegistry`):**
   - Page mount loads **only** `compressor` core (~100–160 KB raw, ~50 KB Brotli) — instant startup even on 3G/4G.
   - `codec-jpeg` / `codec-jpegli` / `codec-webp` / `codec-avif` / `codec-jxl` / `codec-metrics` are fetched **on demand** when selected (or prefetched on hover/idle on Wi-Fi/`navigator.connection.saveData === false`).
   - Compiled `WebAssembly.Module` instances are cached in the worker and backed by Cache API versioned by content hash (`04-production-engineering.md`).
2. **SIMD128 Auto-Dispatch:**
   - Emit both `*_simd.wasm` (`RUSTFLAGS="-C target-feature=+simd128"`) and baseline `*.wasm`; detect once with `WebAssembly.validate(...)` (tiny ~40-byte SIMD probe — zero npm dependency!). Expect **2–4× speedup** on `fast-ssim2`, `butteraugli`, `libwebp`, and `zenflate`.
   - Default to **single-threaded per worker** (zero COOP/COEP dependency, avoids Vite/Turbopack nested-worker bundler issues noted in `jsquash_readme.md`!).
3. **Mobile Memory & Pool Discipline:**
   - Update `src/lib/workerPoolBridge.ts:43-46`: clamp pool size to **`1` (low-RAM/≤4 GB) or `2` (modern phones)** on mobile touch devices, `2–4` on desktop — prevents OOM tab crashes when processing 50 MP smartphone photos!
   - **Drop base64 `dataUrl` creation** in `compressionWorker.ts:220`: transfer raw `ArrayBuffer` only, create `URL.createObjectURL(blob)` on main thread, revoke on remove/clear/unmount (cuts peak RAM by **~33%+** per image!).
   - Explicit `bitmap.close()` in `finally`, plus reuse scratch `OffscreenCanvas` inside the worker.
   - For 24–50 MP images on mobile Safari/Android (`deviceMemory <= 4` or canvas limit hit), enforce safe decode cap or prompt downscale before allocating multiple full-size RGBA buffers (note: 50 MP × 4 B = **200 MB per copy!**).
   - Cancelability: abort long encodes (`zopfli`, `avif`, `jxl`) cleanly via worker termination + transparent slot respawn.

### 5.3 Reproducible Benchmarking Harness (`scripts/bench-compression.mjs` + `bench/corpus/`)

Keep corpus out of git (fetched/cached via manifest + SHA-256 checksums, stored under `temp/bench-corpus/` or CI cache):

| Bucket | Dataset / Source | Count | What It Catches |
| :--- | :--- | ---: | :--- |
| **Classic Photos** | Kodak Lossless True Color (768×512) | 24 | Standard cross-paper comparisons (MozJPEG tables, PSNR-HVS-M) |
| **Perceptual Ground Truth** | **CID22 Validation** (same 49 images as `arXiv:2403.18589`!) | 49 | Direct apples-to-apples comparison vs published Jpegli/MozJPEG/turbo Elo curves! |
| **Smartphone Photos** | Real 12–50 MP EXIF-rotated (daylight, low-light ISO noise, portraits, skies) | 12 | Orientation bugs, ICC/Display P3 washing, noise waste, mobile OOM/latency |
| **Screenshots & Text** | Light/dark UI captures, code editors, web pages, Hindi/CJK/Latin text | 15 | Text ringing, accidental denoise blur, subpixel fringes |
| **UI Graphics / Alpha** | Logos, icons, badges (binary + soft alpha gradients, ≤256 & >256 colors) | 15 | `PLTE`/`tRNS` correctness, transparent-RGB leaks, halo artifacts |
| **Document Scans** | Phone-captured paper receipts/IDs/forms with uneven shadows | 10 | Target-KB legibility (50–200 KB!), overshoot deringing, grayscale win |

**Metrics Recorded Per `(image, codec, preset)` → JSON + Markdown Trend Diff:**
- `inputBytes`, `outputBytes`, `savedPct`, `bpp` (bits/pixel)
- `ssimulacra2` (`fast-ssim2` v2.1), `butteraugli3Norm` & `butteraugliMax`, `msSsim5Scale` (Wang 2003 exact)
- `encodeMs` (median of 3 runs, desktop + 4× CPU-throttled mobile Playwright run), `wasmColdLoadMs`, `peakHeapMB`
- **Hard Invariant Checks:** decoded pixel equality (exact for lossless modes!), orientation match, alpha channel fidelity, valid magic bytes, no output > input (for "auto/keep smallest" modes), metadata actually stripped when `strip-all`.
- **External Oracles (CLI baseline only, never shipped):** `oxipng -o 4`, `oxipng + pngquant`, `zopflipng`, `cjpegli`, `cjpeg` (MozJPEG), `cwebp -m 6`, `avifenc`, `cjxl`, Chrome `OffscreenCanvas.convertToBlob()`.

---

## 6. Phased Implementation Roadmap & Acceptance Gates

### Phase 0 — Foundation, Drift Removal & Benchmark Harness (Est. 3–5 days)
- Build `scripts/bench-compression.mjs` + manifest for Kodak, CID22 val, UI/screenshot/alpha/doc-scan sets.
- Remove duplicated compression logic (`compressionUtils.ts` becomes a thin error/fallback shell sharing one `rate_control` path; retire unused `src/img-compressor/worker.ts`).
- Drop `dataUrl` creation in `compressionWorker.ts:220` (use Object URLs on main thread).
- Add `imageOrientation: 'from-image'` + `scripts/build-wasm.mjs` strict mode (`--strict` in CI/bench fails if `compressor` fails!).
- Enable `wasm-opt -Oz` (verify `binaryen` in CI) + `simd128` dual-build plumbing.
- **Acceptance Gate:**
  - Zero algorithm drift (single pipeline test passes).
  - Baseline CSV/JSON recorded for current `HEAD` Canvas path & `dev` `7e81977` PNG path across all 6 buckets.
  - CI fails immediately if `compressor_bg.wasm` fails to build.

### Phase 1 — Land `7e81977` & Finish the Native PNG Giant (Est. 1.5–2 weeks)
- Cherry-pick/merge `7e81977` PNG modules onto feature branch.
- Fix `quantize.rs`: remove dead `color_map` (`O(N×K)` → fast lookup/cache), **output indexed `(palette, indices, tRNS)`**, move `quantette` (MIT, Wu + Oklab K-means) into an A/B bench vs upgraded native quantizer and keep the winner!
- Upgrade `png_encoder.rs`: add **color type 3 (`PLTE` + `tRNS`)**, grayscale (`0`/`4`), **1/2/4-bit depth packing**, **alpha-RGB zeroing** (when safe/enabled), luminance + Zeng-style **palette reordering**.
- Fix `png_filter.rs`: hoist 256 KB `bigram_buf` and 5 row scratch buffers out of the row loop; add filter-strategy families (`All None`, `All Sub`, `All Up`, `All Avg`, `All Paeth`, `MinSum`, `Entropy`, `BigEnt`) + **real trial-deflate scoring** (fast deflate probe → pick winning stream!).
- Evaluate `zenflate` (MIT/Apache-2.0) vs `miniz_oxide 0.9` vs `libdeflate` (MIT) in WASM; wire optional lazy `zopfli` (Apache-2.0) for `"Max PNG (Slow)"`.
- Turn **denoise OFF by default for PNG** (`SCREENSHOT_TEXT` / `UI_GRAPHIC_ALPHA` / `ICON_LOGO_FLAT` safe!).
- Fix `ssim.rs` to exact Wang et al. 2003 5-scale MS-SSIM weights (`[0.0448, 0.2856, 0.3001, 0.2363, 0.1333]`, LPF + Gaussian windows) for accurate Phase 1 checks.
- **Acceptance Gate:**
  - Lossless PNG **100% pixel-identical** (except explicitly zeroed fully-transparent RGB) across all test PNGs.
  - Within **2–5%** of `oxipng -o 4` on lossless corpus, and **15–40% smaller** than `OffscreenCanvas` PNG.
  - Palette PNG within **3–8%** of TinyPNG (`pngquant + oxipng`) on UI/screenshot/icon buckets, **55–80% smaller** than 32-bit RGBA PNG, `SSIM2 >= 80` default.
  - `compressor_bg.wasm` ≤ **200 KB** raw (~80 KB Brotli) excluding lazy `zopfli`.
  - 2 MP PNG encodes in **≤ 500 ms** median (`balanced`, SIMD128, mid-range Android profile).

### Phase 2 — `mozjpeg` + `jpegli` JPEG Giant (Est. 1.5–2 weeks)
- Add `CodecRegistry` lazy loader + versioned Cache API storage in `compressionWorker.ts`.
- Compile & integrate **`mozjpeg`** (BSD-3, ~246 KB raw: trellis quant, progressive opt, `overshoot_deringing`, Table 3 default + Table 2/4 options).
- Spike & compile **`google/jpegli`** (BSD-3, encoder-only, SIMD128, YCbCr default, distance parameter, optional opt-in XYB ICC toggle with compatibility warning).
- Implement safe EXIF orientation baking + `strip-all` / `strip-safe` / `keep-color-profile` metadata stripping + sRGB normalization for Display P3 inputs.
- **Acceptance Gate:**
  - On **CID22 validation (49 images)**, Jpegli beats `OffscreenCanvas` & `libjpeg-turbo` by **≥ 25% bytes at Elo/SSIMULACRA2 equivalent** (matching `arXiv:2403.18589` trend!), and matches/beats MozJPEG by **≥ 15%** at high quality (`SSIM2 ≥ 85`).
  - Zero sideways EXIF-rotated smartphone photos; GPS/EXIF verified absent in `strip-all` output.
  - `codec-jpeg` (`mozjpeg`) ≤ **300 KB** raw; `codec-jpegli` ≤ **700 KB** raw (if heavier, keep MozJPEG default and Jpegli as `"Ultra JPEG"` lazy option!).
  - 2 MP photo encodes in **≤ 700 ms** median (SIMD128 mobile).

### Phase 3 — WebP, AVIF & JPEG XL Lazy WASM Codecs (Est. 2–3 weeks)
- **`codec-webp` (`libwebp` BSD-3):** lossy `-m 4..6`, **lossless**, and **near-lossless** (`60..90`). Replace Canvas WebP path.
- **`codec-avif`:** refactor existing `ravif`/`rav1e` (BSD-2) out of `wasm/converter` into a shared lazy module (saves duplicating ~900 KB!). Benchmark `ravif` speed 6–8 vs lazy `libavif`/`libaom` (`cpu-used 6`) on Kodak + CID22 — only ship `libaom` if BD-rate win justifies **+2.5–3.3 MB** lazy download & license check passes.
- **`codec-jxl` (`libjxl` BSD-3):** VarDCT lossy + Modular lossless + **bit-exact lossless JPEG recompression (`jbrd`)** button when user uploads `.jpg` files! Surface browser badge (`"Safari 17+, Chrome 155+"` + `.jpg` fallback tip for WhatsApp/legacy sharing).
- **Acceptance Gate:**
  - WebP lossless **≥ 20% smaller** than optimized lossless PNG on alpha/UI corpus; WebP works identically on Safari/WebKit (never silently emits PNG).
  - JXL lossless JPEG recompression achieves **~18–22% byte reduction** AND round-trips **bit-identically (SHA-256 match)** back to the original `.jpg` via `djxl`!
  - AVIF achieves **≥ 30% smaller** than baseline JPEG on CID22 photos at `SSIM2 ≈ 80` without blocking UI thread (cancelable!).
  - Zero impact on initial page load: unused codec `.wasm` files report **0 network bytes** until selected.

### Phase 4 — Auto-Classifier + Closed-Loop `SSIMULACRA2` Rate Control (Est. 1.5–2 weeks)
- Add lazy `wasm/codec-metrics/` (`fast-ssim2` BSD-2 + `butteraugli` BSD-3, SIMD128).
- Ship pure-Rust `classify.rs` (7 classes incl. `DOCUMENT_SCAN` handoff synergy with `02-document-capture-scanner.md`) + linear/Oklab tile-gated bilateral denoise (`exp` LUT!).
- Wire **Mode A (Target Perceived Quality: `SSIMULACRA2 >= 90 / 80 / 70 / 55`)** and **Mode B (Strict Target-KB: `50 KB / 100 KB / 200 KB / 500 KB / 1 MB / 2 MB` + custom KB)** with quality-floor guardrail (`SSIM2 < 50`), optional resize ladder, and `TargetBudgetReport` UX.
- **Acceptance Gate:**
  - Content classifier accuracy **≥ 90%** across labeled 6-bucket corpus (`SCREENSHOT_TEXT` NEVER gets denoised!).
  - Mode A hits target `SSIMULACRA2` within **`[target, target + 2.0]`** on **≥ 90%** of images in **≤ 6 iterations** (≤ 1.5 s total for 2 MP JPEG/WebP on desktop, ≤ 3.5 s throttled mobile).
  - Mode B hits target KB budget on **100% of feasible images** without overflowing target, and emits actionable `qualityFloorHit` report (never silent unreadable mush!) on infeasible budgets like `50 KB` on a complex 12 MP photo.
  - Zero regressions in CI benchmark trend dashboard across all 6 buckets.

---

## 7. Open Decisions for Review

1. **License lock-in confirmation:** Confirm **100% permissive codec stack** (`quantette` MIT + `mozjpeg`/`jpegli`/`libwebp`/`libjxl` BSD) over GPL/AGPL (`libimagequant`, `zenjpeg`, `zenpng`) to keep PicEdit's future license choice unblocked (coordinated with `03-repo-tooling-structure.md`).
2. **Jpegli vs MozJPEG default:** Confirm Phase 2 spike threshold (`≤ 700 KB` raw → Jpegli default `.jpg`; `> 700 KB` → MozJPEG default + `"Ultra JPEG"` lazy Jpegli toggle).
3. **AVIF encoder choice:** Confirm starting with **shared `ravif`/`rav1e`** (already in `wasm/converter`, ~900 KB shared) before deciding whether a separate ~3 MB `libaom` lazy download is justified.
4. **Metadata default:** Confirm `strip-all` (with orientation baking + sRGB conversion of Display P3) as the privacy-first default, with `strip-safe` / `keep-color-profile` toggle in settings.

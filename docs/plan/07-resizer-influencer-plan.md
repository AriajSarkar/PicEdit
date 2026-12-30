# 07 — Influencer-Grade, Ultra-Fast, Auto-Detecting Image Resizer Plan

> **Scope:** Planning blueprint only (no source/config/public edits). Builds on existing `src/img-resizer/`, `wasm/resizer/`, `src/img-compressor/`, `src/lib/zipUtil.ts`, and `src/lib/shareUtils.ts`.  
> **Research archive:** Open-access papers, specs, and reference docs saved in [`temp/resizer/`](../../temp/resizer/).  
> **Goal:** Upgrade PicEdit's resizer into a **client-side, privacy-first, studio-quality creator engine** with broadcast-grade linear-light resampling, 0-MB spectral saliency auto-cropping, optional lazy neural face framing, verified 2026 social + ID/visa preset packs, seamless carousel slicing, safe-zone overlays, smart background fills, focal-point pinning, batch rename templates, and exact target-KB output via a shared bridge to `img-compressor`.

---

## 1. Research Archive (`temp/resizer/`) & Extracted Insights

### 1.1 Files Saved in `temp/resizer/` (15 verified files, ~4.5 MB total)

| File | Size | Type | Source / Author | Key Insights Extracted |
| --- | ---: | --- | --- | --- |
| `blazeface-2019-arxiv-1907.05047.pdf` | 295 KB | PDF (4 pp) | Bazarevsky et al., Google Research (2019), `arXiv:1907.05047v2` | Single/Double BlazeBlocks with `5×5` depthwise convs (pointwise `1×1` is `4.3×` slower than `3×3` DW); `128×128×3` front model stops at `8×8` feature map with 6 square anchors/cell; weighted-mean tie resolution cuts jitter by **30–40%** and boosts AP **+10%** vs vanilla NMS; **98.61% AP** @ IoU 0.5, **0.6 ms** iPhone XS / **3.4 ms** Pixel 3 (TFLite GPU FP16); emits **6 keypoints** (eye centers, ear tragions, nose tip, mouth center) → roll angle + exact headroom/passport framing. |
| `hou-zhang-2007-spectral-residual-saliency.pdf` | 1.7 MB | PDF (8 pp) | Hou & Zhang, CVPR 2007, SJTU BCMI Lab | Pre-attentive saliency from natural-image `1/f` log-spectrum redundancy removal: operate at **64×64** scale (matches visual scale of proto-objects; fast FFT), compute `L(f)=log|F(I)|`, smooth `A(f)=h₃(f)*L(f)` with `3×3` box kernel, `R(f)=L(f)−A(f)`, preserve original phase `P(f)`, invert `S(x)=g(x)*|F⁻¹(exp(R(f)+iP(f)))|²` with Gaussian smoothing (`σ=8` in paper; scaled to `σ≈2–3` at 64×64 or post-upsample). Threshold `3×E[S(x)]` extracts proto-objects with zero training data and **0 KB ML weights**. |
| `mitchell-netravali-1988.pdf` | 2.2 MB | PDF (8 pp) | Mitchell & Netravali, ACM SIGGRAPH 1988 (Bell Labs) | Classifies 4 defects: prealiasing, postaliasing, blurring, ringing, anisotropy. Defines 2-parameter piecewise-cubic family `(B, C)`: `(1/3, 1/3)` balances sharpness vs ringing/blur ("Mitchell"); `(0, 1/2)` is Catmull-Rom (sharper, more overshoot); `(1, 0)` is cubic B-spline (blurry); `(3/2, -1/4)` suppresses Nyquist Moiré as a notch filter but blurs. |
| `imagemagick-resize-docs.html` | 107 KB | HTML | ImageMagick Usage — Resize | Documents Eric Brasseur's gamma error in detail (resizing sRGB directly treats non-linear values as linear light, darkening fine high-contrast detail and shifting hues); compares linear RGB vs perceptual vs **sigmoidal** colorspaces. Key Nicolas Robidoux quote: *"linear light colour spaces produce exaggerated dark halos, and 'perceptual' colour spaces produce exaggerated light halos"* → motivates Mitchell/Robidoux or gentle unclamped/clamped linear-light Lanczos3 + subtle adaptive unsharp mask. |
| `imagemagick-filter-docs.html` | 161 KB | HTML | ImageMagick Usage — Resampling Filters | Documents orthogonal tensor filters vs **EWA (Elliptical Weighted Averaging)** Jinc-windowed resampling (`LanczosSharp`), noting Jinc's first zero crossing at `≈1.2196699` (between `1.0` and `√2`) and why EWA excels for arbitrary warps/rotations while separable Lanczos3 / Mitchell are much faster for axis-aligned resize. |
| `johnnovak-gamma-guide.html` | 47 KB | HTML | John Novak — *What Every Coder Should Know About Gamma* | Practical reference for sRGB piecewise transfer (`12.92` linear toe, `0.04045`/`0.0031308` breakpoints, `γ≈2.2` vs exact `2.4`), linear-light blending, antialiasing, and hue shifts from gamma-incorrect downscaling. |
| `fast-image-resize-README.md` | 9.6 KB | Markdown | `Cykooz/fast_image_resize` | Confirms **Wasm32 SIMD128** acceleration for U8/U8x4/F32x4; notes critical LLVM regression warning in **Rust 1.95–1.98** (`rust-lang/rust#157456`) affecting U8x4 alpha division on `wasm32-simd128` (must pin toolchain or test SIMD alpha unpremultiply!); provides single-thread reference timings on `4928×3279 → 852×567` RGBA8 (`Lanczos3`: `51.62 ms` scalar Rust, `26.88 ms` SSE4.1, `24.48 ms` AVX2 vs `216.80 ms` `resize` crate and `329.39 ms` `libvips` with alpha mul/div). |
| `imageflow-README.md` | 15 KB | Markdown | `imazen/imageflow` | Practical architecture reference for high-quality web resizing pipelines (points to Burger & Burge / Wolberg references for resampling kernels). |
| `smartcrop.js` | 18 KB | JS source | Jonas Wagner (`jwagner/smartcrop.js`, MIT) | Exact reference heuristics: Laplace edge detector, normalized RGB skin vector `[0.78, 0.57, 0.44]` (`skinWeight=1.8`, `detailWeight=0.2`, `saturationWeight=0.1`, `boostWeight=100.0`, `edgeWeight=-20.0`, `outsideImportance=-0.5`, `edgeRadius=0.4`, `ruleOfThirds=true`, `prescale→256px`, `scoreDownSample=8`). **Important fairness finding:** single hardcoded light-skin RGB vector biases against darker skin tones and fires falsely on wood/cardboard/beige walls — our Tier-1 design replaces it (details in §3.1). |
| `smartcrop-js-README.md` | 11 KB | Markdown | `jwagner/smartcrop.js` | Documents `boost` regions (passing face boxes with high weight) and crop-scoring workflow. |
| `opencv-zoo-yunet-README.md` | 3.2 KB | Markdown | OpenCV Zoo (`face_detection_yunet`) | **YuNet** (Wu, Peng & Yu, *Machine Intelligence Research* 2023, Vol. 20(5), pp. 656–665): `75,856` params (YuNet-n), detects faces **~`10×10` to `300×300` px** (so large photos **must** be prescaled to ≤640 px long edge before inference!). Documents `2026may.onnx` (dynamic H/W shapes, default for ORT), `2023mar.onnx` (static shape), and `2023mar_int8bq.onnx` (block-quantized INT8, block 64). Eval AP: FP32 **`0.8844 / 0.8656 / 0.7503`**, INT8-block **`0.8845 / 0.8652 / 0.7504`**, INT8-quant **`0.8810 / 0.8629 / 0.7503`** (Easy/Med/Hard on WIDER Face). |
| `opencv-zoo-yunet-LICENSE` | 1.1 KB | License | Copyright (c) 2020 Shiqi Yu | Code/model repo is **MIT License**. *Legal caveat noted from upstream discussions:* pre-trained weights were trained on **WIDER Face** (research/non-commercial dataset terms), so document this clearly before shipping bundled commercial weights. |
| `yunet-2023mar-lfs-pointer.txt` | 131 B | Git LFS ptr | `opencv/opencv_zoo` | Verifies exact `face_detection_yunet_2023mar.onnx` size = **`232,589 bytes`** (~227.1 KiB), SHA-256 `8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4`. |
| `princeton-seam-carving-spec.html` | 15 KB | HTML | Princeton COS 226 / Algs4 | Exact dual-gradient energy formula `Δx²(x,y) + Δy²(x,y)` and DP cumulative-minimum vertical/horizontal seam backtracking specification. |
| `caire-seam-carving-README.md` | 15 KB | Markdown | `esimov/caire` (v1.6.1) | Practical seam-carving lessons: Sobel energy alone deforms **faces and text**; real-world tools require face detection (e.g., Pigo cascade) + Canny text masking + user protective masks + debug view. |

> **Archive availability notes (verified, no gated files kept):**
> - **Avidan & Shamir (2007), *Seam Carving for Content-Aware Image Resizing*, SIGGRAPH 2007:** MERL `TR2007-087.pdf` is 20.3 MB at ~7 KB/s and Berkeley's `imret.pdf` mirror redirects to CalNet SSO (removed). Covered locally via `princeton-seam-carving-spec.html` + `caire-seam-carving-README.md`.
> - **Eric Brasseur, *Gamma Error in Picture Scaling* (2007):** `ericbrasseur.org` had an OpenSSL issuer-cert error over HTTPS and empty reply over HTTP. Covered locally via `imagemagick-resize-docs.html` + `johnnovak-gamma-guide.html` + `fast-image-resize-README.md`.
> - **Achanta et al. (2009), *Frequency-tuned Salient Region Detection* (CVPR, DOI `10.1109/CVPR.2009.5206596`)** & **Itti, Koch & Niebur (1998), *PAMI 20(11)*** & **Rubinstein et al. (2008), *Improved Seam Carving*** & **Turkowski (1990), *Graphics Gems***: cited via scholarly metadata (IEEE/ACM/EPFL Infoscience); full algorithmic roles compared in §3.

### 1.2 Face/Person Detection Runtime Comparison (Verified Sizes & Licenses)

| Option | Model File & Size | Runtime WASM Size | Code / Weight License | Accuracy / Notes |
| --- | --- | --- | --- | --- |
| **Tier 1: Pure-Rust Saliency** | **0 KB** | +~18–30 KB added to `resizer_bg.wasm` | First-party | Zero extra download, instant cold start, handles products/food/landscapes/pets/text/people without bias. |
| **Tier 2A: MediaPipe BlazeFace** (`@mediapipe/tasks-vision`) | `blaze_face_short_range.tflite`: **~230 KB** (FP16, ≤2 m)<br>`blaze_face_full_range.tflite`: **~1.1 MB** (FP16, ≤5 m) | **~8.9 MB** (`vision_wasm_internal.wasm`, monolithic) + ~205 KB JS glue | **Apache-2.0** (cleanest commercial redistribution!) | 6 keypoints (eyes, ears, nose, mouth) → roll + passport crown/chin estimation. Lazy CDN/opt-in only. |
| **Tier 2B: OpenCV Zoo YuNet** (`onnxruntime-web`) | `face_detection_yunet_2023mar.onnx`: **232,589 B** (fixed)<br>`2026may.onnx` (dynamic) / `int8bq` | **`11,133,407 B`** (`ort-wasm-simd-threaded.wasm`, **already in `node_modules`!**)<br>`21,596,019 B` (`.jsep.wasm` WebGPU) | Code **MIT**; ⚠️ **WIDER Face** non-commercial training-data caveat | 5 landmarks; WIDER Face Hard AP `0.7503`. Already shares runtime with PicEdit's `@huggingface/transformers` / `@imgly/background-removal` routes! Note: `public/coi-serviceworker.js` is already deployed for COOP/COEP threaded WASM. |
| **Tier 2C: Pure-Rust Tiny CNN / Cascade (Phase 4 stretch)** | ~120–230 KB quantized INT8/FP16 embedded/fetched separately | **0 MB** external runtime (~150–350 KB total!) | Apache-2.0 / MIT (verify training set!) | Custom depthwise-separable forward pass or **Pigo** binary-tree cascade in Rust WASM; best long-term bundle size if commercial licensing allows. |

**Recommendation:** Ship **Tier 1 (0-MB Rust saliency)** on by default for every user. Offer **Tier 2A (MediaPipe BlazeFace, Apache-2.0)** as the cleanest commercially-safe lazy opt-in download (activated on "Smart Face Framing" toggle or Passport/ID preset selection), cached in CacheStorage/IndexedDB. Keep **Tier 2B (YuNet via `onnxruntime-web`)** documented as a dev/bench alternative only unless legal clears WIDER Face weight redistribution — and note PicEdit already ships `onnxruntime-web` in `node_modules` (so zero *extra* npm dependency if ever approved).

---

## 2. Audit of Existing `wasm/resizer/` & `src/img-resizer/`

### 2.1 What Is Already Good (Keep & Reuse)
- **Clean worker pool architecture:** `src/img-resizer/lib/resizeWorkerBridge.ts` wraps `WorkerPoolBridge` with 2–4 background workers and graceful main-thread fallback (`resizeImage.ts`).
- **Tiny current WASM artifact:** `public/wasm/resizer/resizer_bg.wasm` is only **23,673 bytes** (~23.1 KiB) with zero extra crates beyond `wasm-bindgen = "0.2"`.
- **Correct alpha premultiplication intent:** `wasm/resizer/src/lib.rs` (lines 49–63) already premultiplies alpha before resizing and unpremultiplies afterward — preventing the worst black-fringe artifact on transparent PNGs.
- **Separable 2-pass structure & edge clamping:** `wasm/resizer/src/lanczos.rs` splits horizontal and vertical passes (`O(N·M·K)`) and widens support `filter_scale = ratio.max(1.0)` when downscaling to suppress aliasing.
- **Zero-dependency export plumbing:** `src/lib/zipUtil.ts` (Store-method ZIP, CRC-32 — ideal for already-compressed images!) and `src/lib/shareUtils.ts` (`useCanShareFiles`, `shareAll`) are production-ready.
- **Existing target-KB search helper:** `src/img-compressor/lib/compressionUtils.ts` (lines 146–175) already implements `binarySearchQuality()`.
- **Polished touch/keyboard UI & persistence:** `ResizeControls.tsx`, `VisualResizerModal.tsx`, `OverlayHandles.tsx` (≥44–48 px touch hit targets), and `usePersistedConfig` (`picedit:resizer-config:v1`).
- **COI service worker deployed:** `public/coi-serviceworker.js` enables `crossOriginIsolated` for `SharedArrayBuffer` / threaded WASM where needed.

### 2.2 Gaps, Bugs & Performance Bottlenecks Found

| Area | File & Lines | Finding | Impact |
| --- | --- | --- | --- |
| **Gamma error (Eric Brasseur)** | `wasm/resizer/src/lanczos.rs:90-103, 155-168` | Filters directly in **sRGB gamma-encoded space** instead of linear light. | High-contrast details, thin hair/text, textures, and color edges **darken and shift hue** when downscaled. |
| **Quantized `u8` premul + intermediate pass** | `wasm/resizer/src/lib.rs:49, 69-79`; `lanczos.rs:61, 128` | Premultiplied RGB stored in `Vec<u8>` before filtering AND horizontal pass quantized back to `Vec<u8>` before vertical pass. | Banding + severe precision loss at low alpha (e.g., `a=10` collapses RGB to ≤10 levels before Lanczos!). |
| **No weight-table precomputation** | `wasm/resizer/src/lanczos.rs:71-95, 133-160` | Calls `f64::sin()` + division (`sinc(x) * sinc(x/3)`) for **every pixel × every row/col × every tap**. | **~5–15× slower** than precomputed per-column / per-row weight tables! |
| **Suboptimal Rust release profile & `wasm-opt`** | `wasm/resizer/Cargo.toml:6-7`; `wasm/Cargo.toml:5-9` | `wasm-opt = false` in `resizer/Cargo.toml`; workspace uses `opt-level = "z"` (minimizes size over speed), no `simd128` build variant. | Misses ~15–25% smaller/faster WASM and ~2–4× inner-loop speed from `opt-level = 3` + SIMD128. |
| **Missing broadcast resampling features** | `wasm/resizer/src/lanczos.rs` | Only `Lanczos3` & `Bilinear`. No **Mitchell-Netravali** `(1/3,1/3)`, **Catmull-Rom** `(0,1/2)`, **Robidoux/LanczosSharp**, or **adaptive post-downscale unsharp mask**. | No ringing control for text/UI/screenshots; downscaled photos look slightly soft vs Lightroom/Sharp. |
| **`fit: 'cover'` bypasses WASM completely!** | `src/img-resizer/lib/resizeWorker.ts:336-346`; `resizeImage.ts:80-90` | Always routes `cover` mode to browser `OffscreenCanvas` 2D `drawImage()` with center-only crop. | Loses Lanczos3 quality, loses linear-light & premul guarantees, **and breaks auto-crop** on social presets! |
| **Visual Resizer 1:1 crop math bug** | `useResize.ts:214-231`; `useResizeInteraction.ts:128-137`; `geometry.ts:23-42` | `computeCrop` and `boxRect` treat target output `dims.width×dims.height` as **source pixels** at 1:1 scale, and `useResize.ts` clamps `dims.width/height` against `originalWidth/originalHeight` instead of source crop box. | Choosing `1080×1350` on a `4000×3000` photo displays a tiny centered rectangle and **extracts a zoomed-in 1080×1350 slice** instead of framing the full height and scaling down! |
| **Sidebar change wipes all manual crops** | `src/app/img-resizer/page.tsx:246-252` | Any sidebar tweak (even changing JPEG quality or output format!) calls `clearAllPerImageDims()`. | Frustrating UX — destroys careful visual framing tweaks when adjusting quality/format! |
| **Duplicate preset & dimension logic** | `src/img-resizer/lib/resizeWorker.ts:50-144` vs `types/index.ts:79-104` & `dimensions.ts` | Entire preset list and `calculateOutputDimensions()` are copy-pasted in the worker (and `resizeWorker.ts` skips `@/` imports). | High drift risk once we add 2026 presets, safe zones, and pack definitions. |
| **Double memory transfer (`dataUrl` + `arrayBuf`)** | `src/img-resizer/lib/resizeWorker.ts:382-405` | Encodes full Blob to base64 `dataUrl` (~33% RAM overhead) **and** transfers `arrayBuf` back to main thread. | Heavy GC & OOM risk on mobile during 10-slide carousels or 5+ multi-platform pack exports! Switch UI preview to `URL.createObjectURL(blob)` with proper revoke. |
| **Repeated RGBA buffer copies** | `src/img-resizer/lib/canvasHelpers.ts:80-108`; `resizeWorker.ts:148-191` | Allocates `new Uint8Array`, copies into WASM heap, copies back out, copies into `Uint8ClampedArray` before `putImageData`. | Avoidable 3–4× peak memory spike on 12–48 MP photos; use direct views / reusable scratch canvas / single-crop-before-extract. |
| **Outdated presets & zero creator features** | `src/img-resizer/types/index.ts:79-104` | Missing IG `1080×1440` (3:4 grid!) & `1080×1350` (4:5), TikTok, YT Shorts, Threads, WhatsApp, all Passport/ID/Visa presets; no Multi-Pack, Carousel Slicer, Safe-Zone overlays, Smart Fill, Focal-Point Pin, or Rename Templates. | Fails modern 2026 influencer and document workflows. |
| **`downloadUtils.ts` hardcoded suffix** | `src/lib/downloadUtils.ts:34, 68` | Hardcodes `-${suffix}.${ext}`; ignores preset, dimensions, index. | No batch rename templates (`{name}-{preset}-{w}x{h}.{ext}`). |
| **`binarySearchQuality` missing floor & fallback** | `src/img-compressor/lib/compressionUtils.ts:146-175` | Returns `hi` (`1.0`) if even `lo=0.01` exceeds `targetSize` (can silently overshoot!), no `minBytes` floor for strict ID portals (`40–120 KB`), fixed 8 iterations, no dimension fallback. | Unsafe for strict government portals! |
| **Negative Lanczos overshoot & colorSpace option** | `wasm/resizer/src/lanczos.rs:97-104`; `resizeWorker.ts:300, 319` | `sum_w` can approach 0 or overshoot near transparent/high-contrast edges (no explicit `sum_a` division guard against negative ringing lobes); `createImageBitmap` omits explicit `{ imageOrientation: 'from-image', premultiplyAlpha: 'none', colorSpaceConversion: 'none' }` check (note Safari/Chrome differences on premultiplied `getImageData`!). | Prevents subtle halos/color shifts across browsers (guard: verify non-premultiplied readback + clamp premul RGB `∈ [0, a]` or keep unclamped signed accumulator until unpremul!). |

---

## 3. Broadcast-Quality Resampling & Smart Auto-Crop Architecture

### 3.1 Resampling Pipeline (Linear-Light, Float32 Intermediate, Premultiplied Alpha)

All resize modes (`contain`, `cover`, `stretch`, `percentage`, `dimensions`, `pack`, `carousel`) route through ONE unified WASM pipeline (with Canvas fallback only if WASM fails to load):

```mermaid
flowchart LR
    A["Decode + EXIF Orient<br/>(createImageBitmap, optional crop)"] --> B["sRGB u8 → Linear f32<br/>(256-entry LUT)"]
    B --> C["Premultiply Alpha in f32<br/>(r*a, g*a, b*a, a)"]
    C --> D["Horizontal Pass (f32)<br/>Precomputed weight table<br/>(Lanczos3 / Mitchell / CatRom / Bilinear)"]
    D --> E["Vertical Pass (f32)<br/>Precomputed weight table"]
    E --> F["Unpremultiply Alpha<br/>(guard a ≤ 1e-5 → 0; clamp)"]
    F --> G["Adaptive Unsharp Mask<br/>(downscale only, luminance-weighted)"]
    G --> H["Linear f32 → sRGB u8<br/>(4096-entry LUT + dither optional)"]
    H --> I["Encode JPEG / WebP / PNG<br/>(optional target-KB binary search)"]
```

#### Exact Resampling Math
1. **sRGB ↔ Linear-Light Conversion (Eric Brasseur fix):**
   - **Decode LUT** (`[f32; 256]`, exact IEC 61966-2-1):
     - Let $c = v / 255$. If $c \le 0.04045$: $L = c / 12.92$; else $L = ((c + 0.055)/1.055)^{2.4}$.
   - **Encode LUT** (`[u8; 4096]` over linear $L \in [0, 1]$, or piecewise `powf` fallback for accuracy near black where $L \le 0.0031308$):
     - If $L \le 0.0031308$: $s = 12.92 L$; else $s = 1.055 L^{1/2.4} - 0.055$.
     - *Optional Robidoux anti-dark-halo mode:* expose `colorspace: 'linear' | 'srgb' | 'sigmoidal'` (default `'linear'`; `'sigmoidal'` uses ImageMagick's logistic contrast curve `c=6.5` as an advanced option for extreme B/W line-art/UI screenshots where linear-light negative Lanczos lobes can look harsh!).
   - *Rounding note:* Add optional triangular PDF ±0.5 LSB dithering (or simple round-to-nearest) on `f32 → u8` to eliminate sky banding.
2. **Alpha Handling (Float32 — eliminates low-alpha quantization):**
   - Convert straight `(R,G,B,A)` to premultiplied `(R·a, G·a, B·a, a)` in `f32` where $a = A/255 \in [0, 1]$.
   - After horizontal & vertical passes, unpremultiply: if $a_{\text{out}} \le 10^{-5}$, emit `(0, 0, 0, 0)`; else $R = \text{clamp}(R_{\text{pre}} / a_{\text{out}}, 0, 1)$, same for $G, B$.
   - *Fully-opaque fast path:* scan `alpha` once (or pass `has_alpha` flag); when all pixels have `A == 255`, **skip premul/unpremul AND skip accumulating channel 4**, cutting memory bandwidth and compute by ~25% for JPEGs!
3. **Separable Precomputed Weight Table (`FilterWeights`):**
   - Given `(src_len, dst_len, support, kernel)`: compute `ratio = src_len / dst_len`, `scale = ratio.max(1.0)`, `radius = ceil(support * scale)`.
   - For each output index `x` in `0..dst_len`: store `(start_idx: u32, weights: Vec<f32>)` normalized so $\sum_i w_i = 1.0$ (zero per-row trig/div calls!). Store flattened contiguous `weights` + `offsets` for cache locality.
   - **Supported kernels (`filter: u32`):**
     - `0` **Lanczos-3** (default for photos): $\text{sinc}(t)\cdot\text{sinc}(t/3)$ for $|t|<3$, sharp detail preservation.
     - `1` **Mitchell-Netravali** ($B=\tfrac{1}{3}, C=\tfrac{1}{3}$, best for mixed text/UI/screenshots & mild upscales):
       $$k(x) = \frac{1}{6}\begin{cases}(12 - 9B - 6C)|x|^3 + (-18 + 12B + 6C)|x|^2 + (6 - 2B) & |x| < 1 \\ (-B - 6C)|x|^3 + (6B + 30C)|x|^2 + (-12B - 48C)|x| + (8B + 24C) & 1 \le |x| < 2 \\ 0 & |x| \ge 2\end{cases}$$
     - `2` **Catmull-Rom** ($B=0, C=\tfrac{1}{2}$, crisp creator thumbnails / product shots, slight overshoot).
     - `3` **Bilinear** (ultra-fast live previews / drag feedback).
     - *(Optional Phase 4)* **EWA LanczosSharp** (2D Jinc kernel `jinc(t)·jinc(t/3.2383)`, zero-crossing `1.2196699`, blur `≈0.98125`) **only** when performing non-axis-aligned rotations/straightening — separable Lanczos-3 / Mitchell wins on speed for standard axis-aligned resize.
4. **Adaptive Post-Downscale Unsharp Mask (USM):**
   - Applied only when downscaling (`min(sw/dw, sh/dh) > 1.25`) and user selects `sharpen: 'auto' | 'off' | 'mild' | 'crisp'` (default `'auto'`).
   - Compute in linear luminance (or Rec.709 $Y = 0.2126R + 0.7152G + 0.0722B$) to avoid color fringing!
   - Separable 3-tap/5-tap Gaussian blur with adaptive radius $\sigma = \text{clamp}(0.35 + 0.15\cdot \log_2(\text{downscale}), 0.45, 0.9)$ and amount $\alpha_{\text{usm}} = \text{clamp}(0.18 + 0.12\cdot \log_2(\text{downscale}), 0.15, 0.45)$ (scaled down for `Lanczos3` vs `Mitchell` since Lanczos3 already retains higher Nyquist energy).
   - Thresholded coring (`|Y - Y_blur| < 0.008` → skip) so smooth skin/skies/ISO noise are **not** sharpened! Apply delta equally as multiplicative/additive luma shift clamped within local min/max halo guard (or `±0.12`) to prevent white ringing outlines.
5. **Multi-Stage Memory Efficiency:**
   - When `max(sw, sh) / max(dw, dh) > 4.0` (e.g., 48 MP phone photo → 320 px avatar), optional **box pre-shrink** down to `~2× dst` cuts Lanczos tap count and L1 cache misses dramatically with negligible perceptual loss.

---

### 3.2 Smart Auto-Crop Architecture (3 Tiers: Override → Tier 1 Saliency → Tier 2 Face)

```mermaid
flowchart TD
    A["Input Image (decoded)"] --> B{"Focal-Point Pin<br/>set by user?"}
    B -- Yes --> C["Center target aspect crop on (fx, fy)<br/>Clamp to image bounds"]
    B -- No --> D["Prescale working buffer to<br/>≤ 256 px long edge (box filter)"]
    D --> E["Tier 1 (Always On, 0 MB):<br/>Spectral Residual + Edge + Entropy + Chroma Pop"]
    E --> F{"Tier 2 Enabled?<br/>(Opt-in Face Mode or ID Preset)"}
    F -- No --> H["Score candidate windows via<br/>Summed-Area Table (Integral Image) +<br/>Rule-of-Thirds + Edge Penalty"]
    F -- Yes --> G["Run BlazeFace (6 keypoints)<br/>on ≤640 px RGB copy"]
    G --> G1{"Faces detected?"}
    G1 -- Yes --> G2["Boost face bboxes + headroom pad<br/>(or ICAO eye/chin/crown math for ID presets)<br/>Union multiple faces if ratio permits"]
    G1 -- No --> H
    G2 --> H
    H --> I["Emit CropRect(s) for ALL requested ratios<br/>in ONE analysis pass!"]
```

#### Tier 1 — 0-MB Pure-Rust Auto-Crop (Default, `<10 ms` per image)
Replaces `smartcrop.js`'s biased single-RGB skin detector with a fast, category-agnostic, **skin-tone-fair** saliency engine inside `wasm/resizer/src/saliency.rs` and `wasm/resizer/src/smartcrop.rs`:

1. **Prescale:** Box-downsample source to working resolution preserving aspect (long edge `= 192` or `256` px for spatial features; separate `64×64` grayscale luminance grid for FFT spectral residual, per Hou & Zhang 2007 §3.1).
2. **Feature Channel A — Spectral Residual Saliency $S_{\text{SR}}(x,y)$ (Hou & Zhang 2007):**
   - Radix-2 Cooley-Tukey 2D FFT on `64×64` luminance (`~300 LOC` pure Rust, zero crates, `<0.5 ms` in WASM!).
   - Polar form: magnitude $M(u,v) = \sqrt{\text{Re}^2 + \text{Im}^2} + \epsilon$, phase $P(u,v) = \text{atan2}(\text{Im}, \text{Re})$.
   - Log spectrum: $L(u,v) = \ln M(u,v)$.
   - Local average prior: $A(u,v) = (h_3 * L)(u,v)$ (`3×3` box kernel).
   - Spectral residual: $R(u,v) = L(u,v) - A(u,v)$.
   - Inverse 2D FFT of $\exp(R(u,v)) \cdot (\cos P + i \sin P)$.
   - Square magnitude and smooth with separable Gaussian ($\sigma = 2.0$ at `64×64`, equivalent to ~8 px at 256 px): $S_{\text{SR}} = g_\sigma * |F^{-1}(\cdot)|^2$, normalize to $[0, 1]$ (99th-percentile clamp to resist single hot pixels).
   - Bilinearly upsample `64×64` → working resolution (`W_s × H_s`).
3. **Feature Channel B — Structural Detail / Edge Energy $S_{\text{edge}}(x,y)$:**
   - Sobel gradient magnitude $G = \sqrt{G_x^2 + G_y^2}$ on perceptual luma (captures text, logos, product contours, eyes/sharp focus areas!).
   - Normalize to $[0, 1]$ with soft saturation `min(G / p95, 1.0)` so high-contrast brick walls don't drown out foreground subjects.
4. **Feature Channel C — Local Chroma / Contrast Pop $S_{\text{chroma}}(x,y)$ (Achanta-inspired global mean delta):**
   - Inspired by Achanta et al. 2009: distance in approximate **OKLab / YCbCr** space from the Gaussian-blurred global mean color (or border-median background color — **huge win for studio product photos!**):
     $$S_{\text{color}}(x,y) = \|\mathbf{c}(x,y) - \bar{\mathbf{c}}_{\text{border}}\|_2$$
   - Naturally highlights subjects against white/studio/sky/bokeh backgrounds **regardless of skin tone or object color**, without `smartcrop.js`'s `[0.78, 0.57, 0.44]` RGB skin bias!
5. **Feature Channel D — Local Luminance Entropy (optional tie-breaker for flat vs textured regions):**
   - Lightweight 16-bin histogram variance/entropy in `9×9` patch (approximated efficiently by local variance $\text{Var}(Y) = E[Y^2] - E[Y]^2$ via integral images in $O(1)$ per pixel!). Zero histogram cost!
6. **Alpha Awareness (Transparent PNGs/Stickers/Cutouts):**
   - Multiply importance by normalized alpha $a(x,y)$ so transparent borders have 0 importance and logos/cutouts center tightly around visible pixels!
7. **Fused Importance Map $I(x,y)$:**
   $$I(x,y) = w_{\text{sr}}\,S_{\text{SR}} + w_{\text{edge}}\,S_{\text{edge}} + w_{\text{color}}\,S_{\text{color}} + w_{\text{var}}\,\hat{V}_{\text{local}} + w_{\text{boost}}\,B(x,y)$$
   - Starting tuned defaults (to calibrate against an eval set in Phase 1): `w_sr = 0.45`, `w_edge = 0.25`, `w_color = 0.20`, `w_var = 0.10`, `w_boost = 5.0` (for manual pin or Tier-2 face boxes).
   - **No biased hardcoded RGB skin boost**! For portraits when Tier 2 is off, a **mild center-upper portrait prior** (weak Gaussian centered at `(0.5, 0.40)`) prevents chopping off tops of heads when saliency is ambiguous.
8. **Ultra-Fast Sliding Window Crop Search ($O(1)$ per candidate via Integral Image):**
   - Build a Summed-Area Table (SAT) over $I(x,y)$ and over a border-proximity map so any crop rectangle `(x, y, cw, ch)` evaluates **total inside importance** minus **clipped-subject boundary penalty** in **4 array lookups** (`<1 ms` for thousands of candidates!):
     $$\text{Score}(c) = \frac{\sum_{c} I}{\text{area}(c)} + \lambda_{\text{thirds}} \cdot \text{RuleOfThirds}(c) - \lambda_{\text{cut}} \cdot \frac{\sum_{\partial c} I}{\text{perim}(c)} - \lambda_{\text{out}} \cdot \frac{\sum_{\notin c} I}{\text{area}_{\text{total}}}$$
   - Where `RuleOfThirds(c)` rewards placing the crop's importance centroid `(cx, cy)` near the `1/3` / `2/3` power points (computed cheaply from first-order moment SATs $x \cdot I$, $y \cdot I$!), and `λ_cut` penalizes slicing right through high-energy subjects/text/faces!
   - **Single-pass multi-ratio reuse:** For the **1-Click Multi-Platform Pack**, compute the feature map + SATs **once** per image, then evaluate `1:1`, `4:5`, `3:4`, `9:16`, `16:9`, `2:3`, `3:1` in `<2 ms` total!
   - Also expose a **`heatmap` debug API** (optional 64×64 or `W_s×H_s` `u8` overlay) so creators can toggle "Show AI Focus" inside the Visual Resizer!

#### Tier 2 — Optional Lazy-Loaded Neural Face Framing (MediaPipe BlazeFace)
- **Why BlazeFace over YuNet as primary recommendation:**
  1. **Apache-2.0 license** (clean commercial SaaS redistribution; YuNet weights carry WIDER Face research-only dataset risk).
  2. **6 facial keypoints** (both eye centers, ear tragions, nose tip, mouth center) vs 5 — better head-roll awareness and ear-visibility / passport framing checks!
  3. **Ultra-fast** (`~230 KB` short-range / `~1.1 MB` full-range FP16 model; lazy `@mediapipe/tasks-vision` WASM loaded **only** when user enables Face Framing or picks an ID/Passport preset, persisted in CacheStorage).
- **Scale & Multi-Face Handling:**
  - If using full-range (`≤5 m`) or fallback YuNet (`10×10`–`300×300` px limit!), **always prescale input to ≤640 px long edge** (maintaining exact coordinate back-projection) before detection!
  - **Single face (social crop):** Expand bbox by creator headroom factors (top `+0.45h` hair/crown, bottom `+0.65h` shoulders, left/right `+0.40w`) and pass as `boost` rect into Tier-1 solver so backgrounds & secondary props stay composed nicely.
  - **Multiple faces (group shot):** Take confidence-weighted bounding union of all faces with score `≥ 0.5`. If the union fits within the target aspect ratio, lock center on union; if wider than target ratio (e.g., 5 people in landscape → 9:16 Story), **auto-suggest Smart Blur/Gradient Fill** instead of slicing someone in half!
  - **Passport / ID / Visa Geometric Framing (exact ICAO / gov math):**
    - From eye-line midpoint $y_{\text{eyes}}$ and chin/mouth/bbox height $h_{\text{face}}$:
      - Estimate head crown $\hat{y}_{\text{top}} \approx y_{\text{box\_top}} - 0.18\,h_{\text{box}}$ and chin $\hat{y}_{\text{chin}} \approx y_{\text{box\_bottom}} + 0.05\,h_{\text{box}}$ (fine-tunable with manual drag guides!).
      - Scale crop height $H_c$ so $(\hat{y}_{\text{chin}} - \hat{y}_{\text{top}}) / H_c$ equals the preset's target ratio (e.g., **US Passport:** `0.595` midpoint of `50–69%`; **India Passport / Schengen:** `0.75–0.82` for `32–36 mm` in `45 mm` / `80–85%` face coverage), horizontally centering eye midpoint at `0.50 * W_c` and eye-line at prescribed vertical band (e.g., US `56–69%` from bottom).
      - Display translucent **Crown / Eye-Line / Chin** compliance guide lines + live pass/fail badge (face % coverage, tilt warning if roll `> 5°`, min resolution warning, target-KB status)!

#### Tier 0 — Manual Focal-Point Pin (Overrides Everything Across ALL Ratios)
- Creator taps/clicks once on the image to drop a normalized pin `(fx, fy) ∈ [0, 1]²` (optional zoom/radius).
- For every exported preset/aspect `(tw, th)`, compute largest crop rectangle of aspect `tw/th` inside `(srcW, srcH)` centered at `(fx * srcW, fy * srcH)`, clamped to `[0, srcW - cw] × [0, srcH - ch]`.
- Syncs immediately across **all** Multi-Platform Pack preview tiles so one tap fixes IG, TikTok, YouTube, LinkedIn, and X simultaneously!

#### Seam Carving Evaluation (Avidan & Shamir 2007) — Decision
| Criterion | Smart Auto-Crop (Saliency + Face) | Seam Carving (`imret` / `caire`) |
| --- | --- | --- |
| **Humans / portraits / selfies** | ✅ Zero distortion; preserves proportions | ❌ Warps faces, limbs, shoulders unless masked with face detector |
| **Products / bottles / logos / UI text** | ✅ Crisp geometry preserved | ❌ Bends straight lines, kerning, boxes, logos |
| **Extreme ratio shifts (`16:9 → 9:16`)** | ✅ Clean crop or Smart Blur/Gradient Fill | ❌ Catastrophic warping after ~20–30% seam removal |
| **Speed on 12 MP photo (WASM)** | ✅ **<10 ms** (one 256 px pass + SAT) | ❌ Hundreds of ms to seconds (iterative DP seam passes) |
| **Pure scenic landscapes / wide skies** | 🟡 May lose edge scenery | ✅ Great when reducing width ≤20–25% on water/sky/grass |

**Verdict:** **Do NOT use seam carving as the default resizer or auto-crop.** Smart Auto-Crop + Smart Background Fill beats it on speed, zero distortion, and safety for influencer portraits/products/text. Optionally add a **Phase 4 experimental "Liquid Reframe (Beta)"** toggle restricted to `≤25%` aspect shift on non-face regions using dual-gradient DP + mandatory Tier-2 face/text protective masks (per `caire` lessons).

---

## 4. Verified 2025/2026 Social Media & ID/Document Preset Pack Table

> **Note:** Official platform/government specs are labeled **`[Official]`**; community/creator-recommended safe zones and best-practice targets (where platforms don't publish a single rigid pixel rule) are labeled **`[Creator Std]`**. Always check regional embassy portals for Japan/regional visas before final filing.

### 4.1 Social Media & Creator Presets

| Preset ID | Platform & Format | Pixels (W × H) | Ratio | Max / Rec. File Size | Safe Zone / Crop Overlay | Source Status / Notes |
| --- | --- | --- | :---: | --- | --- | --- |
| `ig-feed-34` | **Instagram Feed / Grid Match** ⭐ | `1080 × 1440` | `3:4` | Rec. ≤8 MB (JPEG/PNG) | Full frame visible in **2025/2026 3:4 profile grid** | `[Creator Std / IG Grid Shift]` Zero grid crop; replaces legacy 1:1 grid! |
| `ig-feed-45` | **Instagram Portrait Feed** ⭐ | `1080 × 1350` | `4:5` | Rec. ≤8 MB | Slight top/bottom trim in 3:4 grid? Actually slight **side** trim (`~34 px` each side when shown as 3:4)! | `[Creator Std]` Gold standard for max vertical feed space. |
| `ig-post` | Instagram Square | `1080 × 1080` | `1:1` | Rec. ≤8 MB | Center 3:4 thumbnail crops sides (~135 px each side) | `[Creator Std]` Legacy carousel/feed compatibility. |
| `ig-landscape` | Instagram Landscape | `1080 × 566` | `1.91:1` | Rec. ≤8 MB | Heavy side crop in 3:4 grid | `[Creator Std]` Existing preset retained. |
| `ig-story` | **Instagram Story / Reels Cover** | `1080 × 1920` | `9:16` | Reels cover JPEG/PNG; video API ≤300 MB | **Reels:** Top `250 px`, Bottom `350–400 px`, Right `120 px`. **Cover grid safe:** center `1080 × 1440` (`3:4`)! **Stories:** Top `250 px`, Bottom `250–320 px` | `[Creator Std]` Safe box `~1080 × 1320` for text hooks. |
| `ig-avatar` | Instagram Profile Photo | `320 × 320` | `1:1` | ≤2 MB | Circular mask (center `80%`) | `[Creator Std]` Rendered circularly; crisp at 320–640 px. |
| `tt-vertical` | **TikTok Video Cover / Photo Mode** | `1080 × 1920` | `9:16` | Rec. ≤10 MB (JPEG/WebP) | Top `150–200 px` (tabs/search), Bottom `250–350 px` (caption/audio), Right `120–150 px` (icons) | `[Creator Std]` Same canvas for Photo Mode carousels. |
| `tt-avatar` | TikTok Profile Photo | `200 × 200` (export `400 × 400`) | `1:1` | ≤2 MB | Circular mask | `[Creator Std]` Export 400×400 for HiDPI clarity. |
| `yt-thumb` | **YouTube Thumbnail (HD)** | `1280 × 720` | `16:9` | **≤2 MB mobile** / ≤50 MB desktop | Avoid **bottom-right** corner (`~200 × 64 px` timestamp pill) | **`[Official]`** Google YouTube Help (`support.google.com`). Min width `640 px`. |
| `yt-thumb-4k` | YouTube Thumbnail (4K) | `3840 × 2160` | `16:9` | **≤2 MB mobile** / ≤50 MB desktop | Same bottom-right timestamp zone | **`[Official]`** Google recommends up to 4K 16:9. |
| `yt-banner` | **YouTube Channel Banner** | `2560 × 1440` | `16:9` | **≤6 MB** | **Text/logo safe area:** center `1546 × 423` (desktop strip `2560 × 423`; TV = full frame) | **`[Official]`** Google YouTube Help (note: min doc also cites `1235×338` safe core on narrow scales). |
| `yt-shorts` | YouTube Shorts Cover | `1080 × 1920` | `9:16` | ≤2 MB (target) | Avoid top `10%` (`192 px`), bottom `25%` (`480 px`), right icon rail (`~140 px`) | `[Creator Std]` Clean center hook area. |
| `x-feed-169` | X / Twitter Landscape | `1600 × 900` | `16:9` | **≤5 MB** (photos web/app) | Center 1:1 preview safety note | `[Creator Std]` Also supports `1280×720` (`tw-post` kept/aliased for compat). |
| `x-feed-11` | X / Twitter Square | `1080 × 1080` | `1:1` | ≤5 MB | Full visible | `[Creator Std]` |
| `x-feed-34` | X / Twitter Portrait | `1080 × 1350` | `4:5` | ≤5 MB | Center-crop safe on multi-image grids | `[Creator Std]` |
| `x-header` | X / Twitter Header | `1500 × 500` | `3:1` | ≤5 MB | Top/bottom `~60 px` dynamic crop + **bottom-left avatar cutout** (`~300×180 px`) | `[Creator Std]` |
| `x-avatar` | X / Twitter Profile | `400 × 400` | `1:1` | **≤2 MB** | Circular mask | `[Creator Std]` |
| `li-post-45` | **LinkedIn Feed Portrait / Carousel** | `1080 × 1350` | `4:5` | ≤5–8 MB | Full visible in mobile feed | `[Creator Std]` Best mobile engagement ratio. |
| `li-post-11` | LinkedIn Feed Square | `1200 × 1200` | `1:1` | ≤5–8 MB | Full visible | `[Creator Std]` |
| `li-post` | LinkedIn Shared Link Preview | `1200 × 627` | `1.91:1` | ≤5 MB | Full visible (keep text centered) | `[Creator Std]` Existing preset retained. |
| `li-cover` | LinkedIn Personal Banner | `1584 × 396` | `4:1` | **≤8 MB** | Avoid **bottom-left** avatar overlap (`~400×240 px`); keep text right-center | `[Creator Std]` Existing preset retained. |
| `li-company` | LinkedIn Company Cover | `1512 × 256` | `~5.9:1` | **≤3 MB** | Avoid bottom-left company logo overlap | `[Creator Std]` Verify `1128×191` legacy vs `1512×256` HiDPI (crop-compatible ratio!). |
| `pin-pin` | Pinterest Standard Pin | `1000 × 1500` | `2:3` | **≤20 MB** (web PNG/JPEG) | Avoid bottom shopping/link tag corners | `[Creator Std]` Optimal non-truncated feed ratio. |
| `pin-sq` | Pinterest Square Pin | `1000 × 1000` | `1:1` | ≤20 MB | Full visible | `[Creator Std]` |
| `pin-story` | Pinterest Idea / Video Pin | `1080 × 1920` | `9:16` | ≤20 MB | Top `160 px`, Bottom `320 px` UI margin | `[Creator Std]` |
| `fb-feed-45` | Facebook Feed Portrait | `1080 × 1350` | `4:5` | Rec. ≤8 MB | Full visible in mobile feed | `[Creator Std]` Meta favors 4:5 vertically. |
| `fb-feed-11` | Facebook Feed Square | `1080 × 1080` | `1:1` | Rec. ≤8 MB | Full visible | `[Creator Std]` |
| `fb-post` | Facebook Link / OG Share | `1200 × 630` | `1.91:1` | ≤8 MB | Keep text within center `85%` | `[Creator Std]` Existing preset retained. |
| `fb-cover` | Facebook Page Cover | `851 × 315` (export `1702×630` optional) | `2.7:1` | Rec. <100 KB sRGB PNG/JPG for sharp text | **Desktop vs Mobile safe:** keep core inside center `640×315` (mobile crops sides) & avoid bottom-left avatar | `[Creator Std]` Upgrade from old `820×312` (note: keep legacy `fb-cover` alias!). |
| `fb-story` | Facebook Story / Reels | `1080 × 1920` | `9:16` | ≤8 MB cover | Same Meta 9:16 safe zone (`250 px` top / `350 px` bottom) | `[Creator Std]` |
| `th-feed-45` | Threads Portrait / Carousel | `1080 × 1350` | `4:5` | **≤8 MB** | Full visible | `[Creator Std]` Matches Meta feed spec. |
| `th-feed-34` | Threads 3:4 / Grid Match | `1080 × 1440` | `3:4` | ≤8 MB | Full visible | `[Creator Std]` Matches IG cross-post cleanly. |
| `th-feed-11` | Threads Square | `1080 × 1080` | `1:1` | ≤8 MB | Full visible | `[Creator Std]` |
| `th-vertical` | Threads Vertical | `1080 × 1920` | `9:16` | ≤8 MB | Same Meta 9:16 safe area | `[Creator Std]` |
| `wa-dp` | WhatsApp Profile Photo (DP) | `500 × 500` (or `640 × 640`) | `1:1` | Rec. ≤1 MB | **Circular mask:** core subject in center `80%` circle | `[Creator Std]` |
| `wa-status` | WhatsApp Status | `1080 × 1920` | `9:16` | Rec. ≤5 MB | Top `160 px` (header/progress bar), Bottom `260 px` (reply pill/caption) | `[Creator Std]` |

### 4.2 Passport, Visa, ID & Exam Presets (Paired with Target-KB Auto-Compression!)

| Preset ID | Document / Portal | Pixels (W × H) | Physical / Ratio | Exact File Size Limit | Face / Compliance Rules | Source Status |
| --- | --- | --- | --- | --- | --- | --- |
| `id-us-passport` | **US Passport / Visa** | `600 × 600` (range `600–1200`) | `2×2 in` (`1:1`) | **≤ 240 KB** (JPEG) | Head height `50–69%`; eyes `56–69%` from bottom; white/off-white bg; no glasses | **`[Official]`** `travel.state.gov` |
| `id-in-passport` | **India Passport (Seva)** | `630 × 810` | `35×45 mm` (`7:9`) | **10 KB – 250 KB** (JPEG) | ICAO standard; face `80–85%` of frame; pure white bg; no glasses | **`[Official]`** Passport Seva / MEA ICAO |
| `id-in-visa` | **India Regular Visa** | `600 × 600` (`350–1000`) | `1:1` square | **10 KB – 300 KB** (e-Visa ≤1 MB, JPEG) | Full head `50–69%`, centered, white/light bg | **`[Official]`** `indianvisaonline.gov.in` |
| `id-in-pan-nsdl` | India PAN Card (NSDL/Protean) | `213 × 213` (300 DPI) | `25×35 mm` / sq portal | **20 KB – 50 KB** (JPEG) | White/light bg *(pair target `40 KB`, min `22 KB`)* | `[Portal Guide]` Verify portal variant |
| `id-in-pan-uti` | India PAN Card (UTIITSL) | `213 × 213` (300 DPI) | `1:1` | **≤ 30 KB** (JPEG) | White/light bg *(pair target `24 KB`)* | `[Portal Guide]` |
| `id-in-upsc` | India UPSC Photo | `500 × 500` (`350–1000`) | `1:1` | **20 KB – 200 KB** (JPEG) | Recent photo, white bg; optional name/date strip note; live capture reminder | `[Portal Guide]` `upsconline.nic.in` |
| `id-in-upsc-sig` | India UPSC Triple Signature | `400 × 400` (`350–500`) | `1:1` | **20 KB – 100 KB** (JPEG) | 3 vertical black-ink signatures reminder | `[Portal Guide]` `upsconline.nic.in` |
| `id-in-neet` | India NEET UG Passport | `413 × 531` (300 DPI) | `35×45 mm` (`7:9`) | **10 KB – 200 KB** (JPEG) | Face `80%`, ears visible, white bg *(plus `4×6 in` postcard `1200×1800` ≤200 KB)* | `[Portal Guide]` NTA NEET UG |
| `id-in-ssc-sig` | India SSC Signature | `480 × 160` | `6×2 cm` (`3:1`) | **10 KB – 20 KB** (JPEG) | Note: SSC photos are live-captured on `ssc.gov.in`; preset covers signature upload (plus legacy `275×354` 20–50 KB photo preset marked Legacy). | `[Portal Guide]` `ssc.gov.in` |
| `id-eu-schengen` | **EU / Schengen Visa** | `413 × 531` (300 DPI) | `35×45 mm` (`7:9`) | Rec. ≤240 KB (JPEG) | ICAO; chin-to-crown `32–36 mm` (`71–80%`), light grey/white bg | `[ICAO Std]` |
| `id-uk-passport` | **UK Online Passport** | `600 × 750` (min; export `900×1125`) | `35×45 mm` / `4:5` | **50 KB – 10 MB** (JPEG) | Plain light-grey/cream bg; unaltered | **`[Official]`** `gov.uk` |
| `id-ca-passport` | **Canada Online Passport** | `1200 × 1800` (`1200–3000 × 1800–4500`) | `2:3` (print `50×70 mm`) | **200 KB – 5 MB** (JPEG) | Plain white bg; PR/citizenship variant `715×1000`–`2000×2800` ≤4 MB | **`[Official]`** `canada.ca` (IRCC) |
| `id-cn-visa` | **China COVA Visa** | `354 × 472` (max `420×560`) | `33×48 mm` (`3:4`) | **40 KB – 120 KB** (JPEG) | Pure white bg; ears visible; strict **min & max KB**! | `[Portal Guide]` COVA |
| `id-au-visa` | Australia ImmiAccount Visa | `1200 × 1600` | `35×45 mm` / `3:4` | **70 KB – 3.5 MB** (JPEG) | Plain white/light-grey bg; no scanned prints | **`[Official]`** `homeaffairs.gov.au` |
| `id-jp-evisa` | Japan Visa / eVisa | `600 × 600` (`600–1200`) | `1:1` (`45×45 mm` alt) | **≤ 2 MB** (JPEG) | Plain white bg; head `70–80%` *(verify local consulate)* | `[Consulate Guide]` |

*Retain existing Standard (`hd`, `fhd`, `2k`, `4k`) and Web (`favicon`, `og-image`, `icon-192`, `icon-512`) presets unchanged!*

### 4.3 Built-In Multi-Platform Preset Packs (1-Click)
1. **IG Creator Pack (5):** `ig-feed-34` (Grid), `ig-feed-45` (Feed), `ig-story` (Reels/Story), `ig-avatar` (DP), `th-feed-45` (Threads).
2. **Short-Form Video Pack (4):** `ig-story` (Reels), `tt-vertical` (TikTok), `yt-shorts` (Shorts), `pin-story` (Idea Pin).
3. **YouTube Creator Pack (3):** `yt-thumb` (1280×720 ≤2 MB), `yt-banner` (2560×1440 ≤6 MB), `yt-shorts` (1080×1920).
4. **Full Cross-Platform Pack (8):** `ig-feed-34`, `ig-feed-45`, `ig-story`, `tt-vertical`, `yt-thumb`, `x-feed-169`, `li-post-45`, `pin-pin`.
5. **Social Branding Kit (6):** `ig-avatar`, `x-avatar`, `x-header`, `li-cover`, `fb-cover`, `yt-banner`.
6. **Custom Saved Pack:** User-checked subset persisted in `localStorage` (`picedit:resizer-packs:v1`).

---

## 5. Influencer Workflow UX Designs

### 5.1 1-Click Multi-Platform Pack
- **UX Flow:** New 4th Method tab (or mode chip): **`Dimensions | % | Presets | Multi-Pack | Carousel`**. Pick a pack (e.g. *IG Creator Pack*) or toggle individual preset checkboxes. One image produces **5–8 live aspect-ratio preview cards** laid out side-by-side inside a responsive preview strip, each showing its **auto-cropped framing** (computed from ONE Tier-1 saliency pass + optional Tier-2 face boxes!).
- **Interaction:** Clicking any card opens it in the Visual Resizer with its safe-zone overlay active. Dragging the **Focal-Point Pin** on the master image updates **every** pack card in real time! Per-preset override badge ("Auto" vs "Pinned" vs "Custom") lets creators tweak just one stubborn card (e.g. YouTube 16:9) without resetting the rest.
- **Export:** Reuses `createZip()` (`src/lib/zipUtil.ts`) with optional subfolders (`{platform}/{name}-{preset}-{w}x{h}.{ext}`), **plus** mobile Web Share (`shareAll()` via `src/lib/shareUtils.ts`).
- **Performance:** Worker decodes the source bitmap **once** per pack job (or caches decoded RGBA in worker for that job ID), extracts crops, resizes all 5–8 outputs in linear-light WASM, and streams progress (`3/8 Instagram Story...`).

### 5.2 Seamless Carousel Slicer (2–10 Slides)
- **Target presets:** IG `3:4` (`1080×1440`), IG `4:5` (`1080×1350`), IG `1:1` (`1080×1080`), LinkedIn `4:5` (`1080×1350`), TikTok Photo Mode `9:16` (`1080×1920`).
- **Math:** For $N \in [2, 10]$ slides of aspect $a_s = W_s / H_s$, total seamless strip has aspect $N \cdot a_s$.
  - Source wider than strip → auto-crop vertically (using saliency/focal pin).
  - Source narrower than strip → either auto-crop top/bottom **or** pad vertically with **Smart Background Fill** (blur / gradient / mirror / solid) so nothing important is lost!
  - Slice horizontally into $N$ exact adjacent rects $x_k = \text{round}(k \cdot W_{\text{strip}} / N)$ (zero seam gaps, zero duplicated border pixels!). Resize each slice in linear-light WASM to exact `(W_s, H_s)`.
- **UX Preview:** Interactive horizontal carousel strip in Visual Resizer with **swipe arrows + subtle seam cut lines + toggleable "1:1 / 3:4 Grid Peek"** on Slide 1 (shows how the cover slide will look in the IG profile grid!). Exports numbered ZIP: `{name}-slide-01-of-05-1080x1440.jpg` … `05`.
- **Bonus safeguard:** Optional **"Nudge Seam Off Face/Text"** warning — if a vertical slice boundary cuts right through a detected Tier-2 face box or high-energy vertical edge peak, highlight the seam in amber with a 1-click "Shift Slightly" or "+1 Slide" suggestion!

### 5.3 Safe-Zone UI Overlays
- **Toggleable translucent template layer** rendered as pure crisp SVG/CSS overlay inside `VisualResizerInner.tsx` (zero canvas re-encoding — never baked into exported pixels!):
  - **Reels / TikTok / Shorts:** Translucent dark masks + tiny minimalist wireframe icons showing right-rail Like/Comment/Share buttons, bottom caption/audio bar, top header/tabs, plus center safe box border. Also show the **IG 3:4 Grid Cover Safe Box** dashed rectangle inside `9:16` covers!
  - **YouTube Banner:** Nested TV (`2560×1440`), Desktop (`2560×423`), and Mobile/All-Devices safe area (`1546×423`).
  - **YouTube Thumbnail:** Bottom-right timestamp pill preview (`~15.6% W × 9% H`).
  - **LinkedIn / Facebook / X Cover:** Left-bottom circular/rounded avatar overlap ghost + mobile vs desktop crop lines (FB `640×315`).
  - **Avatar / DP (IG / TikTok / X / WhatsApp):** Darkened corners outside inscribed circle.
  - **Passport / ID / Visa:** Oval/crown/eye-line/chin proportion bands + live compliance readout (`Face height: 61% — OK for US 50–69%`, `Roll: 1.8° — OK`).
- **Accessibility:** Overlay toggle has `aria-pressed`, keyboard shortcut (`G` = cycle guides: Off → Thirds → Safe Zone), and high-contrast stroke + soft opacity slider (`25–75%`).

### 5.4 Smart Background Fill (New `fit` modes alongside `contain`, `cover`, `stretch`)
When a creator chooses a target aspect ratio that doesn't match the photo and wants **zero cropping** (e.g., landscape shot inside `9:16` Story or `3:4` grid):

| Fill Mode (`fit`) | How It Renders (Fast, Zero External Assets) | Best For |
| --- | --- | --- |
| `contain-blur` | Draw source scaled-to-cover onto downscaled buffer (`1/8` res), apply strong separable box/Gaussian blur (`σ ≈ 18–32 px` equivalent, subtle `−8%` brightness/vignette optional), upscale smoothly as backdrop, then composite **sharp linear-light WASM-resized** foreground centered (optional subtle drop shadow `0 12px 32px rgba(0,0,0,.28)`). | Reels, Stories, TikTok, IG grid without losing frame edges |
| `contain-gradient` | Extract **2 dominant colors** (fast border-band or median-cut / 2-centroid k-means on 64×64 prescale; top-half / bottom-half edge colors for natural sky→ground match!), render smooth linear/radial gradient backdrop, composite sharp foreground. | Clean editorial look, product shots, screenshots, infographics |
| `contain-mirror` | Reflect/mirror image strips symmetrically along clipped axes (top/bottom or left/right) with gentle optional blur feather (`0–12 px`) at the seam. | Seamless studio backdrops, textures, architectural horizons |
| `contain-solid` | Solid color fill (auto-sampled corner color, pure white `#FFFFFF` for IDs/e-commerce, black `#000000`, or custom hex picker). | Amazon/product listings, clean minimal carousels, Passport white bg |

### 5.5 Focal-Point Pin
- Single toolbar toggle (**`Pin Subject`** — or shortcut `P`) in Visual Resizer & Multi-Pack preview.
- Clicking/dragging anywhere on the photo places a subtle crosshair reticle `(fx, fy)` (`0..1`).
- **One state value** (`focalPoint: { x: number; y: number } | null`) stored per `ResizeItem` drives:
  1. Single-preset `cover` crop.
  2. **ALL** cards in Multi-Platform Pack simultaneously.
  3. Vertical alignment in Carousel Slicer.
- Reset button ("Auto") clears the pin back to Tier-1 saliency / Tier-2 face framing.

### 5.6 Batch Rename Templates
- Input field in Export section with clickable token chips:
  - `{name}` (original basename, sanitized)
  - `{preset}` (e.g. `ig-feed-34`, `yt-thumb`, `custom`)
  - `{platform}` (e.g. `instagram`, `youtube`)
  - `{ratio}` (e.g. `3x4`, `9x16`, `16x9`)
  - `{w}`, `{h}` (exact output pixels)
  - `{idx}` / `{idx2}` (1-based sequence / zero-padded `01`, `02`, …)
  - `{total}` (total count in batch or carousel)
  - `{date}` (`YYYY-MM-DD`)
  - `{ext}` (canonical output extension: `jpg`, `png`, `webp`)
- Default template: **`{name}-{preset}-{w}x{h}.{ext}`** (falls back to `{name}-resized-{w}x{h}.{ext}` when no preset).
- Safety rules: strip path separators (`/\:*?"<>|`), collapse duplicate dashes, truncate basename to 100 chars, auto-append `-2`, `-3` on duplicate collisions within a ZIP, live example preview below the input (`vacation-ig-feed-34-1080x1440.jpg`).

### 5.7 Target-KB Resize + Compress Bridge to `img-compressor`
Extracts the encoder search out of `src/img-compressor/lib/compressionUtils.ts` into a **shared pure module** `src/lib/targetSizeEncode.ts` (zero circular imports, usable in both workers & main thread!):

1. **Supports BOTH upper bound (`maxBytes`) AND lower bound (`minBytes`)** — critical for China COVA (`40–120 KB`), India PAN NSDL (`20–50 KB`), UK (`≥50 KB`), India Passport (`10–250 KB`)!
2. **Fixes the existing `compressionUtils.ts` overshoot bug:** tracks `bestValidBlob` (largest blob with `minBytes ≤ size ≤ maxBytes`) separately from `smallestBlob`. Never returns `q = 1.0` when overshooting!
3. **Algorithm (`encodeToTargetBytes`):**
   - For JPEG/WebP (`png` warns and offers switch to JPEG/WebP, or optional handoff to `wasmQuantize` from `img-compressor`!):
   - Binary search `q ∈ [0.05, 0.98]` up to **10 iterations** (fast on `1280×720` / `600×600`: ~40–120 ms total in worker!).
   - Stop early if `minBytes ≤ size ≤ maxBytes` AND `size ≥ 0.90 * maxBytes` (sharpest image that safely fits!).
   - **Under-minimum guard** (e.g., UK `<50 KB` or China `<40 KB` on clean white-bg headshot at `q=0.98`): if `q=1.0` is still `< minBytes`, try switching encoder to zero-chroma-subsampling / mild higher resolution (if preset allows range like `354×472 → 420×560` or `600×600 → 1200×1200`) and emit clear warning if still below floor.
   - **Over-maximum guard** (if even `q=0.05` exceeds `maxBytes`): if preset allows downscaling (not locked to exact px), step down dimensions by `0.9×` up to 3 attempts; else return `smallestBlob` with explicit `"Exceeded target by X KB"` badge.
   - **Optional perceptual pre-opt:** add a `"Deep Compress (WASM)"` toggle that optionally calls `img-compressor`'s existing `wasmOptimize` before encoding for an extra ~10–20% savings at equivalent SSIM on tight `≤50 KB` / `≤240 KB` targets.
   - **One-click Preset Pairing:** Selecting any ID/Visa preset or `yt-thumb` (`≤2 MB`) auto-fills `targetMaxKB` (and `targetMinKB` where required), forces `outputFormat: 'jpeg'` where government portals require JPEG, and displays a green/amber compliance chip (`184 KB / ≤240 KB ✓`).

---

## 6. File / Module Plan

### 6.1 Files to Create / Modify (Planned — NOT touched in this planning phase)

| Layer | Path | Action | Responsibility |
| --- | --- | --- | --- |
| **WASM Resizer** | `wasm/resizer/Cargo.toml` | Edit | Enable `wasm-opt = ["-O3", "--enable-simd"]` (or crate `[profile.release] opt-level = 3`), optional `simd` feature flag; verify Rust version against `rust-lang/rust#157456`! |
| **WASM Resizer** | `wasm/resizer/src/colorspace.rs` | New | Exact sRGB ↔ linear `f32` LUTs, optional sigmoidal curve, Rec.709 luminance, premul/unpremul in `f32`, opaque fast-path detector. |
| **WASM Resizer** | `wasm/resizer/src/lanczos.rs` | Rewrite | Precomputed `FilterWeights` table; kernels `Lanczos3`, `Mitchell-Netravali (1/3,1/3)`, `Catmull-Rom (0,1/2)`, `Bilinear`; `f32` intermediate buffer (no double `u8` quantization!); optional box pre-shrink for `>4×` downscales. |
| **WASM Resizer** | `wasm/resizer/src/sharpen.rs` | New | Adaptive post-downscale luminance-weighted USM with coring threshold & halo clamp. |
| **WASM Resizer** | `wasm/resizer/src/saliency.rs` | New | Pure-Rust radix-2 2D FFT (`64×64`) for Hou & Zhang 2007 Spectral Residual + Sobel detail + border-color chroma pop + local variance SAT + alpha mask. |
| **WASM Resizer** | `wasm/resizer/src/smartcrop.rs` | New | Integral-image $O(1)$ multi-ratio crop solver, Rule-of-Thirds centroid reward, boundary cut penalty, boost rects (pin/face), optional debug heatmap export. |
| **WASM Resizer** | `wasm/resizer/src/lib.rs` | Edit | Export `resize_rgba_ex(...)`, `analyze_saliency(...)`, `compute_smart_crops(...)`, `extract_dominant_colors(...)`; preserve legacy `resize_rgba(...)` signature for backwards compat! |
| **Shared TS** | `src/img-resizer/lib/presets.ts` | New (single source of truth!) | All 2026 social, standard, web, and ID/visa presets, safe-zone metadata, target-KB rules, and Multi-Platform Packs — **imported by BOTH main thread AND worker** (verify Next.js/Turbopack worker module bundling works with relative imports — no `@/` aliases inside worker-imported files!). |
| **Shared TS** | `src/img-resizer/lib/dimensions.ts` | Edit | Import from `./presets`, add normalized `cropRectFromAspectAndFocus()`, `computeCarouselSlices()`, and fix `cover` + visual crop math. |
| **Shared TS** | `src/lib/targetSizeEncode.ts` | New | Shared `encodeToTargetBytes()` supporting `{ minBytes, maxBytes, allowDownscale }`, extracted from `src/img-compressor/lib/compressionUtils.ts`. |
| **Shared TS** | `src/lib/filenameTemplate.ts` | New | Batch rename template parser, sanitizer, token expander, collision deduplicator. |
| **Shared TS** | `src/lib/downloadUtils.ts` | Edit | Accept optional custom filename resolver / subfolder path for ZIP exports. |
| **ML Face (Opt-in)** | `src/img-resizer/lib/faceDetector.ts` | New | Lazy loader for `@mediapipe/tasks-vision` + `blaze_face_short_range.tflite` (CacheStorage cached), 6-keypoint → `FaceBox[]`, roll angle, ICAO passport framing calculator. |
| **Smart Fill** | `src/img-resizer/lib/backgroundFill.ts` | New | `contain-blur`, `contain-gradient`, `contain-mirror`, `contain-solid` backdrop renderer (uses OffscreenCanvas + WASM dominant colors). |
| **Resizer Core** | `src/img-resizer/types/index.ts` | Edit | Extend `ResizerConfig` (`method` adds `'pack' \| 'carousel'`; `fit` adds smart-fill variants; `filter`, `colorspace`, `sharpen`, `cropMode`, `targetMaxKB`, `targetMinKB`, `filenameTemplate`, `packIds`, `carouselSlides`, `enableFaceDetect`); add `FocalPoint`, `PackOutput`, `SafeZoneSpec`. Sanitizer updated with strict clamps + backwards-compat `v1 → v2` migration! |
| **Resizer Core** | `src/img-resizer/lib/resizeWorker.ts` | Edit | Remove duplicated preset table (import relative `./presets` & `./dimensions`); route `cover` & smart fills through WASM; replace `dataUrl` roundtrip with transferable `arrayBuf` only; support `analyze` (saliency/colors), `pack` (1 decode → N outputs), `carousel` (1 decode → N slices), and `encodeToTargetBytes`. |
| **Resizer Core** | `src/img-resizer/lib/resizeImplementations.ts` & `resizeImage.ts` | Edit | Share unified helpers with worker for main-thread fallback; remove drift. |
| **Resizer Core** | `src/img-resizer/lib/resizeWorkerBridge.ts` | Edit | Add `analyzeImageInWorker()`, `resizePackInWorker()`, `sliceCarouselInWorker()`. |
| **Resizer Hook** | `src/img-resizer/hooks/useResize.ts` | Edit | Fix `perImageDims` source-crop bug (store normalized `sourceCrop` OR `focalPoint` separately from output dims!); stop wiping manual crops when changing quality/format/sharpen; add pack/carousel state & object-URL lifecycle cleanup. |
| **UI Components** | `src/img-resizer/components/ResizeControls.tsx` | Edit | Add Multi-Pack & Carousel tabs, Auto-Crop mode selector (`Auto` / `Face (AI)` / `Center` / `Pin`), Smart Fill options, Quality/Resampling advanced drawer (`Lanczos3 / Mitchell / CatRom`, `Linear / Sigmoidal`, `Auto Sharpen`), Target-KB controls, Batch Rename Template input + live preview. |
| **UI Components** | `src/img-resizer/components/SafeZoneOverlay.tsx` | New | Pure SVG/CSS translucent UI templates (Reels/TikTok/Shorts/YT Banner/YT Thumb/Covers/Circle DP/Passport ICAO guides + compliance pill). |
| **UI Components** | `src/img-resizer/components/MultiPackPreview.tsx` | New | Responsive grid of live aspect-ratio pack thumbnails synced to Focal-Point Pin, per-card tweak/reset, ZIP & Share All buttons. |
| **UI Components** | `src/img-resizer/components/CarouselSlicerPreview.tsx` | New | Interactive 2–10 slide horizontal panorama preview with seam lines, IG 3:4 grid peek, face/edge seam warnings, smart-fill pad toggle. |
| **UI Components** | `src/img-resizer/components/visual-resizer/*` | Edit | Fix `geometry.ts` & `useResizeInteraction.ts` to render a true **aspect-ratio crop box** over the full image (not 1:1 target pixels); integrate `SafeZoneOverlay`, Focal-Point Pin reticle (`P`), AI Saliency Heatmap toggle (`H`), and Guide cycle (`G`). |
| **Compressor Bridge** | `src/img-compressor/lib/compressionUtils.ts` | Edit | Swap private `binarySearchQuality` for shared `src/lib/targetSizeEncode.ts` (zero regression, fixes overshoot bug). |

> **Worker bundling note:** Verify in Phase 0 that `new Worker(new URL('./resizeWorker.ts', import.meta.url), { type: 'module' })` resolves relative `./presets` & `./dimensions` cleanly under Next.js 16.1.6 `build:next` (`npm`/`bun run build:next`). Avoid `@/` aliases in files imported by the worker.

---

## 7. Phased Implementation Roadmap & Acceptance Benchmarks

### Phase 0 — Core Bug Fixes & Foundation (1–2 days)
- Fix Visual Resizer `cover` crop math bug (`useResize.ts`, `useResizeInteraction.ts`, `geometry.ts`).
- Stop sidebar quality/format edits from clearing `perImageDims` (`page.tsx`).
- Extract single-source `src/img-resizer/lib/presets.ts` (verified 2026 specs) and remove worker preset duplication.
- Replace `dataUrl` worker payload with `URL.createObjectURL(blob)` + revoke on item remove/clear.
- Add `src/lib/targetSizeEncode.ts` + update `img-compressor/lib/compressionUtils.ts`.
- Add `src/lib/filenameTemplate.ts` + hook into `downloadUtils.ts`.
- **Gate:** `bun run lint`, `npx tsc --noEmit`, `bun run build:next`; verify Visual Resizer `1080×1350` preset on `4000×3000` photo shows full-height `2400×3000` source crop scaled to `1080×1350`!

### Phase 1 — Broadcast-Grade WASM Resizer Engine (2–3 days)
- Upgrade `wasm/resizer/` with `colorspace.rs` (exact sRGB ↔ linear `f32` LUTs + opaque fast path), `lanczos.rs` (precomputed weight tables, `f32` intermediate, Lanczos3 / Mitchell-Netravali / Catmull-Rom / Bilinear, >4× box pre-shrink), and `sharpen.rs` (adaptive luma USM with coring & halo guard).
- Enable `opt-level = 3` (crate-local override or profile) + verify `wasm-opt` flags + check installed Rust compiler version against `rust-lang/rust#157456` before enabling `simd128`!
- Route `fit: 'cover'` through WASM (no more Canvas bypass!).
- **Gate:** Unit tests in Rust (`cargo test`):
  - **Eric Brasseur test:** 1-px B/W checkerboard downscaled 2× in linear light produces `sRGB ≈ 188` (`0.5` linear, NOT `sRGB ≈ 128`!).
  - **Transparent PNG fringe test:** red `(255,0,0,255)` adjacent to transparent `(0,0,0,0)` yields pure red semi-transparent edge pixels (zero dark/black drop!).
  - **Alpha precision test:** uniform `alpha = 10` gradient stays smooth without `u8` banding.
  - **Energy conservation:** solid color `(r,g,b,a)` stays bit-exact `(r,g,b,a)` across all filters & sizes.

### Phase 2 — Tier-1 0-MB Smart Auto-Crop + Focal-Point Pin + Safe-Zone Overlays (2–3 days)
- Implement `saliency.rs` (64×64 radix-2 2D FFT spectral residual + Sobel + border-color chroma pop + local variance SAT + alpha mask) and `smartcrop.rs` ($O(1)$ integral-image scorer + Rule-of-Thirds + boundary-cut penalty + boost rects + debug heatmap).
- Add Focal-Point Pin (`(fx, fy)`) + AI Focus Heatmap overlay + `SafeZoneOverlay.tsx` (Reels, TikTok, Shorts, IG 3:4 grid cover, YT Banner, YT Thumb, LinkedIn/FB/X covers, circular avatars, Passport ICAO bands).
- **Gate:** Golden-image evaluation across ≥20 test photos (portraits across diverse skin tones, products on white/colorful bg, landscapes, text/logos, group shots, transparent PNG stickers): `≥90%` subject fully retained vs naive center crop, zero clipped heads on portraits with headroom prior, `<10 ms` saliency runtime per image.

### Phase 3 — Influencer Killer Workflows (3–4 days)
- **Smart Background Fill** (`contain-blur`, `contain-gradient` via WASM dominant colors, `contain-mirror`, `contain-solid`).
- **1-Click Multi-Platform Pack** (`MultiPackPreview.tsx` + single-decode worker pack job + ZIP subfolders + Web Share).
- **Seamless Carousel Slicer** (2–10 slides, IG 3:4 / 4:5 / 1:1 / LI 4:5 / TT 9:16, seam-cut preview, cover grid peek, numbered ZIP).
- **Target-KB Portal Pairing** wired directly into all Passport/ID/Visa presets + YouTube thumbnail (`≤2 MB`).
- **Gate:** End-to-end Playwright / manual check: 12 MP photo → 5-preset IG Creator Pack ZIP with custom rename template & synced pin; 3:1 panorama → 5-slide seamless `1080×1440` carousel with zero pixel gaps; US Passport `600×600` JPEG verified `≤240 KB`; China COVA `354×472` JPEG verified `40–120 KB`.

### Phase 4 — Optional Lazy AI Face Detection & Polish (2–3 days)
- Add lazy opt-in `faceDetector.ts` (MediaPipe BlazeFace Apache-2.0, `blaze_face_short_range.tflite` ~230 KB + CacheStorage persistence, triggered only when user enables Face Framing or selects a Passport/ID preset).
- Connect 6 keypoints to: (a) multi-face group framing + auto-fill warning, (b) carousel seam-on-face warnings, (c) ICAO passport crown/eye/chin auto-alignment + tilt badge.
- *(Optional stretch)* Evaluate pure-Rust tiny CNN / Pigo cascade to eliminate the ~8.9 MB MediaPipe WASM dependency, and/or opt-in beta `Liquid Reframe` seam carving (`≤25%` shift, face/text masked).
- **Gate:** Zero bytes of ML runtime downloaded on default `/img-resizer` load; face-detect cold start cached on 2nd visit; multi-face & passport eye-line framing verified visually across diverse faces and angles.

### 7.1 Acceptance Benchmarks (Target Numbers on Mid-Range Laptop & Mobile Web Worker)

| Metric | Current Baseline | Target (Release WASM) |
| --- | --- | --- |
| `resizer_bg.wasm` raw size (scalar / Brotli) | `23,673 B` (~23.1 KiB) | **≤ 70 KB raw** / **≤ 28 KB Brotli** (incl. LUTs, 4 filters, USM, FFT saliency, smartcrop!) |
| Extra ML download on initial page load | `0 KB` | **`0 KB`** (Tier 2 strictly opt-in, lazy-loaded!) |
| Resize `4000×3000 → 1080×1350` (Lanczos3, linear f32, opaque) | Slow `f64` trig per tap, no cover WASM | **≤ 120 ms desktop** / **≤ 350 ms mobile** (precomputed LUTs + opaque fast path; **≤ 45 ms desktop** if `simd128` verified safe) |
| Tier-1 Saliency + Smart Crop (12 MP → 5 ratios) | N/A | **≤ 10 ms desktop** / **≤ 30 ms mobile** (single 256 px pass + SAT!) |
| Full 5-output IG Creator Pack (12 MP, single decode, incl. encode) | N/A (manual 5× runs) | **≤ 1.2 s desktop** / **≤ 3.0 s mobile** |
| Peak worker RAM per 12 MP pack job | High (base64 `dataUrl` + 3–4× copies) | **≤ 160 MB** (no `dataUrl`, single decode, tiled/freed intermediates) |
| Brasseur 1-px checkerboard 2× downscale mean luma | `~128` sRGB (gamma error!) | **`186–190` sRGB** (`0.50 ± 0.02` linear!) |
| Transparent PNG edge halo check (red/alpha=0 boundary) | `u8` quantized premul | **Max dark-fringe delta ≤ 2 / 255** in sRGB |
| Target-KB accuracy (US Passport `≤240 KB`, China `40–120 KB`) | N/A (compressor can overshoot) | **100% pass rate** on standard photos, zero silent overshoot |
| Carousel slice seam continuity | N/A | **0 px gap, 0 px overlap**, total width matches stitched output pixel-for-pixel |

---

## 8. Key Risks & Mitigations

| Risk | Mitigation |
| --- | --- |
| **Rust 1.95–1.98 Wasm32 SIMD128 LLVM regression** (`rust-lang/rust#157456` on alpha div) | Verify `rustc --version` before enabling `+simd128`; add scalar fallback & automated `alpha` unit tests in CI. |
| **Next.js 16 worker bundling breaks relative TS imports** | Test `bun run build:next` in Phase 0 immediately after moving `presets.ts` / `dimensions.ts`; keep zero `@/` aliases in worker graph. |
| **Browser `getImageData` premultiplied/colorspace quirks** | Explicitly test `createImageBitmap(file, { imageOrientation: 'from-image', premultiplyAlpha: 'none', colorSpaceConversion: 'none' })` across Chrome, Safari, Firefox; keep `colorSpaceConversion: 'default'` option documented for P3 Display-P3 iPhone photos! |
| **YuNet WIDER Face non-commercial training-data caveat** | Default Tier 2 to **Apache-2.0 MediaPipe BlazeFace**; never bundle YuNet weights commercially without legal clearance. |
| **Mobile Safari OOM on 48 MP photos / 10-slide carousels** | Decode once per pack/carousel, free `ImageBitmap` immediately (`bitmap.close()`), cap intermediate canvas pixel budget (`≤ 24 MP` warning / prescale), drop base64 `dataUrl` completely in favor of revocable `Blob` URLs. |
| **Social media specs shift over time** | Centralize all presets + `lastVerified: '2026-12'` metadata + official-source notes inside `src/img-resizer/lib/presets.ts` so updates are a single-file PR. |
| **Skin-tone bias in classical smart cropping** | Never use `smartcrop.js`'s single-hue RGB skin vector as a primary weight; rely on Hou & Zhang spectral residual + Sobel detail + border-color distance, and offer Apache-2.0 neural BlazeFace for human portraits. |

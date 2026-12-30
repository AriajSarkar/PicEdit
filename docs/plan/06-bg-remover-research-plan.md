# 06 — Browser-Side Background Remover Research & Hybrid Architecture Plan

> **Scope:** Plan only — zero source/config/public files modified. Open-access research corpus archived in `temp/bg-remover/` (49 MB total, gitignored via `temp/`).
> **Question answered:** *"Without downloading huge models, is there a smaller model OR classical/algorithmic CV approach (like Python/PIL/matting) for crisp studio-grade cutouts? What is the best hybrid strategy?"*
> **Date:** 2026-12-30 | **Status:** Research complete, ready for phased implementation.

---

## Executive Summary & Winning Recommendation

**No single approach wins everywhere — a 3-tier hybrid detector + shared Rust/WASM physics refiner beats both "pure classical" and "one huge model":**

1. **Tier 0 — Instant Classic (0 MB download, ~15–60 ms WASM):** LAB ΔE border-sampled background estimation, boundary-connectivity flood fill, soft alpha ramp, anti-alias edge recovery, and color decontamination. **Matches or beats AI** on solid/white studio backdrops, flat logos, stickers, UI screenshots, and green/blue screens — zero network wait.
2. **Tier 1 — Fast Neural (~4.6–6.6 MB model + 11.3 MiB single-thread ORT-Web WASM):**
   - **Portrait mode:** `Xenova/modnet` INT8/UINT8 (**6.63 MB**, Apache-2.0, trimap-free matting trained specifically for human hair).
   - **General object mode:** `edgetools/u2netp` (**4.57 MB**, Apache-2.0, 320×320 salient object mask) — coarse mask upgraded by PicEdit's Rust/WASM Color Guided Filter + Germer 2020 Multi-Level Foreground Estimation.
3. **Tier 2 — Studio HD WebGPU (~108.5 MiB / 113.8 MB model + 21.95 MiB JSEP/WebGPU runtime, opt-in cached):**
   - **`jessolmstead/BiRefNet_lite-ONNX-webgpu`** (MIT, `model_fp16_webgpu.onnx`, **113,778,088 bytes**, SHA-256 pinned) — the exact graph-rewritten FP16 `BiRefNet_lite` export where **all 5,595 nodes execute natively on WebGPU** (~0.16 s per 1024×1024 matte on an RTX 5070 Ti; cuts DIS5K MAE by **−36% to −41%** vs `IS-Net`).
   - **Optional Interactive Tap-to-Cutout add-on:** `Xenova/slimsam-77-uniform` quantized (**8.88 MB** encoder + **4.90 MB** decoder = **13.79 MB**, Apache-2.0).

**Three critical discoveries from inspecting this repo + primary sources:**
- **Size misrepresentation:** `src/bg-remover/types/index.ts:84-91` claims `isnet_quint8` is `~20MB`, `isnet_fp16` is `~40MB`, and `isnet` is `~80MB`. The live `staticimgly.com/@imgly/background-removal-data/1.7.0/dist/resources.json` manifest proves they are **2× larger**: **42.29 MiB**, **84.07 MiB**, and **167.99 MiB** — *plus* **11.27 MiB** (CPU) or **21.95 MiB** (WebGPU/JSEP) of ORT WASM. PicEdit's current "Fast" mode actually downloads **53.6–64.2 MiB**.
- **License trap:** `@imgly/background-removal` is **AGPL-3.0** (`imgly_bg_removal_readme.md`), `onnx-community/ISNet-ONNX` is tagged **AGPL-3.0**, and both `briaai/RMBG-1.4` and `briaai/RMBG-2.0` are **non-commercial gated licenses** requiring paid agreements for commercial use. Moving to **direct `onnxruntime-web` (MIT)** + **MIT/Apache-2.0 weights** removes AGPL/NC risk completely.
- **536 MB dev/CI bloat + missing decontamination:** `@huggingface/transformers@3.8.1` (currently **unused** in `src/`) drags `onnxruntime-node` (**536 MB**), `sharp`, and a duplicate `onnxruntime-web@1.22.0-dev` into `node_modules` alongside `@imgly`'s nested `onnxruntime-web@1.21.0`. Meanwhile `wasm/post-refinement/src/lib.rs:88` copies raw `original_rgba` RGB untouched (causing halos), `poisson.rs` adds unsigned luminance Laplacian to alpha (corrupting textured edges), and `edge_refine.rs` hardens semi-transparent hair alpha toward 0/1.

---

## 1. Research Inventory (`temp/bg-remover/`)

Fetched via `temp/bg-remover/fetch.py` and logged in `temp/bg-remover/manifest.json` (**49 MB** total, all open-access sources).

### 1.1 Papers & Technical Docs Downloaded & Extracted

| File | Source / arXiv ID | Status | Size | Key Insights Extracted |
| --- | --- | --- | --- | --- |
| `he2015_fast_guided_filter.pdf` | He & Sun 2015, [arXiv:1505.00996](https://arxiv.org/pdf/1505.00996) | OK (200) | 1.68 MB | Subsampling `I, p` by `s=4` drops complexity from `O(N)` to `O(N/s²)` (>10× speedup) while applying upsampled `ā, b̄` onto **full-res** guidance `I` (`q = ā·I + b̄`), preserving hair/feather boundaries. |
| `germer2020_foreground_estimation.pdf` | Germer et al. 2020, [arXiv:2006.14970](https://arxiv.org/pdf/2006.14970) | OK (200) | 3.89 MB | **Algorithm 1 (`estimate_foreground_ml`):** Solves Levin's `(F, B)` smoothness cost via a coarse-to-fine pyramid (`nl = ⌈log₂(max(w,h))⌉`, 10 iters at ≤32×32, 2 iters at higher levels, `ω = 0.1`, `ε_r = 5e-3`). Each pixel update is a **2×2 closed-form linear solve** independent of RGB channel — eliminates white/colored edge halos in milliseconds in WASM. |
| `qin2020_u2net.pdf` | Qin et al. 2020, [arXiv:2005.09007](https://arxiv.org/pdf/2005.09007) | OK (200) | 4.66 MB | Nested U-structure (RSU blocks) trained from scratch without ImageNet backbone. `U²-Net†` (`u2netp`, **4.7 MB** paper / **4.57 MB** ONNX) runs at 40 FPS (1080Ti, 320×320); ECSSD `0.943` vs full `0.951` (`176.3 MB`), demonstrating huge size-to-quality efficiency for coarse masks. |
| `ke2020_modnet.pdf` | Ke et al. 2020/AAAI 2022, [arXiv:2011.11961](https://arxiv.org/pdf/2011.11961) | OK (200) | 4.62 MB | Trimap-free portrait matting via Objective Decomposition (semantic `s_p`, boundary detail `d_p`, fusion `α_p`) + e-ASPP + self-supervised Sub-Objective Consistency (SOC). Runs 67 FPS at 512×512 on GTX 1080Ti; released PPM-100 portrait benchmark. |
| `qin2022_dis_isnet.pdf` | Qin et al. 2022, [arXiv:2203.03041](https://arxiv.org/pdf/2203.03041) | OK (200) | 12.07 MB | Introduces DIS5K (5,470 2K–4K+ images), **IS-Net** (intermediate feature + mask supervision at 1024×1024), and **HCE** (Human Correction Efforts — approximates mouse clicks needed to fix FP/FN errors). |
| `zheng2024_birefnet.pdf` | Zheng et al. 2024, [arXiv:2401.03407](https://arxiv.org/pdf/2401.03407) | OK (200) | 7.04 MB | Bilateral Reference (original-res image patches inward + gradient maps outward). **Table 4 DIS-TE (1–4, 2,000 imgs, 1024×1024):** `IS-Net` `Fβx=.799 / Fβω=.726 / MAE=.070 / HCEγ=1016` vs `BiRefNet_SwinT` **`.866 / .822 / .045 / 980`**, `BiRefNet_PVTv2b2` **`.878 / .838 / .041 / 969`**, `BiRefNet` (Swin-L) **`.896 / .858 / .035 / 916`**. |
| `birefnet_v2_2026_abs.html` | Zheng et al. 2026, [arXiv:2611.11272](https://arxiv.org/abs/2611.11272) | OK (200) | 42 KB | Abstract verified: controlled information recovery (space-to-depth + Semantically Guided Gate + learned boundary stream + dual-branch decoder + DINOv3-L backbone; 600→50 epochs). Note DINOv3 license constraints if used commercially. |
| `ben2_2025.pdf` | Meyer & Spruyt 2025, [arXiv:2501.06230](https://arxiv.org/pdf/2501.06230) | OK (200) | 3.09 MB | Confidence-Guided Matting (CGM): dynamic confidence trimap from BEN Base (MVANet-like ~94M params, InstanceNorm + GELU, WBCE+WIOU+SSIM loss) feeds a Refiner targeting only uncertain border regions. Directly validates PicEdit's Stage-1 → confidence-trimap → Stage-2 design! |
| `mobilesam_2023.pdf` | Zhang et al. 2023, [arXiv:2306.14289](https://arxiv.org/pdf/2306.14289) | OK (200) | 1.15 MB | Decoupled distillation compresses SAM's ViT-H image encoder >60× (~8 ms GPU encoder + ~4 ms decoder), compatible with SAM's prompt decoder for click/box segmentation. |
| `edgetam_2025.pdf` | Zhou et al. 2025, [arXiv:2501.07256](https://arxiv.org/pdf/2501.07256) | OK (200) | 10.72 MB | Compresses SAM 2 using RepViT + 2D Spatial Perceiver for memory attention; 16 FPS on iPhone 15 Pro Max (overkill for static images vs SlimSAM, relevant if video cutout is ever added). |
| `ppliteseg_2022.pdf` | Peng et al. 2022, [arXiv:2204.02681](https://arxiv.org/pdf/2204.02681) | OK (200) | 856 KB | Real-time semantic segmentation (SPPM + FLD + UAFM attention fusion; 72.0% mIoU @ 273.6 FPS Cityscapes on 1080Ti). Useful reference architecture, though semantic classes ≠ general matting. |
| `rother2004_grabcut_msft.html` | Microsoft Research GrabCut page | OK (200) | 172 KB | Citation/summary page for Rother, Kolmogorov & Blake (SIGGRAPH 2004, Iterated Graph Cuts + GMM + border matting). |
| `mediapipe_image_segmenter.html` | Google AI Edge Docs | OK (200) | 407 KB | Confirms `SelfieSegmenter (square)` & `(landscape)` tasks via `@mediapipe/tasks-vision` (WASM/WebGPU delegates). |
| `mediapipe_interactive_segmenter.html` | Google AI Edge Docs | OK (200) | 302 KB | Confirms stateful point/scribble interactive segmenter API ("MagicTouch"). |
| `imgly_bg_removal_readme.md` | `imgly/background-removal-js` README | OK (200) | 2.8 KB | Confirms **`@imgly/background-removal` is AGPL-licensed** (commercial license requires contacting IMG.LY). |
| `imgly_resources_1.7.0.json` | `staticimgly.com/.../1.7.0/dist/resources.json` | OK (200) | 22.8 KB | Exact chunked byte sizes for `isnet`, `isnet_fp16`, `isnet_quint8`, and both ORT-Web WASM binaries (see Section 3). |
| `hf_metadata.json` + `hf_cards/*.README.md` | Hugging Face API (`?blobs=true`) + 14 raw READMEs | OK (200) | 94 KB | Exact byte sizes, license tags, SHA-256 hashes, and WebGPU rewrite notes (see Sections 1.3 & 3). |

### 1.2 Gracefully Skipped / Blocked Sources (Logged in `manifest.json`)

| Target | Reason | Fallback Used |
| --- | --- | --- |
| `kim2022_inspyrenet.pdf` (`arXiv:2209.09475`) | Exceeded 25 MB download cap | Secondary search metadata only |
| `yao2023_vitmatte.pdf` (`arXiv:2305.15272`) | Exceeded 25 MB download cap | `Xenova/vitmatte-small-composition-1k` HF README + API metadata |
| `slimsam_2023.pdf` (`arXiv:2312.05284`) | Exceeded 25 MB download cap | `Xenova/slimsam-77-uniform` HF API metadata & README |
| `levin2006_closed_form_matting.pdf` | HTTP 404 (moved MIT URL) | Cost eq. reproduced inside `germer2020` Eq. (2) + search |
| `gastal2010_shared_matting.pdf` | HTTP 404 (moved UFRGS URL) | Audited directly against `wasm/post-refinement/src/shared_matting.rs` |
| `sun2004_poisson_matting.pdf` | HTTP 404 (moved CUHK URL) | Standard formulation `∇α ≈ ∇I / (F − B)` verified vs `poisson.rs` bug |
| `chen2012_knn_matting.pdf` | HTTP 403 Forbidden | Reviewed via search summary & `germer2020` citation |
| `zhu2014_boundary_connectivity_cvpr.pdf` | HTTP 403 Forbidden (CVF bot block) | Boundary connectivity concept verified via search summary |
| `pymatting_docs_foreground.html` | HTTP 404 (path changed) | `germer2020` Algorithm 1 gives the exact `estimate_foreground_ml` math |
| HF repos: `BiRefNet-V2_lite`, `onnx-community/modnet`, `onnx-community/slimsam-77-uniform`, `ZhengPeng7/BiRefNet-HR`, `onnx-community/RMBG-2.0` | HTTP 401 (gated, private, or renamed repo) | Used verified public mirrors (`Xenova/modnet`, `Xenova/slimsam-77-uniform`, `briaai/RMBG-2.0`) |

### 1.3 Critical WebGPU Rewrite Insight (`jessolmstead/BiRefNet_lite-ONNX-webgpu`)

From `hf_cards/jessolmstead__BiRefNet_lite-ONNX-webgpu.README.md` — **stock `onnx-community/BiRefNet_lite-ONNX` fails 50 nodes and bounces 420 nodes back to CPU on WebGPU** because of three exact ORT-Web/Dawn bugs:
1. Decoder `Split` nodes with 16/32 outputs exceed Dawn's **16 storage-buffer bindings per shader stage** limit → rewritten as individual `Slice` nodes.
2. Twenty deformable convolutions sum 4 FP16 terms using `Sum` (no WebGPU kernel) → rewritten as chained `Add` nodes.
3. Deformable conv sampling coordinates cast floored indices to `int64` before `Slice/Add/Clip/Reshape/Concat` (unsupported `int64` ops in WebGPU EP) → kept in `fp16` (exact for bounded integer coords) with cast moved immediately before `GatherND`.

After those 3 graph-only rewrites (zero weight changes, max CPU diff `0`), **all 5,595 nodes execute on WebGPU**, dropping 1024×1024 latency from **2.9 s CPU / 1.6 s partial-WebGPU** to **~0.16 s** (RTX 5070 Ti, Dawn/Vulkan).

---

## 2. Honest Verdict: Classical CV vs Tiny Neural vs Studio HD Neural

There is no magic 0-MB algorithm that matches modern vision transformers on arbitrary photos — and anyone claiming otherwise is selling hype. Conversely, downloading 170 MB to remove a solid `#FFFFFF` background from a PNG logo is absurdly wasteful. Here is the honest engineering matrix:

### 2.1 Classical / Algorithmic CV Methods (0 MB Download)

| Algorithm | How It Works | Where It Shines | Fundamental Failure Mode | Browser WASM Speed (1080p) |
| --- | --- | --- | --- | --- |
| **Border-Prior Flood-Fill + LAB ΔE** | Sample border perimeter (median/GMM), compute perceptual CIELAB ΔE distance, region-grow from image edges (with optional interior hole toggle) | Solid white/black/gray studio backdrops, PNG logos, stickers, UI screenshots, scanned signatures | Gradients, shadows blending into BG, FG color touching border matching BG | **~10–30 ms** |
| **Chroma-Key + Spill Suppression** (Smith & Blinn 1996) | Separate hue/chroma distance to key color `K`; subtract excess screen channel (`G > avg(R,B)`) | Green/blue screen portraits, product shoots on colored sweep | Natural foliage/clothing matching key hue; single-frame equation `C = αF + (1−α)K` is under-determined (3 eqs, 4 unknowns) | **~8–20 ms** |
| **Boundary Connectivity Saliency** (Zhu et al. 2014) | Superpixel perimeter touching border vs area (`bCon = Len_bnd / √Area`); graph optimization | Centered products on lightly textured studio sweeps | Objects cropped/touching frame edges; cluttered outdoor scenes | **~40–120 ms** |
| **GrabCut** (Rother et al. 2004) | User box/scribbles seed FG/BG GMMs; iterative Boykov-Kolmogorov max-flow / min-cut | **With user box/scribble hints**, crisp separation of solid objects even on textured BGs | Hard binary cut without border matting; struggles on fine flyaway hair; fails when FG/BG color histograms overlap | **~80–350 ms** (downscaled grid) |
| **Closed-Form Matting** (Levin et al. 2006/2008) | Quadratic energy from local color-line assumption; sparse `N×N` matting Laplacian | Glass, smoke, curly hair **given a clean trimap** | Needs accurate trimap; global `2n×2n` solve takes ~30 s on 0.4 MP (per Germer 2020) — unusable un-windowed in browser | Too slow globally; usable only on tiny ROI |
| **KNN Matting** (Chen et al. 2012) | Non-local `K`-NN affinities in `(R,G,B,x,y)` space; sparse solve | Disconnected holes (tree branches, lace, net) **given a clean trimap** | Sparse solve memory/time on megapixel images; needs strong trimap | Slow globally |
| **Shared Matting** (Gastal & Oliveira 2010) | Gather/share best `(F, B)` sample pairs around unknown trimap pixels | Fast local sub-pixel hair refinement from an existing mask/trimap | Fails with noisy trimaps or weak FG/BG contrast; single-pair selection causes speckle (needs smoothing!) | **~25–150 ms** (unknown band only) |
| **Poisson Matting** (Sun et al. 2004) | Solves `Δα = div(∇I / (F − B))` inside unknown band | Smooth low-noise backgrounds where `F` and `B` vary slowly | Breaks on busy/textured backgrounds or when `F ≈ B` (division explosion); **cannot** omit `(F − B)`! | **~20–60 ms** (SOR, unknown band only) |
| **Fast Guided Filter** (He & Sun 2015) | Local linear model `q = a·I + b` at `1/s` res, applied at full res | **Gold-standard mask-edge snapper** for any coarse mask (0 MB or tiny neural!) | Cannot invent missing semantics (won't fix a wrong limb or missing backpack) | **~10–25 ms** (`s=4`, RGB 3×3) |
| **Multi-Level Foreground Estimation** (Germer et al. 2020) | Coarse-to-fine pyramid solving `(F, B)` 2×2 system per pixel from `(I, α)` | **Massive visual upgrade on ALL tiers!** Erases white/green/colored edge halos around hair & glass | Does not alter `α` itself — garbage `α` still looks wrong, just halo-free | **~25–70 ms** (full pyramid, WASM) |

### 2.2 When Each Tier Wins (Zero-Hype Verdict)

| Scenario | Winner | Why |
| --- | --- | --- |
| Logo / icon / sticker / screenshot on solid BG | **Tier 0 Classic (0 MB)** | **Beats AI!** Zero hallucinated softness, razor-sharp 1-px anti-aliasing, instant 20 ms, zero download. |
| Product on white/uniform studio sweep | **Tier 0 Classic (0 MB)** (+ auto-fallback prompt) | Crisp box edges, handles contact shadows via LAB threshold; fails only if product is pure white on white. |
| Green/blue screen portrait or object | **Tier 0 Chroma-Key (0 MB)** | Instant spill-suppressed cutout; often cleaner than general saliency nets. |
| Headshot / selfie / passport portrait (busy BG) | **Tier 1 `MODNet` INT8 (6.6 MB)** + Stage-2 WASM | Purpose-built trimap-free portrait matte, **6× smaller** than `@imgly`'s `isnet_quint8`, great hair edges. |
| Quick general object on mobile / slow network | **Tier 1 `u2netp` (4.6 MB)** + Stage-2 WASM | Tiny 4.6 MB download; Color Guided Filter + Germer 2020 recovers crisp borders from 320×320 coarse mask (misses very intricate thin gaps like bicycle spokes). |
| Complex hair, pet fur, bicycle spokes, glass, busy multi-object scenes | **Tier 2 `BiRefNet_lite` WebGPU (108.5 MiB)** + Stage-2 WASM | **Dramatically beats** `IS-Net` (−36% MAE on DIS5K!) and runs ~0.16–0.8 s on WebGPU with zero server cost. |
| "Wrong object picked" / two people side by side / keep just the cup | **Interactive Magic Wand (0 MB)** or **`SlimSAM` INT8 (13.8 MB)** | One tap solves semantic ambiguity that *no* automatic saliency model can guess reliably. |

**Bottom line answer to the user:** Yes — you do **not** need huge 170–1,000 MB models for everyday studio cutouts. Pairing **0-MB Classical Solid-BG/Chroma/GrabCut** + **4.6–6.6 MB tiny neural (`u2netp` / `MODNet`)** with **PicEdit's upgraded Rust/WASM Guided Filter + Germer 2020 Foreground Color Recovery** handles ~85–90% of real user images instantaneously and at studio grade. Reserve **`BiRefNet_lite-ONNX-webgpu` (108.5 MiB, MIT)** strictly as an opt-in **Studio HD** download cached in IndexedDB/Cache API for complex hair, fur, and intricate cutouts.

---

## 3. Comprehensive Model Comparison Table

All sizes marked **`exact`** were fetched directly from Hugging Face API (`?blobs=true`) or `staticimgly.com/.../resources.json` (`1 MiB = 1,048,576 B`, `1 MB = 1,000,000 B`). Rows without direct HF blobs are marked `~est.` (secondary literature / docs).

| Model | Task | Params | FP32 | FP16 | INT8 / Q4 | Runtime Speed (WebGPU / WASM) | Hair / Edge Quality | License & Commercial Use | Source / Repo |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **Classic CV (PicEdit WASM)** | Solid-BG, chroma, logo, GrabCut hints | 0 | **0 MB** | — | — | **10–60 ms** CPU WASM | Razor-sharp on solid BG; N/A on busy BG | **Project license** (zero deps) | `wasm/post-refinement/` |
| **`u2netp`** | General salient object (320×320) | ~1.13M | **4.57 MB** *(exact)* | — | — | Fast (~100–350 ms WASM; <50 ms WebGPU) | Coarse mask; good w/ Stage-2 GF; misses fine hair | **Apache-2.0** (OK commercial) | [`edgetools/u2netp`](https://huggingface.co/edgetools/u2netp) |
| **`Silueta`** | General salient object (U²-Net pruned, 320×320) | ~11M | ~43 MB *(est., rembg)* | — | — | Medium (~300–900 ms WASM) | Slightly better than `u2netp`, worse than `MODNet`/`BiRefNet_lite` | **Apache-2.0** (OK commercial) | `rembg` release asset |
| **`IS-Net` (`@imgly` current)** | General DIS (1024×1024) | ~44M | **167.99 MiB** *(exact `isnet`)* | **84.07 MiB** *(exact `isnet_fp16`)* | **42.29 MiB** *(exact `isnet_quint8`)* | Slow WASM (2–8 s); ~0.5–1.5 s WebGPU | Good objects; weaker thin hair (`DIS-TE MAE=.070`) | **AGPL-3.0** (`@imgly` & `onnx-community/ISNet-ONNX`)! | `staticimgly.com/.../1.7.0` / [`ISNet-ONNX`](https://huggingface.co/onnx-community/ISNet-ONNX) |
| **`MODNet`** | Portrait matting, trimap-free (512×512) | **~6.49M** | **25.89 MB** *(exact)* | **12.98 MB** *(exact)* | **6.63 MB** *(exact `quantized`/`uint8`)* | Very fast (~200–600 ms WASM; <80 ms WebGPU) | **Excellent portrait hair**; humans only | **Apache-2.0** (OK commercial) | [`Xenova/modnet`](https://huggingface.co/Xenova/modnet) |
| **`PP-MattingV2`** | Trimap-free human matting (512×512) | ~5–15M *(est.)* | ~15–50 MB *(est.)* | ~10–25 MB *(est.)* | — | Fast (30+ FPS GPU @ 512px) | Strong portrait hair; Paddle→ONNX quirk risk | **Apache-2.0** (OK commercial) | `PaddlePaddle/PaddleSeg` |
| **`PP-LiteSeg`** | Semantic segmentation (Cityscapes) | ~4–14M *(est.)* | ~5–16 MB *(est.)* | — | — | Very fast | Hard class boundaries — **not** matting quality | **Apache-2.0** (OK commercial) | `arXiv:2204.02681` |
| **MediaPipe Selfie Segmenter** | Real-time webcam portrait (256×256 / 144×256) | <0.2M | ~0.25–0.6 MB *(est.)* | ~0.25 MB *(est.)* | ~0.22 MB *(est.)* | Instant (<20 ms WASM) | Soft/blobby hair; **video-call grade, not studio** | **Apache-2.0** (OK commercial) | [AI Edge Docs](https://ai.google.dev/edge/mediapipe/solutions/vision/image_segmenter) |
| **MediaPipe Interactive Segmenter** | Click/scribble object ("MagicTouch", 768×768) | — | — | — | ~30.5 MB `.task` *(est.: 28.3+2.3)* | Fast per click after encode | Good interactive object mask; needs Stage-2 matting | **Apache-2.0** (OK commercial) | [AI Edge Docs](https://ai.google.dev/edge/mediapipe/solutions/vision/interactive_segmenter) |
| **`RMBG-1.4`** | General BG removal (IS-Net arch, 1024×1024) | ~44M | **176.15 MB** *(exact)* | **88.22 MB** *(exact)* | **44.40 MB** *(exact)* | Same as IS-Net | Better e-commerce/stock than raw DIS IS-Net | **NON-COMMERCIAL** (`bria-rmbg-1.4`, gated!) | [`briaai/RMBG-1.4`](https://huggingface.co/briaai/RMBG-1.4) |
| **`RMBG-2.0`** | General BG removal (BiRefNet arch, 1024×1024) | ~220M | **1,024.33 MB** *(exact)* | **513.58 MB** *(exact)* | **366.09 MB INT8 / 233.82 MB Q4F16** *(exact)* | Heavy WebGPU; OOM risk on mobile | Top-tier SOTA hair & glass | **NON-COMMERCIAL** (`bria-rmbg-2.0` / CC BY-NC, gated!) | [`briaai/RMBG-2.0`](https://huggingface.co/briaai/RMBG-2.0) |
| **`BiRefNet-lite` (WebGPU rewritten)** | High-res DIS / general (1024×1024) | **~44.4M** | **224.01 MB** *(exact stock)* | **113.78 MB** *(exact rewritten)* | *(avoid INT8 — DeformConv)* | **~0.16 s** WebGPU (RTX 5070 Ti); ~2.9 s fast CPU | **Huge leap over IS-Net** (`MAE .041–.045` vs `.070`) | **MIT** (OK commercial) | [`BiRefNet_lite-ONNX-webgpu`](https://huggingface.co/jessolmstead/BiRefNet_lite-ONNX-webgpu) |
| **`BiRefNet` (Full Swin-L)** | High-res DIS / general (1024×1024) | ~220M | **972.67 MB** *(exact)* | **489.67 MB** *(exact)* | — | Heavy WebGPU (~0.5–1.5 s desktop GPU); **too big for default web** | Near-ceiling quality (`MAE .035`, `HCEγ 916`) | **MIT** (OK commercial) | [`onnx-community/BiRefNet-ONNX`](https://huggingface.co/onnx-community/BiRefNet-ONNX) |
| **`BiRefNet-HR` / `BiRefNet-V2`** | 2K DIS / DINOv3-L (2026) | ~35M–300M+ | *(401 gated / private)* | — | — | Too VRAM-heavy for browser WebGPU today | Current academic SOTA across 13 benchmarks | **MIT + DINOv3 license** (no military) | [`arXiv:2611.11272`](https://arxiv.org/abs/2611.11272) |
| **`BEN2_Base`** | Confidence-Guided Matting DIS | **~94.6M** | ~380 MB safetensors *(exact)* | **219.12 MB** *(exact)* / **222.93 MB** `BEN2_Base.onnx` | — | Medium-heavy WebGPU | Excellent hair & 4K objects (trained on DIS5K+22K) | **MIT** (OK commercial) | [`onnx-community/BEN2-ONNX`](https://huggingface.co/onnx-community/BEN2-ONNX) |
| **`InSPyReNet`** | Pyramid SOD (Swin-B) | ~90M *(est.)* | ~170–250 MB *(est.)* | — | — | Heavy on WASM | Good edges; superseded by `BiRefNet_lite` | **MIT** | `plemeri/InSPyReNet` |
| **`ViTMatte-small`** | **Trimap-only** alpha mattor | ~25M *(est.)* | **103.89 MB** *(exact)* | — | **27.50 MB** *(exact `quantized`)* | Medium (runs *after* Tier 1 generates trimap!) | **Exceptional** translucent hair/glass/fur | **MIT code** *(HF card license unstated; check Composition-1k weights!)* | [`Xenova/vitmatte-small-composition-1k`](https://huggingface.co/Xenova/vitmatte-small-composition-1k) |
| **`SlimSAM-77-uniform`** | Interactive click/box encoder+decoder | ~9.8M | **39.83 MB** *(exact: 23.28+16.56)* | **20.72 MB** *(exact: 12.17+8.55)* | **13.79 MB** *(exact: 8.88+4.90)* | Fast per-click decoder after 1× encode | Crisp object mask; pair w/ Stage-2 matting | **Apache-2.0** (OK commercial) | [`Xenova/slimsam-77-uniform`](https://huggingface.co/Xenova/slimsam-77-uniform) |
| **`MobileSAM`** | Interactive click/box encoder+decoder | ~9.66M | ~50 MB *(est.: ~26.6+23.7)* | — | — | 8 ms GPU enc + 4 ms dec (`arXiv:2306.14289`) | On par w/ SAM ViT-H; no Xenova web export needed vs SlimSAM | **Apache-2.0** | `arXiv:2306.14289` |
| **`EdgeTAM`** | On-device video tracking (SAM 2) | — | ~41–50 MB *(est.)* | — | — | 16 FPS iPhone 15 Pro Max | Overkill for static images; keep on radar for video | **Apache-2.0** | `arXiv:2501.07256` |

### 3.1 Image Upscaler Synergy (`Xenova/swin2SR-*` Exact Sizes)

Because the user kept `@huggingface/transformers` pending BG remover + upscaler improvements, here are the verified ONNX sizes for the planned `/img-upscaler` advertised in `src/app/_data/landing.tsx:96`:

| Model | FP32 | FP16 | INT8 / UINT8 | Q4F16 | License |
| --- | --- | --- | --- | --- | --- |
| `Xenova/swin2SR-classical-sr-x2-64` | **54.43 MB** | **32.43 MB** | **21.47 / 19.03 MB** | **15.61 MB** | **Apache-2.0** |
| `Xenova/swin2SR-realworld-sr-x4-64-bsrgan-psnr` | **52.77 MB** | **32.36 MB** | **21.44 / 19.00 MB** | **15.54 MB** | *Unstated on HF card — verify upstream `caidas` card!* |

Both models run directly on the **exact same `onnxruntime-web` session** (with tiled overlapping inference for images >256–512 px to avoid WebGPU OOM) — no `@huggingface/transformers` wrapper required!

> **Note on `RMBG-3.0`:** `briaai/RMBG-1.4`'s README references a newer `briaai/RMBG-3.0` (built on FIBO 2.0). BRIA's licensing model has historically been non-commercial/gated — do not adopt without explicit commercial license clearance.

---

## 4. Audit of Existing Code & Concrete Rust/WASM Upgrades

Every issue below was verified directly by reading the files on disk.

### 4.1 Frontend / Pipeline Audit (`src/bg-remover/`)

| Severity | Location | Finding | Fix |
| --- | --- | --- | --- |
| **CRITICAL** | `src/bg-remover/types/index.ts:84-91` | `MODEL_INFO` displays `~20MB / ~40MB / ~80MB`; actual `resources.json` downloads are **42.29 / 84.07 / 167.99 MiB** (+ 11.27 or 21.95 MiB ORT WASM). | Replace with exact byte sizes read from a central `MODEL_REGISTRY` manifest + show cached badge. |
| **CRITICAL** | `src/bg-remover/hooks/useBackgroundRemoval.ts:95` | Runs bilateral denoise + CLAHE + unsharp mask **unconditionally before every AI inference**. Neural nets (`MODNet`, `IS-Net`, `BiRefNet`) were trained on natural un-CLAHE'd images — contrast warping shifts feature distributions, washes out hair/skin contrast, and wastes CPU time. | **Disable pre-refinement by default for Neural modes!** Offer it strictly as an opt-in "Low-light Boost" toggle (or only before Tier-0 Classic flood-fill when JPEG artifacts/noise are high). |
| **HIGH** | `src/bg-remover/hooks/useBackgroundRemoval.ts:294-306` | On dimension mismatch, **downsizes `originalData` to `maskData`** instead of upsampling `maskData` to full original resolution — silently destroying 4K sharpness! | Always upsample the low-res alpha matte (bilinear/bicubic) to `(originalWidth, originalHeight)` and guide/decontaminate at **full native resolution** (or capped working res on mobile). |
| **HIGH** | `src/bg-remover/lib/modelCache.ts:198,430-453` | Monkey-patches `globalThis.fetch` because `@imgly` dropped `customFetch`. Also `getSize()` calls `store.getAll()`, loading hundreds of MB of `ArrayBuffer`s into JS heap (matches `04-production-engineering.md` finding!). | Remove `globalThis.fetch` interceptor once on direct `onnxruntime-web`. Use **Cache API** (`caches.open('picedit-models-v1')`) or IndexedDB with a separate `model_meta` store (zero-RAM `getSize()`, LRU eviction, quota check, SHA-256 verification). |
| **MEDIUM** | `src/bg-remover/hooks/useBackgroundRemoval.ts:46-52` | `isModelCached()` always returns `false`; `preloadModel()` is a stub returning `true`. | Wire to real `modelRegistry.isCached(tierId)` + optional hover/idle preload. |
| **MEDIUM** | `src/bg-remover/server/` + `public/wasm/server/` (84 KB) | Dead/unused because `@imgly` removed `customFetch` (matches `03-repo-tooling-structure.md`). | Delete when removing `@imgly/background-removal`. |
| **MEDIUM** | `src/app/bg-remover/page.tsx:238` + `EditorToolbar.tsx` | Grid typo `lg:grid-cols-[1fr,340px]` (comma instead of `_`, Tailwind v4 bug) + `text-white/40` AA contrast failures (documented in `01-ui-ux-and-converter.md`). | Fix alongside UI updates; add `ShareButton` + export prefs parity. |
| **LOW** | `src/bg-remover/lib/imageUtils.ts:174-201` | `downloadImage` embeds PNG metadata via `btoa(String.fromCharCode(...))` loop (slow on large PNGs) and uses `toDataURL` instead of `toBlob`. | Switch to `canvas.toBlob` + chunked/typed-array handling (or omit base64 round-trip for previews via Object URLs). |

### 4.2 Rust/WASM Audit (`wasm/pre-refinement/` & `wasm/post-refinement/`)

Current WASM bundle sizes are impressively tiny: `pre-refinement` **40 KB**, `post-refinement` **56 KB**. However, several **algorithmic bugs in `post-refinement`** actively *degrade* cutouts today:

| Severity | File & Line | Bug / Limitation | Impact |
| --- | --- | --- | --- |
| **CRITICAL** | `wasm/post-refinement/src/lib.rs:88-91` | `let mut output = original_rgba.to_vec();` — **zero foreground color decontamination / spill removal!** | White, blue, or green backdrop color bleeds through every semi-transparent hair/fur/glass pixel (`I = αF + (1−α)B`). This is the #1 visual defect separating amateur cutouts from studio cutouts! |
| **CRITICAL** | `wasm/post-refinement/src/poisson.rs:24-25, 53` | Sets `target_lap = Δ(guide)` and updates `gs_update = avg + 0.3 * target_lap`. **Adds the raw unsigned image luminance Laplacian directly into alpha!** True Poisson matting (Sun 2004) requires `∇α ≈ ∇I / (F − B)` (signed, normalized by FG/BG contrast). | Textures (sweater weave, hair highlights, freckles, film grain) inject bogus positive/negative alpha spikes; `ω=1.5` with only 3 iterations causes ringing at textured edges. |
| **CRITICAL** | `wasm/post-refinement/src/edge_refine.rs:86-90` | Pushes transition alpha (`0.05 < α < 0.95`) **toward 0 or 1** at high-gradient edges (`a > 0.5 → +0.5·strength·(1−a)`, else `→ ×(1−0.5·strength)`). | **Destroys soft sub-pixel alpha mattes** on hair strands, fur, feathers, and translucent glass — creates jagged stair-stepped fringes! Only appropriate as an *opt-in* "Crisp Hard-Edge / Logo" mode. |
| **HIGH** | `wasm/post-refinement/src/fast_guided_filter.rs:44-53` | Uses **grayscale BT.709 luminance** scalar guide instead of **3-channel RGB color guided filter** (He et al. 2013/2015, 3×3 covariance matrix `Σ_k + εI`). | When FG and BG share similar brightness but differ in hue (e.g., auburn hair on green foliage, blue denim on gray concrete), alpha bleeds directly across the boundary! |
| **HIGH** | `wasm/post-refinement/src/trimap.rs:12` + `lib.rs:56` | Fixed `radius = 5` pixels regardless of image dimensions. | Too narrow on 4000×3000 photos (0.12% of width — misses wide hair halos), way too wide on 400×400 thumbnails (1.25% — erodes whole objects!). |
| **HIGH** | `wasm/post-refinement/src/shared_matting.rs:24-138` | Precomputes 51×51 spiral (`2,600` offsets) per call, picks a **single** `(F, B)` pair minimizing `err + 0.01·(d²_f + d²_b)` with zero spatial smoothing, and throws away `F`! | Speckled alpha noise inside hair bands; slow when unknown band is thick on 4K images; misses color decontamination entirely. |
| **HIGH** | `wasm/post-refinement/src/lib.rs:81-83` + `blur.rs` | Runs `box_blur_separable` across the **entire** alpha matte including crisp object boundaries & solid interiors! | Softens logos, products, corners, and thin text — feathering should apply **only inside the unknown transition band** (and default to `0` or `1` px anti-alias, not `2` px global blur!). |
| **MEDIUM** | `wasm/pre-refinement/src/sharpen.rs:103` | `((new_lum as u32) << 16) / (old_lum as u32).max(1)` truncates `new_lum` & `old_lum` to integer *before* dividing. | Stair-step posterization / banding in dark shadow tones (`old_lum = 2 → 3` jumps 50%!). Use `f32` ratio directly. |

### 4.3 Concrete Rust/WASM Upgrade Specs

Replace the harmful stages with a **correct, physics-based, opt-in pipeline** (`wasm/post-refinement/`, keeping WASM size under **~85–110 KB** total):

1. **Resolution-Scaled Trimap (`trimap.rs`):**
   - `radius = ((min(w, h) as f32 * 0.008).round() as usize).clamp(3, 24)` (e.g. `3 px` @ 400px, `9 px` @ 1080px, `24 px` @ 3000px+).
   - Support **user stroke overrides** (`lock_fg` / `lock_bg` byte mask from Keep/Erase brush) so strokes pin `trimap = 255` or `0` permanently!
2. **RGB 3×3 Color Fast Guided Filter (`color_guided_filter.rs`):**
   - Upgrade from scalar `guide` to RGB `(r, g, b)` at subsample `s = 4` (or `s = 2` for images < 800 px).
   - Store 6 unique entries of symmetric 3×3 covariance `Σ = E[IIᵀ] − μμᵀ + εI` + 3 entries of `cov(I, α)`.
   - Closed-form 3×3 adjugate inverse (zero heap alloc per pixel, SIMD-friendly!). Apply `q = ā_r·R + ā_g·G + ā_b·B + b̄` at **full native resolution**.
   - **Adaptive:** Only run when `mode == 'soft'` or `'neural'`; skip/reduce `r` on `'logo'` mode.
3. **Remove Broken `poisson.rs` & Global `edge_refine.rs` from Default Path:**
   - Move `edge_refine_scharr` behind explicit **"Hard Edge / Logo" preset** (never default on portraits/fur!).
   - Replace `poisson.rs` with optional **Matte Choke/Expand** (signed Euclidean/BFS morphological shift `−5..+5 px`) + **unknown-band-only feather** (`0..5 px` Gaussian-approximated 2-pass box blur).
4. **NEW — Germer et al. (2020) Multi-Level Foreground Estimation (`decontaminate.rs`) — THE #1 visual upgrade:**
   ```rust
   // Exact Algorithm 1 from arXiv:2006.14970 (Germer et al., 2020)
   // Inputs: full-res RGB image I in [0,1], refined alpha matte α in [0,1]
   // Hyperparams: omega = 0.1, eps_r = 5e-3 (user-tunable strength blends F with original I!)
   // Levels: nl = ceil(log2(max(w, h))); small (<=32x32): 10 iters, larger: 2 iters
   // Per pixel i = (x,y), 4- or 8-neighbor j:
   //   a00 = α_i * α_i + sum_j (eps_r + omega * |α_i - α_j|)
   //   a01 = α_i * (1.0 - α_i)
   //   a11 = (1.0 - α_i) * (1.0 - α_i) + sum_j (eps_r + omega * |α_i - α_j|)
   //   inv_det = 1.0 / (a00 * a11 - a01 * a01)
   //   for c in 0..3:
   //     b0 = α_i * I_c + sum_j w_j * F_neighbor_c
   //     b1 = (1.0 - α_i) * I_c + sum_j w_j * B_neighbor_c
   //     F_c = (( a11 * b0 - a01 * b1) * inv_det).clamp(0.0, 1.0)
   //     B_c = ((-a01 * b0 + a00 * b1) * inv_det).clamp(0.0, 1.0)
   // Fast path: for pixels where α_i >= 0.995, output F = I directly!
   // Blend slider: out_rgb = lerp(I, F, decontamination_strength) (default 0.85–1.0 on hair/soft modes).
   ```
   - Complexity: `O(N)` total across the geometric pyramid (`1 + 1/4 + 1/16 + ... ≈ 1.33×` single level!). Expected WASM latency: **~25–70 ms** on 1080p!
   - Optional **fast Chroma Despill** pass (1 ms) when Tier-0 detects green/blue screen key color: clamps excess screen channel to `max(other_1, other_2)` inside transition band.
5. **NEW — Tier-0 Classic Engine (`classic_cutout.rs`, 0 MB):**
   - **Auto-detect solid backdrop score** on upload (~3 ms on 256×256 thumbnail!): sample 4-px frame border in CIELAB, compute median color `B₀` and MAD/IQR color spread `σ_b` plus connected-component border coverage.
     - If `σ_b < 6 ΔE` (uniform white/black/solid color or chroma screen) → show instant badge **"Solid backdrop detected — Instant 0 MB cutout ready!"** and run Tier 0 automatically in <30 ms!
   - **Border-Prior LAB ΔE Flood-Fill + Soft Alpha Ramp:** BFS from all border pixels within `tolerance` (user slider `5..60 ΔE`); compute smooth ramp between `[t_low, t_high]` for anti-aliased edges; optional "Remove interior holes" toggle (for O, A, P, R letters & handle loops!).
   - **Color Decontamination for solid `B₀`:** Exact algebraic un-premultiply for known background color `B₀`! Given `α` from distance to `B₀`: `F = clamp((C − (1 − α)·B₀) / max(α, 0.05), 0, 1)` — **perfect** for crisp white-background logos and product shots!
   - **Magic Wand Tap-to-Erase/Keep:** Tolerance-based LAB flood-fill from click `(x, y)` (contiguous or global color).
   - **Optional Lightweight GrabCut (Box/Scribble Hints):** Run GMM (K=5 FG + K=5 BG) + push-relabel/Boykov-Kolmogorov min-cut on a capped `512px` working grid when user draws a rough rectangle or FG/BG scribbles — zero neural download, then upsample & run Color Guided Filter + Germer 2020 at full res!
6. **Upgrade `shared_matting.rs` (Optional Quality Pass):** Keep only behind a `"Hair Detail+"` toggle when `Tier 1 (u2netp)` is active; replace single-best pair with top-3 confidence-weighted average + reduce `max_search` spiral dynamically or use jump-flooding / BFS nearest FG/BG (`O(N)` instead of `2,600` checks per pixel!).

---

## 5. Hybrid 3-Tier Architecture, Caching & Runtime Strategy

### 5.1 System Architecture Diagram

```mermaid
flowchart TD
    IN["User Drops Image"] --> ANALYZE["Fast Thumbnail Analyzer (WASM, ~3 ms, 256px)"]
    ANALYZE -->|"Uniform border (LAB spread < 6 dE) or Chroma Key"| T0["Tier 0: Instant Classic CV (0 MB, 15-60 ms)"]
    ANALYZE -->|"Complex / Busy BG"| PICK{"Smart Tier Router (User Mode / WebGPU Check)"}

    PICK -->|"Portrait / Auto-Face"| T1P["Tier 1a: MODNet INT8 (6.6 MB, Apache-2.0)"]
    PICK -->|"General Fast / Mobile"| T1G["Tier 1b: u2netp (4.6 MB, Apache-2.0)"]
    PICK -->|"Studio HD (opt-in, WebGPU)"| T2["Tier 2: BiRefNet_lite WebGPU FP16 (108.5 MiB, MIT)"]

    CLICK["User Click / Box Hint"] -->|"0 MB default"| MW["Magic Wand / GrabCut (WASM)"]
    CLICK -->|"Smart Object (opt-in)"| SAM["SlimSAM-77 INT8 (13.8 MB, Apache-2.0)"]

    T0 --> REFINE
    T1P --> UPSAMPLE["Bilinear Upsample Alpha to Full Native Res"]
    T1G --> UPSAMPLE
    T2 --> UPSAMPLE
    MW --> REFINE
    SAM --> UPSAMPLE
    UPSAMPLE --> REFINE["Stage 2: Rust/WASM Physics Refiner (~50-120 ms)"]

    subgraph STAGE2 ["Stage 2: WASM Physics Refiner"]
        TRIMAP["Res-Scaled Trimap + User Stroke Locks"] --> CGF["RGB 3x3 Fast Guided Filter (s=4)"]
        CGF --> CHOKE["Optional Band-Only Choke / Feather"]
        CHOKE --> DECONTAM["Germer 2020 Multi-Level FG Estimation"]
    end

    REFINE --> STAGE2
    STAGE2 --> STAGE3["Stage 3: Interactive Touch-Up & Studio Export (Brush, Presets, Shadow, Outline, Share)"]
```

### 5.2 Solving the 536 MB `onnxruntime-node` Bloat: `onnxruntime-web` Direct vs `@huggingface/transformers`

**Exact root cause verified from `bun.lock` & `du -sh`:**
- `@huggingface/transformers@3.8.1` declares `onnxruntime-node@1.21.0` (**536 MB**), `onnxruntime-web@1.22.0-dev.20250409-89f8206ba4`, and `sharp@0.34.5` as **hard `dependencies`** (not `optionalDependencies`). PicEdit uses `output: 'export'` (100% static browser app — **no Node runtime exists**).
- `@imgly/background-removal@1.7.0` (**AGPL-3.0**, **95 MB** unpacked) pulls a **second, nested** `onnxruntime-web@1.21.0`.
- Total wasted `node_modules` weight: **>630 MB** + duplicate ORT-Web runtime + AGPL-3.0 contamination + unused `@huggingface/transformers` (**0 imports in `src/`!**).

**Recommended Decision: Use `onnxruntime-web` directly (MIT) — REMOVE both `@imgly/background-removal` and `@huggingface/transformers`!**

| Criterion | Keep `@huggingface/transformers` + `@imgly` | **`onnxruntime-web` Direct (Recommended)** |
| --- | --- | --- |
| `node_modules` bloat | `onnxruntime-node` (536 MB) + `sharp` + `@huggingface` (49 MB) + `@imgly` (95 MB) + 2× `ort-web` (**>680 MB**) | Single `onnxruntime-web` (**~92 MB** in `node_modules`, **0 MB** `onnxruntime-node`, **0 MB** `sharp`!) |
| License | **AGPL-3.0** (`@imgly`) + mixed | **MIT** (`onnxruntime-web`) + **MIT / Apache-2.0** weights only |
| Runtime code in browser | Heavy HF tokenizer/pipeline JS + `@imgly` wrapper | `ort.wasm.min.mjs` (**47 KB**) or `ort.webgpu.min.mjs` (**347 KB**) lazy-imported! |
| `BiRefNet_lite-ONNX-webgpu` | Works awkwardly (HF expects `onnx/model_fp16.onnx`) | Native 1-call `InferenceSession.create(buf, { executionProviders: ['webgpu'] })` |
| `u2netp` / `MODNet` / `SlimSAM` | Needs HF `AutoProcessor` quirks (`u2netp` letterbox bug warned on card!) | Clean ~40-line typed tensor prep matching exact rembg/MODNet contract |
| Future `/img-upscaler` (`Swin2SR`) | Easy wrapper, huge dep cost | **Same shared `onnxruntime-web` session!** ~60 lines TS tiling helper runs `swin2SR-classical-sr-x2-64` FP16/q4f16 directly |
| Custom model caching & progress | Global `globalThis.fetch` hack required for `@imgly` | Full control: `ReadableStream` byte progress + cancel `AbortController` + SHA-256 verify + Cache API! |

*(Escape hatch: if a future feature genuinely demands a complex HF LLM/VLM tokenizer, re-add `@huggingface/transformers` with Bun/npm `overrides: { "onnxruntime-node": "npm:empty-npm-package@1.0.0", "sharp": "npm:empty-npm-package@1.0.0" }` — not needed for vision matting or Swin2SR.)*

### 5.3 Model Hosting, Caching, Lazy-Loading & COOP/COEP Matrix

- **Lazy-loading:** Never import `onnxruntime-web` on page load or during Tier-0 Classic cutouts. Dynamically `import('onnxruntime-web/webgpu')` or `import('onnxruntime-web/wasm')` inside a dedicated **Inference Web Worker** only when Tier 1 or Tier 2 is triggered.
- **CDN / Origin:** Fetch models on-demand from pinned Hugging Face commit SHAs (immutable URLs + CORS `*` supported) or self-hosted R2/CDN mirror if bandwidth/reliability ever requires it. **Never commit `.onnx` weights to git or `public/`.**
- **Exact `.wasm` hosting:** Copy only the two ORT runtime binaries needed (`ort-wasm-simd-threaded.wasm` **11.27 MiB** + `ort-wasm-simd-threaded.jsep.wasm` **21.95 MiB**) to CDN or R2 (note: GitHub Pages has soft repo/deploy limits; **jsDelivr pinned to exact `onnxruntime-web` version** works with Brotli compression dropping transfer size to **~3.5–7 MB**!).
- **COOP/COEP safety (dual-host GitHub Pages + Vercel):**
  - On **GitHub Pages** (no custom headers → `self.crossOriginIsolated === false`), `SharedArrayBuffer` is unavailable. Detect `crossOriginIsolated`: set `ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(navigator.hardwareConcurrency || 2, 4) : 1`.
  - On **Vercel** (headers configured per `04-production-engineering.md`), threaded SIMD activates automatically!
  - **WebGPU works WITHOUT `SharedArrayBuffer`**, so Studio HD `BiRefNet_lite` runs at full GPU speed on *both* hosts!
- **Cache API + `model_meta` IndexedDB Pattern:**
  - Store binary blobs in Cache API (`caches.open('picedit-models-v1')`) — streams straight to disk without blocking JS heap and exposes zero-copy `response.arrayBuffer()` — OR IndexedDB with a separate lightweight `model_meta` store (key, bytes, sha256, version, lastUsedAt) so `getCacheUsage()` **never** calls `getAll()` on blobs!
  - Verify SHA-256 via `crypto.subtle.digest('SHA-256', buf)` on first download before committing to cache (instant integrity guarantee against truncated mobile downloads).
  - Add **"Storage & Models" popover** showing exact size, cached checkmark, preload, and 1-click delete per model (replacing the broken `isModelCached` stub).
  - Detect WebGPU safely (`navigator.gpu?.requestAdapter()` + `adapter.limits.maxStorageBufferBindingSize`) and fall back gracefully to Tier 1 `MODNet`/`u2netp` WASM if `BiRefNet_lite` fails or hits OOM (never crash the tab!).
- **Mobile Memory Guard:** Cap working input canvas for Stage 2 WASM (`maxSide = 4096` desktop, `2048` mobile / `<4 GB` `deviceMemory`) and explicitly dispose ORT `Tensor`s (`tensor.dispose()`) and `ImageBitmap`s (`bmp.close()`) after every run.

---

## 6. Interactive Refinement UX & Studio Presets

Preserve PicEdit's zero-clutter dark studio aesthetic (aligned with `01-ui-ux-and-converter.md`: fix `lg:grid-cols-[1fr_340px]`, replace `text-white/40` with AA `--text-muted: #8b8a99`, add `ShareButton` parity, persist export prefs).

### 6.1 Mode Picker (Replaces Current `Fast / Balanced / Precise` Lies)

```text
[ Instant · 0 MB ]  [ Fast AI · 5–7 MB ]  [ Studio HD · 109 MB* ]
  Solid/Logo/Chroma   Portrait | Object     WebGPU · Cached badge
```
- **Auto-recommendation banner** on upload (non-blocking): if analyzer detects uniform border → pre-select **Instant · 0 MB** (`"White backdrop detected — done in 24 ms!"`) with 1-click `"Try AI instead"` link; if portrait detected (optional fast aspect/center heuristic or Tier 2 of Resizer's tiny YuNet face detector!) → highlight **Fast AI · Portrait (`MODNet`, 6.6 MB)**.
- Show **exact download MB + cached dot** (e.g., `✓ Cached` or `↓ 6.6 MB one-time`) on every AI option.

### 6.2 Stage 3 Touch-Up Tools (Non-Destructive Mask Layer!)

Store `baseAlpha: Uint8Array` separately from `userStrokeDelta: Int8Array` (or packed brush override canvas: `0 = neutral, +1..+127 = force keep, -1..-127 = force erase`) so **every slider re-runs Stage-2 WASM cleanly without destructive degradation!**

1. **Keep / Erase Brush:** Adjustable radius (`4–120 px`), hardness/softness, opacity, **Undo / Redo** stack (last 30 strokes, delta-compressed bounding rects — tiny RAM!), pinch-zoom & pan on canvas (upgrade `CompareSlider.tsx` with toggleable *Split / Result / Mask Overlay [ruby red 40%]* view modes).
2. **1-Tap Magic Select:**
   - Default (0 MB): **LAB Magic Wand** (contiguous flood-fill or global color remove, live tolerance slider `5–50 ΔE`).
   - Opt-in (`13.8 MB`, cached): **Smart Tap (`SlimSAM-77` INT8)** — single encoder run on image open (~1×), then instant `<50 ms` positive/negative point prompts (`Left-click = Keep`, `Alt/Erase-mode click = Exclude`)!
3. **Edge Tuning Sliders (Live WASM Preview on Crop/Display Res → Full Res on Export):**
   - **Edge Smooth** (`0–5 px`, unknown-band only — never blurs crisp interiors!)
   - **Expand / Contract (Choke)** (`−5 to +5 px` — kills stubborn 1-px bright rim!)
   - **Color Decontamination** (`0–100%`, default `85%` on AI/hair modes — drives Germer 2020 blend!)
   - **Hard Edge / Logo Mode** toggle (switches in Scharr snap + disables soft blur)
4. **Studio Background & Finish Presets** (extends `BackgroundTab.tsx` / `EditorToolbar.tsx`):
   - **Transparent** (checkerboard, plus black/white/red **halo-check preview toggles**!)
   - **Passport / ID Presets:** Pure White `#FFFFFF` (US/India/Schengen), Light Blue `#4DA6FF` / `#E3F2FD` (common visa/ID specs), Light Gray `#E5E7EB`, Crimson `#D32F2F` (cross-links directly to `/img-resizer` ID presets!)
   - **E-Commerce Product Studio:** Off-white `#F7F7F8`, soft radial studio gradient, **Ground Contact Shadow** (auto elliptical soft shadow at mask bottom!) + **Drop Shadow** (offset X/Y, blur, opacity)
   - **Sticker / Creator Cutout:** **Outline Stroke** (`2–24 px` white/custom color via BFS distance transform — 10 lines in WASM!)
   - **Blur Original** (existing) + **Custom Background Image** (re-enable the hidden `image` option already built in `BackgroundTab.tsx` but omitted from `EditorToolbar.tsx:19-23`!)

---

## 7. Phased Implementation Plan & Module Map

### 7.1 Target File Structure (Aligned with `03-repo-tooling-structure.md`)

```text
wasm/post-refinement/src/
├── lib.rs                    # Exports: analyze_backdrop, classic_cutout, post_process_v2, apply_outline, magic_wand
├── analyze.rs                # NEW: border LAB stats, chroma-key detector, solid-BG confidence score
├── classic_cutout.rs         # NEW: LAB ΔE flood-fill, soft ramp, interior-hole toggle, solid un-premultiply, despill
├── grabcut.rs                # NEW (Phase 4): lightweight GMM + grid min-cut for box/scribble hints
├── trimap.rs                 # UPGRADE: resolution-scaled radius + user stroke lock mask
├── color_guided_filter.rs    # NEW: He & Sun 2015 Fast RGB 3×3 Color Guided Filter (replaces grayscale version)
├── decontaminate.rs          # NEW: Germer et al. 2020 Multi-Level Foreground Estimation (2×2 closed-form pyramid)
├── morphology.rs             # NEW: band-only choke/expand, band-only feather, sticker outline distance field
├── edge_refine.rs            # KEEP (opt-in Hard Edge / Logo mode only)
├── shared_matting.rs         # UPGRADE (optional Hair Detail+ mode, multi-sample weighted average)
└── blur.rs                   # KEEP (called only on unknown band, never globally)
  (DELETE poisson.rs — mathematically broken unsigned ΔI update)

src/bg-remover/
├── lib/
│   ├── modelRegistry.ts      # NEW: pinned URLs, exact bytes, SHA-256, licenses, tier capabilities
│   ├── modelStore.ts         # NEW: Cache API + IndexedDB model_meta (replaces modelCache.ts fetch hack!)
│   ├── ortInference.ts       # NEW: lazy direct onnxruntime-web session (WebGPU/WASM + COOP/COEP thread guard)
│   ├── inferenceWorker.ts    # NEW: off-main-thread inference + AbortController cancel + progress stream
│   ├── imageUtils.ts         # UPGRADE: toBlob, ObjectURL previews, contact shadow, stroke, halo-check bg
│   └── maskHistory.ts        # NEW: delta-compressed brush stroke undo/redo stack
├── hooks/
│   ├── useBackgroundRemoval.ts # UPGRADE: 3-tier orchestrator (Tier 0 → 1 → 2), upsample-mask-not-downscale-orig!
│   └── useMaskEditor.ts      # NEW: brush / wand / Smart Tap state + live WASM preview debounce
└── components/
    ├── ModePicker.tsx        # NEW: Instant 0 MB / Fast AI / Studio HD + cached badge + exact MB
    ├── TouchUpCanvas.tsx     # UPGRADE over CompareSlider: Split / Result / Mask view + zoom/pan + brush cursor
    ├── EdgeRefinementPanel.tsx # NEW: Smooth, Choke, Decontaminate, Hard-Edge, Sticker Outline, Contact Shadow
    └── ModelStoragePopover.tsx # NEW: Inspect cached models, preload, 1-click delete
  (DELETE src/bg-remover/server/ and wasm/server/ + public/wasm/server/)
```

### 7.2 Rollout Phases

| Phase | Scope | Key Risk Reduced / Outcome | Effort |
| --- | --- | --- | --- |
| **Phase 0: Fix Bugs & Kill Bloat** | Delete `poisson.rs`, make `edge_refine.rs` opt-in, fix `MODEL_INFO` exact sizes, disable pre-refinement by default for AI, fix dimension-mismatch mask upsampling, fix `lg:grid-cols-[1fr_340px]` + AA contrast (`#8b8a99`) + `sharpen.rs` float fix. | Immediate visual jump on existing app with zero new deps! | 1–2 days |
| **Phase 1: Physics Refiner (WASM)** | Implement `decontaminate.rs` (Germer 2020), `color_guided_filter.rs` (RGB 3×3), resolution-scaled `trimap.rs`, band-only `morphology.rs` (choke + feather). | Eliminates white/colored halos across **all** tiers; <100 KB WASM total. | 2–3 days |
| **Phase 2: Tier-0 Classic Engine (0 MB)** | Implement `analyze.rs` + `classic_cutout.rs` (auto solid-BG detect, LAB flood-fill, chroma despill, interior-hole toggle, solid un-premultiply) + `ModePicker`. | **Instant 0-MB cutouts** for logos, stickers, screenshots & white studio products! | 2–3 days |
| **Phase 3: Replace `@imgly` & `@huggingface` → `onnxruntime-web` Direct** | Add `modelRegistry.ts`, `modelStore.ts` (SHA-256 + `model_meta`), `ortInference.ts` + worker. Wire `u2netp` (4.57 MB), `MODNet` INT8 (6.63 MB), and opt-in `BiRefNet_lite-ONNX-webgpu` (108.5 MiB). Remove `@imgly/background-removal`, `@huggingface/transformers`, `src/bg-remover/server/`, `wasm/server/`. | **Removes AGPL-3.0, removes 536 MB `onnxruntime-node`, deletes `globalThis.fetch` hack, cuts Fast AI download 8×, adds Studio HD WebGPU!** | 3–5 days |
| **Phase 4: Interactive Touch-Up & Studio Presets** | Non-destructive Keep/Erase brush + Undo/Redo, LAB Magic Wand, Halo-Check preview (black/white/red), Passport/ID colors, Contact/Drop Shadow, Sticker Outline, custom BG image re-enabled, `ShareButton` parity. | Closes gap with paid desktop editors (remove.bg / PhotoRoom UX). | 3–4 days |
| **Phase 5: Smart Tap & Optional GrabCut** | Add opt-in `SlimSAM-77` INT8 (13.79 MB, Apache-2.0) positive/negative point prompts + optional WASM box-GrabCut (0 MB) for offline interactive cutouts. | Solves multi-object & ambiguous-subject edge cases cleanly. | 3–4 days |

*(Upscaler follow-on: reuse `ortInference.ts` directly for `/img-upscaler` with tiled `Xenova/swin2SR-classical-sr-x2-64` FP16/q4f16 — zero extra runtime dependency!)*

---

## 8. Test Benchmark Suite & Acceptance Gates

Before shipping Phases 1–3, evaluate every tier against a fixed **6-category local test suite** (add 2–3 images per category, ≥1024px, including 1× 4K phone photo):

| # | Category | Ground-Truth / Test Challenge | Primary Pass Tier | Hard Acceptance Criteria |
| --- | --- | --- | --- | --- |
| 1 | **Fine Human Hair (portrait, busy BG)** | Flyaway strands over foliage/brick; inspect on `#000`, `#FFF`, `#FF0000` | Tier 1a (`MODNet`) & Tier 2 (`BiRefNet_lite`) | Zero white/bright rim halo after Germer 2020; soft semi-transparent strands preserved (no hard stair-stepping!). |
| 2 | **Glass / Translucent Bottle or Veil** | Partial opacity, specular highlights, colored liquid | Tier 2 (`BiRefNet_lite`) + Stage-2 Decontam | Preserves interior tint translucency without opaque cutout holes or milky background bleed. |
| 3 | **Product on White Studio Sweep** | Sneaker/bottle/mug on `#F5F5F5–#FFFFFF` with soft floor shadow | Tier 0 Classic (0 MB) | Completes **<60 ms**, 0 bytes downloaded, razor-clean silhouette, interior white highlights untouched (no punch-through!). |
| 4 | **Logo / Flat Vector Graphic / Sticker** | Crisp text, curved letters (`O`, `A`, `R`), 1-px anti-aliased edges | Tier 0 Classic (0 MB) + Interior Holes | Zero blurred edges; crisp un-premultiplied RGB on `#000` and `#FFF` backgrounds; clean interior hole knockout. |
| 5 | **Busy Outdoor Portrait (multi-person / similar colors)** | Red hair vs warm brick, dark jacket vs dark tree | Tier 2 (`BiRefNet_lite`) + Phase 5 Smart Tap | Color Guided Filter prevents hue-bleed across isoluminant edges; Smart Tap isolates single chosen person in ≤2 clicks. |
| 6 | **Pet Fur (cat/dog on rug or grass)** | High-frequency whiskers & tufts, matching coat/carpet hue | Tier 2 (`BiRefNet_lite`) | Individual whiskers & outer fur softness visible; Germer 2020 eliminates green grass/carpet spill along paws & tail. |

### Quantitative Metrics & Budgets

| Metric | Current (`@imgly isnet_quint8`) | Target After Plan |
| --- | --- | --- |
| Cold download — Solid-BG / Logo | **53.6–64.2 MiB** | **0 MB** |
| Cold download — Fast AI (Portrait / Object) | **53.6–64.2 MiB** *(mislabeled ~20 MB)* | **~15.9–17.9 MiB** total (`4.6–6.6 MB` model + `11.3 MiB` ORT WASM, ~3.5–5 MB Brotli!) |
| Cold download — Studio HD (opt-in) | `168 + 22 = 190 MiB` (`isnet` FP32) | **`108.5 + 22 = 130.5 MiB`** (`BiRefNet_lite` WebGPU, **−36% to −41% MAE** vs `IS-Net`!) |
| `node_modules` ORT/image bloat | **>680 MB** (`onnxruntime-node` 536 MB + dupes) | **~92 MB** (single MIT `onnxruntime-web`!) |
| License posture | **AGPL-3.0** (`@imgly`) | **100% MIT / Apache-2.0** |
| Stage-2 WASM latency (1080p) | ~80–250 ms (grayscale GF, broken Poisson, no decontam) | **≤120 ms desktop / ≤300 ms mobile** (RGB 3×3 GF + Germer 2020!) |
| Accuracy (public matting/DIS sets) | `IS-Net`: DIS-TE `MAE = .070`, `Fβω = .726` | **`BiRefNet_lite`**: DIS-TE `MAE ≈ .041–.045`, `Fβω ≈ .822–.838`; lower SAD/MSE/Grad on PPM-100 & halo-free visual check |
| Peak RAM & leak check | IDB `getAll()` spike + unrevoked buffers | Zero heap spike on cache check; 0 leaked `Tensor`/`ImageBitmap`/Object URLs across 10 consecutive runs |
| Post-refinement WASM binary | 56 KB | **≤110 KB** raw (~40–50 KB Brotli) |

---

## 9. Key Verification Notes & Open Decisions for Implementation

1. **Double-check `BiRefNet_lite` backbone variant in `jessolmstead/BiRefNet_lite-ONNX-webgpu`:** Card links `onnx-community/BiRefNet_lite-ONNX` (`ZhengPeng7/BiRefNet_lite`, ~44.4M params, Swin-T). Benchmark it directly on mid-tier Intel/Apple Silicon integrated GPUs and Android Chrome WebGPU (verify `maxStorageBufferBindingSize` fallback before promoting as default HD).
2. **Verify `Swin2SR` realworld weight license** (`Xenova/swin2SR-realworld-sr-x4-64-bsrgan-psnr` returned `license: null` on HF API) and `VitMatte-small` Composition-1k dataset license before bundling either into a commercial product; `swin2SR-classical-sr-x2-64` is explicitly `apache-2.0`.
3. **Model CDN hosting decision:** Pin to immutable Hugging Face commit SHAs initially (zero ops, CORS enabled) vs mirroring the 4–5 small permissive models (~140 MB total) to Cloudflare R2 if strict zero-third-party-runtime availability is desired.
4. **Cross-plan coordination:**
   - Honor `01-ui-ux-and-converter.md` fixes (`lg:grid-cols-[1fr_340px]`, `--text-muted: #8b8a99`, `ShareButton`, export prefs).
   - Honor `03-repo-tooling-structure.md` & `04-production-engineering.md` (`tsconfig.worker.json` removing `@ts-expect-error transferable`, delete `bg-remover/server/` + `wasm/server/`, `model_meta` IDB pattern, `vercel.json` COOP/COEP headers).
   - Passport/ID BG color presets in Stage 3 can share definitions with `07-resizer-influencer-plan.md`'s ID/Passport pixel specs.

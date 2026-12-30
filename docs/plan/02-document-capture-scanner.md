# Plan 02 — Browser-Side Document Capture, Auto-Detection, Dewarp & Scan Enhancement

> **Status:** Plan only (no source, config, or `public/` files modified).
> **Target Integration:** PicEdit Image Converter (`src/app/img-converter/page.tsx`) → Multi-Page PDF (`src/img-converter/lib/pdfBuilder.ts`) → 1-Tap Share (`src/lib/shareUtils.ts`).
> **Design Constraint:** 100% client-side, privacy-first, **zero OpenCV.js** (~8–9 MB raw / ~30 MB ecosystem wrapper bloat), **zero `onnxruntime-web`** (13–26 MB). Primary engine is a standalone zero-dependency Rust/WASM crate (`wasm/scanner/`, target **~35–55 KB raw / ~16–24 KB gzipped**).

---

## Executive Recommendation

Build a **staged hybrid scanner** anchored by a standalone zero-dependency Rust/WASM crate (`wasm/scanner/`):

1. **Default path (0 extra JS/ML downloads):** Classical multi-pass computer vision in pure Rust/WASM (~35–55 KB raw, ~16–24 KB gzipped) running inside a dedicated Web Worker:
   - BT.709 integer grayscale + separable Gaussian blur + adaptive Canny (single-pass gradient/NMS reuse) + in-place Suzuki-Abe border following + Ramer-Douglas-Peucker simplification + Hough segment-intersection occlusion fallback.
   - **1€ Filter** (Casiez et al., CHI 2012) per-corner temporal smoothing + IoU gating for jitter-free live camera overlays at **10 Hz**.
   - **Hartley-normalized DLT** 4-point homography solve (`f64` Gaussian elimination with partial pivoting) + bounding-box-only **Q15 fixed-point bilinear inverse warp**.
   - **Zhang & He** single-view rectangle geometry for physical aspect-ratio estimation (with guarded EXIF focal-length and edge-max fallbacks).
   - **Chan (2019)** memory-efficient sliding-window **Sauvola** binarization (`6 × min(H, W)` bytes auxiliary RAM — **18 KB** vs **192 MB** for integral images on a 12 MP photo!), plus Retinex background-illumination division for **Shadow-Removed** and **Magic Color** presets.
2. **Optional future Phase 5 (opt-in only, never loaded on default path):** If field testing on cluttered/low-contrast desks shows classical recall below target, add an opt-in lazy-loaded **"AI Smart Detect"** fallback powered by **DocCornerNet-LEAN** (MIT, 456K params, `fp32`, 1.74 MB weights) compiled into a dedicated ~70 KB custom Rust `wasm_nn` inference module (per Scanic 2.0 benchmarks, beating `onnxruntime-web` in both size and speed without adding a 13 MB runtime).
3. **Zero changes to PDF encoding core:** Confirmed via [`pdfBuilder.ts`](../../src/img-converter/lib/pdfBuilder.ts#L127-L248) that PicEdit already generates multi-page PDF 1.4 documents from arbitrary JPEG `Uint8Array` pages. Scanned, dewarped, and enhanced pages simply enter `useConversion.addFiles()` as JPEG `File` objects and flow straight into `PdfMergePanel` → `sharePdfBlob()`.

---

## 1. Research Literature & Downloaded References (`temp/scanner/`)

### 1.1 Inventory of Files Fetched into `temp/scanner/`

| File | Source / Identifier | License / Access | Status |
| :--- | :--- | :--- | :--- |
| `chan2019_memory_efficient_binarization.pdf` (720 KB) + `.txt` (21 KB) | Chan, C. (2019), *arXiv:1905.13038v3* | Open Access (arXiv) | Downloaded & read in full |
| `li2023_fsenet_abs.html` (43 KB) | Li et al. (ICCV 2023), *arXiv:2308.14221* | Open Access (arXiv abstract) | HTML metadata/abstract read; 28.9 MB PDF timed out at 25 s |
| `aln2024_abs.html` (41 KB) | Vasluianu et al. (2024), *arXiv:2403.18730* | Open Access (arXiv abstract) | HTML metadata/abstract read; 25.5 MB PDF timed out at 25 s |
| `simcc2021_abs.html` (42 KB) | Li et al. (ECCV 2022), *arXiv:2107.03332* | Open Access (arXiv abstract) | HTML metadata/abstract read |
| `scanic_README.md` (12 KB), `scanic_LICENSE.txt` (1.1 KB), `scanic_package.json` (2.6 KB), `scanic_ml_guide.md` (11 KB), `scanic_CHANGELOG.md` (25 KB) | `marquaye/scanic` v2.0.0 | MIT | Downloaded & read (`CHANGELOG.md` lines 1–120) |
| `doccornernet_README.md` (13 KB), `doccornernet_LICENSE.txt` (1.1 KB) | `mapo80/DocCornerNet-CoordClass` | MIT | Downloaded & read in full |
| `docaligner_README.md` (14 KB) | `DocsaidLab/DocAligner` | Apache-2.0 | Downloaded & read in full |
| `doxa_README.md` (9.0 KB) | `brandonmpetty/Doxa` v0.9.8 | CC0 (Public Domain) | Downloaded & read in full |
| `jscanify_README.md` (4.3 KB), `jscanify_package.json` (942 B) | `puffinsoft/jscanify` v1.4.3 | MIT | Downloaded & read in full |

**Attempted & skipped gracefully (paywalled / retired / blocked):**
- `http://www.dfki.uni-kl.de/~shafait/papers/Shafait-efficient-binarization-SPIE08.pdf` — returned 292 B stub/redirect; Shafait et al. (2008) integral-image formulation corroborated via Chan (2019).
- `https://www.derekbradley.ca/thresholding/adaptive.pdf` — HTTP 410 Gone; Bradley & Roth (2007) corroborated via Chan (2019) & Doxa.
- `https://openaccess.thecvf.com/.../Das_DewarpNet_...pdf` — HTTP 403 bot/WAF block; DewarpNet (ICCV 2019) element-wise shading-division insight extracted via CVF search summary.
- `https://casiez.net/1euro/` — DNS resolution failure; 1€ Filter equations extracted from Casiez, Roussel & Vogel (CHI 2012) Appendix A via search.
- Zhang & He (`MSR-TR-2003-39`, *Digital Signal Processing* 17(2):414–432, 2007; *Single-View Geometry of a Rectangle*) — original MSR PDF retired / journal paywalled; closed-form $k_2, k_3, f^2, \text{Ratio}^2$ equations extracted and algebraically re-verified below.
- Sauvola & Pietikäinen (2000, *Pattern Recognition* 33(2):225–236) — publisher paywalled; exact equation corroborated in Chan (2019).
- Suzuki & Abe (1985, *CVGIP* 30(1):32–46) — publisher paywalled; topological border-following pseudocode corroborated via academic summaries.
- SmartDoc 2015 (Burie et al., ICDAR 2015, DOI `10.1109/ICDAR.2015.7333943`) — IEEE paywalled; Zenodo dataset records `1230218` (Challenge 1: ~24k video frames) and `2572929` (Challenge 2: mobile OCR captures) referenced for test benchmarks.

---

### 1.2 Key Equations & Engineering Insights Extracted

#### A. Classical Contour Tracing & Polygon Simplification (Suzuki & Abe 1985; Ramer-Douglas-Peucker)
- **Suzuki-Abe border following:** Single raster scan labels outer borders vs. hole borders with border ID $NBD \ge 2$ and maintains a parent inclusion table. Tracing each border **in place** once (as Scanic 2.0 confirmed) avoids re-tracing large blobs and eliminates per-pixel JS object allocations (>100k short-lived objects/frame in naive JS).
- **Ramer-Douglas-Peucker (RDP):** Recursively retains the vertex maximizing perpendicular distance $d_\perp$ from the chord between endpoints whenever $d_\perp > \varepsilon$. Sweeping $\varepsilon \in [0.02P, 0.06P]$ (where $P$ is contour perimeter) reliably collapses noisy document contours into 4-vertex quads.
- **Scanic 2.0 real-world lessons (`scanic_CHANGELOG.md`):**
  - Multi-pass edge cascade computes Gaussian blur, Sobel gradients, NMS, and gradient histogram **once per frame**, reusing them across threshold profiles (6× faster: ~55 ms → ~9 ms on laptop Node).
  - **Near-flat frame bug:** Covered lenses / blank walls cause adaptive Canny's high threshold to drop below `low = 5` and invert hysteresis, turning sensor noise into fake edges. Always enforce `high >= 10` and `low < high` (skip contour tracing if gradient energy is near zero).
  - **Tiny/extreme-aspect guard:** Reject inputs with `min(w, h) < 8 px` and clamp downscaled dimensions to `>= 1`.
  - **Intrinsic size bug:** Always read `img.naturalWidth`/`naturalHeight` and `video.videoWidth`/`videoHeight`, never CSS layout width/height.
  - **Confidence gating:** `minDetectionConfidence = 0.5` prevents wild green boxes in live camera mode while still allowing a best-guess pre-populated quad on static uploads.

#### B. Hartley-Normalized 4-Point DLT Homography (Hartley & Zisserman)
Raw pixel coordinates ($10^3$–$10^4$) cause $\mathbf{A}^T\mathbf{A}$ entries to scale quartically ($10^{12}+$ condition number). Always normalize source points $\{p_i\}$ and destination points $\{p'_i\}$ independently before solving:

$$\bar{x} = \frac{1}{4}\sum_{i=1}^4 x_i,\quad \bar{y} = \frac{1}{4}\sum_{i=1}^4 y_i,\quad s = \frac{\sqrt{2}}{\frac{1}{4}\sum_{i=1}^4 \sqrt{(x_i - \bar{x})^2 + (y_i - \bar{y})^2}}$$

$$T = \begin{bmatrix} s & 0 & -s\bar{x} \\ 0 & s & -s\bar{y} \\ 0 & 0 & 1 \end{bmatrix},\quad \tilde{p}_i = T p_i,\quad \tilde{p}'_i = T' p'_i$$

Fixing $\tilde{h}_{33} = 1$ yields an exact, well-conditioned $8 \times 8$ inhomogeneous linear system (since normalized points have RMS distance $\sqrt{2}$ and origin centroid; if Gaussian elimination pivot $< 10^{-10}$, reject degenerate/collinear quad):

$$\begin{bmatrix} \tilde{x}_i & \tilde{y}_i & 1 & 0 & 0 & 0 & -\tilde{x}'_i\tilde{x}_i & -\tilde{x}'_i\tilde{y}_i \\ 0 & 0 & 0 & \tilde{x}_i & \tilde{y}_i & 1 & -\tilde{y}'_i\tilde{x}_i & -\tilde{y}'_i\tilde{y}_i \end{bmatrix} \tilde{\mathbf{h}} = \begin{bmatrix} \tilde{x}'_i \\ \tilde{y}'_i \end{bmatrix}$$

Denormalize and invert for **backward (inverse-map) warping**:

$$H = (T')^{-1}\,\tilde{H}\,T, \qquad H_{\text{inv}} = H^{-1}$$

> **Warp tip:** For each destination pixel $(u, v)$ in `[0, W_dst) × [0, H_dst)`, compute $(x, y) = \big(\frac{h_{11}u+h_{12}v+h_{13}}{h_{31}u+h_{32}v+h_{33}},\; \frac{h_{21}u+h_{22}v+h_{23}}{h_{31}u+h_{32}v+h_{33}}\big)$ in `f64` (or incrementally add row/col deltas to save 4 multiplies/pixel!) and sample the source using **Q15 fixed-point bilinear interpolation** (`±1 LSB` max error vs float, matching Scanic 2.0's fast path). Only decode/copy the **quad's axis-aligned bounding box** from full-res sources to slash peak RAM on 12–50 MP images.

#### C. Physical Aspect-Ratio Recovery (Zhang & He, *MSR-TR-2003-39* / *DSP* 2007)
Shift all four detected corners so the principal point $(u_0, v_0) = (W/2, H/2)$ is at the origin: $m_i = (x_i - u_0, y_i - v_0)$.

> **Critical ordering warning:** Zhang & He use **Z-order**, NOT clockwise order!
> $m_1 = \text{TL},\; m_2 = \text{TR},\; m_3 = \text{BL},\; m_4 = \text{BR}$. Swapping $m_3$ and $m_4$ silently yields nonsense ratios.

Compute the projective scale factors:

$$k_2 = \frac{(m_{1y} - m_{4y})m_{3x} - (m_{1x} - m_{4x})m_{3y} + m_{1x}m_{4y} - m_{1y}m_{4x}}{(m_{2y} - m_{4y})m_{3x} - (m_{2x} - m_{4x})m_{3y} + m_{2x}m_{4y} - m_{2y}m_{4x}}$$

$$k_3 = \frac{(m_{1y} - m_{4y})m_{2x} - (m_{1x} - m_{4x})m_{2y} + m_{1x}m_{4y} - m_{1y}m_{4x}}{(m_{3y} - m_{4y})m_{2x} - (m_{3x} - m_{4x})m_{2y} + m_{3x}m_{4y} - m_{3y}m_{4x}}$$

When opposite edges are non-parallel ($|k_2 - 1| > \epsilon$ and $|k_3 - 1| > \epsilon$), orthogonality of the 3D rectangle sides yields the squared focal length (in pixels):

$$f^2 = -\frac{(k_3 m_{3y} - m_{1y})(k_2 m_{2y} - m_{1y}) + (k_3 m_{3x} - m_{1x})(k_2 m_{2x} - m_{1x})}{(k_3 - 1)(k_2 - 1)}$$

The physical width-to-height ratio is then:

$$\left(\frac{W_{\text{phys}}}{H_{\text{phys}}}\right)^2 = \frac{(k_2 - 1)^2 + \dfrac{(k_2 m_{2x} - m_{1x})^2 + (k_2 m_{2y} - m_{1y})^2}{f^2}}{(k_3 - 1)^2 + \dfrac{(k_3 m_{3x} - m_{1x})^2 + (k_3 m_{3y} - m_{1y})^2}{f^2}}$$

**Mandatory numerical guards (3-tier fallback):**
1. If $|k_2 - 1| < 10^{-3}$ or $|k_3 - 1| < 10^{-3}$ (near fronto-parallel — opposite edges nearly parallel), skip Zhang & He and use **edge-length max**: $W = \max(\|TR - TL\|, \|BR - BL\|),\; H = \max(\|BL - TL\|, \|BR - TR\|)$.
2. If $f^2 \le 0$ or $f$ falls outside a plausible smartphone FOV range ($0.45 \cdot D < f < 2.5 \cdot D$ where $D = \max(W_{\text{img}}, H_{\text{img}})$), substitute **EXIF `FocalLengthIn35mmFilm` ($f_{35}$)** if present: $f = \frac{f_{35}}{36} \cdot D$ (assuming 3:2/4:3 full-frame equiv. diagonal, or typical $f \approx 0.78 \cdot D$ for 24–26 mm smartphone main lens).
3. Clamp final aspect ratio to `[0.25, 4.0]` so degenerate drags cannot produce absurdly tall/wide output buffers.

#### D. Adaptive Binarization Without Huge Integral Images (Sauvola 2000; Shafait 2008; Chan 2019)
Sauvola's threshold for pixel $(i, j)$ with local window mean $m_{ij}$ and std-dev $s_{ij}$ (with $R = 128$ from Popoviciu's inequality $255/2 \approx 128$ for 8-bit gray):

$$T_{ij} = m_{ij}\left[1 + k\left(\frac{s_{ij}}{R} - 1\right)\right]$$

- **Why integral images (Shafait 2008 / Bradley & Roth 2007) hurt on mobile browsers:** Two 64-bit integral images require **$16 \cdot H \cdot W$ bytes** (for A4 at 600 DPI = 34.8M px, 32-bit overflows!). On a 12 MP phone photo that is **192 MB** of extra WASM heap just to threshold a single page.
- **Why Chan (2019, `arXiv:1905.13038v3`) wins decisively:**
  1. Maintains only 1D column stripe sums $C_j = \sum_\alpha I_{\alpha, j}$ (`u16` — exact up to window height $h \le 257$, since $255 \times 257 = 65{,}535 = 2^{16}-1$) and $D_j = \sum_\alpha I_{\alpha, j}^2$ (`u32` — since $255^2 \times 257 = 16.7\text{M} \ll 2^{32}-1$).
  2. Updates $C_j, D_j$ in $O(1)$ per row and sliding totals $c, d$ in $O(1)$ per pixel (store $d$ in `u64` to avoid overflow when $h w > 1000$).
  3. Transposes scan direction when $H < W$ so auxiliary space is **$6 \cdot \min(H, W)$ bytes** (**18 KB** for a 4000×3000 photo vs. **192 MB** — **>10,000× less RAM**!) with identical $\Theta(HW)$ window-size-independent time and **~30% faster** execution than integral images on ICDAR 2013 DIBCO (confirmed bit-identical).
  4. **Zero `sqrt()` per pixel** using Chan's exact algebraic equivalence ($k \ge 0$):
     $$I_{ij} \le T_{ij} \iff \big(I_{ij} + m_{ij}(k - 1) \le 0\big) \;\lor\; \left(\big(I_{ij} + m_{ij}(k - 1)\big)^2 \le \frac{k^2 m_{ij}^2 v_{ij}}{R^2}\right)$$
     where $m_{ij} = c / n$ and $v_{ij} = \max(0,\; d / n - m_{ij}^2)$.
- **Default tuning for crisp mobile documents:** Odd window $w = h = \text{clamp}(\text{odd}(\min(W, H)/40), 15, 65)$, $k = 0.25$ (slightly lighter than `scikit-image`'s `0.5` to prevent breaking thin fonts; Chan Fig. 1 used `0.5`, Doxa example uses `0.10`), $R = 128$.

#### E. Illumination Normalization / Shadow Removal (DewarpNet ICCV 2019; Li et al. FSENet ICCV 2023; Vasluianu et al. ALN 2024)
- Physical image formation model: $I(x, y) = R(x, y) \cdot L(x, y)$, where $R$ is paper/ink reflectance and $L$ is slowly varying illumination/shadow.
- **DewarpNet** applies element-wise division $\hat{A} = I_r / S$ against an estimated shading map; **FSENet** (`arXiv:2308.14221`) emphasizes decoupling low-frequency illumination from high-frequency font/figure detail at high resolution (2462×3699 pairs).
- **Zero-ML classical approximation for PicEdit (`Shadow-Removed` & `Magic Color`):**
  1. Downscale luminance $Y$ (or RGB) to ~1/8 scale (max side 256–320 px) — **cuts filter cost 64×**!
  2. Apply a large morphological **dilation (closing)** or max-filter ($r = 7\text{–}9$ px on the 1/8 map) to erase dark ink strokes, leaving only paper brightness + shadows!
  3. Apply a wide separable Gaussian blur ($\sigma \approx 5\text{–}8$ on the 1/8 map) to produce smooth illumination field $L_{\text{low}}(x, y)$, then **bilinearly upsample** $L(x, y)$ back to full res (avoiding blockiness and halos around text!).
  4. **Element-wise division** per channel: $R_c(x, y) = \text{clamp}\big(I_c(x, y) \cdot \frac{255}{\max(L(x, y), 24)},\; 0,\; 255\big)$. (Dividing RGB by scalar *luminance* $L_Y$ preserves ink hue for signatures/stamps while removing neutral shadows; optional subtle per-channel division removes colored ambient tint, as motivated by ALN 2024!)

#### F. Temporal Smoothing for Live Quad Tracking (1€ Filter — Casiez, Roussel & Vogel, CHI 2012)
First-order low-pass filter with speed-adaptive cutoff eliminates stationary hand jitter without adding lag when moving the phone:

$$\alpha(f_c, T_e) = \frac{1}{1 + \frac{1}{2\pi f_c T_e}}, \qquad \hat{x}_n = \alpha x_n + (1 - \alpha)\hat{x}_{n-1}$$

$$\dot{x}_n = \frac{x_n - \hat{x}_{n-1}}{T_e}, \qquad \hat{\dot{x}}_n = \alpha(d_{\text{cutoff}}, T_e)\,\dot{x}_n + \big(1 - \alpha(d_{\text{cutoff}}, T_e)\big)\,\hat{\dot{x}}_{n-1}$$

$$f_c = f_{\min} + \beta\,|\hat{\dot{x}}_n|$$

Recommended starting defaults at 10 Hz detection (`Te ≈ 0.1 s`, coordinates normalized `[0, 1]`): `f_min = 1.2 Hz`, `beta = 4.0`, `d_cutoff = 1.0 Hz`. Reset filter immediately when `IoU(prevQuad, newQuad) < 0.5` (user aimed at a different sheet) so the box snaps instead of sliding slowly across the screen.

#### G. Tiny Client-Side ML Corner Models (Reference Comparison for Optional Phase 5)

| Model / Library | Architecture | Weights Size | Runtime Size | License | Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **DocCornerNet-CoordClass** (`mapo80`) | MobileNetV2 $\alpha=0.35$ + Mini-FPN + SimCC 1D soft-argmax (~495K params) | **0.98 MB** (224px) | TFLite/ORT unless custom `wasm_nn` | **MIT** | Mean IoU `0.9894`, corner err `0.57 px` at 224px, `4.24 ms` CPU |
| **Scanic `wasm_nn` (DocCornerNet LEAN)** | Slimmed SimCC (456K params, `fp32`, BN folded into convs) | **1.74 MB** (`doccornernet_lean.bin`) | **~70 KB WASM** (29–37 KB gz chunk) | **MIT** | `4.1 ms` 1-thread / `1.4–1.7 ms` 4-thread Chromium w/ COOP+COEP! |
| **DocAligner** (`DocsaidLab`) | PP-LCNet-050 / LCNet-100 + BiFPN heatmaps | **4.55–4.68 MB** (`fp32` ONNX) | Needs ONNX Runtime Web (13 MB+) | **Apache-2.0** | Requires non-end-to-end heatmap contour centroid post-processing |
| **DocAligner FastViT-T8** | FastViT-T8 + BiFPN | **12.6 MB** (`fp32` ONNX) | Needs ONNX Runtime Web | **Apache-2.0** | Too heavy for mobile web |

> **Key quantization trap (Scanic `scanic_ml_guide.md`):** On tiny 456K-param SimCC networks in WASM, **INT8 quantization roughly doubled latency** because per-operator dequant/quant overhead outweighed memory bandwidth savings. Plain `fp32` won! Also **WebGPU was 35× slower (~358 ms)** than CPU WASM (~10 ms) due to per-dispatch overhead on small graphs.

---

## 2. Architecture Comparison & Winning Approach

| Approach | Download Payload (Raw / Gzip) | Live Detect Latency (Mid-Range Android Est.) | Offline / Privacy | Cluttered-Desk Recall | Verdict |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **OpenCV.js** (e.g., `jscanify`) | ~8–9 MB raw / ~2.5–3 MB gz (~4.5 MB stripped) | ~15–30 ms | Local (if self-hosted; CDN breaks offline) | Good (same classical algos) | **REJECT** — 50–150× larger than needed; balloons static export |
| **Pure-JS classical** (Canvas + JS loops) | ~15–25 KB raw / ~6–10 KB gz | ~40–120 ms (GC churn from contour objs) | 100% local | Good | **REJECT** for core (keep minimal JS fallback only if WASM fails) |
| **Pure-Rust WASM `wasm/scanner/`** *(zero crates.io deps beyond `wasm-bindgen`)* | **~35–55 KB raw / ~16–24 KB gz** | **~15–30 ms** (10 Hz throttle) | **100% local & offline** | Good–Very Good (multi-pass + Hough fallback) | **WINNER (Default Path — Phases 1–4)** |
| **ONNX Runtime Web + DocAligner LCNet** | 13 MB ORT + 4.6 MB model (**~17.6 MB!**) | ~25–50 ms | Heavy cold fetch | Excellent | **REJECT** — far too large for PicEdit |
| **Tiny `wasm_nn` + DocCornerNet-LEAN** | ~70 KB WASM (29–37 KB gz) + 1.74 MB weights | **~6–15 ms** (faster w/ PicEdit's COOP/COEP!) | 100% local after 1st opt-in fetch | **Excellent** | **OPTIONAL PHASE 5** — opt-in lazy fallback only |

### Why Standalone `wasm/scanner/` Instead of Extending `wasm/converter/`

Measured actual binary sizes in `public/wasm/` right now:
- `public/wasm/converter/converter_bg.wasm` = **895 KB** (pulls in `ravif`, `vtracer`, `tiff`)
- `public/wasm/resizer/resizer_bg.wasm` = **24 KB** (zero deps beyond `wasm-bindgen`)
- `public/wasm/compressor/compressor_bg.wasm` = **29 KB** (zero deps beyond `wasm-bindgen`)
- `public/wasm/pre-refinement/pre_refinement_bg.wasm` = **20 KB**
- `public/wasm/server/server_bg.wasm` = **42 KB**

Putting scanner code inside `wasm/converter/` would force mobile camera users to download **895 KB** of AVIF/SVG/TIFF code just to draw a green quad over a receipt. A standalone zero-dep `wasm/scanner/` crate matching `wasm/resizer/Cargo.toml` (`edition = "2021"`, `crate-type = ["cdylib"]`, `wasm-bindgen = "0.2"`, workspace `[profile.release]` `opt-level = "z"`, `lto = true`, `codegen-units = 1`, `strip = true`) lands right at **~35–55 KB uncompressed (~16–24 KB gzipped)**! *(Optional future tweak: enable `wasm-opt -Oz` in `scanner/Cargo.toml` if Binaryen is installed in CI to trim another ~5–15%.)*

---

## 3. Exact Rust/WASM Pipeline Design (`wasm/scanner/`)

### 3.1 Module Layout Inside `wasm/scanner/src/`

```text
wasm/scanner/
├── Cargo.toml           # zero deps beyond wasm-bindgen = "0.2"
└── src/
    ├── lib.rs           # #[wasm_bindgen] exports + scratch buffer / bounds validation
    ├── preprocess.rs    # BT.709 integer grayscale, 5×5 Gaussian blur, area-avg downscale
    ├── edges.rs         # Sobel Gx/Gy, NMS, auto-histogram Otsu/percentile Canny, 3×3 dilate
    ├── contours.rs      # In-place Suzuki-Abe border follower + RDP polygon simplifier + convex hull
    ├── hough.rs         # Lightweight quantized edge-segment Hough line clustering & intersection fallback
    ├── quad.rs          # Corner ordering (TL/TR/BR/BL & Z-order), geometry validation, scoring
    ├── homography.rs    # Hartley-normalized DLT 8×8 Gaussian elimination, Zhang & He ratio, Q15 bilinear / Catmull-Rom warp
    ├── enhance.rs       # Original, Grayscale (stretch), Shadow-Removed (1/8 Retinex div), Magic Color, Chan-Sauvola B&W
    └── metrics.rs       # Variance of Laplacian sharpness metric (center ROI) + IoU helper
```

### 3.2 Processing Pipeline Diagram

```mermaid
flowchart LR
    A["Input Frame / Photo (RGBA or Video)"] --> B["Downscale Canvas (max 512px live / 800px photo)"]
    B --> C["BT.709 Gray + 5x5 Gaussian [1,4,6,4,1]/16"]
    C --> D["Sobel + NMS + Gradient Histogram (once)"]
    D --> E["Pass 1: Adaptive Canny (high >= 10) + 3x3 Dilate"]
    E --> F["Suzuki-Abe Trace -> RDP Sweep -> Quad Score"]
    F -->|"score < 0.50"| G["Pass 2: Local Threshold / Saturation Ch."]
    G --> F2["Suzuki-Abe + RDP -> Quad Score"]
    F2 -->|"still < 0.50"| H["Pass 3: Hough Segment Intersection Fallback"]
    F -->|"score >= 0.50"| I["Order Corners (TL,TR,BR,BL)"]
    F2 -->|"score >= 0.50"| I
    H --> I
    I -->|"Live Mode"| J["1€ Filter + IoU Gate + Sharpness (VoL)"]
    I -->|"Confirm / Capture"| K["Full-Res BBox Extract -> Hartley DLT -> Q15 Bilinear Dewarp"]
    K --> L["Zhang & He Aspect Ratio (w/ EXIF & Edge-Max guards)"]
    L --> M["Preset Filter: Original / Magic Color / Shadow-Removed / Sauvola B&W / Grayscale"]
    M --> N["JPEG Blob -> useConversion.addFiles() -> PdfMergePanel -> Share PDF"]
```

### 3.3 Exact Stage Specifications

1. **Downscale for Detection**
   - Done on a **reused offscreen `<canvas>`** in JS before copying pixels into WASM (never copy a 48 MB 12 MP buffer across the WASM boundary for detection!).
   - Live video preview: longest edge = **480–512 px** (e.g., 512×288 or 384×512 ≈ 150k–196k px, **< 0.8 MB RGBA**).
   - Static photo upload: longest edge = **768–800 px** (sharper corners on dense receipts while staying **< 2.5 MB RGBA**).
   - Scale factor `(sx, sy) = (srcW / detW, srcH / detH)` converts detected corners back to normalized `[0, 1]` coordinates (immune to DPR/CSS resizing!).

2. **Preprocess + Edge Detection (computed once per frame)**
   - Grayscale: `Y = (54*R + 183*G + 19*B + 128) >> 8` (identical fixed-point BT.709 coefficients as [`wasm/converter/src/color.rs`](../../wasm/converter/src/color.rs#L40-L51)).
   - Separable 5×5 Gaussian blur: integer weights `[1, 4, 6, 4, 1]` (sum 16; divide via `>> 4`), clamped borders.
   - Sobel 3×3 `Gx`, `Gy`, approximate magnitude `|Gx| + |Gy|` (or `isqrt(Gx² + Gy²)`) + 4-bin quantized direction (0°, 45°, 90°, 135°) + Non-Maximum Suppression (NMS).
   - **Adaptive Canny thresholds from 1 histogram:** find Otsu/70th-percentile gradient pivot $p$. Set `high = max(10, p)`, `low = max(4, high / 3)` (prevents Scanic's near-flat lens-cover noise inversion!). If `max_mag < 12`, short-circuit as empty frame (`found: false`).
   - 3×3 morphological dilation closes 1–2 px gaps caused by fingers, staples, or faint edges touching paper borders.

3. **Multi-Pass Candidate Extraction**
   - **Pass 1 (fast, hits ~80%+ of clean captures):** Adaptive Canny (`[low, high]`) → Suzuki-Abe outer borders → discard contours with `area < 0.08 * frameArea` or `> 0.98 * frameArea` → convex hull + RDP sweep (`ε = 0.02P, 0.03P, 0.045P, 0.06P`). Early-exit if best candidate score `>= 0.78`.
   - **Pass 2 (low contrast / colored desk / glossy glare):** Local mean-thresholded map (Chan sliding-window mean, `block = odd(min(W, H)/15)`, `C = 7`) OR max-chroma delta map (distinguishes white/yellow paper from wooden/gray desks even when luminance matches!) → Suzuki-Abe + RDP.
   - **Pass 3 (occluded corner / cluttered desk fallback — static or low-confidence only):** Quantized gradient-weighted Hough transform over NMS edge pixels (angle step `2°`, $\rho$ step `2 px`). Cluster top dominant collinear lines into two nearly-orthogonal orientation groups, compute pairwise intersections inside `[-0.1W, 1.1W] × [-0.1H, 1.1H]`, form valid convex 4-cycles, and score identically. If 3 valid corners + 1 occluded corner exist, complete the 4th vertex via opposite-edge ray intersection or parallelogram vector fallback (`C4 = C3 + C1 - C2`).

4. **Quad Scoring Heuristic (`0.0 – 1.0`)**
   Only accept strictly convex 4-vertex polygons (all 4 cross products same sign) with all interior angles in `[45°, 135°]` and minimum side length `>= 0.12 * min(W, H)`:

   $$\text{score} = 0.30\,S_{\text{area}} + 0.25\,S_{\text{edge}} + 0.20\,S_{\text{angle}} + 0.15\,S_{\text{aspect}} + 0.10\,S_{\text{center}}$$

   - $S_{\text{area}}$: ramps linearly `[0.08 → 0.35]` to `1.0`, gently decays above `0.92` (avoids locking onto the frame border itself — note: add 2 px dark margin check or penalize edges touching frame within 2 px unless gradient is very strong!).
   - $S_{\text{edge}}$: fraction of sampled perimeter points (16 per side) with strong aligned NMS gradient perpendicular to the side (kills false inner text boxes and background shadows!).
   - $S_{\text{angle}}$: `1.0 - max_i(|θ_i - 90°|) / 45°` (rewards perspective-reasonable right angles).
   - $S_{\text{aspect}}$: `1.0` for ratios in `[0.55, 1.85]` (covers ID-1 cards `1.586`, A4 `1.414`, Letter `1.294`, Legal `1.647`, receipts down to `0.35` get soft credit `0.6`).
   - $S_{\text{center}}$: slight tie-breaker preferring centroid closer to image center `(0.5, 0.5)`.
   - **Live lock threshold:** `score >= 0.50` (`isValid = true`). Static upload returns best guess even if `< 0.50` (with `isValid = false` so the UI highlights the corners gently in amber instead of green, inviting quick drag adjustment!).

5. **Corner Canonicalization & Temporal Smoothing**
   - Sort 4 points by angle around centroid into clockwise order, then rotate so **TL** minimizes `x + y`, giving `[TL, TR, BR, BL]` (and Z-order `[TL, TR, BL, BR]` solely inside `estimate_output_size()`).
   - Live mode runs the **1€ Filter** in TypeScript (`src/doc-scanner/lib/quadTrackerUtils.ts`) so WASM stays pure, stateless, and thread-safe.

6. **Full-Res Homography Dewarp & Destination Size Estimation**
   - `estimate_output_size(corners_px, src_w, src_h, focal_px_opt, max_edge_px)`:
     1. Run Zhang & He (guarded, Section 1.2 C) for aspect ratio $r = W_{\text{phys}} / H_{\text{phys}}$.
     2. Base resolution from max physical edge length in source pixels (never upscale wildly beyond source detail unless needed): if $r \ge 1$, `dstW = min(maxEdge, max(max(wTop, wBot), hMax * r))`, `dstH = round(dstW / r)`.
     3. Clamp `dstW, dstH >= 1` and `max(dstW, dstH) <= max_edge_px` (default **3508 px** = exact A4 @ 300 DPI for Print preset, **1754 px** = A4 @ 150 DPI for Small/WhatsApp preset!).
   - **Bounding-box read optimization:** JS computes `bbox = { x0, y0, w, h }` of the 4 corners (with 2 px pad), extracts only that `ImageData` sub-region from the decoded full-res image (or capped bitmap), translates corners by `(-x0, -y0)`, and passes only the crop into `dewarp_rgba(...)`!
   - **Filter kernel:** **Q15 fixed-point bilinear** for preview & default fast path; optional **Catmull-Rom bicubic** toggle when `pdfDpi >= 300` and `dstPixels <= 10M` for ultra-crisp small serif text (negligible extra time: ~+40 ms on 8 MP in WASM).

7. **Scan Filter Presets (`enhance.rs`)**
   All presets run both on the **preview buffer** (longest edge `<= 960 px`, **< 12 ms** for instant chip switching) and at **full resolution** once when the user taps **Add Page / Done**:

   | Preset ID | Label | Algorithm | Best For |
   | :--- | :--- | :--- | :--- |
   | `'original'` | Original | Dewarped photo untouched | Color photos, glossy ID cards, receipts where exact color matters |
   | `'magic'` | Magic Color | 1/8-scale closing + blur illumination $L_Y$ → divide RGB by `max(L_Y, 24)` → soft white-clip (98th percentile → 255) & black-clip (1.5%) → `1.15×` saturation + mild 3×3 unsharp (`0.35`) | Everyday documents, handwritten notes, color stamps & signatures (**default!**) |
   | `'shadow'` | Shadow-Removed | Same 1/8-scale Retinex division $R = I / L$ without aggressive saturation/sharpening — natural paper tone, shadows flattened | Books, dim rooms, strong phone shadow across the page |
   | `'bw'` | Crisp B&W | **Chan (2019)** sliding-window Sauvola (`w = odd(clamp(min(W,H)/40, 15, 65))`, `k = 0.25`, `R = 128`) + optional tiny 3×3 despeckle for isolated 1 px dust dots | Text forms, contracts, monochrome printing, tiny PDF file size! |
   | `'gray'` | Grayscale | BT.709 integer grayscale + shadow division + 2%/98% percentile linear contrast stretch | Clean archival docs, soft ink shading preserved |

### 3.4 WASM Export Surface (`wasm/scanner/src/lib.rs`)

Keep boundaries flat typed slices (`&[u8]` / `Vec<u8>` / `Vec<f32>`) to match PicEdit's zero-serde convention in [`wasm/converter/src/lib.rs`](../../wasm/converter/src/lib.rs#L43-L195):

```rust
// Returns packed [found: f32 (0|1), is_valid: f32 (0|1), score: f32,
//                 sharpness: f32, tl_x, tl_y, tr_x, tr_y, br_x, br_y, bl_x, bl_y]
// All coordinates normalized to [0.0, 1.0]. Zero JSON serialization!
#[wasm_bindgen]
pub fn detect_document(rgba: &[u8], width: u32, height: u32, mode: u8) -> Vec<f32>;
// mode: 0 = fast live (Passes 1-2, early exit), 1 = thorough static (Passes 1-3 incl. Hough)

// Returns [dst_w, dst_h] using Zhang & He (guarded) + focal_px (0.0 = unknown) + max_edge cap.
#[wasm_bindgen]
pub fn estimate_output_size(corners_px: &[f32], src_w: u32, src_h: u32, focal_px: f32, max_edge: u32) -> Vec<u32>;

// Inverse-map homography warp from bbox RGBA slice to dst_w x dst_h RGBA.
// quality: 0 = Q15 bilinear (fast), 1 = Catmull-Rom bicubic (print crispness)
#[wasm_bindgen]
pub fn dewarp_document(rgba: &[u8], src_w: u32, src_h: u32, corners_px: &[f32], dst_w: u32, dst_h: u32, quality: u8) -> Vec<u8>;

// Apply scan filter in-place/returned RGBA.
// preset: 0=original, 1=magic, 2=shadow, 3=bw (Chan-Sauvola), 4=gray
#[wasm_bindgen]
pub fn enhance_document(rgba: &[u8], width: u32, height: u32, preset: u8, strength: f32) -> Vec<u8>;

// Convenience single-pass sharpness check (Variance of Laplacian on center ROI)
#[wasm_bindgen]
pub fn compute_sharpness(rgba: &[u8], width: u32, height: u32) -> f32;
```

---

## 4. Exact UI/UX Flow & Integration with PicEdit

### 4.1 End-to-End User Flow

```mermaid
flowchart TD
    A["Converter Page (/img-converter) or ?mode=scan"] --> B["'Scan Document' CTA inside/beside FileUploader"]
    B --> C{"getUserMedia available & secure context?"}
    C -->|"Yes"| D["Live Camera Viewfinder (Fullscreen Modal, Obsidian Studio)"]
    C -->|"No / Denied / HTTP"| E["Native Camera Input fallback (accept=image/* capture=environment)"]
    D --> F["10 Hz Worker Detection -> Smoothed Quad SVG Overlay"]
    F -->|"Auto-capture ON & locked >= 1.2s & sharp"| G["Radial Countdown Ring + Haptic/Flash"]
    F -->|"Manual shutter tap"| G
    E --> H["4-Corner Adjust Editor (reuses OverlayHandles sizing + 2.5x Loupe)"]
    G --> H
    H -->|"Confirm corners"| I["Filter Preview (Original / Magic / Shadow / Crisp B&W / Gray)"]
    I -->|"Scan Next (Add Page)"| D
    I -->|"Retake"| D
    I -->|"Done (N pages)"| J["Full-Res Dewarp+Enhance -> conv.addFiles(scannedJpegs)"]
    J --> K["PdfMergePanel opens (or unified Export/Share sheet) with pages pre-ordered"]
    K --> L["1-Tap Share PDF (Android WhatsApp/System Share) or Download PDF"]
```

### 4.2 Screen-by-Screen Wireframes & UX Details

1. **Entry Point in Image Converter**
   - Add an optional `secondaryAction` / slot prop on [`FileUploader.tsx`](../../src/components/FileUploader.tsx#L25-L48) (or render a clean action button directly inside the Converter hero row alongside the uploader — **call `e.stopPropagation()`** so tapping "Scan Document" never triggers the hidden file input!).
   - Style: `min-h-11` (44 px touch target), camera icon + `Scan Document` label, secondary button next to file picker (keeps the existing drag/drop zone uncluttered).
   - Also keep a subtle `Scan` button inside the Converter page header/action bar when items already exist, so users can append another scanned page right into an active PDF batch!
   - Optional PWA shortcut in `public/manifest.json`: `"Scan Document"` → `"img-converter?mode=scan"` (matches existing `?mode=pdf` pattern in [`img-converter/page.tsx`](../../src/app/img-converter/page.tsx#L77-L91)).

2. **Live Camera Viewfinder (`ScannerModal` → `CameraViewfinder`)**
   ```text
   ┌──────────────────────────────────────────┐
   │ [× Close]          [Auto: ON]  [Torch ⚡] │  <- safe-area-inset-top, 44px targets
   │                                          │
   │    ╔══════════════════════════════╗      │
   │    ║   (live <video> full-bleed)  ║      │  <- translucent green quad (#4ade80) when locked
   │    ║   + subtle corner brackets   ║      │     amber (#fbbf24) when searching / unsteady
   │    ║   "Hold steady · 2..."       ║      │     hidden cleanly if no doc found
   │    ╚══════════════════════════════╝      │
   │                                          │
   │  [Upload]    ( ( Shutter ) )   [3 Pages→]│  <- safe-area-inset-bottom
   └──────────────────────────────────────────┘
   ```
   - **Auto-capture state machine:**
     - `searching`: no quad or `score < 0.50`. Hint: `"Point at a document"`.
     - `tracking`: quad locked (`score >= 0.50`), corner velocity high or sharpness low. Hint: `"Hold steady"` / `"Move closer"` (if `areaRatio < 0.20`).
     - `locking`: `maxCornerDelta < 0.018` (normalized) AND `sharpness >= adaptiveMin` for **consecutive frames**: SVG radial ring fills over **1.2 s** (12 detection ticks; cancels gracefully on movement).
     - `captured`: trigger `navigator.vibrate?.(35)` haptic + brief 120 ms white shutter flash → freeze frame → **quick-confirm option**: in multi-page batch mode, either auto-accept into the tray (fast receipt scanning) with tap-thumbnail-to-adjust, OR step directly into 4-corner adjustment (default for Page 1 / first-time users!).
   - **Torch button:** Only shown when `videoTrack.getCapabilities().torch === true` (applied via `videoTrack.applyConstraints({ advanced: [{ torch: next }] })` *after* stream starts — never in initial `getUserMedia` call!).
   - **Coordinate mapping:** `<video>` uses `object-contain` (not `object-cover`!) inside the stage so **zero pixels of a wide document are ever silently cropped off** by the viewport, and SVG quad mapping is a simple uniform scale + center offset matching intrinsic `videoWidth × videoHeight`.
   - **Upload fallback:** Bottom-left `[Upload]` button opens `<input type="file" accept="image/*" multiple>` (and on non-HTTPS / denied permission, displays a clear inline card with **Take Photo** using `<input type="file" accept="image/*" capture="environment">` + **Choose Photo**).

3. **Interactive 4-Corner Perspective Editor (`CornerEditor`)**
   - **Reuses Visual Resizer touch-handle ergonomics** from [`OverlayHandles.tsx`](../../src/img-resizer/components/visual-resizer/parts/OverlayHandles.tsx#L16-L190) and [`useResizeInteraction.ts`](../../src/img-resizer/components/visual-resizer/hooks/useResizeInteraction.ts#L141-L361):
     - Keep `>= 48×48 px` corner hit zones (`CORNER_HIT_EXPAND = 16` around `BRACKET_ARM = 16` or circular 24 px ring + 16 px padding), `touchAction: 'none'`, `setPointerCapture(e.pointerId)`, RAF-gated `pointermove`, `pointercancel` cleanup, and arrow-key nudge (`1 px` / `Shift = 10 px`).
     - *Do NOT reuse axis-aligned `Rect` (`x, y, w, h`)* — perspective quads need **4 independent `(x, y)` points** plus **4 optional edge-midpoint handles** (dragging a midpoint translates that edge segment parallel while clamping inside image bounds and preventing self-intersecting / concave bow-tie quads!).
   - **Corner Magnifier Loupe:** While dragging a corner on touch (or mouse), render a **110×110 px circular canvas loupe** zoomed **2.5×** centered on the finger's exact image coordinate, **offset 84 px upward** (or downward if near the top edge!) with a crisp crosshair — solves fat-finger occlusion on white-on-white receipts.
   - **SVG overlay mask:** `fillRule="evenodd"` dark scrim (`rgba(9,9,11,0.58)`) outside the quad, crisp `2px` border (`#4ade80` valid / `--accent` while dragging), plus subtle rule-of-thirds grid inside the quad using a CSS-projected SVG polygon.
   - **Quick toolbar:** `Auto` (re-run thorough Pass 1–3 detection), `Full` (snap to full image `[0,0..1,1]`), `Rotate 90°`, `Retake`, primary `Next →`.

4. **Filter Preview & Multi-Page Batch Tray (`FilterPreview` + `PageBatchTray`)**
   - Shows the **dewarped** preview (`max 960 px` edge, near-instant WASM pass) with a horizontal scroll strip of 5 filter preset chips: **Magic Color** (default), **Original**, **Shadow-Removed**, **Crisp B&W**, **Grayscale**.
   - Subtle single-line **Strength / Contrast** slider (hidden on `Original`; adjusts `k` on Sauvola `0.10–0.45`, shadow blend on Magic/Shadow).
   - **Remember last chosen filter** in `localStorage` under `picedit:scanner-config:v1` using [`usePersistedConfig`](../../src/lib/settingsStorage.ts).
   - **"Apply to all pages"** toggle when batch has `> 1` page.
   - Bottom actions:
     - `Scan Next` (pushes draft page to batch tray, returns immediately to Live Camera Viewfinder without blocking on full-res export!).
     - `Done (N)` / `Add to PDF (N)` (runs full-res dewarp + enhance in the scanner Worker with progress bar `"Enhancing page 1/3…"`, emits JPEG `File` objects named `scan-page-01.jpg`, `scan-page-02.jpg`, …).

5. **Handoff to Converter → PDF → 1-Tap Share**
   - Calls `conv.addFiles(scannedFiles)` directly in [`useConversion.ts`](../../src/img-converter/hooks/useConversion.ts#L257-L314).
   - If Converter's `outputFormat` is not `'pdf'`, optionally prompts or auto-switches (respecting user preference — e.g. checkbox `"Open PDF Creator"` defaulted ON when launched from `Scan Document`!) and opens [`PdfMergePanel.tsx`](../../src/img-converter/components/PdfMergePanel.tsx#L39-L50) with the new pages appended in scan order.
   - **Preserve Android Chrome fresh-gesture rule:** As already implemented in [`img-converter/page.tsx`](../../src/app/img-converter/page.tsx#L567-L694), if `navigator.share({ files })` returns `'blocked'` after async PDF encoding, surface the prominent **"PDF Ready → Share PDF"** banner so the user completes the share to WhatsApp or another app in 1 tap.
   - **Alignment with `01-ui-ux-and-converter.md`:** Once the unified Export/Share sheet replaces the split `PdfMergePanel` / `Share All`, `onScanComplete` simply appends pages and opens that unified sheet directly — zero coupling to `PdfMergePanel` internals!

---

## 5. Performance, Memory, Security & Mobile Compatibility Budgets

### 5.1 Compute & Frame-Rate Budgets (Mid-Range Android, e.g., Snapdragon 6/7-series single WASM thread)

| Operation | Resolution | Target Latency | Strategy |
| :--- | :--- | :--- | :--- |
| WASM cold init (`scanner_bg.wasm`) | ~35–55 KB raw (~16–24 KB gz) | **< 40 ms** (cached < 10 ms) | Lazy-load only when user taps `Scan Document` (0 KB on page load!) |
| Live frame detect (`mode = 0`) | 512 px max edge (~0.15–0.20 MP) | **15–30 ms** *(throttled to **10 Hz**)* | Reused downscale canvas; skip tick if Worker is busy (`inFlight` gate — zero backlog!) |
| Static upload detect (`mode = 1`, incl. Hough) | 800 px max edge (~0.48 MP) | **35–90 ms** | One-shot in Worker |
| Filter preview (dewarp + enhance) | 960 px max edge (~0.65 MP) | **15–45 ms** | Cache dewarped preview RGBA; preset toggles only re-run `enhance_document` (~5–20 ms)! |
| Full-res dewarp (Q15 bilinear) | A4 @ 300 DPI (`2480×3508`, 8.7 MP) | **120–280 ms** | Bounding-box-only read + Q15 integer bilinear in Worker |
| Full-res `Magic Color` / `Shadow-Removed` | 8.7 MP | **100–200 ms** | 1/8-scale illumination field (saves 64× compute!) |
| Full-res `Crisp B&W` (Chan-Sauvola) | 8.7 MP | **80–160 ms** | Sliding window $\Theta(HW)$, zero `sqrt()`, cache-hot `6 × min(H, W)` bytes |
| End-to-end 1-page full export → JPEG | 8.7 MP | **350–650 ms** | Runs in Worker; UI displays determinate progress |

### 5.2 Memory Caps for 12–50 MP Phone Cameras

A modern 50 MP phone photo decodes to **200 MB** of raw RGBA (`8160 × 6120 × 4`). Two copies + integral images would immediately OOM-kill mobile Safari (~300–512 MB tab cap) or budget Android Chrome!

| Guardrail | Hard Limit | Rationale |
| :--- | :--- | :--- |
| **Max decoded working image edge** | **3508 px** (Print / 300 DPI preset) · **1754 px** (Small / WhatsApp preset) | `2480 × 3508` = exact A4 @ 300 DPI (**8.7 MP = 34.8 MB RGBA**). Downscale oversized uploads immediately via `createImageBitmap(file, { resizeWidth, resizeQuality: 'high' })` when supported, or canvas fallback. |
| **Detection buffer** | `<= 512 px` live / `<= 800 px` static | `< 2.5 MB` RGBA; never transfer full-res frame at 10 Hz! |
| **Batch tray storage** | Store **compressed JPEG Blob** (`q = 0.92`, ~0.6–1.8 MB/page) + tiny `120 px` thumb — **NEVER raw RGBA** | 20 scanned pages stay **~20–30 MB** total in memory instead of 700 MB! |
| **Dewarp source read** | Crop only the quad's bounding box (`[x0, y0, x1, y1]`) | Saves 30–60% RAM on zoomed-out desk shots. |
| **Sauvola auxiliary heap** | `6 × min(H, W)` bytes (Chan 2019) | **15 KB** on 2480×3508 vs. **139 MB** for two `u64` integral images! |
| **Explicit cleanup** | `bitmap.close()`, `stream.getTracks().forEach(t => t.stop())`, `URL.revokeObjectURL(...)` on modal close / retake / page delete | Prevents leaked camera LED and Safari memory pressure. |
| **Single dedicated Scanner Worker** | Pool size = **1** for live detection (prevents fighting CPU / competing WASM heaps); optional short-lived export reuse | Live detection must serialize frames anyway. |

### 5.3 HTTPS, COOP/COEP & Browser Quirks (`getUserMedia`)

- **Secure Context Required:** `navigator.mediaDevices.getUserMedia` is `undefined` outside `https:`, `http://localhost`, or `http://127.0.0.1` (note: LAN testing over `http://192.168.x.x:3000` disables live camera!). Always detect `!window.isSecureContext || !navigator.mediaDevices?.getUserMedia` and gracefully show the native `<input type="file" accept="image/*" capture="environment">` fallback (which Android Chrome & iOS Safari still launch cleanly or via HTTPS tunnel).
- **COOP/COEP Compatibility:** PicEdit's [`public/coi-serviceworker.js`](../../public/coi-serviceworker.js#L19-L56) injects `COOP: same-origin` + `COEP: credentialless`. Local `getUserMedia`, same-origin `wasm/scanner/`, and blob URLs work seamlessly with `credentialless` — no changes to the SW needed.
- **iOS Safari Specifics:**
  - Never pass `focusMode` or `pointsOfInterest` in initial `getUserMedia` constraints — iOS WebKit rejects unknown/unsupported constraints with `OverconstrainedError`! Rely on iOS native continuous autofocus + our VoL sharpness gate.
  - Use `facingMode: { ideal: 'environment' }` (fallback `{ video: true }`) rather than `{ exact: 'environment' }` so tablets/laptops without rear cameras don't crash.
  - Request `width: { ideal: 1920 }, height: { ideal: 1080 }` (higher on devices supporting it; never `min: 1920`).
  - Set `<video playsInline muted autoPlay>` (without `playsInline`, iOS hijacks the viewfinder into fullscreen native player!).
  - Listen to `track.onended` + `document.visibilitychange` — iOS Safari kills camera tracks when switching apps or locking the screen; surface a clean `"Resume Camera"` tap target instead of a black screen.
  - Trigger `getUserMedia` strictly inside a user-gesture click handler (`Scan Document`).
  - Always check `track.getCapabilities?.().torch` before showing the flash button.
- **Privacy & CSP:** Everything runs locally with zero network requests after loading `scanner_bg.wasm`. Compatible with CSP `script-src 'wasm-unsafe-eval'`.

### 5.4 Orientation & EXIF Handling

- **Browser image decoding bug check:** [`conversionWorker.ts`](../../src/img-converter/lib/conversionWorker.ts#L130) (and line 382) calls bare `createImageBitmap(file)`. In our new `scannerWorker.ts`, explicitly pass `{ imageOrientation: 'from-image' }` (wrapped in feature-safe fallback if a browser rejects options) so rotated portrait phone JPEGs (EXIF Orientation `6` / `8`) display and detect upright! *(Also flag updating `conversionWorker.ts` to pass the same option in a separate cleanup task.)*
- **HEIC/HEIF note:** iOS Safari decodes HEIC natively; Chrome/Android desktop browsers often cannot. On decode failure, show an actionable message (`"HEIC photos aren't supported by this browser — use Camera or export as JPEG"`).
- **EXIF `FocalLengthIn35mmFilm` (`0xA405`):** Optional ~40-line zero-dep JPEG APP1/TIFF IFD parser (`exifUtils.ts`) reads tag `0xA405` (with orientation-agnostic max-edge scaling `f = (f35 / 36) * max(w, h)`) so Zhang & He has a realistic smartphone focal prior even on slightly noisy perspective quads! Never fails if stripped (returns `null`).
- **Live video rotation:** Handle `deviceorientation` / `screen.orientation` changes via `ResizeObserver` on the viewfinder container + reading `video.videoWidth` / `video.videoHeight` on every detection tick (Android Chrome swaps `videoWidth`/`videoHeight` dynamically when rotating phone!).

---

## 6. File-by-File Module Plan & Naming Conventions

Matches PicEdit's feature-folder architecture (`src/img-converter/`, `src/img-resizer/`), `*Utils.ts` helpers, `use*.ts` hooks, and `*Worker.ts` / `*WorkerBridge.ts` pattern:

### 6.1 New Rust/WASM Crate & Build Wiring

| Path | Action | Responsibility |
| :--- | :--- | :--- |
| `wasm/scanner/Cargo.toml` | Create | Zero-dep `cdylib` (`wasm-bindgen = "0.2"`, `edition = "2021"`, `wasm-opt = false`) matching `wasm/resizer/Cargo.toml` |
| `wasm/scanner/src/lib.rs` | Create | `#[wasm_bindgen]` exports (`detect_document`, `estimate_output_size`, `dewarp_document`, `enhance_document`, `compute_sharpness`) |
| `wasm/scanner/src/preprocess.rs` | Create | Fixed-point BT.709 grayscale, 5×5 Gaussian blur `[1,4,6,4,1]/16`, area-average downscaler |
| `wasm/scanner/src/edges.rs` | Create | Sobel, NMS, single-histogram adaptive Canny (`high >= 10`), 3×3 dilation |
| `wasm/scanner/src/contours.rs` | Create | In-place Suzuki-Abe border follower, convex hull, RDP simplifier |
| `wasm/scanner/src/hough.rs` | Create | Quantized edge-segment Hough fallback + collinear merge + 3-corner completion |
| `wasm/scanner/src/quad.rs` | Create | Corner sorting (CW + Z-order), convexity/angle checks, weighted scoring heuristic |
| `wasm/scanner/src/homography.rs` | Create | Hartley normalization, 8×8 Gaussian elimination (`f64`), Zhang & He ratio estimation, Q15 bilinear + Catmull-Rom bicubic warp |
| `wasm/scanner/src/enhance.rs` | Create | 1/8-scale Retinex illumination division (`magic`, `shadow`), Chan (2019) sliding-window Sauvola (`bw`), contrast-stretched `gray` |
| `wasm/scanner/src/metrics.rs` | Create | Variance of Laplacian sharpness metric on center ROI |
| `wasm/Cargo.toml` | Modify | Add `"scanner"` to workspace `members` |
| `scripts/build-wasm.mjs` | Modify | Add `'scanner'` to `crates` array (and mark optional with graceful message like `converter`/`resizer`) |
| `public/wasm/scanner/*` | Generated | Built by `bun run build:wasm` (`scanner.js`, `scanner.d.ts`, `scanner_bg.wasm`) |

### 6.2 New Frontend Feature Module (`src/doc-scanner/`)

| Path | Responsibility |
| :--- | :--- |
| `src/doc-scanner/types/index.ts` | `Point`, `Quad` (`[TL, TR, BR, BL]`), `ScanFilterPreset`, `ScannerConfig`, `ScannedDraftPage`, `ScannerStep`, `SCANNER_CONFIG_STORAGE_KEY`, sanitizer |
| `src/doc-scanner/lib/scannerWorker.ts` | Dedicated Web Worker loading `/wasm/scanner/scanner.js` + `_bg.wasm` (using `NEXT_PUBLIC_BASE_PATH` pattern from `conversionWorkerBridge.ts`); handles `detect`, `preview-enhance`, `export-pages` |
| `src/doc-scanner/lib/scannerWorkerBridge.ts` | Single-worker RPC bridge (mirrors `workerPoolBridge.ts` message-ID pattern; drops/cancels stale live `detect` calls so latency never queues!) |
| `src/doc-scanner/lib/quadTrackerUtils.ts` | **1€ Filter** (Casiez et al. 2012) per corner + IoU matching + auto-capture stability countdown state machine |
| `src/doc-scanner/lib/quadGeometryUtils.ts` | Normalized↔viewport coordinate transforms (`object-contain`), convexity/self-intersection guard during drag, edge-midpoint projection, rotate 90° |
| `src/doc-scanner/lib/exifUtils.ts` | Minimal zero-dep JPEG APP1 `FocalLengthIn35mmFilm` (`0xA405`) reader (returns `number \| null`) |
| `src/doc-scanner/lib/cameraUtils.ts` | `getUserMedia` wrapper (`ideal: 'environment'`), secure-context check, capability-guarded `torch` toggle, safe track teardown |
| `src/doc-scanner/hooks/useCameraStream.ts` | Manages `<video>` stream lifecycle, `visibilitychange` + `track.onended` recovery, torch state, error states |
| `src/doc-scanner/hooks/useDocumentScanner.ts` | Orchestrates scanner modal state (`camera` → `crop` → `filter` → `exporting`), batch draft pages, persisted filter prefs (`usePersistedConfig`), live 10 Hz detection loop, full-res batch export to `File[]` |
| `src/doc-scanner/components/ScannerModal.tsx` | Fullscreen `createPortal` modal (`100dvh`, `env(safe-area-inset-*)`, Escape/back guard, body scroll lock, lazy-mounted only when open) |
| `src/doc-scanner/components/CameraViewfinder.tsx` | `<video playsInline muted autoPlay>`, transparent `<canvas>` + SVG live quad overlay, auto-capture countdown ring, torch/upload/shutter/batch controls, HTTP/denied native-camera fallback UI |
| `src/doc-scanner/components/CornerEditor.tsx` | Interactive 4-corner + 4-edge-midpoint perspective editor (reuses `BRACKET_ARM`/`CORNER_HIT_EXPAND` sizing constants from `src/img-resizer/components/visual-resizer/utils/types.ts` & pointer-capture pattern), 2.5× magnifier loupe, keyboard nudge, Auto/Full/Rotate toolbar |
| `src/doc-scanner/components/FilterPreview.tsx` | Cached dewarped preview canvas + 5 preset chips (`Magic Color`, `Original`, `Shadow-Removed`, `Crisp B&W`, `Grayscale`) + strength slider + `Apply to all` toggle + `Scan Next` / `Done (N)` |
| `src/doc-scanner/components/PageBatchTray.tsx` | Compact horizontal thumbnail strip inside viewfinder/filter views to jump back to adjust, reorder, or delete draft pages |

### 6.3 Minimal Edits to Existing PicEdit Files

| Path | Exact Change |
| :--- | :--- |
| `src/components/FileUploader.tsx` | Optional `extraAction?: React.ReactNode` prop rendered cleanly with `stopPropagation()` (keeps uploader generic for Compressor/Resizer/BG Remover) |
| `src/app/img-converter/page.tsx` | Render `Scan Document` button in Converter mode (both on uploader and compact button in active action bar); lazy-mount `<ScannerModal>` via `next/dynamic(..., { ssr: false })` so **0 KB** ships on initial Converter load! Handle `?mode=scan` query param alongside `?mode=pdf` (`lines 77–91`); on `onComplete(files)` call `conv.addFiles(files)` and open `PdfMergePanel` (with `pdf` format option) |
| `src/img-converter/lib/conversionWorker.ts` | *(Optional recommended fix)* Pass `{ imageOrientation: 'from-image' }` safely to `createImageBitmap(file)` at lines `130` & `382` |
| `public/manifest.json` | *(Optional, coordinate with UI/PWA plan)* Add `"Scan Document"` shortcut → `"img-converter?mode=scan"` |

> **Reuse note:** Zero edits required in `src/img-converter/lib/pdfBuilder.ts`, `src/img-converter/hooks/useConversion.ts`, or `src/lib/shareUtils.ts`! Scanned pages reuse the exact existing PDF creation and Web Share pipeline.

---

## 7. Phased Milestones

### Phase 1 — Pure-Rust Core + MVP Static Photo Crop & Dewarp
- Create `wasm/scanner/` (`preprocess`, `edges`, `contours`, `quad`, `homography`, `lib.rs`) + unit tests in Rust (`cargo test`).
- Wire `wasm/Cargo.toml` and `scripts/build-wasm.mjs`; verify `scanner_bg.wasm <= 60 KB` raw.
- Build `scannerWorker.ts`, `scannerWorkerBridge.ts`, `quadGeometryUtils.ts`, `exifUtils.ts`, `CornerEditor.tsx` (with 2.5× magnifier loupe), `ScannerModal.tsx` (starting with file/native-camera input).
- Wire `Scan Document` entry point in `img-converter/page.tsx` → `conv.addFiles()` → `PdfMergePanel` → Share PDF.
- **Exit gate:** Upload/take skewed phone photo → auto-detected quad appears → drag any corner with loupe → dewarp produces upright rectangular JPEG → 1-tap Share PDF works on Android Chrome.

### Phase 2 — Live Camera Viewfinder + Smoothed Quad Overlay
- Add `cameraUtils.ts`, `useCameraStream.ts`, `CameraViewfinder.tsx`, and `quadTrackerUtils.ts` (1€ Filter + IoU gating).
- Integrate `getUserMedia` rear camera, capability-guarded torch toggle, `object-contain` uniform mapping, 10 Hz throttled detection, `visibilitychange`/`track.onended` recovery, and insecure-HTTP/denied fallback to `<input type="file" capture="environment">`.
- **Exit gate:** Live green quad tracks an A4 sheet smoothly with no jitter and no UI jank on Android Chrome & iOS Safari.

### Phase 3 — Auto-Capture Stability, Sharpness Gate & Multi-Page Batch Tray
- Implement `metrics.rs` (Variance of Laplacian ROI), Hough segment-intersection fallback (`hough.rs`), auto-capture radial countdown ring (1.2 s lock), haptic vibrate + shutter flash, and `PageBatchTray.tsx` (`Scan Next` loop + quick review/delete).
- Persist scanner preferences in `localStorage` (`picedit:scanner-config:v1`).
- **Exit gate:** Scan 5-page stack hands-free (or via shutter) → edit page 3's corner → emit 5 clean JPEGs directly into Converter PDF creator → share single PDF.

### Phase 4 — Scan Enhancement Presets (`enhance.rs`)
- Implement `Shadow-Removed` (1/8-scale closing + blur + Retinex luminance division), `Magic Color` (white/black clip + chroma + unsharp), `Grayscale` (stretch), and **Chan (2019)** sliding-window **Sauvola B&W** (`6 × min(H, W)` auxiliary bytes, zero `sqrt()`).
- Add `FilterPreview.tsx` with cached dewarped preview canvas for instant preset switching + strength slider + `Apply to all`.
- **Exit gate:** Unevenly lit shadow receipt turns crisp & legible in `Magic Color` and `Crisp B&W`; 8.7 MP peak WASM memory delta stays `< 80 MB`.

### Phase 5 — *(Optional / Deferred)* Tiny ML Fallback (`wasm_nn` + DocCornerNet-LEAN)
- **Trigger criteria:** Only build if Phase 1–4 classical recall on cluttered/white-on-white benchmark photos falls below **85% IoU >= 0.85**.
- Design: Lazy-loaded optional chunk (`~70 KB` custom `wasm_nn` engine + `1.74 MB` `doccornernet_lean.bin` self-hosted in `public/models/` or opt-in fetch, MIT licensed), **no `onnxruntime-web`**, leveraging PicEdit's existing `COOP`/`COEP` headers for `1.4–1.7 ms` 4-thread inference!

---

## 8. Verification Plan, Acceptance Criteria & Test Set

### 8.1 Rust Unit & Integration Tests (`cargo test -p scanner`)
- **Synthetic homography round-trip:** Generate a crisp grid/checkerboard rect, apply known perspective transform (yaw ±35°, pitch ±25°), run `detect_document` + `estimate_output_size` + `dewarp_document`, assert corner error `<= 2 px` on 800 px image and aspect-ratio error `<= 3%` (Zhang & He!).
- **Near-parallel & collinear guards:** Fronto-parallel square (`k2 ≈ k3 ≈ 1`), degenerate collinear quad, tiny `4×4` image, covered-lens flat frame (`std = 0.5`) — none panic or invert thresholds.
- **Chan-Sauvola correctness:** Compare `enhance_document(..., preset=3)` output pixel-for-pixel against naive $O(HWwh)$ reference Sauvola across odd widths, tall images ($H > W$), wide images ($W > H$), and `255` boundary intensities.
- **Shadow removal sanity:** Multiply clean black-on-white text by a linear 0.35→1.0 brightness gradient; assert output background uniformity within ±8 LSB while text contrast ratio remains `>= 6:1`.
- **Hough fallback:** Synthetic page with 1 corner masked by a solid rectangle; assert Pass 3 recovers the missing corner within `<= 6 px`.

### 8.2 Real-World Benchmark & Device Matrix (20+ Test Photos)
- **Categories (at least 2 photos each):**
  1. Clean A4 printed page on dark wood desk (baseline)
  2. White receipt on light beige / white marble counter (low contrast)
  3. Strong diagonal phone/hand shadow across page (shadow removal + Sauvola)
  4. Skewed 30–40° camera angle (Zhang & He aspect ratio + bicubic text sharpness)
  5. Thumb/finger occluding one edge or corner (Hough completion / drag loupe)
  6. Handwritten notebook page / colored highlighter / blue ink stamp (`Magic Color` hue preservation)
  7. Glossy laminated ID card with specular glare
  8. Dark mode dim room capture (high ISO noise + torch test)
  9. Crumpled / slightly curled receipt
  10. 12 MP & 50 MP portrait JPEG photos (EXIF Orientation `6`, memory cap check)
- **Optional public regression datasets:** SmartDoc 2015 Challenge 1 subset (`zenodo.org/record/1230218`) for video-frame IoU tracking; DocCornerDataset (`huggingface.co/datasets/mapo80/DocCornerDataset`) for static corner error if Phase 5 is evaluated.

### 8.3 Acceptance Criteria (Definition of Done)
- [ ] `public/wasm/scanner/scanner_bg.wasm` is **`<= 60 KB` uncompressed** (**`<= 25 KB` gzipped**), zero new runtime npm dependencies in `package.json`.
- [ ] `0 KB` scanner JS/WASM downloaded on `/img-converter` initial load (verified via Next.js build output / Network tab until `Scan Document` is tapped).
- [ ] Classical quad detector hits **mean IoU `>= 0.85`** on clean/moderate photos (Categories 1, 3, 4, 6, 8) and returns usable manual-edit fallback (`isValid: false`) without crashing on hard photos.
- [ ] **Live viewfinder:** `<= 35 ms` median detection per frame at 10 Hz throttle on mid-range Android Chrome; no dropped scroll/button responsiveness; torch only shown when supported; graceful `capture="environment"` fallback on non-HTTPS and denied permissions.
- [ ] **Corner editor:** `>= 48×48 px` corner hit zones, smooth drag with zero page scroll (`touch-action: none`), unobstructed 2.5× magnifier loupe, bow-tie self-intersection blocked.
- [ ] **Enhancement memory:** Peak WASM linear memory during 8.7 MP Chan-Sauvola + Magic Color export `< 80 MB`; zero leaked object URLs or active camera LEDs after closing modal.
- [ ] **Integration:** 5 scanned pages pass through `conv.addFiles()` → `PdfMergePanel` → valid multi-page PDF 1.4 → Android Chrome direct Share sheet (WhatsApp-compatible `application/pdf`).
- [ ] `bun run lint`, `bun run check:rust`, `cargo test --manifest-path wasm/Cargo.toml -p scanner`, and `bun run build` pass cleanly.

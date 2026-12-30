# PicEdit

Privacy-first, browser-native image studio powered by **Next.js 16** (`output: 'export'`), **React 19**, **TypeScript (strict)**, **Tailwind CSS v4**, and **6 Rust/WASM crates**. Zero backend, zero uploads, zero watermarks.

## Tools Included

- **Format Converter, PDF Builder & Document Scanner (`/img-converter`)** — Mixed-format batch conversion (JPEG, PNG, WebP, AVIF, BMP, TIFF, ICO, PDF, SVG tracing), multi-page PDF merge with direct binary Web Share, live/uploaded **Document Capture & Scanner** (1€ Filter quad tracking, Hough fallback, Hartley DLT perspective warp, Chan 2019 Sauvola B&W / Magic Color / Shadow-Removed filters), and persisted settings.
- **Background Remover (`/bg-remover`)** — 3-mode pipeline: **Instant (0 MB)** pure-Rust border-prior CIELAB cutout + chroma despill, AI segmentation modes (exact download sizes & cache indicators), RGB 3×3 fast guided filter (**He & Sun 2015**), **Germer et al. (2020)** foreground decontamination, opt-in hard-edge logo mode, keep/erase/magic-wand locks, halo-check preview backdrops, passport/ID presets, and direct share.
- **Image Compressor (`/img-compressor`)** — Pure-Rust native PNG encoder (indexed `PLTE`/`tRNS` 1/2/4/8-bit, Zeng palette reordering, hoisted filter scoring + trial-deflate, optional hidden-alpha RGB clearing), **Wang (2003)** 5-scale MS-SSIM verification, 7-class auto-classifier, tile-gated denoise (off by default on PNG), metadata stripping, and closed-loop Target-KB budgeting (`minBytes`/`maxBytes`).
- **Image Resizer (`/img-resizer`)** — Linear-light `f32` resampling (Lanczos-3, Mitchell-Netravali, Catmull-Rom, Bilinear), premultiplied alpha + opaque fast path, adaptive luminance USM, native WASM `fit: 'cover'` crop-and-resize, **0-MB Hou & Zhang (2007)** 64×64 FFT saliency smart crop + heatmap overlay, **2026 social & ID/visa/exam preset packs**, safe-zone overlays, smart background fill, **Multi-Platform Pack**, **Seamless Carousel Slicer**, Focal-Point Pin, batch rename templates, and Target-KB encoding.

## Highlights

- **100% client-side static SPA** — deploys cleanly to GitHub Pages (`/PicEdit`) or Vercel (`/`)
- **Offline-ready COOP/COEP Service Worker** (`public/coi-serviceworker.js`) with versioned shell/static/WASM caches
- **Production hardening** — mobile-clamped `WorkerPoolBridge` with idle shutdown & shared `WebAssembly.Module` caching, streaming ZIP (`showSaveFilePicker` + chunked `Blob`), magic-byte sniffing & 100 MP bomb guard, SVG XSS sanitizer, route `ErrorBoundary`s, and local privacy-preserving Diagnostics Drawer (`Ctrl+Shift+D`)
- **Obsidian Studio / Dusk Terracotta** WCAG-AA design system (`Outfit` + `Fira Code`, `motion/react`)

## Tech Stack

- **Next.js 16.1.6** (App Router, static export) + **React 19** + **TypeScript 5 (strict)**
- **Tailwind CSS v4** (CSS-first `@theme inline`)
- **Motion** (`motion/react`)
- **Rust + wasm-pack** (6 zero-`unsafe` workspace crates, strict `clippy::all`/`pedantic`)
- **Bun** runtime & package manager, **oxlint** + **oxfmt**

## Project Structure

```text
src/app/                    # Thin route shells, layouts, error boundaries
src/features/<tool>/        # bg-remover, img-compressor, img-resizer, img-converter
                            # (components/, hooks/, lib/, types/, index.ts)
src/components/             # Shared UI components (zero feature imports)
src/hooks/                  # Shared React hooks (batch, persistence, share capability)
src/lib/                    # Shared pure utilities + src/lib/tests/
src/types/                  # Shared TypeScript & WASM contracts
wasm/                       # Rust workspace (6 active crates)
scripts/                    # wasm-hash, fetch-wasm, build-wasm, format, preview
public/                     # Static icons, OG image, PWA screenshots, manifest, SW
```

## Rust/WASM Crates

| Crate | Purpose |
| --- | --- |
| `pre-refinement` | Optional CLAHE, denoise, and float-ratio sharpen |
| `post-refinement` | Scaled trimap, RGB 3×3 guided filter, Germer 2020 decontamination, Tier-0 classic cutout, magic wand |
| `compressor` | Native PNG/DEFLATE, Oklab quantizer + Zeng order, 5-scale MS-SSIM, 7-class classifier, metadata stripper |
| `resizer` | Linear-light Lanczos-3 / Mitchell / Catmull-Rom / Bilinear, USM, Hou & Zhang 2007 saliency smart crop |
| `converter` | Alpha composite, BMP, ICO, TIFF decode/encode, AVIF (`ravif`), SVG tracing (`vtracer`) |
| `scanner` | Document quad detection, Hough fallback, Hartley DLT homography warp, Chan 2019 Sauvola B&W & scan filters |

Generated binaries under `public/wasm/` are **not** committed to git. `scripts/build-wasm.mjs` compiles into `wasm/<crate>/pkg` with `--no-gitignore --no-pack` and copies strictly `*.wasm`, `*.js`, and `*.d.ts`. CI and Vercel fetch SHA-256 verified hash-tagged GitHub Release archives via `scripts/fetch-wasm.mjs`.

## Local Development

### Prerequisites

- **Bun** 1.2+
- *(Optional)* **Rust** (`1.100.1`) + `wasm32-unknown-unknown` target + `wasm-pack` (`0.15.2`) if rebuilding WASM locally

### Setup & Run

```bash
bun install --frozen-lockfile
bun run fetch:wasm   # Download verified WASM release (or local Rust fallback)
bun run dev          # Live dev server at http://localhost:3000
```

### Verification Commands

```bash
bun run lint
bun run format:check
bun run typecheck
bun test --coverage
bun run build:next                         # Root build (./out)
PAGES_BASE_PATH=/PicEdit bun run build:next  # GitHub Pages subpath build
bun run preview                            # Serve ./out locally

# Rust workspace checks
cargo fmt --manifest-path wasm/Cargo.toml --all -- --check
cargo clippy --manifest-path wasm/Cargo.toml --workspace --all-targets --all-features -- -D warnings
cargo test --manifest-path wasm/Cargo.toml --workspace
```

## Contributing

1. Read [AGENTS.md](AGENTS.md) for architecture boundaries, style conventions, and test placement (`tests/` subfolders).
2. Branch from `main` (`feat/...`, `fix/...`, `chore/...`, `refactor/...`) and open a Pull Request (no direct pushes to `main`).
3. Run the verification commands above before requesting review.

## License

Licensed under the **PolyForm Noncommercial License 1.0.0** — see [LICENSE](LICENSE) and [NOTICE](NOTICE).

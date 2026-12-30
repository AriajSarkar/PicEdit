# PicEdit — UI/UX & Image Converter Plan

> **Scope:** Plan-only specification covering design system & accent contrast, Image Converter primary flow / mixed-format batching / unified export-share sheet, Landing 5-card grid & hero hierarchy, full parity across BG Remover / Compressor / Resizer / shared components, and programmatic SEO + PWA Rich Install assets.
>
> **Cross-references:**
> - Document Capture / Scanner integration slot: [`docs/plan/02-document-capture-scanner.md`](./02-document-capture-scanner.md)
> - Module renames (`settingsStorage.ts` → `storageUtils.ts`, `zipUtil.ts` → `zipUtils.ts`) & lint/TS strictness: [`docs/plan/03-repo-tooling-structure.md`](./03-repo-tooling-structure.md)
> - Caching, memory caps, batching & SVG XSS hardening: [`docs/plan/04-production-engineering.md`](./04-production-engineering.md)

---

## Table of Contents

1. [Executive Summary & Competitive Benchmark](#1-executive-summary--competitive-benchmark)
2. [Remove Hanging Pill Badges & Clean Up Page Hierarchy](#2-remove-hanging-pill-badges--clean-up-page-hierarchy)
3. [Dimmer, Calmer Copper/Terracotta Accent Palette (WCAG Verified)](#3-dimmer-calmer-copperterracotta-accent-palette-wcag-verified)
4. [Single Primary Convert Flow ("2 Convert Buttons — Keep One")](#4-single-primary-convert-flow-2-convert-buttons--keep-one)
5. [Dynamic Sticky Bottom Bar (Never Hardcode PDF)](#5-dynamic-sticky-bottom-bar-never-hardcode-pdf)
6. [Unified One-Way Export & Share Sheet (`<ExportSheet>`)](#6-unified-one-way-export--share-sheet-exportsheet)
7. [Per-File Output Format Override (Mixed-Format Batch Queue)](#7-per-file-output-format-override-mixed-format-batch-queue)
8. [Landing Page: Balanced 5-Card Grid & Hero CTA Hierarchy](#8-landing-page-balanced-5-card-grid--hero-cta-hierarchy)
9. [Desktop-Visible `ShareButton` Matrix (All 4 Tools)](#9-desktop-visible-sharebutton-matrix-all-4-tools)
10. [Full Tool Parity & Shared Component Deduplication](#10-full-tool-parity--shared-component-deduplication)
11. [Programmatic OG Image, PWA Rich Install Screenshots, `robots.txt` & `sitemap.xml`](#11-programmatic-og-image-pwa-rich-install-screenshots-robotstxt--sitemapxml)
12. [Phased Execution Checklist & Acceptance Criteria](#12-phased-execution-checklist--acceptance-criteria)

---

## 1. Executive Summary & Competitive Benchmark

### Key Problems Found in Code Audit

| # | Area | Exact Location | Issue |
| --- | --- | --- | --- |
| 1 | Hanging pill badges | `src/app/img-converter/page.tsx:220-227`, `src/app/img-compressor/page.tsx:93-98`, `src/app/img-resizer/page.tsx:613-618`, `src/app/_components/HeroSection.tsx:7-12` | Pulsing pill badge sits above every `<h1>`, adding visual clutter and wrapping awkwardly on narrow viewports (320–380px). |
| 2 | Accent & muted contrast | `src/app/globals.css:17-21,31-39,125` | Current `#e07a5f` fails WCAG AA with white button text (**2.95:1**). `--text-muted: #6b6a7a` fails AA on all 3 dark surfaces (**3.76 / 3.50 / 3.21**). `text-white/40` in `EditorToolbar.tsx` fails AA (**3.81:1** on `#131316`). |
| 3 | Duplicate Convert / PDF CTAs | `src/app/img-converter/page.tsx:403-445,499-511,879-887,926-959` | On mobile, **both** inline and sticky `Convert All (N)` render; `Create PDF (N)` sits right beside `Convert All (N)` even when `outputFormat === 'pdf'`, creating competing primary actions. |
| 4 | Hardcoded PDF in sticky bar | `src/app/img-converter/page.tsx:926-959` | Sticky bar always renders a `PDF` / `Create PDF` button regardless of `conv.config.outputFormat` (default is `'png'` at `src/img-converter/types/index.ts:62`). Also `?mode=pdf` at lines `79-85` silently overwrites `localStorage`. |
| 5 | Split Share/Export paths | `src/app/img-converter/page.tsx:484-511,635-667,890-959`, `src/img-converter/components/PdfMergePanel.tsx:569-624` | Users hit 4 separate Share entry points across two mental models ("Share All" separate files vs "Share PDF" merged file inside `PdfMergePanel` and `PDF Ready` banner). |
| 6 | Single global output format | `src/img-converter/hooks/useConversion.ts:205-212` | `processFn` forces `configRef.current` onto every item; mixed batches (e.g., doc → PDF, photo → PNG) are impossible. |
| 7 | Unbalanced 5-card landing grid | `src/app/_components/ToolCards.tsx:19`, `src/app/_data/landing.tsx:94-112` | `lg:grid-cols-4` orphans `AI Image Upscaler` alone on row 2; `opacity-50` looks broken; `<div href={tool.href}>` passes an invalid `href` prop to a `<div>`; `"Get started"` is `opacity-0` until hover (invisible on touch). |
| 8 | Missing `ShareButton` / parity | `src/app/img-resizer/page.tsx:517`, `src/app/img-compressor/page.tsx`, `src/app/bg-remover/page.tsx:238`, `src/bg-remover/components/EditorToolbar.tsx` | Resizer hides `ShareButton` behind `{canShare && ...}`; Compressor lacks persistence, Reset, Share, collapsible mobile Settings, sticky bar, and `flex-wrap` on action bar (`line 178`); BG Remover has `lg:grid-cols-[1fr,340px]` comma bug (`line 238`), no `ShareButton`, and no export prefs persistence. |
| 9 | Missing SEO & Rich Install assets | `public/` (`og-image.png`, `robots.txt`, `sitemap.xml`, `screenshots/` absent) | `src/app/layout.tsx:66,80` references a non-existent `og-image.png`; `public/manifest.json` omits `screenshots` for Chrome Android/Desktop Rich Install UI. |

### Best-in-Class Reference Comparison

| Benchmark Tool | Pattern Worth Adopting | Anti-Pattern to Avoid |
| --- | --- | --- |
| **Squoosh** | Calm dark studio chrome; zero decorative badges above controls; single focused export CTA tied directly to the current codec. | Single-file-only workflow (PicEdit must preserve batch queueing). |
| **iLoveIMG / iLovePDF** | Single thumb-zone sticky primary button on mobile whose verb matches the exact target action (e.g., *Convert to JPG*, *Merge PDF*); crisp page-order UI. | Aggressive modal upsells, cluttered multi-button toolbars, split download/share confusion. |
| **TinyPNG** | Minimal friction between upload and completion; clean compact row status + single batch download trigger. | Auto-converting before the user picks a target format in a multi-format converter (where wrong-format auto-runs waste CPU/battery). |
| **CloudConvert / FreeConvert** | **Cascading defaults with row-level override**: global "Convert all to…" bar + inline per-row format chip; changing global preserves explicit per-row overrides. | Overwhelming 200-option nested dropdowns or hidden gear menus required just to switch one file to PNG. |
| **Adobe Express** | Unified **Export & Share** drawer/sheet (one button → one sheet → clear format/destination choice) with native dark surface hierarchy and subtle micro-feedback. | Account walls and cloud-link-first share defaults. |
| **CamScanner** | Document-first **Merge → Single PDF → Direct WhatsApp Share** handoff on mobile (single PDF avoids Android multi-file intent drops). | Watermarks, aggressive upsell banners, crowded bottom nav bars. |
| **Birme** | Fast inline batch queue where settings live in one predictable rail and one master CTA executes the queue. | Desktop-only ergonomics without thumb-zone sticky mobile CTA. |

---

## 2. Remove Hanging Pill Badges & Clean Up Page Hierarchy

### Exact Elements to Remove / Replace

1. **`src/app/img-converter/page.tsx:220-227`** — delete the pulsing `inline-flex ... rounded-full border border-accent/20 bg-accent/5` badge (`100% Local · Batch · PDF & Share` / `100% Local · Rust WASM · SVG`).
2. **`src/app/img-compressor/page.tsx:93-98`** — delete the pulsing pill badge (`Rust WASM · Perceptual Optimization · Batch Processing`).
3. **`src/app/img-resizer/page.tsx:613-618`** — delete the pulsing pill badge (`Social Presets · Batch Resize · High Quality`).
4. **`src/app/_components/HeroSection.tsx:7-12`** — remove the rounded pill container and pulsing `bg-success` dot (`100% free · No sign-up · Runs in your browser`), which competes with the hero `<h1>` and duplicates the `100% Private` / `Free Forever` feature cards.
5. **`src/app/globals.css:434-438`** — delete `.badge-dot` (unused once pills are removed).
6. **Note on `Saved locally` pills** (`src/app/img-converter/page.tsx:776-780,831-835`, `src/app/img-resizer/page.tsx:425-429`): keep the *signal* (everyday users appreciate knowing settings persist), but downgrade from bordered green pill badges to quiet inline micro-copy (`text-[11px] text-muted`) with a tiny check icon — zero visual competition with the primary CTA.

### Replacement Typography Hierarchy

Match the clean uppercase eyebrow already used by `ToolCards.tsx:9`, `FeaturesGrid.tsx:9`, and `ComparisonTable.tsx:9` (or omit the eyebrow entirely on tool pages so the upload zone moves **~40–56px higher** above the fold on 390×844 phones!).

- **Landing Hero (`src/app/_components/HeroSection.tsx`):**
  ```tsx
  <p className="text-xs font-medium uppercase tracking-[0.14em] text-accent-text mb-4">
  	Free &middot; Private &middot; Runs in your browser
  </p>
  <h1 className="text-4xl sm:text-5xl md:text-6xl lg:text-7xl font-bold tracking-tight leading-[1.08] mb-5">
  	Image tools that
  	<br />
  	<span className="text-gradient">others charge for.</span>
  </h1>
  ```
  - No border box, no pill background, no pulsing dot, no awkward multi-line pill wrap on 320px screens.

- **Tool Pages (`img-converter`, `img-compressor`, `img-resizer`, via shared `<ToolPageHero>`):**
  ```tsx
  <div className="text-center mb-5 sm:mb-7 px-1">
  	<h1 className="text-2xl min-[380px]:text-3xl sm:text-4xl font-bold tracking-tight mb-2 leading-tight">
  		<span className="text-gradient">{title}</span>
  	</h1>
  	<p className="text-secondary text-xs sm:text-sm max-w-lg mx-auto leading-relaxed">
  		{subtitle}
  	</p>
  	<p className="text-[11px] text-muted mt-1.5">{metaLine}</p>
  </div>
  ```
  - Example `metaLine` for Converter: `100% local · Batch · JPEG, PNG, WebP, AVIF, BMP, TIFF, ICO, PDF`.
  - Notice `subtitle` uses `text-secondary` (**7.73:1** on `#09090b`) instead of `text-muted` (previously **3.76:1**!), while `metaLine` uses updated `--text-muted: #8b8a99` (**5.87:1**).

---

## 3. Dimmer, Calmer Copper/Terracotta Accent Palette (WCAG Verified)

### Mathematical Proof: Why PicEdit Must Split Fill vs Text Tokens

All WCAG 2.1 contrast ratios below were computed directly with the standard sRGB relative-luminance formula.

A single hex cannot pass WCAG AA (`≥ 4.5:1`) against **both** `#ffffff` button text **and** `#1c1c21` (`--bg-elevated`):
- For `cr(#ffffff, L) ≥ 4.5`: `L + 0.05 ≤ 1.05 / 4.5 = 0.2333`
- For `cr(L, #1c1c21) ≥ 4.5`: `L + 0.05 ≥ 0.0619 × 4.5 = 0.2786`
- **No single luminance satisfies both inequalities simultaneously.**

That is why PicEdit's current single `--accent: #e07a5f` fails on `.btn-primary` with white text (**2.95:1** — even below WCAG large-text AA `3.0:1`), while also feeling overly bright/coral on dark OLED screens (HSL saturation **67.5%**, lightness **62.5%**).

**Solution:** Use a **two-token split** (standard in dark-mode design systems like Radix, Primer Dark, and Linear):
- `--accent` / `--accent-hover`: dimmer, lower-saturation copper/terracotta for **fills, primary buttons (with white text), active pills, sliders, and borders**.
- `--accent-text`: softly lifted desaturated clay for **text, links, inline icons, and soft-tinted badges** on `#09090b` / `#131316` / `#1c1c21` / `accent-soft`.

### Existing Neutral Token Audit (Plus Required Fix)

| Token | Hex | vs `#09090b` | vs `#131316` | vs `#1c1c21` | Status |
| --- | --- | ---: | ---: | ---: | --- |
| `--foreground` | `#f0eff4` | **17.39:1** | **16.21:1** | **14.84:1** | Pass AAA |
| `--text-secondary` | `#a1a0ae` | **7.73:1** | **7.20:1** | **6.59:1** | Pass AA/AAA |
| `--text-muted` *(current)* | `#6b6a7a` | 3.76:1 | 3.50:1 | 3.21:1 | **FAIL AA** |
| **`--text-muted` *(proposed)*** | **`#8b8a99`** | **5.87:1** | **5.47:1** | **5.00:1** | **Pass AA everywhere** |
| `white/40` on `#131316` *(EditorToolbar)* | `#717173` | 4.08:1 | 3.81:1 | 3.48:1 | **FAIL AA** → replace with `text-secondary`/`text-muted` |

### Candidate Calm Copper/Terracotta Palettes

| Palette | Tokens (HSL of fill) | `white` on fill / hover / dark | `--accent-text` on `#09090b` / `#131316` / `#1c1c21` | `--accent-text` on `accent-soft` (12%) over p / s / e | Fill border vs p / s / e (WCAG 1.4.11 ≥ 3.0) | Verdict |
| --- | --- | --- | --- | --- | --- | --- |
| **Current (Hot Copper)** | `#e07a5f` / `#c9613f` / `#e07a5f` *(S 67.5%, L 62.5%)* | **2.95** / **3.99** / 5.79 | 6.74 / 6.29 / 5.75 | 5.91 / 5.38 / 4.85 | 6.74 / 6.29 / 5.75 | Too loud; fails white-text AA on fill & midpoint |
| **Option A: Dusk Terracotta** *(RECOMMENDED)* | fill `#a8573e` · hover `#904832` · deep `#783a27` · text `#cf856c` *(S 46.1%, L 45.1%)* | **5.12** / **6.65** / **8.63** | **6.84** / **6.38** / **5.84** | **6.32** / **5.77** / **5.24** | **3.88** / **3.62** / **3.31** | **Best overall** — 21% calmer saturation, passes AA/AAA everywhere, keeps PicEdit's copper identity |
| **Option B: Muted Clay** | fill `#b25d44` · hover `#994e38` · deep `#7f3f2d` · text `#d48d75` *(S 44.7%, L 48.2%)* | **4.62** / **6.00** / **7.92** | **7.45** / **6.95** / **6.36** | **6.82** / **6.22** / **5.64** | **4.30** / **4.01** / **3.67** | Passes AA, slightly warmer/brighter; less margin on white text |
| **Option C: Warm Bronze** | fill `#9c5a3c` · hover `#854b31` · deep `#6e3d27` · text `#cc9070` *(S 44.4%, L 42.4%)* | **5.33** / **6.89** / **8.90** | **7.38** / **6.88** / **6.30** | **6.79** / **6.22** / **5.69** | **3.73** / **3.48** / **3.19** | Calmest / earthiest; slightly browner-bronze (H 18.8° vs 14.2°) |
| *Alternative (Rejected): Dark-Text Copper* | fill `#c47254` · hover `#b86649` · text `#dc967c` *(dark `#09090b` btn text)* | `dark` **5.57** / **4.77** | 8.24 / 7.68 / 7.03 | 7.35 / 6.72 / 6.07 | 5.57 / 5.19 / 4.75 | Rejected: dark text on copper buttons feels flat on obsidian and requires changing all button/logo contrast conventions |

### Recommended `src/app/globals.css` Token Diff (Option A — Dusk Terracotta)

```css
/* Replace lines 17-21, 31-44, 62-64, 124-130, 141-177, 301-320, 387-390, 425-432 */
:root {
	--text-muted: #8b8a99;                 /* was #6b6a7a (AA fix: 5.87 / 5.47 / 5.00) */
	--accent: #a8573e;                     /* was #e07a5f (calm terracotta fill; white text 5.12:1) */
	--accent-hover: #904832;               /* was #c9613f (white text 6.65:1) */
	--accent-text: #cf856c;                /* NEW: links, active text, icons (6.84 / 6.38 / 5.84) */
	--accent-soft: rgba(168, 87, 62, 0.14);
	--accent-glow: rgba(168, 87, 62, 0.22);

	--gradient-warm: linear-gradient(135deg, #a8573e 0%, #904832 55%, #783a27 100%);
	--gradient-hero: linear-gradient(
		135deg,
		#a8573e 0%,
		#964d36 35%,
		#803f2c 70%,
		#693223 100%
	);
	--gradient-glow: radial-gradient(
		ellipse at 50% 0%,
		rgba(168, 87, 62, 0.10) 0%,
		transparent 60%
	);
}

@theme inline {
	--color-accent: var(--accent);
	--color-accent-hover: var(--accent-hover);
	--color-accent-text: var(--accent-text);
	--color-accent-soft: var(--accent-soft);
}

.text-gradient {
	background: linear-gradient(135deg, #cf856c 0%, #d9a087 50%, #b86c52 100%);
	-webkit-background-clip: text;
	-webkit-text-fill-color: transparent;
	background-clip: text;
}

.btn-primary {
	background: var(--gradient-warm);
	color: #ffffff;
	box-shadow: 0 2px 10px rgba(168, 87, 62, 0.22);
}

.btn-primary:hover {
	box-shadow: 0 4px 16px rgba(168, 87, 62, 0.30);
}

::selection {
	background: rgba(168, 87, 62, 0.32);
	color: #ffffff;
}
```

### Additional Hardcoded Hex Locations to Sync

| File & Line | Current | Target |
| --- | --- | --- |
| `src/app/layout.tsx:23` | `themeColor: '#e07a5f'` | `themeColor: '#a8573e'` *(or `#09090b` if matching dark status bar cleanly)* |
| `public/manifest.json:11` | `"theme_color": "#e07a5f"` | `"theme_color": "#a8573e"` |
| `public/icon.svg:4-5` | `#e07a5f` → `#c9613f` | `#a8573e` → `#904832` *(regenerate `public/icons/*.png` afterwards)* |
| `src/app/page.tsx:16` | `rgba(224,122,95,0.06)` | `rgba(168,87,62,0.06)` |
| `src/components/FileUploader.tsx:126` | `rgba(224,122,95,0.1)` | `rgba(168,87,62,0.12)` |
| `src/app/globals.css:215,301,306,320,428` | `rgba(224, 122, 95, ...)` | `rgba(168, 87, 62, ...)` |
| `src/app/globals.css:248` | select chevron stroke `%236b6a7a` | `%238b8a99` |
| **Token usage rule across `src/**`** | `text-accent` on dark surfaces | Change **text/icon** usages to `text-accent-text`; keep `bg-accent text-white`, `border-accent`, `accent-accent` on filled buttons & toggles! |

> **Focus ring check:** On filled `.btn-primary` buttons (`#a8573e`), `:focus-visible` outline should use `#f0eff4` or `outline-color: var(--accent-text)` with `outline-offset: 2px` against `#09090b` (**6.84:1**) so focus stays unmistakably visible.

---

## 4. Single Primary Convert Flow ("2 Convert Buttons — Keep One")

### Audit of Duplicate Convert / PDF Actions in `src/app/img-converter/page.tsx`

| # | Location | Control | Problem |
| --- | --- | --- | --- |
| 1 | `lines 403-445` | Inline action bar: **`Convert All (N)`** (`btn-primary`) | Primary filled button inside scroll content. |
| 2 | `lines 879-887` | Mobile sticky bar: **`Convert All (N)`** (`btn-primary`) | **Exact duplicate** of #1 visible simultaneously on `< lg` screens! |
| 3 | `lines 499-511` | Inline action bar: **`Create PDF (N)`** (`PdfMergePanel` trigger) | Competes with `Convert All (N)` — especially confusing when `outputFormat === 'pdf'`, where `Convert All` makes N separate 1-page PDFs while `Create PDF` merges N images into 1 PDF! |
| 4 | `lines 926-959` | Mobile sticky bar: **`PDF` / `Create PDF`** | Hardcoded PDF button sits beside `Convert All` even when user picked JPEG/WebP/PNG. |
| 5 | `ResultRow.tsx:242-264` | Per-row inline **Convert** icon button | Fine only as a quiet secondary icon (for retrying/running a single file), never visually competing with the single filled `.btn-primary`. |

### Chosen Pattern: One Primary CTA per Viewport (iLoveIMG + CloudConvert Hybrid)

1. **Responsive deduplication (zero duplicate buttons):**
   - **Desktop (`lg+`):** The **inline action bar** holds the single `.btn-primary` CTA; the sticky bottom bar is `lg:hidden` (not rendered on desktop).
   - **Mobile (`< lg`):** The **sticky bottom thumb-zone bar** holds the single `.btn-primary` CTA; the inline action bar hides its `.btn-primary` (`hidden lg:inline-flex`), keeping only lightweight queue metadata (`3 queued · PNG`) and `Clear All`.
2. **Eliminate the `Convert All` vs `Create PDF` split:**
   - When the queue targets **non-PDF formats** (e.g., JPEG, PNG, WebP, AVIF, BMP, TIFF, ICO), the **only** primary button is **`Convert to <FORMAT> (N)`**. Merging into PDF is moved cleanly into the unified **`Export / Share`** sheet (accessible after conversion or via a quiet secondary text/icon link `Merge as PDF` inside Settings / Queue Overflow only if desired — never competing as a second action button in the main bar!).
   - When the queue's target format is **PDF**, the **only** primary button is **`Create PDF (N)`** (1 item) or **`Create PDF · N pages`** (≥2 items). Clicking it either:
     - builds immediately using saved PDF settings and opens `<ExportSheet>` on the ready state, **or** (recommended for ≥2 items!) opens `<ExportSheet>` directly on the **Page Order & Mode** view (`Merge into 1 PDF` default vs `Separate 1-page PDFs`), so users never accidentally create 5 separate PDFs when they wanted 1 packet!
   - When the queue has **mixed per-file overrides** (e.g., 2 PDF + 1 PNG), the single primary button reads **`Convert Queue (3)`** with a compact breakdown chip right beside/above it (`2 PDF · 1 PNG`).
3. **One-row vs two-row visual wireframes:**

```text
DESKTOP (lg+) — pending, global format = JPEG
┌──────────────────────────────────────────────────────────┬──────────────────────┐
│ [ Dropzone: Tap or drop images here  (+ Capture slot*) ] │ Settings   Saved loc │
├──────────────────────────────────────────────────────────┤ Output Format:       │
│  [ Convert to JPEG (3) ]                     Clear All   │ [JPEG][PNG][WebP]... │
│                                                          │ Quality: ────── 92%  │
│  IMAGES (3)                                              │ [ ] Grayscale        │
│  ┌────────────────────────────────────────────────────┐  │                      │
│  │ [img] receipt.jpg   1.2 MB  [→ JPEG ▾]      [▶][×] │  │ Reset defaults       │
│  │ [img] scan.png      840 KB  [→ PDF  ▾ Custom ↺][▶][×]│  │                      │
│  │ [img] photo.heic    2.1 MB  [→ JPEG ▾]      [▶][×] │  │                      │
│  └────────────────────────────────────────────────────┘  └──────────────────────┘
│  Conversion Summary: 0/3 converted                       (*slot for plan-scanner)
└──────────────────────────────────────────────────────────┘

MOBILE (390px) — pending, global format = JPEG (ONLY ONE filled primary button!)
┌──────────────────────────────────────┐
│ PicEdit       BG Comp Resize   [GH]  │
├──────────────────────────────────────┤
│           Format Converter           │
│     Convert & merge images locally   │
│         [ Convert ] [ Vectorize ]    │
│ ┌──────────────────────────────────┐ │
│ │   Tap or drop images here        │ │
│ └──────────────────────────────────┘ │
│ ┌──────────────────────────────────┐ │
│ │ ⚙ Settings · JPEG · 92%       ▾ │ │  (collapsed by default)
│ └──────────────────────────────────┘ │
│ 3 queued · 2 JPEG · 1 PDF  Clear All │  ← NO duplicate Convert button here!
│ ┌──────────────────────────────────┐ │
│ │ [img] receipt.jpg  [→ JPEG ▾] ×  │ │
│ │ [img] scan.png  [→ PDF ▾ ★ ↺] ×  │ │
│ │ [img] photo.png    [→ JPEG ▾] ×  │ │
│ └──────────────────────────────────┘ │
├──────────────────────────────────────┤
│ [   Convert Queue (3) · 2 JPG, 1 PDF ]│ ← SINGLE thumb-zone primary CTA
└──────────────────────────────────────┘

MOBILE (390px) — done (pending === 0 && done > 0)
├──────────────────────────────────────┤
│ [   Export & Share (3)   ]  [ ↓ ZIP ]│ ← Opens unified <ExportSheet>
└──────────────────────────────────────┘
```

---

## 5. Dynamic Sticky Bottom Bar (Never Hardcode PDF)

### Bug to Fix First (`?mode=pdf` Overwriting `localStorage`)

In `src/app/img-converter/page.tsx:79-85`, visiting `/img-converter?mode=pdf` (e.g. from the PWA shortcut) calls `setConvConfig((prev) => ({ ...prev, outputFormat: 'pdf' }))`, which **permanently overwrites the user's saved `localStorage` format** to PDF!

**Fix:**
- Support a **session-only `shortcutFormatOverride`** state initialized from `?mode=pdf` (or only persist when the user actively clicks a format button in `ConversionControls`).
- While active, show a dismissible subtle note: `Opened in PDF mode · [Use saved default: JPEG]`.
- Keep `DEFAULT_CONVERTER_CONFIG.outputFormat = 'png'` (`src/img-converter/types/index.ts:62`) for first-time users — **never** default to PDF.

### Pure Helper Contract: `resolvePrimaryAction`

Create `src/img-converter/lib/converterActionUtils.ts`:

```ts
import type { ConverterConfig, ConvertOutputFormat, TracerConfig } from '@/img-converter/types';
import { FORMAT_INFO } from '@/img-converter/types';
import type { ConversionItem } from '@/img-converter/hooks/useConversion';

export type PrimaryActionKind =
	| 'loading'
	| 'cancel'
	| 'convert'
	| 'create-pdf'
	| 'trace'
	| 'export'
	| 'retry';

export interface PrimaryActionSpec {
	kind: PrimaryActionKind;
	label: string;
	shortLabel: string; // ≤ 18 chars for 320px phones
	subLabel?: string;  // e.g. "2 PDF · 1 PNG"
	icon: 'swap' | 'pdf' | 'trace' | 'share' | 'stop' | 'retry';
	disabled: boolean;
}

export interface QueueFormatBreakdown {
	counts: Partial<Record<ConvertOutputFormat, number>>;
	uniqueFormats: ConvertOutputFormat[];
	isMixed: boolean;
	allPdf: boolean;
	overrideCount: number;
}

export function getQueueFormatBreakdown(
	items: ConversionItem[],
	globalConfig: ConverterConfig,
	onlyPending = true,
): QueueFormatBreakdown {
	const counts: Partial<Record<ConvertOutputFormat, number>> = {};
	let overrideCount = 0;

	for (const item of items) {
		if (onlyPending && item.status !== 'pending' && item.status !== 'error') continue;
		const fmt = item.override?.outputFormat ?? globalConfig.outputFormat;
		counts[fmt] = (counts[fmt] ?? 0) + 1;
		if (item.override?.outputFormat && item.override.outputFormat !== globalConfig.outputFormat) {
			overrideCount++;
		}
	}

	const uniqueFormats = Object.keys(counts) as ConvertOutputFormat[];
	return {
		counts,
		uniqueFormats,
		isMixed: uniqueFormats.length > 1,
		allPdf: uniqueFormats.length === 1 && uniqueFormats[0] === 'pdf',
		overrideCount,
	};
}

export function resolvePrimaryAction(params: {
	mode: 'convert' | 'trace';
	isHydrated: boolean;
	isProcessing: boolean;
	isBuildingPdf: boolean;
	pdfProgressPercent: number;
	convConfig: ConverterConfig;
	tracerConfig: TracerConfig;
	convItems: ConversionItem[];
	counts: { pendingCount: number; doneCount: number; retryableCount: number; processingCount: number };
}): PrimaryActionSpec {
	const { mode, isHydrated, isProcessing, isBuildingPdf, pdfProgressPercent, convConfig, convItems, counts } = params;

	if (isBuildingPdf) {
		return {
			kind: 'loading',
			label: `Building PDF ${pdfProgressPercent}%`,
			shortLabel: `PDF ${pdfProgressPercent}%`,
			icon: 'pdf',
			disabled: true,
		};
	}

	if (isProcessing) {
		return {
			kind: 'cancel',
			label: `Cancel (${counts.processingCount})`,
			shortLabel: 'Cancel',
			icon: 'stop',
			disabled: false,
		};
	}

	if (!isHydrated) {
		return {
			kind: 'loading',
			label: 'Loading settings…',
			shortLabel: 'Loading…',
			icon: 'swap',
			disabled: true,
		};
	}

	if (counts.pendingCount > 0) {
		if (mode === 'trace') {
			return {
				kind: 'trace',
				label: `Trace to SVG (${counts.pendingCount})`,
				shortLabel: `Trace SVG (${counts.pendingCount})`,
				icon: 'trace',
				disabled: false,
			};
		}

		const breakdown = getQueueFormatBreakdown(convItems, convConfig, true);

		if (breakdown.allPdf) {
			return {
				kind: 'create-pdf',
				label: counts.pendingCount === 1 ? 'Create PDF' : `Create PDF (${counts.pendingCount})`,
				shortLabel: counts.pendingCount === 1 ? 'Create PDF' : `PDF (${counts.pendingCount})`,
				icon: 'pdf',
				disabled: false,
			};
		}

		if (breakdown.isMixed) {
			const subLabel = breakdown.uniqueFormats
				.map((fmt) => `${breakdown.counts[fmt]} ${FORMAT_INFO[fmt].label}`)
				.join(' · ');
			return {
				kind: 'convert',
				label: `Convert All (${counts.pendingCount})`,
				shortLabel: `Convert (${counts.pendingCount})`,
				subLabel,
				icon: 'swap',
				disabled: false,
			};
		}

		const targetFmt = breakdown.uniqueFormats[0] ?? convConfig.outputFormat;
		const fmtLabel = FORMAT_INFO[targetFmt].label;
		return {
			kind: 'convert',
			label: `Convert to ${fmtLabel} (${counts.pendingCount})`,
			shortLabel: `→ ${fmtLabel} (${counts.pendingCount})`,
			icon: 'swap',
			disabled: false,
		};
	}

	if (counts.doneCount > 0) {
		return {
			kind: 'export',
			label: counts.doneCount === 1 ? 'Export & Share' : `Export & Share (${counts.doneCount})`,
			shortLabel: counts.doneCount === 1 ? 'Export' : `Export (${counts.doneCount})`,
			icon: 'share',
			disabled: false,
		};
	}

	return {
		kind: 'retry',
		label: `Retry All (${counts.retryableCount})`,
		shortLabel: 'Retry All',
		icon: 'retry',
		disabled: counts.retryableCount === 0,
	};
}
```

### Mapping Examples (Saved `localStorage` → Exact Sticky Bar)

| Saved `localStorage` | Mode | Queue | Sticky Bar Label (≥ 380px) | Icon | Tap Action |
| --- | --- | --- | --- | --- | --- |
| `outputFormat: 'jpeg'` | `convert` | 3 pending | `Convert to JPEG (3)` | swap | `conv.convertAll()` |
| `outputFormat: 'webp'` | `convert` | 1 pending | `Convert to WebP (1)` | swap | `conv.convertAll()` |
| `outputFormat: 'png'` *(fresh default)* | `convert` | 2 pending | `Convert to PNG (2)` | swap | `conv.convertAll()` |
| `outputFormat: 'pdf'` | `convert` | 4 pending | `Create PDF (4)` | pdf | Opens `<ExportSheet initialTab="pdf">` (page order + Merge vs Separate) |
| `outputFormat: 'jpeg'`, 1 item overridden to `pdf` | `convert` | 3 pending | `Convert All (3)` + subline `2 JPEG · 1 PDF` | swap | `conv.convertAll()` (per-file resolved!) |
| Any | `trace` | 2 pending | `Trace to SVG (2)` | trace | `tracer.traceAll()` |
| Any | `convert`/`trace` | 0 pending, 3 done | `Export & Share (3)` + compact secondary Save/ZIP | share | Opens `<ExportSheet>` |

---

## 6. Unified One-Way Export & Share Sheet (`<ExportSheet>`)

### Problem: Two Competing Share Mental Models

Currently, users face 4 separate Share triggers:
1. Inline `Share All (N)` (`src/app/img-converter/page.tsx:484-498`) — sends N separate files via Web Share.
2. `Share PDF` inside `PdfMergePanel` footer (`src/img-converter/components/PdfMergePanel.tsx:569-598`) — merges raw images into 1 PDF and shares.
3. `Share PDF` inside the `PDF Ready` banner (`src/app/img-converter/page.tsx:635-641`) — recovery button when Chrome blocks async `navigator.share()`.
4. Sticky bar `Share All` (`src/app/img-converter/page.tsx:890-898`).

**Android Chrome + WhatsApp Reality (Research Finding):**
- Sharing **1 single file or 1 merged PDF** via `navigator.share({ files: [file] })` works reliably across Android Chrome → WhatsApp.
- Sharing **multiple separate files** via `navigator.share({ files: [f1, f2, f3] })` behaves inconsistently in target apps like WhatsApp (silently drops files beyond the first, or fails the intent handoff).

### Solution: One Single `<ExportSheet>` Component

Replace `src/img-converter/components/PdfMergePanel.tsx` with **`src/img-converter/components/ExportSheet.tsx`** (reusing the portal + bottom-sheet-on-mobile / centered-dialog-on-desktop animation, Escape close, body scroll lock, and 44px reorder arrows already proven in `PdfMergePanel.tsx:180-256,496-552`!).

```mermaid
flowchart TD
    A["Done items exist OR user taps 'Create PDF'"] --> B{"Single done file\n& row Share tapped?"}
    B -- "Yes (direct row icon)" --> C["Direct navigator.share([file])"]
    B -- "No (primary Export & Share button)" --> D["Open unified ExportSheet"]
    D --> E["Option 1: Merge into 1 PDF\n(Recommended for WhatsApp & docs)"]
    D --> F["Option 2: Share Separate Files\n(shows WhatsApp 1-file warning if N>1)"]
    D --> G["Option 3: Download / Save ZIP\n(single file or ZIP archive)"]
    E --> H["Inline build progress bar\ninside ExportSheet (stays open!)"]
    H --> I["PDF Ready state INSIDE sheet:\n[Share PDF (fresh tap)] [Download PDF]"]
    I -- "Sheet dismissed early" --> J["Fallback compact FeedbackBanner:\nPDF Ready — Share PDF / Download"]
```

### `<ExportSheet>` ASCII Wireframe (Mobile Bottom Sheet)

```text
┌──────────────────────────────────────────────┐
│                     ───                      │  ← drag handle
│  Export & Share                          [×] │
│  3 items ready · Everything stays on device  │
├──────────────────────────────────────────────┤
│  (●) Merge into 1 PDF          [Recommended] │
│      Best for WhatsApp, email & printing     │
│      ┌────────────────────────────────────┐  │
│      │ Page Size: [Fit] [A4] [Letter]     │  │
│      │ Quality:   [Small 150] [Print 300] │  │
│      │ Pages (3/3)              [All/None]│  │
│      │ [☑] [img] doc1.jpg  Pg 1    [↑][↓] │  │
│      │ [☑] [img] doc2.jpg  Pg 2    [↑][↓] │  │
│      │ [☑] [img] doc3.png  Pg 3    [↑][↓] │  │
│      └────────────────────────────────────┘  │
│      *(If mixed overrides exist, show chip:  │
│        "Include: (●) All 3  ( ) PDF-only 2") │
│                                              │
│  ( ) Share Separate Files (3)                │
│      Send converted files (2 PNG, 1 PDF)     │
│      ℹ Some apps like WhatsApp only accept   │
│        1 file at a time. Merge to PDF or     │
│        share ZIP for guaranteed delivery.    │
│                                              │
│  ( ) Download Only                           │
│      Save as ZIP archive (converted files)   │
│      (or single direct file when count = 1)  │
├──────────────────────────────────────────────┤
│  [   Share PDF (3 pages)   ]  [ ↓ Save PDF ] │  ← updates with selected option!
│  On PC: "Opens share sheet on mobile HTTPS"  │
└──────────────────────────────────────────────┘
```

### Solving Chrome's User-Gesture Block *Inside* `<ExportSheet>`

1. When user selects **Merge into 1 PDF** and taps **`Build & Share PDF`**, keep `<ExportSheet>` **open** and switch its footer/body to the building state (`Building page 2/3…` + progress bar).
2. As soon as `buildMultiPagePdfInWorker` resolves, switch to **`PDF Ready`** *inside the exact same modal* with:
   - File summary (`PicEdit-3pages-a9f3c2.pdf · 3 pages · 412 KB`)
   - Prominent `.btn-primary` **`Share PDF`** button — guarantees a fresh synchronous tap gesture so Android Chrome opens WhatsApp reliably every time!
   - Secondary **`Download PDF`** button.
   - Only if the user closes `<ExportSheet>` while `lastBuiltPdf` is still valid do we show the compact fallback `PDF Ready` banner (`src/app/img-converter/page.tsx:569-694`).
3. **PC visibility rule:** Always render `Share PDF` / `Share Files` inside `<ExportSheet>` even when `!canShare`, styled as `btn-secondary opacity-85` with tooltip `"Opens system share sheet on Android/iOS over HTTPS"` and promoting `Download` to `btn-primary` on desktop!
4. **In `trace` (Vectorize) mode:** Reuse `<ExportSheet>` with `availableModes={['share-files', 'download']}` (omits PDF merge, or optionally lets users switch to Convert tab later).
5. **Update copy:** In `src/img-converter/components/ConversionControls.tsx:509`, update `"Use 'Create PDF' to merge..."` to `"Use 'Export & Share' to merge 1 or more images, reorder pages, and Share or Save PDF."`

---

## 7. Per-File Output Format Override (Mixed-Format Batch Queue)

### Use Case Example

User drops 3 files in the same queue:
- `id-card.jpg` (global default `PNG`) → user overrides to **`PDF`**
- `logo.png` (global default `PNG`) → stays on global **`PNG`**
- `banner.webp` (global default `PNG`) → user overrides to **`JPEG`**

One single click on **`Convert All (3)`** (subtitle: `1 PDF · 1 PNG · 1 JPEG`) processes each file with its exact resolved config and outputs `id-card-converted.pdf`, `logo-converted.png`, and `banner-converted.jpg`!

### Exact TypeScript State Model

Add to `src/img-converter/types/index.ts`:

```ts
/** Per-file overrides layered on top of global ConverterConfig */
export interface PerFileOverride {
	outputFormat?: ConvertOutputFormat;
	quality?: number;
	grayscale?: boolean;
	preserveTransparency?: boolean;
	backgroundColor?: string;
}

/** Merge global default config with an item's optional per-file override */
export function resolveItemConfig(
	globalConfig: ConverterConfig,
	override?: PerFileOverride,
): ConverterConfig {
	if (!override) return globalConfig;
	return {
		...globalConfig,
		...(override.outputFormat !== undefined ? { outputFormat: override.outputFormat } : {}),
		...(override.quality !== undefined ? { quality: override.quality } : {}),
		...(override.grayscale !== undefined ? { grayscale: override.grayscale } : {}),
		...(override.preserveTransparency !== undefined
			? { preserveTransparency: override.preserveTransparency }
			: {}),
		...(override.backgroundColor !== undefined
			? { backgroundColor: override.backgroundColor }
			: {}),
	};
}
```

Update `ConversionItem` in `src/img-converter/hooks/useConversion.ts:36-42`:

```ts
export interface ConversionItem extends BatchItem {
	file: File;
	preview: string;
	thumbnail: string;
	/** Optional per-file output override (cascades from global config when unset) */
	override?: PerFileOverride;
	/** True when item's format changed after it was already converted */
	isStale?: boolean;
	/** Ready for future scanner integration (see docs/plan/02-document-capture-scanner.md) */
	source?: 'upload' | 'scan';
	result?: ConvertedResult;
}
```

Add callbacks to `UseConversionReturn`:

```ts
setItemFormat: (id: string, format: ConvertOutputFormat | null) => void;
setItemOverride: (id: string, patch: Partial<PerFileOverride> | null) => void;
resetAllOverrides: () => void;
applyGlobalToOverrides: () => void;
```

### Propagation Rules (CloudConvert / FreeConvert Best Practice)

1. **Global change preserves explicit overrides:** When the user changes global `outputFormat` (e.g., `PNG → WebP`), non-overridden rows immediately display `→ WebP`, while rows with `item.override?.outputFormat` **keep** their custom format! Show a subtle inline bar above the queue when `overrideCount > 0`:
   ```text
   1 file uses a custom format · [Apply WebP to all]  [Clear custom]
   ```
2. **Reset-to-global button:** Setting `setItemFormat(id, null)` (or tapping the `↺` chip beside a customized row) clears `override.outputFormat`, immediately reverting that row to the global default.
3. **Stale-result protection:** If a user changes `override.outputFormat` (or clears it to a different global format) on an item whose `status === 'done'`:
   - Clear `result` (or set `status: 'pending'`, `isStale: true`) while preserving `thumbnail`/`preview`.
   - The row immediately shows `Ready to convert` with its new target chip, and the single primary CTA increments back up (`Convert All (1)`) — preventing silent export of the old wrong format!
   - When `convertAll` runs, `useBatchProcessor.ts:263-265` picks up all `pending` and `error` items automatically.
4. **Mixed processing in `useConversion.ts:197-218`:**
   - `useBatchProcessor.ts:198` already passes the **fresh** item snapshot `{ ...(itemsRef.current.find((i) => i.id === id) || item) }` to `processFn`!
   - Replace line 207 (`configRef.current`) with:
     ```ts
     const effectiveConfig = resolveItemConfig(configRef.current, item.override);
     const result = await convertImageInWorker(item.file, effectiveConfig, ...);
     ```
   - Zero worker protocol changes required — every worker task already receives its own `config` object!

### Row UI & Popover Contract (`ResultRow.tsx` + `FormatOverrideChip.tsx`)

Create `src/img-converter/components/FormatOverrideChip.tsx` and pass optional `renderTargetControl` (or `globalFormat` + `onChangeItemFormat`) into `ComparisonResults` (`mode === 'convert'`):

```text
Default row (inheriting global PNG):
  [img] photo.jpg   1.4 MB  [ → PNG ▾ ]                         [▶] [×]

Overridden row (custom PDF):
  [img] doc.jpg     890 KB  [ → PDF ▾ · Custom ] [↺]            [▶] [×]
                                                  ↑
                                      aria-label="Reset doc.jpg to global format (PNG)"

Done row (completed mixed output):
  [img] doc.jpg     JPG → PDF   890 KB → 412 KB  [ PDF ▾ ]      [↻] [↓] [↗] [×]
```

- **Mobile (`< sm`):** Tapping the chip opens a compact bottom sheet picker with 8 large 44px tiles (`JPEG`, `PNG`, `WebP`, `AVIF`, `BMP`, `TIFF`, `ICO`, `PDF`) + a full-width `Use global default (PNG)` reset button.
- **Desktop (`sm+`):** Anchored accessible popover menu (`role="menu"`, Escape closes, arrow keys navigate, focus returns to chip).
- **Color styling:** Default chip = `bg-white/5 text-secondary border border-border`; Custom chip = `bg-accent-soft text-accent-text border border-accent/40` (**6.32:1** on `#09090b`, **5.77:1** on `#131316`).

### Mixed Download, Share & Merge-PDF Behavior

| Export Action | Mixed Queue Example (`doc.jpg → PDF`, `photo.jpg → PNG`, `pic.png → WebP`) | Implementation Note |
| --- | --- | --- |
| **Download single row** | Direct file (`doc-converted.pdf`, `photo-converted.png`, `pic-converted.webp`) | `src/lib/downloadUtils.ts:33` already reads `item.result.format`! |
| **Download All (ZIP)** | Single ZIP containing `doc-converted.pdf`, `photo-converted.png`, `pic-converted.webp` | `src/lib/downloadUtils.ts:67` already reads `item.result.format`! **Add filename deduplication** (`ensureUniqueFilename`) so two files named `scan.png` and `scan.jpg` both converted to PNG become `scan-converted.png` and `scan-converted-2.png` instead of overwriting inside the ZIP. |
| **Share Separate Files** | Passes `File[]` with exact MIME types (`application/pdf`, `image/png`, `image/webp`) | `src/lib/shareUtils.ts:209-212` already reads `item.result.format` via `buildOutputFile`! |
| **Merge into 1 PDF (`<ExportSheet>`)** | Shows a scope toggle when overrides include `'pdf'`: **`All images (3)`** vs **`PDF-targeted only (1)`**. Always reads source `item.file` so images are never double-compressed! | Pass `item.override?.outputFormat` into `<ExportSheet>` to pre-select PDF-targeted items or let user toggle in 1 tap. |
| **`SummaryStatsBar`** | Displays mixed badge (`1 PDF · 1 PNG · 1 WebP`) alongside byte totals. | Add optional `subtitle` / `badge` prop to `SummaryStatsBar` (`src/components/StatsBar.tsx`). |

---

## 8. Landing Page: Balanced 5-Card Grid & Hero CTA Hierarchy

### Explicit Constraint: Keep `AI Image Upscaler`

`AI Image Upscaler` (`src/app/_data/landing.tsx:94-112`) stays on the landing page for future plans — never delete it.

### Fix Existing Bugs in `src/app/_components/ToolCards.tsx`

1. **Invalid DOM `href` on `<div>` (`lines 22-28`):**
   ```tsx
   const cardClass = `group card relative flex flex-col p-6 ${isReady ? 'card-hover cursor-pointer' : 'opacity-80 cursor-default border-border/70'}`;
   return isReady ? (
   	<Link key={tool.name} href={tool.href} className={cardClass}>...</Link>
   ) : (
   	<div key={tool.name} aria-disabled="true" className={cardClass}>...</div>
   );
   ```
2. **Touch-invisible `"Get started"` CTA (`line 49`):** Change `opacity-0 group-hover:opacity-100` → `opacity-100 lg:opacity-0 lg:group-hover:opacity-100` so mobile/tablet users clearly see cards are tappable.
3. **Ghostly `opacity-50` & misleading `'AI'` badge on Upscaler:** Change `opacity-50` → `opacity-80` (readable contrast!) and update badge text to `'Planned'` (or `'AI · Soon'`) with a quiet `bg-white/5 text-secondary` pill so users immediately distinguish the 4 live tools from the upcoming one.

### Balanced 5-Card Layout Comparison (`lg+`)

| Option | Grid Classes | Row Distribution | Assessment |
| --- | --- | --- | --- |
| **Current** | `sm:grid-cols-2 lg:grid-cols-4` | 4 cards / **1 orphan** | Broken balance, huge dead gap on row 2 |
| **Option 1: 2 + 3 Bento Grid** *(RECOMMENDED)* | `grid-cols-1 sm:grid-cols-2 lg:grid-cols-6` with row 1 `lg:col-span-3`, row 2 `lg:col-span-2` | **2 wide featured / 3 standard** | Zero empty cells! Gives flagship **Format Converter & PDF** + **Background Remover** hero prominence, keeps **Compressor**, **Resizer**, and **AI Image Upscaler** perfectly aligned below. |
| **Option 2: 5-column strip** | `lg:grid-cols-5` | 5 narrow columns | Cramped (~208px cards at 1152px container); descriptions wrap into tall walls |
| **Option 3: Centered 3+2** | `flex flex-wrap justify-center` | 3 cards / 2 centered | Clean, no gaps, but less visual hierarchy than 2+3 bento |

```text
RECOMMENDED 2 + 3 LANDING BENTO GRID (lg:grid-cols-6, zero orphans, logical DOM order)

┌─────────────────────────────────┐  ┌─────────────────────────────────┐
│ Format Converter & PDF  [Ready] │  │ Background Remover      [Ready] │
│ Convert JPEG/PNG/WebP/AVIF/ICO  │  │ AI-powered background removal.  │
│ or merge photos into PDFs and   │  │ Upload, process, download —     │
│ share straight to any app.      │  │ 3 taps, 100% private.           │
│ Convert or make PDF →           │  │ Remove background →             │
└─────────────────────────────────┘  └─────────────────────────────────┘
  lg:col-span-3                        lg:col-span-3

┌─────────────────────┐  ┌─────────────────────┐  ┌─────────────────────┐
│ Image Compressor    │  │ Image Resizer       │  │ AI Image Upscaler   │
│              [Ready]│  │              [Ready]│  │         [AI · Soon] │
│ WASM-powered        │  │ Social presets,     │  │ 2× & 4× super-res   │
│ compression.        │  │ custom dims, batch. │  │ via Swin2SR (local).│
│ Get started →       │  │ Get started →       │  │ On the roadmap      │
└─────────────────────┘  └─────────────────────┘  └─────────────────────┘
  lg:col-span-2            lg:col-span-2            lg:col-span-2
```

- Mobile (`< sm`): single column stacked in DOM order (Converter, BG Remover, Compressor, Resizer, Upscaler).
- Tablet (`sm`–`md`): `sm:grid-cols-2`, with Upscaler spanning cleanly `sm:col-span-2 lg:col-span-2` (or full-width compact horizontal strip on tablet so there's zero orphan there too!).
- Update `src/app/_data/landing.tsx` array order so **Format Converter & PDF** and **Background Remover** sit first (matching DOM reading order & keyboard Tab order).

### Hero CTA Hierarchy (`src/app/_components/HeroSection.tsx:25-64`)

Keep **two** clear CTA buttons (never 3–4 loud buttons!) plus quiet single-line tool links underneath:

```tsx
<div className="flex flex-col sm:flex-row items-center justify-center gap-3 sm:gap-4">
	<Link
		href="/img-converter"
		className="btn-primary w-full sm:w-auto px-7 py-3.5 min-h-12 text-base inline-flex items-center justify-center gap-2"
	>
		Convert &amp; Images to PDF
		<ArrowRightIcon />
	</Link>
	<Link
		href="/bg-remover"
		className="btn-secondary w-full sm:w-auto px-7 py-3.5 min-h-12 text-base inline-flex items-center justify-center gap-2"
	>
		Remove Background
	</Link>
</div>
<p className="mt-4 text-xs sm:text-sm text-muted">
	Or jump to{' '}
	<Link href="/img-compressor" className="text-secondary hover:text-accent-text underline-offset-4 hover:underline">
		Image Compressor
	</Link>{' '}
	&middot;{' '}
	<Link href="/img-resizer" className="text-secondary hover:text-accent-text underline-offset-4 hover:underline">
		Image Resizer
	</Link>
</p>
```

- Update `HeroSection.tsx:20-23` subtitle to: `"Convert formats, merge images into PDFs, remove backgrounds, compress, and resize. Private, fast, and completely free."`
- Update `HeroSection.tsx:76-78` step 3 label from `Download` → `Share / Save` to reflect PicEdit's direct Share workflow.
- Also note `ComparisonTable.tsx` / `landing.tsx:191-243`: optionally add a `"Format Conversion / PDF"` row for accuracy.

---

## 9. Desktop-Visible `ShareButton` Matrix (All 4 Tools)

Every tool must **always** render `ShareButton` on both PC and mobile (`hideWhenUnsupported={false}` — already defaulted at `src/components/ShareButton.tsx:42`).

- **Standard tooltip (`!canShare`):** `"Opens system share sheet on Android/iOS over HTTPS"`
- **Standard feedback (`result.status === 'unsupported'`):** `"Direct sharing works on mobile (Android/iOS) over HTTPS — use Download here on PC."`
- **Button hierarchy:** `variant={canShare ? 'primary' : 'secondary'}` in export surfaces (Download becomes primary on desktop; Share becomes primary on HTTPS mobile!).

| Tool | Action Bar / Toolbar `ShareButton` | Per-Row Share Icon | Current Status | Required Change |
| --- | --- | --- | --- | --- |
| **Format Converter** (`convert`) | Inside unified `<ExportSheet>` (and `PDF Ready` banner) | `ResultRow.tsx:355` | Always visible | Consolidate duplicate triggers into `<ExportSheet>` |
| **SVG Tracer** (`trace`) | Inside unified `<ExportSheet>` | `TracerResults.tsx:338` | Always visible | Consolidate into `<ExportSheet>` |
| **Image Resizer** | `src/app/img-resizer/page.tsx:517` | `ResultRow.tsx:355` | **BROKEN** (`{canShare && ...}`) | **Remove `canShare &&` guard** at line `517`; align `unsupported` message at lines `117-121` |
| **Image Compressor** | `src/app/img-compressor/page.tsx` | `CompressionResults.tsx` → `ResultRow.tsx` | **MISSING** | Add `shareOne`/`shareAll`/`canShare` in `useCompression.ts`, add `ShareButton` in action bar, forward `onShare` & `canShare` in `CompressionResults.tsx` |
| **BG Remover** | `src/bg-remover/components/EditorToolbar.tsx` | N/A (single-image editor) | **MISSING** | Add `shareFinalImage` in `bg-remover/page.tsx`, render `ShareButton` beside Download in `EditorToolbar.tsx` |

---

## 10. Full Tool Parity & Shared Component Deduplication

### 10.1 BG Remover (`src/app/bg-remover/page.tsx`, `src/bg-remover/components/EditorToolbar.tsx`, `ImageInfoBar.tsx`)

1. **Grid bug fix (`src/app/bg-remover/page.tsx:238`):**
   - Current: `className="grid lg:grid-cols-[1fr,340px] gap-6"` *(comma syntax — invalid in Tailwind v4!)*
   - Fix: `className="grid lg:grid-cols-[1fr_340px] gap-6"` *(underscore syntax matching Converter/Compressor/Resizer).*
2. **Export prefs persistence (separate from IndexedDB image session):**
   - Add `BG_REMOVER_EXPORT_STORAGE_KEY = 'picedit:bg-remover-export:v1'` and `sanitizeBgExportPrefs` using `usePersistedConfig` (`src/lib/settingsStorage.ts` → future `storageUtils.ts`).
   - Persist: `outputFormat`, `outputQuality`, `backgroundType`, `backgroundColor`, `backgroundBlur` (NOT `originalImage`/`processedImage`/`width`/`height`).
   - Sync into `useImageEditor` once hydrated so preferences survive clean page reloads even though the previous image isn't auto-reopened.
3. **`ShareButton` wiring:**
   - Add helper `dataUrlToBlob(dataUrl)` (avoid relying on `fetch(dataUrl)` if CSP blocks `connect-src data:` — decode base64 synchronously via `atob` into `Uint8Array` → `Blob`).
   - Reuse PNG metadata embedding from `src/bg-remover/lib/imageUtils.ts` via a shared `prepareExportBlob(finalImage, format)` function called by both `downloadImage` and `shareImage`.
   - Call `shareBlob(blob, filename, format, 'PicEdit Background Removed')` and pass result through shared `useShareFeedback`.
   - Render `ShareButton` beside `Download` in `EditorToolbar.tsx:289-295` (plus sticky mobile bottom action bar with `Share` + `Download`!).
4. **Contrast, token & a11y fixes in `EditorToolbar.tsx` & `ImageInfoBar.tsx`:**
   - Replace all `text-white/40` occurrences (`EditorToolbar.tsx:74,84,111,119,126,145,167,190,211,219,230,257,268,284`) with `text-secondary` or `text-muted` (`#8b8a99`).
   - Replace `text-white/30` (`ImageInfoBar.tsx:42`) and `text-white/40` (`ImageInfoBar.tsx:31`) with `text-muted`.
   - Restyle active toggles/format pills (`EditorToolbar.tsx:83,166,189,229,256`) with `bg-accent/15 text-accent-text border border-accent/30`.
   - Add `aria-label` + `aria-pressed` on rotate, flip, color picker, format, and scale buttons; ensure `min-h-11` on mobile (`EditorToolbar.tsx:81,254`).
   - Show `<FeedbackBanner>` below the preview/toolbar.
   - Add `Reset editor` button matching other tools' `Reset defaults`.

### 10.2 Image Compressor (`src/app/img-compressor/page.tsx`, `useCompression.ts`, `CompressionControls.tsx`, `CompressionResults.tsx`)

1. **`localStorage` persistence & reset:**
   - Add `COMPRESSOR_CONFIG_STORAGE_KEY = 'picedit:compressor-config:v1'` and `sanitizeCompressorConfig` in `src/img-compressor/types/index.ts`.
   - Replace plain `useState(DEFAULT_COMPRESSOR_CONFIG)` (`useCompression.ts:100`) with `usePersistedConfig`.
   - Return `resetConfig` and `isHydrated`; wire `Reset defaults` button into `CompressionControls.tsx` and quiet `Saved locally` label into Settings header.
2. **`ShareButton` parity:**
   - In `useCompression.ts`, integrate `useCanShareFiles`, `shareOne`, `shareAll`, and `useShareFeedback`.
   - Add `onShare?: (id: string) => void` and `canShare?: boolean` to `CompressionResultsProps` (`src/img-compressor/components/CompressionResults.tsx:6-14`).
   - Render `ShareButton` in action bar (desktop) + sticky mobile bottom bar.
3. **Action bar wrapping & mobile touch targets:**
   - Fix `src/app/img-compressor/page.tsx:177-178`: `flex items-start justify-between gap-2` with `flex flex-wrap items-center gap-2 min-w-0 flex-1` (currently `flex items-center gap-2` overflows on narrow phones!).
   - Anchor `Clear All` top-right with `shrink-0 min-h-11 sm:min-h-0 px-2 py-2`.
4. **Collapsible mobile Settings card + dynamic sticky mobile bottom bar:**
   - Wrap `CompressionControls` in shared `<SettingsDrawerCard>` (collapsed by default on `< lg`, showing compact summary e.g. `JPEG · 80% · Original`).
   - Add `<MobileStickyBar>` with dynamic label: `Compress to JPEG (N)` / `Compress to PNG (N)` / `Compress to WebP (N)` → `Share` / `Download (N)` after completion.
   - Add `pb-24 lg:pb-8` bottom padding on `<main>` (`line 86`) so the sticky bar never covers the Summary card.
   - Use single primary CTA rule (hide inline `.btn-primary` on `< lg`).
5. **Accessibility polish in `CompressionControls.tsx`:**
   - Bind explicit `<label htmlFor>` / `id` pairs on quality slider, max dimension select, optimization strength slider, quantization select, and target size select.
   - Use shared `<ToolPageHero>`, `<StepGuide>`, and `<FeedbackBanner>`.

### 10.3 Image Resizer (`src/app/img-resizer/page.tsx`)

1. Remove `{canShare && ...}` guard at **`line 517`** so `ShareButton` always displays on PC (`variant={canShare ? 'primary' : 'secondary'}`).
2. Align `unsupported` feedback text (`lines 117-121`) to `"Direct sharing works on mobile (Android/iOS) over HTTPS — use Download here on PC."`.
3. Replace local `HeroSection` (`lines 606-628`) with shared `<ToolPageHero>` (removes hanging pill badge).
4. Replace local `StepGuide` (`lines 630-661`) with shared `<StepGuide>`.
5. Replace local feedback banner (`lines 540-578`) + timer state (`lines 96-142`) with shared `<FeedbackBanner>` + `useShareFeedback`.
6. Replace hand-rolled `ResizeSummary` (`lines 674-725`) with shared `<SummaryStatsBar>` (keeps Converter, Compressor, Resizer visually identical).
7. Add `<MobileStickyBar>` (`Resize (N)` → `Share` / `Download (N)`) with `pb-24 lg:pb-8` on `<main>` (`line 263`), hiding duplicate inline `.btn-primary` on `< lg`.
8. Move `usePersistedConfig` sanitizer helper out of `useResize.ts:29-83` into `src/img-resizer/types/index.ts` for consistency with Converter/Tracer.

### 10.4 Shared Component Deduplication Plan

| New Shared Module | Replaces | Key Props |
| --- | --- | --- |
| `src/components/ToolPageHero.tsx` | Inline heroes in Converter (`215-238`), Compressor (`88-106`), Resizer (`606-628`) | `title`, `subtitle`, `metaLine` (no hanging pill!) |
| `src/components/StepGuide.tsx` | Inline 3-step guides in Converter (`307-379`), Compressor (`109-160`), Resizer (`630-661`) | `steps: ReadonlyArray<{ step; label; iconPath }>`, `variant?: 'stacked' \| 'compact'` |
| `src/components/FeedbackBanner.tsx` | Duplicated banners in Converter (`524-565`), Resizer (`540-578`); adds to Compressor & BG Remover | `feedback: FeedbackMessage \| null`, `onDismiss`, `action?` (for PDF Ready fallback CTA) |
| `src/hooks/useShareFeedback.ts` | Duplicated timer/message logic in `useConversion.ts:127-171`, `useTracer.ts:83-124`, `img-resizer/page.tsx:96-142` | Returns `{ feedback, showFeedback, handleShareResult, clearFeedback }` |
| `src/components/SettingsDrawerCard.tsx` | Duplicated collapsible mobile card in Converter (`744-860`), Resizer (`358-447`); adds to Compressor | `title`, `summary`, `isHydrated`, `defaultOpen?`, `children` |
| `src/components/MobileStickyBar.tsx` | Converter sticky bar (`867-962`); adds to Compressor, Resizer, BG Remover | `children` (with `pb-[max(0.625rem,env(safe-area-inset-bottom))]`, `lg:hidden`, `glass border-t border-white/8`) |

> **Integration slot for Document Scanner:** Leave an optional `secondaryAction?: ReactNode` slot inside `FileUploader.tsx` (below the format chips, e.g. subtle `Scan Document` button when wired by `plan-scanner`) — **not** inside `<input>` click bubbling (`e.stopPropagation()`).

---

## 11. Programmatic OG Image, PWA Rich Install Screenshots, `robots.txt` & `sitemap.xml`

### 11.1 Tooling Verification & Zero-Extra-Server Script

The repo uses **Bun** (`bun run build:next`). Write `scripts/generate-assets.mjs` using:
- **Playwright** (`chromium` — add `playwright` as a `devDependency` and run `bunx playwright install chromium` locally/in CI; do **not** run inside the runtime bundle).
- Built-in **`node:http`** (zero extra `sirv-cli` dependency!) serving `./out` on an ephemeral localhost port (`0`) for screenshots.
- Reuse the RSC payload flattening helper only if needed (direct HTML navigation to `/`, `/img-converter`, etc. works cleanly with `index.html`).

### 11.2 Programmatic `public/og-image.png` (`1200×630`)

Generate `public/og-image.png` from self-contained HTML passed directly via `page.setContent(...)` inside `scripts/generate-assets.mjs` — **no throwaway `/og-template` route shipped in `./out` or sitemap!**

Design spec (matches Dusk Terracotta `#a8573e` / `#cf856c` on `#09090b`):
- Size: exact `1200×630` PNG, `deviceScaleFactor: 1`.
- Background: `#09090b` with subtle radial copper glow `rgba(168, 87, 62, 0.14)` at top center + faint grid/noise texture.
- Top-left: PicEdit SVG mark (`icon.svg` embedded inline) + `PicEdit` wordmark (`#f0eff4`).
- Center-left: Headline `"Image tools that others charge for."` with Dusk Terracotta gradient on second line (`#cf856c → #d9a087 → #b86c52`).
- Tool chips row: `Format Converter & PDF` · `BG Remover` · `Compressor` · `Resizer` (1px `#2a2a32` border on `#131316`).
- Footer bar: `100% Free · Runs in Your Browser · No Uploads · ariajsarkar.github.io/PicEdit`.
- Keep critical text inside the `1080×510` safe zone (avoids cropping on WhatsApp, Discord, X/Twitter, LinkedIn, and Facebook cards).

### 11.3 Programmatic PWA Rich Install Screenshots (`narrow` + `wide`)

Chrome Rich Install UI strict requirements (verified):
- Every side between **320px and 3840px**; long side `≤ 2.3 ×` short side.
- **All screenshots sharing the same `form_factor` MUST have the exact same aspect ratio** (use identical pixel dimensions per group!).
- Up to 5 narrow screenshots on Android Chrome; at least 1 `wide` screenshot for Desktop Chrome Rich Install dialog.
- Always include descriptive `label` strings.

| Output File | `form_factor` | Dimensions | Ratio | Captured Scene |
| --- | --- | --- | --- | --- |
| `public/screenshots/narrow-home.png` | `narrow` | `412×915` | `1:2.22` (≤ 2.3!) | Landing hero + top tool cards (clean first-impression) |
| `public/screenshots/narrow-converter.png` | `narrow` | `412×915` | `1:2.22` | `/img-converter` seeded with 3 synthetic PNG sample images (`setInputFiles`) showing mixed-format queue + dynamic sticky bar |
| `public/screenshots/narrow-export.png` | `narrow` | `412×915` | `1:2.22` | `/img-converter` with unified `<ExportSheet>` open showing Merge-to-PDF reorder + Share PDF |
| `public/screenshots/wide-home.png` | `wide` | `1280×720` | `16:9` | Landing desktop hero + balanced 2+3 tool grid |
| `public/screenshots/wide-converter.png` | `wide` | `1280×720` | `16:9` | `/img-converter` desktop 2-column workspace with mixed-format batch queue & Dusk Terracotta controls |

> **Aspect ratio check:** `915 / 412 = 2.2209 ≤ 2.3` (passes Chrome's limit with margin!). `1280 / 720 = 1.7778 ≤ 2.3` (exact `16:9`).

**Add to `public/manifest.json`** (relative paths work on both `/` and `/PicEdit/`!):

```json
"screenshots": [
	{
		"src": "screenshots/narrow-home.png",
		"sizes": "412x915",
		"type": "image/png",
		"form_factor": "narrow",
		"label": "PicEdit home screen with free local image tools"
	},
	{
		"src": "screenshots/narrow-converter.png",
		"sizes": "412x915",
		"type": "image/png",
		"form_factor": "narrow",
		"label": "Batch format converter with per-file output overrides"
	},
	{
		"src": "screenshots/narrow-export.png",
		"sizes": "412x915",
		"type": "image/png",
		"form_factor": "narrow",
		"label": "Unified Export & Share sheet with PDF page ordering"
	},
	{
		"src": "screenshots/wide-home.png",
		"sizes": "1280x720",
		"type": "image/png",
		"form_factor": "wide",
		"label": "PicEdit desktop landing page and tool suite"
	},
	{
		"src": "screenshots/wide-converter.png",
		"sizes": "1280x720",
		"type": "image/png",
		"form_factor": "wide",
		"label": "Desktop Format Converter with mixed-format batch queue"
	}
]
```

**Script outline (`scripts/generate-assets.mjs`):**
1. Start in-process `node:http` server serving `out/` on `127.0.0.1:0` (with proper MIME map for `.html`, `.js`, `.css`, `.svg`, `.png`, `.wasm`, `.json`, and clean-route fallback `<route>/index.html` or `<route>.html`).
2. Launch `chromium.launch()`.
3. Render `og-image.png` at `1200×630` using `page.setContent(ogHtml)` + `document.fonts.ready` + optional pause → `public/og-image.png`.
4. Generate 3 synthetic clean gradient/document-card PNG buffers (via in-page `<canvas>`) so converter screenshots show realistic, copyright-free sample thumbnails with zero checked-in binary bloat.
5. Capture the 3 `narrow` (`412×915`, `isMobile: true`, `hasTouch: true`) and 2 `wide` (`1280×720`) screenshots with `animations: 'disabled'` for deterministic frames.
6. Also optionally regenerate `public/icons/*.png` from updated `public/icon.svg` when the palette changes!
7. Wire package script: `"generate:assets": "bun scripts/generate-assets.mjs"`. (Run after `bun run build:next`, then re-run `bun run build:next` or copy generated assets into `out/` if running inside CI before deploy.)

### 11.4 `public/robots.txt` & `public/sitemap.xml` (Dual-Host Aware)

**Important dual-host note (GitHub Pages `/PicEdit` vs Vercel `/`):**
- Static `public/robots.txt` and `public/sitemap.xml` always emit a single hardcoded origin (`https://ariajsarkar.github.io/PicEdit`).
- **Pick ONE mechanism** (never ship both `public/sitemap.xml` and `src/app/sitemap.ts` — Next.js errors or collides!).
- **Recommended for single-origin simplicity (immediate):**
  - `public/robots.txt`:
    ```txt
    User-agent: *
    Allow: /

    Sitemap: https://ariajsarkar.github.io/PicEdit/sitemap.xml
    ```
  - `public/sitemap.xml`:
    ```xml
    <?xml version="1.0" encoding="UTF-8"?>
    <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
      <url>
        <loc>https://ariajsarkar.github.io/PicEdit/</loc>
        <changefreq>weekly</changefreq>
        <priority>1.0</priority>
      </url>
      <url>
        <loc>https://ariajsarkar.github.io/PicEdit/img-converter/</loc>
        <changefreq>weekly</changefreq>
        <priority>0.9</priority>
      </url>
      <url>
        <loc>https://ariajsarkar.github.io/PicEdit/bg-remover/</loc>
        <changefreq>weekly</changefreq>
        <priority>0.9</priority>
      </url>
      <url>
        <loc>https://ariajsarkar.github.io/PicEdit/img-compressor/</loc>
        <changefreq>weekly</changefreq>
        <priority>0.8</priority>
      </url>
      <url>
        <loc>https://ariajsarkar.github.io/PicEdit/img-resizer/</loc>
        <changefreq>weekly</changefreq>
        <priority>0.8</priority>
      </url>
    </urlset>
    ```
- **Upgrade option when Vercel becomes primary:** Replace both static files with `src/app/robots.ts` and `src/app/sitemap.ts` using `export const dynamic = 'force-static'` and `const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'https://ariajsarkar.github.io/PicEdit'`. Also update `src/app/layout.tsx:19` to read `NEXT_PUBLIC_SITE_URL` so `og:url`, `og:image`, `robots.txt`, and `sitemap.xml` never drift.

---

## 12. Phased Execution Checklist & Acceptance Criteria

### Phase 1 — Design System, Contrast & Hanging Pill Removal
- [ ] Update `src/app/globals.css` to **Option A: Dusk Terracotta** (`--accent: #a8573e`, `--accent-hover: #904832`, `--accent-text: #cf856c`, `--text-muted: #8b8a99`, calm gradients, remove `.badge-dot`).
- [ ] Update hardcoded copper hexes in `src/app/layout.tsx:23`, `public/manifest.json:11`, `public/icon.svg:4-5`, `src/app/page.tsx:16`, `src/components/FileUploader.tsx:126` (and regenerate `public/icons/*.png`).
- [ ] Audit `text-accent` → `text-accent-text` for text/icon/badge surfaces while keeping `bg-accent text-white` on filled buttons.
- [ ] Create `src/components/ToolPageHero.tsx`, `src/components/StepGuide.tsx`, `src/components/FeedbackBanner.tsx`, `src/hooks/useShareFeedback.ts`.
- [ ] Remove hanging pill badges from `HeroSection.tsx:7-12`, `img-converter/page.tsx:220-227`, `img-compressor/page.tsx:93-98`, `img-resizer/page.tsx:613-618`.
- **Acceptance Criteria:** Automated contrast check confirms ≥ 4.5:1 for white on `--accent`, `--accent-text` on all 3 dark surfaces and `accent-soft`, and `--text-muted` on all 3 dark surfaces; zero pulsing pill badges above any `<h1>`; visual check at 320px/390px/1280px shows zero wrapping artifacts.

### Phase 2 — Image Converter Primary Flow, Mixed Batch & Unified `<ExportSheet>`
- [ ] Add `PerFileOverride` and `resolveItemConfig` in `src/img-converter/types/index.ts`.
- [ ] Extend `ConversionItem` & `useConversion.ts` with `override`, `isStale`, `setItemFormat`, `setItemOverride`, `resetAllOverrides`, `applyGlobalToOverrides`, and update `processFn` to use `resolveItemConfig(configRef.current, item.override)`.
- [ ] Add filename deduplication in `src/lib/downloadUtils.ts` for mixed/same-stem ZIP exports.
- [ ] Create `src/img-converter/lib/converterActionUtils.ts` (`resolvePrimaryAction`, `getQueueFormatBreakdown`).
- [ ] Create `src/img-converter/components/FormatOverrideChip.tsx` (popover on desktop, bottom sheet on mobile, 1-tap reset-to-global).
- [ ] Create `src/img-converter/components/ExportSheet.tsx` replacing `PdfMergePanel.tsx` (Merge-to-PDF with reorder + Share Separate Files with WhatsApp warning + Download/ZIP + inline PDF Ready fresh-tap state!).
- [ ] Update `src/app/img-converter/page.tsx`: single primary CTA per viewport, dynamic sticky bar matching saved `localStorage`, session-only `?mode=pdf` override, mixed override banner, `ExportSheet` wiring, and `ConversionControls.tsx:509` copy update.
- **Acceptance Criteria:**
  - Changing saved format to JPEG, reloading page, and adding 3 images shows **`Convert to JPEG (3)`** in the sticky bar (never `Create PDF`).
  - Only **1** filled `.btn-primary` Convert/Create action is visible on mobile (390px) and on desktop (1280px).
  - Queue with File 1 → `PDF`, File 2 → `PNG` (global `JPEG`) processes to 1 valid PDF + 1 valid PNG, downloads a ZIP containing `.pdf` + `.png` with zero filename collision, and shows `1 PDF · 1 PNG` in CTA/summary.
  - Changing global default preserves explicit custom overrides and shows `[Apply X to all] / [Clear custom]`.
  - Tapping `Share` on a completed PDF inside `<ExportSheet>` triggers `navigator.share()` from a fresh tap gesture on Android Chrome over HTTPS; on desktop it stays visible with tooltip + helpful fallback banner.

### Phase 3 — Landing Page 2+3 Grid & Hero CTA
- [ ] Reorder `TOOLS` in `src/app/_data/landing.tsx` (Converter & BG Remover first), keep `AI Image Upscaler` (`badge: 'AI · Soon'`), highlight PDF & Share.
- [ ] Fix `ToolCards.tsx`: `lg:grid-cols-6` (2× `col-span-3`, 3× `col-span-2`), fix invalid `<div href>` bug, make `"Get started"` visible on touch (`opacity-100 lg:opacity-0 lg:group-hover:opacity-100`), raise Upscaler opacity from `50%` to `80%`.
- [ ] Update `HeroSection.tsx`: clean eyebrow text (no pill), Primary `Convert & Images to PDF`, Secondary `Remove Background`, quiet links for Compressor & Resizer, step 3 `Share / Save`.
- **Acceptance Criteria:** Zero orphan cards at 390px, 768px, 1024px, 1280px, 1440px; no React DOM warnings for invalid `href` on `<div>`; keyboard Tab order matches visual left-to-right/top-to-bottom order.

### Phase 4 — Parity Across BG Remover, Compressor & Resizer
- [ ] **Resizer:** remove `{canShare && ...}` guard (`img-resizer/page.tsx:517`), align unsupported message, migrate to `<ToolPageHero>`, `<StepGuide>`, `<FeedbackBanner>`, `useShareFeedback`, `<SummaryStatsBar>`, `<SettingsDrawerCard>`, `<MobileStickyBar>`.
- [ ] **Compressor:** add `COMPRESSOR_CONFIG_STORAGE_KEY` + sanitizer + `usePersistedConfig` + `Reset defaults` + `shareOne`/`shareAll` + `CompressionResults` props + `flex-wrap` action bar (`page.tsx:178`) + `<SettingsDrawerCard>` + `<MobileStickyBar>` + `<label htmlFor>` a11y bindings.
- [ ] **BG Remover:** fix `lg:grid-cols-[1fr,340px]` → `lg:grid-cols-[1fr_340px]` (`bg-remover/page.tsx:238`), add `BG_REMOVER_EXPORT_STORAGE_KEY` persistence, wire `ShareButton` + `prepareExportBlob` + `<FeedbackBanner>`, replace all `text-white/40` / `text-white/30` with AA tokens, restyle active pills with Dusk Terracotta, add `aria-label`/`aria-pressed` & `min-h-11` mobile targets.
- **Acceptance Criteria:** All 4 tools show `ShareButton` on PC with identical tooltip & feedback text; all 4 persist settings across reloads with `Reset defaults`; zero `lg:grid-cols-[...,...]` comma bugs; zero `text-white/40` contrast failures in `EditorToolbar.tsx`.

### Phase 5 — Programmatic SEO & PWA Rich Install Assets
- [ ] Add `scripts/generate-assets.mjs` (`playwright` devDep + built-in `node:http`, no extra server pkg) and `"generate:assets"` script in `package.json`.
- [ ] Generate & inspect `public/og-image.png` (`1200×630`) + 3 `narrow` (`412×915`) + 2 `wide` (`1280×720`) screenshots in `public/screenshots/`.
- [ ] Add `screenshots` array to `public/manifest.json` using relative paths.
- [ ] Add `public/robots.txt` and `public/sitemap.xml` (or `src/app/robots.ts` + `sitemap.ts` with `NEXT_PUBLIC_SITE_URL`).
- [ ] Run full verification: `bunx --bun tsc --noEmit`, `bun run lint`, `bun run build:next`, and verify Chrome DevTools → Application → Manifest reports zero icon/screenshot/installability warnings on both `/` and `/PicEdit/`.
- **Acceptance Criteria:** `og-image.png` is exactly `1200×630`; all `narrow` screenshots are exactly `412×915` (`ratio 2.22 ≤ 2.3`); all `wide` screenshots are exactly `1280×720`; `robots.txt` and `sitemap.xml` return 200 in `./out`; Chrome DevTools shows Rich Install preview with images on mobile & desktop.

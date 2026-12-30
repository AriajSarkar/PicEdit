# 04 — Production Engineering Plan

> **Scope:** Planning document only (no source/config edits made).
> **Focus:** Caching, memory/resource lifecycle, speed/load performance, 50–200+ image batch processing, reliability/diagnostics, and security/privacy hardening for PicEdit's static SPA (`output: 'export'`, zero backend).

---

## 1. Caching Strategy

### 1.1 Service Worker Offline App-Shell & WASM Caching (`public/coi-serviceworker.js`)

Today `public/coi-serviceworker.js` intercepts **only** `req.mode === 'navigate'` to inject `Cross-Origin-Embedder-Policy: credentialless` and `Cross-Origin-Opener-Policy: same-origin`, passing all sub-resources straight through with zero offline caching.

**Safe extension design (preserves COOP/COEP unconditionally):**
1. **Single helper `withIsolationHeaders(response)`:** whenever returning **any** navigation HTML response (network OR cache hit), clone headers and re-assert:
   - `Cross-Origin-Embedder-Policy: credentialless`
   - `Cross-Origin-Opener-Policy: same-origin`
   - Skip only opaque responses (`response.status === 0`).
2. **Cache buckets with explicit version constant** (generated at build time from git SHA or asset manifest):
   - `picedit-shell-<BUILD_ID>` — HTML routes (`/`, `/bg-remover`, `/img-compressor`, `/img-resizer`, `/img-converter`, respecting `basePath` via `self.registration.scope`!), `/manifest.json`, icons.
   - `picedit-static-<BUILD_ID>` — `/_next/static/**` (immutable content-hashed JS/CSS/fonts).
   - `picedit-wasm-<WASM_HASH>` — `/wasm/<crate>/*` (immutable when keyed by content hash or `WASM_HASH` query/manifest; **never** cache stale mismatched `.js` + `.wasm` pairs!).
3. **Fetch routing rules (strict same-origin + allowlist):**
   - `req.method !== 'GET'` or cross-origin URLs (e.g., `staticimgly.com`, `cdn.img.ly`): **bypass SW completely** (no CORP breakage, no double-buffering large ONNX files through SW; model caching stays in IndexedDB).
   - `req.mode === 'navigate'`: **Network-first with short timeout (e.g. 3s) → cache fallback → minimal inline offline page**; always pass through `withIsolationHeaders()`.
   - `/_next/static/**` and `/wasm/**` (matched relative to `scope`): **Cache-first**; only cache `res.ok && res.type === 'basic'`.
   - `/icons/**`, `/icon.svg`, `/manifest.json`: **Stale-while-revalidate**.
4. **Activation & invalidation:**
   - On `activate`, delete every cache key not in `[SHELL_CACHE, STATIC_CACHE, WASM_CACHE]`.
   - Keep `skipWaiting()` + `clients.claim()` gated behind a gentle "Update available — Reload" toast (or safe `message: { type: 'SKIP_WAITING' }`) so an active 200-image batch isn't disrupted mid-flight by mismatched JS/WASM chunks.
5. **Base-path safety:** compute all prefixes relative to `new URL('./', self.registration.scope).pathname` so `/PicEdit/` (GitHub Pages) and `/` (Vercel) behave identically.
6. **Bug check:** do not cache `coi-serviceworker.js` itself long-term (browser HTTP cache must revalidate SW script).

### 1.2 HTTP `Cache-Control` Headers (GitHub Pages vs Vercel)

| Asset Class | GitHub Pages (fixed ~10 min max-age) | Vercel (`vercel.json` headers) |
| --- | --- | --- |
| HTML routes (`/**`) | Platform default (`max-age=600`) + SW handles offline | `public, max-age=0, must-revalidate` + COOP `same-origin` + COEP `credentialless` + CSP |
| `/_next/static/**` | Platform default + SW cache-first | `public, max-age=31536000, immutable` |
| `/wasm/<crate>/*.{wasm,js}` | Platform default + SW cache-first | `public, max-age=31536000, immutable` (ONLY if versioned/hashed path or `?v=<hash>`) + `Content-Type: application/wasm` on `.wasm` + `Cross-Origin-Resource-Policy: same-origin` |
| `/coi-serviceworker.js` | Platform default | `public, max-age=0, must-revalidate` + `Service-Worker-Allowed: /` |
| `/icons/**`, `/manifest.json` | Platform default | `public, max-age=86400, stale-while-revalidate=604800` |

> **Advantage on Vercel:** setting native COOP/COEP headers in `vercel.json` eliminates the first-load reload triggered by `coi-serviceworker.js` (`window.location.reload()` on first visit)! Keep `coi-serviceworker.js` active for GitHub Pages and offline caching, skipping reload when `window.crossOriginIsolated` is already `true`.

### 1.3 `WebAssembly.compileStreaming` & Shared Module Reuse

- `wasm-pack --target web` already emits `WebAssembly.instantiateStreaming(module, imports)` with automatic fallback to `arrayBuffer()` + `instantiate()` when `Content-Type: application/wasm` is absent (`public/wasm/compressor/compressor.js:150-164`).
- **Next upgrade (big win for worker pools):** currently every worker fetches and compiles its own WASM module (e.g., 4 workers × 905 KB `converter_bg.wasm`). Instead:
  1. Main thread (or first worker) calls `WebAssembly.compileStreaming(fetch(wasmUrl))` **once** (ensuring `application/wasm` MIME type; fallback `WebAssembly.compile(bytes)`).
  2. Cache the `WebAssembly.Module` promise per crate (reset on failure — fix the sticky failure bug in `src/bg-remover/lib/wasmLoader.ts:26`!).
  3. Pass the compiled `WebAssembly.Module` to every worker via `postMessage` (structured-cloneable in modern Chromium/Firefox/Safari; fall back to passing `wasmBgUrl` if cloning throws).
  - Result: 1 download + 1 compile per tool session instead of N×.

### 1.4 IndexedDB Model Caching & Quota Governance

Issues audited in `src/bg-remover/lib/modelCache.ts` and `src/bg-remover/lib/indexedDB.ts`:
- `indexedDB.ts` opens DB `'bg-remover'` with a **dead `modelCache` store**; `modelCache.ts` opens a **separate** DB `'bg-remover-cache'`. (And `bg-remover/server/` was a third unused attempt.)
- `modelCache.getSize()` (`modelCache.ts:190-212`) calls **`store.getAll()`**, loading **every multi-hundred-MB ONNX `ArrayBuffer` into RAM** just to sum byte lengths!
- `modelCache.init()` (`modelCache.ts:82-85`) swallows errors without clearing `this.initPromise`, permanently disabling caching after a transient error.
- `evictStaleCache()` runs only once per session; no LRU eviction, no `QuotaExceededError` recovery, no `navigator.storage.estimate()` check, no `lastAccessed` update.
- `robustDownload()` buffers the entire response in RAM via `response.arrayBuffer()` before writing.
- Global `globalThis.fetch` monkey-patch (`modelCache.ts:430-453`) intercepts unrelated concurrent requests during `removeBackground()`.

**Target design:**
1. Split into `modelCacheDb.ts`, `modelDownloader.ts`, `fetchInterceptor.ts` (keep interceptor strictly URL-scoped + reference-counted, passing non-matching URLs synchronously to `nativeFetch`; monitor future `@imgly/background-removal` releases for a native `customFetch` hook).
2. Store metadata (`{ key, size, version, createdAt, lastAccessedAt }`) in a separate `model_meta` object store so `getSize()` and LRU eviction **never read model blobs into RAM** (or iterate via `openKeyCursor` / `model_meta.getAll()`).
3. Check `navigator.storage?.estimate()` before caching; request `navigator.storage?.persist()` on user opt-in; cap cache size (e.g., 500 MB soft cap) with LRU eviction before writes.
4. On `QuotaExceededError` during `put()`: evict oldest unused model entries, retry once, and if still full surface a non-fatal "Running uncached (browser storage full)" status toast instead of failing BG removal.
5. Reset `initPromise = null` on DB open failure so transient errors can recover.
6. Remove the dead `modelCache` object store from `bg-remover` DB (bump `DB_VERSION` to 3 with `deleteObjectStore('modelCache')`).

---

## 2. Memory & Resource Management

### 2.1 Strict Object URL Lifecycle Audit

Every `URL.createObjectURL` / `revokeObjectURL` site currently in `src/`:

| File & Line | Purpose | Current Issue | Fix |
| --- | --- | --- | --- |
| `src/lib/zipUtil.ts:99,104` | ZIP blob download | **Synchronous** `revokeObjectURL` immediately after `a.click()` — can truncate/cancel downloads on Safari/iOS/Firefox mobile. | Defer revoke with `setTimeout(() => URL.revokeObjectURL(url), 10_000)` (shared `triggerBlobDownload()` helper). |
| `src/lib/downloadUtils.ts:35,40` | Single-item download | Same synchronous revoke bug! | Reuse shared `triggerBlobDownload()`. |
| `src/img-converter/hooks/useConversion.ts:61,66` | Download blob | `setTimeout(..., 1000)` (better, still short for huge PDFs on mobile) | Reuse shared `triggerBlobDownload()` (`10_000` ms). |
| `src/img-converter/hooks/useTracer.ts:238,243` | Download SVG | Same | Reuse shared `triggerBlobDownload()`. |
| `src/img-converter/lib/conversionWorkerBridge.ts:120` | Trace SVG preview URL | Created in bridge; must verify revocation on every retry/overwrite, not only item remove/clear. | Track & revoke old `result.url` whenever replacing an item's result in `useTracer.ts` and on unmount. |
| `src/img-converter/lib/conversionWorkerBridge.ts:182-183` | TIFF preview & thumbnail URLs | Created inside bridge; verify `useConversion.ts` revokes previous URLs on retry and unmount. | Add explicit `cleanupItemUrls` on unmount (`useEffect` cleanup reading `itemsRef.current`) across **all** tools. |
| `src/lib/thumbnailUtils.ts:48,76,112-115` | File preview & thumbnail | Good cleanup helper, but `img.src = ''` never cleared on load/error and uses `Promise.all` over all files. | Use `createImageBitmap` + `close()`; revoke on unmount too. |
| `src/bg-remover/lib/dataConversion.ts:23,28` | Blob → ImageData | Revokes properly inside load handler — good! | Ensure revoke runs in `finally`/error paths too. |
| `src/img-compressor/lib/compressionWorker.ts:220,224` | Output result | **Double memory:** builds base64 `dataUrl` (+33% RAM!) **AND** transfers `arrayBuf`! | Drop `dataUrl` completely; return `blob`/`arrayBuf` only and display via a single revocable Object URL on main thread. |
| `src/img-converter/lib/conversionWorkerBridge.ts:82` | Output preview | Calls `blobToDataUrl(result.previewBlob \|\| result.blob)` (base64 bloat for 50–200 items!). | Return `URL.createObjectURL(result.previewBlob \|\| result.blob)` and revoke with item lifecycle. |

### 2.2 `ImageBitmap.close()` Audit

Add `try { ... } finally { bitmap?.close(); }` everywhere (currently missing `finally` protection at):
- `src/img-compressor/lib/compressionUtils.ts:34,112`
- `src/img-converter/lib/conversionWorkerBridge.ts:314`
- `src/img-converter/lib/conversionWorker.ts:130,293` (line 382 already uses `finally`)
- `src/img-resizer/lib/resizeImage.ts:36-53` and `resizeWorker.ts:300-319` (already use `finally` — good reference!)
- `src/bg-remover/components/CompareSlider.tsx` (already closes on replace & unmount — good!)

Also release large `OffscreenCanvas` / `HTMLCanvasElement` backing stores immediately after encoding by setting `canvas.width = 0; canvas.height = 0;` (crucial on iOS Safari WebKit!).

### 2.3 Worker Pool Dynamic Sizing & Idle Shutdown

**Current bugs found:**
- `src/lib/workerPoolBridge.ts:43-46`: hardcodes `Math.min(Math.max(cores, 2), 4)` — spawns **2+ workers even on 1-core / 2 GB mobile phones**!
- `src/img-converter/lib/conversionWorkerBridge.ts`: instantiates **3 separate `WorkerPoolBridge` instances** (`bridge`, `traceBridge`, `previewBridge`) **PLUS** spawns an extra raw `new Worker()` inside `buildMultiPagePdfInWorker()` = **up to 13 workers** each loading a 905 KB WASM binary!
- No idle shutdown — workers and their WASM linear memories stay allocated forever until tab close.

**Target sizing & lifecycle:**
```ts
function computePoolSize(maxCap = 4): number {
	if (typeof navigator === 'undefined') return 1;
	const cores = navigator.hardwareConcurrency ?? 2;
	const memGb = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
	const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
	if (memGb !== undefined && memGb <= 2) return 1;
	if (isMobile) return Math.min(Math.max(cores - 1, 1), 2);
	if (memGb !== undefined && memGb <= 4) return Math.min(cores, 2);
	return Math.min(Math.max(cores - 1, 1), maxCap);
}
```
- **Consolidate `img-converter`:** single `WorkerPoolBridge` dispatching `'convert' | 'trace' | 'decode-preview' | 'build-multi-pdf'` message types (with per-op result typing) — cuts worst-case worker count from **13 → 2–4**!
- **Idle worker shutdown:** track `lastCompletedAt` per `WorkerSlot`; run an idle sweep timer (e.g., 60s desktop / 25s mobile) terminating slots with `busy === 0` (keeping `init` promise resettable so next job lazily respawns workers seamlessly, keeping compiled `WebAssembly.Module` cached!).
- **Route unmount cleanup:** call `terminate()` (or let idle timer reap promptly) when navigating away from a tool route.

### 2.4 Mobile Canvas Megapixel Caps (Preventing Tab OOM Crashes)

| Platform | Typical Canvas Area Limit | Safe PicEdit Working Cap | Behavior When Exceeded |
| --- | --- | --- | --- |
| iOS Safari / WebKit | ~16.7 MP (`4096 × 4096`) hard limit; silent blank canvas on overflow | **12 MP** safe / **16 MP** hard warn | Offer automatic downscale option or route through WASM/tiled resize without full canvas copy. |
| Android Chrome (low-RAM ≤ 4 GB) | ~32–50 MP before OOM kill | **20–24 MP** safe | Clamp pool concurrency to **1** for images > 12 MP; free canvases immediately (`width = height = 0`). |
| Desktop Chromium/Firefox | ~268 MP (16384²), RAM-bound | **64 MP** warn / **100 MP** decompression-bomb guard | Reject or require confirmation above limit (Section 6.2). |

Also handle **Safari zero-byte `toBlob()` / `convertToBlob()` failure** cleanly with an explicit actionable error message rather than blank preview.

### 2.5 `ArrayBuffer` Zero-Copy Transfers

- Extend `WorkerPoolBridge.execute(payload, onProgress, requestTimeoutMs, transfer?: Transferable[])` so callers pass ownership without copying.
- Stop cloning raw pixels with `imageData.data.buffer.slice(0)` unless the caller still reads the buffer afterwards.
- For `postMessage({ result }, transferBuffers)`, keep `tsconfig.worker.json` (`lib: ["ESNext", "WebWorker"]`) so transfers are strictly type-checked with zero `@ts-expect-error`.
- Remember: after transferring an `ArrayBuffer` out of WASM linear memory, **never transfer `wasm.memory.buffer` directly** (detaches WASM memory!); always copy/slice *only* the returned output slice, or allocate a fresh `Uint8Array` view copy (as `wasm-bindgen`'s `.slice()` already does in `compressor.js:40`).

---

## 3. Speed & Load Performance

### 3.1 WASM SIMD vs Multi-Threading (`SharedArrayBuffer`)

| Approach | Requires COOP/COEP? | Helps Single Huge Image? | Helps 50–200 Image Batch? | Binary & Complexity Cost | Verdict |
| --- | --- | --- | --- | --- | --- |
| **Multi-worker-per-image pool** (existing architecture, improved) | No | No | **Yes (near-linear scaling)** | Low | **Keep as primary parallelism model.** Zero contention, crashes isolated per worker. |
| **WASM SIMD128** (`-C target-feature=+simd128`) | No | **Yes (2–4× on loops/filters/SSIM/Lanczos)** | **Yes** | Ship dual `.wasm` (`simd` + `scalar` fallback) selected via `WebAssembly.validate()` feature probe | **High ROI** — add after baseline benchmarks on `compressor`, `resizer`, `pre/post-refinement`, and `converter`! |
| **Intra-image threads (`wasm-bindgen-rayon`)** | **Yes (`SharedArrayBuffer`)** | Yes | Often **worse** (thread-pool oversubscription alongside multi-worker batch!) | High (nightly/atomics rebuild, dual builds, iOS Safari quirks) | **Defer** — only consider for a single-image heavy action (e.g., 16K AVIF encode or BG removal refinement) when pool isn't busy. |

**Release profile audit (`wasm/Cargo.toml`):** currently workspace-wide `opt-level = "z"` optimizes for size, not throughput. Benchmark `opt-level = 3` (with `wasm-opt -O3`) specifically on hot pixel-crunch crates (`compressor`, `resizer`, `post-refinement`) vs binary size budget!

### 3.2 Code Splitting & Lazy Loading

- Keep route initial JS minimal:
  - `dynamic(() => import(...), { ssr: false })` for `VisualResizerModal`, `PdfMergePanel`, `TracerControls`/`TracerResults`, `DiagnosticsDrawer`, and `HistoryPanel`.
  - Dynamic `import('@imgly/background-removal')` only when the user actually uploads an image / clicks Process on `/bg-remover`.
  - Do **not** call `bridge.init()` on page mount if no files are selected — initialize worker pools lazily on first file drop (or warm on idle hover of drop zone).
- Use `next/dynamic` or standard `import()` carefully with Turbopack; add `optimizePackageImports` in `next.config.ts` if adding icon/UI libraries.

### 3.3 Rendering & Bundle Budgets

- Apply `content-visibility: auto; contain-intrinsic-size: 0 92px;` on non-virtualized dense sections (landing comparison table, settings panels).
- Measure `public/wasm/converter/converter_bg.wasm` (**905 KB** — 75% of all WASM!) using `twiggy top` / `wasm-bloat`; verify whether `ravif`, `vtracer`, and `tiff` can be **split into separate lazy WASM crates** (`converter-avif`, `converter-trace`, `converter-core`) so JPEG/PNG/BMP/ICO users don't download ~600 KB of AVIF + SVG-tracer code!
- Enable **Turbopack** persistent FS cache in CI (`~/.next/cache` / `.next/cache`) and benchmark `reactCompiler: true` in PR 6 (Doc 03).

---

## 4. High-Load Batch Processing (50–200+ Images)

### 4.1 Bounded Concurrency Everywhere

- **`createThumbnailItems` (`src/lib/thumbnailUtils.ts:43`):** currently runs **`Promise.all(files.map(...))`**, decoding ALL 200 full-res images simultaneously on the main thread!
  - Fix: bounded queue (concurrency `2` mobile / `4` desktop), use `createImageBitmap(file, { resizeWidth: 88, resizeHeight: 88, resizeQuality: 'low' })` where supported (avoids decoding full 48 MP texture just for an 88 px thumb!), fallback to `createImageBitmap` → draw scaled → `close()`, yield between chunks (`setTimeout(0)` / `requestAnimationFrame`) so UI stays responsive while dropping 200 files.
- **Keep input items as lightweight `File` handles** (disk-backed browser references), never pre-reading `arrayBuffer()` for queued items.

### 4.2 Memory-Aware Backpressure

- Track approximate active working-set bytes in `useBatchProcessor` / `WorkerPoolBridge`:
  - Estimate decode footprint per image: `width * height * 4 * 2.5` bytes (source RGBA + working copy + canvas backing).
  - Soft memory budget: **128 MB** on mobile (`deviceMemory <= 4` or mobile UA), **384 MB** on desktop.
  - Before dispatching an item to a worker: if `inFlightBytes + estimatedBytes > budget && inFlightCount >= 1`, wait for a slot to finish. Large 24–48 MP photos automatically serialize instead of OOM-crashing the tab!
- Allow optional **auto-evict preview URLs** for completed off-screen items when count > 50, regenerating lazily on scroll/expand.

### 4.3 Streaming ZIP Creation (Replace In-RAM `createZip`)

Current `src/lib/zipUtil.ts:17-93` loads **every** output file into `Uint8Array[]` simultaneously and clones every chunk again via `.buffer.slice()` — **2–3× peak RAM** for 200 images (easily 1–2 GB → tab crash!).

**Two-tier streaming design (`src/lib/zipUtils.ts`):**
1. **Tier 1 — Direct-to-disk streaming (Chromium desktop):** when `window.showSaveFilePicker` is supported, stream local-file-header + `entry.blob.stream()` chunks + data descriptor (flag bit 3, incremental `crc32Update()`) straight to `FileSystemWritableFileStream`! Peak JS RAM ≈ **1 chunk (~256 KB–1 MB)** regardless of 200 or 2,000 images!
2. **Tier 2 — Fallback chunked `Blob` assembly (Safari / Firefox / Mobile):** iterate completed items **sequentially**, reading **one** `blob` at a time only to compute incremental CRC-32 (or read `stream().getReader()`), pushing the original `Blob` slice reference directly into `BlobPart[]` (**zero** full-copy `Uint8Array[]` array held in RAM!). Pass `BlobPart[]` directly to `new Blob(parts, { type: 'application/zip' })` without `.buffer.slice()`!
3. **ZIP hardening & edge cases:**
   - Sanitize every filename (Section 6.3) and **deduplicate colliding names** (`photo.jpg`, `photo (2).jpg`, ...) so entries never overwrite on extract.
   - Guard against **ZIP32 4 GB / 65,535-entry limit**: warn user clearly or implement ZIP64 extra field if total size > 4 GiB.
   - Add cancel support (`AbortSignal`) and progress callback (`"Packing 42 / 200…"`).

### 4.4 Virtualization for Large Result Lists

Current `src/components/ComparisonResults/ScrollContainer.tsx` renders **all 200 `ResultRow` DOM nodes**, wraps them in `AnimatePresence` (exit animations across 200 nodes), and attaches a `MutationObserver` with `subtree: true` firing on every progress update!

**Fix:**
- Integrate **`@tanstack/react-virtual`** (~4 KB gzip) inside `ScrollContainer` when `items.length > 20` (keep simple non-virtualized render for ≤ 20 items).
- Disable `AnimatePresence` layout/exit animations automatically when `items.length > 30` so batch clear/remove is instant.
- Remove `MutationObserver({ subtree: true })` (re-check scroll fades on `scroll` + `ResizeObserver` + `items.length`).
- Memoize individual rows with stable callbacks (pass `item.id` instead of inline closures per row).

### 4.5 Retry / Cancel Correctness

Bugs found in `src/hooks/useBatchProcessor.ts`:
- `retryOne` (line 316) and `retryAll` (line 343) rely on **`await new Promise(r => setTimeout(r, 0))`** hoping React flushed `itemsRef` before starting work! Replace with synchronous pending-state ref/map update (single source of truth).
- `processOne` links `batchAbortRef.signal` via `addEventListener('abort', ...)` (line 173) **without removing the listener** in `finally` — leaks listeners over 200 items!
- `cancelOne` / `cancelAll` abort the JS `AbortController`, **not** the in-flight worker execution! Add:
  1. Worker-side `cancelledIds = new Set<number>()` checked between pipeline stages (`{ type: 'cancel', id }`).
  2. For immediate hard-cancel on a stuck huge image (e.g., AVIF encode taking 30s), allow `WorkerPoolBridge.cancel(id)` to **terminate & lazily respawn** only that worker slot while preserving other slots!
- Track batch progress updates via `requestAnimationFrame` coalescing rather than multiple `setTimeout` churns.

### 4.6 Resumable, Low-RAM PDF Assembly

Current `src/img-converter/lib/pdfBuilder.ts` holds every JPEG byte array in RAM **and** allocates a contiguous `new Uint8Array(totalSize)` copying everything again (**3× peak RAM**!).

**Target design:**
1. **Immediate win:** replace final `new Uint8Array(totalSize)` copy loop (lines 236-247) with `new Blob(parts, { type: 'application/pdf' })` (accepting `Uint8Array | string` directly — **eliminates the contiguous full-PDF copy!**).
2. **Large PDFs (50–200+ pages) — OPFS page spooling:** encode each page JPEG **one at a time**, immediately stream/write the JPEG bytes into an Origin Private File System directory (`opfs://picedit-pdf/<jobId>/page-0001.jpg`) + persist a JSON checkpoint manifest (`{ jobId, config, pages: [{ index, name, width, height, bytes, status }] }`), freeing RAM after every page!
3. **Resumable assembly:** if tab crashes or reloads mid-merge, offer `"Resume PDF (73 / 140 pages ready)"` reading existing OPFS page blobs sequentially and assembling final PDF via `showSaveFilePicker()` or `Blob` parts.
4. **Cleanup:** delete completed/cancelled OPFS job dirs automatically, plus sweep orphan dirs > 24h old on startup. Fallback gracefully to in-memory chunked `Blob` if OPFS is unavailable (private browsing).

---

## 5. Reliability, Error Handling & Observability

### 5.1 React Error Boundaries per Tool Route

Currently **zero** `ErrorBoundary` or `error.tsx` components exist anywhere in `src/`.
- Add `src/components/ErrorBoundary.tsx` (class component catching render errors with "Retry tool", "Clear local cache", and "Copy error report" actions — zero external reporting).
- Add Next.js App Router `src/app/global-error.tsx` + route-level `error.tsx` under:
  - `src/app/bg-remover/error.tsx`
  - `src/app/img-compressor/error.tsx`
  - `src/app/img-resizer/error.tsx`
  - `src/app/img-converter/error.tsx`
- Also wrap heavy sub-views (`VisualResizerModal`, `PdfMergePanel`, `CompareSlider`) in isolated `<ErrorBoundary>` instances so one modal crash never wipes the user's batch list.

### 5.2 Worker Crash Recovery

- Listen to **both** `worker.onerror` **and** `worker.onmessageerror` (serialization/OOM failures!) in `WorkerPoolBridge`.
- On crash: reject only in-flight ops on that slot, remove dead slot, **auto-respawn** a replacement slot with bounded backoff (max 3 restarts per minute to prevent crash loops).
- If a single file triggers a worker crash twice (e.g., corrupted TIFF/AVIF panicking WASM), mark **that item** as `error` ("File caused decoder crash — skipped safely") instead of killing the entire batch, and fall back to Canvas where supported.
- Clear WASM `loadPromises` on failure so users can click Retry without reloading the tab.

### 5.3 Quota, Offline & Unsupported-Browser UX

- **Offline banner:** subscribe to `online`/`offline` events; distinguish clearly between *offline-ready tools* (Compressor, Resizer, Converter work 100% offline once SW cached!) vs *model download required* (BG Remover when uncached).
- **Capability probe (`src/lib/capabilities.ts`):** check once on mount: `isSecureContext`, `crossOriginIsolated`, `SharedArrayBuffer`, `WebAssembly`, `OffscreenCanvas`, `createImageBitmap`, `showSaveFilePicker`, `navigator.storage.estimate`, AVIF canvas encode support (`canvas.toDataURL('image/avif')` probe). Surface graceful inline notices instead of cryptic runtime exceptions.
- **Storage quota UX:** detect `QuotaExceededError` in both `storageUtils.ts` and `modelCacheDb.ts`; offer one-click "Free model cache" action.

### 5.4 Privacy-Preserving Local Diagnostics Drawer

Zero Sentry, zero analytics, zero network beacons — everything stays 100% local:
- In-memory ring buffer (`src/lib/diagnostics.ts`, max 200 entries, structured `{ ts, level, scope, msg, meta? }`, **never logs filenames or image contents**).
- Toggleable drawer (footer link / keyboard shortcut `Ctrl+Shift+D`) showing:
  - Build version / commit hash, `WASM_HASH`, loaded crates + load timings + SIMD status.
  - Pool status (active/idle/restarts per tool), `crossOriginIsolated`, `isSecureContext`, `hardwareConcurrency`, `deviceMemory`.
  - IndexedDB model cache size vs `navigator.storage.estimate()` quota, SW cache version & status, OPFS orphan status.
  - Actions: **Copy Diagnostics JSON**, **Clear Model Cache**, **Reset Saved Settings**, **Force SW Update / Reset**.

---

## 6. Security & Privacy Hardening

### 6.1 Content Security Policy (CSP)

- **Vercel (`vercel.json` HTTP header — authoritative):**
  ```text
  default-src 'self';
  script-src 'self' 'wasm-unsafe-eval' 'sha256-<JSON_LD_HASH>';
  style-src 'self' 'unsafe-inline';
  img-src 'self' blob: data:;
  font-src 'self' data:;
  worker-src 'self' blob:;
  connect-src 'self' https://staticimgly.com https://cdn.img.ly;
  object-src 'none';
  base-uri 'self';
  form-action 'self';
  frame-ancestors 'none';
  ```
  - Note: confirm exact runtime requirements of `next/font/google` (Next self-hosts Outfit/Fira Code at build time → `font-src 'self' data:`), `@imgly/background-removal` CDN endpoints, and `coi-serviceworker.js` before enforcing (start in `Content-Security-Policy-Report-Only`!).
  - Next.js inline hydration scripts require either hash generation in post-build script or checking Next 16 static export CSP compatibility; document exact tradeoff honestly (never blindly break static hydration).
- **GitHub Pages caveat:** custom HTTP headers (including `frame-ancestors`, COOP, COEP, HSTS) **cannot** be configured on GitHub Pages. Use `<meta http-equiv="Content-Security-Policy">` for supported directives only (excluding `frame-ancestors` / `report-uri`), plus `coi-serviceworker.js` for COOP/COEP.

### 6.2 Strict MIME & File Validation (Magic Bytes + Bomb Guard)

Never trust `file.type` or file extension alone (both `FileUploader.tsx` and `thumbnailUtils.ts` currently check `f.type.startsWith('image/')`).
- Create `validateImageMagicBytes(file: File)` reading only the first **16–64 bytes** (`file.slice(0, 64).arrayBuffer()`):
  - **PNG:** `89 50 4E 47 0D 0A 1A 0A`
  - **JPEG:** `FF D8 FF`
  - **GIF:** `47 49 46 38 (37|39) 61`
  - **WebP:** `RIFF` + bytes `8..12` = `WEBP`
  - **BMP:** `42 4D`
  - **TIFF:** `49 49 2A 00` (LE) or `4D 4D 00 2A` (BE)
  - **ICO:** `00 00 01 00`
  - **AVIF / HEIC:** bytes `4..8` = `ftyp` + brand `avif`/`avis`/`mif1`
  - **SVG:** text prefix check (allow only where explicitly supported, and always sanitize!).
- **Decompression-bomb guard:** parse header dimensions (or check `bitmap.width * bitmap.height` immediately before full `getImageData()` allocation) and reject/cap files exceeding e.g. **100 MP** or single axis **> 16,384 px** (prevents a 50 KB malicious PNG expanding into 16 GB RGBA!).
- **File size guard:** configurable soft warn (e.g., 50 MB) and hard reject (e.g., 250 MB) per input file.

### 6.3 Zip-Slip & Filename Sanitization (`src/lib/zipUtils.ts`)

Before writing any entry name into a ZIP (or downloading a single file):
- Normalize slashes, strip leading `/` or `\` and Windows drive prefixes (`C:`).
- Split on `/` and drop any `..`, `.`, or empty segment (or flatten strictly to basename — PicEdit ZIPs are flat!).
- Strip control chars (`\x00-\x1F`, `\x7F`) and illegal filename chars (`<>:"|?*`).
- Prefix Windows reserved device names (`CON`, `PRN`, `AUX`, `NUL`, `COM1–9`, `LPT1–9`).
- Truncate cleanly to ≤ 200 UTF-8 bytes preserving extension.
- Deduplicate case-insensitively (`photo.png`, `photo (2).png`).

### 6.4 SVG XSS Sanitization (`src/lib/svgSanitizer.ts`)

Even though `vtracer` generates geometric `<path>` SVG output, defense-in-depth is required for **both** traced outputs and any uploaded SVGs:
- Parse with `DOMParser` (`image/svg+xml`) and **rebuild/filter via strict allowlist**:
  - Allowed tags: `svg`, `g`, `path`, `rect`, `circle`, `ellipse`, `line`, `polyline`, `polygon`, `defs`, `clipPath`, `linearGradient`, `radialGradient`, `stop`, `title`, `desc`.
  - **Strip** `<script>`, `<foreignObject>`, `<iframe/embed/object>`, `<style>` (or sanitize rules), `<iframe>`, `<animate*>`/`<set>` event triggers, `<image>` with external `http(s):`/`data:` URLs.
  - Strip **all** `on*` event attributes and any `href` / `xlink:href` not starting with `#` (internal fragment refs only).
  - Enforce `xmlns="http://www.w3.org/2000/svg"` and strip malformed XML / XXE doctypes (`<!DOCTYPE`, `<!ENTITY`).
- Never inject raw SVG via `dangerouslySetInnerHTML`; render previews via `<img src={sanitizedBlobUrl}>` (modern browsers disable scripts/external fetches inside `<img>`-loaded SVGs).

### 6.5 Secure-Context Checks

Gate APIs behind `window.isSecureContext`:
- Service Worker / `coi-serviceworker.js` registration
- `navigator.share` / `navigator.canShare`
- `navigator.clipboard.writeText`
- `navigator.storage.estimate` / `persist` / OPFS (`navigator.storage.getDirectory`)
- `window.showSaveFilePicker`
Provide clear inline fallback text on insecure `http://` LAN previews (outside `localhost`).

---

## 7. Phased Implementation Checklist, Budgets & Verification

### 7.1 Measurable Production Budgets

| Metric | Target Budget | Measurement Method |
| --- | --- | --- |
| Route initial JS (gzipped, excl. lazy modals/models) | **≤ 180 KB** per tool route | `next build` output / `@next/bundle-analyzer` |
| Shared shell CSS (gzipped) | **≤ 25 KB** | `out/_next/static/css/*.css` gzip size |
| Total WASM (uncompressed) | **≤ 1.0 MB** (or **≤ 400 KB** core after splitting `converter`!) | `ls -lh public/wasm/*/*.wasm` |
| Individual WASM crate (core codecs) | **≤ 100 KB** gzipped each | `gzip -c *.wasm \| wc -c` |
| Worst-case concurrent workers | **1–2** mobile, **≤ 4** desktop (down from 13!) | Diagnostics drawer / DevTools Threads |
| Peak RAM: 200 × 2 MB JPEG batch + ZIP | **≤ 450 MB** (no tab crash on 4 GB phone) | Chrome Task Manager / `performance.memory` |
| Peak RAM: 100-page PDF merge | **≤ 150 MB** w/ OPFS streaming | Chrome DevTools Memory heap snapshot |
| Thumbnail generation (200 dropped files) | **< 16 ms** main-thread blocking slices (60 fps UI) | DevTools Performance trace |
| Offline cold reload (after 1st visit) | **100%** tools except uncached AI model load | DevTools Network → Offline |
| `crossOriginIsolated` | `true` on Vercel (1st load) & GH Pages (2nd load) | Console / Diagnostics drawer |
| Lighthouse Performance / Best Practices | **≥ 90 / ≥ 95** (desktop & throttled mobile) | Lighthouse CLI / Chrome DevTools |

### 7.2 Phased Rollout

- **Phase A — Foundation & Safety (High ROI, Low Risk)**
  - [ ] Shared `triggerBlobDownload()` (delayed revoke) + `fileUtils.ts` (magic-byte check, bomb guard, filename sanitizer).
  - [ ] `ErrorBoundary.tsx` + `global-error.tsx` + 4 route `error.tsx` files.
  - [ ] Fix sticky WASM failure cache (`wasmLoader.ts`), `ImageBitmap.close()` in `try/finally`, `canvas.width = canvas.height = 0`.
  - [ ] Remove dead `src/lib/workerPool.ts` and `src/bg-remover/server/` + `wasm/server/`.
  - [ ] Fix `useBatchProcessor.ts` `setTimeout(0)` retry race + `abort` listener leak.
- **Phase B — Resource & Batch Hardening**
  - [ ] Consolidate `img-converter`'s 3 pools + raw PDF worker → 1 shared `WorkerPoolBridge`.
  - [ ] Add mobile/low-RAM dynamic pool sizing, idle shutdown, `transfer[]`, and compiled `WebAssembly.Module` sharing.
  - [ ] Drop base64 `dataUrl` double-allocation in compressor & converter results.
  - [ ] Bounded concurrency + `createImageBitmap` resize in `thumbnailUtils.ts`.
  - [ ] Streaming ZIP (`showSaveFilePicker` + sequential chunked `Blob` fallback + zip-slip sanitizer + name dedup).
  - [ ] Virtualized `ScrollContainer` (`@tanstack/react-virtual`) + disable `AnimatePresence` above 30 items.
  - [ ] Chunked `Blob` PDF assembly + OPFS spooling/resume for large merges.
- **Phase C — Caching, Offline & Security**
  - [ ] Extend `public/coi-serviceworker.js` safely (preserve COOP/COEP headers on cached navigations, versioned buckets, `basePath`-safe).
  - [ ] Add `vercel.json` (immutable headers, native COOP/COEP, `application/wasm`, report-only CSP → enforced CSP).
  - [ ] Split `modelCache.ts` + `model_meta` store (kill `getAll()` RAM bomb) + LRU/quota eviction + drop dead store from `sessionDb.ts`.
  - [ ] Add `svgSanitizer.ts`, `capabilities.ts`, `DiagnosticsDrawer.tsx`, and secure-context checks.
- **Phase D — Performance Tuning**
  - [ ] Audit `converter_bg.wasm` with `twiggy` and split optional AVIF / SVG-trace crates if justified.
  - [ ] Benchmark `opt-level = 3` + `wasm-opt -O3` and SIMD128 dual builds.
  - [ ] Lazy-load heavy panels (`VisualResizerModal`, `PdfMergePanel`, `TracerControls`, `@imgly/background-removal`).

### 7.3 Verification Commands

```bash
# Static checks
bun run lint
bun run format:check
bun run typecheck

# Build & artifact verification (no missing WASM, no leaked .gitignore)
bun run build
test ! -f out/wasm/*/.gitignore
ls -lh out/wasm/*/*.wasm
du -sh out/wasm/*

# Rust crate checks
cargo fmt --manifest-path wasm/Cargo.toml --all -- --check
cargo clippy --manifest-path wasm/Cargo.toml --workspace --all-targets -- -D warnings
cargo test --manifest-path wasm/Cargo.toml --workspace

# Local static preview (tests basePath + COOP/COEP + SW offline)
PAGES_BASE_PATH=/PicEdit bun run build:next && bun run preview
```

Manual smoke-test matrix per release:
1. Drop **100+ mixed JPEG/PNG** files → verify smooth scroll, bounded workers, cancel/retry mid-batch, and streaming ZIP download extracts cleanly (no colliding/unsafe filenames).
2. Merge **60+ photos to PDF** on desktop and mobile emulation (4× CPU throttle, 2 GB memory profile) → verify peak RAM stays below budget and PDF opens cleanly.
3. Enable DevTools **Offline** after loading once → verify `/`, `/img-compressor`, `/img-resizer`, `/img-converter` reload and process images offline; `/bg-remover` warns cleanly if model uncached.
4. Upload spoofed file (text renamed `.png`), oversized dimensions PNG, and malicious SVG (`<script>`, `onload=`) → verify rejection/sanitization.
5. Verify `window.crossOriginIsolated === true` and Diagnostics Drawer reports accurate cache/pool stats with zero console errors.

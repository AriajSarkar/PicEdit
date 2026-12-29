# PicEdit Compressor: Road To Giant-Tier

## Direct Verdict

Your current compressor is not a giant yet.

It is a serious stage-1 compression pipeline with real algorithmic work in Rust, but the final product is still mostly controlled by browser encoders.

That distinction matters.

Right now:

- `wasm/compressor/src/lib.rs:23-49` does useful preconditioning.
- `wasm/compressor/src/quantize.rs:67-169` does real palette reduction work.
- `wasm/compressor/src/png_filter.rs:14-41` does real row-filter analysis.
- `src/img-compressor/lib/compressionWorker.ts:183-193` still hands final encoding to `OffscreenCanvas.convertToBlob()`.

So today PicEdit is best described as:

- a smart browser-side image preprocessor
- with some true compression-aware algorithms
- but not yet an end-to-end compression engine

If you execute the roadmap in this document and hit the metrics at the end, then yes, you can credibly call PicEdit giant-tier in its chosen lane.

But only if you choose a lane first.

Trying to become a giant in PNG, JPEG, WebP, AVIF, JXL, perceptual metrics, batch tooling, and browser UX all at once will produce a wide project, not a deep one.

The most realistic path to giant status from your current code is:

1. become a giant browser-side PNG and web-graphics compressor first
2. then become a giant pre-analysis and rate-control layer for lossy formats
3. only after that, consider owning a full JPEG/WebP/AVIF/JXL codec path

That is the honest path.

## What You Actually Have Today

### Strengths You Should Keep

- You already own real image-processing logic in Rust instead of just wiring sliders to Canvas.
- Your worker and concurrency architecture is stronger than many image tools:
  - `src/lib/workerPoolBridge.ts`
  - `src/hooks/useBatchProcessor.ts`
- Your active compression path runs off the main thread:
  - `src/img-compressor/lib/compressionWorker.ts`
- Your code is small enough that you can still reshape the architecture without spending months untangling it.

### The Real Ceiling In The Current Design

Your Rust currently improves pixels before encoding.

The giants improve pixels, choose transforms, choose quantization, choose filters, choose partitions, choose entropy models, choose code trees, and then emit the final bitstream.

That is the gap.

The core truth is:

- you currently optimize image samples
- the giants optimize coding decisions

Until you own the coding decisions, you will always hit a ceiling.

## What The Giants Actually Do That You Do Not Yet Do

This is the most important section in the document.

The lesson from every giant is the same:

> giant compressors search the coding space, not just the pixel space

### 1. `oxipng`: search over candidate encodings, not one heuristic pass

Relevant files inspected:

- `oxipng/src/lib.rs`
- `oxipng/src/filters.rs`
- `oxipng/src/evaluate.rs`

What it does that your code does not:

- tries multiple filter strategies, not only the five basic row filters
- evaluates candidates by actual compressed size, not a proxy like sum of absolute filtered bytes
- performs reductions before final output:
  - color type changes
  - bit depth reductions
  - interlace decisions
  - alpha optimization
- keeps competing candidates and picks the smallest real output
- uses the deflater itself as part of the decision process

Why that matters for PicEdit:

- your `wasm/compressor/src/png_filter.rs:10-12` says "proxy for entropy"
- `oxipng` does not stop at a proxy
- a proxy is fine for a first approximation
- a giant validates against real compressed bytes

Your current PNG filter work is useful, but it is still pre-encoder scoring.

`oxipng` is bitstream-aware scoring.

That is a full class above.

### 2. `libimagequant`: median-cut is only the starting point

Relevant files inspected:

- `libimagequant/src/mediancut.rs`
- `libimagequant/src/kmeans.rs`
- `libimagequant/src/remap.rs`
- `libimagequant/src/quant.rs`

What it does that your code does not:

- histogram weighting by perceptual importance
- variance-aware splitting instead of only longest-axis + largest bucket
- K-means palette refinement after initial bucket split
- iterative feedback loops to improve the palette
- selective dithering based on edge/noise maps
- palette error modeling and quality targets
- remap decisions that react to masking and local structure

Why that matters for PicEdit:

Your quantizer in `wasm/compressor/src/quantize.rs` is good first-generation quantization:

- split by longest axis
- centroid palette
- nearest-color remap
- Floyd-Steinberg diffusion

That is respectable.

It is also exactly where giant quantizers begin, not where they finish.

To become giant-tier in palette compression, you need:

- a weighted histogram
- a better split criterion
- palette refinement loops
- better dithering control
- entropy-aware palette ordering
- actual indexed output, not just RGBA recoloring

### 3. `mozjpeg`: search the rate-distortion space of JPEG itself

Relevant files inspected:

- `mozjpeg/README-mozilla.txt`
- `mozjpeg/jcdctmgr.c`
- `mozjpeg/jcmaster.c`
- `mozjpeg/jcparam.c`

What it does that your code does not:

- trellis quantization
- quant-table tuning
- progressive scan planning
- Huffman optimization
- scan optimization by coding cost
- psychovisual tuning modes:
  - PSNR
  - HVS-PSNR
  - SSIM
  - MS-SSIM
- overshoot deringing logic for edge quality

Why that matters for PicEdit:

Your current JPEG path is:

- optional denoise
- optional resize
- browser encode

That can improve input quality/size behavior.

It does not search JPEG coding decisions.

This is why even very good preprocessing cannot close the full gap to a codec giant.

### 4. `libwebp`: codec-aware transforms, segmentation, and entropy modeling

Relevant files inspected:

- `libwebp/src/webp/encode.h`
- `libwebp/src/enc/vp8l_enc.c`
- `libwebp/src/utils/filters_utils.c`
- `libwebp/src/utils/huffman_encode_utils.c`

What it does that your code does not:

- segments with different quant/filter settings
- spatial noise shaping
- auto-filter search
- alpha-specific compression choices
- predictor transform selection
- cross-color transform decisions
- palette and non-palette mode search
- near-lossless preprocessing inside the codec pipeline
- LZ77 mode selection
- optimized Huffman tree construction

Why that matters for PicEdit:

Your current design has one main global preprocessing pipeline.

The giant WebP encoders adapt decisions per feature class and per coding mode.

They are not asking:

- "should we denoise this image?"

They are asking:

- "what transform family should this image use?"
- "should this region be palette-coded?"
- "what entropy structure gives the shortest stream?"

That is the difference between smart preprocessing and mature compression.

### 5. `rav1e`: giant codecs are search engines

Relevant files inspected:

- `rav1e/src/rdo.rs`
- `rav1e/src/me.rs`
- `rav1e/src/partition.rs`
- `rav1e/src/cdef.rs`
- `rav1e/src/lrf.rs`

What it does that your code does not:

- motion estimation
- partition search
- transform-type search
- rate-distortion optimization
- deblocking optimization
- CDEF search
- loop restoration search
- rollback/checkpoint-based candidate testing

Why this matters even though PicEdit is not a video encoder:

`rav1e` exposes the deepest universal lesson:

giants are built around structured search and cost evaluation.

That principle applies to still-image compression too.

You do not need video motion estimation to learn from `rav1e`.

You do need its mentality:

- generate candidates
- score them with rate + distortion
- keep checkpoints
- rollback cheaply
- iterate until no better candidate exists

### 6. `libjxl`: perceptual modeling is not optional at giant tier

Relevant files inspected:

- `libjxl/lib/jxl/enc_xyb.cc`
- `libjxl/lib/jxl/enc_adaptive_quantization.cc`
- `libjxl/lib/jxl/enc_heuristics.cc`
- `libjxl/lib/jxl/enc_modular.cc`
- `libjxl/lib/jxl/enc_ans.cc`
- `libjxl/lib/jxl/encode.cc`

What it does that your code does not:

- converts into an opsin/XYB perceptual color space
- builds adaptive quantization fields
- chooses heuristics for AC strategy, CfL, EPF, and gaborish
- does modular transforms and transform chaining
- uses ANS/Huffman/LZ77 entropy machinery
- tunes quantization against perceptual behavior, not only simple RGB error

Why that matters for PicEdit:

Your weighted RGB distance and luminance SSIM are good beginner-to-intermediate perceptual tools.

They are nowhere near a giant perceptual model.

If you want giant-tier quality decisions, you need:

- linear-light processing where appropriate
- a perceptual color space
- local masking
- texture sensitivity
- multi-scale quality estimation
- a quantization field, not one global strength slider

## The Single Biggest Truth About Your Current Compressor

Today, PicEdit is not bottlenecked by the lack of one more heuristic.

It is bottlenecked by not owning the final output bitstream.

This is visible directly in your code:

- `src/img-compressor/lib/compressionWorker.ts:188-193`
- `src/img-compressor/lib/compressionUtils.ts:90-97`

That means:

- your PNG filter selector does not control final PNG bytes
- your quantizer does not emit indexed PNGs
- your SSIM is advisory, not part of an optimization loop
- your denoise is global, not candidate-driven

Until you change that architecture, every new heuristic you add will have diminishing returns.

## Exact Weaknesses In Your Current Rust

### 1. `wasm/compressor/src/denoise.rs` is useful but too global and too static

Current strengths:

- bilateral structure preserves edges better than plain blur
- separable pass keeps it practical
- chroma smoothing uses luminance contrast gating

Current limits:

- processing happens in gamma-encoded RGB, not linear light
- there is no explicit noise estimation step
- parameters are mostly global:
  - `radius`
  - `strength`
- there is no texture classifier
- there is no reuse of local statistics for later quantization decisions
- alpha is only preserved, not meaningfully modeled

How to improve it:

- convert denoise decisions to a linear-light or perceptual domain
- estimate local noise level per tile before filtering
- classify tiles into:
  - flat
  - edge
  - texture
  - noisy texture
- build a mask that feeds both denoise and quantization
- make denoise output candidate-dependent:
  - no denoise
  - weak denoise
  - chroma-only denoise
  - edge-constrained denoise
- make the encoder choose among those candidates using a cost model

What giant lesson this matches:

- `libjxl` quant/masking pipeline
- `libwebp` preprocessing plus codec-side decisions

### 2. `wasm/compressor/src/quantize.rs` is the best place to invest next

Current strengths:

- median-cut split
- weighted channel distance in nearest search
- Floyd-Steinberg dithering

Current limits:

- works directly on all pixels, not a weighted histogram
- split decision is based on longest axis only
- bucket selection is based on bucket size, not expected error reduction
- centroid is in gamma RGB, not perceptual color space
- no K-means or centroid refinement loop
- no palette ordering optimization for entropy
- no transparent-color modeling
- no selective dithering
- output remains full RGBA instead of indexed pixels + palette

This last point is critical:

If your output remains RGBA, then your quantizer improves local correlation, but you do not get the full giant-tier win of indexed coding.

To become giant-tier here, rebuild this module in layers:

#### Layer 1: weighted histogram

- collapse repeated colors into histogram entries
- store:
  - count
  - perceptual weight
  - alpha class
  - local texture importance

#### Layer 2: better splitting

- choose split buckets by estimated error reduction, not only bucket size
- use variance and weighted error, closer to `libimagequant/src/mediancut.rs`
- allow trying multiple split axes

#### Layer 3: palette refinement

- after initial median cut, run K-means style refinement
- repeat until:
  - palette change is tiny
  - error reduction stalls
  - iteration budget is hit

#### Layer 4: better remap

- remap in perceptual space
- treat alpha and transparent RGB carefully
- build a dither map
- use selective dithering:
  - less on edges
  - more on flat gradients
  - almost none on already noisy regions

#### Layer 5: emit palette-coded structures

- output:
  - palette
  - indices
  - alpha table if needed
- this is the bridge from "quantized image" to "real indexed compression"

This is one of the most achievable giant moves from your current base.

### 3. `wasm/compressor/src/png_filter.rs` is real, but only first-generation logic

Current strengths:

- tries all five PNG base filters per row
- computes a row-wise decision

Current limits:

- cost is `sum(abs(filtered_byte))`
- no entropy estimate beyond that
- no actual trial deflate
- no filter strategy families
- no alpha-zero optimization
- no region-level or multi-row reasoning
- not wired into a PNG writer

What to build instead:

#### Stage A: stronger scoring

- keep current proxy as a fast pre-pass
- add:
  - byte histogram entropy
  - bigram entropy
  - short trial deflate score

#### Stage B: filter families

- per-row exact choice
- mostly-one-filter strategy
- filter family by region
- filter caching from similar adjacent rows

#### Stage C: alpha-aware optimization

- zero invisible RGB where safe
- optimize transparent runs for better filter outputs
- separate strategies for:
  - opaque
  - binary-alpha
  - soft-alpha

#### Stage D: real encoded-byte evaluation

- build candidate filtered streams
- run actual deflate candidates
- choose by real compressed size

That is the jump from "good heuristic" to "`oxipng` mentality".

### 4. `wasm/compressor/src/ssim.rs` is a verifier, not yet an optimizer-grade metric

Current strengths:

- cheap
- deterministic
- useful for basic verification

Current limits:

- luminance-only
- fixed 8x8 windows
- no Gaussian weighting
- no multi-scale behavior
- no masking
- no color penalty

How to upgrade it:

- add MS-SSIM
- add optional chroma-aware quality term
- add a block heatmap output, not only one scalar
- use that heatmap to drive:
  - quantization strength
  - dithering
  - denoise masks

Important rule:

Do not waste six months building a perfect metric before you own the encoder path.

Upgrade metric work after you can use it in a real candidate loop.

## Exact Weaknesses In Your TypeScript Compression Path

### 1. `compressionWorker.ts` is the active shipping truth, so fix it first

Important lines:

- `src/img-compressor/lib/compressionWorker.ts:147-180`
- `src/img-compressor/lib/compressionWorker.ts:183-193`

What it currently does:

- decode
- maybe resize
- maybe run Rust
- maybe quantize PNG colors
- encode through `canvas.convertToBlob`

What it should become:

- decode
- maybe resize
- build a canonical intermediate image representation
- generate multiple compression candidates
- let a codec-aware evaluator score them
- emit the chosen bitstream

The biggest architecture change you need is:

create an explicit encoder interface instead of using Canvas as the only final encoder.

That interface should allow:

- `encode_png(candidate)`
- `encode_jpeg(candidate)`
- `encode_webp(candidate)`
- `score(candidate)`

Even if version 1 only has your own PNG encoder and browser fallback for the rest, the architecture should stop assuming Canvas is the truth.

### 2. `compressionUtils.ts` duplicates critical logic and already drifts

Important lines:

- `src/img-compressor/lib/compressionUtils.ts:26-140`
- `src/img-compressor/lib/compressionUtils.ts:146-175`

This file repeats the compression pipeline outside the worker.

That creates two problems:

- algorithm drift
- benchmark confusion

You already have a concrete drift:

- worker binary search seeds `bestBlob` with low quality:
  - `compressionWorker.ts:81`
- fallback utility seeds `bestBlob` with high quality:
  - `compressionUtils.ts:154`

Those are not equivalent behaviors.

If the fallback path stays alive, giant-tier claims become harder to defend because you no longer have one compressor, you have two.

Fix:

- create one canonical compression core
- keep worker and fallback as transport/execution layers only
- never duplicate search logic

### 3. `worker.ts` exposes operations you are not fully using

Important lines:

- `src/img-compressor/worker.ts:94-99`

You already expose `png-filters`.

That is good.

But it currently proves the architecture gap:

- the operation exists
- the main compression path does not use it to create final PNG bytes

You should either:

- wire it into a real PNG encoder

or:

- stop presenting it as part of the active compression story until it is real

### 4. `types/index.ts` limits the product scope too early

Important lines:

- `src/img-compressor/types/index.ts:3-19`

You only model:

- `jpeg`
- `png`
- `webp`

That is fine for now.

But giant-tier architecture should model capability, not hard-code today’s final UI.

Your internal compression model should be able to represent:

- truecolor PNG
- indexed PNG
- grayscale PNG
- lossless WebP
- near-lossless WebP
- JPEG progressive
- JPEG baseline
- future AVIF/JXL modes

The UI can still expose fewer modes.

The engine should not think so narrowly.

### 5. `build-wasm.mjs` is too forgiving for a supposed giant

Important lines:

- `scripts/build-wasm.mjs:12`
- `scripts/build-wasm.mjs:129-135`
- `scripts/build-wasm.mjs:149-150`

The compressor crate is treated as optional.

That is useful for deployment convenience.

It is bad for giant-tier credibility.

If your flagship compression engine fails to build and the app silently falls back to browser Canvas, then:

- bugs can hide
- regressions can ship
- benchmarks become meaningless

Recommended split:

- dev convenience mode may allow fallback
- CI release mode must fail if the compressor crate fails
- a benchmark job must explicitly verify the WASM compressor path is the one being tested

## Exact Places Where You Can Improve Fast

This is the highest-leverage sequence.

### Fast Win 1: own PNG bytes

Do this before almost anything else.

Build a Rust PNG encoder path that:

- accepts RGBA or indexed data
- applies your chosen filters
- supports indexed and truecolor modes
- can zero transparent RGB
- can evaluate several filter strategies
- can choose the actual smallest output

Without this, your PNG work is capped.

### Fast Win 2: upgrade the quantizer from "good" to "formidable"

Build:

- weighted histogram
- variance/error split criterion
- K-means refinement
- selective dithering
- indexed output
- palette ordering optimization

This is the most realistic place where your current Rust can leap from respectable to dangerous.

### Fast Win 3: turn SSIM from a report into a control signal

After you have candidate generation:

- compute quality heatmaps
- locally increase or decrease quantization and denoise strength
- stop using a single `optimizeStrength` as the main control variable

### Fast Win 4: move from one-pass heuristics to candidate search

You do not need full JPEG/AV1-style RDO to benefit from this.

Start with a small candidate lattice:

- denoise mode: none / weak / medium
- quantization mode: off / palette32 / palette64 / palette128 / palette256
- PNG filter strategy: fast proxy / entropy / trial-deflate
- transparent RGB cleanup: off / on

Then choose the winner by:

- output bytes
- plus a perceptual penalty if quality drops below threshold

That alone will change the class of the project.

## If You Want Giant Status, Pick A Lane

### Lane A: Giant Browser-Side PNG / UI / Screenshot Compressor

This is the best fit with your current code.

Why:

- you already have quantization
- you already have PNG filter logic
- PNG/indexed graphics reward preprocessing and palette work heavily
- browser-side workflows care about screenshots, icons, UI captures, logos, sprites

What giant-tier means in this lane:

- near-`oxipng` + `libimagequant` class output on screenshots and icons
- better UX and concurrency than the native tools
- deterministic and robust browser-side results

This is feasible.

### Lane B: Giant Precompression And Control Layer For Lossy Formats

In this lane, you do not initially try to out-codec `mozjpeg` or `libwebp`.

You try to build:

- the best preprocessing
- the best per-region strength control
- the best candidate selection
- the best browser workflow

This can also be giant-tier, but it is a different claim:

- giant optimizer/controller
- not giant codec core

That is still respectable if you are explicit.

### Lane C: Giant Full Multi-Codec Image Compressor

This is the hardest lane.

To do this honestly, you need:

- PNG engine
- JPEG engine or deep ownership of JPEG decisions
- WebP lossless/lossy engine depth
- AVIF or JXL depth
- strong perceptual metric layer
- large benchmark infrastructure

This is multi-year work.

If you try to start here, you will likely stall.

## The Best Strategic Direction For PicEdit

The highest probability path is:

1. dominate browser-side PNG, screenshots, icons, UI graphics
2. build a formidable palette/entropy/filter engine
3. reuse the same candidate-search infrastructure for lossy modes
4. later add deeper JPEG/WebP control

This path matches your existing strengths.

It also gives you a realistic claim to giant-tier earlier.

## Detailed Build Plan

## Phase 0: Stop Lying To Yourself With Ambiguous Benchmarks

Before major algorithm work, build a benchmark harness.

Create a corpus with at least these buckets:

- screenshots with text
- icons and logos with transparency
- line art
- UI captures
- noisy phone photos
- smooth gradients
- illustrations
- alpha-heavy assets

For each image record:

- input bytes
- output bytes
- encode time
- decode time if relevant
- SSIM
- MS-SSIM
- optional Butteraugli or a simpler perceptual proxy
- whether transparency is preserved exactly
- whether color count changes

Store golden outputs and trend history.

If you do not do this, every future claim will be intuition instead of evidence.

## Phase 1: Build A Real PNG Engine In Rust

This is the first true giant move.

The engine should support:

- raw RGBA truecolor output
- grayscale reduction when valid
- indexed mode when palette wins
- alpha optimization
- optional transparent RGB cleanup
- filter search
- real deflate scoring

Internal pipeline:

1. analyze image class
2. attempt structural reductions
3. generate candidate representations
4. for each candidate, try filter/deflate strategies
5. keep best encoded output

Candidate representations:

- RGBA
- RGB
- grayscale
- grayscale+alpha
- indexed palette

Do not hard-code one output path.

This is exactly the kind of candidate engine giants use.

## Phase 2: Build A Giant Quantizer

Your current quantizer is the right seed.

Evolve it in this order:

1. weighted histogram
2. perceptual split cost
3. K-means refinement
4. entropy-aware palette ordering
5. selective dither maps
6. indexed output
7. transparency-aware palette and remap

One important improvement:

build the quantizer so it can return not only output pixels, but also analytics:

- palette error
- dithered error
- palette histogram
- transparency statistics
- suggested output mode

That lets later stages decide whether palette coding is actually worth it.

## Phase 3: Introduce Rate-Distortion Search

This is the biggest conceptual leap.

You do not need a monstrous search tree on day one.

You need the architecture.

Build:

- `Candidate`
- `CandidateScore`
- `EncoderDecisionContext`
- `Checkpoint` or immutable intermediate state

A candidate should include:

- denoise choice
- color transform choice
- quantization choice
- palette choice
- dithering choice
- PNG filter strategy
- output representation

The score should include:

- bytes
- distortion
- weighted cost

Use a weighted objective such as:

- `score = bytes + lambda * perceptual_penalty`

This is the still-image analogue of the search behavior you saw in `oxipng`, `mozjpeg`, `rav1e`, and `libjxl`.

## Phase 4: Build A Better Perceptual Model

Once you own candidate search, your metric work starts paying off.

Add these pieces:

- multi-scale similarity
- local masking
- edge sensitivity
- texture sensitivity
- color sensitivity in a perceptual space
- quantization field generation

Do not try to recreate all of `libjxl` immediately.

The practical intermediate step is:

- move from global strength to tile-wise strength
- drive it from local visual importance

That alone is a major quality jump.

## Phase 5: Extend Lossy Formats With Real Control

Only after the above should you invest heavily in lossy giant status.

Priority order:

1. better WebP control
2. better JPEG control
3. AVIF/JXL only after you have a strong harness and a real team-sized scope

What to build yourself here:

- image classifier for content type
- per-region preprocessing masks
- quality target search using real distortion limits
- progressive-vs-baseline and lossless-vs-near-lossless strategy decisions

If you eventually choose to own a full JPEG path, the first lessons to copy are:

- quant-table search
- progressive scan planning
- entropy table optimization
- block-class-sensitive decisions

## Concrete File-By-File Improvement Plan

### `wasm/compressor/src/lib.rs`

What to change:

- stop exposing only isolated utility functions
- expose a real candidate-oriented API
- return richer structs instead of only raw buffers where appropriate

Better exports would look like:

- `analyze_image(...)`
- `build_palette_candidates(...)`
- `encode_png_candidates(...)`
- `score_candidates(...)`
- `compress_png(...)`

The point is to make Rust the decision center, not a bag of helper functions.

### `wasm/compressor/src/denoise.rs`

What to change:

- add noise estimation
- add tile maps
- separate chroma and luma policy
- move to a perceptual or linearized working space
- expose reusable masks to later stages

### `wasm/compressor/src/quantize.rs`

What to change:

- replace raw pixel bucket storage with histogram items
- add perceptual weights and alpha handling
- add K-means refinement
- add palette ordering optimization
- add selective dithering
- emit indexed form when beneficial

### `wasm/compressor/src/png_filter.rs`

What to change:

- keep the current fast heuristic as one score only
- add entropy and short-deflate scoring
- add transparent RGB optimization
- support strategies, not just per-row brute force
- feed results into a real PNG writer

### `wasm/compressor/src/ssim.rs`

What to change:

- add multi-scale support
- add local heatmap output
- make it useful to the candidate search loop

### `src/img-compressor/lib/compressionWorker.ts`

What to change:

- stop treating Canvas as the universal final encoder
- call a Rust encoder path when available
- support candidate generation and selection
- separate decode/preprocess/encode/score into explicit stages

### `src/img-compressor/lib/compressionUtils.ts`

What to change:

- remove duplicated decision logic
- keep it only as a transport fallback if absolutely necessary
- match worker behavior exactly or delete the drift

### `src/img-compressor/worker.ts`

What to change:

- expose richer operations:
  - analysis
  - candidate generation
  - candidate scoring
  - final encode
- do not expose half-wired algorithm hooks that are not used in shipping output

### `src/img-compressor/types/index.ts`

What to change:

- separate UI format choice from engine capability
- model representation choices internally

### `scripts/build-wasm.mjs`

What to change:

- fail CI for compressor crate failures
- separate dev fallback from release guarantees
- add benchmark and validation modes

### `src/components/FileUploader.tsx`

What to change:

- add signature sniffing
- reject MIME/extension mismatches
- sanitize SVG before processing if you support it
- add explicit trust boundaries

This is not algorithm glamour work, but giants are trusted, not only clever.

## Process Changes Required For Giant Status

You do not become giant-tier by algorithms alone.

You also need giant-tier process.

### Non-negotiable additions

- reproducible benchmark corpus
- golden outputs
- fuzzing on parser and encoder edges
- property tests for color and alpha invariants
- regression dashboard for:
  - size
  - speed
  - quality
- CI that fails on core compressor regressions
- explicit comparison jobs against baseline tools

### Use the giants as oracles, not as runtime crutches

This matters because you asked for improvements that are not just "install package and use".

The correct way to use the giant repos is:

- inspect their code
- learn their decision patterns
- compare your outputs against theirs
- use them as benchmark baselines
- use them to validate your claims

The wrong way is:

- wrap them blindly
- call that your algorithm

Do not do the wrong thing.

## What You Should Not Waste Time On Yet

- building AV1/JXL from scratch before you own PNG/JPEG/WebP decisions
- adding many UI knobs before the engine is worthy of them
- polishing SSIM alone before it can influence candidate search
- adding more global sliders instead of local decision maps
- pretending Canvas output is "your codec"

## A Realistic Definition Of Giant-Tier For PicEdit

You can call PicEdit giant-tier in its chosen lane when all of the following are true:

- it owns the final encoded bytes for its flagship path
- it beats naive browser encoding by a large and repeatable margin
- it lands close to specialist tools on a public benchmark corpus
- it does not collapse on hard images
- it has deterministic regression tests
- its claims are backed by measured curves, not anecdotes

For a PNG/UI-graphics lane, a serious target is:

- within roughly 3% to 8% of `oxipng + libimagequant` class outputs on your chosen corpus
- clearly better than browser-canvas PNG and generic web tools
- with strong batch UX and browser execution

For a lossy precompression/control lane, a serious target is:

- consistently better final size/quality tradeoffs than plain browser encoders
- content-aware decisions that hold across photos, screenshots, gradients, and graphics

## The Brutal Truth

The distance between your current Rust and the giants is not "you need one more trick".

The distance is:

- representation control
- candidate generation
- rate-distortion search
- entropy ownership
- perceptual modeling
- benchmark discipline

The good news is that your code is already far enough along that this is not fantasy.

You are not starting from zero.

You already have:

- real Rust algorithm work
- real worker architecture
- a usable product shell

That means you do not need to become a giant everywhere.

You need to become a giant somewhere, on purpose.

## My Recommended Order, Without Detours

1. Build benchmark harness and corpus.
2. Build real PNG encoder path in Rust.
3. Upgrade quantizer to weighted histogram + refinement + indexed output.
4. Replace proxy-only PNG filter logic with real compressed-byte scoring.
5. Move from one-pass preprocessing to candidate search.
6. Add perceptual masks and local quantization control.
7. Only then deepen JPEG/WebP control.

If you do those seven things properly, PicEdit stops being "a smart image tool" and starts becoming "a compression engine".

That is the line you need to cross.

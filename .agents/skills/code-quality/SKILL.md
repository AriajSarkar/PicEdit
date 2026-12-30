---
name: code-quality
description: Enforce code quality, modularity, and DRY principles during refactoring and feature development in PicEdit. Use when restructuring code, eliminating duplication, consolidating utilities, splitting large files, or enforcing module boundaries.
---

This skill guides AI agents through code quality improvements — refactoring, deduplication, modular extraction, and architecture enforcement — without changing external behavior.

## Core Principles

### 1. DRY (Don't Repeat Yourself)
- **Exact duplicates**: extract immediately to a shared module.
- **Near-duplicates** (same logic, minor variations): parameterize with generics, config objects, or strategy callbacks.
- **Structural duplicates** (same pattern, different types): use generics or factory functions.
- **Worker duplicates**: workers run in isolated contexts and cannot import DOM/React modules. Extract **pure logic** (math, dimensions, presets, CRC-32, filename sanitization) into shared pure modules that both main thread and workers import cleanly.

### 2. Single Responsibility
- Each file should have one clear purpose. If you need "and" to describe it, split it.
- Target `<= 300` lines per file. Files `> 500` lines must be split.
- Components render UI. Hooks manage state/effects. `src/lib/` holds pure functions. Workers do heavy computation.

### 3. Barrel Exports
- Keep clean `index.ts` barrels for `src/lib/`, `src/hooks/`, `src/components/`, `src/types/`, and each `src/features/<tool>/`.
- When splitting a large module, preserve public API through its barrel or index file so call sites stay readable and avoid fragile deep paths.

### 4. Feature Module Pattern & Import Hierarchy

```
src/lib/             -> pure shared utilities (no React, no hooks, no JSX)
src/hooks/           -> shared React hooks (useBatchProcessor, usePersistedConfig, useCanShareFiles)
src/components/      -> shared React UI components (zero feature imports)
src/types/           -> shared TS contracts (batch.ts, comparison.ts, wasm.ts, ...)
src/features/<tool>/ -> bg-remover, img-compressor, img-resizer, img-converter
                        (components/, hooks/, lib/, types/, index.ts)
src/app/<route>/     -> thin route shells (~20-30 LOC) importing from src/features/<tool>/
```

Strict boundary rules:
- Features never import from other features (`features/a` -> `features/b` is forbidden).
- Shared code (`lib/`, `hooks/`, `components/`, `types/`) never imports from `src/features/*`.
- `src/lib/` never imports from `src/hooks/` (shared batch types belong in `src/types/batch.ts`).
- `import/no-cycle` is enforced as an error by `oxlint`.

## PicEdit Architecture Patterns

### Batch Processing (`useBatchProcessor`)
- All batch queueing, retry, cancel, and throttled progress live in `src/hooks/useBatchProcessor.ts`.
- Types (`BatchItem`, `BatchItemStatus`, `ProcessFn`) live in `src/types/batch.ts`.
- Never rely on `setTimeout(0)` to synchronize React state before starting work; keep mutable refs as the single source of truth and remove `abort` listeners in `finally`.

### Worker Bridge (`WorkerPoolBridge`)
- Multi-worker operations use `src/lib/workerPoolBridge.ts` with numeric `id` message correlation:
  ```ts
  interface WorkerMessage {
  	id: number;
  	type: string;
  	payload: unknown;
  }
  ```
- Type workers under `tsconfig.worker.json` (`lib: ["ESNext", "WebWorker"]`) instead of `// @ts-expect-error`.
- Type WASM exports via `src/types/wasm.ts` instead of `any`.
- Always mark dynamic runtime `/wasm/*` imports with `/* turbopackIgnore: true */`.
- Reuse one pool per tool where feasible; size pools conservatively on mobile/low-RAM devices and support clean idle shutdown.

### Pure Utilities vs Hooks
- `src/lib/storageUtils.ts` (`readPersistedValue`, `writePersistedValue`, `removePersistedValue`) stays pure; `src/hooks/usePersistedConfig.ts` wraps it for React.
- `src/lib/shareUtils.ts` and `src/lib/fileUtils.ts` stay pure; `src/hooks/useCanShareFiles.ts` holds capability state.
- `src/lib/zipUtils.ts` reuses `src/lib/crc32.ts` and sanitizes filenames via `src/lib/fileUtils.ts`.
- Reuse `getMimeType` from `src/lib/imageUtils.ts` and `getOutputFilename` from `src/lib/fileUtils.ts` rather than redefining them in features.

### Resource & Safety Discipline
- Wrap `ImageBitmap` usage in `try { ... } finally { bitmap.close(); }`.
- Release large canvases (`canvas.width = 0; canvas.height = 0;`) after encoding.
- Defer `URL.revokeObjectURL` after triggering downloads so mobile browsers do not truncate files.
- Never transfer `wasm.memory.buffer` directly (always copy/slice the output bytes).

## Refactoring Workflow

### Before Starting
1. Search all usages (`rg`/`grep`) before moving, renaming, or removing any symbol.
2. Check existing barrels and module boundaries.
3. Confirm baseline checks pass or note pre-existing failures.

### During Refactoring
1. One logical change per step — move/extract, update imports, verify.
2. Preserve behavior on pure refactors; keep unrelated formatting churn out of the diff.
3. Remove dead code completely once zero references remain (no orphan files or unused stores).
4. Prefer `git mv` / move+edit to preserve history.

### After Each Step
1. Run `bun run lint`, `bun run format:check`, and `bun run typecheck`.
2. Confirm no circular imports or feature-boundary leaks remain.
3. Run `bun run build:next` when changing routes, config, workers, or module layout.

## File Split Criteria
Split when a file:
- Exceeds 500 lines (or approaches 300 lines with distinct responsibilities)
- Mixes static config arrays, pure math, side effects, and UI rendering
- Has unrelated internal sections that evolve independently

## Anti-Patterns to Avoid
1. God files (`> 500` LOC) and bloated `src/app/*/page.tsx` routes
2. Copy-paste helpers across tools or between main thread and workers
3. Cross-feature imports or shared-to-feature type inversions
4. React hooks living inside `src/lib/`
5. Deep relative imports bypassing barrels
6. Shadowing shared filenames (e.g., naming a feature helper `imageUtils.ts` or component `DownloadButton.tsx`)
7. `any` on WASM modules or `@ts-expect-error` for Worker `postMessage` transfers

// ═══════════════════════════════════════════════════════════════════
// PicEdit — Model Cache Barrel
//
// Exports the IndexedDB backing store (`model_meta` + LRU/quota) used
// by `modelStore.ts`.
// ═══════════════════════════════════════════════════════════════════

export { modelCache, clearModelCache, type ModelMeta } from './modelCacheDb';

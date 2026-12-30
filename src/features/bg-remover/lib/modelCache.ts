// ═══════════════════════════════════════════════════════════════════
// PicEdit — Model Cache Barrel
//
// Preserves the public API after splitting into:
//   - modelCacheDb.ts      (IndexedDB + model_meta store + LRU/quota)
//   - modelDownloader.ts   (retry + backoff + Content-Length check)
//   - fetchInterceptor.ts  (URL-scoped ref-counted fetch interceptor)
// ═══════════════════════════════════════════════════════════════════

export { modelCache, clearModelCache, type ModelMeta } from './modelCacheDb';
export { installFetchInterceptor, uninstallFetchInterceptor } from './fetchInterceptor';

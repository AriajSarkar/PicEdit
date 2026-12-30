// ═══════════════════════════════════════════════════════════════════
// PicEdit — Image Compressor Feature Barrel
// ═══════════════════════════════════════════════════════════════════

export * from './types';
export { useCompression, type CompressionItem } from './hooks/useCompression';
export { compressImage, type CompressedResult } from './lib/compressionUtils';
export {
	initCompressionWorkers,
	compressImageInWorker,
	terminateCompressionWorkers,
} from './lib/compressionWorkerBridge';
export { CompressorWorkspace } from './components/CompressorWorkspace';

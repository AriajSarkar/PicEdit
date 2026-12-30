'use client';

import type { CompressionItem } from '@/features/img-compressor/hooks/useCompression';
import { ComparisonResults } from '@/components/ComparisonResults';

interface CompressionResultsProps {
	items: CompressionItem[];
	onRemove: (id: string) => void;
	onDownload: (id: string) => void;
	onShare?: (id: string) => void;
	canShare?: boolean;
	onCompress: (id: string) => void;
	onRetry: (id: string) => void;
	onCancel: (id: string) => void;
	getEstimate?: (item: CompressionItem) => number;
}

export function CompressionResults(props: CompressionResultsProps) {
	return <ComparisonResults mode="compress" {...props} />;
}

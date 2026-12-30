'use client';

import type { ConversionItem } from '@/features/img-converter/hooks/useConversion';
import { ComparisonResults } from '@/components/ComparisonResults';

interface ConversionResultsProps {
	items: ConversionItem[];
	onRemove: (id: string) => void;
	onDownload: (id: string) => void;
	onConvert: (id: string) => void;
	onRetry: (id: string) => void;
	onCancel: (id: string) => void;
	onShare?: (id: string) => void;
	canShare?: boolean;
}

export function ConversionResults(props: ConversionResultsProps) {
	return <ComparisonResults mode="convert" {...props} />;
}

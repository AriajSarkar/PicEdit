'use client';

import { useCallback, useEffect, useState } from 'react';
import { DiagnosticsDrawer } from './DiagnosticsDrawer';

/**
 * Global keyboard toggle (Ctrl/Cmd + Shift + D) for the privacy-preserving
 * local diagnostics drawer. Zero visible chrome until triggered.
 */
export function DiagnosticsShortcut() {
	const [open, setOpen] = useState(false);
	const handleClose = useCallback(() => setOpen(false), []);

	useEffect(() => {
		const onKeyDown = (e: KeyboardEvent) => {
			if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'd') {
				e.preventDefault();
				setOpen((prev) => !prev);
			}
		};
		window.addEventListener('keydown', onKeyDown);
		return () => window.removeEventListener('keydown', onKeyDown);
	}, []);

	if (!open) return null;
	return <DiagnosticsDrawer open={open} onClose={handleClose} />;
}

/**
 * PicEdit — Cross-Origin Isolation & Offline App-Shell Service Worker
 *
 * - Re-asserts COEP/COOP on ALL navigation responses (network and cache hit)
 * - Uses scope-relative paths so `/` (Vercel) and `/PicEdit/` (GitHub Pages) behave identically
 * - Caches app-shell navigations (network-first w/ 3s timeout), `/_next/static/**` & `/wasm/**`
 *   (cache-first), and icons/manifest (stale-while-revalidate)
 * - Bypasses cross-origin requests (CDN ONNX models stay in IndexedDB) and non-GET requests
 * - Gates updates behind explicit `SKIP_WAITING` so active batches are never disrupted
 *
 * Based on coi-serviceworker v0.1.7 — Guido Zuidhof, MIT license.
 */

if (typeof window === 'undefined') {
	// ── Service Worker scope ──────────────────────────────────────

	const COEP = 'credentialless';
	const SW_VERSION = 'v1';
	const SHELL_CACHE = `picedit-shell-${SW_VERSION}`;
	const STATIC_CACHE = `picedit-static-${SW_VERSION}`;
	const WASM_CACHE = `picedit-wasm-${SW_VERSION}`;
	const KEEP_CACHES = new Set([SHELL_CACHE, STATIC_CACHE, WASM_CACHE]);
	const NAV_TIMEOUT_MS = 8000;

	function getScopePath() {
		return new URL('./', self.registration.scope).pathname;
	}

	function getRelativePath(pathname) {
		const scopePath = getScopePath();
		if (!pathname.startsWith(scopePath)) return null;
		return pathname.slice(scopePath.length);
	}

	function withIsolationHeaders(response) {
		if (!response || response.status === 0) return response;
		const headers = new Headers(response.headers);
		headers.set('Cross-Origin-Embedder-Policy', COEP);
		headers.set('Cross-Origin-Opener-Policy', 'same-origin');
		return new Response(response.body, {
			status: response.status,
			statusText: response.statusText,
			headers,
		});
	}

	function isCacheableBasicResponse(response) {
		return Boolean(response && response.ok && response.type === 'basic');
	}

	function offlineFallbackResponse() {
		return withIsolationHeaders(
			new Response(
				'<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Offline — PicEdit</title></head>' +
					'<body style="background:#09090b;color:#f0eff4;font-family:system-ui,sans-serif;text-align:center;padding:4rem 1.5rem">' +
					'<h1 style="font-size:1.5rem;margin-bottom:.75rem">You are offline</h1>' +
					'<p style="color:#a1a0ae;margin-bottom:1.5rem">Reconnect once to cache this page, or open a tool you have already visited.</p>' +
					'<button onclick="location.reload()" style="background:#a8573e;color:#fff;border:0;border-radius:10px;padding:.65rem 1.25rem;font-weight:600;cursor:pointer">Retry</button>' +
					'</body></html>',
				{ status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
			),
		);
	}

	async function networkFirstNavigation(request) {
		const cache = await caches.open(SHELL_CACHE);
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), NAV_TIMEOUT_MS);

		try {
			const response = await fetch(request, { signal: controller.signal });
			clearTimeout(timer);
			if (isCacheableBasicResponse(response)) {
				cache.put(request, response.clone()).catch(() => {});
			}
			return withIsolationHeaders(response);
		} catch {
			clearTimeout(timer);
			const cached = await cache.match(request, { ignoreSearch: true });
			if (cached) return withIsolationHeaders(cached);
			return offlineFallbackResponse();
		}
	}

	async function cacheFirst(request, cacheName) {
		const cache = await caches.open(cacheName);
		const cached = await cache.match(request);
		if (cached) return cached;

		const response = await fetch(request);
		if (isCacheableBasicResponse(response)) {
			cache.put(request, response.clone()).catch(() => {});
		}
		return response;
	}

	async function staleWhileRevalidate(request, cacheName) {
		const cache = await caches.open(cacheName);
		const cached = await cache.match(request);

		const networkPromise = fetch(request)
			.then((response) => {
				if (isCacheableBasicResponse(response)) {
					cache.put(request, response.clone()).catch(() => {});
				}
				return response;
			})
			.catch(() => null);

		if (cached) return cached;
		const networkResponse = await networkPromise;
		return networkResponse || Response.error();
	}

	self.addEventListener('install', (event) => {
		const scopePath = getScopePath();
		event.waitUntil(
			(async () => {
				// Activate immediately only on initial install (no active worker yet).
				// Updates wait for explicit SKIP_WAITING so active batches are not disrupted.
				if (!self.registration.active) {
					await self.skipWaiting();
				}
				try {
					const cache = await caches.open(SHELL_CACHE);
					await Promise.allSettled([
						cache.add(`${scopePath}manifest.json`),
						cache.add(`${scopePath}icon.svg`),
					]);
				} catch {
					// Pre-cache is best-effort
				}
			})(),
		);
	});

	self.addEventListener('activate', (event) => {
		event.waitUntil(
			(async () => {
				const keys = await caches.keys();
				await Promise.all(
					keys
						.filter((key) => key.startsWith('picedit-') && !KEEP_CACHES.has(key))
						.map((key) => caches.delete(key)),
				);
				await self.clients.claim();
			})(),
		);
	});

	self.addEventListener('message', (ev) => {
		if (!ev.data) return;
		if (ev.data.type === 'SKIP_WAITING') {
			self.skipWaiting();
			return;
		}
		if (ev.data.type === 'deregister') {
			self.registration
				.unregister()
				.then(() => self.clients.matchAll())
				.then((clients) => clients.forEach((c) => c.navigate(c.url)));
		}
	});

	self.addEventListener('fetch', (event) => {
		const req = event.request;

		if (req.method !== 'GET') return;
		if (req.cache === 'only-if-cached' && req.mode !== 'same-origin') return;

		const url = new URL(req.url);
		if (url.origin !== self.location.origin) return;

		const relPath = getRelativePath(url.pathname);
		if (relPath === null) return;

		// Never cache the service worker script itself.
		if (relPath === 'coi-serviceworker.js') return;

		if (req.mode === 'navigate') {
			event.respondWith(networkFirstNavigation(req));
			return;
		}

		if (relPath.startsWith('_next/static/')) {
			event.respondWith(cacheFirst(req, STATIC_CACHE));
			return;
		}

		if (relPath.startsWith('wasm/')) {
			event.respondWith(cacheFirst(req, WASM_CACHE));
			return;
		}

		if (
			relPath.startsWith('icons/') ||
			relPath === 'icon.svg' ||
			relPath === 'manifest.json'
		) {
			event.respondWith(staleWhileRevalidate(req, SHELL_CACHE));
		}
	});
} else {
	// ── Window scope (registration) ───────────────────────────────

	(() => {
		const cfg = {
			shouldRegister: () => true,
			shouldDeregister: () => false,
			doReload: () =>
				!window.crossOriginIsolated &&
				window.location.hostname !== 'localhost' &&
				window.location.hostname !== '127.0.0.1',
			quiet: false,
			...window.coi,
		};

		const sw = navigator.serviceWorker;
		if (!sw) return;

		if (sw.controller) {
			if (cfg.shouldDeregister()) {
				sw.controller.postMessage({ type: 'deregister' });
			}
			return;
		}

		if (!cfg.shouldRegister()) return;

		const scriptURL =
			document.currentScript && document.currentScript.src
				? document.currentScript.src
				: new URL('coi-serviceworker.js', document.baseURI).href;

		const RELOAD_KEY = '__coi_reload';
		const needsReload =
			!window.crossOriginIsolated &&
			cfg.doReload() &&
			!sessionStorage.getItem(RELOAD_KEY);

		if (needsReload) {
			sessionStorage.setItem(RELOAD_KEY, '1');
			sw.addEventListener('controllerchange', () => window.location.reload(), { once: true });
		}

		sw.register(scriptURL, { scope: new URL('./', scriptURL).pathname }).then(
			(reg) => {
				if (!cfg.quiet) console.log('[COI] Service worker registered', reg.scope);
			},
			(err) => {
				if (!cfg.quiet) console.error('[COI] Registration failed:', err);
			},
		);
	})();
}

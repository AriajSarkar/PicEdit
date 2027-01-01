#!/usr/bin/env bun

/**
 * Fetch and SHA-256 verify hash-tagged PicEdit WASM release artifacts.
 *
 * Usage: bun scripts/fetch-wasm.mjs [--force]
 *
 * Environment flags:
 *  - PICEDIT_WASM_REPO             GitHub owner/repo (default: GITHUB_REPOSITORY or AriajSarkar/PicEdit)
 *  - GITHUB_TOKEN / GH_TOKEN       Optional bearer token for GitHub API/Release rate limits
 *  - PICEDIT_FORCE_FETCH_WASM=1    Skip local public/wasm/ shortcut and fetch from GitHub Releases
 *  - PICEDIT_ALLOW_BUILD_FALLBACK=1 Allow falling back to scripts/build-wasm.mjs when CI=true and release is missing
 *  - PICEDIT_WASM_NO_BUILD=1       Never fall back to local Rust build
 */

import { createHash } from 'crypto';
import { execFileSync } from 'child_process';
import {
	copyFileSync,
	existsSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from 'fs';
import { tmpdir } from 'os';
import { dirname, posix, resolve } from 'path';
import { fileURLToPath } from 'url';
import { ACTIVE_WASM_CRATES, ROOT_DIR, computeWasmHash } from './wasm-hash.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const publicWasmDir = resolve(ROOT_DIR, 'public', 'wasm');
const hashStampPath = resolve(publicWasmDir, '.wasm-hash');
const ALLOWED_EXTENSIONS = ['.wasm', '.js', '.d.ts'];
const CI_WAIT_ATTEMPTS = 12;
const CI_WAIT_INTERVAL_MS = 10_000;

function isCiEnv() {
	return process.env.CI === 'true' || process.env.CI === '1' || process.env.VERCEL === '1';
}

function sleep(ms) {
	return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

function isAllowedRuntimeFile(filename) {
	return ALLOWED_EXTENSIONS.some((ext) => filename.endsWith(ext));
}

function hasCommand(cmd) {
	try {
		execFileSync(cmd, ['--version'], { stdio: 'ignore' });
		return true;
	} catch {
		return false;
	}
}

function hasGitignoreInPublicWasm() {
	if (!existsSync(publicWasmDir)) return false;
	const entries = readdirSync(publicWasmDir, { withFileTypes: true });
	for (const entry of entries) {
		if (entry.name === '.gitignore') return true;
		if (entry.isDirectory()) {
			if (existsSync(resolve(publicWasmDir, entry.name, '.gitignore'))) return true;
		}
	}
	return false;
}

function hasAllRequiredWasm() {
	if (!existsSync(publicWasmDir) || hasGitignoreInPublicWasm()) return false;
	return ACTIVE_WASM_CRATES.every((crate) => {
		const modName = crate.replace(/-/g, '_');
		const crateDir = resolve(publicWasmDir, crate);
		return (
			existsSync(resolve(crateDir, `${modName}_bg.wasm`)) &&
			existsSync(resolve(crateDir, `${modName}.js`))
		);
	});
}

function getAuthHeaders() {
	const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
	const headers = { 'User-Agent': 'picedit-fetch-wasm' };
	if (token) headers.Authorization = `Bearer ${token}`;
	return headers;
}

function validateArchiveEntry(rawEntry) {
	if (!rawEntry || rawEntry.includes('\0') || rawEntry.includes('\\')) {
		throw new Error(`Unsafe archive entry rejected: ${JSON.stringify(rawEntry)}`);
	}
	if (rawEntry.startsWith('/')) {
		throw new Error(`Absolute archive entry rejected: ${rawEntry}`);
	}
	const isDir = rawEntry.endsWith('/');
	const stripped = rawEntry.replace(/^\.\//, '');
	if (!stripped || stripped === '.') return null;

	const segments = stripped.replace(/\/+$/, '').split('/');
	if (segments.some((seg) => !seg || seg === '.' || seg === '..')) {
		throw new Error(`Path traversal archive entry rejected: ${rawEntry}`);
	}
	const normalized = posix.normalize(stripped);
	if (normalized.startsWith('..') || normalized.startsWith('/')) {
		throw new Error(`Normalized traversal archive entry rejected: ${rawEntry}`);
	}

	if (isDir) {
		if (segments.length !== 1 || !ACTIVE_WASM_CRATES.includes(segments[0])) {
			throw new Error(`Unexpected directory in WASM archive: ${rawEntry}`);
		}
		return null;
	}

	if (segments.length !== 2) {
		throw new Error(`Unexpected file depth in WASM archive: ${rawEntry}`);
	}
	const [crate, filename] = segments;
	if (!ACTIVE_WASM_CRATES.includes(crate)) {
		throw new Error(`Unexpected crate directory in WASM archive: ${crate}`);
	}
	if (
		filename === '.gitignore' ||
		filename === 'package.json' ||
		filename === 'README.md' ||
		!isAllowedRuntimeFile(filename)
	) {
		throw new Error(`Disallowed file in WASM archive: ${rawEntry}`);
	}
	return { crate, filename, normalized };
}

function parseSha256(text) {
	const token = text.trim().split(/\s+/)[0] || '';
	if (!/^[a-f0-9]{64}$/i.test(token)) {
		throw new Error(
			`Invalid SHA-256 checksum file content: ${JSON.stringify(text.slice(0, 80))}`,
		);
	}
	return token.toLowerCase();
}

function extractVerifiedArchive(tarPath, expectedHash) {
	const actualHash = createHash('sha256').update(readFileSync(tarPath)).digest('hex');
	if (actualHash !== expectedHash) {
		throw new Error(`SHA-256 mismatch: expected ${expectedHash}, got ${actualHash}`);
	}

	const listing = execFileSync('tar', ['-tzf', tarPath], { encoding: 'utf8' });
	const allowedFiles = [];
	for (const line of listing.split('\n')) {
		const trimmed = line.trim();
		if (!trimmed) continue;
		const parsed = validateArchiveEntry(trimmed);
		if (parsed) allowedFiles.push(parsed);
	}
	if (allowedFiles.length === 0) {
		throw new Error('WASM archive contained no valid runtime artifacts');
	}

	const extractDir = mkdtempSync(resolve(tmpdir(), 'picedit-wasm-extract-'));
	try {
		execFileSync('tar', [
			'-xzf',
			tarPath,
			'-C',
			extractDir,
			'--no-same-owner',
			'--no-same-permissions',
		]);

		for (const crate of ACTIVE_WASM_CRATES) {
			rmSync(resolve(publicWasmDir, crate), { recursive: true, force: true });
			mkdirSync(resolve(publicWasmDir, crate), { recursive: true });
		}

		for (const { crate, filename, normalized } of allowedFiles) {
			const srcPath = resolve(extractDir, normalized);
			const stat = lstatSync(srcPath);
			if (!stat.isFile()) {
				throw new Error(`Non-regular file rejected in WASM archive: ${normalized}`);
			}
			copyFileSync(srcPath, resolve(publicWasmDir, crate, filename));
		}
	} finally {
		rmSync(extractDir, { recursive: true, force: true });
	}
}

function runLocalBuildFallback(reason) {
	const isCI = isCiEnv();
	const allowCiFallback = process.env.PICEDIT_ALLOW_BUILD_FALLBACK === '1';
	const noBuild = process.env.PICEDIT_WASM_NO_BUILD === '1';

	if (noBuild || (isCI && !allowCiFallback)) {
		throw new Error(`${reason}. Refusing implicit Rust build in this environment.`);
	}
	if (!hasCommand('cargo')) {
		throw new Error(`${reason}. Rust/cargo is not installed for local WASM fallback build.`);
	}

	console.warn(`[fetch-wasm] ${reason} — falling back to local scripts/build-wasm.mjs`);
	const buildScript = resolve(__dirname, 'build-wasm.mjs');
	const args = isCI ? [buildScript, '--strict'] : [buildScript];
	execFileSync(process.execPath, args, { cwd: ROOT_DIR, stdio: 'inherit' });

	if (!hasAllRequiredWasm()) {
		throw new Error('Local WASM fallback build did not produce all required artifacts.');
	}
}

async function fetchRelease(repo, tag, hash) {
	const archiveName = `picedit-wasm-${hash}.tar.gz`;
	const checksumName = `picedit-wasm-${hash}.sha256`;
	const baseUrl = `https://github.com/${repo}/releases/download/${tag}`;
	const headers = getAuthHeaders();

	const [checksumRes, archiveRes] = await Promise.all([
		fetch(`${baseUrl}/${checksumName}`, { headers }),
		fetch(`${baseUrl}/${archiveName}`, { headers }),
	]);

	if (checksumRes.status === 404 || archiveRes.status === 404) {
		return { found: false, status: checksumRes.status === 404 ? 404 : archiveRes.status };
	}
	if (!checksumRes.ok) {
		throw new Error(`Failed to fetch ${checksumName}: HTTP ${checksumRes.status}`);
	}
	if (!archiveRes.ok) {
		throw new Error(`Failed to fetch ${archiveName}: HTTP ${archiveRes.status}`);
	}

	const expectedHash = parseSha256(await checksumRes.text());
	const archiveBytes = Buffer.from(await archiveRes.arrayBuffer());
	const tmpWork = mkdtempSync(resolve(tmpdir(), 'picedit-wasm-dl-'));
	const tarPath = resolve(tmpWork, archiveName);

	try {
		writeFileSync(tarPath, archiveBytes);
		extractVerifiedArchive(tarPath, expectedHash);
	} finally {
		rmSync(tmpWork, { recursive: true, force: true });
	}

	return { found: true };
}

async function main() {
	const { hash, tag } = computeWasmHash();
	const isCI = isCiEnv();
	const allowCiFallback = process.env.PICEDIT_ALLOW_BUILD_FALLBACK === '1';
	const noBuild = process.env.PICEDIT_WASM_NO_BUILD === '1';
	const force = process.argv.includes('--force') || process.env.PICEDIT_FORCE_FETCH_WASM === '1';
	const repo =
		process.env.PICEDIT_WASM_REPO || process.env.GITHUB_REPOSITORY || 'AriajSarkar/PicEdit';

	if (!force && hasAllRequiredWasm()) {
		const stampedHash = existsSync(hashStampPath)
			? readFileSync(hashStampPath, 'utf8').trim()
			: '';
		if (stampedHash === hash) {
			console.log(`[fetch-wasm] ✓ public/wasm/ already matches ${tag}`);
			return;
		}
		if (!isCI) {
			console.log(
				`[fetch-wasm] Using existing local public/wasm/ (no --force; target tag ${tag})`,
			);
			return;
		}
	}

	console.log(`[fetch-wasm] Fetching ${tag} from ${repo}...`);
	let result;
	try {
		result = await fetchRelease(repo, tag, hash);
	} catch (err) {
		console.error(`[fetch-wasm] ✗ ${err instanceof Error ? err.message : String(err)}`);
		process.exit(1);
	}

	if (!result.found && (noBuild || (isCI && !allowCiFallback))) {
		for (let wait = 1; wait <= CI_WAIT_ATTEMPTS && !result.found; wait++) {
			console.log(
				`[fetch-wasm] ${tag} not published yet (HTTP ${result.status}); waiting ${CI_WAIT_INTERVAL_MS / 1000}s (${wait}/${CI_WAIT_ATTEMPTS})...`,
			);
			await sleep(CI_WAIT_INTERVAL_MS);
			try {
				result = await fetchRelease(repo, tag, hash);
			} catch (err) {
				console.error(`[fetch-wasm] ✗ ${err instanceof Error ? err.message : String(err)}`);
				process.exit(1);
			}
		}
	}

	if (!result.found) {
		runLocalBuildFallback(`Release ${tag} not found on ${repo} (HTTP ${result.status})`);
		writeFileSync(hashStampPath, `${hash}\n`, 'utf8');
		console.log(`[fetch-wasm] ✓ Built and stamped local WASM (${tag})`);
		return;
	}

	if (!hasAllRequiredWasm()) {
		throw new Error(
			`Extracted ${tag} archive is missing required WASM artifacts or contains .gitignore`,
		);
	}

	writeFileSync(hashStampPath, `${hash}\n`, 'utf8');
	console.log(`[fetch-wasm] ✓ Verified and extracted ${tag} into public/wasm/`);
}

main().catch((err) => {
	console.error(`[fetch-wasm] ✗ ${err instanceof Error ? err.message : String(err)}`);
	process.exit(1);
});

#!/usr/bin/env bun

/**
 * Deterministic WASM source hash calculator.
 *
 * Computes a SHA-256 digest over sorted workspace manifests, lockfile,
 * active crate Rust sources, build-wasm.mjs, and pinned toolchain versions.
 * Prints `wasm-<hash12>` by default (or `--raw` / `--json`).
 */

import { createHash } from 'crypto';
import { existsSync, readdirSync, readFileSync } from 'fs';
import { dirname, relative, resolve } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = resolve(__dirname, '..');

export const ACTIVE_WASM_CRATES = [
	'pre-refinement',
	'post-refinement',
	'compressor',
	'resizer',
	'converter',
	'scanner',
];

export const WASM_TOOLCHAIN = {
	rustc: '1.100.1',
	wasmPack: '0.15.2',
};

function collectRustSources(dir, out = []) {
	if (!existsSync(dir)) return out;
	const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
		a.name.localeCompare(b.name),
	);
	for (const entry of entries) {
		const fullPath = resolve(dir, entry.name);
		if (entry.isDirectory()) {
			collectRustSources(fullPath, out);
		} else if (entry.isFile() && entry.name.endsWith('.rs')) {
			out.push(fullPath);
		}
	}
	return out;
}

export function listWasmHashInputs(rootDir = ROOT_DIR) {
	const files = [
		resolve(rootDir, 'wasm', 'Cargo.toml'),
		resolve(rootDir, 'wasm', 'Cargo.lock'),
		resolve(rootDir, 'scripts', 'build-wasm.mjs'),
	];

	for (const crate of [...ACTIVE_WASM_CRATES].sort()) {
		files.push(resolve(rootDir, 'wasm', crate, 'Cargo.toml'));
		collectRustSources(resolve(rootDir, 'wasm', crate, 'src'), files);
	}

	const uniqueExisting = [...new Set(files)].filter((file) => existsSync(file));
	return uniqueExisting.sort((a, b) =>
		relative(rootDir, a)
			.replace(/\\/g, '/')
			.localeCompare(relative(rootDir, b).replace(/\\/g, '/')),
	);
}

export function computeWasmHash(rootDir = ROOT_DIR) {
	const files = listWasmHashInputs(rootDir);
	const hash = createHash('sha256');

	hash.update(
		JSON.stringify({
			crates: ACTIVE_WASM_CRATES,
			toolchain: WASM_TOOLCHAIN,
		}),
	);
	hash.update('\n');

	for (const file of files) {
		const rel = relative(rootDir, file).replace(/\\/g, '/');
		const content = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
		hash.update(`FILE:${rel}\n`);
		hash.update(content);
		hash.update('\n');
	}

	const fullHash = hash.digest('hex');
	const shortHash = fullHash.slice(0, 12);
	return {
		hash: shortHash,
		fullHash,
		tag: `wasm-${shortHash}`,
		crates: ACTIVE_WASM_CRATES,
		toolchain: WASM_TOOLCHAIN,
		files: files.map((file) => relative(rootDir, file).replace(/\\/g, '/')),
	};
}

export function getWasmTag(rootDir = ROOT_DIR) {
	return computeWasmHash(rootDir).tag;
}

const isMain =
	typeof process.argv[1] === 'string' &&
	import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isMain) {
	const result = computeWasmHash();
	if (process.argv.includes('--json')) {
		console.log(JSON.stringify(result, null, 2));
	} else if (process.argv.includes('--raw')) {
		console.log(result.hash);
	} else {
		console.log(result.tag);
	}
}

#!/usr/bin/env bun

/**
 * Unified formatter — runs oxfmt (TS/JS/CSS/JSON) and cargo fmt (Rust) in parallel.
 * Usage: bun scripts/format.mjs [--check]
 */

import { execFile, execFileSync } from 'child_process';
import { existsSync } from 'fs';
import { dirname, resolve } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');
const checkMode = process.argv.includes('--check');

function run(bin, args, label) {
	return new Promise((res) => {
		execFile(bin, args, { cwd: root, maxBuffer: 10 * 1024 * 1024 }, (err, stdout, stderr) => {
			if (err) {
				console.error(`\x1b[31m✗ ${label} failed\x1b[0m`);
				if (stderr) console.error(stderr.toString().trim());
				if (stdout) console.log(stdout.toString().trim());
				res({ ok: false, label });
			} else {
				console.log(`\x1b[32m✓ ${label}\x1b[0m`);
				res({ ok: true, label });
			}
		});
	});
}

async function main() {
	console.log(`\n\x1b[36m▸ Running formatters${checkMode ? ' (check mode)' : ''}…\x1b[0m\n`);

	const tasks = [];

	const oxfmtArgs = ['oxfmt'];
	if (checkMode) oxfmtArgs.push('--check');
	oxfmtArgs.push('src', 'scripts', 'next.config.ts', 'postcss.config.mjs');
	tasks.push(run('bunx', oxfmtArgs, 'oxfmt (TS/JS/CSS/JSON)'));

	const cargoToml = resolve(root, 'wasm', 'Cargo.toml');
	if (existsSync(cargoToml)) {
		try {
			execFileSync('cargo', ['--version'], { stdio: 'ignore' });
			const cargoArgs = ['fmt', '--manifest-path', 'wasm/Cargo.toml', '--all'];
			if (checkMode) cargoArgs.push('--', '--check');
			tasks.push(run('cargo', cargoArgs, 'cargo fmt (Rust/WASM)'));
		} catch {
			console.log('\x1b[33m⚠ cargo not found — skipping Rust formatting\x1b[0m');
		}
	} else {
		console.log('\x1b[33m⚠ wasm/Cargo.toml not found — skipping Rust formatting\x1b[0m');
	}

	const results = await Promise.all(tasks);
	const failed = results.filter((r) => !r.ok);

	console.log('');
	if (failed.length > 0) {
		console.error(
			`\x1b[31m${failed.length} formatter(s) failed: ${failed.map((f) => f.label).join(', ')}\x1b[0m`,
		);
		process.exit(1);
	} else {
		console.log('\x1b[32m✓ All formatters passed\x1b[0m\n');
	}
}

main();

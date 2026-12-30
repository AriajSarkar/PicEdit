/**
 * PicEdit WASM Build Script
 *
 * Builds active Rust/WASM crates into gitignored staging dirs (`wasm/<crate>/pkg`)
 * using `--no-gitignore --no-pack` and copies strictly `*.wasm`, `*.js`, and `*.d.ts`
 * into `public/wasm/<crate>/` so `.gitignore` files never leak into build outputs.
 *
 * Pass `--strict` (or set `CI=true`) to exit non-zero on missing toolchain or build error.
 */

import { execFileSync } from 'child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, unlinkSync } from 'fs';
import { resolve } from 'path';
import { ACTIVE_WASM_CRATES, ROOT_DIR } from './wasm-hash.mjs';

const JUNK_FILES = ['.gitignore', 'package.json', 'README.md'];
const ALLOWED_EXTENSIONS = ['.wasm', '.js', '.d.ts'];
const isStrict = process.argv.includes('--strict') || process.env.CI === 'true';

function hasCommand(cmd) {
	try {
		execFileSync(cmd, ['--version'], { stdio: 'ignore' });
		return true;
	} catch {
		return false;
	}
}

function hasPrebuilt() {
	return ACTIVE_WASM_CRATES.every((crate) => {
		const modName = crate.replace(/-/g, '_');
		return existsSync(resolve(ROOT_DIR, 'public', 'wasm', crate, `${modName}_bg.wasm`));
	});
}

function installWasmPack() {
	console.log('[wasm] Installing wasm-pack via cargo...');
	try {
		execFileSync('cargo', ['install', 'wasm-pack', '--locked'], {
			stdio: 'inherit',
			timeout: 300_000,
		});
		console.log('[wasm] ✓ wasm-pack installed successfully');
		return true;
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		console.error(`[wasm] ✗ Failed to install wasm-pack: ${msg}`);
		return false;
	}
}

function cleanWasmPackJunk(outDir) {
	for (const file of JUNK_FILES) {
		const fp = resolve(outDir, file);
		if (existsSync(fp)) unlinkSync(fp);
	}
}

function getWasmPackFlags() {
	try {
		const help = execFileSync('wasm-pack', ['build', '--help'], {
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'ignore'],
		});
		const flags = [];
		if (help.includes('--no-gitignore')) flags.push('--no-gitignore');
		if (help.includes('--no-pack')) flags.push('--no-pack');
		return flags;
	} catch {
		return [];
	}
}

function copyWasmArtifacts(srcDir, destDir) {
	rmSync(destDir, { recursive: true, force: true });
	mkdirSync(destDir, { recursive: true });
	for (const entry of readdirSync(srcDir)) {
		if (ALLOWED_EXTENSIONS.some((ext) => entry.endsWith(ext))) {
			copyFileSync(resolve(srcDir, entry), resolve(destDir, entry));
		}
	}
}

function assertNoGitignoreLeaks() {
	const publicWasm = resolve(ROOT_DIR, 'public', 'wasm');
	if (!existsSync(publicWasm)) return;
	for (const entry of readdirSync(publicWasm, { withFileTypes: true })) {
		if (entry.name === '.gitignore') {
			throw new Error('Unexpected .gitignore found in public/wasm/');
		}
		if (entry.isDirectory() && existsSync(resolve(publicWasm, entry.name, '.gitignore'))) {
			throw new Error(`Unexpected .gitignore found in public/wasm/${entry.name}/`);
		}
	}
}

const isRelease = !process.argv.includes('--dev');

if (!hasCommand('wasm-pack')) {
	if (!hasCommand('cargo')) {
		if (hasPrebuilt()) {
			console.log('[wasm] No Rust toolchain — using existing public/wasm/ artifacts');
			process.exit(0);
		}
		console.error('[wasm] No Rust toolchain and no pre-built WASM files found.');
		console.error('[wasm] Run `bun run fetch:wasm` or install Rust from https://rustup.rs');
		process.exit(isStrict ? 1 : 0);
	}

	const installed = installWasmPack();
	if (!installed) {
		if (hasPrebuilt() && !isStrict) {
			console.log('[wasm] Falling back to existing public/wasm/ files.');
			process.exit(0);
		}
		process.exit(isStrict ? 1 : 0);
	}
}

try {
	execFileSync('rustup', ['target', 'add', 'wasm32-unknown-unknown'], { stdio: 'ignore' });
} catch {
	console.warn('[wasm] rustup target check skipped (continuing with installed toolchain)');
}

const extraFlags = getWasmPackFlags();
let hasError = false;

for (const crate of ACTIVE_WASM_CRATES) {
	const crateDir = resolve(ROOT_DIR, 'wasm', crate);
	const stageDir = resolve(crateDir, 'pkg');
	const outDir = resolve(ROOT_DIR, 'public', 'wasm', crate);

	if (!existsSync(crateDir)) {
		console.error(`[wasm] Missing crate directory: ${crateDir}`);
		hasError = true;
		continue;
	}

	const mode = isRelease ? '--release' : '--dev';
	const args = ['build', '--target', 'web', '--out-dir', stageDir, mode, ...extraFlags];

	console.log(`\n[wasm] Building ${crate} (${isRelease ? 'release' : 'dev'})...`);

	try {
		execFileSync('wasm-pack', args, { cwd: crateDir, stdio: 'inherit' });
		copyWasmArtifacts(stageDir, outDir);
		cleanWasmPackJunk(outDir);
		console.log(`[wasm] ✓ ${crate}`);
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		const isOptional =
			!isStrict && (crate === 'compressor' || crate === 'resizer' || crate === 'converter');
		if (isOptional) {
			console.warn(`[wasm] ⚠ ${crate} failed (optional — Canvas fallback used)`);
		} else {
			console.error(`[wasm] ✗ ${crate} failed: ${msg}`);
			hasError = true;
		}
	}
}

for (const crate of ACTIVE_WASM_CRATES) {
	const outDir = resolve(ROOT_DIR, 'public', 'wasm', crate);
	if (existsSync(outDir)) cleanWasmPackJunk(outDir);
}

assertNoGitignoreLeaks();

if (hasError) {
	console.error('\n[wasm] One or more crates failed. Check errors above.');
	process.exit(isStrict ? 1 : 0);
}

console.log('\n[wasm] WASM build complete.');
process.exit(0);

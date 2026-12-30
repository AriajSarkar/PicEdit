## Summary

<!-- Describe what changed and why. Keep it concise. -->

## Verification Checklist

- [ ] `bun run lint`
- [ ] `bun run format:check`
- [ ] `bun run typecheck`
- [ ] `bun run build:next` (and `PAGES_BASE_PATH=/PicEdit bun run build:next` if paths/routing/assets changed)
- [ ] Rust checks when `wasm/` changed: `cargo fmt --manifest-path wasm/Cargo.toml --all -- --check`, `cargo clippy --manifest-path wasm/Cargo.toml --workspace --all-targets --all-features -- -D warnings`, `cargo test --manifest-path wasm/Cargo.toml --workspace`

## Impact & Hygiene

- [ ] Mobile viewport (`390×844`) and bundle/WASM size impact checked
- [ ] Screenshots or screen recording attached for UI changes
- [ ] No personal paths, emails, secrets, tokens, `temp/` files, or committed `public/wasm/` binaries
- [ ] Files remain focused and modular (`<= 300` LOC target; split before `> 500` LOC)

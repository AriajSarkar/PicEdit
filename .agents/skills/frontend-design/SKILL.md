---
name: frontend-design
description: Create polished, accessible, responsive frontend interfaces following PicEdit's Obsidian Studio / Dusk Terracotta design system with deliberate render performance. Use when building or updating pages, components, layouts, or styling.
---

This skill guides creation of cohesive, production-grade UI for PicEdit — a calm, dark, privacy-first browser image studio — avoiding generic AI aesthetics and unnecessary rerenders.

## Design System — Obsidian Studio / Dusk Terracotta

Always use PicEdit's Tailwind CSS v4 `@theme inline` tokens from `src/app/globals.css`. Do not create `tailwind.config.js` and do not hardcode raw hex accents in components.

- **Surfaces:** `--bg-primary` (`#09090b`), `--bg-surface` (`#131316`), `--bg-elevated` (`#1c1c21`), `--bg-hover` (`#242429`)
- **Borders:** `--border` (`#2a2a32`), `--border-light` (`#3a3a44`), `--glass-border` (`rgba(255, 255, 255, 0.06)`)
- **Neutrals (WCAG AA verified):**
  - `--foreground` (`#f0eff4`) — primary headings/body
  - `--text-secondary` (`#a1a0ae`) — descriptions and labels
  - `--text-muted` (`#8b8a99`) — captions, helper text, micro-copy (do not drop below AA using `text-white/40` or `#6b6a7a`)
- **Two-token accent split (Dusk Terracotta):**
  - `--accent` (`#a8573e`) / `--accent-hover` (`#904832`) — button fills (white text `5.12:1` / `6.65:1`), active pills, sliders, borders
  - `--accent-text` (`#cf856c`) — links, active tab labels, inline icons, and soft-tinted badges on dark surfaces (`>= 5.2:1`)
  - `--accent-soft` / `--accent-glow` — subtle highlights only; avoid loud neon glows
- **Typography:** **Outfit** (`font-sans` via `--font-outfit`) paired with **Fira Code** (`font-mono` via `--font-fira-code`) for dimensions, byte sizes, ratios, and settings values.
- **Status semantics:** `--success`, `--info`, `--warning`, `--error` (+ `-soft` variants).

## Visual Craft & Hierarchy

- **Keep chrome calm and uncluttered**: avoid decorative pulsing pill badges above page `<h1>` headings; use quiet uppercase eyebrows or concise subtitle/meta lines so upload zones sit comfortably above the fold on mobile (`390×844`).
- **One clear primary CTA per view**: avoid competing primary buttons for the same action (e.g., inline + sticky duplicates or hardcoded secondary formats). Sticky mobile bottom bars must reflect the user's current configured action.
- **Mobile-first & touch ergonomics**: use `flex-wrap` on action bars, generous tap targets (`>= 40–44px`), safe-area bottom padding (`viewportFit: 'cover'`), and never hide core actions behind hover-only states (`opacity-0 group-hover:opacity-100`).
- **Atmospheric dark depth**: use subtle glass surfaces (`.glass`, `.glass-panel`), hairline borders, `.checkerboard` for alpha transparency previews, and restraint with shadows and noise overlays.
- **Motion (`motion/react`)**: import strictly from `'motion/react'` (never `'framer-motion'`). Use compositor-friendly transforms/opacity, keep transitions snappy, disable heavy list layout/exit animations on large batches (`> 30` items), and honor `@media (prefers-reduced-motion: reduce)`.
- **Accessibility**: visible `:focus-visible` outlines, semantic HTML (`<button>`, `<a>`, proper `<label>`/`aria-*`), keyboard navigation, and `>= 4.5:1` contrast for body/UI text (`>= 3.0:1` for non-text boundaries).

## Render Performance

Design the first implementation to avoid unnecessary rerenders and update work:

- Map the update flow before writing interactive UI: what changes, what triggers it, and which subtree actually depends on it.
- Keep transient state (drag position, hover, open drawers, progress ticks) local to the smallest responsible component.
- Derive display values during render rather than duplicating state or chaining `useEffect` updates.
- Keep props and callbacks stable where `React.memo` compares identity (pass `item.id` instead of inline per-row closures inside large batch lists).
- Drive visual-only transitions with CSS or compositor properties (`transform`, `opacity`), never by rerendering a large subtree every animation frame.
- Keep expensive filtering, image decoding, and parsing out of render paths; virtualize large batch queues (`> 20` items) and avoid `MutationObserver` on rapid progress updates.
- Preserve stable entity keys (`item.id`); never use array index as a key for reorderable or removable lists.
- Keep render functions pure and side-effect-free; sync refs inside `useEffect`, never during render.

## Anti-Patterns to Avoid

- Generic light/purple-gradient AI templates or over-saturated neon coral buttons with failing white-text contrast.
- Competing primary CTAs, duplicate Download/Share controls, or hover-only primary controls on touch devices.
- Hardcoded hex colors bypassing `globals.css` `@theme inline` tokens.
- Heavy blur/animation loops on mobile batches or `framer-motion` imports.
- Invalid HTML props (e.g., `href` on a `<div>`).

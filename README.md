# Deterministic UI Screenshot Pipeline

All 5 flagship Retina (`1440×900`, `deviceScaleFactor: 2`) Light-Mode captures referenced in [`README.md`](../../README.md) are generated automatically by [`scripts/capture-screenshots.mjs`](../../scripts/capture-screenshots.mjs) with **zero debug hooks or runtime footprint in `src/`**.

## Quick Automated Capture

After exporting or cloning the repository locally, install dependencies first and then run:

```bash
# Step 1 — Install project dependencies (required so `vite` and `playwright` resolve locally)
npm install

# Step 2 — Install Playwright Chromium binary (one-time)
npx playwright install chromium

# Step 3 — Build production bundle & capture all 5 Retina PNGs automatically
npm run build && node scripts/capture-screenshots.mjs
```

> Or as a single command:
> ```bash
> npm install && npx playwright install chromium && npm run build && node scripts/capture-screenshots.mjs
> ```

The script automatically starts a local `vite preview --port 4173` server against `dist/`, clears `localStorage` so Light Mode (`'light'`) and Shortcut Badges (`true`) initialize deterministically, loads the bundled CC0 Openverse samples, drives each studio state, writes all 5 PNGs into `docs/screenshots/`, and shuts the preview server down cleanly.

---

## Captured States & Filenames

| # | Output Path | Deterministic State Captured |
|---|---|---|
| 01 | `docs/screenshots/01-workspace-light-shortcuts.png` | Default Light Mode boot (`localStorage` cleared) showing tactile `<kbd>` shortcut badges ON (`1/2/3`, `Z`, `␣`, `W`, `E`, `R`, `S`), Split View (`1`), and the left *Ajustes de recorte* drawer. |
| 02 | `docs/screenshots/02-precision-loupe-color-erase.png` | Color Eraser (`W`) active in Cobalt Blue (`#2563EB`), a sampled color card with its luminance-guarded *Alcance* slider visible in the left drawer, and the `3x` circular `PrecisionLoupeOverlay` (`Z`) positioned over an intricate object edge. |
| 03 | `docs/screenshots/03-contextual-popups-holes-backdrop.png` | Hover-triggered frosted *Furos* contextual popup (`rgba(255, 255, 255, 0.94)`, `12px` blur) open beneath the top toolbar with crisp contrast over the live viewport. |
| 04 | `docs/screenshots/04-silhouette-alpha-inspection.png` | Silhouette inspection mode (`S`) active in side-by-side comparison showing a razor-sharp `#FFFFFF` alpha matte and clean internal handle holes against `#000000`. |
| 05 | `docs/screenshots/05-foil-shimmer-cutout-export.png` | Multi-format batch `ExportConfirmModal` open over the completed studio workspace, showcasing PNG / JPEG / WebP / PDF / ZIP batch export and framing options. |

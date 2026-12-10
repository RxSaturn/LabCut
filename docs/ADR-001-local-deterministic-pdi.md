# ADR-001: Local-First Deterministic Classical PDI Architecture

- **Status:** Accepted (v1.0 Release Candidate)
- **Date:** 2026-12-09
- **Deciders:** LabCut Engineering

---

## Context

E-commerce sellers, product photographers, and catalog operators routinely process batches of unreleased product imagery. Existing web background-removal tools either upload full-resolution photos to cloud inference servers (creating commercial confidentiality risk, recurring GPU costs, and upload bottlenecks) or download 40–180 MB client-side neural/ONNX weights that stall cold boot, consume hundreds of megabytes of VRAM, and produce non-deterministic masks across hardware backends.

LabCut requires an instant-boot, zero-backend, privacy-preserving batch studio capable of deterministic studio/product cutouts directly in the browser—including in offline or air-gapped environments.

---

## Decision

1. **Pure TypeScript Classical PDI Engine in a Dedicated ES Web Worker (`src/pdi/engine.ts`, `src/pdi/worker.ts`):**
   - Execute a deterministic multi-cue computer vision pipeline inside a dedicated module Web Worker:
     - Full-res BT.601 luminance guide + area-averaged working grid (`<= 240px`)
     - Nayar Sum-Modified-Laplacian (SML) focus energy + adaptive border noise calibration
     - 5-cluster K-means border profiling + Transfinite Bilinear Coons-Patch backdrop model
     - Focus-Barrier Geodesic distance + linear sRGB flat-field normalization
     - Color-Consistent Minimum Barrier Distance (MBD, ICCV 2015) in CIELAB
     - Dual-mode exterior cast shadow BFS + user-sampled extra color tolerance cues
     - 2-iteration GrabCut (6-component spatial BG GMM + 5-component Lab FG GMM + exact grid Min-Cut)
     - Focus-weighted largest component + contrast-guarded internal hole removal
     - Full-resolution Color Guided Filter alpha matting (`fastColorGuidedFilterAlpha`), sub-pixel contour shift, contrast shaping, and 4-pass foreground color propagation despill
   - Transfer pixel buffers via `Transferable` `ArrayBuffer` zero-copy messages.

2. **Bounded 4K Memory Architecture (`worker.ts`, `workerClient.ts`):**
   - Retain **zero** full-resolution RGBA pixel caches on the main thread; delegate eyedropper sampling to a lightweight Worker `SAMPLE_PIXEL` RPC.
   - Cap the Worker's `labCacheMap` with an LRU limit of **5 full-resolution images**, transparently re-registering evicted entries on `CACHE_MISS`.
   - Encode Silhouette (`S`) alpha PNG previews **lazily on demand** (`ensureAlphaUrl` / `GET_ALPHA`) rather than eagerly encoding two full-resolution PNGs on every interactive slider drag.
   - Zero out temporary Canvas 2D backing stores (`width = 0; height = 0`) immediately after decode/encode/export to prevent WebKit/Safari canvas memory pool exhaustion.

3. **Zero-External-Request Offline-First PWA Packaging:**
   - Self-host all typography via `@fontsource-variable/*` packages (eliminating Google Fonts CDN calls).
   - Externalize the pre-paint theme guard (`/public/theme-init.js`) so edge deployments enforce `Content-Security-Policy: script-src 'self'` with zero `'unsafe-inline'` scripts alongside `COOP: same-origin` and `COEP: require-corp`.
   - Dynamically import `jszip` and `pdfBuilder` only when exporting, and split vendor chunks (`vendor-react`, `vendor-motion`, `vendor-icons`).
   - Precache the app shell, ES worker, CSS, and WOFF2 fonts via `vite-plugin-pwa` (Workbox), with `CacheFirst` runtime caching for optional `/samples/*` CC0 test imagery.

---

## Trade-Offs & Consequences

### Positive
- **Zero Backend & Zero Privacy Exposure:** Product photos never leave the browser's RAM; zero server infrastructure or API key management.
- **Deterministic & Reproducible:** Identical inputs and slider parameters produce bit-identical alpha masks across devices, enabling automated pixel regression testing.
- **Compact Worker & Instant Cold Start:** The entire segmentation, matting, and despill engine compiles to ~90 KB raw (~22 KB gzip) with zero external model weights.
- **Interactive Ergonomics:** Sub-second parameter tuning plus non-destructive brush overrides (`E`/`R`), eyedropper color erasure (`W`), precision loupe (`Z`), and batch export (`PNG`/`JPEG`/`WebP`/`PDF`/`ZIP`).

### Negative / Constraints
- **Domain Specialization:** Classical border-seeded MBD + Coons + GrabCut excels on studio, tabletop, solid, gradient, and bokeh backdrops, but does not perform semantic person/scene segmentation on cluttered outdoor backgrounds without manual brush guidance.
- **CPU-Bound Full-Res Matting & Export:** 4K guided-filter matting and multi-photo ZIP/PDF packaging remain CPU-bound on client devices; Safari `< 16` lacks WebP canvas encoding and falls back transparently to `.png` via `supportsWebpEncoding()` + `actualFormat` checks.

---

## Verification Invariants (Release Gates)

1. **Automated PDI Regression Suite:** `npm run test:smoke` (`vitest run`) passes 100% (`33/33` tests) across all 9 bundled CC0 Openverse product scenarios and synthetic studio edge cases.
2. **Type & Build Integrity:** `npm run lint` (`tsc --noEmit`) and `npm run build` (`vite build`) pass with zero errors and zero Vite 8 native config warnings.
3. **Zero Third-Party Runtime Requests:** Cold load performs zero cross-origin network requests (verified by removing all CDN links and enforcing `default-src 'self'` in `public/_headers`).
4. **Deterministic First-Load UX:** Cold boot without stored preferences always initializes in Light Mode (`html:not(.dark)`) with Keyboard Shortcut badges enabled (`showShortcuts === true`).
5. **WCAG 2.2 AA Baseline:** Interactive white-text coral CTAs maintain `>= 4.5:1` contrast (`#D0411C` = `4.74:1`), all primary hit targets meet `>= 24×24px`, modal dialogs trap and restore focus, and global `Space` keybindings never hijack focused interactive controls.

<p align="center">
  <img src="docs/social_preview.png" alt="LabCut — Local-First Deterministic Batch Background Removal Studio" width="100%" />
</p>

<p align="center">
  <a href="https://github.com/RxSaturn/LabCut/actions/workflows/ci.yml">
    <img src="https://img.shields.io/github/actions/workflow/status/RxSaturn/LabCut/ci.yml?branch=main&style=flat-square&label=CI&logo=githubactions&logoColor=white" alt="CI Status" />
  </a>
  <a href="https://github.com/RxSaturn/LabCut/releases/tag/v1.0.0">
    <img src="https://img.shields.io/badge/version-v1.0.0-D0411C?style=flat-square" alt="Version v1.0.0" />
  </a>
  <img src="https://img.shields.io/badge/stack-Vite%208%20%2B%20TypeScript%20%2B%20Canvas%202D-141416?style=flat-square" alt="Stack" />
  <img src="https://img.shields.io/badge/architecture-100%25%20Local--First%20%2F%20Zero--Server-0E8A69?style=flat-square" alt="100% Local-First" />
  <img src="https://img.shields.io/badge/accessibility-WCAG%202.2%20AA-2563EB?style=flat-square" alt="WCAG 2.2 AA" />
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/license-MIT-5A5960?style=flat-square" alt="MIT License" />
  </a>
</p>

<p align="center">
  <strong>LabCut</strong> is a zero-server, offline-capable Progressive Web App (PWA) for batch product background removal that pairs keyboard-first studio ergonomics with a deterministic classical Digital Image Processing (PDI) pipeline in CIELAB. Every pixel buffer—from border modeling, shadow suppression, and guided alpha matting to 4K PNG/WebP/JPEG/PDF/ZIP export—executes strictly in client browser memory with zero cloud uploads, zero neural weights, and bit-reproducible masks.
</p>

---

## Visual Showcase

> **Default Studio State (v1.0.0):** Cold boot initializes deterministically in **Light Mode** (`'light'`) with tactile `<kbd>` **Shortcut Badges** enabled (`true`) and self-hosted local typography (zero external CDN requests). Populate all 5 Retina (`1440×900 @ 2x`) captures automatically via [`scripts/capture-screenshots.mjs`](scripts/capture-screenshots.mjs) — see [`docs/screenshots/README.md`](docs/screenshots/README.md).

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/screenshots/01-workspace-light-shortcuts.png" alt="LabCut Light Mode Workspace with Tactile Shortcut Badges" width="100%" />
      <br />
      <strong>01 · Light-Mode Workspace &amp; Ergonomic Shortcuts</strong><br />
      <sub>Clean Light Mode boot (<code>localStorage</code> cleared) showing Split View (<code>1</code>), left <em>Ajustes de recorte</em> drawer, and tactile <code>&lt;kbd&gt;</code> badges (<code>1/2/3</code>, <code>Z</code>, <code>␣</code>, <code>W</code>, <code>E</code>, <code>R</code>, <code>S</code>).</sub>
    </td>
    <td width="50%" valign="top">
      <img src="docs/screenshots/02-precision-loupe-color-erase.png" alt="Precision Circle Loupe and Cobalt Color Eraser with Luminance-Guarded Alcance Slider" width="100%" />
      <br />
      <strong>02 · Precision Loupe (<code>Z</code>) &amp; <em>Apagar cor</em> (<code>W</code>)</strong><br />
      <sub>Cobalt Blue (<code>#2563EB</code>) color erasure active with a sampled color card's luminance-guarded <em>Alcance</em> slider (<code>L &gt; 0.72</code> slate contrast fallback) and the <code>3x</code> circular <code>PrecisionLoupeOverlay</code> over an object edge.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/screenshots/03-contextual-popups-holes-backdrop.png" alt="Independent Frosted Contextual Popups for Furos and Fundo" width="100%" />
      <br />
      <strong>03 · Contextual Hover Popups (<em>Furos</em> &amp; <em>Fundo</em>)</strong><br />
      <sub>Hover-triggered frosted contextual popup (<code>rgba(255, 255, 255, 0.94)</code>, <code>12px</code> blur) anchored cleanly beneath its toolbar trigger with crisp legibility over the live canvas.</sub>
    </td>
    <td width="50%" valign="top">
      <img src="docs/screenshots/04-silhouette-alpha-inspection.png" alt="Silhouette Alpha Inspection Mode in Side-by-Side Comparison" width="100%" />
      <br />
      <strong>04 · Silhouette Alpha Inspection (<code>S</code>)</strong><br />
      <sub>High-contrast B&amp;W alpha matte (<code>#FFFFFF</code> on <code>#000000</code>, lazily encoded on demand) verifying razor-sharp contours and clean internal handle holes side by side.</sub>
    </td>
  </tr>
  <tr>
    <td colspan="2" align="center" valign="top">
      <img src="docs/screenshots/05-foil-shimmer-cutout-export.png" alt="Multi-Format Batch Export Modal and Silhouette Foil Shimmer Workflow" width="82%" />
      <br />
      <strong>05 · Silhouette Foil Reveal &amp; Batch Export (PNG · JPEG · WebP · PDF · ZIP)</strong><br />
      <sub><code>ExportConfirmModal</code> and batch cutout packaging workflow supporting <em>Original</em>, <em>Sem sobras</em>, and <em>1:1</em> framing with Safari WebP fallback guards and lazy-loaded ZIP/PDF builders.</sub>
    </td>
  </tr>
</table>

---

## Evolução Empírica & Ablação do Pipeline (Artefatos de Desenvolvimento)

To ensure algorithmic transparency alongside quantitative Vitest checks (`33/33`), every major stage of the classical PDI engine was visually audited using 3-column regression grids (**Original | Transparent Cutout | Chroma-Green `#00FF00` Matting Audit**). Full audit metadata lives in [`docs/benchmarks/README.md`](docs/benchmarks/README.md).

<table>
  <tr>
    <td colspan="2" align="center" valign="top">
      <img src="docs/benchmarks/01_pdi_v1_convergence_trio.jpg" alt="Final v1.0 PDI Convergence Across Low-Contrast Ceramic, Chromatic Shadow, and Enclosed Handle Holes" width="92%" />
      <br />
      <strong>Final v1.0 Convergence Trio (<code>01_pdi_v1_convergence_trio.jpg</code>)</strong><br />
      <sub>Single unified preset converging across three orthogonal hard cases: a low-contrast white ceramic vase on a bright sweep, chromatic cast-shadow &amp; cloth folds around an orange, and enclosed teapot handle holes.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/benchmarks/02_ablation_white_vase_early.jpg" alt="Early Ablation: Naive Border Color Tolerance Eroding Specular White-on-White Ceramic" width="100%" />
      <br />
      <strong>Ablation — Before (<code>02_ablation_white_vase_early.jpg</code>)</strong><br />
      <sub>Naive border color tolerance alone cannot separate specular white-on-white ceramic planes from a bright backdrop, resulting in severe interior body erosion.</sub>
    </td>
    <td width="50%" valign="top">
      <img src="docs/benchmarks/03_converged_white_vase_mbd.jpg" alt="Converged Pipeline: Nayar SML Focus + Coons-Patch + MBD Recovering Full White Ceramic Geometry" width="100%" />
      <br />
      <strong>Ablation — After (<code>03_converged_white_vase_mbd.jpg</code>)</strong><br />
      <sub>Fusing <strong>Nayar SML Focus Energy</strong> + <strong>Transfinite Bilinear Coons-Patch</strong> backdrop estimation + <strong>Color-Consistent MBD</strong> before GrabCut &amp; Guided Filtering recovers complete vessel geometry with clean edges.</sub>
    </td>
  </tr>
  <tr>
    <td colspan="2" align="center" valign="top">
      <img src="docs/benchmarks/04_industrial_parts_generalization.jpg" alt="Industrial Electromechanical Generalization Stress Test with Internal Mounting Holes and Wiring" width="92%" />
      <br />
      <strong>Industrial Generalization Stress Test (<code>04_industrial_parts_generalization.jpg</code>)</strong><br />
      <sub>Zero-retuning stress test on dark multi-material electromechanical assemblies featuring metallic reflections, thin wiring contours, and enclosed internal mounting holes.</sub>
    </td>
  </tr>
</table>

---

## Core Capabilities & Deterministic PDI Pipeline

Unlike cloud APIs or 80–180 MB client-side neural/ONNX runtimes, LabCut runs a **~22.4 KB gzip** pure TypeScript computer vision engine inside a dedicated ES Web Worker (`src/pdi/engine.ts`, `src/pdi/worker.ts`):

1. **Perceptual CIELAB Modeling & Flat-Field Normalization (`Equalizar iluminação`)**
   - Converts sRGB pixels via an IEC 61966-2-1 linearization LUT to CIE D65 CIELAB ($L^*, a^*, b^*$).
   - Fits a **5-cluster K-means border profile** and a **Transfinite Bilinear Coons-Patch** backdrop surface across image boundaries, flattening uneven lighting gradients before segmentation.
2. **Focus-Aware MBD + 2-Iteration GrabCut Segmentation (`Tolerância de fundo`)**
   - Combines **Nayar Sum-Modified-Laplacian (SML)** focus energy, **Focus-Barrier Geodesic distance**, and **Color-Consistent Minimum Barrier Distance (MBD)** into a multi-cue prior solved by a 2-iteration **GrabCut** loop (6-component spatial background GMM, 5-component foreground Lab GMM, and exact 8-connected grid Min-Cut).
3. **Dual-Mode Cast Shadow Suppression (`Remover sombras`)**
   - Controlled via the amber slider (`#F59E0B` thumb), runs an exterior border-seeded Breadth-First Search (BFS) with chroma-weighted CIELAB step bounds to isolate and attenuate smooth neutral cast shadows without eroding dark product contours.
4. **Color Eraser (`Apagar cor` · `W`) & Luminance-Aware `Alcance` Sliders**
   - Cobalt-themed (`#2563EB`) eyedropper samples pixel clusters directly from the Worker (`SAMPLE_PIXEL` RPC—zero main-thread RGBA duplication) and inserts dedicated color-tolerance cards in the left drawer.
   - Each card's *Alcance* slider dynamically tints its thumb with the sampled HEX while enforcing a persistent recessed trough (`#CBD5E1` with inset hairline shadow) and a **luminance-aware contrast fallback**: when a pale/white background color exceeds $L > 0.72$ (such as `#FFF9F9` or `#EDEAE4`), the active track shifts to high-contrast slate (`#475569` light / `#94A3B8` dark) with a strengthened dual-ring thumb so the slider remains 100% legible.
5. **Independent `Furos` & `Fundo` Contextual Popups**
   - **Furos (Internal Holes):** Smoothness- and contrast-guarded connected-components BFS opens enclosed background voids (handle loops, mounting holes, watch rings) while protecting printed logos and white dials.
   - **Fundo (Preview Backdrop):** Switches live inspection between achromatic optical checkerboard, dark (`#08080A`), and pure white (`#FFFFFF`).
   - Both popups operate as **two separate, non-merged panels** anchored directly beneath their toolbar triggers, using pointer-fine hover-bridging (`(hover: hover) and (pointer: fine)`) and crisp `rgba(255, 255, 255, 0.94)` frosted surfaces (exempt from idle slider opacity dimming).
6. **Full-Resolution $O(N)$ Guided Alpha Matting, Contour Shift & Despill**
   - Refines boundaries at full resolution via a **3-Channel RGB Color Guided Filter** (`fastColorGuidedFilterAlpha`), followed by sub-pixel morphological *Ajuste de contorno* (`-4.0px` to `+4.0px`), *Suavizar borda*, *Firmeza da borda*, and 4-pass foreground color propagation *Remover halo da borda*.
7. **Silhouette-Masked Foil-Shimmer Reveal (`SilhouetteFoilOverlay`)**
   - On cutout completion, preset application, or photo switching, a `pointer-events: none` `<canvas>` overlay capped at `≤ 512px` pre-blits the transparent cutout mask once and sweeps a diagonal pearlescent gradient using `globalCompositeOperation = 'source-in'`. Transparent checkerboards and inner holes never flash, and `prefers-reduced-motion: reduce` bypasses animation cleanly.
8. **Precision Circle Zoom Loupe (`Lupa de precisão` · `Z` / `Z + Scroll`)**
   - Mounted directly below the vertical viewport switcher (`1` / `2` / `3`), provides a 180px Retina-DPR circular lens (`2x`, `3x`, `4x`) driven exclusively via `translate3d` and `requestAnimationFrame` refs (zero React re-renders per `pointermove`), complete with tool-scaled brush boundaries, 1-pixel eyedropper reticle, and live HEX chip.
9. **Non-Destructive Retouching & Framed Batch Export**
   - Paint manual *Borracha* (`E`) and *Recuperar* (`R`) overrides with undo/redo stacks (`Ctrl+Z` / `Ctrl+Y`), and export individual or batch selections (`Todas`, `Selecionadas`, `Atual`, or custom ranges like `1-3, 5`) in **PNG**, **JPEG**, **WebP** (with automatic Safari `< 16` `.png` fallback), **PDF Catalog**, or **ZIP** across *Original*, *Sem sobras (Auto-crop)*, and *Quadrado 1:1* framing modes.

---

## Keyboard-First Ergonomics Matrix

All core tools sit under a single resting left-hand cluster (`1`, `2`, `3`, `W`, `E`, `R`, `S`, `Z`, `Space`). Global shortcuts automatically ignore focused inputs, textareas, modals, and interactive buttons so keyboard accessibility (`WCAG 2.2 AA`) is never hijacked.

| Key / Chord | UI Label | Action | Scope |
|---|---|---|---|
| <kbd>W</kbd> | *Apagar cor* | Activate cobalt eyedropper to sample & erase extra colors / props | Viewport & Left Drawer |
| <kbd>E</kbd> | *Borracha* | Activate manual erase brush (force background override) | Viewport |
| <kbd>R</kbd> | *Recuperar* | Activate manual restore brush (force foreground override) | Viewport |
| <kbd>Space</kbd> (`␣`) | *Mover* / *Concluir* | Switch to Pan tool, or commit & close active floating tool slider (*Concluir*) | Viewport & Floating Sliders |
| <kbd>Esc</kbd> | — | Close active modal/popup, return to *Mover*, or clear multi-selection | Global |
| <kbd>Z</kbd> | *Lupa de precisão* | Tap to toggle Circle Zoom Loupe ON/OFF (ignores `e.repeat` & `Ctrl+Z`) | Viewport |
| <kbd>Z</kbd> + <kbd>Scroll</kbd> | `2x` / `3x` / `4x` | Hold `Z` and scroll wheel to step loupe magnification without zooming canvas | Viewport |
| <kbd>1</kbd> / <kbd>2</kbd> / <kbd>3</kbd> | *Lado a lado* / *Divisória* / *Só recorte* | Switch comparison viewport display mode | Viewport |
| <kbd>S</kbd> | *Silhueta* | Toggle high-contrast B&W alpha silhouette inspection (lazy alpha encode) | Viewport |
| <kbd>Scroll</kbd> / <kbd>0</kbd> | Zoom | Zoom viewport `50%–400%` / reset zoom & framing to `100%` | Viewport |
| <kbd>Right-Click</kbd> (hold) | *Mover* | Temporary pan without leaving active brush or eyedropper tool | Viewport |
| <kbd>Ctrl</kbd> + <kbd>Scroll</kbd> | Brush radius | Resize active *Borracha* / *Recuperar* brush live over viewport | Viewport (Brush Active) |
| <kbd>Ctrl</kbd> + <kbd>Z</kbd> / <kbd>Ctrl</kbd> + <kbd>Y</kbd> | *Desfazer* / *Refazer* | Undo / redo manual brush strokes on active photo | Active Photo |
| <kbd>←</kbd> <kbd>→</kbd> or <kbd>A</kbd> <kbd>D</kbd> | Filmstrip | Navigate to previous / next photo (`Home` / `End` for first / last) | Batch Filmstrip |
| <kbd>Ctrl</kbd> + <kbd>A</kbd> / <kbd>Shift</kbd>+Click | Selection | Select all batch photos or select contiguous filmstrip range | Batch Filmstrip |
| <kbd>Tab</kbd> | Drawer | Collapse or expand the left *Ajustes* / *Exportar* drawer | Workspace |
| <kbd>Ctrl</kbd> + <kbd>S</kbd> | *Exportar* | Open the batch export confirmation dialog | Workspace |
| <kbd>?</kbd> | *Guia rápido* | Open the interactive quick guide & keyboard shortcuts reference modal | Global |

---

## Performance & Engineering Metrics

Measured against the v1.0.0 production build (`vite build` with Vite 8.3.0) and the 33-test automated Vitest suite (`npm run test:smoke`):

| Dimension | Implementation & Measured Metric |
|---|---|
| **4K Memory Architecture** | **0 MB** main-thread raw RGBA cache (zero-copy `ArrayBuffer` transfer to Worker); Worker LRU capped at **`5` full-res Lab caches** + **`2` alpha masks** with transparent `CACHE_MISS` re-registration. |
| **Lazy Alpha Encoding** | Interactive parameter drags encode only **1 PNG** (`resultUrl`); Silhouette (`S`) alpha PNG is encoded **on demand** via `GET_ALPHA` RPC, cutting interactive 4K encode time by ~50%. |
| **Foil Shimmer & Loupe Overhead** | `SilhouetteFoilOverlay` capped at **`≤ 512px`** (`< 0.2 ms`/frame); `PrecisionLoupeOverlay` runs 100% outside React state via `rAF` + `translate3d`. |
| **Debounced Pipeline Toast** | Bottom viewport loading pill debounced at **`70 ms`** so sub-frame micro-edits never flicker while multi-photo operations stream live progress (`current/total`). |
| **Cold-Boot Bundle Split** | `index` **79.2 KB** gzip · `vendor-react` **100.6 KB** gzip · `vendor-motion` **89.4 KB** gzip · `vendor-icons` **9.7 KB** gzip · `worker` **21.9 KB** gzip · `css` **15.9 KB** gzip. |
| **Lazy Export Chunks** | `jszip` (**31.8 KB** gzip) and `pdfBuilder` (**1.4 KB** gzip) are dynamically `import()`-ed on demand and excluded from initial page load. |
| **Network Sovereignty** | **0** third-party runtime requests; `@fontsource-variable/*` fonts and SVG/PNG PWA icons are 100% self-hosted and enforced by `default-src 'self'`. |
| **Offline PWA Shell** | Workbox `autoUpdate` precaches app shell, ES worker, CSS, and WOFF2 fonts; `/samples/*` CC0 product photos use `CacheFirst` (30-day TTL). |
| **Automated Regression Suite** | **33 / 33** Vitest checks passing (`12` real CC0 Openverse studio PDI accuracy benchmarks + `21` unit/smoke & batch export integrity tests). |
| **Accessibility Compliance** | **WCAG 2.2 AA**: white-text coral CTAs at **`#D0411C` (`4.74:1`)**, primary hit targets **`≥ 24×24px`**, modal `Tab` focus traps + restoration, `prefers-reduced-motion` support, and synchronized `html[lang]`. |

---

## Quick Start, Production Build & Deployment

### Prerequisites
- **Node.js 22 LTS** (or `>= 20.19`) and `npm`

### Local Development
```bash
git clone https://github.com/RxSaturn/LabCut.git
cd LabCut
npm ci
npm run dev
```
The studio starts locally at `http://localhost:3000`.

### Quality Gates & Verification
```bash
npm run lint         # Strict TypeScript type-check (tsc --noEmit)
npm run test:smoke   # 33 Vitest PDI accuracy & studio smoke tests
npm run build        # Production ES2022 + Workbox PWA build -> dist/
npm run preview      # Preview production dist/ bundle locally
```

### Static PWA Deployment (Cloudflare Pages)
LabCut requires **zero server runtime or environment secrets**. Deploy `dist/` directly to Cloudflare Pages (or any static host honoring `_headers`):

| Cloudflare Pages Setting | Value |
|---|---|
| **Build command** | `npm run build` |
| **Build output directory** | `dist` |
| **Node.js version (`NODE_VERSION`)** | `22` |
| **Edge security & cache headers** | Automatically applied from `public/_headers` (copied into `dist/_headers`) |

Key headers enforced at the edge:
- Strict local-only CSP (`default-src 'self'; script-src 'self'; img-src 'self' blob: data:; worker-src 'self' blob:; frame-ancestors 'none'`) with zero `'unsafe-inline'` scripts (pre-paint theme initialization lives in `/public/theme-init.js`).
- Cross-origin isolation (`Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Embedder-Policy: require-corp`).
- `no-cache, no-store, must-revalidate` on `/index.html` and `/sw.js`, paired with `max-age=31536000, immutable` on hashed `/assets/*`.

---

## Documentation Index

- [`ARCHITECTURE.md`](ARCHITECTURE.md) — System context Mermaid diagram, mathematical/algorithmic PDI specification, empirical ablation analysis, UI state machine, memory lifecycle, and PWA/CSP architecture.
- [`SECURITY.md`](SECURITY.md) — Zero-telemetry data sovereignty guarantees, CSP header breakdown, supported versions, and vulnerability disclosure policy.
- [`docs/benchmarks/README.md`](docs/benchmarks/README.md) — Empirical PDI development regression grids and white-ceramic ablation documentation.
- [`docs/screenshots/README.md`](docs/screenshots/README.md) — Automated Playwright Retina screenshot pipeline (`scripts/capture-screenshots.mjs`) and capture specifications.
- [`docs/ADR-001-local-deterministic-pdi.md`](docs/ADR-001-local-deterministic-pdi.md) — Architecture Decision Record justifying classical local-first PDI over cloud inference and heavy client neural weights.
- [`CITATION.cff`](CITATION.cff) — Machine-readable CFF v1.2.0 citation metadata.

---

## Academic & Technical Citation

If you use LabCut's deterministic CIELAB/Coons/MBD/GrabCut/Guided-Filter pipeline or studio benchmark methodology in academic work, technical reports, or derivative software, please cite it using [`CITATION.cff`](CITATION.cff) or the BibTeX entry below:

```bibtex
@software{rxsaturn_labcut_2026,
  author       = {RxSaturn},
  title        = {LabCut: Local-First Deterministic Batch Background Removal Studio},
  version      = {1.0.0},
  date         = {2026-12-09},
  url          = {https://github.com/RxSaturn/LabCut},
  license      = {MIT},
  keywords     = {digital-image-processing, local-first, pwa, canvas-2d, color-segmentation, wcag-2-2}
}
```

## License

Released under the [MIT License](LICENSE). Bundled test photography in `public/samples/` is licensed under **CC0 1.0 Public Domain** (sourced from Openverse, The Met, Smithsonian, Cleveland Museum of Art, and Saint Louis Art Museum).

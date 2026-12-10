# Architecture & Algorithmic Specification

This document describes the system architecture, mathematical Digital Image Processing (PDI) pipeline, UI interaction state machine, memory lifecycle, and offline PWA security posture of **LabCut v1.0.0**.

---

## 1. System Context & Local-First Guarantee

LabCut executes **100% locally in client browser memory**. There is no backend inference service, no telemetry endpoint, and no runtime external asset dependency. All heavy pixel computation runs off the main UI thread inside a dedicated ES module Web Worker (`src/pdi/worker.ts`), communicating via zero-copy `Transferable` `ArrayBuffer` messages.

```mermaid
flowchart LR
    A["Image Input<br/>Drag-Drop · File Picker · CC0 Samples"] --> B["Main Thread Canvas Decode<br/>RGBA Extraction + Immediate Canvas Zeroing"]
    B -->|"Transferable ArrayBuffer<br/>Zero Main-Thread Cache"| C["Dedicated ES Web Worker<br/>LRU Lab Cache ≤ 5 Images"]

    subgraph PDI["Classical Deterministic PDI Pipeline (src/pdi/engine.ts)"]
        direction TB
        C1["1. IEC sRGB → Linear → CIE D65 Lab<br/>+ Nayar SML Focus & Working Grid ≤ 240px"]
        C2["2. 5-Cluster K-Means Border Profile<br/>+ Transfinite Bilinear Coons-Patch Model"]
        C3["3. Flat-Field Normalization & Focus-Barrier<br/>Geodesic + Color-Consistent MBD"]
        C4["4. Dual-Mode Cast Shadow BFS<br/>+ Eyedropper Extra Color Cues"]
        C5["5. 2-Iteration GrabCut Min-Cut<br/>+ Largest Component & Furos Hole BFS"]
        C6["6. Full-Res O(N) Color Guided Filter<br/>+ Contour Shift, Firmness & 4-Pass Despill"]
        C1 --> C2 --> C3 --> C4 --> C5 --> C6
    end

    C --> C1
    C6 -->|"Transferable resultBuffer<br/>Lazy alphaBuffer on S"| D["Main Thread Preview & Compositing<br/>Single PNG Blob + On-Demand Alpha URL"]
    C -.->|"SAMPLE_PIXEL RPC"| E["Color Eraser (W)<br/>& Precision Loupe (Z)"]
    D --> F["GPU Foil Shimmer Overlay<br/>≤ 512px Canvas · source-in Mask"]
    D --> G["4K Export Pipeline<br/>Lazy jszip & pdfBuilder · Safari WebP Guard"]
```

---

## 2. Mathematical & Algorithmic PDI Specification

All image processing stages in `src/pdi/engine.ts` are deterministic: identical input pixels, slider values, and brush override masks produce bit-identical alpha mattes across hardware platforms.

### 2.1 Perceptual Color-Space Transform (IEC 61966-2-1 → CIE D65 CIELAB)

Each 8-bit sRGB channel $c = C / 255 \in [0, 1]$ is linearized via a precomputed 256-entry `Float32Array` lookup table (`SRGB_TO_LINEAR`):

$$
c_{\text{lin}} = \begin{cases} c / 12.92 & \text{if } c \le 0.04045 \\ ((c + 0.055) / 1.055)^{2.4} & \text{if } c > 0.04045 \end{cases}
$$

Linear RGB is projected to CIE 1931 $2^\circ$ XYZ normalized by D65 reference white $(X_n, Y_n, Z_n) = (0.95047, 1.00000, 1.08883)$, then mapped into CIELAB $(L^*, a^*, b^*)$ using $\epsilon = 216 / 24389$ and $\kappa = 24389 / 27$:

$$
f(t) = \begin{cases} t^{1/3} & \text{if } t > \epsilon \\ (\kappa t + 16) / 116 & \text{if } t \le \epsilon \end{cases}
$$

$$
L^* = 116 f(Y/Y_n) - 16, \qquad a^* = 500\bigl(f(X/X_n) - f(Y/Y_n)\bigr), \qquad b^* = 200\bigl(f(Y/Y_n) - f(Z/Z_n)\bigr)
$$

### 2.2 Color-Distance Thresholding & Multi-Cue Prior Energy

Segmentation operates on an area-averaged working grid (`maxDim <= 240px`) before upsampling and full-resolution guided alpha matting.

1. **Coons-Patch Backdrop Deviation ($\Delta E_{\text{local}}$):** Four perimeter splines along top, bottom, left, and right image borders construct a transfinite bilinear surface $(\hat{L}, \hat{a}, \hat{b})$ representing smooth studio sweeps and gradients. When border coherence satisfies $\text{coonsConf} \ge 0.50$, the local Coons residual boosts the effective foreground distance.
2. **Color-Consistent Minimum Barrier Distance (MBD):** Raster-scan MBD propagates from border background seeds across the working grid, measuring the minimum color-range barrier between each pixel and the frame perimeter. The primary decision pivot scales linearly with the *Tolerância de fundo* parameter $T \in [5, 65]$:

$$
\tau_{\text{MBD}} = 6.0 + 0.58\,T
$$

On verified smooth studio gradients ($\text{coonsConf} \ge 0.65$), the pivot tightens to $\tau_{\text{eff}} = \min(\tau_{\text{MBD}}, \max(7.0, 10.0 + 0.28(T - 26)))$ to prevent pale porcelain or metallic highlights from washing into the sweep.

3. **Eyedropper Extra Color Distance (*Apagar cor*, `W`):** User-sampled extra colors $e = (L_e, a_e, b_e, T_e)$ are evaluated in raw CIELAB with lightness de-weighting ($0.52$) so shaded surfaces of the same hue (props, stands, tabletop edges) are captured cleanly:

$$
d_{\text{extra}}(p, e) = \sqrt{\bigl(0.52\,(L_p - L_e)\bigr)^2 + (a_p - a_e)^2 + (b_p - b_e)^2}
$$

When $d_{\text{extra}} \le T_e$, the pixel receives a strong background prior penalty proportional to $s = 1 - d_{\text{extra}} / \max(1, T_e)$:

$$
\Delta E_{\text{prior}} = -(16.0 + 18.0\,s)
$$

### 2.3 Dual-Mode Exterior Cast Shadow Attenuation (*Remover sombras*)

Given the normalized slider ratio $r_s = \text{clamp}(\text{shadowSuppression} / 100, 0, 1)$, LabCut isolates exterior cast shadows connected to image boundaries via a 4-connected BFS (`exteriorShadow`). A neighbor transition $p \to q$ is admitted only when its chroma-weighted step distance stays below $`\Delta E_{\max}`$ ($16.5$ on studio gradients, $14.5$ otherwise, with chroma weight $w_c = 2.2$ or $1.4$):

$$
\Delta E_{\text{step}}(p, q) = \sqrt{(L_q - L_p)^2 + \bigl(w_c\,(a_q - a_p)\bigr)^2 + \bigl(w_c\,(b_q - b_p)\bigr)^2} \le \Delta E_{\max}
$$

Confirmed exterior shadow pixels with candidate strength $s_i \in [0, 1]$ undergo multiplicative MBD damping and additive prior suppression:

$$
\text{MBD}_{\text{eff}}' = \text{MBD}_{\text{eff}} \cdot (1 - 0.92\,r_s\,s_i), \qquad P_{\text{shadow}} = (16.0 + 6.0\,\mathbb{1}_{\text{grad}})\,r_s\,s_i
$$

On white-paper scenes, a secondary smoothness-gated branch attenuates low-SML neutral contact shadows ($`\Delta C \le 6.8$, $L_p \ge \max(54, L_{\text{paper}} - 36 r_s)`$) without harming crisp dark object edges.

### 2.4 Smoothness- & Contrast-Guarded Internal Hole Removal (*Furos*)

When `removeInternalHoles` is enabled (`internalHoleTolerance` $T_h \ge 4$), LabCut identifies enclosed background voids inside foreground silhouettes (e.g., teapot handles, headphone arches, bolt holes) via connected-component BFS capped at $5\%$ of total working-grid area (`maxHoleArea`). A candidate pixel matches background if any of three weighted chroma-strict metrics passes (e.g., Coons local match):

$$
d_{\text{hole}}(p, \hat{b}) = \sqrt{0.68\,(L_p - \hat{L}_p)^2 + 2.4\,(a_p - \hat{a}_p)^2 + 2.4\,(b_p - \hat{b}_p)^2} \le 0.96\,T_h + \delta
$$

Each connected candidate region is admitted as a true background void **only after verifying** low internal SML texture energy, low internal lightness variance, and sufficient CIELAB contrast against its surrounding foreground ring—preventing false cutouts on printed logos, watch dials, and specular metallic highlights.

### 2.5 Full-Resolution $O(N)$ Color Guided Filter Alpha Matting

After 2-iteration GrabCut (6-component spatial background GMM, 5-component foreground Lab GMM, and exact 8-connected Min-Cut) and optional largest-component filtering, the upsampled binary mask $p$ is refined against the full-resolution RGB guide image $I = (R, G, B)$ via `fastColorGuidedFilterAlpha` (He et al., TPAMI 2013; He & Sun, 2015). Within each local window $\omega_k$ with regularization $\varepsilon = 1.2 \times 10^{-3}$, the filter solves the $3 \times 3$ symmetric positive-definite linear system:

$$
(\Sigma_k + \varepsilon I_3)\,a_k = \text{cov}(I, p)_k, \qquad b_k = \bar{p}_k - a_k^{\top} \mu_k
$$

Coefficients $(a_k, b_k)$ are box-averaged across overlapping windows and evaluated at full pixel resolution:

$$
q_i = \bar{a}_{r,i} R_i + \bar{a}_{g,i} G_i + \bar{a}_{b,i} B_i + \bar{b}_i
$$

Solving the full $3 \times 3$ color covariance preserves both luminance edges and isoluminant chromatic boundaries (e.g., orange petals on blue backdrops) in strictly linear $O(N)$ time. Post-matting stages apply sub-pixel morphological contour shifting (*Ajuste de contorno*), Gaussian feathering (*Suavizar borda*), S-curve edge contrast (*Firmeza da borda*), and 4-pass foreground color propagation despill (*Remover halo da borda*).

### 2.6 Luminance-Aware Dynamic Track Contrast Fallback (UI)

In `src/components/StudioDrawer.tsx` (`getHexRelativeLuminance`), each sampled *Apagar cor* card binds its slider thumb directly to the sampled HEX color (`ec.hex`). To guarantee legibility when users sample white, off-white, or pale beige backgrounds (e.g., `#FFF9F9` or `#EDEAE4`), LabCut computes Rec. 601 relative luminance $L \in [0, 1]$:

$$
L = \frac{0.299\,R + 0.587\,G + 0.114\,B}{255}
$$

- **Persistent Trough:** The full `0%–100%` track always renders an unfilled `#CBD5E1` (dark: `#3A3A44`) groove with an inset `1px` border shadow so left/right slider bounds remain unmistakable.
- **High-Luminance Fallback ($L > 0.72$):** The active track fill (`0%` to `value%`) automatically switches from `ec.hex` to `--swatch-light-active-track` (`#475569` in Light Mode, `#94A3B8` in Dark Mode), and the thumb activates `.pdi-slider--swatch-light` (`1.5px solid rgba(15, 23, 42, 0.35)` outer ring + `1.5px` inner white ring), maintaining clear visual separation against `#EAE8E1` card surfaces.

### 2.7 Evolução Empírica & Ablação do Pipeline (Artefatos de Desenvolvimento)

Classical segmentation parameters in `src/pdi/engine.ts` were calibrated through iterative **3-column visual ablation grids** (`Original | Transparent Cutout | Chroma-Green #00FF00 Matting Audit`) archived under [`docs/benchmarks/`](docs/benchmarks/README.md). Compositing the output RGBA over pure `#00FF00` amplifies sub-pixel alpha leakage, color-spill fringes, and interior over-erosion that remain subtle against achromatic checkerboards.

| Benchmark Grid | Failure Mode / Stress Vector | Architectural Mechanism Verified |
|---|---|---|
| `02_ablation_white_vase_early.jpg` → `03_converged_white_vase_mbd.jpg` | **Specular White-on-White Ceramic Erosion:** Naive border $\Delta E$ thresholding treats specular highlight planes on white porcelain as background because their local CIELAB distance to the perimeter median falls below the global tolerance pivot. | Fusing **Nayar Sum-Modified-Laplacian (SML)** focus energy, **Transfinite Bilinear Coons-Patch** backdrop estimation (`isSmoothStudio` specular gate), and **Color-Consistent Minimum Barrier Distance (MBD)** creates a continuous focus/contrast barrier around the vessel contour so enclosed bright highlights stay foreground through GrabCut and Guided Filtering. |
| `01_pdi_v1_convergence_trio.jpg` | **Cross-Domain Convergence:** Simultaneously balancing low-contrast ceramics, chromatic cast shadows + folded cloth around saturated fruit, and enclosed teapot handle voids without per-image heuristic switches. | Confirms unified default preset (`Equilibrado`) stability across dual-mode exterior cast-shadow BFS, contrast-guarded *Furos* hole removal, and 4-pass foreground color propagation despill. |
| `04_industrial_parts_generalization.jpg` | **Dark Multi-Material Electromechanical Assemblies:** Metallic housings, specular glints, thin wiring harnesses, and dark-framed internal mounting holes. | Confirms that color-consistent border anchors and neutral-metal range guards prevent boundary clipping while preserving internal bolt voids and crisp wire silhouettes under zero parameter retuning. |

---

## 3. State & UI Architecture

### 3.1 Floating Control Ergonomics & Focus States

| Component | Idle State | Active / Hover / Focus State | Rationale |
|---|---|---|---|
| **Floating Tool Sliders** (Brush size, Zoom) | `opacity-60` (`0.60`) | `opacity-100` on `:hover`, `:focus-within`, or active `pointerdown` drag (`activeSliderDrag !== null`) | Maximizes unobstructed product visibility while remaining immediately accessible. |
| **Contextual Popups (*Furos* & *Fundo*)** | Hidden until hovered or clicked | Independent panels at `rgba(255, 255, 255, 0.94)` (dark: `rgba(21, 21, 24, 0.95)`) + `backdrop-filter: blur(12px)` | Exempt from idle opacity dimming for maximum readability; hover-bridge gated behind `matchMedia('(hover: hover) and (pointer: fine)')` so touch devices never suffer sticky hover traps. |
| **Bottom Pipeline Status Toast** | Hidden (`null`) | Appears after a **`70 ms` debounce** (`pipelineDebounceRef`) with GPU-only `.pipeline-shimmer-bar` (`translate3d`) | Eliminates micro-flicker on sub-frame adjustments while providing clear batch progress (`current/total`) on heavy 4K runs. |
| **Precision Loupe (`PrecisionLoupeOverlay`)** | `opacity: 0`, parked offscreen | `translate3d(x, y, 0)` + `requestAnimationFrame` imperative handle (`PrecisionLoupeHandle`) | Zero React re-renders per `pointermove`; supports `2x / 3x / 4x` via `Z + Scroll` with `e.repeat` ignored. |
| **Foil Shimmer Reveal (`SilhouetteFoilOverlay`)** | Cleared transparent canvas | Pre-blits transparent cutout onto an offscreen canvas (`<= 512px`), sweeps diagonal gradient with `globalCompositeOperation = 'source-in'` | Masks sheen strictly to non-transparent object pixels (never lighting checkerboards or inner holes) at `< 0.2 ms`/frame. |

### 3.2 Deterministic First-Load Defaults

- **Light Mode Default:** `/public/theme-init.js` executes synchronously before first paint and applies `html.dark` **only** when `localStorage.getItem('labcut-theme') === 'dark'`. Fresh sessions always boot in Light Mode (`#F2F1EC` warm studio paper).
- **Shortcut Badges Default:** `showShortcuts` initializes to `true` whenever `localStorage.getItem('labcut-show-shortcuts') !== 'false'`.
- **WCAG 2.2 AA Guards:**
  - `useModalFocusTrap` traps `Tab`/`Shift+Tab` inside `ShortcutsModal`, `ExportConfirmModal`, `DownloadConfirmationModal`, and `PWAInstallButton`, restoring focus to the triggering element on close.
  - Global `Space` keylisteners ignore focused interactive elements (`button`, `a[href]`, `input`, `select`, `textarea`, `[role="button"]`, `[contenteditable="true"]`).
  - White-text coral CTAs use `--studio-signal-cta: #D0411C` (`4.74:1` AA contrast; hover `#B53615`).

---

## 4. Memory Management & 4K Lifecycle

1. **Zero Main-Thread Raw RGBA Cache:** `src/pdi/workerClient.ts` decodes uploaded files onto a temporary Canvas 2D, immediately zeroes the backing store (`canvas.width = 0; canvas.height = 0`), and transfers ownership of `imageData.data.buffer` to the Worker.
2. **Bounded Worker LRU Caches:** `src/pdi/worker.ts` enforces `MAX_LAB_CACHE_ENTRIES = 5` for full-resolution CIELAB caches and `MAX_ALPHA_CACHE_ENTRIES = 2` for silhouette buffers. Evicted images are transparently re-registered on `CACHE_MISS` during reprocessing or `SAMPLE_PIXEL` eyedropper queries.
3. **On-Demand Silhouette Encoding:** `processImage(..., { includeAlpha: false })` skips transferring and PNG-encoding the B&W alpha mask unless Silhouette mode (`S`) is active; toggling `S` fetches it lazily via `GET_ALPHA`.
4. **Object URL & Canvas Hygiene:** Every superseded `resultUrl`, `alphaUrl`, and export download blob URL is explicitly released via `URL.revokeObjectURL(...)`; every offscreen decode, encode, and overlay canvas zeroes its dimensions on completion or unmount to avoid WebKit/Safari canvas memory pool exhaustion.
5. **Safari WebP Fallback Guard:** `supportsWebpEncoding()` probes native `image/webp` support; if a browser silently downgrades to `image/png`, `renderFramedExportBlob` returns `actualFormat: 'png'` so exported files never receive mismatched `.webp` extensions.

---

## 5. Bundle Splitting, Offline PWA & Edge Headers

- **Vendor & Feature Splitting (`vite.config.ts`):**
  - Core runtime splits into `vendor-react`, `vendor-motion`, `vendor-icons`, app entry (`index`), and ES module `worker`.
  - Heavy export modules (`jszip` and `src/pdi/pdfBuilder.ts`) are loaded exclusively via dynamic `await import(...)` inside export handlers.
- **PWA Offline Shell (`vite-plugin-pwa`):**
  - Workbox (`registerType: 'autoUpdate'`) precaches `**/*.{js,css,html,ico,png,svg,woff,woff2}` (excluding `samples/**`), while `/samples/*` CC0 photos use a `CacheFirst` runtime cache (`maxEntries: 12`, 30-day TTL).
  - Self-hosted variable fonts (`@fontsource-variable/bricolage-grotesque`, `@fontsource-variable/dm-sans`, `@fontsource-variable/jetbrains-mono`) eliminate all external font CDNs.
- **Edge Security Headers (`public/_headers`):**
  - Enforces `script-src 'self'` (zero `'unsafe-inline'`), `default-src 'self'`, `connect-src 'self'`, `frame-ancestors 'none'`, `COOP: same-origin`, and `COEP: require-corp`, with `no-cache` on `/index.html` and `/sw.js` and 1-year immutable caching on `/assets/*`.

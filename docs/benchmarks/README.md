# Empirical PDI Development Grids & Ablation Studies

This directory stores the **deterministic visual regression and ablation grids** captured during the calibration of LabCut's classical Digital Image Processing (PDI) engine (`src/pdi/engine.ts`).

Each grid renders a **3-column visual audit** for every specimen:

1. **Original** — Unmodified source photograph.
2. **Transparent Cutout** — Full-resolution RGBA output over an achromatic transparency checkerboard.
3. **Chroma-Green Matting Audit (`#00FF00`)** — Cutout composited over pure chroma-key green to immediately expose residual background fringes, color spill halos, eroded specular edges, or uncleaned internal holes.

---

## Benchmark & Ablation Artifact Index

| # | Artifact File | Study & Engineering Finding |
|---|---|---|
| 01 | [`01_pdi_v1_convergence_trio.jpg`](01_pdi_v1_convergence_trio.jpg) | **Final v1.0 Convergence Trio** — Validates unified parameter convergence across three orthogonal hard cases: a low-contrast white ceramic vase on a bright sweep, chromatic cast-shadow & cloth folds around an orange, and enclosed internal handle loops on a teapot. |
| 02 | [`02_ablation_white_vase_early.jpg`](02_ablation_white_vase_early.jpg) | **Ablation Baseline (Early Border Color Tolerance)** — Demonstrates the classical failure mode of naive border color thresholding: specular white-on-white ceramic highlights fall within the backdrop $\Delta E$ radius and suffer catastrophic body erosion. |
| 03 | [`03_converged_white_vase_mbd.jpg`](03_converged_white_vase_mbd.jpg) | **Converged Pipeline (Nayar SML + Coons-Patch + MBD)** — Demonstrates full geometric recovery of the identical white ceramic specimen once Nayar Sum-Modified-Laplacian (SML) focus energy, Transfinite Bilinear Coons-Patch backdrop estimation, and Color-Consistent Minimum Barrier Distance (MBD) are fused ahead of GrabCut and $O(N)$ Color Guided Filtering. |
| 04 | [`04_industrial_parts_generalization.jpg`](04_industrial_parts_generalization.jpg) | **Industrial & Electromechanical Generalization Stress Test** — Evaluates zero-retuning robustness on dark, multi-material electromechanical assemblies featuring metallic specular reflections, thin wiring contours, and enclosed internal mounting holes. |

---

## Reproducibility Note

All artifacts in this directory correspond to the deterministic classical pipeline documented in [`ARCHITECTURE.md`](../../ARCHITECTURE.md) and verified continuously via the 33-test Vitest regression suite (`npm run test:smoke` → `src/pdi/__tests__/openverse.pdi.test.ts` and `src/pdi/__tests__/studio.smoke.test.ts`).

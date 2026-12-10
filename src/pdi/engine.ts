import type { CropBounds, ExportConfig, PdiParams, PickedLabColor } from './types';
import { buildExportOperationTag } from './batchOperations';
import { embedLabCutMetadataBlob } from './exportMetadata';

// IEC 61966-2-1 sRGB -> Linear RGB lookup table
const SRGB_TO_LINEAR = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255;
  SRGB_TO_LINEAR[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

// D65 Reference White (CIE 1931 2-degree)
const REF_X = 0.95047;
const REF_Y = 1.0;
const REF_Z = 1.08883;
const LAB_EPSILON = 216 / 24389;
const LAB_KAPPA = 24389 / 27;
const ALVO_PAPEL = 0.8;

function labF(t: number): number {
  return t > LAB_EPSILON ? Math.cbrt(t) : (LAB_KAPPA * t + 16) / 116;
}

export function rgbToLab(r: number, g: number, b: number): [number, number, number] {
  const rl = SRGB_TO_LINEAR[r];
  const gl = SRGB_TO_LINEAR[g];
  const bl = SRGB_TO_LINEAR[b];
  return linearRgbToLab(rl, gl, bl);
}

function linearRgbToLab(rl: number, gl: number, bl: number): [number, number, number] {
  const x = (0.4124564 * rl + 0.3575761 * gl + 0.1804375 * bl) / REF_X;
  const y = (0.2126729 * rl + 0.7151522 * gl + 0.072175 * bl) / REF_Y;
  const z = (0.0193339 * rl + 0.119192 * gl + 0.9503041 * bl) / REF_Z;

  const fx = labF(x);
  const fy = labF(y);
  const fz = labF(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

export function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase();
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const idx = Math.max(0, Math.min(sorted.length - 1, Math.floor((p / 100) * (sorted.length - 1))));
  return sorted[idx];
}

function computeMedianAndMad(values: number[], floorMad: number): { median: number; mad: number } {
  if (values.length === 0) return { median: 0, mad: floorMad };
  const med = percentile(values, 50);
  const absDevs = new Array<number>(values.length);
  for (let i = 0; i < values.length; i++) {
    absDevs[i] = Math.abs(values[i] - med);
  }
  const mad = percentile(absDevs, 50) * 1.4826 + floorMad;
  return { median: med, mad };
}

/**
 * Separable O(N) sliding box mean filter on Float32Array
 */
function boxMeanFloat(
  src: Float32Array,
  width: number,
  height: number,
  radius: number
): Float32Array {
  if (radius <= 0) return src.slice();
  const r = Math.max(1, Math.round(radius));
  const temp = new Float32Array(width * height);
  const dst = new Float32Array(width * height);

  for (let y = 0; y < height; y++) {
    const row = y * width;
    let sum = 0;
    let win = 0;
    const initEnd = Math.min(width - 1, r);
    for (let x = 0; x <= initEnd; x++) {
      sum += src[row + x];
      win++;
    }
    for (let x = 0; x < width; x++) {
      temp[row + x] = sum / win;
      const leave = x - r;
      const enter = x + r + 1;
      if (leave >= 0) {
        sum -= src[row + leave];
        win--;
      }
      if (enter < width) {
        sum += src[row + enter];
        win++;
      }
    }
  }

  for (let x = 0; x < width; x++) {
    let sum = 0;
    let win = 0;
    const initEnd = Math.min(height - 1, r);
    for (let y = 0; y <= initEnd; y++) {
      sum += temp[y * width + x];
      win++;
    }
    for (let y = 0; y < height; y++) {
      dst[y * width + x] = sum / win;
      const leave = y - r;
      const enter = y + r + 1;
      if (leave >= 0) {
        sum -= temp[leave * width + x];
        win--;
      }
      if (enter < height) {
        sum += temp[enter * width + x];
        win++;
      }
    }
  }

  return dst;
}

/**
 * 3-pass separable box blur approximating a true Gaussian kernel in O(N)
 */
function approxGaussianFloat(
  src: Float32Array,
  width: number,
  height: number,
  sigma: number
): Float32Array {
  if (sigma <= 0.4) return src.slice();
  const r = Math.max(1, Math.round(Math.sqrt((12 * sigma * sigma) / 3 + 1) / 2));
  let cur = boxMeanFloat(src, width, height, r);
  cur = boxMeanFloat(cur, width, height, r);
  cur = boxMeanFloat(cur, width, height, r);
  return cur;
}

/**
 * Fast 3-Channel RGB Color Guided Image Filter (He et al., TPAMI 2013; He & Sun, 2015).
 * Solves the exact 3x3 symmetric positive-definite local linear model (Σ + εI) a = cov(I, p)
 * on the subsampled grid and evaluates q = a_r*R + a_g*G + a_b*B + b at full resolution.
 * Preserves BOTH luminance edges AND isoluminant chromatic boundaries (e.g. orange-on-blue, blue-on-gray) in O(N).
 */
function fastColorGuidedFilterAlpha(
  rgba: Uint8ClampedArray,
  maskP: Float32Array,
  width: number,
  height: number,
  radius: number,
  eps: number
): Float32Array {
  const total = width * height;
  const s = Math.max(width, height) >= 720 ? 2 : 1;
  const sw = s === 1 ? width : Math.max(8, Math.ceil(width / s));
  const sh = s === 1 ? height : Math.max(8, Math.ceil(height / s));
  const sTotal = sw * sh;

  const subR = new Float32Array(sTotal);
  const subG = new Float32Array(sTotal);
  const subB = new Float32Array(sTotal);
  const subP = new Float32Array(sTotal);

  if (s === 1) {
    for (let i = 0; i < total; i++) {
      const idx = i * 4;
      subR[i] = rgba[idx] / 255;
      subG[i] = rgba[idx + 1] / 255;
      subB[i] = rgba[idx + 2] / 255;
      subP[i] = maskP[i];
    }
  } else {
    const subCnt = new Float32Array(sTotal);
    for (let y = 0; y < height; y++) {
      const sy = Math.min(sh - 1, y >> 1);
      const sRow = sy * sw;
      const row = y * width;
      for (let x = 0; x < width; x++) {
        const si = sRow + Math.min(sw - 1, x >> 1);
        const i = row + x;
        const idx = i * 4;
        subR[si] += rgba[idx] / 255;
        subG[si] += rgba[idx + 1] / 255;
        subB[si] += rgba[idx + 2] / 255;
        subP[si] += maskP[i];
        subCnt[si] += 1;
      }
    }
    for (let i = 0; i < sTotal; i++) {
      const inv = 1 / Math.max(1, subCnt[i]);
      subR[i] *= inv;
      subG[i] *= inv;
      subB[i] *= inv;
      subP[i] *= inv;
    }
  }

  const subRRad = Math.max(1, Math.round(radius / s));
  const meanR = boxMeanFloat(subR, sw, sh, subRRad);
  const meanG = boxMeanFloat(subG, sw, sh, subRRad);
  const meanB = boxMeanFloat(subB, sw, sh, subRRad);
  const meanP = boxMeanFloat(subP, sw, sh, subRRad);

  const rr = new Float32Array(sTotal);
  const rg = new Float32Array(sTotal);
  const rb = new Float32Array(sTotal);
  const gg = new Float32Array(sTotal);
  const gb = new Float32Array(sTotal);
  const bb = new Float32Array(sTotal);
  const rp = new Float32Array(sTotal);
  const gp = new Float32Array(sTotal);
  const bp = new Float32Array(sTotal);

  for (let i = 0; i < sTotal; i++) {
    const r = subR[i];
    const g = subG[i];
    const b = subB[i];
    const p = subP[i];
    rr[i] = r * r;
    rg[i] = r * g;
    rb[i] = r * b;
    gg[i] = g * g;
    gb[i] = g * b;
    bb[i] = b * b;
    rp[i] = r * p;
    gp[i] = g * p;
    bp[i] = b * p;
  }

  const corrRR = boxMeanFloat(rr, sw, sh, subRRad);
  const corrRG = boxMeanFloat(rg, sw, sh, subRRad);
  const corrRB = boxMeanFloat(rb, sw, sh, subRRad);
  const corrGG = boxMeanFloat(gg, sw, sh, subRRad);
  const corrGB = boxMeanFloat(gb, sw, sh, subRRad);
  const corrBB = boxMeanFloat(bb, sw, sh, subRRad);
  const corrRP = boxMeanFloat(rp, sw, sh, subRRad);
  const corrGP = boxMeanFloat(gp, sw, sh, subRRad);
  const corrBP = boxMeanFloat(bp, sw, sh, subRRad);

  const aR = new Float32Array(sTotal);
  const aG = new Float32Array(sTotal);
  const aB = new Float32Array(sTotal);
  const bCoef = new Float32Array(sTotal);

  for (let i = 0; i < sTotal; i++) {
    const mr = meanR[i];
    const mg = meanG[i];
    const mb = meanB[i];
    const mp = meanP[i];

    const vRR = corrRR[i] - mr * mr + eps;
    const vRG = corrRG[i] - mr * mg;
    const vRB = corrRB[i] - mr * mb;
    const vGG = corrGG[i] - mg * mg + eps;
    const vGB = corrGB[i] - mg * mb;
    const vBB = corrBB[i] - mb * mb + eps;

    const cRP = corrRP[i] - mr * mp;
    const cGP = corrGP[i] - mg * mp;
    const cBP = corrBP[i] - mb * mp;

    // Cofactors of 3x3 symmetric positive-definite matrix
    const cof00 = vGG * vBB - vGB * vGB;
    const cof01 = vGB * vRB - vRG * vBB;
    const cof02 = vRG * vGB - vGG * vRB;
    const cof11 = vRR * vBB - vRB * vRB;
    const cof12 = vRG * vRB - vRR * vGB;
    const cof22 = vRR * vGG - vRG * vRG;

    const det = vRR * cof00 + vRG * cof01 + vRB * cof02;
    const invDet = det > 1e-12 ? 1 / det : 0;

    const ar = (cof00 * cRP + cof01 * cGP + cof02 * cBP) * invDet;
    const ag = (cof01 * cRP + cof11 * cGP + cof12 * cBP) * invDet;
    const ab = (cof02 * cRP + cof12 * cGP + cof22 * cBP) * invDet;

    aR[i] = ar;
    aG[i] = ag;
    aB[i] = ab;
    bCoef[i] = mp - ar * mr - ag * mg - ab * mb;
  }

  const meanAR = boxMeanFloat(aR, sw, sh, subRRad);
  const meanAG = boxMeanFloat(aG, sw, sh, subRRad);
  const meanAB = boxMeanFloat(aB, sw, sh, subRRad);
  const meanBCoef = boxMeanFloat(bCoef, sw, sh, subRRad);

  const q = new Float32Array(total);
  if (s === 1) {
    for (let i = 0; i < total; i++) {
      const idx = i * 4;
      const val =
        meanAR[i] * (rgba[idx] / 255) +
        meanAG[i] * (rgba[idx + 1] / 255) +
        meanAB[i] * (rgba[idx + 2] / 255) +
        meanBCoef[i];
      q[i] = val < 0 ? 0 : val > 1 ? 1 : val;
    }
    return q;
  }

  for (let y = 0; y < height; y++) {
    const fy = (y + 0.5) / s - 0.5;
    const y0 = Math.max(0, Math.min(sh - 1, Math.floor(fy)));
    const y1 = Math.min(sh - 1, y0 + 1);
    const ty = Math.max(0, Math.min(1, fy - y0));
    const row = y * width;
    const sRow0 = y0 * sw;
    const sRow1 = y1 * sw;

    for (let x = 0; x < width; x++) {
      const fx = (x + 0.5) / s - 0.5;
      const x0 = Math.max(0, Math.min(sw - 1, Math.floor(fx)));
      const x1 = Math.min(sw - 1, x0 + 1);
      const tx = Math.max(0, Math.min(1, fx - x0));

      const w00 = (1 - tx) * (1 - ty);
      const w10 = tx * (1 - ty);
      const w01 = (1 - tx) * ty;
      const w11 = tx * ty;

      const i00 = sRow0 + x0;
      const i10 = sRow0 + x1;
      const i01 = sRow1 + x0;
      const i11 = sRow1 + x1;

      const arVal = meanAR[i00] * w00 + meanAR[i10] * w10 + meanAR[i01] * w01 + meanAR[i11] * w11;
      const agVal = meanAG[i00] * w00 + meanAG[i10] * w10 + meanAG[i01] * w01 + meanAG[i11] * w11;
      const abVal = meanAB[i00] * w00 + meanAB[i10] * w10 + meanAB[i01] * w01 + meanAB[i11] * w11;
      const bVal = meanBCoef[i00] * w00 + meanBCoef[i10] * w10 + meanBCoef[i01] * w01 + meanBCoef[i11] * w11;

      const idx = row + x;
      const pIdx = idx * 4;
      const val =
        arVal * (rgba[pIdx] / 255) +
        agVal * (rgba[pIdx + 1] / 255) +
        abVal * (rgba[pIdx + 2] / 255) +
        bVal;
      q[idx] = val < 0 ? 0 : val > 1 ? 1 : val;
    }
  }

  return q;
}

/**
 * Separable O(N) binary morphological erode (isDilate=false) or dilate (isDilate=true).
 */
function morphStep(
  src: Uint8Array,
  width: number,
  height: number,
  radius: number,
  isDilate: boolean
): Uint8Array {
  if (radius <= 0) return src;
  const temp = new Uint8Array(width * height);
  const dst = new Uint8Array(width * height);
  const target = isDilate ? 1 : 0;
  const fallback = isDilate ? 0 : 1;

  for (let y = 0; y < height; y++) {
    const row = y * width;
    let count = 0;
    const initEnd = Math.min(width - 1, radius);
    for (let x = 0; x <= initEnd; x++) {
      if (src[row + x] === target) count++;
    }
    for (let x = 0; x < width; x++) {
      temp[row + x] = count > 0 ? target : fallback;
      const leave = x - radius;
      const enter = x + radius + 1;
      if (leave >= 0 && src[row + leave] === target) count--;
      if (enter < width && src[row + enter] === target) count++;
    }
  }

  for (let x = 0; x < width; x++) {
    let count = 0;
    const initEnd = Math.min(height - 1, radius);
    for (let y = 0; y <= initEnd; y++) {
      if (temp[y * width + x] === target) count++;
    }
    for (let y = 0; y < height; y++) {
      dst[y * width + x] = count > 0 ? target : fallback;
      const leave = y - radius;
      const enter = y + radius + 1;
      if (leave >= 0 && temp[leave * width + x] === target) count--;
      if (enter < height && temp[enter * width + x] === target) count++;
    }
  }

  return dst;
}

export interface PaperStats {
  hasPaper: boolean;
  lMed: number;
  aMed: number;
  bMed: number;
  lMad: number;
  aMad: number;
  bMad: number;
}

export interface BgCluster {
  l: number;
  a: number;
  b: number;
  chroma: number;
  weight: number;
  isNeutralPaper: boolean;
}

export interface CoonsBackgroundField {
  bgL: Float32Array;
  bgA: Float32Array;
  bgB: Float32Array;
  bgRLin: Float32Array;
  bgGLin: Float32Array;
  bgBLin: Float32Array;
  /** Confidence in [0, 1] measuring how smoothly the image backdrop fits a Coons studio sweep */
  confidence: number;
  /** True when the backdrop has a strong smooth luminance gradient (e.g. dark-to-light studio sweep) */
  isStudioGradient: boolean;
}

export interface PhotometricField {
  L: Float32Array;
  A: Float32Array;
  B: Float32Array;
  rLin: Float32Array;
  gLin: Float32Array;
  bLin: Float32Array;
  mbd: Float32Array;
  paperStats: PaperStats;
  borderClusters: BgCluster[];
  coons: CoonsBackgroundField;
}

export interface LabImageCache {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
  guideGray: Float32Array;
  workWidth: number;
  workHeight: number;
  /** Unblurred per-cell Nayar Sum-Modified-Laplacian (SML) focus energy in [0, 1] */
  workSmlRaw: Float32Array;
  /** Background-noise-calibrated SML excess in [0, 1] (rejects studio paper/film grain) */
  workSmlExcess: Float32Array;
  /** Estimated background SML noise floor from border pixels */
  bgSmlNoise: number;
  /** Gently smoothed SML focus density in [0, 1] */
  workFocus: Float32Array;
  /** Gently smoothed noise-calibrated focus excess in [0, 1] */
  workFocusExcess: Float32Array;
  /** Focus-barrier geodesic distance from image borders (low on bokeh clutter, high inside sharp product) */
  workFocusGeo: Float32Array;
  /** Uncontaminated border-connected paper mask on working grid */
  workPaperMask: Uint8Array;
  rawField: PhotometricField;
  flatField: PhotometricField;
}

/**
 * Fast Raster-Scan Minimum Barrier Distance (MBD) Transform in CIELAB
 * Zhang, Sclaroff, Lin, Shen, Price & Mech (ICCV 2015).
 * Enhanced with Color-Consistent Border Seeding: textured border pixels that match a dominant
 * background cluster (e.g. ribbed blue surface, wood grain, paper texture) seed cleanly at 0,
 * while sharp chromatic border outliers (straps, stems touching the frame) are penalized.
 */
function computeMinimumBarrierDistance(
  L: Float32Array,
  A: Float32Array,
  B: Float32Array,
  workSmlExcess: Float32Array,
  borderClusters: BgCluster[],
  width: number,
  height: number
): Float32Array {
  const total = width * height;
  const D = new Float32Array(total).fill(1e6);
  const uL = new Float32Array(total);
  const lL = new Float32Array(total);
  const uA = new Float32Array(total);
  const lA = new Float32Array(total);
  const uB = new Float32Array(total);
  const lB = new Float32Array(total);

  const cScale = 1.35;
  const sA = new Float32Array(total);
  const sB = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    sA[i] = A[i] * cScale;
    sB[i] = B[i] * cScale;
  }

  const majorClusters = borderClusters.filter((c) => c.weight >= 0.14);

  const seedBorder = (i: number) => {
    let minClusterDist = 1e6;
    for (let k = 0; k < majorClusters.length; k++) {
      const c = majorClusters[k];
      const d = Math.hypot(L[i] - c.l, (A[i] - c.a) * 1.25, (B[i] - c.b) * 1.25);
      if (d < minClusterDist) minClusterDist = d;
    }
    // Only penalize border pixels that are BOTH sharp AND chromatic outliers relative to dominant border backdrop
    let seedCost = 0;
    if (minClusterDist > 16) {
      seedCost = Math.min(35, (minClusterDist - 16) * 0.75);
      if (workSmlExcess[i] > 0.35) {
        seedCost += (workSmlExcess[i] - 0.35) * 35;
      }
    } else if (workSmlExcess[i] > 0.65 && majorClusters.length === 0) {
      seedCost = (workSmlExcess[i] - 0.65) * 35;
    }

    D[i] = seedCost;
    uL[i] = L[i];
    lL[i] = L[i];
    uA[i] = sA[i];
    lA[i] = sA[i];
    uB[i] = sB[i];
    lB[i] = sB[i];
  };

  for (let x = 0; x < width; x++) {
    seedBorder(x);
    seedBorder((height - 1) * width + x);
  }
  for (let y = 1; y < height - 1; y++) {
    seedBorder(y * width);
    seedBorder(y * width + (width - 1));
  }

  const relax = (p: number, q: number, pL: number, pA: number, pB: number) => {
    if (D[q] >= D[p]) return;
    const nuL = uL[q] > pL ? uL[q] : pL;
    const nlL = lL[q] < pL ? lL[q] : pL;
    const nuA = uA[q] > pA ? uA[q] : pA;
    const nlA = lA[q] < pA ? lA[q] : pA;
    const nuB = uB[q] > pB ? uB[q] : pB;
    const nlB = lB[q] < pB ? lB[q] : pB;

    const dL = nuL - nlL;
    const dA = nuA - nlA;
    const dB = nuB - nlB;
    const cand = Math.sqrt(dL * dL + dA * dA + dB * dB);
    if (cand < D[p]) {
      D[p] = cand;
      uL[p] = nuL;
      lL[p] = nlL;
      uA[p] = nuA;
      lA[p] = nlA;
      uB[p] = nuB;
      lB[p] = nlB;
    }
  };

  for (let iter = 0; iter < 3; iter++) {
    for (let y = 1; y < height - 1; y++) {
      const row = y * width;
      const prevRow = row - width;
      for (let x = 1; x < width - 1; x++) {
        const p = row + x;
        const pL = L[p];
        const pA = sA[p];
        const pB = sB[p];
        relax(p, p - 1, pL, pA, pB);
        relax(p, prevRow + x, pL, pA, pB);
        relax(p, prevRow + x - 1, pL, pA, pB);
        relax(p, prevRow + x + 1, pL, pA, pB);
      }
    }
    for (let y = height - 2; y >= 1; y--) {
      const row = y * width;
      const nextRow = row + width;
      for (let x = width - 2; x >= 1; x--) {
        const p = row + x;
        const pL = L[p];
        const pA = sA[p];
        const pB = sB[p];
        relax(p, p + 1, pL, pA, pB);
        relax(p, nextRow + x, pL, pA, pB);
        relax(p, nextRow + x + 1, pL, pA, pB);
        relax(p, nextRow + x - 1, pL, pA, pB);
      }
    }
  }

  return D;
}

/**
 * 1D robust median filter for outlier-resistant border profiles (rejects straps, cables, or stems touching a frame edge)
 */
function medianFilter1D(src: Float32Array, radius: number): Float32Array {
  const n = src.length;
  const dst = new Float32Array(n);
  const win: number[] = [];
  for (let i = 0; i < n; i++) {
    win.length = 0;
    const lo = Math.max(0, i - radius);
    const hi = Math.min(n - 1, i + radius);
    for (let j = lo; j <= hi; j++) win.push(src[j]);
    win.sort((a, b) => a - b);
    dst[i] = win[win.length >> 1];
  }
  return dst;
}

/**
 * Transfinite Bilinear Coons-Patch Expected Background Field B_est(x, y).
 * Accurately predicts smooth uniform backdrops AND vertical/horizontal/radial studio lighting gradients
 * directly from outlier-rejected border strips, with self-calibrated confidence measured on an inner validation ring.
 */
function buildCoonsBackgroundModel(
  L: Float32Array,
  A: Float32Array,
  B: Float32Array,
  rLin: Float32Array,
  gLin: Float32Array,
  bLin: Float32Array,
  width: number,
  height: number
): CoonsBackgroundField {
  const total = width * height;
  const band = Math.max(2, Math.min(5, Math.round(Math.min(width, height) * 0.025)));
  const medRadX = Math.max(4, Math.round(width * 0.06));
  const medRadY = Math.max(4, Math.round(height * 0.06));

  const extractEdge = (ch: Float32Array) => {
    const top = new Float32Array(width);
    const bot = new Float32Array(width);
    const left = new Float32Array(height);
    const right = new Float32Array(height);

    for (let x = 0; x < width; x++) {
      let sT = 0;
      let sB = 0;
      for (let b = 0; b < band; b++) {
        sT += ch[b * width + x];
        sB += ch[(height - 1 - b) * width + x];
      }
      top[x] = sT / band;
      bot[x] = sB / band;
    }

    for (let y = 0; y < height; y++) {
      const row = y * width;
      let sL = 0;
      let sR = 0;
      for (let b = 0; b < band; b++) {
        sL += ch[row + b];
        sR += ch[row + (width - 1 - b)];
      }
      left[y] = sL / band;
      right[y] = sR / band;
    }
    return { top, bot, left, right };
  };

  const eL = extractEdge(L);
  const eA = extractEdge(A);
  const eB = extractEdge(B);
  const eR = extractEdge(rLin);
  const eG = extractEdge(gLin);
  const eBl = extractEdge(bLin);

  // Robust Border-Intrusion Rejection & Linear Bridging:
  // If a foreground arm, camera strap, or stem touches a clean studio edge (deviating > 14 ΔE from
  // the edge's clean endpoint linear trend), bridge smoothly across the intrusion in all 6 channels
  // so Coons never projects a false streak across the studio backdrop!
  const cleanEdge = (
    cL: Float32Array,
    cA: Float32Array,
    cB: Float32Array,
    cR: Float32Array,
    cG: Float32Array,
    cBl: Float32Array,
    medRad: number
  ) => {
    const n = cL.length;
    const endSpan = Math.max(4, Math.floor(n * 0.12));
    const headL: number[] = [];
    const headA: number[] = [];
    const headB: number[] = [];
    const tailL: number[] = [];
    const tailA: number[] = [];
    const tailB: number[] = [];
    for (let i = 0; i < endSpan; i++) {
      headL.push(cL[i]);
      headA.push(cA[i]);
      headB.push(cB[i]);
      const j = n - 1 - i;
      tailL.push(cL[j]);
      tailA.push(cA[j]);
      tailB.push(cB[j]);
    }
    const hL = percentile(headL, 50);
    const hA = percentile(headA, 50);
    const hB = percentile(headB, 50);
    const tL = percentile(tailL, 50);
    const tA = percentile(tailA, 50);
    const tB = percentile(tailB, 50);

    const devs = new Float32Array(n);
    const devArr: number[] = [];
    const invN = 1 / Math.max(1, n - 1);
    for (let i = 0; i < n; i++) {
      const t = i * invN;
      const rL = hL + (tL - hL) * t;
      const rA = hA + (tA - hA) * t;
      const rB = hB + (tB - hB) * t;
      const d = Math.hypot(cL[i] - rL, (cA[i] - rA) * 1.4, (cB[i] - rB) * 1.4);
      devs[i] = d;
      devArr.push(d);
    }

    const medDev = percentile(devArr, 50);
    if (medDev <= 9.0) {
      const thresh = Math.max(13.5, medDev * 2.5);
      const isOut = new Uint8Array(n);
      let outCnt = 0;
      for (let i = 0; i < n; i++) {
        if (devs[i] > thresh) {
          isOut[i] = 1;
          outCnt++;
        }
      }
      if (outCnt > 0 && outCnt < n * 0.45) {
        // Dilate intrusion mask by 2px so transition anti-aliasing doesn't bleed into the bridge
        const mask = new Uint8Array(isOut);
        for (let i = 0; i < n; i++) {
          if (isOut[i] === 1) {
            if (i > 0) mask[i - 1] = 1;
            if (i > 1) mask[i - 2] = 1;
            if (i + 1 < n) mask[i + 1] = 1;
            if (i + 2 < n) mask[i + 2] = 1;
          }
        }
        const chans = [cL, cA, cB, cR, cG, cBl];
        let i = 0;
        while (i < n) {
          if (mask[i] === 0) {
            i++;
            continue;
          }
          const start = i;
          while (i < n && mask[i] === 1) i++;
          const end = i - 1;
          const prev = start > 0 ? start - 1 : -1;
          const next = end + 1 < n ? end + 1 : -1;
          for (let chIdx = 0; chIdx < chans.length; chIdx++) {
            const arr = chans[chIdx];
            if (prev >= 0 && next >= 0) {
              const v0 = arr[prev];
              const v1 = arr[next];
              const span = next - prev;
              for (let k = start; k <= end; k++) {
                arr[k] = v0 + ((v1 - v0) * (k - prev)) / span;
              }
            } else if (prev >= 0) {
              const v0 = arr[prev];
              for (let k = start; k <= end; k++) arr[k] = v0;
            } else if (next >= 0) {
              const v1 = arr[next];
              for (let k = start; k <= end; k++) arr[k] = v1;
            }
          }
        }
      }
    }

    return {
      L: medianFilter1D(cL, medRad),
      A: medianFilter1D(cA, medRad),
      B: medianFilter1D(cB, medRad),
      R: medianFilter1D(cR, medRad),
      G: medianFilter1D(cG, medRad),
      Bl: medianFilter1D(cBl, medRad),
    };
  };

  const cTop = cleanEdge(eL.top, eA.top, eB.top, eR.top, eG.top, eBl.top, medRadX);
  const cBot = cleanEdge(eL.bot, eA.bot, eB.bot, eR.bot, eG.bot, eBl.bot, medRadX);
  const cLeft = cleanEdge(eL.left, eA.left, eB.left, eR.left, eG.left, eBl.left, medRadY);
  const cRight = cleanEdge(eL.right, eA.right, eB.right, eR.right, eG.right, eBl.right, medRadY);

  const evalCoons = (
    top: Float32Array,
    bot: Float32Array,
    left: Float32Array,
    right: Float32Array
  ): Float32Array => {
    const c00 = 0.5 * (top[0] + left[0]);
    const c10 = 0.5 * (top[width - 1] + right[0]);
    const c01 = 0.5 * (bot[0] + left[height - 1]);
    const c11 = 0.5 * (bot[width - 1] + right[height - 1]);

    const invW = 1 / Math.max(1, width - 1);
    const invH = 1 / Math.max(1, height - 1);
    const out = new Float32Array(total);

    for (let y = 0; y < height; y++) {
      const v = y * invH;
      const omv = 1 - v;
      const lY = left[y];
      const rY = right[y];
      const row = y * width;
      for (let x = 0; x < width; x++) {
        const u = x * invW;
        const omu = 1 - u;
        const bilinear = c00 * omu * omv + c10 * u * omv + c01 * omu * v + c11 * u * v;
        out[row + x] = omu * lY + u * rY + omv * top[x] + v * bot[x] - bilinear;
      }
    }
    return out;
  };

  const bgL = evalCoons(cTop.L, cBot.L, cLeft.L, cRight.L);
  const bgA = evalCoons(cTop.A, cBot.A, cLeft.A, cRight.A);
  const bgB = evalCoons(cTop.B, cBot.B, cLeft.B, cRight.B);
  const bgRLin = evalCoons(cTop.R, cBot.R, cLeft.R, cRight.R);
  const bgGLin = evalCoons(cTop.G, cBot.G, cLeft.G, cRight.G);
  const bgBLin = evalCoons(cTop.Bl, cBot.Bl, cLeft.Bl, cRight.Bl);

  // Measure Coons self-consistency on an inner validation ring (5% inset from frame edges)
  const insetX = Math.max(3, Math.round(width * 0.05));
  const insetY = Math.max(3, Math.round(height * 0.05));
  const residuals: number[] = [];
  const pushRes = (i: number) => {
    const dE = Math.hypot(L[i] - bgL[i], (A[i] - bgA[i]) * 1.3, (B[i] - bgB[i]) * 1.3);
    residuals.push(dE);
  };
  for (let x = insetX; x < width - insetX; x++) {
    pushRes(insetY * width + x);
    pushRes((height - 1 - insetY) * width + x);
  }
  for (let y = insetY; y < height - insetY; y++) {
    pushRes(y * width + insetX);
    pushRes(y * width + (width - 1 - insetX));
  }

  // Border Coherence Check: true studio sweeps (uniform, colored, or dark-to-light vertical gradients)
  // have coherent left-vs-right symmetry and low horizontal/chromatic discontinuities along the frame edges.
  // Cluttered multi-surface desks (paper + wood + bokeh clutter) fail border coherence decisively!
  const lrDiffs: number[] = [];
  for (let y = insetY; y < height - insetY; y++) {
    const lIdx = y * width + Math.min(2, width - 1);
    const rIdx = y * width + Math.max(0, width - 3);
    lrDiffs.push(Math.hypot(L[lIdx] - L[rIdx], (A[lIdx] - A[rIdx]) * 1.4, (B[lIdx] - B[rIdx]) * 1.4));
  }
  const medLR = percentile(lrDiffs, 50);

  const topLList: number[] = [];
  const botLList: number[] = [];
  const borderAList: number[] = [];
  const borderBList: number[] = [];
  const topRowIdx = Math.min(2, height - 1) * width;
  const botRowIdx = Math.max(0, height - 3) * width;
  for (let x = insetX; x < width - insetX; x++) {
    topLList.push(L[topRowIdx + x]);
    botLList.push(L[botRowIdx + x]);
    borderAList.push(A[topRowIdx + x], A[botRowIdx + x]);
    borderBList.push(B[topRowIdx + x], B[botRowIdx + x]);
  }
  const span8515 = (arr: number[]) => percentile(arr, 85) - percentile(arr, 15);
  const topSpan = span8515(topLList);
  const botSpan = span8515(botLList);
  const chromaSpan = Math.max(span8515(borderAList), span8515(borderBList));

  const p65Err = percentile(residuals, 65);
  const p80Err = percentile(residuals, 80);
  const conf65 = Math.max(0, Math.min(1, 1 - (p65Err - 2.5) / 10.5));
  const conf80 = Math.max(0, Math.min(1, 1 - (p80Err - 5.0) / 16.0));
  const ringConf = conf65 * 0.65 + conf80 * 0.35;

  const lrConf = Math.max(0, Math.min(1, 1 - (medLR - 15.0) / 14.0));
  const horizConf = Math.max(0, Math.min(1, 1 - (Math.max(topSpan, botSpan) - 22.0) / 16.0));
  const chromaConf = Math.max(0, Math.min(1, 1 - (chromaSpan - 7.5) / 7.5));
  const borderCoherence = Math.min(lrConf, horizConf, chromaConf);
  const confidence = ringConf * borderCoherence;

  // Detect true studio luminance gradient (e.g. dark-to-light museum sweep)
  const topMidL = bgL[Math.floor(width * 0.5)];
  const botMidL = bgL[(height - 1) * width + Math.floor(width * 0.5)];
  const leftMidL = bgL[Math.floor(height * 0.5) * width];
  const rightMidL = bgL[Math.floor(height * 0.5) * width + (width - 1)];
  const gradSpan = Math.max(Math.abs(topMidL - botMidL), Math.abs(leftMidL - rightMidL));
  const isStudioGradient = confidence >= 0.55 && gradSpan >= 16 && chromaSpan <= 5.5;

  return { bgL, bgA, bgB, bgRLin, bgGLin, bgBLin, confidence, isStudioGradient };
}

/**
 * Focus-Barrier Geodesic Distance from image borders (fast raster-scan approximation).
 * Crossing heavily defocused bokeh clutter (cardboard, out-of-focus cables, tiles, paper shadows)
 * costs almost 0, while crossing sharp in-focus product contours accumulates a high geodesic wall!
 */
function computeFocusBarrierGeodesic(
  workSmlExcess: Float32Array,
  width: number,
  height: number
): Float32Array {
  const total = width * height;
  const G = new Float32Array(total).fill(1e6);

  // Per-pixel wall cost: nonlinearly emphasizes genuine sharp edges above background grain floor
  const cost = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    const s = workSmlExcess[i];
    cost[i] = s > 0.14 ? (s - 0.14) * (s - 0.14) * 3.8 : 0.002;
  }

  for (let x = 0; x < width; x++) {
    G[x] = cost[x];
    G[(height - 1) * width + x] = cost[(height - 1) * width + x];
  }
  for (let y = 1; y < height - 1; y++) {
    G[y * width] = cost[y * width];
    G[y * width + (width - 1)] = cost[y * width + (width - 1)];
  }

  const diagW = Math.SQRT2;
  for (let iter = 0; iter < 4; iter++) {
    for (let y = 1; y < height - 1; y++) {
      const row = y * width;
      const prevRow = row - width;
      for (let x = 1; x < width - 1; x++) {
        const p = row + x;
        const cp = cost[p];
        let best = G[p];
        let c = G[p - 1] + cp;
        if (c < best) best = c;
        c = G[prevRow + x] + cp;
        if (c < best) best = c;
        c = G[prevRow + x - 1] + cp * diagW;
        if (c < best) best = c;
        c = G[prevRow + x + 1] + cp * diagW;
        if (c < best) best = c;
        G[p] = best;
      }
    }
    for (let y = height - 2; y >= 1; y--) {
      const row = y * width;
      const nextRow = row + width;
      for (let x = width - 2; x >= 1; x--) {
        const p = row + x;
        const cp = cost[p];
        let best = G[p];
        let c = G[p + 1] + cp;
        if (c < best) best = c;
        c = G[nextRow + x] + cp;
        if (c < best) best = c;
        c = G[nextRow + x + 1] + cp * diagW;
        if (c < best) best = c;
        c = G[nextRow + x - 1] + cp * diagW;
        if (c < best) best = c;
        G[p] = best;
      }
    }
  }

  // Normalize softly to [0, 1]
  for (let i = 0; i < total; i++) {
    G[i] = Math.min(1, G[i] / (G[i] + 0.35));
  }
  return G;
}

/**
 * Strict, uncontaminated border-connected white/neutral paper detector.
 * Uses background-calibrated SML excess so paper grain does not block paper detection.
 */
function detectBorderConnectedPaper(
  L: Float32Array,
  A: Float32Array,
  B: Float32Array,
  workSmlExcess: Float32Array,
  width: number,
  height: number
): { paperMask: Uint8Array; paperCount: number } {
  const total = width * height;
  const paperMask = new Uint8Array(total);

  const bL: number[] = [];
  const bA: number[] = [];
  const bB: number[] = [];
  const borderCandidates: number[] = [];
  const band = Math.max(2, Math.min(5, Math.round(Math.min(width, height) * 0.025)));

  const inspectBorder = (i: number) => {
    const chroma = Math.hypot(A[i], B[i]);
    if (L[i] >= 68 && chroma <= 13 && workSmlExcess[i] < 0.24) {
      bL.push(L[i]);
      bA.push(A[i]);
      bB.push(B[i]);
      borderCandidates.push(i);
    }
  };

  for (let y = 0; y < band; y++) {
    const topRow = y * width;
    const botRow = (height - 1 - y) * width;
    for (let x = 0; x < width; x++) {
      inspectBorder(topRow + x);
      inspectBorder(botRow + x);
    }
  }
  for (let y = band; y < height - band; y++) {
    const row = y * width;
    for (let x = 0; x < band; x++) {
      inspectBorder(row + x);
      inspectBorder(row + width - 1 - x);
    }
  }

  // Require at least 18% of border band to be bright neutral paper (prevents tiny specular bokeh glare false-positives!)
  const totalBorderPx = 2 * band * (width + height - 2 * band);
  if (bL.length < Math.max(24, totalBorderPx * 0.18)) {
    return { paperMask, paperCount: 0 };
  }

  const pL = percentile(bL, 65);
  const pA = percentile(bA, 50);
  const pB = percentile(bB, 50);

  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  for (let k = 0; k < borderCandidates.length; k++) {
    const idx = borderCandidates[k];
    if (L[idx] >= pL - 12 && Math.hypot(A[idx] - pA, B[idx] - pB) <= 7.5 && paperMask[idx] === 0) {
      paperMask[idx] = 1;
      queue[tail++] = idx;
    }
  }

  const minPaperL = Math.max(58, pL - 22);
  while (head < tail) {
    const cur = queue[head++];
    const cx = cur % width;
    const cy = (cur - cx) / width;
    const cL = L[cur];
    const cA = A[cur];
    const cB = B[cur];

    const tryGrow = (ni: number) => {
      if (paperMask[ni] === 1) return;
      if (L[ni] < minPaperL || workSmlExcess[ni] > 0.22) return;
      const stepDiff = Math.hypot(L[ni] - cL, (A[ni] - cA) * 1.4, (B[ni] - cB) * 1.4);
      if (stepDiff > 6.5) return;
      if (Math.hypot(A[ni] - pA, B[ni] - pB) > 9.5) return;
      paperMask[ni] = 1;
      queue[tail++] = ni;
    };

    if (cx > 0) tryGrow(cur - 1);
    if (cx + 1 < width) tryGrow(cur + 1);
    if (cy > 0) tryGrow(cur - width);
    if (cy + 1 < height) tryGrow(cur + width);
  }

  return { paperMask, paperCount: tail };
}

function computePaperStats(
  L: Float32Array,
  A: Float32Array,
  B: Float32Array,
  paperMask: Uint8Array
): PaperStats {
  const sL: number[] = [];
  const sA: number[] = [];
  const sB: number[] = [];
  const step = Math.max(1, Math.floor(Math.sqrt(L.length / 5000)));

  for (let i = 0; i < L.length; i += step) {
    if (paperMask[i] === 1) {
      sL.push(L[i]);
      sA.push(A[i]);
      sB.push(B[i]);
    }
  }

  if (sL.length < 30) {
    return { hasPaper: false, lMed: 90, aMed: 0, bMed: 0, lMad: 3.0, aMad: 1.5, bMad: 1.5 };
  }

  const mL = computeMedianAndMad(sL, 1.0);
  const mA = computeMedianAndMad(sA, 0.8);
  const mB = computeMedianAndMad(sB, 0.8);

  return {
    hasPaper: true,
    lMed: mL.median,
    aMed: mA.median,
    bMed: mB.median,
    lMad: mL.mad,
    aMad: mA.mad,
    bMad: mB.mad,
  };
}

function profileBorderBackground(
  L: Float32Array,
  A: Float32Array,
  B: Float32Array,
  workSmlExcess: Float32Array,
  width: number,
  height: number
): BgCluster[] {
  const band = Math.max(2, Math.min(5, Math.round(Math.min(width, height) * 0.025)));

  // Evaluate per-edge uniformity & sharpness: if at least one edge is an ultra-clean studio backdrop
  // (stdL < 4.5, meanSml < 0.05), any opposite/adjacent edge covered by sharp textured foreground
  // (stdL > 16 && meanSml > 0.22, e.g. food flatlays/portraits touching the frame) is excluded!
  // Out-of-focus desk/bokeh borders have meanSml <= 0.04 and are NEVER excluded.
  const evalEdgeCleanliness = (idxs: number[]) => {
    let sL = 0;
    let sSml = 0;
    for (let k = 0; k < idxs.length; k++) {
      sL += L[idxs[k]];
      sSml += workSmlExcess[idxs[k]];
    }
    const n = Math.max(1, idxs.length);
    const meanL = sL / n;
    let varL = 0;
    for (let k = 0; k < idxs.length; k++) {
      const d = L[idxs[k]] - meanL;
      varL += d * d;
    }
    return { stdL: Math.sqrt(varL / n), meanSml: sSml / n };
  };

  const topIdxs: number[] = [];
  const botIdxs: number[] = [];
  const leftIdxs: number[] = [];
  const rightIdxs: number[] = [];
  for (let x = 0; x < width; x++) {
    topIdxs.push(x);
    botIdxs.push((height - 1) * width + x);
  }
  for (let y = 0; y < height; y++) {
    leftIdxs.push(y * width);
    rightIdxs.push(y * width + (width - 1));
  }
  const eStats = [
    evalEdgeCleanliness(topIdxs),
    evalEdgeCleanliness(botIdxs),
    evalEdgeCleanliness(leftIdxs),
    evalEdgeCleanliness(rightIdxs),
  ];
  const hasUltraCleanEdge = eStats.some((e) => e.stdL < 4.5 && e.meanSml < 0.05);
  const skipEdge = eStats.map((e) => hasUltraCleanEdge && e.stdL > 16.0 && e.meanSml > 0.20);

  const allL: number[] = [];
  const allA: number[] = [];
  const allB: number[] = [];
  const allSml: number[] = [];
  let smoothBorderCount = 0;

  const pushSample = (x: number, y: number) => {
    const i = y * width + x;
    const s = workSmlExcess[i];
    allL.push(L[i]);
    allA.push(A[i]);
    allB.push(B[i]);
    allSml.push(s);
    if (s < 0.08) smoothBorderCount++;
  };

  for (let y = 0; y < band; y++) {
    for (let x = 0; x < width; x++) {
      if (!skipEdge[0]) pushSample(x, y);
      if (!skipEdge[1]) pushSample(x, height - 1 - y);
    }
  }
  for (let y = band; y < height - band; y++) {
    for (let x = 0; x < band; x++) {
      if (!skipEdge[2]) pushSample(x, y);
      if (!skipEdge[3]) pushSample(width - 1 - x, y);
    }
  }

  // When a clean smooth backdrop covers >= 22% of the border, exclude sharp in-focus foreground
  // intrusions touching the frame (e.g. cropped food, portraits, stems, flowers) from BG clustering!
  // Out-of-focus desk/bokeh borders always have smlEx < 0.08 and remain 100% included.
  const hasSmoothBackdropEdge = allL.length > 0 && smoothBorderCount / allL.length >= 0.22;
  const samplesL: number[] = [];
  const samplesA: number[] = [];
  const samplesB: number[] = [];
  if (hasSmoothBackdropEdge) {
    for (let i = 0; i < allL.length; i++) {
      if (allSml[i] <= 0.22) {
        samplesL.push(allL[i]);
        samplesA.push(allA[i]);
        samplesB.push(allB[i]);
      }
    }
  }
  if (samplesL.length < 24) {
    samplesL.length = 0;
    samplesA.length = 0;
    samplesB.length = 0;
    for (let i = 0; i < allL.length; i++) {
      samplesL.push(allL[i]);
      samplesA.push(allA[i]);
      samplesB.push(allB[i]);
    }
  }

  const n = samplesL.length;
  if (n === 0) return [{ l: 92, a: 0, b: 0, chroma: 0, weight: 1, isNeutralPaper: true }];

  const K = 5;
  const cL = new Float32Array(K);
  const cA = new Float32Array(K);
  const cB = new Float32Array(K);

  let firstIdx = 0;
  let bestBright = -1e9;
  for (let i = 0; i < n; i++) {
    const score = samplesL[i] - Math.hypot(samplesA[i], samplesB[i]) * 0.5;
    if (score > bestBright) {
      bestBright = score;
      firstIdx = i;
    }
  }
  cL[0] = samplesL[firstIdx];
  cA[0] = samplesA[firstIdx];
  cB[0] = samplesB[firstIdx];

  const minDistSq = new Float32Array(n).fill(Infinity);
  for (let k = 1; k < K; k++) {
    let farthestIdx = 0;
    let maxD = -1;
    for (let i = 0; i < n; i++) {
      const dL = samplesL[i] - cL[k - 1];
      const dA = samplesA[i] - cA[k - 1];
      const dB = samplesB[i] - cB[k - 1];
      const d2 = dL * dL + dA * dA + dB * dB;
      if (d2 < minDistSq[i]) minDistSq[i] = d2;
      if (minDistSq[i] > maxD) {
        maxD = minDistSq[i];
        farthestIdx = i;
      }
    }
    cL[k] = samplesL[farthestIdx];
    cA[k] = samplesA[farthestIdx];
    cB[k] = samplesB[farthestIdx];
  }

  const sumL = new Float64Array(K);
  const sumA = new Float64Array(K);
  const sumB = new Float64Array(K);
  const counts = new Int32Array(K);

  for (let iter = 0; iter < 6; iter++) {
    sumL.fill(0);
    sumA.fill(0);
    sumB.fill(0);
    counts.fill(0);

    for (let i = 0; i < n; i++) {
      let bestK = 0;
      let bestD = Infinity;
      const sl = samplesL[i];
      const sa = samplesA[i];
      const sb = samplesB[i];
      for (let k = 0; k < K; k++) {
        const dL = sl - cL[k];
        const dA = sa - cA[k];
        const dB = sb - cB[k];
        const d2 = dL * dL + dA * dA + dB * dB;
        if (d2 < bestD) {
          bestD = d2;
          bestK = k;
        }
      }
      sumL[bestK] += sl;
      sumA[bestK] += sa;
      sumB[bestK] += sb;
      counts[bestK]++;
    }

    for (let k = 0; k < K; k++) {
      if (counts[k] > 0) {
        cL[k] = sumL[k] / counts[k];
        cA[k] = sumA[k] / counts[k];
        cB[k] = sumB[k] / counts[k];
      }
    }
  }

  const clusters: BgCluster[] = [];
  for (let k = 0; k < K; k++) {
    const weight = counts[k] / n;
    if (weight < 0.02) continue;
    const chroma = Math.hypot(cA[k], cB[k]);
    clusters.push({
      l: cL[k],
      a: cA[k],
      b: cB[k],
      chroma,
      weight,
      isNeutralPaper: cL[k] >= 62 && chroma <= 12,
    });
  }
  return clusters.sort((a, b) => b.weight - a.weight);
}

/**
 * Builds the deterministic multi-scale PDI cache once per image:
 * 1. Full-res BT.601 guidance luminance + area-averaged working grid (max 240px)
 * 2. Nayar's Sum-Modified-Laplacian (SML, TPAMI 1994) + Adaptive Background Noise Floor Calibration
 * 3. Border Background Clustering & Coons-Patch Expected Backdrop Field (uniform & studio gradient)
 * 4. Strict border-connected paper calibration + Universal Clamped Flat-Fielding in Linear sRGB
 * 5. Color-Consistent Minimum Barrier Distance (MBD, Zhang et al. ICCV 2015) in CIELAB
 */
export function buildLabCache(rgba: Uint8ClampedArray, width: number, height: number): LabImageCache {
  const total = width * height;
  const guideGray = new Float32Array(total);

  // Target working grid max dimension = 240px (fast exact Graph-Cut + noise suppression; full-res Color Guided Filter recovers 100% sharpness)
  const maxDim = Math.max(width, height);
  const scale = maxDim > 240 ? 240 / maxDim : 1;
  const workWidth = Math.max(32, Math.round(width * scale));
  const workHeight = Math.max(32, Math.round(height * scale));
  const wTotal = workWidth * workHeight;

  const wSumR = new Float32Array(wTotal);
  const wSumG = new Float32Array(wTotal);
  const wSumB = new Float32Array(wTotal);
  const wCnt = new Float32Array(wTotal);

  const sxRatio = workWidth / width;
  const syRatio = workHeight / height;

  // Pass 1: Full-res guideGray + area-averaged working grid RGB
  for (let y = 0; y < height; y++) {
    const row = y * width;
    const wy = Math.min(workHeight - 1, Math.floor(y * syRatio));
    const wRow = wy * workWidth;
    for (let x = 0; x < width; x++) {
      const i = row + x;
      const idx = i * 4;
      const r = rgba[idx];
      const g = rgba[idx + 1];
      const b = rgba[idx + 2];
      guideGray[i] = (0.299 * r + 0.587 * g + 0.114 * b) / 255;

      const wi = wRow + Math.min(workWidth - 1, Math.floor(x * sxRatio));
      wSumR[wi] += r;
      wSumG[wi] += g;
      wSumB[wi] += b;
      wCnt[wi] += 1;
    }
  }

  // Pass 2: Nayar's Sum-Modified-Laplacian (SML) at true 1-pixel full resolution
  const wSmlAcc = new Float32Array(wTotal);
  const wSmlMax = new Float32Array(wTotal);
  const wSmlCnt = new Float32Array(wTotal);
  const stepF = maxDim >= 1200 ? 2 : 1;

  for (let y = 1; y < height - 1; y += stepF) {
    const row = y * width;
    const prevRow = row - width;
    const nextRow = row + width;
    const wy = Math.min(workHeight - 1, Math.floor(y * syRatio));
    const wRow = wy * workWidth;

    for (let x = 1; x < width - 1; x += stepF) {
      const i = row + x;
      const c2 = 2 * guideGray[i];
      const mlX = Math.abs(c2 - guideGray[i - 1] - guideGray[i + 1]);
      const mlY = Math.abs(c2 - guideGray[prevRow + x] - guideGray[nextRow + x]);
      const ml = Math.max(0, mlX + mlY - 0.012);

      const wi = wRow + Math.min(workWidth - 1, Math.floor(x * sxRatio));
      wSmlAcc[wi] += ml;
      if (ml > wSmlMax[wi]) wSmlMax[wi] = ml;
      wSmlCnt[wi] += 1;
    }
  }

  const workSmlRaw = new Float32Array(wTotal);
  for (let i = 0; i < wTotal; i++) {
    const meanMl = wSmlCnt[i] > 0 ? wSmlAcc[i] / wSmlCnt[i] : 0;
    const combined = meanMl * 14.0 + wSmlMax[i] * 2.2;
    workSmlRaw[i] = Math.min(1, combined / (combined + 0.32));
  }

  // Calibrate adaptive background grain/noise SML floor from border pixels (prevents paper/film grain from blocking shadow suppression!)
  const borderSmlSamples: number[] = [];
  const sBand = Math.max(2, Math.min(5, Math.round(Math.min(workWidth, workHeight) * 0.025)));
  for (let y = 0; y < sBand; y++) {
    const rT = y * workWidth;
    const rB = (workHeight - 1 - y) * workWidth;
    for (let x = 0; x < workWidth; x++) {
      borderSmlSamples.push(workSmlRaw[rT + x], workSmlRaw[rB + x]);
    }
  }
  for (let y = sBand; y < workHeight - sBand; y++) {
    const r = y * workWidth;
    for (let x = 0; x < sBand; x++) {
      borderSmlSamples.push(workSmlRaw[r + x], workSmlRaw[r + workWidth - 1 - x]);
    }
  }
  // Cap calibrated noise floor at 0.45 so genuinely textured foregrounds still stand out cleanly
  const bgSmlNoise = Math.min(0.45, Math.max(0.02, percentile(borderSmlSamples, 60)));
  const invSmlSpan = 1 / Math.max(0.25, 1 - bgSmlNoise * 0.85);
  const workSmlExcess = new Float32Array(wTotal);
  for (let i = 0; i < wTotal; i++) {
    const ex = (workSmlRaw[i] - bgSmlNoise * 0.85) * invSmlSpan;
    workSmlExcess[i] = ex < 0 ? 0 : ex > 1 ? 1 : ex;
  }

  const workFocus = boxMeanFloat(workSmlRaw, workWidth, workHeight, 2);
  const workFocusExcess = boxMeanFloat(workSmlExcess, workWidth, workHeight, 2);
  const workFocusGeo = computeFocusBarrierGeodesic(workSmlExcess, workWidth, workHeight);

  // Pass 3: Convert working RGB -> Linear RGB & Raw CIELAB
  const wRLin = new Float32Array(wTotal);
  const wGLin = new Float32Array(wTotal);
  const wBLin = new Float32Array(wTotal);
  const rawL = new Float32Array(wTotal);
  const rawA = new Float32Array(wTotal);
  const rawB = new Float32Array(wTotal);

  for (let i = 0; i < wTotal; i++) {
    const inv = 1 / Math.max(1, wCnt[i]);
    const r = Math.min(255, Math.max(0, Math.round(wSumR[i] * inv)));
    const g = Math.min(255, Math.max(0, Math.round(wSumG[i] * inv)));
    const b = Math.min(255, Math.max(0, Math.round(wSumB[i] * inv)));

    const rl = SRGB_TO_LINEAR[r];
    const gl = SRGB_TO_LINEAR[g];
    const bl = SRGB_TO_LINEAR[b];
    wRLin[i] = rl;
    wGLin[i] = gl;
    wBLin[i] = bl;

    const [l, a, bv] = linearRgbToLab(rl, gl, bl);
    rawL[i] = l;
    rawA[i] = a;
    rawB[i] = bv;
  }

  // Pass 4: Strict Uncontaminated Border-Connected Paper Mask + Border Clusters + Coons Backdrop Model
  const { paperMask: workPaperMask, paperCount } = detectBorderConnectedPaper(
    rawL,
    rawA,
    rawB,
    workSmlExcess,
    workWidth,
    workHeight
  );

  const rawPaperStats = computePaperStats(rawL, rawA, rawB, workPaperMask);
  const rawClusters = profileBorderBackground(
    rawL,
    rawA,
    rawB,
    workSmlExcess,
    workWidth,
    workHeight
  );
  const rawCoons = buildCoonsBackgroundModel(
    rawL,
    rawA,
    rawB,
    wRLin,
    wGLin,
    wBLin,
    workWidth,
    workHeight
  );
  const rawMbd = computeMinimumBarrierDistance(
    rawL,
    rawA,
    rawB,
    workSmlExcess,
    rawClusters,
    workWidth,
    workHeight
  );

  const rawField: PhotometricField = {
    L: rawL,
    A: rawA,
    B: rawB,
    rLin: wRLin,
    gLin: wGLin,
    bLin: wBLin,
    mbd: rawMbd,
    paperStats: rawPaperStats,
    borderClusters: rawClusters,
    coons: rawCoons,
  };

  // Pass 5: Universal Clamped Normalized-Convolution Flat-Fielding in Linear sRGB
  // - On neutral paper (non-gradient), flattens uneven paper lighting toward ALVO_PAPEL
  // - On studio luminance gradients (e.g. dark-to-light museum sweeps), preserves natural gradient for Coons predictor!
  const flatL = new Float32Array(wTotal);
  const flatA = new Float32Array(wTotal);
  const flatB = new Float32Array(wTotal);
  const flatRLin = new Float32Array(wTotal);
  const flatGLin = new Float32Array(wTotal);
  const flatBLin = new Float32Array(wTotal);

  if (paperCount > wTotal * 0.08 && !rawCoons.isStudioGradient) {
    const peso = new Float32Array(wTotal);
    const numR = new Float32Array(wTotal);
    const numG = new Float32Array(wTotal);
    const numB = new Float32Array(wTotal);
    const medRList: number[] = [];
    const medGList: number[] = [];
    const medBList: number[] = [];

    for (let i = 0; i < wTotal; i++) {
      if (workPaperMask[i] === 1) {
        peso[i] = 1;
        numR[i] = wRLin[i];
        numG[i] = wGLin[i];
        numB[i] = wBLin[i];
        if ((i & 3) === 0) {
          medRList.push(wRLin[i]);
          medGList.push(wGLin[i]);
          medBList.push(wBLin[i]);
        }
      }
    }

    const medR = Math.max(0.15, percentile(medRList, 50) || 0.72);
    const medG = Math.max(0.15, percentile(medGList, 50) || 0.72);
    const medB = Math.max(0.15, percentile(medBList, 50) || 0.72);

    const sigma = Math.max(9, Math.round(Math.max(workWidth, workHeight) * 0.065));
    const denBlur = approxGaussianFloat(peso, workWidth, workHeight, sigma);
    const rBlur = approxGaussianFloat(numR, workWidth, workHeight, sigma);
    const gBlur = approxGaussianFloat(numG, workWidth, workHeight, sigma);
    const bBlur = approxGaussianFloat(numB, workWidth, workHeight, sigma);

    for (let i = 0; i < wTotal; i++) {
      const d = denBlur[i];
      let bgR = medR;
      let bgG = medG;
      let bgB = medB;
      if (d > 1e-3) {
        const conf = Math.min(1, d * 4.5);
        bgR = (rBlur[i] / d) * conf + medR * (1 - conf);
        bgG = (gBlur[i] / d) * conf + medG * (1 - conf);
        bgB = (bBlur[i] / d) * conf + medB * (1 - conf);
      }

      const gainR = Math.max(0.78, Math.min(1.36, ALVO_PAPEL / Math.max(0.1, bgR)));
      const gainG = Math.max(0.78, Math.min(1.36, ALVO_PAPEL / Math.max(0.1, bgG)));
      const gainB = Math.max(0.78, Math.min(1.36, ALVO_PAPEL / Math.max(0.1, bgB)));

      const rc = Math.min(1, wRLin[i] * gainR);
      const gc = Math.min(1, wGLin[i] * gainG);
      const bc = Math.min(1, wBLin[i] * gainB);

      flatRLin[i] = rc;
      flatGLin[i] = gc;
      flatBLin[i] = bc;

      const [l, a, bv] = linearRgbToLab(rc, gc, bc);
      flatL[i] = l;
      flatA[i] = a;
      flatB[i] = bv;
    }
  } else {
    flatL.set(rawL);
    flatA.set(rawA);
    flatB.set(rawB);
    flatRLin.set(wRLin);
    flatGLin.set(wGLin);
    flatBLin.set(wBLin);
  }

  const flatPaperStats = computePaperStats(flatL, flatA, flatB, workPaperMask);
  const flatClusters = profileBorderBackground(
    flatL,
    flatA,
    flatB,
    workSmlExcess,
    workWidth,
    workHeight
  );
  const flatCoons =
    paperCount > wTotal * 0.08 && !rawCoons.isStudioGradient
      ? buildCoonsBackgroundModel(
          flatL,
          flatA,
          flatB,
          flatRLin,
          flatGLin,
          flatBLin,
          workWidth,
          workHeight
        )
      : rawCoons;
  const flatMbd = computeMinimumBarrierDistance(
    flatL,
    flatA,
    flatB,
    workSmlExcess,
    flatClusters,
    workWidth,
    workHeight
  );

  const flatField: PhotometricField = {
    L: flatL,
    A: flatA,
    B: flatB,
    rLin: flatRLin,
    gLin: flatGLin,
    bLin: flatBLin,
    mbd: flatMbd,
    paperStats: flatPaperStats,
    borderClusters: flatClusters,
    coons: flatCoons,
  };

  return {
    width,
    height,
    rgba,
    guideGray,
    workWidth,
    workHeight,
    workSmlRaw,
    workSmlExcess,
    bgSmlNoise,
    workFocus,
    workFocusExcess,
    workFocusGeo,
    workPaperMask,
    rawField,
    flatField,
  };
}

interface DiagonalGmmComponent {
  muL: number;
  muA: number;
  muB: number;
  invVarL: number;
  invVarA: number;
  invVarB: number;
  logNorm: number;
}

function fitLabGmm(
  L: Float32Array,
  A: Float32Array,
  B: Float32Array,
  indices: Int32Array,
  count: number,
  K: number
): DiagonalGmmComponent[] {
  if (count < 16) return [];

  const maxSamples = 2000;
  const stride = Math.max(1, Math.floor(count / maxSamples));
  const n = Math.ceil(count / stride);
  const sL = new Float32Array(n);
  const sA = new Float32Array(n);
  const sB = new Float32Array(n);

  let ptr = 0;
  for (let i = 0; i < count && ptr < n; i += stride) {
    const idx = indices[i];
    sL[ptr] = L[idx];
    sA[ptr] = A[idx];
    sB[ptr] = B[idx];
    ptr++;
  }
  const actualN = ptr;
  const actualK = Math.min(K, Math.max(1, Math.floor(actualN / 12)));

  const cL = new Float32Array(actualK);
  const cA = new Float32Array(actualK);
  const cB = new Float32Array(actualK);

  cL[0] = sL[actualN >> 1];
  cA[0] = sA[actualN >> 1];
  cB[0] = sB[actualN >> 1];

  const minD2 = new Float32Array(actualN).fill(Infinity);
  for (let k = 1; k < actualK; k++) {
    let bestI = 0;
    let bestD = -1;
    const pL = cL[k - 1];
    const pA = cA[k - 1];
    const pB = cB[k - 1];
    for (let i = 0; i < actualN; i++) {
      const dL = sL[i] - pL;
      const dA = sA[i] - pA;
      const dB = sB[i] - pB;
      const d2 = dL * dL + dA * dA + dB * dB;
      if (d2 < minD2[i]) minD2[i] = d2;
      if (minD2[i] > bestD) {
        bestD = minD2[i];
        bestI = i;
      }
    }
    cL[k] = sL[bestI];
    cA[k] = sA[bestI];
    cB[k] = sB[bestI];
  }

  const assign = new Uint8Array(actualN);
  const sumL = new Float64Array(actualK);
  const sumA = new Float64Array(actualK);
  const sumB = new Float64Array(actualK);
  const cnt = new Int32Array(actualK);

  for (let iter = 0; iter < 6; iter++) {
    sumL.fill(0);
    sumA.fill(0);
    sumB.fill(0);
    cnt.fill(0);

    for (let i = 0; i < actualN; i++) {
      const l = sL[i];
      const a = sA[i];
      const b = sB[i];
      let bestK = 0;
      let bestD = Infinity;
      for (let k = 0; k < actualK; k++) {
        const dL = l - cL[k];
        const dA = a - cA[k];
        const dB = b - cB[k];
        const d2 = dL * dL + dA * dA + dB * dB;
        if (d2 < bestD) {
          bestD = d2;
          bestK = k;
        }
      }
      assign[i] = bestK;
      sumL[bestK] += l;
      sumA[bestK] += a;
      sumB[bestK] += b;
      cnt[bestK]++;
    }

    for (let k = 0; k < actualK; k++) {
      if (cnt[k] > 0) {
        cL[k] = sumL[k] / cnt[k];
        cA[k] = sumA[k] / cnt[k];
        cB[k] = sumB[k] / cnt[k];
      }
    }
  }

  const varL = new Float64Array(actualK);
  const varA = new Float64Array(actualK);
  const varB = new Float64Array(actualK);
  for (let i = 0; i < actualN; i++) {
    const k = assign[i];
    const dL = sL[i] - cL[k];
    const dA = sA[i] - cA[k];
    const dB = sB[i] - cB[k];
    varL[k] += dL * dL;
    varA[k] += dA * dA;
    varB[k] += dB * dB;
  }

  const comps: DiagonalGmmComponent[] = [];
  for (let k = 0; k < actualK; k++) {
    if (cnt[k] < 6) continue;
    const weight = cnt[k] / actualN;
    const vL = Math.max(14.0, varL[k] / cnt[k] + 6.0);
    const vA = Math.max(6.5, varA[k] / cnt[k] + 3.0);
    const vB = Math.max(6.5, varB[k] / cnt[k] + 3.0);
    comps.push({
      muL: cL[k],
      muA: cA[k],
      muB: cB[k],
      invVarL: 1 / vL,
      invVarA: 1 / vA,
      invVarB: 1 / vB,
      logNorm: 0.5 * Math.log(vL * vA * vB) - Math.log(Math.max(1e-4, weight)),
    });
  }

  return comps;
}

function evalGmmNll(comps: DiagonalGmmComponent[], l: number, a: number, b: number): number {
  let best = 1e6;
  for (let k = 0; k < comps.length; k++) {
    const c = comps[k];
    const dL = l - c.muL;
    const dA = a - c.muA;
    const dB = b - c.muB;
    const nll =
      0.5 * (dL * dL * c.invVarL + dA * dA * c.invVarA + dB * dB * c.invVarB) + c.logNorm;
    if (nll < best) best = nll;
  }
  return best;
}

interface SpatialGmmComponent extends DiagonalGmmComponent {
  muX: number;
  muY: number;
  invVarX: number;
  invVarY: number;
}

/**
 * 5D Spatially-Aware Background GMM in (L*, a*, b*, s*x, s*y).
 * Keeps localized peripheral background surfaces (wooden table corner, top bokeh desk clutter)
 * strictly localized to their spatial neighborhood while global paper spans freely!
 */
function fitSpatialBgGmm(
  L: Float32Array,
  A: Float32Array,
  B: Float32Array,
  width: number,
  height: number,
  indices: Int32Array,
  count: number,
  K: number
): SpatialGmmComponent[] {
  if (count < 16) return [];

  const maxSamples = 2000;
  const stride = Math.max(1, Math.floor(count / maxSamples));
  const n = Math.ceil(count / stride);
  const sL = new Float32Array(n);
  const sA = new Float32Array(n);
  const sB = new Float32Array(n);
  const sX = new Float32Array(n);
  const sY = new Float32Array(n);

  const invW = 1 / Math.max(1, width - 1);
  const invH = 1 / Math.max(1, height - 1);
  const spatialScale = 30.0;

  let ptr = 0;
  for (let i = 0; i < count && ptr < n; i += stride) {
    const idx = indices[i];
    const x = idx % width;
    const y = (idx - x) / width;
    sL[ptr] = L[idx];
    sA[ptr] = A[idx];
    sB[ptr] = B[idx];
    sX[ptr] = x * invW * spatialScale;
    sY[ptr] = y * invH * spatialScale;
    ptr++;
  }
  const actualN = ptr;
  const actualK = Math.min(K, Math.max(1, Math.floor(actualN / 12)));

  const cL = new Float32Array(actualK);
  const cA = new Float32Array(actualK);
  const cB = new Float32Array(actualK);
  const cX = new Float32Array(actualK);
  const cY = new Float32Array(actualK);

  cL[0] = sL[actualN >> 1];
  cA[0] = sA[actualN >> 1];
  cB[0] = sB[actualN >> 1];
  cX[0] = sX[actualN >> 1];
  cY[0] = sY[actualN >> 1];

  const minD2 = new Float32Array(actualN).fill(Infinity);
  for (let k = 1; k < actualK; k++) {
    let bestI = 0;
    let bestD = -1;
    const pL = cL[k - 1];
    const pA = cA[k - 1];
    const pB = cB[k - 1];
    const pX = cX[k - 1];
    const pY = cY[k - 1];
    for (let i = 0; i < actualN; i++) {
      const dL = sL[i] - pL;
      const dA = sA[i] - pA;
      const dB = sB[i] - pB;
      const dX = sX[i] - pX;
      const dY = sY[i] - pY;
      const d2 = dL * dL + dA * dA + dB * dB + 0.65 * (dX * dX + dY * dY);
      if (d2 < minD2[i]) minD2[i] = d2;
      if (minD2[i] > bestD) {
        bestD = minD2[i];
        bestI = i;
      }
    }
    cL[k] = sL[bestI];
    cA[k] = sA[bestI];
    cB[k] = sB[bestI];
    cX[k] = sX[bestI];
    cY[k] = sY[bestI];
  }

  const assign = new Uint8Array(actualN);
  const sumL = new Float64Array(actualK);
  const sumA = new Float64Array(actualK);
  const sumB = new Float64Array(actualK);
  const sumX = new Float64Array(actualK);
  const sumY = new Float64Array(actualK);
  const cnt = new Int32Array(actualK);

  for (let iter = 0; iter < 6; iter++) {
    sumL.fill(0);
    sumA.fill(0);
    sumB.fill(0);
    sumX.fill(0);
    sumY.fill(0);
    cnt.fill(0);

    for (let i = 0; i < actualN; i++) {
      const l = sL[i];
      const a = sA[i];
      const b = sB[i];
      const sx = sX[i];
      const sy = sY[i];
      let bestK = 0;
      let bestD = Infinity;
      for (let k = 0; k < actualK; k++) {
        const dL = l - cL[k];
        const dA = a - cA[k];
        const dB = b - cB[k];
        const dX = sx - cX[k];
        const dY = sy - cY[k];
        const d2 = dL * dL + dA * dA + dB * dB + 0.65 * (dX * dX + dY * dY);
        if (d2 < bestD) {
          bestD = d2;
          bestK = k;
        }
      }
      assign[i] = bestK;
      sumL[bestK] += l;
      sumA[bestK] += a;
      sumB[bestK] += b;
      sumX[bestK] += sx;
      sumY[bestK] += sy;
      cnt[bestK]++;
    }

    for (let k = 0; k < actualK; k++) {
      if (cnt[k] > 0) {
        cL[k] = sumL[k] / cnt[k];
        cA[k] = sumA[k] / cnt[k];
        cB[k] = sumB[k] / cnt[k];
        cX[k] = sumX[k] / cnt[k];
        cY[k] = sumY[k] / cnt[k];
      }
    }
  }

  const varL = new Float64Array(actualK);
  const varA = new Float64Array(actualK);
  const varB = new Float64Array(actualK);
  const varX = new Float64Array(actualK);
  const varY = new Float64Array(actualK);
  for (let i = 0; i < actualN; i++) {
    const k = assign[i];
    const dL = sL[i] - cL[k];
    const dA = sA[i] - cA[k];
    const dB = sB[i] - cB[k];
    const dX = sX[i] - cX[k];
    const dY = sY[i] - cY[k];
    varL[k] += dL * dL;
    varA[k] += dA * dA;
    varB[k] += dB * dB;
    varX[k] += dX * dX;
    varY[k] += dY * dY;
  }

  const comps: SpatialGmmComponent[] = [];
  for (let k = 0; k < actualK; k++) {
    if (cnt[k] < 6) continue;
    const weight = cnt[k] / actualN;
    const vL = Math.max(14.0, varL[k] / cnt[k] + 6.0);
    const vA = Math.max(6.5, varA[k] / cnt[k] + 3.0);
    const vB = Math.max(6.5, varB[k] / cnt[k] + 3.0);
    // Spatial variance floor keeps global paper wide while tightly bounding corner/top-strip clutter!
    const vX = Math.max(22.0, varX[k] / cnt[k] + 10.0);
    const vY = Math.max(22.0, varY[k] / cnt[k] + 10.0);
    comps.push({
      muL: cL[k],
      muA: cA[k],
      muB: cB[k],
      muX: cX[k],
      muY: cY[k],
      invVarL: 1 / vL,
      invVarA: 1 / vA,
      invVarB: 1 / vB,
      invVarX: 1 / vX,
      invVarY: 1 / vY,
      logNorm: 0.5 * Math.log(vL * vA * vB) - Math.log(Math.max(1e-4, weight)),
    });
  }

  return comps;
}

function evalSpatialBgGmmNll(
  comps: SpatialGmmComponent[],
  l: number,
  a: number,
  b: number,
  sx: number,
  sy: number,
  spatialWeight = 0.45
): number {
  let best = 1e6;
  for (let k = 0; k < comps.length; k++) {
    const c = comps[k];
    const dL = l - c.muL;
    const dA = a - c.muA;
    const dB = b - c.muB;
    const dX = sx - c.muX;
    const dY = sy - c.muY;
    const nll =
      0.5 *
        (dL * dL * c.invVarL +
          dA * dA * c.invVarA +
          dB * dB * c.invVarB +
          spatialWeight * (dX * dX * c.invVarX + dY * dY * c.invVarY)) +
      c.logNorm;
    if (nll < best) best = nll;
  }
  return best;
}

/**
 * Exact Max-Flow / Min-Cut Solver (Dinic's Algorithm with Iterative Current-Arc DFS)
 * on an 8-connected 2D pixel grid using flat typed arrays.
 */
function solveGridMinCut(
  width: number,
  height: number,
  capS: Int32Array,
  capT: Int32Array,
  caps: Int32Array[]
): Uint8Array {
  const N = width * height;

  for (let u = 0; u < N; u++) {
    const s = capS[u];
    const t = capT[u];
    if (s > 0 && t > 0) {
      const m = s < t ? s : t;
      capS[u] = s - m;
      capT[u] = t - m;
    }
  }

  const offs = new Int32Array([
    1,
    -1,
    width,
    -width,
    width + 1,
    -width - 1,
    width - 1,
    -width + 1,
  ]);

  const level = new Int32Array(N);
  const queue = new Int32Array(N);
  const curArc = new Uint8Array(N);
  const stackNode = new Int32Array(N);
  const stackDir = new Int8Array(N);
  const stackFlow = new Int32Array(N);

  const INF = 1 << 29;
  const maxPhases = 200;

  for (let phase = 0; phase < maxPhases; phase++) {
    level.fill(-1);
    let qHead = 0;
    let qTail = 0;
    let targetLevel = INF;

    for (let u = 0; u < N; u++) {
      if (capS[u] > 0) {
        level[u] = 0;
        queue[qTail++] = u;
        if (capT[u] > 0) targetLevel = 0;
      }
    }

    while (qHead < qTail) {
      const u = queue[qHead++];
      const lu = level[u];
      if (lu >= targetLevel) continue;
      const nextL = lu + 1;

      for (let d = 0; d < 8; d++) {
        if (caps[d][u] > 0) {
          const v = u + offs[d];
          if (level[v] === -1) {
            level[v] = nextL;
            if (capT[v] > 0) {
              if (nextL < targetLevel) targetLevel = nextL;
            } else if (nextL < targetLevel) {
              queue[qTail++] = v;
            }
          }
        }
      }
    }

    if (targetLevel === INF) break;

    curArc.fill(0);
    let phasePushed = 0;

    for (let start = 0; start < N; start++) {
      if (level[start] !== 0 || capS[start] <= 0) continue;

      while (capS[start] > 0) {
        let top = 0;
        stackNode[0] = start;
        stackDir[0] = -1;
        stackFlow[0] = capS[start];
        let pushedPath = 0;

        while (top >= 0) {
          const u = stackNode[top];
          const lu = level[u];

          if (lu === targetLevel && capT[u] > 0) {
            const avail = stackFlow[top];
            pushedPath = avail < capT[u] ? avail : capT[u];
            capT[u] -= pushedPath;

            let k = top;
            while (k > 0) {
              const prevU = stackNode[k - 1];
              const usedDir = stackDir[k];
              const oppDir = usedDir ^ 1;
              const curV = stackNode[k];
              caps[usedDir][prevU] -= pushedPath;
              caps[oppDir][curV] += pushedPath;
              k--;
            }
            capS[start] -= pushedPath;
            phasePushed += pushedPath;
            break;
          }

          let advanced = false;
          if (lu < targetLevel) {
            const wantLevel = lu + 1;
            let d = curArc[u];
            while (d < 8) {
              const rem = caps[d][u];
              if (rem > 0) {
                const v = u + offs[d];
                if (level[v] === wantLevel && (wantLevel < targetLevel || capT[v] > 0)) {
                  curArc[u] = d;
                  top++;
                  stackNode[top] = v;
                  stackDir[top] = d;
                  const fPrev = stackFlow[top - 1];
                  stackFlow[top] = fPrev < rem ? fPrev : rem;
                  advanced = true;
                  break;
                }
              }
              d++;
            }
            if (!advanced) curArc[u] = 8;
          }

          if (!advanced) {
            level[u] = -2;
            top--;
            if (top >= 0) curArc[stackNode[top]]++;
          }
        }

        if (pushedPath === 0) break;
      }
    }

    if (phasePushed === 0) break;
  }

  const mask = new Uint8Array(N);
  level.fill(-1);
  let qHead = 0;
  let qTail = 0;
  for (let u = 0; u < N; u++) {
    if (capS[u] > 0) {
      level[u] = 0;
      mask[u] = 1;
      queue[qTail++] = u;
    }
  }
  while (qHead < qTail) {
    const u = queue[qHead++];
    for (let d = 0; d < 8; d++) {
      if (caps[d][u] > 0) {
        const v = u + offs[d];
        if (level[v] === -1) {
          level[v] = 0;
          mask[v] = 1;
          queue[qTail++] = v;
        }
      }
    }
  }

  return mask;
}

function buildPairwiseCapacities(
  L: Float32Array,
  A: Float32Array,
  B: Float32Array,
  width: number,
  height: number,
  gamma: number
): Int32Array[] {
  const N = width * height;
  const caps = [
    new Int32Array(N),
    new Int32Array(N),
    new Int32Array(N),
    new Int32Array(N),
    new Int32Array(N),
    new Int32Array(N),
    new Int32Array(N),
    new Int32Array(N),
  ];

  let diffSum = 0;
  let diffCount = 0;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const p = row + x;
      if (x + 1 < width) {
        const q = p + 1;
        const dL = L[p] - L[q];
        const dA = (A[p] - A[q]) * 1.3;
        const dB = (B[p] - B[q]) * 1.3;
        diffSum += dL * dL + dA * dA + dB * dB;
        diffCount++;
      }
      if (y + 1 < height) {
        const q = p + width;
        const dL = L[p] - L[q];
        const dA = (A[p] - A[q]) * 1.3;
        const dB = (B[p] - B[q]) * 1.3;
        diffSum += dL * dL + dA * dA + dB * dB;
        diffCount++;
      }
    }
  }

  const meanDiffSq = Math.max(12.0, diffSum / Math.max(1, diffCount));
  const beta = 1.0 / (2.0 * meanDiffSq);
  const invDiag = 1 / Math.SQRT2;

  const setEdge = (p: number, q: number, dFwd: number, dRev: number, distScale: number) => {
    const dL = L[p] - L[q];
    const dA = (A[p] - A[q]) * 1.3;
    const dB = (B[p] - B[q]) * 1.3;
    const d2 = dL * dL + dA * dA + dB * dB;
    const w = Math.max(1, Math.round(gamma * distScale * Math.exp(-beta * d2) + 1.5 * distScale));
    caps[dFwd][p] = w;
    caps[dRev][q] = w;
  };

  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const p = row + x;
      if (x + 1 < width) setEdge(p, p + 1, 0, 1, 1.0);
      if (y + 1 < height) {
        setEdge(p, p + width, 2, 3, 1.0);
        if (x + 1 < width) setEdge(p, p + width + 1, 4, 5, invDiag);
        if (x > 0) setEdge(p, p + width - 1, 6, 7, invDiag);
      }
    }
  }

  return caps;
}

export interface PdiProcessOutput {
  resultRgba: Uint8ClampedArray;
  alphaRgba: Uint8ClampedArray;
  cropBounds: CropBounds | null;
  transparencyPercent: number;
  processingMs: number;
}

export function runPdiPipeline(
  cache: LabImageCache,
  params: PdiParams,
  overrideMask: Uint8Array | null
): PdiProcessOutput {
  const t0 = performance.now();
  const {
    width,
    height,
    rgba,
    workWidth,
    workHeight,
    workSmlRaw,
    workSmlExcess,
    bgSmlNoise,
    workFocus,
    workFocusExcess,
    workFocusGeo,
    workPaperMask,
  } = cache;
  const total = width * height;
  const wTotal = workWidth * workHeight;

  const field = params.flatFieldNormalization ? cache.flatField : cache.rawField;
  const { L, A, B, rLin, gLin, bLin, mbd, paperStats, borderClusters, coons } = field;
  const rawL = cache.rawField.L;
  const rawA = cache.rawField.A;
  const rawB = cache.rawField.B;

  const tol = Math.max(5, Math.min(65, params.tolerance));
  const shadowRatio = Math.max(0, Math.min(1, params.shadowSuppression / 100));
  const extraColors: PickedLabColor[] = params.extraColors || [];

  // Downsample user overrideMask to working grid
  const workOverride = new Uint8Array(wTotal);
  if (overrideMask && overrideMask.length === total) {
    const sxRatio = workWidth / width;
    const syRatio = workHeight / height;
    for (let y = 0; y < height; y++) {
      const row = y * width;
      const wRow = Math.min(workHeight - 1, Math.floor(y * syRatio)) * workWidth;
      for (let x = 0; x < width; x++) {
        const ov = overrideMask[row + x];
        if (ov !== 0) {
          const wi = wRow + Math.min(workWidth - 1, Math.floor(x * sxRatio));
          workOverride[wi] = ov;
        }
      }
    }
  }

  // Precompute local Coons backdrop deviation & dual-mode exterior cast-shadow candidate map
  const majorClusters = borderClusters.filter((c) => c.weight >= 0.14);
  const coonsConf = coons.confidence;
  const isStudioGrad = coons.isStudioGradient;
  const localDeltaE = new Float32Array(wTotal);
  const shadowCand = new Uint8Array(wTotal);
  const shadowStrength = new Float32Array(wTotal);

  // Determine whether the scene has genuine sharp foreground texture above background grain
  let sharpPixels = 0;
  for (let i = 0; i < wTotal; i++) {
    if (workSmlExcess[i] > 0.38) sharpPixels++;
  }
  const hasSharpSubject = sharpPixels > wTotal * 0.025;

  // Compute local 3x3 minimum SML excess so sharp foreground rims NEVER bleed onto adjacent contact shadows!
  const workSmlMin3 = new Float32Array(wTotal);
  for (let y = 0; y < workHeight; y++) {
    const y0 = y > 0 ? y - 1 : 0;
    const y1 = y + 1 < workHeight ? y + 1 : workHeight - 1;
    const row = y * workWidth;
    for (let x = 0; x < workWidth; x++) {
      const x0 = x > 0 ? x - 1 : 0;
      const x1 = x + 1 < workWidth ? x + 1 : workWidth - 1;
      let m = 1;
      for (let ny = y0; ny <= y1; ny++) {
        const nr = ny * workWidth;
        for (let nx = x0; nx <= x1; nx++) {
          const v = workSmlExcess[nr + nx];
          if (v < m) m = v;
        }
      }
      workSmlMin3[row + x] = m;
    }
  }

  for (let y = 0; y < workHeight; y++) {
    const row = y * workWidth;
    for (let x = 0; x < workWidth; x++) {
      const i = row + x;
      const bgLVal = coons.bgL[i];
      const bgAVal = coons.bgA[i];
      const bgBVal = coons.bgB[i];
      const bgChroma = Math.hypot(bgAVal, bgBVal);

      // On pure achromatic studio backdrops (bgChroma < 4), chromatic glaze/tint is a strong foreground cue!
      const cWeight = bgChroma < 4.0 && coonsConf >= 0.5 ? 2.2 : 1.35;
      const dL = L[i] - bgLVal;
      const dA = (A[i] - bgAVal) * cWeight;
      const dB = (B[i] - bgBVal) * cWeight;
      localDeltaE[i] = Math.sqrt(dL * dL + dA * dA + dB * dB);

      // Dual-Mode Universal Cast Shadow Detector:
      // Mode 1 (Colored studio paper, bgChroma >= 12): CIELAB Hue-Angle Invariance + equal/higher chroma!
      //   When overhead white specular light is blocked on colored paper, shadow gets darker AND deeper in the EXACT same hue!
      // Mode 2 (Neutral studio paper/gradient, bgChroma < 12): Strict Linear-RGB chromaticity + strict achromatic abDist!
      //   Protects warm-glazed white/celadon ceramics while cleanly removing pure neutral table cast shadows!
      if (shadowRatio > 0.01 && coonsConf >= 0.45) {
        const bgR = Math.max(0.015, coons.bgRLin[i]);
        const bgG = Math.max(0.015, coons.bgGLin[i]);
        const bgB = Math.max(0.015, coons.bgBLin[i]);
        const bgSum = bgR + bgG + bgB;
        const bgY = 0.2126 * bgR + 0.7152 * bgG + 0.0722 * bgB;

        // Only detect cast shadows on lit backdrop planes (skip black studio backdrops & dark top wall of gradients)
        const minBgY = isStudioGrad ? 0.36 : 0.16;
        if (bgY >= minBgY) {
          const pr = rLin[i];
          const pg = gLin[i];
          const pb = bLin[i];
          const pSum = pr + pg + pb;
          const pY = 0.2126 * pr + 0.7152 * pg + 0.0722 * pb;
          const lumRatio = pY / bgY;
          const smlLoc = Math.min(workSmlExcess[i], workSmlMin3[i] + 0.08);

          if (bgChroma >= 12.0) {
            // Mode 1: Colored studio backdrop cast shadow (CIELAB Hue-Angle & Saturation Invariant)
            const minLumR = Math.max(0.14, 0.36 - 0.22 * shadowRatio);
            if (lumRatio >= minLumR && lumRatio <= 0.94) {
              const pChroma = Math.hypot(A[i], B[i]);
              if (pChroma >= bgChroma * 0.65) {
                const cosHue = (A[i] * bgAVal + B[i] * bgBVal) / Math.max(1e-4, pChroma * bgChroma);
                if (cosHue >= 0.90 && smlLoc < 0.38) {
                  const hueScore = Math.min(1, (cosHue - 0.90) / 0.08);
                  const smoothScore = Math.max(0.25, 1 - smlLoc / 0.45);
                  shadowCand[i] = 1;
                  shadowStrength[i] = Math.min(1, (0.55 + 0.45 * hueScore) * smoothScore);
                }
              }
            }
          } else {
            // Mode 2: Neutral white/gray studio paper & museum gradient cast shadow
            const minLumR = isStudioGrad
              ? Math.max(0.08, 0.28 - 0.20 * shadowRatio)
              : Math.max(0.12, 0.34 - 0.22 * shadowRatio);
            if (lumRatio >= minLumR && lumRatio <= 0.95 && pSum > 0.04) {
              const cDist = Math.hypot(
                pr / pSum - bgR / bgSum,
                pg / pSum - bgG / bgSum,
                pb / pSum - bgB / bgSum
              );
              const abDist = Math.hypot(A[i] - bgAVal, B[i] - bgBVal);
              // Strict achromatic neutrality guard on mid-tone studio gradients (lumRatio >= 0.35)
              // removes neutral gray penumbra shadows (abDist <= 2.65) while protecting subtly warm/celadon ceramics!
              // Deep dark contact shadows (lumRatio < 0.35) allow mild ambient bounce chroma (abDist <= 4.6).
              const isDeepContact = isStudioGrad && lumRatio < 0.35;
              const maxCDist = isStudioGrad ? (isDeepContact ? 0.044 : 0.026) : 0.038 + 0.02 * shadowRatio;
              const maxAbDist = isStudioGrad ? (isDeepContact ? 4.6 : 2.65) : 5.2;
              if (cDist <= maxCDist && abDist <= maxAbDist && smlLoc < 0.30) {
                const cScore = 1 - (abDist / maxAbDist) * 0.50;
                const sScore = Math.max(0.35, 1 - smlLoc / 0.36);
                const depthTaper = Math.min(1, (lumRatio - minLumR) / 0.12 + 0.50);
                shadowCand[i] = 1;
                shadowStrength[i] = Math.min(1, cScore * sScore * depthTaper);
              }
            }
          }
        }
      }
    }
  }

  // Exterior Shadow Reachability BFS from image borders:
  // A real cast shadow on the backdrop is ALWAYS connected to the exterior background without crossing a hard object wall!
  // Protects concave light interiors (e.g. white inside of a dark ceramic mug) and shaded neutral ceramics!
  const exteriorShadow = new Uint8Array(wTotal);
  if (shadowRatio > 0.01 && (coonsConf >= 0.45 || paperStats.hasPaper)) {
    const sQueue = new Int32Array(wTotal);
    let sHead = 0;
    let sTail = 0;
    const bgDeltaGate = isStudioGrad ? 7.2 : 9.5;
    const isBgOrShadow = (idx: number): boolean => {
      if (workOverride[idx] === 2) return false;
      if (workPaperMask[idx] === 1 && (!isStudioGrad || localDeltaE[idx] <= bgDeltaGate)) return true;
      if (coonsConf >= 0.45 && localDeltaE[idx] <= bgDeltaGate) return true;
      if (!isStudioGrad && mbd[idx] <= 8.5) return true;
      return shadowCand[idx] === 1;
    };

    const seedExt = (idx: number) => {
      if (exteriorShadow[idx] === 0 && isBgOrShadow(idx)) {
        exteriorShadow[idx] = 1;
        sQueue[sTail++] = idx;
      }
    };
    for (let x = 0; x < workWidth; x++) {
      seedExt(x);
      seedExt((workHeight - 1) * workWidth + x);
    }
    for (let y = 1; y < workHeight - 1; y++) {
      seedExt(y * workWidth);
      seedExt(y * workWidth + (workWidth - 1));
    }

    const maxStepE = isStudioGrad ? 16.5 : 14.5;
    while (sHead < sTail) {
      const cur = sQueue[sHead++];
      const cx = cur % workWidth;
      const cy = (cur - cx) / workWidth;
      const cL = L[cur];
      const cA = A[cur];
      const cB = B[cur];

      const tryShadowStep = (ni: number) => {
        if (exteriorShadow[ni] === 1 || !isBgOrShadow(ni)) return;
        const cW = isStudioGrad ? 2.2 : 1.4;
        const stepE = Math.hypot(L[ni] - cL, (A[ni] - cA) * cW, (B[ni] - cB) * cW);
        if (stepE > maxStepE) return;
        exteriorShadow[ni] = 1;
        sQueue[sTail++] = ni;
      };

      if (cx > 0) tryShadowStep(cur - 1);
      if (cx + 1 < workWidth) tryShadowStep(cur + 1);
      if (cy > 0) tryShadowStep(cur - workWidth);
      if (cy + 1 < workHeight) tryShadowStep(cur + workWidth);
    }
  }

  // 1. Multi-Cue Prior Energy on Working Grid:
  //    Color-Consistent MBD + Coons Studio-Gradient Deviation + Adaptive SML Focus +
  //    Universal Dual-Mode Exterior Shadow Model + Eyedropper Extra Colors
  const priorScore = new Float32Array(wTotal);
  const hardBg = new Uint8Array(wTotal);
  const hardFg = new Uint8Array(wTotal);
  const extraBgHit = new Uint8Array(wTotal);
  const specularFocusGateArr = new Float32Array(wTotal);
  const isSmoothStudio = coonsConf >= 0.65 && bgSmlNoise <= 0.14;

  const mbdPivot = 6.0 + tol * 0.58;
  // On verified smooth studio gradients (background Coons residual < 2.5 ΔE everywhere),
  // use a tighter foreground pivot so subtle white/celadon ceramics never wash into the gradient!
  const effPivot =
    isStudioGrad && coonsConf >= 0.65
      ? Math.min(mbdPivot, Math.max(7.0, 10.0 + (tol - 26) * 0.28))
      : mbdPivot;

  for (let y = 0; y < workHeight; y++) {
    const row = y * workWidth;
    const ny = (y / Math.max(1, workHeight - 1)) * 2 - 1;
    for (let x = 0; x < workWidth; x++) {
      const i = row + x;
      const ov = workOverride[i];
      if (ov === 1) {
        hardBg[i] = 1;
        priorScore[i] = -30;
        continue;
      }
      if (ov === 2) {
        hardFg[i] = 1;
        priorScore[i] = 30;
        continue;
      }

      const nx = (x / Math.max(1, workWidth - 1)) * 2 - 1;
      const pl = L[i];
      const pa = A[i];
      const pb = B[i];
      const sml = workSmlRaw[i];
      const smlEx = workSmlExcess[i];
      const focus = workFocus[i];
      const focusEx = workFocusExcess[i];
      const focusGeo = workFocusGeo[i];
      let effMbd = mbd[i];

      // Fuse Coons-Patch local backdrop deviation when the image has a coherent smooth/gradient studio backdrop!
      const lDelta = localDeltaE[i];
      if (coonsConf >= 0.50) {
        const coonsBoost = lDelta * (isStudioGrad ? 1.05 : 0.72) * coonsConf;
        if (coonsBoost > effMbd) {
          effMbd = coonsBoost;
        }
      }

      // Compute closest color distance to any major border cluster (for textured background rejection!)
      let minMajorBgDist = 1e6;
      for (let k = 0; k < majorClusters.length; k++) {
        const c = majorClusters[k];
        const d = Math.hypot(pl - c.l, (pa - c.a) * 1.3, (pb - c.b) * 1.3);
        if (d < minMajorBgDist) minMajorBgDist = d;
      }

      // A) Peripheral Focus-Geodesic Bokeh Gate:
      // Out-of-focus cluttered desk background has low focusGeo AND low focusEx in cluttered (low Coons) scenes.
      // Disabled on smooth high-confidence studio backdrops so smooth porcelain/ceramic products are NEVER eroded!
      let bokehPenalty = 0;
      const chroma = Math.hypot(pa, pb);
      const isNeutralMetalRange = effMbd >= 26 && chroma <= 8.5 && pl >= 28 && pl <= 74;
      const allowBokehGate = hasSharpSubject && (coonsConf < 0.55 || lDelta < 14);
      if (allowBokehGate && focusGeo < 0.21 && focusEx < 0.16 && !isNeutralMetalRange) {
        const gGate = Math.min(1, (0.21 - focusGeo) / 0.09);
        const fGate = Math.min(1, (0.16 - focusEx) / 0.07);
        const bokehGate = gGate * fGate;
        effMbd *= 1 - 0.88 * bokehGate;
        bokehPenalty = 20.0 * bokehGate;
      }

      // B) Universal Dual-Mode Exterior Cast Shadow Suppression:
      let shadowPenalty = 0;
      if (shadowRatio > 0.01 && exteriorShadow[i] === 1 && shadowCand[i] === 1) {
        const sStr = shadowStrength[i];
        effMbd *= 1 - 0.92 * shadowRatio * sStr;
        shadowPenalty = (16.0 + (isStudioGrad ? 6.0 : 0)) * shadowRatio * sStr;
      } else if (
        paperStats.hasPaper &&
        !isStudioGrad &&
        shadowRatio > 0.01 &&
        focusGeo < 0.26 + 0.16 * shadowRatio &&
        effMbd < 28 &&
        smlEx < 0.14 &&
        focusEx < 0.18 &&
        pl <= paperStats.lMed + 8 &&
        pl >= Math.max(54, paperStats.lMed - 36 * shadowRatio)
      ) {
        const chromaDiff = Math.hypot(pa - paperStats.aMed, pb - paperStats.bMed);
        if (chromaDiff <= 6.8) {
          const smoothFactor = (1 - smlEx / 0.14) * (1 - focusEx / 0.18);
          effMbd *= 1 - 0.84 * shadowRatio * smoothFactor;
          shadowPenalty = 9.5 * shadowRatio * smoothFactor;
        }
      }

      // C) Smooth pure-white floor/specular reflections outside sharp product contours
      let brightReflectionPenalty = 0;
      if (
        paperStats.hasPaper &&
        !isStudioGrad &&
        focusGeo < 0.28 &&
        smlEx < 0.25 &&
        pl >= paperStats.lMed - 6 &&
        Math.hypot(pa - paperStats.aMed, pb - paperStats.bMed) <= 6.5
      ) {
        brightReflectionPenalty = 7.0;
      }

      // Dominant Colored-Backdrop Specular Hue-Consistency Gate:
      // On textured colored backdrops (e.g. ribbed metallic table, colored fabric), bright specular highlights
      // share the exact CIELAB hue angle of the #1 colored border cluster and should NOT receive bogus focus bonuses!
      const topColoredBg =
        !paperStats.hasPaper &&
        coonsConf < 0.45 &&
        borderClusters.length > 0 &&
        borderClusters[0].weight >= 0.35 &&
        borderClusters[0].chroma >= 18
          ? borderClusters[0]
          : null;
      let isSameHueBgHighlight = false;
      if (topColoredBg && chroma >= topColoredBg.chroma * 0.65 && pl >= topColoredBg.l - 12) {
        const cosBgHue = (pa * topColoredBg.a + pb * topColoredBg.b) / Math.max(1e-4, chroma * topColoredBg.chroma);
        if (cosBgHue >= 0.96) {
          isSameHueBgHighlight = true;
          effMbd *= 0.52;
        }
      }

      let score =
        (effMbd - effPivot) * 0.42 - bokehPenalty - shadowPenalty - brightReflectionPenalty;

      if (workPaperMask[i] === 1 && (!isStudioGrad || lDelta < 8.5)) {
        score -= 7.0;
      }

      // Smooth-Studio Specular & Metallic Structure Gate:
      // On verified ultra-smooth lit neutral studio sweeps (coonsConf >= 0.65, bgSmlNoise <= 0.14, bgL >= 25, bgChroma < 10),
      // the backdrop itself never produces sharp high-frequency gradients. Sharp metallic/chrome/glass specular reflections
      // enclosed inside an object contour (high focusEx + focusGeo + local smlEx) are preserved even when their reflected
      // gray/white tone overlaps a dominant studio background cluster!
      const isLitNeutralSweep = coons.bgL[i] >= 25 && Math.hypot(coons.bgA[i], coons.bgB[i]) < 10;
      const specularFocusGate =
        isSmoothStudio &&
        isLitNeutralSweep &&
        !isSameHueBgHighlight &&
        shadowPenalty < 2.0 &&
        workPaperMask[i] === 0
          ? Math.max(0, Math.min(1, (focusEx - 0.22) / 0.22)) *
            Math.max(0, Math.min(1, (focusGeo - 0.52) / 0.25)) *
            Math.max(0, Math.min(1, (smlEx - 0.08) / 0.18))
          : 0;
      specularFocusGateArr[i] = specularFocusGate;

      // Color-gated focus structural reward:
      // Suppresses bogus focus bonuses on textured backgrounds whose color/hue matches a dominant border cluster
      const rawColorDistinctGate = isSameHueBgHighlight
        ? 0
        : isStudioGrad
          ? Math.max(0, Math.min(1, (lDelta - 7) / 10))
          : Math.max(0, Math.min(1, (minMajorBgDist - 8) / 12));
      const colorDistinctGate = Math.max(rawColorDistinctGate, specularFocusGate);

      if (bokehPenalty === 0 && shadowPenalty < 2.0 && colorDistinctGate > 0.05) {
        score += ((focusEx - 0.12) * 8.5 + (focusGeo - 0.34) * 4.0) * colorDistinctGate;
        if (specularFocusGate > 0.15) {
          score += specularFocusGate * 6.0;
        }
      } else if (isSameHueBgHighlight) {
        score -= 5.5;
      } else if (
        !isStudioGrad &&
        specularFocusGate <= 0.15 &&
        minMajorBgDist < 10.5 &&
        effMbd < mbdPivot * 1.25
      ) {
        score -= (1 - minMajorBgDist / 10.5) * 6.5;
      }

      // Mild center spatial tie-breaker
      const r2 = nx * nx + ny * ny;
      score += (0.55 - r2) * 1.0;

      // Color-consistent image-border background anchor (never hard-erases sharp foregrounds touching frame!)
      if (x <= 1 || x >= workWidth - 2 || y <= 1 || y >= workHeight - 2) {
        const matchesDominantBorder = minMajorBgDist < 15.0 || (coonsConf >= 0.50 && lDelta < 12.0);
        if (matchesDominantBorder || smlEx < 0.24) {
          score -= 13.0;
          if ((matchesDominantBorder || sml < 0.18) && effMbd < 11) {
            hardBg[i] = 1;
          }
        }
      }

      // Eyedropper Extra Colors (matched in raw CIELAB)
      if (extraColors.length > 0) {
        const rpl = rawL[i];
        const rpa = rawA[i];
        const rpb = rawB[i];
        for (let e = 0; e < extraColors.length; e++) {
          const ec = extraColors[e];
          const dL = (rpl - ec.l) * 0.52;
          const dA = rpa - ec.a;
          const dB = rpb - ec.b;
          const dExtra = Math.sqrt(dL * dL + dA * dA + dB * dB);
          if (dExtra <= ec.tolerance) {
            const strength = 1 - dExtra / Math.max(1, ec.tolerance);
            score -= 16.0 + strength * 18.0;
            if (ec.globalMatch && strength > 0.12) {
              extraBgHit[i] = 1;
            }
          }
        }
      }

      priorScore[i] = score;
    }
  }

  // 2. Build 8-Connected Contrast-Sensitive Potts Pairwise Graph
  const energyScale = 28;
  const gamma = Math.round(3.8 * energyScale);
  const basePairwise = buildPairwiseCapacities(L, A, B, workWidth, workHeight, gamma);
  const clonePairwise = () => basePairwise.map((arr) => new Int32Array(arr));

  // 3. Iterative GrabCut Loop (2 iterations) with Adaptive Spatial BG GMM + 3D FG GMM
  const bgIdxBuf = new Int32Array(wTotal);
  const fgIdxBuf = new Int32Array(wTotal);
  let curMask: Uint8Array = new Uint8Array(wTotal);

  for (let i = 0; i < wTotal; i++) {
    curMask[i] = priorScore[i] >= 0 ? 1 : 0;
  }

  const capS = new Int32Array(wTotal);
  const capT = new Int32Array(wTotal);
  const HARD_CAP = 100000;

  let bgGmm: SpatialGmmComponent[] = [];
  let fgGmm: DiagonalGmmComponent[] = [];
  const invW = 1 / Math.max(1, workWidth - 1);
  const invH = 1 / Math.max(1, workHeight - 1);
  const spatialScale = 30.0;
  // On textured non-paper backgrounds (e.g. ribbed table, foliage), relax spatial locality so border color spans freely!
  const bgSpatialWeight = coonsConf < 0.30 && !paperStats.hasPaper ? 0.14 : 0.45;

  for (let grabIter = 0; grabIter < 2; grabIter++) {
    let bgCount = 0;
    let fgCount = 0;

    if (grabIter === 0) {
      for (let i = 0; i < wTotal; i++) {
        const isConfirmedShadow = exteriorShadow[i] === 1 && shadowCand[i] === 1 && shadowStrength[i] >= 0.45;
        if (hardBg[i] || extraBgHit[i] || isConfirmedShadow || priorScore[i] < -1.8) {
          bgIdxBuf[bgCount++] = i;
        } else if (hardFg[i] || priorScore[i] > 2.6) {
          fgIdxBuf[fgCount++] = i;
        }
      }
    } else {
      for (let i = 0; i < wTotal; i++) {
        if (curMask[i] === 0) bgIdxBuf[bgCount++] = i;
        else fgIdxBuf[fgCount++] = i;
      }
    }

    bgGmm = fitSpatialBgGmm(L, A, B, workWidth, workHeight, bgIdxBuf, bgCount, 6);
    fgGmm = fitLabGmm(L, A, B, fgIdxBuf, fgCount, 5);

    const hasBothGmm = bgGmm.length > 0 && fgGmm.length > 0;
    const gmmWeight = grabIter === 0 ? 0.55 : 0.85;
    const priorWeight = grabIter === 0 ? 1.0 : 0.82;
    const gmmTolShift = (tol - 26) * 0.14;

    for (let y = 0; y < workHeight; y++) {
      const row = y * workWidth;
      const sy = y * invH * spatialScale;
      for (let x = 0; x < workWidth; x++) {
        const i = row + x;
        if (hardFg[i] === 1) {
          capS[i] = HARD_CAP;
          capT[i] = 0;
          continue;
        }
        if (hardBg[i] === 1 || extraBgHit[i] === 1) {
          capS[i] = 0;
          capT[i] = HARD_CAP;
          continue;
        }

        let combined = priorScore[i] * priorWeight;

        if (hasBothGmm) {
          const sx = x * invW * spatialScale;
          const nllBg = evalSpatialBgGmmNll(bgGmm, L[i], A[i], B[i], sx, sy, bgSpatialWeight);
          const nllFg = evalGmmNll(fgGmm, L[i], A[i], B[i]);
          let llr = Math.max(-14, Math.min(14, nllBg - nllFg - gmmTolShift));
          if (llr < 0 && specularFocusGateArr[i] > 0.15) {
            llr *= 1 - 0.78 * specularFocusGateArr[i];
          }
          combined += llr * gmmWeight;
        }

        const scaled = Math.round(combined * energyScale);
        if (scaled >= 0) {
          capS[i] = Math.min(HARD_CAP - 1, scaled);
          capT[i] = 0;
        } else {
          capS[i] = 0;
          capT[i] = Math.min(HARD_CAP - 1, -scaled);
        }
      }
    }

    curMask = solveGridMinCut(workWidth, workHeight, capS, capT, clonePairwise());
  }

  // 4. Post-Cut Morphology Cleanup (severs thin 1-2px reflection tendrils & noise specks)
  // On high-confidence smooth studio backdrops, avoid eroding 1-2px delicate cables/stems unless user requests strong cleanup.
  const morphWorkR =
    coonsConf >= 0.75
      ? params.morphologyRadius >= 3
        ? 1
        : 0
      : params.morphologyRadius >= 3
        ? 2
        : params.morphologyRadius >= 1
          ? 1
          : 0;
  if (morphWorkR > 0) {
    curMask = morphStep(curMask, workWidth, workHeight, morphWorkR, false);
    curMask = morphStep(curMask, workWidth, workHeight, morphWorkR, true);
  }

  // 5. Keep Largest Connected Component (weighted by focus so sharp product beats blurry blotches)
  if (params.keepLargestComponent) {
    const labels = new Int32Array(wTotal);
    const bfsQ = new Int32Array(wTotal);
    let currentLabel = 0;
    let bestLabel = 0;
    let bestScore = -1;
    const restoredLabels = new Set<number>();

    for (let i = 0; i < wTotal; i++) {
      if (curMask[i] === 1 && labels[i] === 0) {
        currentLabel++;
        let head = 0;
        let tail = 0;
        let hasRestored = false;
        let focusSum = 0;
        labels[i] = currentLabel;
        bfsQ[tail++] = i;

        while (head < tail) {
          const cur = bfsQ[head++];
          if (workOverride[cur] === 2) hasRestored = true;
          focusSum += workFocus[cur];
          const cx = cur % workWidth;
          const cy = (cur - cx) / workWidth;

          if (cx > 0 && curMask[cur - 1] === 1 && labels[cur - 1] === 0) {
            labels[cur - 1] = currentLabel;
            bfsQ[tail++] = cur - 1;
          }
          if (cx + 1 < workWidth && curMask[cur + 1] === 1 && labels[cur + 1] === 0) {
            labels[cur + 1] = currentLabel;
            bfsQ[tail++] = cur + 1;
          }
          if (cy > 0 && curMask[cur - workWidth] === 1 && labels[cur - workWidth] === 0) {
            labels[cur - workWidth] = currentLabel;
            bfsQ[tail++] = cur - workWidth;
          }
          if (cy + 1 < workHeight && curMask[cur + workWidth] === 1 && labels[cur + workWidth] === 0) {
            labels[cur + workWidth] = currentLabel;
            bfsQ[tail++] = cur + workWidth;
          }
        }

        if (hasRestored) restoredLabels.add(currentLabel);
        const compScore = tail * (0.35 + focusSum / Math.max(1, tail));
        if (compScore > bestScore) {
          bestScore = compScore;
          bestLabel = currentLabel;
        }
      }
    }

    if (bestLabel > 0) {
      for (let i = 0; i < wTotal; i++) {
        const lbl = labels[i];
        if (lbl !== bestLabel && !restoredLabels.has(lbl)) {
          curMask[i] = 0;
        }
      }
    }
  }

  // 6. Generalized Smoothness- & Contrast-Guarded Internal Hole Removal
  // Works across white paper, gray studio gradients, colored paper, AND dark backdrops!
  // Protects printed logos ("Marshall", "Bosch"), watch dials, brushed metal, and white decals
  // by verifying internal smoothness (low SML excess & low luminance variance) + surrounding CIELAB contrast.
  if (params.removeInternalHoles) {
    const holeTol = Math.max(4, params.internalHoleTolerance);
    const holeVisited = new Uint8Array(wTotal);
    const compBuf = new Int32Array(wTotal);
    const maxHoleArea = Math.floor(wTotal * 0.05);

    // Dominant background clusters of ANY color/luminance (not restricted to bright white paper!)
    const dominantBgClusters = borderClusters.filter((c) => c.weight >= 0.10);
    const isHolePixel = (idx: number, slack: number): boolean => {
      if (workOverride[idx] === 2) return false;

      const pl = L[idx];
      const pa = A[idx];
      const pb = B[idx];

      // 1) Coons local backdrop match (handles studio gradients, colored paper, & dark studio backdrops!)
      if (coonsConf >= 0.5) {
        const dL = pl - coons.bgL[idx];
        const dA = pa - coons.bgA[idx];
        const dB = pb - coons.bgB[idx];
        const d = Math.sqrt(dL * dL * 0.68 + dA * dA * 2.4 + dB * dB * 2.4);
        if (d <= holeTol * 0.96 + slack) return true;
      }

      // 2) Pure paper match with strict lightness & chroma guard (protects warm nylon gears & gray-white metallic labels!)
      if (paperStats.hasPaper && pl >= Math.max(66, paperStats.lMed - 16)) {
        const dL = pl - paperStats.lMed;
        const dA = pa - paperStats.aMed;
        const dB = pb - paperStats.bMed;
        const d = Math.sqrt(dL * dL * 0.85 + dA * dA * 3.2 + dB * dB * 3.2);
        if (d <= holeTol + slack) return true;
      }

      // 3) Dominant border cluster match (e.g. colored studio paper or clean bright backdrop; skip mid-gray desk clutter!)
      for (let k = 0; k < dominantBgClusters.length; k++) {
        const c = dominantBgClusters[k];
        if (coonsConf < 0.5 && c.chroma < 14 && c.l < 80) continue;
        const dL = pl - c.l;
        const dA = pa - c.a;
        const dB = pb - c.b;
        const d = Math.sqrt(dL * dL * 0.78 + dA * dA * 2.6 + dB * dB * 2.6);
        if (d <= holeTol * 0.90 + slack) return true;
      }
      return false;
    };

    for (let i = 0; i < wTotal; i++) {
      if (curMask[i] === 0 || holeVisited[i] || !isHolePixel(i, 0)) continue;

      let head = 0;
      let tail = 0;
      let holeLSum = 0;
      let holeASum = 0;
      let holeBSum = 0;
      let holeLSqSum = 0;
      let interiorSmlSum = 0;
      let interiorCount = 0;
      let allSmlSum = 0;
      let ringLSum = 0;
      let ringASum = 0;
      let ringBSum = 0;
      let ringCount = 0;
      let touchesExterior = false;
      holeVisited[i] = 1;
      compBuf[tail++] = i;

      while (head < tail) {
        const cur = compBuf[head++];
        const cl = L[cur];
        holeLSum += cl;
        holeASum += A[cur];
        holeBSum += B[cur];
        holeLSqSum += cl * cl;
        allSmlSum += workSmlExcess[cur];
        const cx = cur % workWidth;
        const cy = (cur - cx) / workWidth;
        if (cx === 0 || cx === workWidth - 1 || cy === 0 || cy === workHeight - 1) {
          touchesExterior = true;
        }

        let isEdgeOfHole = false;
        const inspectNeighbor = (ni: number, dx: number, dy: number) => {
          if (curMask[ni] === 0) {
            touchesExterior = true;
            return;
          }
          if (!holeVisited[ni] && isHolePixel(ni, 2.5)) {
            holeVisited[ni] = 1;
            compBuf[tail++] = ni;
          } else if (!isHolePixel(ni, 2.5)) {
            isEdgeOfHole = true;
            // Sample 2 pixels out along normal to skip the 1px anti-aliased edge transition
            const ox = cx + dx * 2;
            const oy = cy + dy * 2;
            const sampleIdx =
              ox >= 0 && ox < workWidth && oy >= 0 && oy < workHeight && curMask[oy * workWidth + ox] === 1
                ? oy * workWidth + ox
                : ni;
            ringLSum += L[sampleIdx];
            ringASum += A[sampleIdx];
            ringBSum += B[sampleIdx];
            ringCount++;
          }
        };

        if (cx > 0) inspectNeighbor(cur - 1, -1, 0);
        if (cx + 1 < workWidth) inspectNeighbor(cur + 1, 1, 0);
        if (cy > 0) inspectNeighbor(cur - workWidth, 0, -1);
        if (cy + 1 < workHeight) inspectNeighbor(cur + workWidth, 0, 1);

        if (!isEdgeOfHole) {
          interiorSmlSum += workSmlExcess[cur];
          interiorCount++;
        }
      }

      if (touchesExterior || tail < 3 || tail > maxHoleArea || ringCount === 0) continue;

      const invT = 1 / tail;
      const holeMeanL = holeLSum * invT;
      const holeMeanA = holeASum * invT;
      const holeMeanB = holeBSum * invT;
      const holeLVar = Math.max(0, holeLSqSum * invT - holeMeanL * holeMeanL);
      const holeLStd = Math.sqrt(holeLVar);

      const ringMeanL = ringLSum / ringCount;
      const ringMeanA = ringASum / ringCount;
      const ringMeanB = ringBSum / ringCount;

      const ringDeltaE = Math.hypot(
        holeMeanL - ringMeanL,
        (holeMeanA - ringMeanA) * 1.3,
        (holeMeanB - ringMeanB) * 1.3
      );

      // Anti-Logo / Anti-Emblem / Anti-Sticker Smoothness Guard:
      // Genuine pass-through holes showing empty backdrop have smooth interiors (low SML excess & low L* variance),
      // while printed emblems ("Marshall"), barcode stickers ("Bosch"), or engraved dials have higher interior SML excess!
      const innerSml = interiorCount >= 2 ? interiorSmlSum / interiorCount : allSmlSum * invT;
      const maxAllowedSml = interiorCount >= 3 ? 0.14 : interiorCount >= 2 ? 0.20 : 0.42;
      const isSmoothBackdrop = innerSml <= maxAllowedSml && holeLStd <= 12.5;

      // Also verify hole color is genuinely distinct from the surrounding object ring
      if (isSmoothBackdrop && ringDeltaE >= 22.0) {
        for (let j = 0; j < tail; j++) {
          curMask[compBuf[j]] = 0;
        }
      }
    }
  }

  // 7. Bilinearly Upsample Working Mask to Full Resolution + Pixel-Exact Manual Overrides
  const upMask = new Uint8Array(total);
  const upFloat = new Float32Array(total);

  for (let y = 0; y < height; y++) {
    const fy = ((y + 0.5) * workHeight) / height - 0.5;
    const y0 = Math.max(0, Math.min(workHeight - 1, Math.floor(fy)));
    const y1 = Math.min(workHeight - 1, y0 + 1);
    const ty = Math.max(0, Math.min(1, fy - y0));
    const row = y * width;
    const wRow0 = y0 * workWidth;
    const wRow1 = y1 * workWidth;

    for (let x = 0; x < width; x++) {
      const fx = ((x + 0.5) * workWidth) / width - 0.5;
      const x0 = Math.max(0, Math.min(workWidth - 1, Math.floor(fx)));
      const x1 = Math.min(workWidth - 1, x0 + 1);
      const tx = Math.max(0, Math.min(1, fx - x0));

      const v00 = curMask[wRow0 + x0];
      const v10 = curMask[wRow0 + x1];
      const v01 = curMask[wRow1 + x0];
      const v11 = curMask[wRow1 + x1];

      const v =
        v00 * (1 - tx) * (1 - ty) +
        v10 * tx * (1 - ty) +
        v01 * (1 - tx) * ty +
        v11 * tx * ty;

      const idx = row + x;
      const ov = overrideMask && overrideMask.length === total ? overrideMask[idx] : 0;
      if (ov === 1) {
        upMask[idx] = 0;
        upFloat[idx] = 0;
      } else if (ov === 2) {
        upMask[idx] = 1;
        upFloat[idx] = 1;
      } else {
        upMask[idx] = v >= 0.5 ? 1 : 0;
        upFloat[idx] = v;
      }
    }
  }

  // 8. Full-Resolution Edge-Aligned Alpha Matting: Fast Guided Image Filter (He & Sun, 2015)
  let finalAlpha: Float32Array = upFloat;
  const feather = Math.max(0, Math.min(5, params.edgeFeather));
  const scaleBack = Math.max(1, width / workWidth);

  if (params.guidedFilterRefinement) {
    const bandR = Math.max(3, Math.round(scaleBack * 1.15 + feather * 1.5));
    const eroded = morphStep(upMask, width, height, bandR, false);
    const dilated = morphStep(upMask, width, height, bandR, true);

    const gfRadius = Math.max(4, Math.round(scaleBack * 1.35 + feather * 1.7));
    const guided = fastColorGuidedFilterAlpha(rgba, upFloat, width, height, gfRadius, 1.2e-3);

    const lowCut = Math.max(0.08, 0.25 - feather * 0.032);
    const highCut = Math.min(0.92, 0.75 + feather * 0.032);
    const invSpan = 1 / Math.max(0.1, highCut - lowCut);

    const refined = new Float32Array(total);
    for (let i = 0; i < total; i++) {
      if (eroded[i] === 1) {
        refined[i] = 1;
      } else if (dilated[i] === 0) {
        refined[i] = 0;
      } else {
        const g = Math.max(0, Math.min(1, (guided[i] - lowCut) * invSpan));
        refined[i] = g * g * (3 - 2 * g);
      }
    }
    finalAlpha = refined;
  } else if (feather > 0.15) {
    const r = Math.max(1, Math.round(feather));
    const blurred = boxMeanFloat(upFloat, width, height, r);
    const refined = new Float32Array(total);
    for (let i = 0; i < total; i++) {
      const v = blurred[i];
      if (v <= 0.03) refined[i] = 0;
      else if (v >= 0.97) refined[i] = 1;
      else refined[i] = v * v * (3 - 2 * v);
    }
    finalAlpha = refined;
  } else {
    const hard = new Float32Array(total);
    for (let i = 0; i < total; i++) hard[i] = upMask[i];
    finalAlpha = hard;
  }

  // 8.5. Continuous Sub-Pixel Contour Shift (Morphological Alpha Choke / Expand)
  const rawShift = Number.isFinite(params.edgeShift) ? params.edgeShift : 0;
  const clampedShift = Math.max(-4, Math.min(4, rawShift));
  if (Math.abs(clampedShift) >= 0.05) {
    const dilate = clampedShift > 0;
    const mag = Math.abs(clampedShift);
    const rLow = Math.floor(mag);
    const rHigh = Math.ceil(mag);
    const frac = mag - rLow;

    const morphFloat = (src: Float32Array, radius: number): Float32Array => {
      if (radius <= 0) return src;
      const tmp = new Float32Array(total);
      const dst = new Float32Array(total);
      for (let y = 0; y < height; y++) {
        const row = y * width;
        for (let x = 0; x < width; x++) {
          const x0 = Math.max(0, x - radius);
          const x1 = Math.min(width - 1, x + radius);
          let best = dilate ? 0 : 1;
          for (let nx = x0; nx <= x1; nx++) {
            const v = src[row + nx];
            if (dilate ? v > best : v < best) best = v;
          }
          tmp[row + x] = best;
        }
      }
      for (let y = 0; y < height; y++) {
        const y0 = Math.max(0, y - radius);
        const y1 = Math.min(height - 1, y + radius);
        const row = y * width;
        for (let x = 0; x < width; x++) {
          let best = dilate ? 0 : 1;
          for (let ny = y0; ny <= y1; ny++) {
            const v = tmp[ny * width + x];
            if (dilate ? v > best : v < best) best = v;
          }
          dst[row + x] = best;
        }
      }
      return dst;
    };

    const lowAlpha = morphFloat(finalAlpha, rLow);
    const highAlpha = rHigh === rLow ? lowAlpha : morphFloat(finalAlpha, rHigh);
    const shifted = new Float32Array(total);
    for (let i = 0; i < total; i++) {
      const ov = overrideMask ? overrideMask[i] : 0;
      if (ov === 1) {
        shifted[i] = 0;
      } else if (ov === 2) {
        shifted[i] = 1;
      } else {
        shifted[i] = lowAlpha[i] * (1 - frac) + highAlpha[i] * frac;
      }
    }
    finalAlpha = shifted;
  }

  // 8.6. Edge Contrast / Firmness Shaping (0–100, 50 = neutral)
  const rawContrast = Number.isFinite(params.edgeContrast) ? params.edgeContrast : 50;
  const clampedContrast = Math.max(0, Math.min(100, rawContrast));
  if (Math.abs(clampedContrast - 50) >= 1) {
    const contrasted = new Float32Array(total);
    if (clampedContrast > 50) {
      // Tighten semi-transparent edge transitions toward crisp solid boundaries
      const t = (clampedContrast - 50) / 50;
      const halfSpan = Math.max(0.12, 0.5 * (1 - t * 0.74));
      const low = 0.5 - halfSpan;
      const invSpan = 1 / (halfSpan * 2);
      for (let i = 0; i < total; i++) {
        const ov = overrideMask ? overrideMask[i] : 0;
        if (ov === 1) contrasted[i] = 0;
        else if (ov === 2) contrasted[i] = 1;
        else {
          const a = finalAlpha[i];
          if (a <= 0 || a >= 1) contrasted[i] = a;
          else {
            const g = Math.max(0, Math.min(1, (a - low) * invSpan));
            contrasted[i] = g * g * (3 - 2 * g);
          }
        }
      }
    } else {
      // Soften semi-transparent boundary transition subtly
      const t = (50 - clampedContrast) / 50;
      for (let i = 0; i < total; i++) {
        const ov = overrideMask ? overrideMask[i] : 0;
        if (ov === 1) contrasted[i] = 0;
        else if (ov === 2) contrasted[i] = 1;
        else {
          const a = finalAlpha[i];
          if (a <= 0 || a >= 1) contrasted[i] = a;
          else {
            const softened = 0.5 + (a - 0.5) * (1 - t * 0.42);
            contrasted[i] = Math.max(0, Math.min(1, softened));
          }
        }
      }
    }
    finalAlpha = contrasted;
  }

  // 9. Multi-Pass Foreground Color Propagation Decontamination (Despill) & Output Assembly
  // Propagates clean interior foreground RGB outward across the narrow semi-transparent fringe
  // (up to 4px wide) so white, dark, OR colored backdrop halos vanish cleanly without blurring sharp details!
  const despill = Math.max(0, Math.min(1, params.despillStrength / 100));
  const resultRgba = new Uint8ClampedArray(total * 4);
  const alphaRgba = new Uint8ClampedArray(total * 4);

  let cleanR: Float32Array | null = null;
  let cleanG: Float32Array | null = null;
  let cleanB: Float32Array | null = null;
  let cleanValid: Uint8Array | null = null;

  if (despill > 0.05) {
    cleanR = new Float32Array(total);
    cleanG = new Float32Array(total);
    cleanB = new Float32Array(total);
    cleanValid = new Uint8Array(total);

    const edgePixels: number[] = [];
    for (let i = 0; i < total; i++) {
      const a = finalAlpha[i];
      if (a >= 0.97) {
        const idx = i * 4;
        cleanR[i] = rgba[idx];
        cleanG[i] = rgba[idx + 1];
        cleanB[i] = rgba[idx + 2];
        cleanValid[i] = 1;
      } else if (a > 0.004) {
        edgePixels.push(i);
      }
    }

    // 4 outward propagation passes strictly over the narrow semi-transparent edge pixel list (super fast!)
    if (edgePixels.length > 0) {
      const nextR = new Float32Array(edgePixels.length);
      const nextG = new Float32Array(edgePixels.length);
      const nextB = new Float32Array(edgePixels.length);
      const nextHit = new Uint8Array(edgePixels.length);

      for (let pass = 0; pass < 4; pass++) {
        let updated = 0;
        for (let k = 0; k < edgePixels.length; k++) {
          const i = edgePixels[k];
          if (cleanValid[i] === 1) {
            nextHit[k] = 0;
            continue;
          }
          const x = i % width;
          const y = (i - x) / width;
          let sr = 0;
          let sg = 0;
          let sb = 0;
          let cnt = 0;

          const y0 = y > 0 ? y - 1 : 0;
          const y1 = y + 1 < height ? y + 1 : height - 1;
          const x0 = x > 0 ? x - 1 : 0;
          const x1 = x + 1 < width ? x + 1 : width - 1;

          for (let ny = y0; ny <= y1; ny++) {
            const nrow = ny * width;
            for (let nx = x0; nx <= x1; nx++) {
              const ni = nrow + nx;
              if (cleanValid[ni] === 1) {
                sr += cleanR[ni];
                sg += cleanG[ni];
                sb += cleanB[ni];
                cnt++;
              }
            }
          }

          if (cnt > 0) {
            nextR[k] = sr / cnt;
            nextG[k] = sg / cnt;
            nextB[k] = sb / cnt;
            nextHit[k] = 1;
            updated++;
          } else {
            nextHit[k] = 0;
          }
        }
        if (updated === 0) break;
        for (let k = 0; k < edgePixels.length; k++) {
          if (nextHit[k] === 1) {
            const i = edgePixels[k];
            cleanR[i] = nextR[k];
            cleanG[i] = nextG[k];
            cleanB[i] = nextB[k];
            cleanValid[i] = 1;
          }
        }
      }
    }
  }

  let transparentCount = 0;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const i = row + x;
      const idx = i * 4;
      const aNorm = finalAlpha[i];
      const aByte = Math.max(0, Math.min(255, Math.round(aNorm * 255)));

      let r = rgba[idx];
      let g = rgba[idx + 1];
      let b = rgba[idx + 2];

      if (aByte === 0) {
        transparentCount++;
        resultRgba[idx] = 0;
        resultRgba[idx + 1] = 0;
        resultRgba[idx + 2] = 0;
        resultRgba[idx + 3] = 0;
      } else {
        if (aByte > 12) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }

        if (cleanValid && cleanR && cleanG && cleanB && aByte < 248 && cleanValid[i] === 1) {
          const blend = despill * (1 - aNorm * 0.72);
          r = Math.round(r * (1 - blend) + cleanR[i] * blend);
          g = Math.round(g * (1 - blend) + cleanG[i] * blend);
          b = Math.round(b * (1 - blend) + cleanB[i] * blend);
        }

        resultRgba[idx] = r;
        resultRgba[idx + 1] = g;
        resultRgba[idx + 2] = b;
        resultRgba[idx + 3] = aByte;
      }

      alphaRgba[idx] = aByte;
      alphaRgba[idx + 1] = aByte;
      alphaRgba[idx + 2] = aByte;
      alphaRgba[idx + 3] = 255;
    }
  }

  const cropBounds: CropBounds | null =
    maxX >= minX && maxY >= minY
      ? { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 }
      : null;

  return {
    resultRgba,
    alphaRgba,
    cropBounds,
    transparencyPercent: Number(((transparentCount / total) * 100).toFixed(1)),
    processingMs: Math.max(1, Math.round(performance.now() - t0)),
  };
}

function resolveExportFill(exportConfig: ExportConfig, effectiveFormat: 'png' | 'jpeg' | 'webp'): string | null {
  if (exportConfig.backgroundMode === 'white') return '#FFFFFF';
  if (exportConfig.backgroundMode === 'black') return '#000000';
  if (exportConfig.backgroundMode === 'custom') {
    const raw = exportConfig.customBackgroundColor?.trim() ?? '';
    return /^#[0-9a-fA-F]{6}$/.test(raw) ? raw : '#FFFFFF';
  }
  return effectiveFormat === 'jpeg' ? '#FFFFFF' : null;
}

let cachedWebpEncodeSupport: boolean | null = null;

export function supportsWebpEncoding(): boolean {
  if (cachedWebpEncodeSupport !== null) return cachedWebpEncodeSupport;
  if (typeof document === 'undefined') {
    cachedWebpEncodeSupport = true;
    return true;
  }
  try {
    const c = document.createElement('canvas');
    c.width = 1;
    c.height = 1;
    const ok = c.toDataURL('image/webp').startsWith('data:image/webp');
    c.width = 0;
    c.height = 0;
    cachedWebpEncodeSupport = ok;
    return ok;
  } catch {
    cachedWebpEncodeSupport = false;
    return false;
  }
}

export async function renderFramedExportBlob(
  resultUrl: string,
  origWidth: number,
  origHeight: number,
  cropBounds: CropBounds | null,
  exportConfig: ExportConfig,
  overrideFormat?: 'png' | 'jpeg' | 'webp'
): Promise<{ blob: Blob; width: number; height: number; actualFormat: 'png' | 'jpeg' | 'webp' }> {
  const img = await loadHtmlImage(resultUrl);
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Falha ao inicializar contexto Canvas 2D para exportação.');

  const effectiveFormat: 'png' | 'jpeg' | 'webp' =
    overrideFormat ?? (exportConfig.format === 'pdf' ? 'jpeg' : exportConfig.format);
  const bgFill = resolveExportFill(exportConfig, effectiveFormat);

  let drawFn: () => void;

  if (exportConfig.mode === 'original' || !cropBounds) {
    canvas.width = origWidth;
    canvas.height = origHeight;
    drawFn = () => ctx.drawImage(img, 0, 0, origWidth, origHeight);
  } else {
    const marginFrac = Math.max(0, Math.min(0.35, exportConfig.marginPercent / 100));
    const bw = cropBounds.width;
    const bh = cropBounds.height;

    if (exportConfig.mode === 'autocrop') {
      const padX = Math.round(bw * marginFrac);
      const padY = Math.round(bh * marginFrac);
      canvas.width = bw + padX * 2;
      canvas.height = bh + padY * 2;
      drawFn = () => ctx.drawImage(img, cropBounds.x, cropBounds.y, bw, bh, padX, padY, bw, bh);
    } else {
      const fixedSize =
        exportConfig.squareSizePx && exportConfig.squareSizePx >= 128
          ? Math.round(exportConfig.squareSizePx)
          : 0;
      if (fixedSize > 0) {
        canvas.width = fixedSize;
        canvas.height = fixedSize;
        const innerBox = Math.max(16, Math.round(fixedSize * (1 - marginFrac * 2)));
        const scale = Math.min(innerBox / Math.max(1, bw), innerBox / Math.max(1, bh));
        const dw = Math.max(1, Math.round(bw * scale));
        const dh = Math.max(1, Math.round(bh * scale));
        const dx = Math.round((fixedSize - dw) / 2);
        const dy = Math.round((fixedSize - dh) / 2);
        drawFn = () => {
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, cropBounds.x, cropBounds.y, bw, bh, dx, dy, dw, dh);
        };
      } else {
        const maxSide = Math.max(bw, bh);
        const pad = Math.round(maxSide * marginFrac);
        const squareSize = maxSide + pad * 2;
        canvas.width = squareSize;
        canvas.height = squareSize;
        const dx = Math.round((squareSize - bw) / 2);
        const dy = Math.round((squareSize - bh) / 2);
        drawFn = () => ctx.drawImage(img, cropBounds.x, cropBounds.y, bw, bh, dx, dy, bw, bh);
      }
    }
  }

  if (bgFill) {
    ctx.fillStyle = bgFill;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  drawFn();

  const mimeType =
    effectiveFormat === 'jpeg'
      ? 'image/jpeg'
      : effectiveFormat === 'webp'
        ? 'image/webp'
        : 'image/png';
  const qualityNorm = Math.max(0.5, Math.min(1, (exportConfig.quality ?? 92) / 100));

  const outWidth = canvas.width;
  const outHeight = canvas.height;

  let rawBlob: Blob;
  try {
    rawBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => {
          if (b) resolve(b);
          else reject(new Error(`Falha ao gerar arquivo ${effectiveFormat.toUpperCase()}.`));
        },
        mimeType,
        effectiveFormat === 'png' ? 1 : qualityNorm
      );
    });
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }

  // Safari < 16 silently falls back to image/png when image/webp is unsupported
  const actualFormat: 'png' | 'jpeg' | 'webp' =
    effectiveFormat === 'webp' && rawBlob.type === 'image/png' ? 'png' : effectiveFormat;

  const opTag = buildExportOperationTag({ ...exportConfig, format: actualFormat });
  const blob = await embedLabCutMetadataBlob(rawBlob, actualFormat, opTag, {
    width: outWidth,
    height: outHeight,
    hasAlpha: bgFill === null,
  });

  return { blob, width: outWidth, height: outHeight, actualFormat };
}

export async function renderFramedPngBlob(
  resultUrl: string,
  origWidth: number,
  origHeight: number,
  cropBounds: CropBounds | null,
  exportConfig: ExportConfig
): Promise<Blob> {
  const { blob } = await renderFramedExportBlob(
    resultUrl,
    origWidth,
    origHeight,
    cropBounds,
    exportConfig,
    'png'
  );
  return blob;
}

export function loadHtmlImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Não foi possível carregar a imagem: ${url}`));
    img.src = url;
  });
}

export function sampleAverageLabAt(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  cx: number,
  cy: number,
  radius = 2
): { l: number; a: number; b: number; hex: string } {
  const x0 = Math.max(0, Math.round(cx) - radius);
  const x1 = Math.min(width - 1, Math.round(cx) + radius);
  const y0 = Math.max(0, Math.round(cy) - radius);
  const y1 = Math.min(height - 1, Math.round(cy) + radius);

  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let count = 0;

  for (let y = y0; y <= y1; y++) {
    const row = y * width;
    for (let x = x0; x <= x1; x++) {
      const idx = (row + x) * 4;
      sumR += rgba[idx];
      sumG += rgba[idx + 1];
      sumB += rgba[idx + 2];
      count++;
    }
  }

  const avgR = Math.round(sumR / Math.max(1, count));
  const avgG = Math.round(sumG / Math.max(1, count));
  const avgB = Math.round(sumB / Math.max(1, count));
  const [l, a, b] = rgbToLab(avgR, avgG, avgB);
  return { l, a, b, hex: rgbToHex(avgR, avgG, avgB) };
}

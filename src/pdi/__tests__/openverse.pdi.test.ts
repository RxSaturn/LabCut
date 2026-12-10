import fs from 'node:fs';
import path from 'node:path';
import jpeg from 'jpeg-js';
import { describe, expect, it } from 'vitest';
import { buildLabCache, runPdiPipeline } from '../engine';
import { DEFAULT_PDI_PARAMS, SAMPLE_ASSETS } from '../types';

function loadJpegRgba(filePath: string): { width: number; height: number; rgba: Uint8ClampedArray } {
  const { width, height, data } = jpeg.decode(fs.readFileSync(filePath), {
    useTArray: true,
    formatAsRGBA: true,
    maxMemoryUsageInMB: 128,
  });
  return { width, height, rgba: new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength) };
}


function regionMeanAlpha(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  rx0: number,
  ry0: number,
  rx1: number,
  ry1: number
): number {
  const x0 = Math.max(0, Math.floor(rx0 * width));
  const y0 = Math.max(0, Math.floor(ry0 * height));
  const x1 = Math.min(width - 1, Math.ceil(rx1 * width));
  const y1 = Math.min(height - 1, Math.ceil(ry1 * height));
  let sum = 0;
  let count = 0;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      sum += rgba[(y * width + x) * 4 + 3];
      count++;
    }
  }
  return count > 0 ? sum / count : 0;
}

describe('@smoke Openverse CC0 sample catalog & calibrated PDI algorithms', () => {
  it('provides 9 valid local Openverse CC0 JPEG samples with bilingual metadata', () => {
    expect(SAMPLE_ASSETS).toHaveLength(9);
    for (const sample of SAMPLE_ASSETS) {
      expect(sample.license).toBe('CC0 1.0');
      expect(sample.credit).toContain('Openverse');
      expect(sample.title.length).toBeGreaterThan(2);
      expect(sample.titleEn.length).toBeGreaterThan(2);
      expect(sample.subtitle.length).toBeGreaterThan(5);
      expect(sample.subtitleEn.length).toBeGreaterThan(5);

      const diskPath = path.join(process.cwd(), 'public', sample.url.replace(/^\//, ''));
      expect(fs.existsSync(diskPath)).toBe(true);
      const header = fs.readFileSync(diskPath).subarray(0, 3);
      // Verify standard JPEG SOI magic bytes (FF D8 FF), not mislabeled WebP
      expect(Array.from(header)).toEqual([0xff, 0xd8, 0xff]);
    }
  });

  it('removes hue-invariant cast shadows on colored studio backdrops', () => {
    const width = 112;
    const height = 96;
    const rgba = new Uint8ClampedArray(width * height * 4);

    // Sky-blue studio paper (#6AA8E8) + darker/deeper blue cast shadow with soft 4px penumbra + dark camera body
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        const isSubject = x >= 28 && x <= 84 && y >= 20 && y <= 60;
        if (isSubject) {
          const grain = ((x * 3 + y * 5) % 7) * 3;
          rgba[idx] = 28 + grain;
          rgba[idx + 1] = 28 + grain;
          rgba[idx + 2] = 30 + grain;
        } else {
          // Soft penumbra cast shadow directly beneath the camera body
          const dx = Math.max(0, 32 - x, x - 86);
          const dy = Math.max(0, 61 - y, y - 74);
          const dist = Math.hypot(dx, dy);
          const s = Math.max(0, Math.min(1, 1 - dist / 5));
          rgba[idx] = Math.round(106 - s * 46);
          rgba[idx + 1] = Math.round(168 - s * 52);
          rgba[idx + 2] = Math.round(232 - s * 42);
        }
        rgba[idx + 3] = 255;
      }
    }

    const cache = buildLabCache(rgba, width, height);
    expect(cache.rawField.coons.confidence).toBeGreaterThan(0.8);

    const out = runPdiPipeline(cache, { ...DEFAULT_PDI_PARAMS, extraColors: [] }, null);
    // Subject center solid
    expect(regionMeanAlpha(out.resultRgba, width, height, 0.35, 0.3, 0.65, 0.52)).toBeGreaterThan(240);
    // Colored cast shadow beneath subject removed
    expect(regionMeanAlpha(out.resultRgba, width, height, 0.38, 0.68, 0.68, 0.76)).toBeLessThan(20);
    // Sky-blue background removed
    expect(regionMeanAlpha(out.resultRgba, width, height, 0.02, 0.02, 0.12, 0.15)).toBeLessThan(5);
  });

  it('extracts vibrant subjects cleanly from pure dark backdrops with color despill', () => {
    const width = 96;
    const height = 96;
    const rgba = new Uint8ClampedArray(width * height * 4);

    // Pure black backdrop (#08080A) + vibrant orange flower circle with 1px dark anti-aliased fringe
    const cx = width / 2;
    const cy = height / 2;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        const dist = Math.hypot(x - cx, y - cy);
        if (dist <= 24) {
          rgba[idx] = 242;
          rgba[idx + 1] = 112;
          rgba[idx + 2] = 24;
        } else if (dist <= 26) {
          // Simulated dark anti-aliased edge
          const t = (26 - dist) / 2;
          rgba[idx] = Math.round(8 + t * 234);
          rgba[idx + 1] = Math.round(8 + t * 104);
          rgba[idx + 2] = Math.round(10 + t * 14);
        } else {
          rgba[idx] = 8;
          rgba[idx + 1] = 8;
          rgba[idx + 2] = 10;
        }
        rgba[idx + 3] = 255;
      }
    }

    const cache = buildLabCache(rgba, width, height);
    const out = runPdiPipeline(cache, { ...DEFAULT_PDI_PARAMS, despillStrength: 85 }, null);

    expect(regionMeanAlpha(out.resultRgba, width, height, 0.4, 0.4, 0.6, 0.6)).toBeGreaterThan(245);
    expect(regionMeanAlpha(out.resultRgba, width, height, 0.02, 0.02, 0.12, 0.12)).toBeLessThan(5);

    // Verify semi-transparent fringe pixels are despilled toward bright orange (R > 160), not black!
    let fringeCount = 0;
    let fringeRedSum = 0;
    for (let i = 0; i < width * height; i++) {
      const a = out.resultRgba[i * 4 + 3];
      if (a >= 30 && a <= 220) {
        fringeCount++;
        fringeRedSum += out.resultRgba[i * 4];
      }
    }
    if (fringeCount > 0) {
      expect(fringeRedSum / fringeCount).toBeGreaterThan(150);
    }
  });

  it('detects smooth studio luminance gradients via Coons-patch field and segments cleanly', () => {
    const width = 100;
    const height = 100;
    const rgba = new Uint8ClampedArray(width * height * 4);

    // Dark-to-light vertical studio sweep (gray 45 at top -> gray 215 at bottom) + cobalt blue object
    for (let y = 0; y < height; y++) {
      const bg = Math.round(45 + (y / (height - 1)) * 170);
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        const dist = Math.hypot(x - 50, y - 52);
        if (dist <= 24) {
          rgba[idx] = 24;
          rgba[idx + 1] = 92;
          rgba[idx + 2] = 178;
        } else {
          rgba[idx] = bg;
          rgba[idx + 1] = bg;
          rgba[idx + 2] = bg;
        }
        rgba[idx + 3] = 255;
      }
    }

    const cache = buildLabCache(rgba, width, height);
    expect(cache.rawField.coons.isStudioGradient).toBe(true);
    expect(cache.rawField.coons.confidence).toBeGreaterThan(0.85);

    const out = runPdiPipeline(cache, { ...DEFAULT_PDI_PARAMS, extraColors: [] }, null);
    expect(regionMeanAlpha(out.resultRgba, width, height, 0.4, 0.42, 0.6, 0.62)).toBeGreaterThan(245);
    expect(regionMeanAlpha(out.resultRgba, width, height, 0.02, 0.02, 0.15, 0.15)).toBeLessThan(5);
    expect(regionMeanAlpha(out.resultRgba, width, height, 0.02, 0.85, 0.15, 0.98)).toBeLessThan(5);
  });

  it('opens smooth pass-through holes while protecting textured white emblems', () => {
    const width = 128;
    const height = 96;
    const rgba = new Uint8ClampedArray(width * height * 4);

    // Pure white backdrop (245) + dark casing containing:
    // Left side: smooth pass-through hole showing backdrop (245)
    // Right side: white printed emblem patch with crisp dark text stripes (high SML)
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        const inBody = x >= 18 && x <= 110 && y >= 18 && y <= 78;
        const inPassThroughHole = x >= 32 && x <= 50 && y >= 36 && y <= 60;
        const inLogoBox = x >= 72 && x <= 96 && y >= 38 && y <= 58;
        if (!inBody || inPassThroughHole) {
          rgba[idx] = 245;
          rgba[idx + 1] = 245;
          rgba[idx + 2] = 245;
        } else if (inLogoBox) {
          // High-frequency crisp black/white printed lettering across the emblem
          const isInk = (x % 3 === 0 || y % 3 === 0) && x >= 73 && x <= 95 && y >= 39 && y <= 57;
          const v = isInk ? 36 : 238;
          rgba[idx] = v;
          rgba[idx + 1] = v;
          rgba[idx + 2] = v;
        } else {
          rgba[idx] = 26;
          rgba[idx + 1] = 26;
          rgba[idx + 2] = 30;
        }
        rgba[idx + 3] = 255;
      }
    }

    const cache = buildLabCache(rgba, width, height);
    const out = runPdiPipeline(cache, { ...DEFAULT_PDI_PARAMS, removeInternalHoles: true }, null);

    // Smooth pass-through hole opened
    expect(regionMeanAlpha(out.resultRgba, width, height, 0.28, 0.42, 0.36, 0.56)).toBeLessThan(20);
    // Textured printed logo protected
    expect(regionMeanAlpha(out.resultRgba, width, height, 0.58, 0.43, 0.72, 0.56)).toBeGreaterThan(220);
  });

  it('inpaints border-touching foreground intrusions in Coons field without leaving white streaks', () => {
    const width = 100;
    const height = 120;
    const rgba = new Uint8ClampedArray(width * height * 4);

    // Pure white studio backdrop + warm skin-tone arm entering from the left border holding a brown neck
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        const isArm = x <= 52 && y >= 46 && y <= 60;
        const isInstrument = x >= 44 && x <= 68 && y >= 18 && y <= 104;
        if (isArm) {
          rgba[idx] = 204;
          rgba[idx + 1] = 154;
          rgba[idx + 2] = 118;
        } else if (isInstrument) {
          rgba[idx] = 104;
          rgba[idx + 1] = 62;
          rgba[idx + 2] = 44;
        } else {
          rgba[idx] = 255;
          rgba[idx + 1] = 255;
          rgba[idx + 2] = 255;
        }
        rgba[idx + 3] = 255;
      }
    }

    const cache = buildLabCache(rgba, width, height);
    // Robust border bridging must NOT misclassify the arm intrusion as a vertical studio gradient!
    expect(cache.rawField.coons.isStudioGradient).toBe(false);

    const out = runPdiPipeline(cache, { ...DEFAULT_PDI_PARAMS, extraColors: [] }, null);
    // White backdrop immediately under the wrist/arm must stay 100% transparent (no phantom triangle!)
    expect(regionMeanAlpha(out.resultRgba, width, height, 0.08, 0.55, 0.36, 0.68)).toBeLessThan(15);
    // Instrument body solid
    expect(regionMeanAlpha(out.resultRgba, width, height, 0.48, 0.62, 0.64, 0.80)).toBeGreaterThan(240);
  });

  it('suppresses same-hue specular highlights on textured colored backdrops while keeping contrasting subjects', () => {
    const width = 112;
    const height = 96;
    const rgba = new Uint8ClampedArray(width * height * 4);

    // Textured metallic deep blue ribbed backdrop (non-planar diagonal bokeh lighting so coonsConf < 0.45)
    // + bright cyan-blue specular pool underneath + vivid orange fruit
    const cx = 56;
    const cy = 44;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        const dist = Math.hypot(x - cx, y - cy);
        if (dist <= 22) {
          rgba[idx] = 236;
          rgba[idx + 1] = 104;
          rgba[idx + 2] = 14;
        } else {
          const isBokehHighlight = x >= 80 && y <= 24;
          const rib = y >= 48 ? (y % 2 === 0 ? 1 : -1) * 14 : 0;
          const isSpecular = x >= 26 && x <= 86 && y >= 66 && y <= 84;
          const scale = isSpecular ? 1.42 : isBokehHighlight ? 1.35 : 1.0;
          rgba[idx] = Math.max(0, Math.min(255, Math.round(14 * scale + rib * 0.25)));
          rgba[idx + 1] = Math.max(0, Math.min(255, Math.round(78 * scale + rib * 0.85)));
          rgba[idx + 2] = Math.max(0, Math.min(255, Math.round(130 * scale + rib)));
        }
        rgba[idx + 3] = 255;
      }
    }

    const cache = buildLabCache(rgba, width, height);
    const out = runPdiPipeline(cache, { ...DEFAULT_PDI_PARAMS, extraColors: [] }, null);

    // Orange fruit center solid
    expect(regionMeanAlpha(out.resultRgba, width, height, 0.44, 0.38, 0.56, 0.52)).toBeGreaterThan(240);
    // Bright same-hue specular ribbed zone beneath orange suppressed
    expect(regionMeanAlpha(out.resultRgba, width, height, 0.32, 0.75, 0.68, 0.86)).toBeLessThan(35);
  });

  it('protects sharp textured foregrounds touching the bottom edge when a clean backdrop edge exists', () => {
    const width = 100;
    const height = 100;
    const rgba = new Uint8ClampedArray(width * height * 4);

    // Clean pure-white upper backdrop + sharp textured red/green produce filling bottom edge
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        if (y >= 46) {
          const tex = ((x * 5 + y * 7) % 11) * 8;
          if (x < 50) {
            rgba[idx] = Math.min(255, 42 + tex);
            rgba[idx + 1] = Math.min(255, 138 + tex);
            rgba[idx + 2] = Math.min(255, 34 + Math.round(tex * 0.4));
          } else {
            rgba[idx] = Math.min(255, 200 + Math.round(tex * 0.5));
            rgba[idx + 1] = Math.min(255, 36 + tex);
            rgba[idx + 2] = Math.min(255, 28 + Math.round(tex * 0.4));
          }
        } else {
          rgba[idx] = 255;
          rgba[idx + 1] = 255;
          rgba[idx + 2] = 255;
        }
        rgba[idx + 3] = 255;
      }
    }

    const cache = buildLabCache(rgba, width, height);
    const out = runPdiPipeline(cache, { ...DEFAULT_PDI_PARAMS, extraColors: [] }, null);

    // Clean top backdrop removed
    expect(regionMeanAlpha(out.resultRgba, width, height, 0.1, 0.05, 0.9, 0.35)).toBeLessThan(10);
    // Red & green produce touching the bottom edge must stay solid foreground!
    expect(regionMeanAlpha(out.resultRgba, width, height, 0.12, 0.6, 0.42, 0.94)).toBeGreaterThan(220);
    expect(regionMeanAlpha(out.resultRgba, width, height, 0.58, 0.6, 0.88, 0.94)).toBeGreaterThan(220);
  });

  it('handles diffuse multi-directional lighting gradients without eroding matte subjects', () => {
    const width = 112;
    const height = 96;
    const rgba = new Uint8ClampedArray(width * height * 4);

    // Smooth diagonal diffuse studio lighting falloff (bright upper-left 238 -> softer lower-right 178)
    // + warm terracotta matte ceramic vessel in center
    const cx = 56;
    const cy = 48;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        const dist = Math.hypot((x - cx) * 1.15, (y - cy) * 0.9);
        if (dist <= 22) {
          // Subtle diffuse shading across terracotta body
          const shade = 1 - ((x - cx) * 0.008 + (y - cy) * 0.006);
          rgba[idx] = Math.max(0, Math.min(255, Math.round(166 * shade)));
          rgba[idx + 1] = Math.max(0, Math.min(255, Math.round(92 * shade)));
          rgba[idx + 2] = Math.max(0, Math.min(255, Math.round(58 * shade)));
        } else {
          const u = x / (width - 1);
          const v = y / (height - 1);
          const bgL = Math.round(238 - u * 34 - v * 28);
          rgba[idx] = bgL;
          rgba[idx + 1] = bgL - 2;
          rgba[idx + 2] = bgL - 5;
        }
        rgba[idx + 3] = 255;
      }
    }

    const cache = buildLabCache(rgba, width, height);
    expect(cache.rawField.coons.confidence).toBeGreaterThan(0.8);

    const out = runPdiPipeline(cache, { ...DEFAULT_PDI_PARAMS, flatFieldNormalization: true, extraColors: [] }, null);
    // Matte ceramic vessel solid
    expect(regionMeanAlpha(out.resultRgba, width, height, 0.42, 0.38, 0.58, 0.62)).toBeGreaterThan(240);
    // Both bright upper-left and darker lower-right diffused corners completely removed
    expect(regionMeanAlpha(out.resultRgba, width, height, 0.02, 0.02, 0.14, 0.14)).toBeLessThan(8);
    expect(regionMeanAlpha(out.resultRgba, width, height, 0.86, 0.86, 0.98, 0.98)).toBeLessThan(8);
  });

  it('clears wide feathered soft penumbra shadows under diffused studio lighting', () => {
    const width = 120;
    const height = 96;
    const rgba = new Uint8ClampedArray(width * height * 4);

    // Light neutral diffused backdrop (#E6E6E8) + glossy cobalt object + wide soft Gaussian-like penumbra beneath
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        const dObj = Math.hypot((x - 60) * 0.9, (y - 42) * 1.15);
        if (dObj <= 22) {
          // Cobalt body with soft specular highlight on upper-left
          const dSpec = Math.hypot(x - 51, y - 34);
          const spec = Math.max(0, 1 - dSpec / 6) * 120;
          rgba[idx] = Math.min(255, Math.round(18 + spec));
          rgba[idx + 1] = Math.min(255, Math.round(44 + spec));
          rgba[idx + 2] = Math.min(255, Math.round(142 + spec * 0.8));
        } else {
          // Wide soft feathered elliptical shadow extending below & right of the base
          const dShad = Math.hypot((x - 66) / 30, (y - 68) / 12);
          const penumbra = Math.exp(-dShad * dShad * 1.6);
          const v = Math.round(230 - penumbra * 88);
          rgba[idx] = v;
          rgba[idx + 1] = v;
          rgba[idx + 2] = Math.min(255, v + 2);
        }
        rgba[idx + 3] = 255;
      }
    }

    const cache = buildLabCache(rgba, width, height);
    const out = runPdiPipeline(cache, { ...DEFAULT_PDI_PARAMS, shadowSuppression: 70, extraColors: [] }, null);

    // Cobalt subject core (including upper-left specular highlight) preserved solid
    expect(regionMeanAlpha(out.resultRgba, width, height, 0.42, 0.34, 0.58, 0.52)).toBeGreaterThan(240);
    // Wide feathered soft shadow zone underneath removed
    expect(regionMeanAlpha(out.resultRgba, width, height, 0.40, 0.70, 0.72, 0.82)).toBeLessThan(20);
  });

  it('preserves sharp reflective chrome objects on neutral gray sweeps while suppressing faint tabletop reflections', () => {
    const width = 112;
    const height = 104;
    const rgba = new Uint8ClampedArray(width * height * 4);

    // Smooth neutral mid-gray studio sweep (L≈47 -> RGB 114)
    // + sharp polished silver/chrome cylinder whose reflected tones cross the exact gray backdrop luminance
    // + faint low-contrast mirror reflection on the studio table underneath
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        const inChromeBody = x >= 34 && x <= 78 && y >= 18 && y <= 66;
        const inTableReflection = x >= 38 && x <= 74 && y >= 72 && y <= 88;
        if (inChromeBody) {
          // High-frequency vertical specular chrome bands spanning dark (28) through mid-gray (114) to bright specular (238)
          const stripe = Math.sin((x - 34) * 0.65) * 0.5 + 0.5;
          const flute = ((x + y) % 4 === 0 ? 18 : -12);
          const v = Math.max(20, Math.min(242, Math.round(32 + stripe * 195 + flute)));
          rgba[idx] = v;
          rgba[idx + 1] = v;
          rgba[idx + 2] = v;
        } else if (inTableReflection) {
          // Smooth, faint low-contrast neutral reflection fading downward into the gray table
          const fade = 1 - (y - 72) / 18;
          const v = Math.round(114 - fade * 18);
          rgba[idx] = v;
          rgba[idx + 1] = v;
          rgba[idx + 2] = v;
        } else {
          rgba[idx] = 114;
          rgba[idx + 1] = 114;
          rgba[idx + 2] = 114;
        }
        rgba[idx + 3] = 255;
      }
    }

    const cache = buildLabCache(rgba, width, height);
    expect(cache.rawField.coons.confidence).toBeGreaterThan(0.85);
    const out = runPdiPipeline(cache, { ...DEFAULT_PDI_PARAMS, extraColors: [] }, null);

    // Polished chrome body preserved solid even though it shares neutral gray chromaticity with the backdrop
    expect(regionMeanAlpha(out.resultRgba, width, height, 0.36, 0.24, 0.64, 0.58)).toBeGreaterThan(220);
    // Faint tabletop reflection underneath cleanly suppressed
    expect(regionMeanAlpha(out.resultRgba, width, height, 0.38, 0.75, 0.62, 0.86)).toBeLessThan(25);
    // Smooth studio gray corners removed
    expect(regionMeanAlpha(out.resultRgba, width, height, 0.02, 0.02, 0.14, 0.14)).toBeLessThan(5);
  });

  it('validates real Openverse CC0 sample cutouts end-to-end', () => {
    // End-to-end validation across all 9 saved /public/samples/*.jpg assets
    for (const sample of SAMPLE_ASSETS) {
      const diskPath = path.join(process.cwd(), 'public', sample.url.replace(/^\//, ''));
      const { width, height, rgba } = loadJpegRgba(diskPath);
      const cache = buildLabCache(rgba, width, height);
      const out = runPdiPipeline(cache, { ...DEFAULT_PDI_PARAMS, extraColors: [] }, null);

      expect(out.cropBounds).not.toBeNull();
      expect(out.transparencyPercent).toBeGreaterThan(45);
      expect(out.transparencyPercent).toBeLessThan(91);

      // Clean exterior backdrop corners (top-right and bottom-right are clear backdrop across all 9 scenes)
      expect(regionMeanAlpha(out.resultRgba, width, height, 0.94, 0.0, 1.0, 0.06)).toBeLessThan(12);
      expect(regionMeanAlpha(out.resultRgba, width, height, 0.94, 0.94, 1.0, 1.0)).toBeLessThan(12);

      // Per-sample critical invariants:
      if (sample.name === 'bule-porcelana-gradiente.jpg') {
        expect(cache.rawField.coons.isStudioGradient).toBe(true);
        // Porcelain teapot body solid
        expect(regionMeanAlpha(out.resultRgba, width, height, 0.4, 0.5, 0.6, 0.68)).toBeGreaterThan(240);
      } else if (sample.name === 'camera-vintage-azul.jpg') {
        // Camera lens solid + cast shadow region below camera body removed
        expect(regionMeanAlpha(out.resultRgba, width, height, 0.35, 0.45, 0.48, 0.62)).toBeGreaterThan(240);
        expect(regionMeanAlpha(out.resultRgba, width, height, 0.12, 0.86, 0.55, 0.96)).toBeLessThan(15);
      } else if (sample.name === 'relogio-bolso-prata.jpg') {
        // White watch dial solid & top bow ring hole opened
        expect(regionMeanAlpha(out.resultRgba, width, height, 0.35, 0.58, 0.65, 0.78)).toBeGreaterThan(240);
        expect(regionMeanAlpha(out.resultRgba, width, height, 0.45, 0.08, 0.55, 0.14)).toBeLessThan(20);
      } else if (sample.name === 'fone-marshall-studio.jpg') {
        // Open pass-through gap between earcup and metal headband wire transparent, earcup + white logo solid
        expect(regionMeanAlpha(out.resultRgba, width, height, 0.56, 0.48, 0.585, 0.52)).toBeLessThan(48);
        expect(regionMeanAlpha(out.resultRgba, width, height, 0.35, 0.42, 0.46, 0.52)).toBeGreaterThan(220);
      } else if (sample.name === 'lirio-laranja-fundo-escuro.jpg') {
        // Lily core solid & bottom-right dark corner transparent
        expect(regionMeanAlpha(out.resultRgba, width, height, 0.38, 0.46, 0.56, 0.62)).toBeGreaterThan(235);
        expect(regionMeanAlpha(out.resultRgba, width, height, 0.88, 0.88, 1.0, 1.0)).toBeLessThan(10);
      } else if (sample.name === 'maca-vermelha-estudio.jpg') {
        // Apple body solid
        expect(regionMeanAlpha(out.resultRgba, width, height, 0.38, 0.38, 0.62, 0.62)).toBeGreaterThan(245);
      } else if (sample.name === 'jarro-prata-difuso.jpg') {
        // Diffuse multi-angle wall shadows removed & metallic silver pitcher body solid
        expect(regionMeanAlpha(out.resultRgba, width, height, 0.35, 0.55, 0.65, 0.8)).toBeGreaterThan(245);
        expect(regionMeanAlpha(out.resultRgba, width, height, 0.82, 0.45, 0.98, 0.9)).toBeLessThan(15);
      } else if (sample.name === 'bule-cobalto-sombras.jpg') {
        // Glazed cobalt body solid & wide soft feathered base shadows removed
        expect(regionMeanAlpha(out.resultRgba, width, height, 0.36, 0.45, 0.64, 0.72)).toBeGreaterThan(245);
        expect(regionMeanAlpha(out.resultRgba, width, height, 0.72, 0.82, 0.95, 0.96)).toBeLessThan(15);
        expect(regionMeanAlpha(out.resultRgba, width, height, 0.42, 0.88, 0.6, 0.98)).toBeLessThan(15);
      } else if (sample.name === 'chaleira-bronze-acrilico.jpg') {
        // Metallic bronze vessel solid & transparent reflective acrylic stand cleanly removed
        expect(regionMeanAlpha(out.resultRgba, width, height, 0.42, 0.45, 0.62, 0.72)).toBeGreaterThan(245);
        expect(regionMeanAlpha(out.resultRgba, width, height, 0.25, 0.82, 0.38, 0.96)).toBeLessThan(10);
        expect(regionMeanAlpha(out.resultRgba, width, height, 0.7, 0.82, 0.84, 0.96)).toBeLessThan(10);
      }
    }
  }, 40000);
});

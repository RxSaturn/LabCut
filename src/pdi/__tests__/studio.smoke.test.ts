import { describe, expect, it } from 'vitest';
import {
  applyItemSelection,
  buildExportOperationTag,
  buildSignedExportFilename,
  computeBrushWheelRadius,
  computeWheelZoom,
  deduplicateFilename,
  formatIndicesAsRange,
  MAX_BRUSH_RADIUS,
  MAX_ZOOM,
  MIN_BRUSH_RADIUS,
  MIN_ZOOM,
  navigateBatchIndex,
  parsePageRangeExpression,
  reconcileSelectionAfterRemoval,
  reorderById,
  resolveBatchTargets,
  resolveExportBackgroundHex,
  resolveExportItems,
  type SelectionState,
} from '../batchOperations';
import { buildMultiPagePdf } from '../pdfBuilder';
import {
  buildLabCutXmpXml,
  injectJpegComment,
  injectPngMetadata,
  injectWebpXmpMetadata,
  LABCUT_SIGNATURE,
  LABCUT_SOFTWARE_NAME,
} from '../exportMetadata';
import { hexToHsv, hsvToHex } from '../../components/ColorWheelPicker';
import {
  buildLabCache,
  rgbToHex,
  rgbToLab,
  runPdiPipeline,
  sampleAverageLabAt,
} from '../engine';
import { DEFAULT_PDI_PARAMS } from '../types';

const IDS = ['img-1', 'img-2', 'img-3', 'img-4', 'img-5'];

describe('@smoke batch selection (click, Ctrl, Shift & edge cases)', () => {
  it('selects a single item on plain click and resets anchor', () => {
    const initial: SelectionState = {
      activeId: 'img-1',
      anchorId: 'img-1',
      selectedIds: ['img-1', 'img-2', 'img-3'],
    };
    const next = applyItemSelection(IDS, initial, 'img-4');
    expect(next).toEqual({
      activeId: 'img-4',
      anchorId: 'img-4',
      selectedIds: ['img-4'],
    });
  });

  it('toggles individual items with Ctrl/Cmd while preserving list order', () => {
    let state: SelectionState = {
      activeId: 'img-2',
      anchorId: 'img-2',
      selectedIds: ['img-2'],
    };

    state = applyItemSelection(IDS, state, 'img-5', { ctrlOrMeta: true });
    expect(state.selectedIds).toEqual(['img-2', 'img-5']);
    expect(state.activeId).toBe('img-5');

    state = applyItemSelection(IDS, state, 'img-1', { ctrlOrMeta: true });
    expect(state.selectedIds).toEqual(['img-1', 'img-2', 'img-5']);
    expect(state.activeId).toBe('img-1');

    // Deselect active item img-1 -> falls back cleanly to remaining item
    state = applyItemSelection(IDS, state, 'img-1', { ctrlOrMeta: true });
    expect(state.selectedIds).toEqual(['img-2', 'img-5']);
    expect(state.activeId).toBe('img-5');
  });

  it('never drops below 1 selected item when Ctrl-clicking the last remaining item', () => {
    const state: SelectionState = {
      activeId: 'img-3',
      anchorId: 'img-3',
      selectedIds: ['img-3'],
    };
    const next = applyItemSelection(IDS, state, 'img-3', { ctrlOrMeta: true });
    expect(next.selectedIds).toEqual(['img-3']);
    expect(next.activeId).toBe('img-3');
  });

  it('selects contiguous forward and backward ranges with Shift+Click', () => {
    const start: SelectionState = {
      activeId: 'img-2',
      anchorId: 'img-2',
      selectedIds: ['img-2'],
    };

    const forward = applyItemSelection(IDS, start, 'img-5', { shift: true });
    expect(forward.selectedIds).toEqual(['img-2', 'img-3', 'img-4', 'img-5']);
    expect(forward.anchorId).toBe('img-2');
    expect(forward.activeId).toBe('img-5');

    // Re-anchoring backwards from the same anchor img-2 to img-1
    const backward = applyItemSelection(IDS, forward, 'img-1', { shift: true });
    expect(backward.selectedIds).toEqual(['img-1', 'img-2']);
    expect(backward.anchorId).toBe('img-2');
    expect(backward.activeId).toBe('img-1');
  });

  it('supports Shift+Ctrl additive range union and handles stale anchors safely', () => {
    const state: SelectionState = {
      activeId: 'img-4',
      anchorId: 'deleted-id',
      selectedIds: ['img-1', 'img-4'],
    };
    const next = applyItemSelection(IDS, state, 'img-5', { shift: true, ctrlOrMeta: true });
    expect(next.selectedIds).toEqual(['img-1', 'img-4', 'img-5']);
    expect(next.anchorId).toBe('img-4');
  });

  it('ignores clicks for non-existent item IDs', () => {
    const state: SelectionState = {
      activeId: 'img-2',
      anchorId: 'img-2',
      selectedIds: ['img-2'],
    };
    expect(applyItemSelection(IDS, state, 'missing-id')).toBe(state);
  });
});

describe('@smoke drag-and-drop reordering', () => {
  const items = IDS.map((id, index) => ({ id, order: index }));

  it('moves an item forward and backward immutably', () => {
    const forward = reorderById(items, 'img-1', 'img-4');
    expect(forward.map((x) => x.id)).toEqual(['img-2', 'img-3', 'img-4', 'img-1', 'img-5']);
    expect(items.map((x) => x.id)).toEqual(IDS); // original untouched

    const backward = reorderById(forward, 'img-5', 'img-2');
    expect(backward.map((x) => x.id)).toEqual(['img-5', 'img-2', 'img-3', 'img-4', 'img-1']);
  });

  it('returns the exact same reference on no-op or invalid IDs', () => {
    expect(reorderById(items, 'img-2', 'img-2')).toBe(items);
    expect(reorderById(items, 'ghost', 'img-2')).toBe(items);
    expect(reorderById(items, 'img-2', 'ghost')).toBe(items);
  });
});

describe('@smoke removal reconciliation, batch target resolution & navigation', () => {
  it('reconciles active and selected IDs after removing active, subset, or all items', () => {
    const current: SelectionState = {
      activeId: 'img-2',
      anchorId: 'img-2',
      selectedIds: ['img-2', 'img-3'],
    };

    const afterRemovingActive = reconcileSelectionAfterRemoval(['img-1', 'img-3', 'img-4'], current);
    expect(afterRemovingActive.activeId).toBe('img-3');
    expect(afterRemovingActive.selectedIds).toEqual(['img-3']);

    const afterRemovingSubset = reconcileSelectionAfterRemoval(['img-1', 'img-4'], current);
    expect(afterRemovingSubset.activeId).toBe('img-1');
    expect(afterRemovingSubset.selectedIds).toEqual(['img-1']);

    const afterRemovingAll = reconcileSelectionAfterRemoval([], current);
    expect(afterRemovingAll).toEqual({ activeId: null, anchorId: null, selectedIds: [] });
  });

  it('targets all items when <=1 selected, and strictly the selected subset when >1 selected', () => {
    const items = IDS.map((id) => ({ id }));

    const single = resolveBatchTargets(items, ['img-2']);
    expect(single.isSubset).toBe(false);
    expect(single.targets.map((t) => t.id)).toEqual(IDS);

    const multi = resolveBatchTargets(items, ['img-4', 'img-2', 'stale-id']);
    expect(multi.isSubset).toBe(true);
    expect(multi.targets.map((t) => t.id)).toEqual(['img-2', 'img-4']);
  });

  it('navigates first, last, prev, and next with wrap-around and empty-list safety', () => {
    expect(navigateBatchIndex(IDS, 'img-3', 'first')).toBe('img-1');
    expect(navigateBatchIndex(IDS, 'img-3', 'last')).toBe('img-5');
    expect(navigateBatchIndex(IDS, 'img-1', 'prev')).toBe('img-5');
    expect(navigateBatchIndex(IDS, 'img-5', 'next')).toBe('img-1');
    expect(navigateBatchIndex(IDS, 'unknown', 'next')).toBe('img-2');
    expect(navigateBatchIndex([], 'img-1', 'next')).toBeNull();
  });
});

describe('@smoke wheel zoom & collision-free export naming', () => {
  it('zooms in on negative deltaY, out on positive deltaY, and clamps to [MIN_ZOOM, MAX_ZOOM]', () => {
    expect(computeWheelZoom(1, -100)).toBeGreaterThan(1);
    expect(computeWheelZoom(1, 100)).toBeLessThan(1);
    expect(computeWheelZoom(MIN_ZOOM, 500)).toBe(MIN_ZOOM);
    expect(computeWheelZoom(MAX_ZOOM, -500)).toBe(MAX_ZOOM);
    expect(computeWheelZoom(1.5, 0)).toBe(1.5);
    expect(computeWheelZoom(1.5, Number.NaN)).toBe(1.5);
  });

  it('adjusts brush radius smoothly via Ctrl+Scroll and clamps to [MIN_BRUSH_RADIUS, MAX_BRUSH_RADIUS]', () => {
    expect(computeBrushWheelRadius(28, -100)).toBe(32);
    expect(computeBrushWheelRadius(28, 100)).toBe(24);
    expect(computeBrushWheelRadius(MIN_BRUSH_RADIUS, 100)).toBe(MIN_BRUSH_RADIUS);
    expect(computeBrushWheelRadius(MAX_BRUSH_RADIUS, -100)).toBe(MAX_BRUSH_RADIUS);
    expect(computeBrushWheelRadius(28, 0)).toBe(28);
    expect(computeBrushWheelRadius(28, Number.NaN)).toBe(28);
  });

  it('deduplicates repeated filenames cleanly while preserving suffixes', () => {
    const used = new Map<string, number>();
    expect(deduplicateFilename('peca.jpg', '_sem_fundo', used)).toBe('peca_sem_fundo.png');
    expect(deduplicateFilename('peca.png', '_sem_fundo', used)).toBe('peca_sem_fundo_2.png');
    expect(deduplicateFilename('peca.webp', '_sem_fundo', used)).toBe('peca_sem_fundo_3.png');
    expect(deduplicateFilename('sem_extensao', '_clean', used)).toBe('sem_extensao_clean.png');
  });
});

describe('@smoke classical PDI engine pipeline', () => {
  it('converts sRGB <-> Hex & CIELAB accurately and samples neighborhood average', () => {
    expect(rgbToHex(244, 71, 8)).toBe('#F44708');
    const [lWhite, aWhite, bWhite] = rgbToLab(255, 255, 255);
    expect(lWhite).toBeGreaterThan(99);
    expect(Math.abs(aWhite)).toBeLessThan(1);
    expect(Math.abs(bWhite)).toBeLessThan(1);

    const buf = new Uint8ClampedArray(10 * 10 * 4);
    for (let i = 0; i < buf.length; i += 4) {
      buf[i] = 240;
      buf[i + 1] = 200;
      buf[i + 2] = 40;
      buf[i + 3] = 255;
    }
    const sampled = sampleAverageLabAt(buf, 10, 10, 5, 5, 2);
    expect(sampled.hex).toBe('#F0C828');
    expect(sampled.b).toBeGreaterThan(40); // vivid yellow in CIELAB +b*
  });

  it('segments a centered dark product cleanly from a light paper backdrop and returns valid cropBounds', () => {
    const width = 96;
    const height = 96;
    const rgba = new Uint8ClampedArray(width * height * 4);

    // Fill studio paper backdrop with subtle illumination gradient + dark solid automotive part in center
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        const isProduct = x >= 26 && x <= 70 && y >= 24 && y <= 72;
        if (isProduct) {
          // Textured dark charcoal plastic with subtle metallic sheen
          const sheen = ((x + y) % 5) * 4;
          rgba[idx] = 28 + sheen;
          rgba[idx + 1] = 30 + sheen;
          rgba[idx + 2] = 34 + sheen;
          rgba[idx + 3] = 255;
        } else {
          // Paper background with slight left-to-right shadow gradient
          const grad = Math.round((x / width) * 14);
          rgba[idx] = 232 - grad;
          rgba[idx + 1] = 234 - grad;
          rgba[idx + 2] = 238 - grad;
          rgba[idx + 3] = 255;
        }
      }
    }

    const cache = buildLabCache(rgba, width, height);
    const output = runPdiPipeline(cache, { ...DEFAULT_PDI_PARAMS, extraColors: [] }, null);

    // Corners must be transparent (background removed)
    const topLeftAlpha = output.resultRgba[3];
    const bottomRightAlpha = output.resultRgba[((height - 1) * width + (width - 1)) * 4 + 3];
    expect(topLeftAlpha).toBe(0);
    expect(bottomRightAlpha).toBe(0);

    // Center of product must remain opaque
    const centerIdx = (Math.floor(height / 2) * width + Math.floor(width / 2)) * 4;
    expect(output.resultRgba[centerIdx + 3]).toBeGreaterThan(240);

    // Crop bounds must tightly frame the centered product
    expect(output.cropBounds).not.toBeNull();
    expect(output.cropBounds!.width).toBeGreaterThanOrEqual(36);
    expect(output.cropBounds!.width).toBeLessThanOrEqual(54);
    expect(output.cropBounds!.height).toBeGreaterThanOrEqual(38);
    expect(output.cropBounds!.height).toBeLessThanOrEqual(58);
    expect(output.transparencyPercent).toBeGreaterThan(60);
    expect(output.transparencyPercent).toBeLessThan(88);

    // Verify edgeShift (-2 contracts contour -> higher transparency; +2 expands contour -> lower transparency)
    const contracted = runPdiPipeline(
      cache,
      { ...DEFAULT_PDI_PARAMS, edgeShift: -2, extraColors: [] },
      null
    );
    const expanded = runPdiPipeline(
      cache,
      { ...DEFAULT_PDI_PARAMS, edgeShift: 2, extraColors: [] },
      null
    );
    expect(contracted.transparencyPercent).toBeGreaterThan(output.transparencyPercent);
    expect(expanded.transparencyPercent).toBeLessThan(output.transparencyPercent);

    // Verify edgeContrast (higher firmness reduces mid-semi-transparent transition pixels)
    const softEdge = runPdiPipeline(
      cache,
      { ...DEFAULT_PDI_PARAMS, edgeFeather: 3, edgeContrast: 10, extraColors: [] },
      null
    );
    const firmEdge = runPdiPipeline(
      cache,
      { ...DEFAULT_PDI_PARAMS, edgeFeather: 3, edgeContrast: 95, extraColors: [] },
      null
    );
    const countSemi = (rgbaBuf: Uint8ClampedArray) => {
      let c = 0;
      for (let i = 3; i < rgbaBuf.length; i += 4) {
        if (rgbaBuf[i] > 15 && rgbaBuf[i] < 240) c++;
      }
      return c;
    };
    expect(countSemi(firmEdge.resultRgba)).toBeLessThanOrEqual(countSemi(softEdge.resultRgba));
  });
});

describe('@smoke export ranges, hard-coded LabCut signature, metadata & color wheel', () => {
  it('parses range expressions like 1-5 and 2-4, 6-7, 10 and reports invalid tokens', () => {
    expect(parsePageRangeExpression('1-5', 10)).toEqual({
      indices: [0, 1, 2, 3, 4],
      invalidTokens: [],
    });
    expect(parsePageRangeExpression('2-4, 6-7, 10', 10)).toEqual({
      indices: [1, 2, 3, 5, 6, 9],
      invalidTokens: [],
    });
    expect(parsePageRangeExpression('4-2, 2, 0, 12, abc', 6)).toEqual({
      indices: [1, 2, 3],
      invalidTokens: ['0', '12', 'abc'],
    });
    expect(formatIndicesAsRange([1, 2, 3, 5, 6, 9])).toBe('2-4, 6-7, 10');
  });

  it('resolves export items across all, current, selected, and range modes', () => {
    const items = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id }));
    expect(
      resolveExportItems(items, 'c', ['b', 'd'], { selectionMode: 'all', rangeExpression: '' })
        .targets.map((x) => x.id)
    ).toEqual(['a', 'b', 'c', 'd', 'e']);

    expect(
      resolveExportItems(items, 'c', ['b', 'd'], { selectionMode: 'current', rangeExpression: '' })
        .targets.map((x) => x.id)
    ).toEqual(['c']);

    expect(
      resolveExportItems(items, 'c', ['b', 'd'], { selectionMode: 'selected', rangeExpression: '' })
        .targets.map((x) => x.id)
    ).toEqual(['b', 'd']);

    expect(
      resolveExportItems(items, 'c', ['b', 'd'], {
        selectionMode: 'range',
        rangeExpression: '1-2, 5',
      }).targets.map((x) => x.id)
    ).toEqual(['a', 'b', 'e']);
  });

  it('enforces hard-coded labcut signature as <original_name>_labcut_<op>.<ext> with deduplication', () => {
    const baseCfg = {
      format: 'png' as const,
      mode: 'original' as const,
      backgroundMode: 'transparent' as const,
      customBackgroundColor: '#F44708',
    };

    expect(buildExportOperationTag(baseCfg)).toBe('nobg');
    expect(buildSignedExportFilename('produto.jpg', baseCfg)).toBe('produto_labcut_nobg.png');

    expect(
      buildSignedExportFilename('produto.jpg', {
        ...baseCfg,
        mode: 'square1x1',
        backgroundMode: 'white',
        format: 'jpeg',
      })
    ).toBe('produto_labcut_bg-white-1x1.jpg');

    expect(
      buildSignedExportFilename('produto.jpg', {
        ...baseCfg,
        mode: 'autocrop',
        backgroundMode: 'custom',
        customBackgroundColor: '#1E293B',
        format: 'webp',
      })
    ).toBe('produto_labcut_bg-1e293b-crop.webp');

    const used = new Map<string, number>();
    expect(buildSignedExportFilename('item.jpg', baseCfg, used)).toBe('item_labcut_nobg.png');
    expect(buildSignedExportFilename('item.png', baseCfg, used)).toBe('item_labcut_nobg_2.png');
  });

  it('resolves export backgrounds safely across alpha and non-alpha formats', () => {
    expect(
      resolveExportBackgroundHex({
        format: 'png',
        backgroundMode: 'transparent',
        customBackgroundColor: '#123456',
      })
    ).toBeNull();
    expect(
      resolveExportBackgroundHex({
        format: 'jpeg',
        backgroundMode: 'transparent',
        customBackgroundColor: '#123456',
      })
    ).toBe('#FFFFFF');
    expect(
      resolveExportBackgroundHex({
        format: 'pdf',
        backgroundMode: 'black',
        customBackgroundColor: '#123456',
      })
    ).toBe('#000000');
    expect(
      resolveExportBackgroundHex({
        format: 'webp',
        backgroundMode: 'custom',
        customBackgroundColor: '#f44708',
      })
    ).toBe('#F44708');
  });

  it('embeds hard-coded LabCut metadata into PNG, JPEG, WebP, and PDF binaries', () => {
    // 1. PNG tEXt chunk injection before IEND
    const minimalPng = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, // signature
      0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82, // IEND
    ]);
    const taggedPng = injectPngMetadata(minimalPng, {
      Software: LABCUT_SOFTWARE_NAME,
      Signature: LABCUT_SIGNATURE,
      Operation: 'nobg',
    });
    const pngText = new TextDecoder('latin1').decode(taggedPng);
    expect(pngText).toContain('tEXtSoftware\0LabCut');
    expect(pngText).toContain('tEXtSignature\0labcut');
    expect(Array.from(taggedPng.slice(-8))).toEqual([0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);

    // 2. JPEG COM segment immediately after SOI
    const minimalJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x02, 0xff, 0xd9]);
    const taggedJpeg = injectJpegComment(minimalJpeg, 'LabCut | signature=labcut | op=bg-white');
    expect(taggedJpeg[0]).toBe(0xff);
    expect(taggedJpeg[1]).toBe(0xd8);
    expect(taggedJpeg[2]).toBe(0xff);
    expect(taggedJpeg[3]).toBe(0xfe);
    expect(new TextDecoder('latin1').decode(taggedJpeg)).toContain('signature=labcut');

    // 3. WebP VP8X + XMP metadata chunk
    const minimalWebp = new Uint8Array([
      0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, // RIFF + size
      0x57, 0x45, 0x42, 0x50, // WEBP
      0x56, 0x50, 0x38, 0x4c, 0x04, 0x00, 0x00, 0x00, 0x2f, 0x00, 0x00, 0x00, // VP8L chunk
    ]);
    const taggedWebp = injectWebpXmpMetadata(minimalWebp, buildLabCutXmpXml('nobg'), 100, 100, true);
    const webpText = new TextDecoder('latin1').decode(taggedWebp);
    expect(webpText.startsWith('RIFF')).toBe(true);
    expect(webpText).toContain('VP8X');
    expect(webpText).toContain('XMP ');
    expect(webpText).toContain('signature=labcut;op=nobg');

    // 4. Multi-page PDF 1.4 with /Info metadata dictionary
    const pdf = buildMultiPagePdf(
      [
        { jpegBytes: minimalJpeg, width: 1200, height: 900 },
        { jpegBytes: minimalJpeg, width: 800, height: 800 },
      ],
      { signature: LABCUT_SIGNATURE, operation: 'bg-white', creator: LABCUT_SOFTWARE_NAME }
    );
    const pdfText = new TextDecoder('latin1').decode(pdf);
    expect(pdfText.startsWith('%PDF-1.4')).toBe(true);
    expect(pdfText).toContain('/Count 2');
    expect(pdfText).toContain('/Filter /DCTDecode');
    expect(pdfText).toContain('/Creator (LabCut)');
    expect(pdfText).toContain('/Producer (LabCut - signature: labcut)');
    expect(pdfText).toContain('/Info ');
    expect(pdfText.trim().endsWith('%%EOF')).toBe(true);

    // 5. HSV <-> Hex round-trip
    const hsv = hexToHsv('#F44708');
    expect(hsvToHex(hsv.h, hsv.s, hsv.v)).toBe('#F44708');
  });
});

import { LABCUT_SIGNATURE } from './exportMetadata';

export interface SelectionState {
  activeId: string | null;
  anchorId: string | null;
  selectedIds: string[];
}

export interface SelectionClickModifiers {
  ctrlOrMeta?: boolean;
  shift?: boolean;
}

export const MIN_ZOOM = 0.5;
export const MAX_ZOOM = 4.0;

/**
 * Pure multi-selection reducer supporting standard click, Ctrl/Cmd toggle, and Shift range selection.
 */
export function applyItemSelection(
  orderedIds: string[],
  current: SelectionState,
  clickedId: string,
  modifiers: SelectionClickModifiers = {}
): SelectionState {
  if (!orderedIds.includes(clickedId)) {
    return current;
  }

  const { ctrlOrMeta = false, shift = false } = modifiers;

  if (shift) {
    const anchor =
      current.anchorId && orderedIds.includes(current.anchorId)
        ? current.anchorId
        : current.activeId && orderedIds.includes(current.activeId)
          ? current.activeId
          : clickedId;

    const aIdx = orderedIds.indexOf(anchor);
    const bIdx = orderedIds.indexOf(clickedId);
    const start = Math.min(aIdx, bIdx);
    const end = Math.max(aIdx, bIdx);
    const rangeIds = orderedIds.slice(start, end + 1);

    if (ctrlOrMeta) {
      const merged = new Set([...current.selectedIds.filter((id) => orderedIds.includes(id)), ...rangeIds]);
      return {
        activeId: clickedId,
        anchorId: anchor,
        selectedIds: orderedIds.filter((id) => merged.has(id)),
      };
    }

    return {
      activeId: clickedId,
      anchorId: anchor,
      selectedIds: rangeIds,
    };
  }

  if (ctrlOrMeta) {
    const validCurrent = current.selectedIds.filter((id) => orderedIds.includes(id));
    const exists = validCurrent.includes(clickedId);

    if (exists) {
      // Keep at least 1 active item selected when toggling the last remaining item
      if (validCurrent.length <= 1) {
        return {
          activeId: clickedId,
          anchorId: clickedId,
          selectedIds: [clickedId],
        };
      }
      const remaining = validCurrent.filter((id) => id !== clickedId);
      const nextActive =
        current.activeId === clickedId ? remaining[remaining.length - 1] : current.activeId;
      return {
        activeId: nextActive && orderedIds.includes(nextActive) ? nextActive : remaining[0],
        anchorId: clickedId,
        selectedIds: remaining,
      };
    }

    const nextSet = new Set([...validCurrent, clickedId]);
    return {
      activeId: clickedId,
      anchorId: clickedId,
      selectedIds: orderedIds.filter((id) => nextSet.has(id)),
    };
  }

  return {
    activeId: clickedId,
    anchorId: clickedId,
    selectedIds: [clickedId],
  };
}

/**
 * Reorders an array immutably by moving `sourceId` to the position of `targetId`.
 */
export function reorderById<T extends { id: string }>(
  items: T[],
  sourceId: string,
  targetId: string
): T[] {
  if (sourceId === targetId) return items;
  const fromIdx = items.findIndex((item) => item.id === sourceId);
  const toIdx = items.findIndex((item) => item.id === targetId);
  if (fromIdx === -1 || toIdx === -1) return items;

  const next = items.slice();
  const [moved] = next.splice(fromIdx, 1);
  next.splice(toIdx, 0, moved);
  return next;
}

/**
 * Computes next active and selected IDs safely after removing one or more items.
 */
export function reconcileSelectionAfterRemoval(
  remainingIds: string[],
  previous: SelectionState
): SelectionState {
  if (remainingIds.length === 0) {
    return { activeId: null, anchorId: null, selectedIds: [] };
  }

  const remainingSet = new Set(remainingIds);
  const keptSelected = previous.selectedIds.filter((id) => remainingSet.has(id));
  const nextActive =
    previous.activeId && remainingSet.has(previous.activeId)
      ? previous.activeId
      : keptSelected[0] ?? remainingIds[0];

  const finalSelected = keptSelected.length > 0 ? keptSelected : [nextActive];
  const nextAnchor =
    previous.anchorId && remainingSet.has(previous.anchorId) ? previous.anchorId : nextActive;

  return {
    activeId: nextActive,
    anchorId: nextAnchor,
    selectedIds: finalSelected,
  };
}

/**
 * Resolves which items should be targeted by batch export or "apply adjustments".
 * If multiple items are explicitly selected (> 1), operates strictly on that subset;
 * otherwise operates on all items in the batch.
 */
export function resolveBatchTargets<T extends { id: string }>(
  items: T[],
  selectedIds: string[]
): { targets: T[]; isSubset: boolean } {
  if (selectedIds.length > 1) {
    const set = new Set(selectedIds);
    const subset = items.filter((item) => set.has(item.id));
    if (subset.length > 1) {
      return { targets: subset, isSubset: true };
    }
  }
  return { targets: items, isSubset: false };
}

/**
 * Navigates to first, last, previous, or next item cleanly with bounds protection.
 */
export function navigateBatchIndex(
  orderedIds: string[],
  currentId: string | null,
  direction: 'first' | 'last' | 'prev' | 'next'
): string | null {
  if (orderedIds.length === 0) return null;
  if (direction === 'first') return orderedIds[0];
  if (direction === 'last') return orderedIds[orderedIds.length - 1];

  const idx = currentId ? orderedIds.indexOf(currentId) : 0;
  const safeIdx = idx === -1 ? 0 : idx;
  if (direction === 'prev') {
    return orderedIds[(safeIdx - 1 + orderedIds.length) % orderedIds.length];
  }
  return orderedIds[(safeIdx + 1) % orderedIds.length];
}

export const MIN_BRUSH_RADIUS = 8;
export const MAX_BRUSH_RADIUS = 120;

/**
 * Clamps and steps zoom smoothly from mouse wheel deltaY.
 */
export function computeWheelZoom(currentZoom: number, deltaY: number): number {
  if (!Number.isFinite(deltaY) || deltaY === 0) return currentZoom;
  const stepFactor = deltaY < 0 ? 1.12 : 1 / 1.12;
  const raw = currentZoom * stepFactor;
  const clamped = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, raw));
  return Math.round(clamped * 100) / 100;
}

/**
 * Steps brush radius smoothly from Ctrl/Cmd + mouse wheel deltaY inside the viewport.
 * Scroll up (negative deltaY) grows the brush; scroll down shrinks it.
 */
export function computeBrushWheelRadius(currentRadius: number, deltaY: number): number {
  if (!Number.isFinite(deltaY) || deltaY === 0) return currentRadius;
  const step = deltaY < 0 ? 4 : -4;
  return Math.max(MIN_BRUSH_RADIUS, Math.min(MAX_BRUSH_RADIUS, Math.round(currentRadius + step)));
}

/**
 * Generates collision-free filenames for ZIP batch export across PNG, JPG, and WebP formats.
 */
export function deduplicateFilename(
  originalName: string,
  suffix: string,
  usedCounts: Map<string, number>,
  extension = 'png'
): string {
  const dotIdx = originalName.lastIndexOf('.');
  const stem = dotIdx > 0 ? originalName.slice(0, dotIdx) : originalName;
  const base = `${stem}${suffix}`;
  const ext = extension.replace(/^\./, '').toLowerCase() || 'png';
  const seen = usedCounts.get(base) ?? 0;
  usedCounts.set(base, seen + 1);
  return seen === 0 ? `${base}.${ext}` : `${base}_${seen + 1}.${ext}`;
}

export function getExportFileExtension(format: 'png' | 'jpeg' | 'webp' | 'pdf'): string {
  if (format === 'jpeg') return 'jpg';
  return format;
}

export function sanitizeHexColor(input: string, fallback = '#FFFFFF'): string {
  const trimmed = input.trim();
  const match3 = /^#?([0-9a-fA-F]{3})$/.exec(trimmed);
  if (match3) {
    const [r, g, b] = match3[1].split('');
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  const match6 = /^#?([0-9a-fA-F]{6})$/.exec(trimmed);
  if (match6) {
    return `#${match6[1]}`.toUpperCase();
  }
  return fallback;
}

/**
 * Resolves the concrete hex fill background for export, or null when true alpha transparency is used.
 * Formats without alpha support (JPEG, PDF) cleanly fall back to #FFFFFF when 'transparent' is active.
 */
export function resolveExportBackgroundHex(config: {
  format: 'png' | 'jpeg' | 'webp' | 'pdf';
  backgroundMode: 'transparent' | 'white' | 'black' | 'custom';
  customBackgroundColor: string;
}): string | null {
  if (config.backgroundMode === 'white') return '#FFFFFF';
  if (config.backgroundMode === 'black') return '#000000';
  if (config.backgroundMode === 'custom') {
    return sanitizeHexColor(config.customBackgroundColor, '#FFFFFF');
  }
  if (config.format === 'jpeg' || config.format === 'pdf') {
    return '#FFFFFF';
  }
  return null;
}

/**
 * Parses a 1-indexed range selection string (e.g. "1-5", "2-4, 6-7, 10")
 * into sorted, deduplicated 0-indexed positions plus any invalid/out-of-range tokens.
 */
export function parsePageRangeExpression(
  expr: string,
  totalCount: number
): { indices: number[]; invalidTokens: string[] } {
  if (totalCount <= 0) {
    return { indices: [], invalidTokens: [] };
  }

  const cleaned = expr.trim();
  if (!cleaned) {
    return { indices: [], invalidTokens: [] };
  }

  const tokens = cleaned
    .split(/[,;]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  const indexSet = new Set<number>();
  const invalidTokens: string[] = [];

  for (const token of tokens) {
    const rangeMatch = /^(\d+)\s*[-–]\s*(\d+)$/.exec(token);
    if (rangeMatch) {
      const a = Number(rangeMatch[1]);
      const b = Number(rangeMatch[2]);
      if (a < 1 || b < 1 || a > totalCount || b > totalCount) {
        invalidTokens.push(token);
        continue;
      }
      const start = Math.min(a, b);
      const end = Math.max(a, b);
      for (let n = start; n <= end; n++) {
        indexSet.add(n - 1);
      }
      continue;
    }

    const singleMatch = /^(\d+)$/.exec(token);
    if (singleMatch) {
      const n = Number(singleMatch[1]);
      if (n < 1 || n > totalCount) {
        invalidTokens.push(token);
        continue;
      }
      indexSet.add(n - 1);
      continue;
    }

    invalidTokens.push(token);
  }

  const indices = Array.from(indexSet).sort((a, b) => a - b);
  return { indices, invalidTokens };
}

/**
 * Formats 0-indexed sorted positions into a clean range string (e.g. "1-3, 5, 7-8").
 */
export function formatIndicesAsRange(indices: number[]): string {
  if (indices.length === 0) return '';
  const sorted = Array.from(new Set(indices))
    .filter((n) => Number.isInteger(n) && n >= 0)
    .sort((a, b) => a - b);
  if (sorted.length === 0) return '';

  const segments: string[] = [];
  let start = sorted[0];
  let prev = sorted[0];

  for (let i = 1; i < sorted.length; i++) {
    const curr = sorted[i];
    if (curr === prev + 1) {
      prev = curr;
    } else {
      segments.push(start === prev ? `${start + 1}` : `${start + 1}-${prev + 1}`);
      start = curr;
      prev = curr;
    }
  }
  segments.push(start === prev ? `${start + 1}` : `${start + 1}-${prev + 1}`);
  return segments.join(', ');
}

/**
 * Resolves the exact list of images to export according to the selected export scope.
 */
export function resolveExportItems<T extends { id: string }>(
  items: T[],
  activeId: string | null,
  selectedIds: string[],
  selection: {
    selectionMode: 'all' | 'selected' | 'current' | 'range';
    rangeExpression: string;
  }
): { targets: T[]; invalidTokens: string[] } {
  if (items.length === 0) {
    return { targets: [], invalidTokens: [] };
  }

  if (selection.selectionMode === 'all') {
    return { targets: items, invalidTokens: [] };
  }

  if (selection.selectionMode === 'current') {
    const active = items.find((it) => it.id === activeId) ?? items[0];
    return { targets: active ? [active] : [], invalidTokens: [] };
  }

  if (selection.selectionMode === 'selected') {
    if (selectedIds.length > 0) {
      const set = new Set(selectedIds);
      const subset = items.filter((it) => set.has(it.id));
      if (subset.length > 0) {
        return { targets: subset, invalidTokens: [] };
      }
    }
    const active = items.find((it) => it.id === activeId) ?? items[0];
    return { targets: active ? [active] : [], invalidTokens: [] };
  }

  // 'range'
  const { indices, invalidTokens } = parsePageRangeExpression(
    selection.rangeExpression,
    items.length
  );
  return {
    targets: indices.map((idx) => items[idx]).filter(Boolean),
    invalidTokens,
  };
}

/**
 * Builds a concise, deterministic operation token (<op>) describing the applied export transform.
 * Examples: "nobg", "nobg-crop", "nobg-1x1", "bg-white", "bg-black-1x1", "bg-f44708-crop".
 */
export function buildExportOperationTag(config: {
  format: 'png' | 'jpeg' | 'webp' | 'pdf';
  mode: 'original' | 'autocrop' | 'square1x1';
  backgroundMode: 'transparent' | 'white' | 'black' | 'custom';
  customBackgroundColor: string;
}): string {
  const bgHex = resolveExportBackgroundHex(config);
  let bgPart = 'nobg';
  if (bgHex === '#FFFFFF') {
    bgPart = 'bg-white';
  } else if (bgHex === '#000000') {
    bgPart = 'bg-black';
  } else if (bgHex) {
    bgPart = `bg-${bgHex.slice(1).toLowerCase()}`;
  }

  const framePart =
    config.mode === 'autocrop' ? '-crop' : config.mode === 'square1x1' ? '-1x1' : '';

  return `${bgPart}${framePart}`;
}

/**
 * Formats export filenames using the hard-coded platform contract signature:
 * <original_name>_labcut_<op>.<extension>
 * Deduplicates safely (_2, _3, ...) when `usedCounts` is provided for ZIP batches.
 */
export function buildSignedExportFilename(
  originalName: string,
  config: {
    format: 'png' | 'jpeg' | 'webp' | 'pdf';
    mode: 'original' | 'autocrop' | 'square1x1';
    backgroundMode: 'transparent' | 'white' | 'black' | 'custom';
    customBackgroundColor: string;
  },
  usedCounts?: Map<string, number>,
  overrideFormat?: 'png' | 'jpeg' | 'webp' | 'pdf'
): string {
  const dotIdx = originalName.lastIndexOf('.');
  const rawStem = dotIdx > 0 ? originalName.slice(0, dotIdx) : originalName;
  const stem = rawStem.trim() || 'imagem';

  const effectiveFormat = overrideFormat ?? config.format;
  const op = buildExportOperationTag({ ...config, format: effectiveFormat });
  const ext = getExportFileExtension(effectiveFormat);
  const base = `${stem}_${LABCUT_SIGNATURE}_${op}`;

  if (!usedCounts) {
    return `${base}.${ext}`;
  }

  const seen = usedCounts.get(base) ?? 0;
  usedCounts.set(base, seen + 1);
  return seen === 0 ? `${base}.${ext}` : `${base}_${seen + 1}.${ext}`;
}



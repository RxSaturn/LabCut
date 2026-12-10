import { buildLabCache, runPdiPipeline, sampleAverageLabAt, type LabImageCache } from './engine';
import type { CropBounds, PdiParams } from './types';

export type WorkerRequest =
  | {
      type: 'REGISTER_AND_PROCESS';
      jobId: number;
      imageId: string;
      width: number;
      height: number;
      rgbaBuffer: ArrayBuffer;
      params: PdiParams;
      overrideBuffer: ArrayBuffer | null;
      includeAlpha?: boolean;
    }
  | {
      type: 'REGISTER_ONLY';
      jobId: number;
      imageId: string;
      width: number;
      height: number;
      rgbaBuffer: ArrayBuffer;
    }
  | {
      type: 'REPROCESS';
      jobId: number;
      imageId: string;
      params: PdiParams;
      overrideBuffer: ArrayBuffer | null;
      includeAlpha?: boolean;
    }
  | {
      type: 'GET_ALPHA';
      jobId: number;
      imageId: string;
    }
  | {
      type: 'SAMPLE_PIXEL';
      jobId: number;
      imageId: string;
      x: number;
      y: number;
      radius?: number;
    }
  | {
      type: 'EVICT';
      imageId: string;
    };

export type WorkerResponse =
  | {
      type: 'RESULT';
      jobId: number;
      imageId: string;
      width: number;
      height: number;
      resultBuffer: ArrayBuffer;
      alphaBuffer: ArrayBuffer | null;
      cropBounds: CropBounds | null;
      transparencyPercent: number;
      processingMs: number;
    }
  | {
      type: 'REGISTERED';
      jobId: number;
      imageId: string;
    }
  | {
      type: 'ALPHA_RESULT';
      jobId: number;
      imageId: string;
      width: number;
      height: number;
      alphaBuffer: ArrayBuffer;
    }
  | {
      type: 'ALPHA_MISS';
      jobId: number;
      imageId: string;
    }
  | {
      type: 'PIXEL_SAMPLE';
      jobId: number;
      imageId: string;
      r: number;
      g: number;
      b: number;
      a: number;
      l: number;
      aLab: number;
      bLab: number;
      hex: string;
    }
  | {
      type: 'CACHE_MISS';
      jobId: number;
      imageId: string;
    }
  | {
      type: 'ERROR';
      jobId: number;
      imageId: string;
      message: string;
    };

interface WorkerScope {
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
  postMessage: (message: WorkerResponse, transfer?: Transferable[]) => void;
}

const MAX_LAB_CACHE_ENTRIES = 5;
const MAX_ALPHA_CACHE_ENTRIES = 2;

const workerScope = self as unknown as WorkerScope;
const labCacheMap = new Map<string, LabImageCache>();
const lastAlphaMap = new Map<string, { rgba: Uint8ClampedArray; width: number; height: number }>();

function getLabCacheLru(imageId: string): LabImageCache | undefined {
  const existing = labCacheMap.get(imageId);
  if (!existing) return undefined;
  // Promote to most-recently-used
  labCacheMap.delete(imageId);
  labCacheMap.set(imageId, existing);
  return existing;
}

function setLabCacheLru(imageId: string, cache: LabImageCache): void {
  if (labCacheMap.has(imageId)) {
    labCacheMap.delete(imageId);
  }
  labCacheMap.set(imageId, cache);
  while (labCacheMap.size > MAX_LAB_CACHE_ENTRIES) {
    const oldestKey = labCacheMap.keys().next().value;
    if (!oldestKey) break;
    labCacheMap.delete(oldestKey);
    lastAlphaMap.delete(oldestKey);
  }
}

function setAlphaCacheLru(imageId: string, rgba: Uint8ClampedArray, width: number, height: number): void {
  if (lastAlphaMap.has(imageId)) {
    lastAlphaMap.delete(imageId);
  }
  lastAlphaMap.set(imageId, { rgba, width, height });
  while (lastAlphaMap.size > MAX_ALPHA_CACHE_ENTRIES) {
    const oldestKey = lastAlphaMap.keys().next().value;
    if (!oldestKey) break;
    lastAlphaMap.delete(oldestKey);
  }
}

workerScope.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;

  if (msg.type === 'EVICT') {
    labCacheMap.delete(msg.imageId);
    lastAlphaMap.delete(msg.imageId);
    return;
  }

  try {
    if (msg.type === 'REGISTER_ONLY') {
      const rgba = new Uint8ClampedArray(msg.rgbaBuffer);
      const cache = buildLabCache(rgba, msg.width, msg.height);
      setLabCacheLru(msg.imageId, cache);
      workerScope.postMessage({
        type: 'REGISTERED',
        jobId: msg.jobId,
        imageId: msg.imageId,
      });
      return;
    }

    if (msg.type === 'GET_ALPHA') {
      const cachedAlpha = lastAlphaMap.get(msg.imageId);
      if (!cachedAlpha) {
        workerScope.postMessage({
          type: 'ALPHA_MISS',
          jobId: msg.jobId,
          imageId: msg.imageId,
        });
        return;
      }
      // Promote LRU and transfer a copy so subsequent toggles stay instant
      lastAlphaMap.delete(msg.imageId);
      lastAlphaMap.set(msg.imageId, cachedAlpha);
      const alphaCopy = cachedAlpha.rgba.slice().buffer as ArrayBuffer;
      workerScope.postMessage(
        {
          type: 'ALPHA_RESULT',
          jobId: msg.jobId,
          imageId: msg.imageId,
          width: cachedAlpha.width,
          height: cachedAlpha.height,
          alphaBuffer: alphaCopy,
        },
        [alphaCopy]
      );
      return;
    }

    if (msg.type === 'SAMPLE_PIXEL') {
      const cache = getLabCacheLru(msg.imageId);
      if (!cache) {
        workerScope.postMessage({
          type: 'CACHE_MISS',
          jobId: msg.jobId,
          imageId: msg.imageId,
        });
        return;
      }
      const px = Math.min(cache.width - 1, Math.max(0, Math.round(msg.x)));
      const py = Math.min(cache.height - 1, Math.max(0, Math.round(msg.y)));
      const idx = (py * cache.width + px) * 4;
      const r = cache.rgba[idx];
      const g = cache.rgba[idx + 1];
      const b = cache.rgba[idx + 2];
      const a = cache.rgba[idx + 3];
      const sampled = sampleAverageLabAt(
        cache.rgba,
        cache.width,
        cache.height,
        msg.x,
        msg.y,
        msg.radius ?? 2
      );
      workerScope.postMessage({
        type: 'PIXEL_SAMPLE',
        jobId: msg.jobId,
        imageId: msg.imageId,
        r,
        g,
        b,
        a,
        l: sampled.l,
        aLab: sampled.a,
        bLab: sampled.b,
        hex: sampled.hex,
      });
      return;
    }

    let cache: LabImageCache | undefined;

    if (msg.type === 'REGISTER_AND_PROCESS') {
      const rgba = new Uint8ClampedArray(msg.rgbaBuffer);
      cache = buildLabCache(rgba, msg.width, msg.height);
      setLabCacheLru(msg.imageId, cache);
    } else {
      cache = getLabCacheLru(msg.imageId);
      if (!cache) {
        workerScope.postMessage({
          type: 'CACHE_MISS',
          jobId: msg.jobId,
          imageId: msg.imageId,
        });
        return;
      }
    }

    const overrideMask = msg.overrideBuffer ? new Uint8Array(msg.overrideBuffer) : null;
    const output = runPdiPipeline(cache, msg.params, overrideMask);
    const includeAlpha = Boolean(msg.includeAlpha);

    const resultBuffer = output.resultRgba.buffer as ArrayBuffer;

    if (includeAlpha) {
      // Keep a compact copy in worker alpha cache too, then transfer output alpha buffer
      setAlphaCacheLru(msg.imageId, output.alphaRgba.slice(), cache.width, cache.height);
      const alphaBuffer = output.alphaRgba.buffer as ArrayBuffer;
      const response: WorkerResponse = {
        type: 'RESULT',
        jobId: msg.jobId,
        imageId: msg.imageId,
        width: cache.width,
        height: cache.height,
        resultBuffer,
        alphaBuffer,
        cropBounds: output.cropBounds,
        transparencyPercent: output.transparencyPercent,
        processingMs: output.processingMs,
      };
      workerScope.postMessage(response, [resultBuffer, alphaBuffer]);
    } else {
      // Store alpha buffer inside worker LRU without transferring or PNG-encoding on main thread
      setAlphaCacheLru(msg.imageId, output.alphaRgba, cache.width, cache.height);
      const response: WorkerResponse = {
        type: 'RESULT',
        jobId: msg.jobId,
        imageId: msg.imageId,
        width: cache.width,
        height: cache.height,
        resultBuffer,
        alphaBuffer: null,
        cropBounds: output.cropBounds,
        transparencyPercent: output.transparencyPercent,
        processingMs: output.processingMs,
      };
      workerScope.postMessage(response, [resultBuffer]);
    }
  } catch (err) {
    const errResp: WorkerResponse = {
      type: 'ERROR',
      jobId: msg.jobId,
      imageId: msg.imageId,
      message: err instanceof Error ? err.message : 'Erro desconhecido no motor PDI.',
    };
    workerScope.postMessage(errResp);
  }
};

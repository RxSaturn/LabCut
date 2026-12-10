import type { CropBounds, PdiParams } from './types';
import type { WorkerRequest, WorkerResponse } from './worker';

export interface ProcessedUrlsResult {
  resultUrl: string;
  alphaUrl: string | null;
  cropBounds: CropBounds | null;
  transparencyPercent: number;
  processingMs: number;
}

export interface PixelSampleResult {
  r: number;
  g: number;
  b: number;
  a: number;
  l: number;
  aLab: number;
  bLab: number;
  hex: string;
}

interface PendingJob {
  resolve: (data: WorkerResponse) => void;
  reject: (error: Error) => void;
}

async function rgbaToPngBlobUrl(rgba: Uint8ClampedArray, width: number, height: number): Promise<string> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Falha ao criar contexto 2D para pré-visualização.');
  const imageData = new ImageData(new Uint8ClampedArray(rgba), width, height);
  ctx.putImageData(imageData, 0, 0);

  return new Promise<string>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        canvas.width = 0;
        canvas.height = 0;
        if (blob) resolve(URL.createObjectURL(blob));
        else reject(new Error('Falha ao codificar pré-visualização PNG.'));
      },
      'image/png',
      1
    );
  });
}

async function decodeUrlToRgba(
  originalUrl: string
): Promise<{ width: number; height: number; rgbaBuffer: ArrayBuffer }> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.crossOrigin = 'anonymous';
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Falha ao decodificar imagem.'));
    el.src = originalUrl;
  });

  const width = img.naturalWidth || img.width;
  const height = img.naturalHeight || img.height;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Contexto 2D indisponível.');
  ctx.drawImage(img, 0, 0, width, height);
  const imageData = ctx.getImageData(0, 0, width, height);
  canvas.width = 0;
  canvas.height = 0;
  // Transferable ArrayBuffer — zero main-thread RGBA retention!
  return { width, height, rgbaBuffer: imageData.data.buffer as ArrayBuffer };
}

class PdiWorkerClient {
  private worker: Worker | null = null;
  private nextJobId = 1;
  private pending = new Map<number, PendingJob>();
  private registeredIds = new Set<string>();
  private imageSourceUrls = new Map<string, string>();

  private ensureWorker(): Worker {
    if (!this.worker) {
      this.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
        const msg = event.data;
        const job = this.pending.get(msg.jobId);
        if (!job) return;
        this.pending.delete(msg.jobId);
        if (msg.type === 'ERROR') {
          job.reject(new Error(msg.message));
        } else {
          job.resolve(msg);
        }
      };
      this.worker.onerror = (event) => {
        for (const [, job] of this.pending) {
          job.reject(new Error(event.message || 'Erro interno no Worker PDI.'));
        }
        this.pending.clear();
      };
    }
    return this.worker;
  }

  private sendRequest(req: WorkerRequest, transfer: Transferable[] = []): Promise<WorkerResponse> {
    const worker = this.ensureWorker();
    return new Promise<WorkerResponse>((resolve, reject) => {
      if ('jobId' in req) {
        this.pending.set(req.jobId, { resolve, reject });
      }
      worker.postMessage(req, transfer);
    });
  }

  public evictImage(imageId: string) {
    this.registeredIds.delete(imageId);
    this.imageSourceUrls.delete(imageId);
    if (this.worker) {
      const req: WorkerRequest = { type: 'EVICT', imageId };
      this.worker.postMessage(req);
    }
  }

  public dispose() {
    this.registeredIds.clear();
    this.imageSourceUrls.clear();
    for (const [, job] of this.pending) {
      job.reject(new Error('Worker PDI encerrado.'));
    }
    this.pending.clear();
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
  }

  public async samplePixel(
    imageId: string,
    originalUrl: string,
    x: number,
    y: number,
    radius = 2
  ): Promise<PixelSampleResult | null> {
    this.imageSourceUrls.set(imageId, originalUrl);

    const requestSample = async (): Promise<WorkerResponse> => {
      const jobId = this.nextJobId++;
      return this.sendRequest({
        type: 'SAMPLE_PIXEL',
        jobId,
        imageId,
        x,
        y,
        radius,
      });
    };

    let response = await requestSample();

    if (response.type === 'CACHE_MISS') {
      // Transparently re-register LRU-evicted image in worker and retry sample
      const decoded = await decodeUrlToRgba(originalUrl);
      const regJobId = this.nextJobId++;
      await this.sendRequest(
        {
          type: 'REGISTER_ONLY',
          jobId: regJobId,
          imageId,
          width: decoded.width,
          height: decoded.height,
          rgbaBuffer: decoded.rgbaBuffer,
        },
        [decoded.rgbaBuffer]
      );
      this.registeredIds.add(imageId);
      response = await requestSample();
    }

    if (response.type !== 'PIXEL_SAMPLE') return null;

    return {
      r: response.r,
      g: response.g,
      b: response.b,
      a: response.a,
      l: response.l,
      aLab: response.aLab,
      bLab: response.bLab,
      hex: response.hex,
    };
  }

  public async ensureAlphaUrl(
    imageId: string,
    originalUrl: string,
    params: PdiParams,
    overrideMask: Uint8Array | null
  ): Promise<string> {
    const jobId = this.nextJobId++;
    const response = await this.sendRequest({
      type: 'GET_ALPHA',
      jobId,
      imageId,
    });

    if (response.type === 'ALPHA_RESULT') {
      const alphaRgba = new Uint8ClampedArray(response.alphaBuffer);
      return rgbaToPngBlobUrl(alphaRgba, response.width, response.height);
    }

    // Fallback: recompute with includeAlpha=true if worker alpha cache missed
    const res = await this.processImage(imageId, originalUrl, params, overrideMask, {
      includeAlpha: true,
    });
    URL.revokeObjectURL(res.resultUrl);
    if (!res.alphaUrl) {
      throw new Error('Falha ao gerar máscara de silhueta.');
    }
    return res.alphaUrl;
  }

  public async processImage(
    imageId: string,
    originalUrl: string,
    params: PdiParams,
    overrideMask: Uint8Array | null,
    options?: { includeAlpha?: boolean }
  ): Promise<ProcessedUrlsResult> {
    this.imageSourceUrls.set(imageId, originalUrl);
    const includeAlpha = Boolean(options?.includeAlpha);

    const runRegisterAndProcess = async (): Promise<Extract<WorkerResponse, { type: 'RESULT' }>> => {
      const decoded = await decodeUrlToRgba(originalUrl);
      const jobId = this.nextJobId++;
      const overrideCopy = overrideMask ? (overrideMask.slice().buffer as ArrayBuffer) : null;
      const transfer: Transferable[] = [decoded.rgbaBuffer];
      if (overrideCopy) transfer.push(overrideCopy);

      this.registeredIds.add(imageId);
      const resp = await this.sendRequest(
        {
          type: 'REGISTER_AND_PROCESS',
          jobId,
          imageId,
          width: decoded.width,
          height: decoded.height,
          rgbaBuffer: decoded.rgbaBuffer,
          params,
          overrideBuffer: overrideCopy,
          includeAlpha,
        },
        transfer
      );
      if (resp.type !== 'RESULT') {
        throw new Error('Resposta inesperada do motor PDI.');
      }
      return resp;
    };

    let response: Extract<WorkerResponse, { type: 'RESULT' }>;

    if (!this.registeredIds.has(imageId)) {
      response = await runRegisterAndProcess();
    } else {
      const jobId = this.nextJobId++;
      const overrideCopy = overrideMask ? (overrideMask.slice().buffer as ArrayBuffer) : null;
      const transfer: Transferable[] = [];
      if (overrideCopy) transfer.push(overrideCopy);

      const resp = await this.sendRequest(
        {
          type: 'REPROCESS',
          jobId,
          imageId,
          params,
          overrideBuffer: overrideCopy,
          includeAlpha,
        },
        transfer
      );

      if (resp.type === 'CACHE_MISS') {
        this.registeredIds.delete(imageId);
        response = await runRegisterAndProcess();
      } else if (resp.type === 'RESULT') {
        response = resp;
      } else {
        throw new Error('Resposta inesperada do motor PDI.');
      }
    }

    const resultRgba = new Uint8ClampedArray(response.resultBuffer);

    if (response.alphaBuffer) {
      const alphaRgba = new Uint8ClampedArray(response.alphaBuffer);
      const [resultUrl, alphaUrl] = await Promise.all([
        rgbaToPngBlobUrl(resultRgba, response.width, response.height),
        rgbaToPngBlobUrl(alphaRgba, response.width, response.height),
      ]);
      return {
        resultUrl,
        alphaUrl,
        cropBounds: response.cropBounds,
        transparencyPercent: response.transparencyPercent,
        processingMs: response.processingMs,
      };
    }

    const resultUrl = await rgbaToPngBlobUrl(resultRgba, response.width, response.height);
    return {
      resultUrl,
      alphaUrl: null,
      cropBounds: response.cropBounds,
      transparencyPercent: response.transparencyPercent,
      processingMs: response.processingMs,
    };
  }
}

export const pdiWorkerClient = new PdiWorkerClient();

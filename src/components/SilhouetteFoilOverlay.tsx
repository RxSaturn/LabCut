import React, { useEffect, useRef } from 'react';

export type ResultRevealKind = 'major' | 'subtle';

export interface ResultRevealSignal {
  seq: number;
  kind: ResultRevealKind;
}

interface SilhouetteFoilOverlayProps {
  /** Always pass the transparent-alpha cutout URL (`item.resultUrl`), never the opaque B&W silhouette URL. */
  cutoutUrl: string | null;
  reveal: ResultRevealSignal | null;
  isSilhouette: boolean;
  onComplete?: (seq: number) => void;
}

const MAX_CANVAS_DIM = 512;
const MAJOR_DURATION_MS = 1150;
const SUBTLE_DURATION_MS = 850;
const SUBTLE_INTENSITY = 0.65;

/**
 * Zero-cost silhouette-masked diagonal foil shimmer canvas overlay.
 * Caps internal resolution to <= 512px and pre-blits the alpha mask once per sweep so each
 * requestAnimationFrame draws in <0.2ms regardless of 4K source size or viewport zoom.
 */
export function SilhouetteFoilOverlay({
  cutoutUrl,
  reveal,
  isSilhouette,
  onComplete,
}: SilhouetteFoilOverlayProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const maskCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const decodedImgRef = useRef<{ url: string; img: HTMLImageElement } | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const lastPlayedSeqRef = useRef<number>(0);
  const isSilhouetteRef = useRef(isSilhouette);
  isSilhouetteRef.current = isSilhouette;
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  // Cancel any in-flight animation and release offscreen buffers cleanly on unmount
  useEffect(() => {
    return () => {
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      if (maskCanvasRef.current) {
        maskCanvasRef.current.width = 0;
        maskCanvasRef.current.height = 0;
        maskCanvasRef.current = null;
      }
      if (canvasRef.current) {
        canvasRef.current.width = 0;
        canvasRef.current.height = 0;
      }
      decodedImgRef.current = null;
    };
  }, []);

  // Keep a decoded HTMLImageElement ready for the current transparent cutout URL
  useEffect(() => {
    if (!cutoutUrl) {
      decodedImgRef.current = null;
      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        ctx?.clearRect(0, 0, canvas.width, canvas.height);
      }
      return;
    }

    if (decodedImgRef.current?.url === cutoutUrl) return;

    let cancelled = false;
    const img = new Image();
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    img.onload = () => {
      if (!cancelled) {
        decodedImgRef.current = { url: cutoutUrl, img };
      }
    };
    img.src = cutoutUrl;

    return () => {
      cancelled = true;
    };
  }, [cutoutUrl]);

  useEffect(() => {
    if (!reveal || !cutoutUrl) return;
    if (reveal.seq === lastPlayedSeqRef.current) return;

    if (
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      lastPlayedSeqRef.current = reveal.seq;
      onCompleteRef.current?.(reveal.seq);
      return;
    }

    lastPlayedSeqRef.current = reveal.seq;
    const activeSeq = reveal.seq;
    let cancelled = false;

    const cancelActiveRaf = () => {
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
    };

    const startSweepWithImage = (sourceImg: HTMLImageElement) => {
      if (cancelled) return;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const natW = sourceImg.naturalWidth || sourceImg.width;
      const natH = sourceImg.naturalHeight || sourceImg.height;
      if (natW <= 0 || natH <= 0) return;

      cancelActiveRaf();

      // Cap internal buffer to <= 512px max dimension (preserving exact aspect ratio)
      const scale = Math.min(1, MAX_CANVAS_DIM / Math.max(1, natW, natH));
      const cw = Math.max(1, Math.round(natW * scale));
      const ch = Math.max(1, Math.round(natH * scale));

      if (canvas.width !== cw || canvas.height !== ch) {
        canvas.width = cw;
        canvas.height = ch;
      }

      // Pre-scale transparent cutout mask ONCE per sweep so each rAF frame is a 1:1 <=512px blit
      let maskCanvas = maskCanvasRef.current;
      if (!maskCanvas) {
        maskCanvas = document.createElement('canvas');
        maskCanvasRef.current = maskCanvas;
      }
      if (maskCanvas.width !== cw || maskCanvas.height !== ch) {
        maskCanvas.width = cw;
        maskCanvas.height = ch;
      }
      const maskCtx = maskCanvas.getContext('2d');
      const ctx = canvas.getContext('2d');
      if (!maskCtx || !ctx) return;

      maskCtx.clearRect(0, 0, cw, ch);
      maskCtx.drawImage(sourceImg, 0, 0, cw, ch);

      const duration = reveal.kind === 'major' ? MAJOR_DURATION_MS : SUBTLE_DURATION_MS;
      const intensity = reveal.kind === 'major' ? 1 : SUBTLE_INTENSITY;
      const diag = Math.hypot(cw, ch);
      const ux = cw / Math.max(1, diag);
      const uy = ch / Math.max(1, diag);
      // Wide 42% diagonal band with feathered multi-stop edges for a physical rolling foil wave
      const halfBand = diag * 0.21;

      const startTime = performance.now();

      const step = (now: number) => {
        if (cancelled) return;
        const rawT = Math.min(1, Math.max(0, (now - startTime) / duration));

        if (rawT >= 1) {
          ctx.globalCompositeOperation = 'source-over';
          ctx.globalAlpha = 1;
          ctx.clearRect(0, 0, cw, ch);
          rafIdRef.current = null;
          onCompleteRef.current?.(activeSeq);
          return;
        }

        // Smooth cubic ease-out travel + gentle sine bell-curve opacity envelope (zero start/stop pops)
        const easedT = 1 - Math.pow(1 - rawT, 3);
        const envelope = Math.sin(rawT * Math.PI) * intensity;

        const cx = -cw * 0.22 + easedT * (cw * 1.44);
        const cy = -ch * 0.22 + easedT * (ch * 1.44);

        const grad = ctx.createLinearGradient(
          cx - ux * halfBand,
          cy - uy * halfBand,
          cx + ux * halfBand,
          cy + uy * halfBand
        );

        if (isSilhouetteRef.current) {
          // Subtle iridescent pastel foil visible across pure white #FFFFFF silhouettes
          grad.addColorStop(0, 'rgba(56, 189, 248, 0)');
          grad.addColorStop(0.28, 'rgba(56, 189, 248, 0.32)');
          grad.addColorStop(0.5, 'rgba(232, 121, 249, 0.28)');
          grad.addColorStop(0.72, 'rgba(251, 191, 36, 0.24)');
          grad.addColorStop(1, 'rgba(251, 191, 36, 0)');
        } else {
          // Pearlescent specular sheen with subtle cool-blue / warm-rose foil fringes
          grad.addColorStop(0, 'rgba(147, 197, 253, 0)');
          grad.addColorStop(0.3, 'rgba(147, 197, 253, 0.18)');
          grad.addColorStop(0.5, 'rgba(255, 255, 255, 0.38)');
          grad.addColorStop(0.7, 'rgba(249, 168, 212, 0.18)');
          grad.addColorStop(1, 'rgba(249, 168, 212, 0)');
        }

        // 1. Clear overlay canvas
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = 1;
        ctx.clearRect(0, 0, cw, ch);

        // 2. Blit pre-scaled transparent cutout alpha silhouette
        ctx.drawImage(maskCanvas, 0, 0);

        // 3. Mask strictly to non-transparent object pixels (excludes backdrop & inner holes)
        ctx.globalCompositeOperation = 'source-in';
        ctx.globalAlpha = envelope;
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, cw, ch);

        rafIdRef.current = requestAnimationFrame(step);
      };

      rafIdRef.current = requestAnimationFrame(step);
    };

    const cached = decodedImgRef.current;
    if (cached && cached.url === cutoutUrl && cached.img.complete && cached.img.naturalWidth > 0) {
      startSweepWithImage(cached.img);
    } else {
      const img = new Image();
      img.decoding = 'async';
      img.referrerPolicy = 'no-referrer';
      img.onload = () => {
        if (cancelled) return;
        decodedImgRef.current = { url: cutoutUrl, img };
        startSweepWithImage(img);
      };
      img.src = cutoutUrl;
    }

    return () => {
      cancelled = true;
      cancelActiveRaf();
    };
  }, [reveal, cutoutUrl]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      style={{ mixBlendMode: isSilhouette ? 'normal' : 'screen' }}
      className="absolute inset-0 w-full h-full pointer-events-none z-15"
    />
  );
}

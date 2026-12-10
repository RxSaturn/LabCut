export interface PickedLabColor {
  id: string;
  l: number;
  a: number;
  b: number;
  hex: string;
  tolerance: number;
  globalMatch: boolean;
}

export interface PdiParams {
  /** Perceptual ΔE tolerance in CIELAB (5–65) */
  tolerance: number;
  /** Neutral-chroma shadow suppression (0–100) */
  shadowSuppression: number;
  /** Sub-pixel morphological contour choke/expand (-4 to +4 px; negative trims fringes, positive recovers edges) */
  edgeShift: number;
  /** Soft alpha edge feathering radius in px (0–5) */
  edgeFeather: number;
  /** Edge alpha firmness / contrast (0–100, 50 = neutral, higher = crisper solid border) */
  edgeContrast: number;
  /** Edge halo color decontamination strength (0–100) */
  despillStrength: number;
  /** Morphological opening/closing cleanup radius in px (0–4) */
  morphologyRadius: number;
  /** Keep only the primary connected foreground object (removes stray clutter/islands) */
  keepLargestComponent: boolean;
  /** Remove enclosed background holes (e.g. mounting bolt holes) matching paper */
  removeInternalHoles: boolean;
  /** Stricter ΔE threshold for internal holes so bright product details stay intact */
  internalHoleTolerance: number;
  /** Normalized-convolution Flat-Fielding in Linear sRGB (flattens lighting/shadows before CIELAB) */
  flatFieldNormalization: boolean;
  /** Edge-aligned O(N) Guided Image Filter alpha matting */
  guidedFilterRefinement: boolean;
  /** Extra background colors sampled via eyedropper (e.g. support props, table edge) */
  extraColors: PickedLabColor[];
}

export type ExportFramingMode = 'original' | 'autocrop' | 'square1x1';
export type ExportFormat = 'png' | 'jpeg' | 'webp' | 'pdf';
export type ExportBackgroundMode = 'transparent' | 'white' | 'black' | 'custom';
export type ExportSelectionMode = 'all' | 'selected' | 'current' | 'range';

export interface ExportConfig {
  mode: ExportFramingMode;
  marginPercent: number;
  /** Fixed output side in pixels for 1:1 square mode (0 = automatic native resolution) */
  squareSizePx: number;
  filenameSuffix: string;
  signature: string;
  format: ExportFormat;
  quality: number;
  backgroundMode: ExportBackgroundMode;
  customBackgroundColor: string;
  selectionMode: ExportSelectionMode;
  rangeExpression: string;
}

export type PreviewBackdrop = 'checker' | 'dark' | 'light' | 'alpha';

export type ActiveTool = 'pan' | 'eyedropper' | 'erase' | 'restore';

export type ItemStatus = 'pending' | 'processing' | 'done' | 'error';

export interface CropBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface BatchItem {
  id: string;
  name: string;
  originalUrl: string;
  width: number;
  height: number;
  status: ItemStatus;
  errorMessage?: string;
  processingMs: number | null;
  transparencyPercent: number | null;
  resultUrl: string | null;
  alphaUrl: string | null;
  cropBounds: CropBounds | null;
  params: PdiParams;
  /** 0 = automatic PDI, 1 = force erase (background), 2 = force restore (foreground) */
  overrideMask: Uint8Array | null;
  undoStack: Uint8Array[];
  redoStack: Uint8Array[];
  isSample?: boolean;
}

export interface PdiPreset {
  id: string;
  label: string;
  description: string;
  params: Omit<PdiParams, 'extraColors'>;
}

export const PDI_PRESETS: PdiPreset[] = [
  {
    id: 'paper-product',
    label: 'Equilibrado',
    description: 'Indicado para fotos de produtos em superfícies claras com sombras suaves e variação de luz.',
    params: {
      tolerance: 26,
      shadowSuppression: 68,
      edgeShift: 0,
      edgeFeather: 1.5,
      edgeContrast: 50,
      despillStrength: 75,
      morphologyRadius: 2,
      keepLargestComponent: true,
      removeInternalHoles: true,
      internalHoleTolerance: 16,
      flatFieldNormalization: true,
      guidedFilterRefinement: true,
    },
  },
  {
    id: 'studio-uniform',
    label: 'Fundo liso',
    description: 'Fundo homogêneo bem iluminado com recorte mais conservador nas bordas.',
    params: {
      tolerance: 18,
      shadowSuppression: 40,
      edgeShift: 0,
      edgeFeather: 1.5,
      edgeContrast: 50,
      despillStrength: 60,
      morphologyRadius: 1,
      keepLargestComponent: true,
      removeInternalHoles: true,
      internalHoleTolerance: 14,
      flatFieldNormalization: true,
      guidedFilterRefinement: true,
    },
  },
  {
    id: 'high-contrast',
    label: 'Forte',
    description: 'Recorte mais intenso para sombras densas e fundos irregulares.',
    params: {
      tolerance: 34,
      shadowSuppression: 82,
      edgeShift: -0.5,
      edgeFeather: 2,
      edgeContrast: 60,
      despillStrength: 85,
      morphologyRadius: 2,
      keepLargestComponent: true,
      removeInternalHoles: true,
      internalHoleTolerance: 20,
      flatFieldNormalization: true,
      guidedFilterRefinement: true,
    },
  },
];

export const DEFAULT_PDI_PARAMS: PdiParams = {
  ...PDI_PRESETS[0].params,
  extraColors: [],
};

export const DEFAULT_EXPORT_CONFIG: ExportConfig = {
  mode: 'original',
  marginPercent: 8,
  squareSizePx: 0,
  filenameSuffix: '_sem_fundo',
  signature: 'labcut',
  format: 'png',
  quality: 92,
  backgroundMode: 'transparent',
  customBackgroundColor: '#F3F4F6',
  selectionMode: 'all',
  rangeExpression: '',
};

export interface SampleAsset {
  id: string;
  name: string;
  url: string;
  title: string;
  titleEn: string;
  subtitle: string;
  subtitleEn: string;
  license: string;
  credit: string;
  sourceUrl: string;
}

export const SAMPLE_ASSETS: SampleAsset[] = [
  {
    id: 'sample-1',
    name: 'camera-vintage-azul.jpg',
    url: '/samples/camera-vintage-azul.jpg',
    title: 'Câmera 35mm',
    titleEn: 'Vintage 35mm Camera',
    subtitle: 'Fundo azul com sombra projetada e alças na borda',
    subtitleEn: 'Blue backdrop with cast shadow and border straps',
    license: 'CC0 1.0',
    credit: 'Markus Spiske · Openverse',
    sourceUrl: 'https://openverse.org/',
  },
  {
    id: 'sample-2',
    name: 'fone-marshall-studio.jpg',
    url: '/samples/fone-marshall-studio.jpg',
    title: 'Fone Studio',
    titleEn: 'Studio Headphones',
    subtitle: 'Arco vazado, cabo fino e logotipo protegido',
    subtitleEn: 'Headband loop hole, thin cable & protected logo',
    license: 'CC0 1.0',
    credit: 'Rawpixel · Openverse',
    sourceUrl: 'https://openverse.org/',
  },
  {
    id: 'sample-3',
    name: 'lirio-laranja-fundo-escuro.jpg',
    url: '/samples/lirio-laranja-fundo-escuro.jpg',
    title: 'Lírio em Fundo Escuro',
    titleEn: 'Lily on Dark Backdrop',
    subtitle: 'Fundo preto puro com pétalas e estames sem halo',
    subtitleEn: 'Pure dark backdrop with halo-free petals & stamens',
    license: 'CC0 1.0',
    credit: 'Rawpixel · Openverse',
    sourceUrl: 'https://openverse.org/',
  },
  {
    id: 'sample-4',
    name: 'bule-porcelana-gradiente.jpg',
    url: '/samples/bule-porcelana-gradiente.jpg',
    title: 'Bule de Porcelana',
    titleEn: 'Porcelain Teapot',
    subtitle: 'Fundo degradê de estúdio, alça vazada e pintura fina',
    subtitleEn: 'Studio gradient sweep, handle loop & floral glaze',
    license: 'CC0 1.0',
    credit: 'The Met · Openverse',
    sourceUrl: 'https://openverse.org/',
  },
  {
    id: 'sample-5',
    name: 'relogio-bolso-prata.jpg',
    url: '/samples/relogio-bolso-prata.jpg',
    title: 'Relógio de Bolso',
    titleEn: 'Antique Pocket Watch',
    subtitle: 'Anel superior vazado, prata escovada e mostrador branco',
    subtitleEn: 'Open top ring, brushed silver & printed white dial',
    license: 'CC0 1.0',
    credit: 'Smithsonian · Openverse',
    sourceUrl: 'https://openverse.org/',
  },
  {
    id: 'sample-6',
    name: 'maca-vermelha-estudio.jpg',
    url: '/samples/maca-vermelha-estudio.jpg',
    title: 'Maçã em Estúdio',
    titleEn: 'Red Studio Apple',
    subtitle: 'Superfície orgânica brilhante com sombra suave',
    subtitleEn: 'Glossy organic surface with soft tabletop shadow',
    license: 'CC0 1.0',
    credit: 'Rawpixel · Openverse',
    sourceUrl: 'https://openverse.org/',
  },
  {
    id: 'sample-7',
    name: 'jarro-prata-difuso.jpg',
    url: '/samples/jarro-prata-difuso.jpg',
    title: 'Jarro de Prata',
    titleEn: 'Silver Pitcher',
    subtitle: 'Iluminação difusa multiangular, alças vazadas e brilho metálico',
    subtitleEn: 'Multi-angle diffuse lighting, open handles & metallic sheen',
    license: 'CC0 1.0',
    credit: 'Cleveland Museum of Art · Openverse',
    sourceUrl: 'https://openverse.org/',
  },
  {
    id: 'sample-8',
    name: 'bule-cobalto-sombras.jpg',
    url: '/samples/bule-cobalto-sombras.jpg',
    title: 'Bule Cobalto',
    titleEn: 'Cobalt Glazed Teapot',
    subtitle: 'Sombras suaves na base, esmalte especular e alça vazada',
    subtitleEn: 'Soft feathered base shadows, specular glaze & handle loop',
    license: 'CC0 1.0',
    credit: 'Saint Louis Art Museum · Openverse',
    sourceUrl: 'https://openverse.org/',
  },
  {
    id: 'sample-9',
    name: 'chaleira-bronze-acrilico.jpg',
    url: '/samples/chaleira-bronze-acrilico.jpg',
    title: 'Chaleira em Base Acrílica',
    titleEn: 'Bronze Vessel on Acrylic Stand',
    subtitle: 'Reflexos em pedestal acrílico transparente e brilho metálico difuso',
    subtitleEn: 'Transparent acrylic riser reflections & diffuse metallic sheen',
    license: 'CC0 1.0',
    credit: 'Openverse · Public Domain',
    sourceUrl: 'https://openverse.org/',
  },
];

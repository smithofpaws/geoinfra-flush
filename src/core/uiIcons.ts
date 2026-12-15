// A tinta, o apagado, o volume e a cor dos ícones da interface, e a medida dos tons de cada ícone numa captura. No original o ícone desabilitado é o mesmo desenho
// com uma fração do contraste (pixel = fundo + f × (tinta − fundo)) e cada família de botão guarda a sua fração; os sombreados têm degradê, realce e sombra, e uns
// poucos têm cor. Aqui ficam essas frações, os matizes e os tokens do volume, a conta do tom apagado e a contagem de cores por ícone que a ação e2e e a ferramenta
// de medida usam para provar que cada pixel é um dos tons que o desenho declara. Só lê as imagens (a ferramenta de medida carrega este arquivo direto pelo Node,
// por isso só `import type`).
import type { RgbaImage } from './png';
import type { PixelBox } from './stageBorder';

export type IconRgb = readonly [number, number, number];

/** Famílias de botão quanto ao desabilitado (o original guarda uma fração do contraste diferente em cada uma). */
export type IconDimFamily =
  | 'tools' // Tools sem documento, opção sem seleção (Smooth, Straighten) e ferramenta fora do escopo
  | 'timelineToggle' // Onion Skin, Onion Skin Outlines, Edit Multiple Frames, Modify Markers, Center Frame, quadrado de contorno
  | 'layerVisibility' // olho e cadeado do cabeçalho das camadas
  | 'delete' // Delete da Timeline e da Library
  | 'layerNew' // New Layer e New Folder da Timeline
  | 'libraryNew' // New Symbol e New Folder da Library
  | 'libraryProperties'; // Properties da Library

/** Fração do contraste que o ícone desabilitado guarda: pixel = fundo + f × (tinta − fundo). */
export const ICON_DISABLED_FRACTION: Readonly<Record<IconDimFamily, number>> = {
  tools: 0.5,
  timelineToggle: 0.5,
  layerVisibility: 0.25,
  delete: 0.25,
  layerNew: 0.06,
  libraryNew: 0.11,
  libraryProperties: 0.28,
};

/** fundo + f × (tinta − fundo) por canal, arredondado (o que a opacidade f do svg dá sobre o fundo). */
export function dimmedTone(background: IconRgb, ink: IconRgb, fraction: number): IconRgb {
  const channel = (i: 0 | 1 | 2): number => Math.round(background[i] + fraction * (ink[i] - background[i]));
  return [channel(0), channel(1), channel(2)];
}

const linear = (c: number): number => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const luminance = (c: IconRgb): number => 0.2126 * linear(c[0]) + 0.7152 * linear(c[1]) + 0.0722 * linear(c[2]);

/** Razão de contraste (luminância relativa sRGB), de 1 a 21. */
export function contrastRatio(a: IconRgb, b: IconRgb): number {
  const [la, lb] = [luminance(a), luminance(b)];
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Os matizes que cobrem as cores dos ícones do original: cada parte de um desenho declara o dela e o CSS só o mostra nos contextos em cor. */
export const ICON_HUES = ['purple', 'red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'violet', 'brown'] as const;
export type IconHue = (typeof ICON_HUES)[number];

/** Os tokens de um matiz: as duas paradas do degradê (claro em cima à esquerda, escuro embaixo à direita) e a tinta do contorno. */
export function hueTokens(hue: IconHue): { readonly hi: string; readonly lo: string; readonly ink: string } {
  return { hi: `--icon-hue-${hue}-hi`, lo: `--icon-hue-${hue}-lo`, ink: `--icon-hue-${hue}-ink` };
}

/** Os tokens do volume cinza: o degradê da face, o realce, a sombra (dura e suave) e o liso dos ícones de duas cores. */
export const ICON_VOLUME_TOKENS = {
  faceHi: '--icon-face-hi',
  faceLo: '--icon-face-lo',
  light: '--icon-highlight',
  shadow: '--icon-shadow',
  shadowSoft: '--icon-shadow-soft',
  flat: '--icon-flat',
} as const;

/** O id do degradê cinza da face; o de cada matiz é `${ICON_FACE_ID}-${hue}`. */
export const ICON_FACE_ID = 'icon-face';

/** As tintas que um ícone sem cor própria pode declarar (como escritas no atributo): nenhuma, a tinta, o degradê da face e os tokens do volume que pintam forma. */
export const ICON_VOLUME_PAINTS: ReadonlySet<string> = new Set([
  'none', 'currentColor', `url(#${ICON_FACE_ID})`,
  ...[ICON_VOLUME_TOKENS.light, ICON_VOLUME_TOKENS.shadow, ICON_VOLUME_TOKENS.shadowSoft, ICON_VOLUME_TOKENS.flat].map((t) => `var(${t})`),
]);

/** As tintas dos ícones de cor própria (amostras, avisos e o rubi do slider): as do volume e os tokens de cada um. */
export const ICON_OWN_COLOR_PAINTS: ReadonlySet<string> = new Set([
  ...ICON_VOLUME_PAINTS,
  ...['--icon-paper', '--no-color-bg', '--no-color-edge', '--no-color-slash', '--icon-red', '--icon-green', '--icon-blue', '--icon-yellow',
    '--tween-warning', '--tween-warning-mark', '--ksh-warning', '--ksh-warning-edge', '--ksh-forbidden', '--slider-ruby', '--slider-ruby-edge'].map((t) => `var(${t})`),
]);

export type IconToneSetId = 'gray' | `hue:${IconHue}`;
export interface IconToneSet {
  /** Os tokens das cores lisas que o desenho declara. */
  readonly palette: readonly string[];
  /** Os degradês, cada um uma lista de tokens da parada clara à escura. */
  readonly ramps: readonly (readonly string[])[];
}

/**
 * Os tons que o desenho declara, por nome de token (a ação e2e os lê na página): 'gray' = tinta, realce, sombra, sombra suave e liso mais o degradê
 * faceHi → faceLo; 'hue:h' = tinta, hi e lo do matiz mais realce, sombra e sombra suave, e o degradê hi → lo.
 */
export function iconToneSet(id: IconToneSetId): IconToneSet {
  const volume = [ICON_VOLUME_TOKENS.light, ICON_VOLUME_TOKENS.shadow, ICON_VOLUME_TOKENS.shadowSoft];
  if (id === 'gray') {
    return { palette: ['--icon-ink', ...volume, ICON_VOLUME_TOKENS.flat], ramps: [[ICON_VOLUME_TOKENS.faceHi, ICON_VOLUME_TOKENS.faceLo]] };
  }
  const t = hueTokens(id.slice('hue:'.length) as IconHue);
  return { palette: [t.ink, t.hi, t.lo, ...volume], ramps: [[t.hi, t.lo]] };
}

/** Croma (maior menos menor canal) a partir do qual um pixel conta como cor: o corte da medida do original. */
export const ICON_CHROMA = 40;

/** O matiz em graus (0 a 360) ou null para cinza (os três canais iguais). */
export function hueAngle(c: IconRgb): number | null {
  const [r, g, b] = c;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max === min) return null;
  const d = max - min;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}

export interface IconToneRule {
  /** Máximo de cores diferentes dentro da caixa (fundo incluído); ausente = só mede. */
  readonly maxColors?: number;
  /** A tinta cheia; com ela, todo pixel diferente do fundo tem de ser dimmedTone(fundo, ink, fraction) ±2 por canal. */
  readonly ink?: IconRgb;
  /** Padrão 1. Com `palette`, `ramps` ou `contour`, as cores declaradas valem apagadas por ela. */
  readonly fraction?: number;
  /** Padrão: a cor mais comum no anel de 1 px da borda da caixa. */
  readonly background?: IconRgb;
  /** Xadrez: todo pixel diferente do fundo tem x + y par (coordenadas da imagem). */
  readonly checker?: boolean;
  /** Todo pixel diferente do fundo é uma destas cores ±2 por canal (o desenho de poucas tintas, como o cursor do slider). */
  readonly palette?: readonly IconRgb[];
  /** Degradês declarados: um pixel vale se fica a ±3 por canal de um segmento entre duas paradas seguidas. Junto com `palette`, o pixel vale se casa um ou outro. */
  readonly ramps?: readonly (readonly IconRgb[])[];
  /** A tinta do contorno tem de aparecer: pelo menos `contourMin` (padrão 1) pixels a ±2 dela. */
  readonly contour?: IconRgb;
  readonly contourMin?: number;
  /** Contraste mínimo, contra o fundo, do pixel desenhado de maior contraste (o contorno). */
  readonly minContrast?: number;
  /** Quantos pixels desenhados têm croma de ICON_CHROMA ou mais: mínimo e máximo. */
  readonly chroma?: { readonly min?: number; readonly max?: number };
}

export interface IconToneStats {
  /** '#rrggbb' → pixels, dentro da caixa. */
  readonly colors: Readonly<Record<string, number>>;
  readonly background: string;
  /** Pixels diferentes do fundo. */
  readonly drawn: number;
  /** Desenhados fora do tom esperado (só com `ink`). */
  readonly offTone: number;
  /** Desenhados com x + y ímpar. */
  readonly oddDrawn: number;
  /** Desenhados fora de todas as cores da paleta e dos degradês (só com `palette` ou `ramps`). */
  readonly offPalette: number;
  /** Desenhados na tinta do contorno (só com `contour`). */
  readonly contourPixels: number;
  /** O maior contraste, contra o fundo, entre os pixels desenhados (0 sem nenhum). */
  readonly peakContrast: number;
  /** Desenhados com croma de ICON_CHROMA ou mais. */
  readonly chromaPixels: number;
}

const TOLERANCE = 2;
/** A folga por canal para o pixel estar sobre um degradê (o arredondamento do degradê e da composição). */
const RAMP_TOLERANCE = 3;
const hex = (r: number, g: number, b: number): string => '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
const hexOf = (c: IconRgb): string => hex(c[0], c[1], c[2]);

/** A caixa cortada pela imagem. */
function clipped(image: RgbaImage, box: PixelBox): PixelBox {
  const x = Math.max(0, box.x);
  const y = Math.max(0, box.y);
  const right = Math.min(image.width, box.x + box.w);
  const bottom = Math.min(image.height, box.y + box.h);
  return { x, y, w: Math.max(0, right - x), h: Math.max(0, bottom - y) };
}

/** Conta as cores da caixa e os pixels desenhados; caixa fora da imagem é recortada e caixa vazia dá `drawn` 0. */
export function iconToneStats(image: RgbaImage, box: PixelBox, rule: IconToneRule): IconToneStats {
  const b = clipped(image, box);
  const colors: Record<string, number> = {};
  const at = (x: number, y: number): IconRgb => {
    const i = (y * image.width + x) * 4;
    return [image.data[i]!, image.data[i + 1]!, image.data[i + 2]!];
  };
  const ring: Record<string, number> = {};
  for (let y = b.y; y < b.y + b.h; y++) {
    for (let x = b.x; x < b.x + b.w; x++) {
      const key = hexOf(at(x, y));
      colors[key] = (colors[key] ?? 0) + 1;
      if (x === b.x || y === b.y || x === b.x + b.w - 1 || y === b.y + b.h - 1) ring[key] = (ring[key] ?? 0) + 1;
    }
  }
  // Empate no anel: a cor de menor valor, para a medida não depender da ordem.
  const common = Object.entries(ring).sort((p, q) => q[1] - p[1] || (p[0] < q[0] ? -1 : 1))[0]?.[0];
  const background = rule.background ? hexOf(rule.background) : (common ?? '#000000');
  const bg: IconRgb = [parseInt(background.slice(1, 3), 16), parseInt(background.slice(3, 5), 16), parseInt(background.slice(5, 7), 16)];
  const want = rule.ink ? dimmedTone(bg, rule.ink, rule.fraction ?? 1) : null;
  const near = (c: IconRgb, w: IconRgb, tolerance = TOLERANCE): boolean => Math.abs(c[0] - w[0]) <= tolerance && Math.abs(c[1] - w[1]) <= tolerance && Math.abs(c[2] - w[2]) <= tolerance;
  // Com fração, as cores declaradas valem apagadas sobre o fundo (o ícone desabilitado é o mesmo desenho com a opacidade da família).
  const shade = (c: IconRgb): IconRgb => (rule.fraction === undefined ? c : dimmedTone(bg, c, rule.fraction));
  const palette = rule.palette?.map(shade);
  const ramps = rule.ramps?.map((ramp) => ramp.map(shade));
  const contour = rule.contour ? shade(rule.contour) : null;
  const declared = palette !== undefined || ramps !== undefined;
  let [drawn, offTone, oddDrawn, offPalette, contourPixels, peakContrast, chromaPixels] = [0, 0, 0, 0, 0, 0, 0];
  for (let y = b.y; y < b.y + b.h; y++) {
    for (let x = b.x; x < b.x + b.w; x++) {
      const c = at(x, y);
      if (hexOf(c) === background) continue;
      drawn++;
      if ((x + y) % 2 === 1) oddDrawn++;
      if (want && !near(c, want)) offTone++;
      if (declared && !(palette?.some((p) => near(c, p)) ?? false) && !(ramps?.some((ramp) => onRamp(c, ramp)) ?? false)) offPalette++;
      if (contour && near(c, contour)) contourPixels++;
      peakContrast = Math.max(peakContrast, contrastRatio(c, bg));
      if (Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2]) >= ICON_CHROMA) chromaPixels++;
    }
  }
  return { colors, background, drawn, offTone, oddDrawn, offPalette, contourPixels, peakContrast, chromaPixels };
}

/** O pixel está sobre o degradê: a ±RAMP_TOLERANCE por canal de um ponto de algum segmento entre duas paradas seguidas. */
function onRamp(c: IconRgb, stops: readonly IconRgb[]): boolean {
  for (let i = 0; i + 1 < stops.length; i++) {
    const [a, b] = [stops[i]!, stops[i + 1]!];
    const d: IconRgb = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const len2 = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
    const t = len2 === 0 ? 0 : Math.min(1, Math.max(0, ((c[0] - a[0]) * d[0] + (c[1] - a[1]) * d[1] + (c[2] - a[2]) * d[2]) / len2));
    if ([0, 1, 2].every((k) => Math.abs(c[k]! - (a[k]! + t * d[k]!)) <= RAMP_TOLERANCE)) return true;
  }
  return false;
}

/** Frases: cores a mais, tom fora da fração ou dos tons declarados, contorno ausente, contraste e croma fora da faixa, ícone vazio (drawn 0), pixel ímpar no xadrez. `name` abre cada frase. */
export function iconToneProblems(name: string, stats: IconToneStats, rule: IconToneRule): string[] {
  const problems: string[] = [];
  if (stats.drawn === 0) problems.push(`${name}: ícone vazio (nenhum pixel diferente do fundo ${stats.background})`);
  const found = Object.entries(stats.colors).sort((p, q) => q[1] - p[1] || (p[0] < q[0] ? -1 : 1));
  if (rule.maxColors !== undefined && found.length > rule.maxColors) {
    problems.push(`${name}: ${found.length} cores, no máximo ${rule.maxColors} (${found.slice(0, 6).map(([c, n]) => `${c} ${n}`).join(', ')}${found.length > 6 ? ', ...' : ''})`);
  }
  if (rule.ink && stats.offTone > 0) {
    const want = dimmedTone(hexRgb(stats.background), rule.ink, rule.fraction ?? 1);
    problems.push(`${name}: ${stats.offTone} ${stats.offTone === 1 ? 'pixel' : 'pixels'} fora do tom ${hexOf(want)} (fração ${rule.fraction ?? 1} da tinta ${hexOf(rule.ink)} sobre ${stats.background}), ±${TOLERANCE}`);
  }
  if ((rule.palette || rule.ramps) && stats.offPalette > 0) {
    const names = [...(rule.palette ?? []).map(hexOf), ...(rule.ramps ?? []).map((ramp) => ramp.map(hexOf).join('→'))];
    problems.push(`${name}: ${stats.offPalette} ${stats.offPalette === 1 ? 'pixel' : 'pixels'} fora das cores ${names.join(', ')} (±${rule.ramps ? RAMP_TOLERANCE : TOLERANCE})`);
  }
  if (rule.contour && stats.contourPixels < (rule.contourMin ?? 1)) {
    problems.push(`${name}: ${stats.contourPixels} ${stats.contourPixels === 1 ? 'pixel' : 'pixels'} na tinta do contorno ${hexOf(rule.contour)}, no mínimo ${rule.contourMin ?? 1}`);
  }
  if (rule.minContrast !== undefined && stats.peakContrast < rule.minContrast) {
    problems.push(`${name}: contraste de pico ${stats.peakContrast.toFixed(2)}:1 sobre ${stats.background}, no mínimo ${rule.minContrast.toFixed(2)}:1`);
  }
  if (rule.chroma?.min !== undefined && stats.chromaPixels < rule.chroma.min) {
    problems.push(`${name}: ${stats.chromaPixels} ${stats.chromaPixels === 1 ? 'pixel' : 'pixels'} com cor (croma de ${ICON_CHROMA} ou mais), no mínimo ${rule.chroma.min}`);
  }
  if (rule.chroma?.max !== undefined && stats.chromaPixels > rule.chroma.max) {
    problems.push(`${name}: ${stats.chromaPixels} ${stats.chromaPixels === 1 ? 'pixel' : 'pixels'} com cor (croma de ${ICON_CHROMA} ou mais), no máximo ${rule.chroma.max}`);
  }
  if (rule.checker && stats.oddDrawn > 0) problems.push(`${name}: ${stats.oddDrawn} ${stats.oddDrawn === 1 ? 'pixel' : 'pixels'} com x + y ímpar no xadrez`);
  return problems;
}

const hexRgb = (h: string): IconRgb => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

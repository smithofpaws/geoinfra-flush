// A conta dos pixels dos filtros das instâncias: caixa contínua com deslocamento, passadas por Quality, Drop Shadow, Blur, Glow,
// Bevel, Gradient Glow, Gradient Bevel e Adjust Color, a margem que os filtros pedem, o Color Effect e o esmaecido depois dos filtros.
// Fórmulas medidas nos recortes. Código puro sobre `RgbaImage` (png.ts): nenhuma
// função muda a imagem recebida.

import type { BlendMode } from './blend';
import type { ColorTransform } from './colorEffect';
import type { FrameElement } from './document';
import type { AdjustColorFilter, Filter, FilterQuality } from './filters';
import { IDENTITY } from './affine';
import { gradientRamp, type Gradient } from './gradient';
import type { RgbaImage } from './png';

/** O que vale depois dos filtros, no raster da instância: o Color Effect composto e o esmaecido da edição no lugar. */
export interface RasterPost { readonly color?: ColorTransform; readonly fade?: true }
/** O desenho em raster de uma instância: os filtros ligados na ordem, o modo e o post. */
export interface RasterPlan { readonly filters: readonly Filter[]; readonly blend: BlendMode; readonly post?: RasterPost }

/** A instância é uma fronteira de raster: Movie Clip ou Button com filtro ligado ou modo diferente de Normal. */
export function isRasterInstance(e: FrameElement): boolean {
  const ref = e.instance;
  if (!ref || ref.type === 'graphic') return false;
  return ref.blendMode !== undefined || !!ref.filters?.some((f) => f.enabled);
}

/**
 * null = desenha em vetor como hoje (não instância, Graphic, sem filtro ligado, Normal e sem post); 'skip' = não desenha (Alpha ou
 * Erase fora de um Layer: `insideLayer` false); senão o plano.
 */
export function rasterOf(e: FrameElement, insideLayer: boolean): RasterPlan | 'skip' | null {
  // O campo de texto com filtro ligado também vai a raster; texto não tem Blending (sempre Normal).
  if (e.text) {
    const textFilters = (e.text.filters ?? []).filter((f) => f.enabled);
    return textFilters.length ? { filters: textFilters, blend: 'normal' } : null;
  }
  const ref = e.instance;
  if (!ref || ref.type === 'graphic') return null;
  const blend: BlendMode = ref.blendMode ?? 'normal';
  const filters = (ref.filters ?? []).filter((f) => f.enabled);
  if ((blend === 'alpha' || blend === 'erase') && !insideLayer) return 'skip';
  if (!filters.length && blend === 'normal') return null;
  return { filters, blend, ...(ref.post ? { post: ref.post } : {}) };
}

/** O `insideLayer` dos filhos: instância Movie Clip/Button → o modo dela é Layer; grupo e Graphic → o de fora. */
export function childInsideLayer(e: FrameElement, insideLayer: boolean): boolean {
  const ref = e.instance;
  if (!ref || ref.type === 'graphic') return insideLayer;
  return ref.blendMode === 'layer';
}

/** As passadas de cada Quality: Low 1, Medium 2, High 3. */
export const QUALITY_PASSES: Readonly<Record<FilterQuality, number>> = { low: 1, medium: 2, high: 3 };

const rad = (deg: number): number => (deg * Math.PI) / 180;

/** O deslocamento (pixels de tela) de Distance no Angle: 0° é a direita, 90° é para baixo. */
function offsetOf(f: { angle: number; distance: number }, scale: number): { dx: number; dy: number } {
  return { dx: Math.cos(rad(f.angle)) * f.distance * scale, dy: Math.sin(rad(f.angle)) * f.distance * scale };
}

interface Pad { left: number; top: number; right: number; bottom: number }

/** Pixels de dispositivo que os filtros ligados podem acrescentar em cada lado, somados na ordem; `scale` = pixels de tela por pixel do palco (1/pixel). */
export function filterPadding(filters: readonly Filter[], scale: number): Pad {
  const pad: Pad = { left: 0, top: 0, right: 0, bottom: 0 };
  for (const f of filters) {
    if (!f.enabled || f.name === 'adjustColor') continue;
    const passes = QUALITY_PASSES[f.quality];
    const rx = passes * (Math.max(1, f.blurX * scale) / 2) + 1;
    const ry = passes * (Math.max(1, f.blurY * scale) / 2) + 1;
    const o = 'distance' in f ? offsetOf(f, scale) : { dx: 0, dy: 0 };
    pad.left += Math.ceil(rx + Math.abs(o.dx));
    pad.right += Math.ceil(rx + Math.abs(o.dx));
    pad.top += Math.ceil(ry + Math.abs(o.dy));
    pad.bottom += Math.ceil(ry + Math.abs(o.dy));
  }
  return pad;
}

// ---------- Desfoque ----------

/** Uma linha ou coluna: a média do conteúdo (constante em cada pixel) no intervalo de largura `w` centrado em i + ½ − s. */
function boxLine(src: Float32Array, off: number, stride: number, n: number, w: number, s: number, outside: number, out: Float32Array, sums: Float64Array): void {
  sums[0] = 0;
  for (let k = 0; k < n; k++) sums[k + 1] = sums[k]! + src[off + k * stride]!;
  const integral = (x: number): number => {
    if (x <= 0) return x * outside;
    if (x >= n) return sums[n]! + (x - n) * outside;
    const k = Math.floor(x);
    return sums[k]! + (x - k) * src[off + k * stride]!;
  };
  for (let i = 0; i < n; i++) {
    const a = i + 0.5 - s - w / 2;
    out[off + i * stride] = (integral(a + w) - integral(a)) / w;
  }
}

/**
 * Um plano (um canal, 0–1) desfocado: `passes` vezes a caixa contínua de largura wx na horizontal e wy na vertical (w < 1 vale 1), o
 * deslocamento (dx, dy) só na primeira passada de cada eixo; fora da imagem o valor é `outside` (0 para o alfa, 1 para o alfa
 * invertido). Somas acumuladas: o custo não depende da largura.
 */
export function blurPlane(plane: Float32Array, width: number, height: number, wx: number, wy: number, passes: number, dx = 0, dy = 0, outside = 0): Float32Array {
  const gx = Math.max(1, wx);
  const gy = Math.max(1, wy);
  let cur: Float32Array = plane;
  const sums = new Float64Array(Math.max(width, height) + 1);
  for (let p = 0; p < passes; p++) {
    const next = new Float32Array(cur.length);
    for (let y = 0; y < height; y++) boxLine(cur, y * width, 1, width, gx, p === 0 ? dx : 0, outside, next, sums);
    cur = next;
  }
  for (let p = 0; p < passes; p++) {
    const next = new Float32Array(cur.length);
    for (let x = 0; x < width; x++) boxLine(cur, x, width, height, gy, p === 0 ? dy : 0, outside, next, sums);
    cur = next;
  }
  return cur;
}

// ---------- Camadas premultiplicadas ----------

interface Planes { r: Float32Array; g: Float32Array; b: Float32Array; a: Float32Array }

const planesOf = (img: RgbaImage): Planes => {
  const n = img.width * img.height;
  const p: Planes = { r: new Float32Array(n), g: new Float32Array(n), b: new Float32Array(n), a: new Float32Array(n) };
  for (let i = 0; i < n; i++) {
    const a = img.data[i * 4 + 3]! / 255;
    p.a[i] = a;
    p.r[i] = (img.data[i * 4]! / 255) * a;
    p.g[i] = (img.data[i * 4 + 1]! / 255) * a;
    p.b[i] = (img.data[i * 4 + 2]! / 255) * a;
  }
  return p;
};

const imageOf = (p: Planes, width: number, height: number): RgbaImage => {
  const n = width * height;
  const data = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    const a = Math.min(1, Math.max(0, p.a[i]!));
    if (a > 0) {
      data[i * 4] = Math.min(255, Math.round((p.r[i]! / a) * 255));
      data[i * 4 + 1] = Math.min(255, Math.round((p.g[i]! / a) * 255));
      data[i * 4 + 2] = Math.min(255, Math.round((p.b[i]! / a) * 255));
    }
    data[i * 4 + 3] = Math.round(a * 255);
  }
  return { width, height, data };
};

/** `top` sobre `bottom` (source-over, pré-multiplicados). */
function over(top: Planes, bottom: Planes): Planes {
  const n = top.a.length;
  const out: Planes = { r: new Float32Array(n), g: new Float32Array(n), b: new Float32Array(n), a: new Float32Array(n) };
  for (let i = 0; i < n; i++) {
    const k = 1 - top.a[i]!;
    out.r[i] = top.r[i]! + bottom.r[i]! * k;
    out.g[i] = top.g[i]! + bottom.g[i]! * k;
    out.b[i] = top.b[i]! + bottom.b[i]! * k;
    out.a[i] = top.a[i]! + bottom.a[i]! * k;
  }
  return out;
}

const emptyPlanes = (n: number): Planes => ({ r: new Float32Array(n), g: new Float32Array(n), b: new Float32Array(n), a: new Float32Array(n) });

/** Uma camada de cor lisa com o alfa `alpha` por pixel (pré-multiplicada). */
function solid(rgb: { r: number; g: number; b: number }, alpha: Float32Array): Planes {
  const n = alpha.length;
  const out = emptyPlanes(n);
  for (let i = 0; i < n; i++) {
    out.a[i] = alpha[i]!;
    out.r[i] = (rgb.r / 255) * alpha[i]!;
    out.g[i] = (rgb.g / 255) * alpha[i]!;
    out.b[i] = (rgb.b / 255) * alpha[i]!;
  }
  return out;
}

const colorOf = (c: string): { r: number; g: number; b: number; a: number } => {
  const m = /^#?([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(c);
  if (!m) return { r: 0, g: 0, b: 0, a: 255 };
  const n = parseInt(m[1]!, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: m[2] ? parseInt(m[2], 16) : 255 };
};

const scaled = (src: Float32Array, k: number, mask?: Float32Array, invert = false): Float32Array => {
  const out = new Float32Array(src.length);
  for (let i = 0; i < out.length; i++) out[i] = Math.min(1, src[i]! * k) * (mask ? (invert ? 1 - mask[i]! : mask[i]!) : 1);
  return out;
};

/** Um resultado de filtro: a camada do efeito, onde ela fica (embaixo ou em cima do objeto) e se o objeto continua. */
function compose(obj: Planes, fx: Planes, placement: 'under' | 'over', objectVisible: boolean): Planes {
  const base = objectVisible ? obj : emptyPlanes(obj.a.length);
  return placement === 'under' ? over(base, fx) : over(fx, base);
}

const rampCache = new WeakMap<readonly unknown[], Gradient>();
function rampOf(stops: Filter extends infer F ? (F extends { stops: infer S } ? S : never) : never): readonly { r: number; g: number; b: number; a: number }[] {
  let g = rampCache.get(stops);
  if (!g) {
    g = { kind: 'linear', stops, overflow: 'extend', linearRGB: false, matrix: IDENTITY };
    rampCache.set(stops, g);
  }
  return gradientRamp(g);
}

const ones = (n: number): Float32Array => new Float32Array(n).fill(1);
const invertPlane = (a: Float32Array): Float32Array => a.map((v) => 1 - v) as Float32Array;

/** Um filtro (mesmo tamanho de imagem; a margem é de quem chama). Pré-multiplica por dentro; não muta. */
export function applyFilter(img: RgbaImage, f: Filter, scale: number): RgbaImage {
  if (!f.enabled) return img;
  const { width: w, height: h } = img;
  if (f.name === 'adjustColor') return adjustImage(img, f);
  const obj = planesOf(img);
  const n = w * h;
  const passes = QUALITY_PASSES[f.quality];
  const bx = f.blurX * scale;
  const by = f.blurY * scale;
  if (f.name === 'blur') {
    const out: Planes = {
      r: blurPlane(obj.r, w, h, bx, by, passes), g: blurPlane(obj.g, w, h, bx, by, passes),
      b: blurPlane(obj.b, w, h, bx, by, passes), a: blurPlane(obj.a, w, h, bx, by, passes),
    };
    return imageOf(out, w, h);
  }
  const k = f.strength / 100;
  const soft = (alpha: Float32Array, dx: number, dy: number, outside = 0): Float32Array => blurPlane(alpha, w, h, bx, by, passes, dx, dy, outside);

  if (f.name === 'dropShadow' || f.name === 'glow') {
    const c = colorOf(f.color);
    const o = f.name === 'dropShadow' ? offsetOf(f, scale) : { dx: 0, dy: 0 };
    const ca = c.a / 255;
    if (f.inner) {
      const m = soft(invertPlane(obj.a), o.dx, o.dy, 1);
      const fx = solid(c, scaled(m, k * ca, obj.a));
      return imageOf(compose(obj, fx, 'over', !(f.knockout || (f.name === 'dropShadow' && f.hideObject))), w, h);
    }
    const m = soft(obj.a, o.dx, o.dy);
    const hide = f.name === 'dropShadow' && f.hideObject;
    const fx = solid(c, scaled(m, k * ca, f.knockout ? obj.a : undefined, true));
    return imageOf(compose(obj, fx, 'under', !(f.knockout || hide)), w, h);
  }

  // Bevel, Gradient Glow e Gradient Bevel: o mesmo conjunto de máscaras por Type.
  const o = offsetOf(f, scale);
  const type = f.type;
  const mask = (alpha: Float32Array): Float32Array =>
    type === 'full' ? alpha : alpha.map((v, i) => (type === 'inner' ? v * obj.a[i]! : v * (1 - obj.a[i]!))) as Float32Array;
  let fx: Planes;
  if (f.name === 'bevel') {
    const hi = colorOf(f.highlightColor);
    const sh = colorOf(f.shadowColor);
    const up = soft(obj.a, -o.dx, -o.dy);
    const down = soft(obj.a, o.dx, o.dy);
    const dPos = new Float32Array(n);
    const dNeg = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const d = up[i]! - down[i]!;
      dPos[i] = Math.min(1, Math.max(0, d) * k) * (hi.a / 255);
      dNeg[i] = Math.min(1, Math.max(0, -d) * k) * (sh.a / 255);
    }
    fx = over(solid(hi, mask(dPos)), solid(sh, mask(dNeg)));
  } else if (f.name === 'gradientGlow') {
    const ramp = rampOf(f.stops);
    const m = soft(obj.a, o.dx, o.dy);
    fx = rampLayer(m, (v) => Math.min(1, v * k) * 255, ramp, mask);
  } else {
    const ramp = rampOf(f.stops);
    const up = soft(obj.a, -o.dx, -o.dy);
    const down = soft(obj.a, o.dx, o.dy);
    const d = new Float32Array(n);
    for (let i = 0; i < n; i++) d[i] = Math.max(-1, Math.min(1, (up[i]! - down[i]!) * k));
    fx = rampLayer(d, (v) => 128 + 127 * v, ramp, mask);
  }
  const under = type === 'outer';
  return imageOf(compose(obj, fx, under ? 'under' : 'over', !f.knockout), w, h);
}

/** Uma camada lida no gradiente: a posição de cada pixel (0–255) escolhe a cor e o alfa; `mask` limita onde aparece. */
function rampLayer(values: Float32Array, position: (v: number) => number, ramp: readonly { r: number; g: number; b: number; a: number }[], mask: (a: Float32Array) => Float32Array): Planes {
  const n = values.length;
  const out = emptyPlanes(n);
  const cover = mask(ones(n));
  for (let i = 0; i < n; i++) {
    const c = ramp[Math.max(0, Math.min(255, Math.round(position(values[i]!))))]!;
    const a = (c.a / 255) * cover[i]!;
    out.a[i] = a;
    out.r[i] = (c.r / 255) * a;
    out.g[i] = (c.g / 255) * a;
    out.b[i] = (c.b / 255) * a;
  }
  return out;
}

/** Os ligados, na ordem da lista. A mesma imagem sem filtro ligado. */
export function applyFilters(img: RgbaImage, filters: readonly Filter[], scale: number): RgbaImage {
  let out = img;
  for (const f of filters) if (f.enabled) out = applyFilter(out, f, scale);
  return out;
}

// ---------- Adjust Color ----------

type Mat = readonly number[]; // 4 linhas × 5 colunas (R, G, B, A, soma), em 0–255

const IDENTITY_MAT: Mat = [1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0];

/** `next` depois de `prev`. */
function mulMat(next: Mat, prev: Mat): Mat {
  const out: number[] = [];
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 5; c++) {
      let v = c === 4 ? next[r * 5 + 4]! : 0;
      for (let k = 0; k < 4; k++) v += next[r * 5 + k]! * prev[k * 5 + c]!;
      out.push(v);
    }
  }
  return out;
}

const LUM = [0.3086, 0.6094, 0.082] as const;

/**
 * A matriz 4×5 do Adjust Color (Brightness, Contrast, Saturation, Hue, nessa ordem). Brightness soma; Contrast multiplica por m com a
 * soma 63,5·(1 − m) (m = 1 + c/100 até 0; 1 + c/50 de 0 a 50; 2 + (c − 50)·0,18 acima: modelo medido só em −100, −50, 50 e 100);
 * Saturation pela matriz de luminância com fator 1 + 3s/100 (s > 0) ou 1 + s/100; Hue pela rotação de matiz do feColorMatrix.
 */
export function adjustColorMatrix(f: AdjustColorFilter): Mat {
  let m: Mat = IDENTITY_MAT;
  if (f.brightness) m = mulMat([1, 0, 0, 0, f.brightness, 0, 1, 0, 0, f.brightness, 0, 0, 1, 0, f.brightness, 0, 0, 0, 1, 0], m);
  if (f.contrast) {
    const c = f.contrast;
    const k = c <= 0 ? 1 + c / 100 : c <= 50 ? 1 + c / 50 : 2 + (c - 50) * 0.18;
    const off = 63.5 * (1 - k);
    m = mulMat([k, 0, 0, 0, off, 0, k, 0, 0, off, 0, 0, k, 0, off, 0, 0, 0, 1, 0], m);
  }
  if (f.saturation) {
    const s = f.saturation;
    const fs = s > 0 ? 1 + (3 * s) / 100 : 1 + s / 100;
    const [lr, lg, lb] = LUM;
    m = mulMat([
      (1 - fs) * lr + fs, (1 - fs) * lg, (1 - fs) * lb, 0, 0,
      (1 - fs) * lr, (1 - fs) * lg + fs, (1 - fs) * lb, 0, 0,
      (1 - fs) * lr, (1 - fs) * lg, (1 - fs) * lb + fs, 0, 0,
      0, 0, 0, 1, 0,
    ], m);
  }
  if (f.hue) {
    const c = Math.cos(rad(f.hue));
    const s = Math.sin(rad(f.hue));
    m = mulMat([
      0.213 + c * 0.787 - s * 0.213, 0.715 - c * 0.715 - s * 0.715, 0.072 - c * 0.072 + s * 0.928, 0, 0,
      0.213 - c * 0.213 + s * 0.143, 0.715 + c * 0.285 + s * 0.14, 0.072 - c * 0.072 - s * 0.283, 0, 0,
      0.213 - c * 0.213 - s * 0.787, 0.715 - c * 0.715 + s * 0.715, 0.072 + c * 0.928 + s * 0.072, 0, 0,
      0, 0, 0, 1, 0,
    ], m);
  }
  return m;
}

function adjustImage(img: RgbaImage, f: AdjustColorFilter): RgbaImage {
  const m = adjustColorMatrix(f);
  const out = new Uint8Array(img.data);
  for (let i = 0; i < img.width * img.height; i++) {
    if (img.data[i * 4 + 3] === 0) continue;
    const r = img.data[i * 4]!;
    const g = img.data[i * 4 + 1]!;
    const b = img.data[i * 4 + 2]!;
    for (let c = 0; c < 3; c++) {
      const v = m[c * 5]! * r + m[c * 5 + 1]! * g + m[c * 5 + 2]! * b + m[c * 5 + 4]!;
      out[i * 4 + c] = Math.max(0, Math.min(255, Math.round(v)));
    }
  }
  return { width: img.width, height: img.height, data: out };
}

// ---------- Depois dos filtros ----------

/** O Color Effect sobre os pixels (floor(c·m/256) + soma, por canal sem pré-multiplicar); pixel com alfa 0 fica. */
export function transformImage(img: RgbaImage, t: ColorTransform): RgbaImage {
  const out = new Uint8Array(img.data);
  for (let i = 0; i < img.width * img.height; i++) {
    if (img.data[i * 4 + 3] === 0) continue;
    for (let c = 0; c < 4; c++) out[i * 4 + c] = Math.max(0, Math.min(255, Math.floor((img.data[i * 4 + c]! * t.mult[c]!) / 256) + t.add[c]!));
  }
  return { width: img.width, height: img.height, data: out };
}

/** O esmaecido: cada RGB ceil((c + 255)/2), alfa igual (o fadeColor do editInPlace). */
export function fadeImage(img: RgbaImage): RgbaImage {
  const out = new Uint8Array(img.data);
  for (let i = 0; i < img.width * img.height; i++) {
    for (let c = 0; c < 3; c++) out[i * 4 + c] = Math.ceil((img.data[i * 4 + c]! + 255) / 2);
  }
  return { width: img.width, height: img.height, data: out };
}

/** filtros → post.color → post.fade. */
export function renderRaster(img: RgbaImage, plan: RasterPlan, scale: number): RgbaImage {
  let out = applyFilters(img, plan.filters, scale);
  if (plan.post?.color) out = transformImage(out, plan.post.color);
  if (plan.post?.fade) out = fadeImage(out);
  return out;
}

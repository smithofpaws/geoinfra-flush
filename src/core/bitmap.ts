// Bitmap no palco e na Library: só exibir o que vem do .fla. Um bitmap é um GroupElement com `bitmap` (shape vazio, elements []),
// que o original trata como instância de símbolo (destaque azul na caixa, Free Transform em volta do ponto, Properties próprio). Regra do
// O original. Código puro e imutável; o inflate do zlib é injetado.
import { applyMatrix, IDENTITY, invert, type Matrix } from './affine';
import { frameContentAt, setFrameContent, type BitmapItem, type BitmapRecolor, type Doc, type FrameElement, type GroupElement, type MediaItem } from './document';
import { gridApply, gridMatrix } from './fixedMatrix';
import { lineSeg, samePoint, type Box, type Point } from './geometry';
import type { RgbaImage } from './png';
import { stageParts, type PlacedSelection, type Quad } from './selection';
import { bitmapFill, emptyShape, type Edge, type Shape } from './shape';
import { compareLibraryNames, resolveInstances } from './symbol';

/** O destaque do bitmap selecionado: 1 px na caixa. */
export const BITMAP_HIGHLIGHT_COLOR = '#0066ff';

export const isBitmap = (e: FrameElement): boolean => e.bitmap !== undefined;
export const mediaOf = (doc: Doc): readonly MediaItem[] => doc.media ?? [];
export const findMedia = (doc: Doc, id: string): MediaItem | undefined => doc.media?.find((m) => m.id === id);

/** 'media-N' com N = o maior usado + 1 (ids de símbolos e pastas têm outros prefixos). */
export function nextMediaId(doc: Doc): string {
  let max = 0;
  for (const m of mediaOf(doc)) {
    const n = /^media-(\d+)$/.exec(m.id);
    if (n) max = Math.max(max, Number(n[1]));
  }
  return `media-${max + 1}`;
}

/** O elemento do palco para um bitmap da Library: caixa local [0, L] × [0, A]; só matrix, pivot e locked são do elemento. */
export function bitmapElement(item: Pick<BitmapItem, 'id' | 'width' | 'height'>, matrix?: Matrix, extra?: Pick<GroupElement, 'pivot' | 'locked'>): GroupElement {
  return {
    kind: 'group',
    shape: emptyShape(),
    elements: [],
    bitmap: { mediaId: item.id, width: item.width, height: item.height },
    ...(matrix ? { matrix } : {}),
    ...(extra?.pivot ? { pivot: extra.pivot } : {}),
    ...(extra?.locked ? { locked: true as const } : {}),
  };
}

/** Os 4 cantos de [0,w]×[0,h] levados pela matriz (gridApply), na ordem TL, TR, BR, BL. Serve ao bitmap e ao vídeo. */
export function rectQuad(w: number, h: number, matrix?: Matrix): Quad {
  const m = matrix ?? IDENTITY;
  return [gridApply(m, [0, 0]), gridApply(m, [w, 0]), gridApply(m, [w, h]), gridApply(m, [0, h])];
}

/** A caixa alinhada aos eixos de um quadrilátero. */
export function quadBox(q: Quad): Box {
  const xs = q.map((p) => p[0]);
  const ys = q.map((p) => p[1]);
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
}

/** p dentro de [0,w]×[0,h] levado pela matriz (inversa), com `tolerance` em px do palco (cada eixo local a leva pela inversa). */
export function hitsRect(w: number, h: number, matrix: Matrix | undefined, p: Point, tolerance: number): boolean {
  const inv = invert(matrix ?? IDENTITY);
  if (!inv) return false;
  const [x, y] = applyMatrix(inv, p);
  const tx = tolerance * Math.hypot(inv.a, inv.c);
  const ty = tolerance * Math.hypot(inv.b, inv.d);
  return x >= -tx && x <= w + tx && y >= -ty && y <= h + ty;
}

/** O quadrilátero encosta no retângulo: algum canto dentro, algum lado cruza o retângulo ou o retângulo está dentro dele. */
export function quadTouchesRect(q: Quad, rect: Box): boolean {
  const inRect = (p: Point) => p[0] >= rect.minX && p[0] <= rect.maxX && p[1] >= rect.minY && p[1] <= rect.maxY;
  if (q.some(inRect)) return true;
  const corners: Point[] = [[rect.minX, rect.minY], [rect.maxX, rect.minY], [rect.maxX, rect.maxY], [rect.minX, rect.maxY]];
  const cross = (o: Point, a: Point, b: Point) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const crosses = (a: Point, b: Point, c: Point, d: Point) => {
    const d1 = cross(a, b, c);
    const d2 = cross(a, b, d);
    const d3 = cross(c, d, a);
    const d4 = cross(c, d, b);
    return d1 * d2 <= 0 && d3 * d4 <= 0 && !(d1 === 0 && d2 === 0);
  };
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) if (crosses(q[i]!, q[(i + 1) % 4]!, corners[j]!, corners[(j + 1) % 4]!)) return true;
  const inside = (p: Point) => {
    const s = [0, 1, 2, 3].map((i) => cross(q[i]!, q[(i + 1) % 4]!, p));
    return s.every((v) => v >= 0) || s.every((v) => v <= 0);
  };
  return corners.every(inside);
}

/** Os 4 cantos da caixa do bitmap levados pela matriz, na ordem TL, TR, BR, BL. null se não é bitmap. */
export function bitmapQuad(e: FrameElement): Quad | null {
  return e.bitmap ? rectQuad(e.bitmap.width, e.bitmap.height, e.matrix) : null;
}

/**
 * A forma que o Break Apart faz de um bitmap: o retângulo dele levado pela matriz (os quatro cantos de bitmapQuad, cada um no twip mais próximo), quatro retas
 * sem traço e um preenchimento só, o bitmap do mesmo item repetido com a matriz do elemento do jeito que ela está na grade do original (gridMatrix: a, b, c, d em
 * 1/65536 e tx, ty em twips; fora da grade de pixel a translação fica exata). O preenchimento fica do lado de dentro: à direita das arestas, que andam no sentido
 * horário na tela, e à esquerda quando a matriz espelha. Os pixels transparentes do bitmap não recortam nada, a forma cobre o retângulo inteiro.
 * null se `e` não é bitmap ou os cantos não cercam área (matriz que achata). É a forma desenhada, como rectangleShape: quem a funde com o desenho solto é o chamador.
 */
export function bitmapBreakShape(e: FrameElement): Shape | null {
  const quad = bitmapQuad(e);
  if (!quad) return null;
  // Área com sinal (cadarço) em twips inteiros, para o zero ser exato: positiva = horário na tela (y para baixo).
  const twips = quad.map((p) => [Math.round(p[0] * 20), Math.round(p[1] * 20)] as const);
  let twice = 0;
  twips.forEach((p, i) => {
    const q = twips[(i + 1) % 4]!;
    twice += p[0] * q[1] - q[0] * p[1];
  });
  if (twice === 0) return null;
  const fill = bitmapFill({ mediaId: e.bitmap!.mediaId, matrix: gridMatrix(e.matrix ?? IDENTITY) });
  const inside = twice > 0 ? { left: null, right: fill } : { left: fill, right: null };
  const edges: Edge[] = [];
  quad.forEach((p, i) => {
    const q = quad[(i + 1) % 4]!;
    // Dois cantos no mesmo twip (bitmap minúsculo): a aresta de comprimento zero não existe.
    if (!samePoint(p, q)) edges.push({ seg: lineSeg(p, q), ...inside, stroke: null });
  });
  return { edges };
}

/** A caixa alinhada aos eixos do quadrilátero (sem traço). */
export function bitmapBox(e: FrameElement): Box | null {
  const q = bitmapQuad(e);
  return q ? quadBox(q) : null;
}

/** A caixa local [0,w]×[0,h] (sem a matriz). */
export function bitmapLocalBox(e: FrameElement): Box | null {
  return e.bitmap ? { minX: 0, minY: 0, maxX: e.bitmap.width, maxY: e.bitmap.height } : null;
}

/** p dentro do quadrilátero (inversa da matriz → [0,w]×[0,h]), com `tolerance` em px. O alfa não conta (não conferido). */
export function hitsBitmap(e: FrameElement, p: Point, tolerance: number): boolean {
  return e.bitmap ? hitsRect(e.bitmap.width, e.bitmap.height, e.matrix, p, tolerance) : false;
}

/** O pixel guardado do bitmap `mediaId` em (x, y) inteiros locais: [r, g, b, a]; null = ainda não decodificado (ou não existe). */
export type PixelSource = (mediaId: string, x: number, y: number) => readonly [number, number, number, number] | null;

/**
 * O pixel inteiro do bitmap sob p: o ponto pela inversa da matriz do elemento, floor, preso a [0, w − 1] × [0, h − 1] (o clique com tolerância pode
 * cair um pouco fora da caixa). Sem a grade de twips: a mesma conta do Info. null se `e` não é bitmap ou a matriz não inverte.
 */
export function bitmapPixelUnder(e: FrameElement, p: Point): readonly [x: number, y: number] | null {
  if (!e.bitmap) return null;
  const inv = invert(e.matrix ?? IDENTITY);
  if (!inv) return null;
  const [x, y] = applyMatrix(inv, p);
  return [Math.min(e.bitmap.width - 1, Math.max(0, Math.floor(x))), Math.min(e.bitmap.height - 1, Math.max(0, Math.floor(y)))];
}

/** O quadrilátero do bitmap encosta no retângulo (quadTouchesRect). */
export function bitmapTouchesRect(e: FrameElement, rect: Box): boolean {
  const q = bitmapQuad(e);
  return q ? quadTouchesRect(q, rect) : false;
}

// ---- Pixels ----

/**
 * A,R,G,B pré-multiplicado → RGBA sem pré-multiplicar, no arredondamento que o exportToFile do original dá: c·255/a
 * arredondado, com o meio exato indo para cima quando o alfa é menor que 128 e para baixo nos outros (a causa não foi isolada; os
 * empates são o único lugar onde o arredondamento comum erra). Alfa 0 → pixel transparente preto.
 */
export function losslessToRgba(argb: Uint8Array, width: number, height: number): RgbaImage {
  const out = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const a = argb[i * 4]!;
    if (a === 0) continue;
    for (let k = 0; k < 3; k++) {
      const twice = 2 * argb[i * 4 + 1 + k]! * 255;
      const v = a < 128 ? Math.floor((twice + a) / (2 * a)) : Math.floor((twice + a - 1) / (2 * a));
      out[i * 4 + k] = Math.min(255, v);
    }
    out[i * 4 + 3] = a;
  }
  return { width, height, data: out };
}

/**
 * Pixels de um bitmap sem perda (inflate injetado: zlib do Node nos testes, DecompressionStream no app). Sem alfa (`hasAlpha` falso) o alfa guardado é
 * ignorado: R, G, B como estão e A = 255, como o original desenham (o pixel zero do cru cortado sai preto opaco). Com alfa, losslessToRgba.
 * JPEG → null.
 */
export function bitmapPixels(item: BitmapItem, inflate: (zlib: Uint8Array) => Uint8Array): RgbaImage | null {
  if (item.data.format !== 'lossless') return null;
  const raw = inflate(item.data.zlib);
  const n = item.width * item.height;
  if (raw.length < n * 4) return null;
  if (item.data.hasAlpha) return losslessToRgba(raw, item.width, item.height);
  const data = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    data[i * 4] = raw[i * 4 + 1]!;
    data[i * 4 + 1] = raw[i * 4 + 2]!;
    data[i * 4 + 2] = raw[i * 4 + 3]!;
    data[i * 4 + 3] = 255;
  }
  return { width: item.width, height: item.height, data };
}

/** Largura e altura pelo SOF (baseline e progressivo); null se não acha. */
export function jpegSize(bytes: Uint8Array): { readonly width: number; readonly height: number } | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let i = 2;
  while (i + 4 <= bytes.length) {
    if (bytes[i] !== 0xff) {
      i++;
      continue;
    }
    const marker = bytes[i + 1]!;
    if (marker === 0xff) {
      i++;
      continue;
    }
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
      i += 2;
      continue;
    }
    const length = (bytes[i + 2]! << 8) | bytes[i + 3]!;
    // SOF0 a SOF15, menos DHT (c4), JPG (c8) e DAC (cc).
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (i + 9 > bytes.length) return null;
      return { height: (bytes[i + 5]! << 8) | bytes[i + 6]!, width: (bytes[i + 7]! << 8) | bytes[i + 8]! };
    }
    i += 2 + length;
  }
  return null;
}

/** Cada pixel por transform (floor(c·m/256) + soma, preso a 0-255, alfa incluso) e depois faded (fadeColor por canal RGB). Novo objeto. */
export function recolorPixels(image: RgbaImage, recolor: BitmapRecolor): RgbaImage {
  const out = new Uint8Array(image.data);
  const t = recolor.transform;
  for (let i = 0; i < image.width * image.height; i++) {
    if (image.data[i * 4 + 3] === 0) continue;
    if (t) for (let c = 0; c < 4; c++) out[i * 4 + c] = Math.max(0, Math.min(255, Math.floor((image.data[i * 4 + c]! * t.mult[c]!) / 256) + t.add[c]!));
    if (recolor.faded) {
      // O mesmo esmaecido do fadeColor: cada canal RGB até a metade do caminho para o branco, o meio para cima.
      for (let c = 0; c < 3; c++) out[i * 4 + c] = Math.ceil((out[i * 4 + c]! + 255) / 2);
    }
  }
  return { width: image.width, height: image.height, data: out };
}

// ---- Janela de propriedades ----

/** "64 x 48 pixels, 32-bit color". */
export const bitmapInfoText = (item: BitmapItem): string => `${item.width} x ${item.height} pixels, 32-bit color`;

/** Linha de compressão e qualidade do Bitmap Properties: Photo (JPEG) ou Lossless (PNG/GIF), imported/custom e o número. */
export function bitmapCompressionView(item: BitmapItem): { readonly compression: string; readonly useImported: boolean; readonly quality: number | null } {
  if (item.compression === 'lossless') return { compression: 'Lossless (PNG/GIF)', useImported: false, quality: null };
  return { compression: 'Photo (JPEG)', useImported: item.quality === undefined, quality: item.quality ?? 50 };
}

// ---- Swap do bitmap ----

/** Onde está o bitmap que o Swap... troca: a camada, o índice no keyframe e o item de que ele usa. */
export interface BitmapSwapTarget {
  readonly layer: number;
  readonly index: number;
  readonly mediaId: string;
}

/** Swap só com exatamente um bitmap entre os elementos selecionados do quadro (parte solta junto não impede, como swapTarget); senão null. */
export function bitmapSwapTarget(view: Doc, sel: PlacedSelection | null, frame: number): BitmapSwapTarget | null {
  if (!sel || sel.frame !== frame) return null;
  let found: BitmapSwapTarget | null = null;
  for (const part of stageParts(sel)) {
    const content = frameContentAt(view, part.layer, frame);
    if (!content) return null;
    for (const i of part.selection.groups) {
      const e = content.elements[i];
      if (!e?.bitmap || found) return null;
      found = { layer: part.layer, index: i, mediaId: e.bitmap.mediaId };
    }
  }
  return found;
}

/**
 * Troca só o bitmap da instância: a matriz, o ponto de transformação e a trava ficam (80×60 a 2x vira 128×96) e resolveInstances refaz
 * o tamanho. O mesmo item ou um item que não é bitmap → null (sem passo). Não muta nada.
 */
export function swapBitmap(view: Doc, frame: number, target: BitmapSwapTarget, mediaId: string): Doc | null {
  const item = findMedia(view, mediaId);
  if (!item || item.kind !== 'bitmap' || mediaId === target.mediaId) return null;
  const content = frameContentAt(view, target.layer, frame);
  const e = content?.elements[target.index];
  if (!content || !e?.bitmap) return null;
  const { recolor: _recolor, ...bare } = e.bitmap;
  const swapped: FrameElement = { ...e, bitmap: { ...bare, mediaId } };
  const elements = content.elements.map((x, i) => (i === target.index ? swapped : x));
  return resolveInstances(setFrameContent(view, target.layer, frame, { shape: content.shape, elements }));
}

/** A lista da janela Swap Bitmap: só os bitmaps da Library (símbolos e sons não aparecem), em ordem crescente de nome, o atual marcado. */
export function swapBitmapItems(doc: Doc, current: string): { id: string; name: string; current: boolean }[] {
  return mediaOf(doc)
    .filter((m): m is BitmapItem => m.kind === 'bitmap')
    .sort((a, b) => compareLibraryNames(a.name, b.name))
    .map((m) => ({ id: m.id, name: m.name, current: m.id === current }));
}

// A borda do palco. No original, com o Pasteboard ligado, o fundo do documento passa direto para o cinza do pasteboard: nem linha, nem sombra, nem
// pixel de mistura. Aqui ficam o retângulo do palco em pixels inteiros de dispositivo (é o que o Flush pinta) e a medida
// dos anéis de pixels em volta dele numa captura, que o teste contra o original e a ação e2e usam.
import type { RgbaImage } from './png';

/** Retângulo em pixels inteiros de dispositivo: (x, y) é o primeiro pixel de dentro; w × h pixels. */
export interface PixelBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * O palco na tela: começa no pixel inteiro (left, top) já arredondado pelo chamador e mede round(width·dpr) × round(height·dpr), onde width/height são o
 * tamanho do documento vezes a escala de tela (CSS px). Borda seca: o fundo é pintado exatamente nisto, sem passar pela matriz de zoom (que no zoom
 * fracionário deixaria uma coluna e uma linha de antialias).
 */
export function stageDeviceBox(left: number, top: number, width: number, height: number, dpr: number): PixelBox {
  return { x: left, y: top, w: Math.max(1, Math.round(width * dpr)), h: Math.max(1, Math.round(height * dpr)) };
}

/** O palco como foi pintado (box de stageDeviceBox), em unidades do palco: box.w / k × box.h / k, k = escala de tela × dpr. */
export function stagePaintSize(box: PixelBox, k: number): { width: number; height: number } {
  return { width: box.w / k, height: box.h / k };
}

/** Cores (#rrggbb, sem alfa) e quantos pixels de cada, num anel. */
export type ColorCounts = Readonly<Record<string, number>>;

export type StageSide = 'left' | 'right' | 'top' | 'bottom';

export interface StageRings {
  /** Anel 0: a primeira volta de pixels de dentro do palco (as quatro bordas, cantos inclusos). */
  inside: ColorCounts;
  /** rings[k-1] = a volta a distância k (Chebyshev) fora do palco: o lado, os cantos e as diagonais até k. */
  rings: readonly ColorCounts[];
  /** Lados cuja borda (o anel 0 daquele lado) cai dentro de `view`; o lado fora da vista não é medido. */
  sides: readonly StageSide[];
}

export interface StageBorderExpect {
  /** Cor do fundo do documento (anel 0). */
  inside: string;
  /** Cor esperada em cada anel de fora, do 1º ao último; o tamanho dá a profundidade medida. */
  rings: readonly string[];
}

/** A vista cortada pela imagem: só estes pixels existem para a medida. */
function visibleBox(image: RgbaImage, view: PixelBox): PixelBox {
  const x = Math.max(0, view.x);
  const y = Math.max(0, view.y);
  const right = Math.min(image.width, view.x + view.w);
  const bottom = Math.min(image.height, view.y + view.h);
  return { x, y, w: Math.max(0, right - x), h: Math.max(0, bottom - y) };
}

function hex(image: RgbaImage, x: number, y: number): string {
  const i = (y * image.width + x) * 4;
  const h = (v: number) => v.toString(16).padStart(2, '0');
  return `#${h(image.data[i]!)}${h(image.data[i + 1]!)}${h(image.data[i + 2]!)}`;
}

/** Percorre os pixels dos anéis 0..depth que estão na vista; o 0 é a volta de dentro e k >= 1 a de fora, a distância k (Chebyshev). */
function walkRings(image: RgbaImage, stage: PixelBox, view: PixelBox, depth: number, visit: (ring: number, x: number, y: number) => void): void {
  const v = visibleBox(image, view);
  const [right, bottom] = [stage.x + stage.w - 1, stage.y + stage.h - 1];
  const x0 = Math.max(v.x, stage.x - depth);
  const x1 = Math.min(v.x + v.w - 1, right + depth);
  const y0 = Math.max(v.y, stage.y - depth);
  const y1 = Math.min(v.y + v.h - 1, bottom + depth);
  for (let y = y0; y <= y1; y++) {
    const dy = Math.max(stage.y - y, y - bottom, 0);
    for (let x = x0; x <= x1; x++) {
      const dx = Math.max(stage.x - x, x - right, 0);
      const k = Math.max(dx, dy);
      if (k === 0) {
        if (x === stage.x || x === right || y === stage.y || y === bottom) visit(0, x, y);
      } else if (k <= depth) visit(k, x, y);
    }
  }
}

/** Os lados do palco cuja linha de borda tem algum pixel dentro da vista (e da imagem). */
function sidesInView(image: RgbaImage, stage: PixelBox, view: PixelBox): StageSide[] {
  const v = visibleBox(image, view);
  const [right, bottom] = [stage.x + stage.w - 1, stage.y + stage.h - 1];
  const inCols = (c: number) => c >= v.x && c < v.x + v.w;
  const inRows = (r: number) => r >= v.y && r < v.y + v.h;
  const colsOverlap = stage.x <= v.x + v.w - 1 && right >= v.x;
  const rowsOverlap = stage.y <= v.y + v.h - 1 && bottom >= v.y;
  const sides: StageSide[] = [];
  if (inCols(stage.x) && rowsOverlap) sides.push('left');
  if (inCols(right) && rowsOverlap) sides.push('right');
  if (inRows(stage.y) && colsOverlap) sides.push('top');
  if (inRows(bottom) && colsOverlap) sides.push('bottom');
  return sides;
}

/** Mede os anéis 0..depth em volta de `stage`, só com os pixels dentro de `view` (e da imagem). */
export function measureStageRings(image: RgbaImage, stage: PixelBox, view: PixelBox, depth: number): StageRings {
  const counts: Record<string, number>[] = Array.from({ length: depth + 1 }, () => ({}));
  walkRings(image, stage, view, depth, (ring, x, y) => {
    const c = hex(image, x, y);
    counts[ring]![c] = (counts[ring]![c] ?? 0) + 1;
  });
  return { inside: counts[0]!, rings: counts.slice(1), sides: sidesInView(image, stage, view) };
}

/**
 * Diferenças entre a medida e o esperado, uma frase por anel errado (cor achada, quantos pixels, um exemplo com x, y), mais "nenhum lado do palco na
 * vista" quando sides é vazio. Vazio = borda como o esperado.
 */
export function stageBorderProblems(image: RgbaImage, stage: PixelBox, view: PixelBox, expected: StageBorderExpect): string[] {
  if (sidesInView(image, stage, view).length === 0) return ['nenhum lado do palco na vista'];
  const want = [expected.inside, ...expected.rings];
  const wrong: Map<string, { n: number; x: number; y: number }>[] = want.map(() => new Map());
  walkRings(image, stage, view, expected.rings.length, (ring, x, y) => {
    const c = hex(image, x, y);
    if (c === want[ring]) return;
    const seen = wrong[ring]!.get(c);
    if (seen) seen.n++;
    else wrong[ring]!.set(c, { n: 1, x, y });
  });
  const problems: string[] = [];
  wrong.forEach((found, ring) => {
    if (found.size === 0) return;
    const parts = [...found].map(([c, f]) => `${f.n} ${f.n === 1 ? 'pixel' : 'pixels'} ${c} (ex.: ${f.x}, ${f.y})`);
    problems.push(`anel ${ring}: esperado ${want[ring]}, achado ${parts.join('; ')}`);
  });
  return problems;
}

/** Cor do espaço entre as quatro células da folha (magenta, que nunca é cor de palco). */
const SHEET_GAP = [255, 0, 255, 255] as const;
const SHEET_GAP_PX = 4;

/** Folha de evidência: os quatro cantos (size × size pixels centrados no canto) ampliados `scale` vezes, 2 × 2, separados por um espaço magenta. */
export function stageCornerSheet(image: RgbaImage, stage: PixelBox, size: number, scale: number): RgbaImage {
  const cell = size * scale;
  const width = 2 * cell + SHEET_GAP_PX;
  const data = new Uint8Array(width * width * 4);
  for (let i = 0; i < width * width; i++) data.set(SHEET_GAP, i * 4);
  const half = Math.floor(size / 2);
  // O canto é a fronteira entre o último pixel de dentro e o primeiro de fora.
  const corners: [number, number][] = [
    [stage.x, stage.y],
    [stage.x + stage.w, stage.y],
    [stage.x, stage.y + stage.h],
    [stage.x + stage.w, stage.y + stage.h],
  ];
  corners.forEach(([cx, cy], n) => {
    const [ox, oy] = [(n % 2) * (cell + SHEET_GAP_PX), Math.floor(n / 2) * (cell + SHEET_GAP_PX)];
    for (let y = 0; y < cell; y++) {
      for (let x = 0; x < cell; x++) {
        const sx = cx - half + Math.floor(x / scale);
        const sy = cy - half + Math.floor(y / scale);
        const at = ((oy + y) * width + ox + x) * 4;
        if (sx < 0 || sy < 0 || sx >= image.width || sy >= image.height) data.set([0, 0, 0, 255], at);
        else data.set(image.data.subarray((sy * image.width + sx) * 4, (sy * image.width + sx) * 4 + 4), at);
      }
    }
  });
  return { width, height: width, data };
}

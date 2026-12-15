// A medida da figura de um ícone chapado numa imagem: do que se vê (pixels de tinta sobre o fundo) tira as áreas cheias, os elementos de contorno preto, as linhas de
// referência e as marcas soltas, com a caixa, o tamanho e a posição de cada uma. É a mesma conta para a imagem do original e para o raster do desenho daqui, então o teste
// compara figura com figura, sem copiar pixel. Puro: só lê a imagem. Quem a carrega direto pelo Node (a ferramenta de medida) exige só `import type`.
import type { RgbaImage } from './png';

/** Caixa inclusiva: x0, y0, x1, y1. */
export type FigureBox = readonly [number, number, number, number];

interface Px {
  readonly x: number;
  readonly y: number;
  readonly c: number;
}

/** A caixa que cobre os pontos. */
export function figureBox(ps: readonly { readonly x: number; readonly y: number }[]): FigureBox {
  return [Math.min(...ps.map((p) => p.x)), Math.min(...ps.map((p) => p.y)), Math.max(...ps.map((p) => p.x)), Math.max(...ps.map((p) => p.y))];
}

/** Os componentes conexos de um conjunto de pixels (4 ou 8 vizinhos), cada um em ordem de linha e todos em ordem do primeiro pixel. */
export function figureComponents<T extends { readonly x: number; readonly y: number }>(ps: readonly T[], eight: boolean): T[][] {
  const key = (x: number, y: number): string => `${x},${y}`;
  const left = new Map(ps.map((p) => [key(p.x, p.y), p]));
  const out: T[][] = [];
  const steps = eight ? [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] : [[1, 0], [-1, 0], [0, 1], [0, -1]];
  for (const start of ps) {
    if (!left.has(key(start.x, start.y))) continue;
    const group: T[] = [];
    const queue = [start];
    left.delete(key(start.x, start.y));
    while (queue.length) {
      const p = queue.pop()!;
      group.push(p);
      for (const [sx, sy] of steps) {
        const k = key(p.x + sx!, p.y + sy!);
        const q = left.get(k);
        if (q) {
          left.delete(k);
          queue.push(q);
        }
      }
    }
    out.push(group.sort((p, q) => p.y - q.y || p.x - q.x));
  }
  return out.sort((p, q) => p[0]!.y - q[0]!.y || p[0]!.x - q[0]!.x);
}

/** Uma área cheia de uma cor (4-conexa que não é preto): a caixa e o tamanho, relativos ao canto do desenho. */
export interface FlatFill {
  readonly colour: string;
  readonly box: FigureBox;
  readonly pixels: number;
  readonly size: readonly [number, number];
}

/** Um elemento: a área cheia com 1 px de contorno preto em volta (o anel todo preto). A caixa é a do contorno. */
export interface FlatElement {
  readonly fill: string;
  readonly outline: FigureBox;
  readonly size: readonly [number, number];
}

/** Onde a linha de referência corta um elemento: na borda ou no meio dele; null = em lugar nenhum dele. */
export type FlatCut = 'top' | 'middle' | 'bottom' | 'left' | 'center' | 'right' | null;

/** Uma linha de referência: preta, fora dos elementos. `cuts` tem uma entrada por elemento, na ordem de `elements`; `behindElement`: passa por dentro de algum elemento. */
export type FlatLine =
  | { readonly y: number; readonly x: readonly [number, number]; readonly length: number; readonly cuts: readonly FlatCut[]; readonly behindElement: boolean }
  | { readonly x: number; readonly y: readonly [number, number]; readonly length: number; readonly cuts: readonly FlatCut[]; readonly behindElement: boolean };

/** Uma marca solta: componente preto 8-conexo fora dos elementos e das linhas, com os pixels relativos ao canto do desenho. */
export interface FlatMark {
  readonly box: FigureBox;
  readonly pixels: number;
  readonly at: readonly (readonly [number, number])[];
}

export interface FlatFigure {
  /** A caixa do desenho na imagem (absoluta); as partes são relativas ao canto dela. */
  readonly box: FigureBox;
  readonly fills: readonly FlatFill[];
  readonly elements: readonly FlatElement[];
  readonly lines?: readonly FlatLine[];
  readonly marks?: readonly FlatMark[];
}

const hex = (c: number): string => `#${c.toString(16).padStart(6, '0')}`;

/** O valor mais comum; no empate, o menor (a medida não depende da ordem). */
function mode(values: readonly number[]): number {
  const count = new Map<number, number>();
  for (const v of values) count.set(v, (count.get(v) ?? 0) + 1);
  return [...count].sort((p, q) => q[1] - p[1] || p[0] - q[0])[0]![0];
}

/**
 * A figura do ícone chapado dentro da área (caixa inclusiva da imagem, com folga em volta do desenho). Fundo = a cor mais comum no anel da área; desenho = os pixels
 * diferentes do fundo. As áreas cheias são os componentes 4-conexos de cada cor que não é o preto `#000000`; elemento é a área cujo anel de 1 px é todo preto. Com `lines`
 * ('rows': linhas horizontais, como no Distribute vertical; 'columns': verticais), as linhas de referência são as linhas (ou colunas) com preto fora de todo elemento, com a
 * extensão e onde cortam cada elemento; as marcas são os pretos 8-conexos que sobram fora dos elementos e das linhas. `lines` só aparece com o parâmetro e `marks` só quando há.
 */
export function flatFigure(image: RgbaImage, area: FigureBox, lines?: 'rows' | 'columns'): FlatFigure {
  const all: Px[] = [];
  const ring: number[] = [];
  for (let y = area[1]; y <= area[3]; y++) {
    for (let x = area[0]; x <= area[2]; x++) {
      const i = (y * image.width + x) * 4;
      const c = (image.data[i]! << 16) | (image.data[i + 1]! << 8) | image.data[i + 2]!;
      all.push({ x, y, c });
      if (x === area[0] || x === area[2] || y === area[1] || y === area[3]) ring.push(c);
    }
  }
  const background = mode(ring);
  const drawn = all.filter((p) => p.c !== background);
  if (drawn.length === 0) throw new Error('nada desenhado na área: só o fundo');
  const box = figureBox(drawn);
  const rel = (b: FigureBox): FigureBox => [b[0] - box[0], b[1] - box[1], b[2] - box[0], b[3] - box[1]];
  const sizeOf = (b: FigureBox): readonly [number, number] => [b[2] - b[0] + 1, b[3] - b[1] + 1];

  const fillPx = drawn.filter((p) => p.c !== 0);
  const fills = [...new Set(fillPx.map((p) => p.c))]
    .flatMap((c) => figureComponents(fillPx.filter((p) => p.c === c), false).map((g) => ({ colour: hex(c), box: figureBox(g), pixels: g.length })))
    .sort((p, q) => p.box[1] - q.box[1] || p.box[0] - q.box[0]);
  const black = drawn.filter((p) => p.c === 0);
  const blackAt = new Set(black.map((p) => `${p.x},${p.y}`));
  const elements = fills
    .map((f) => {
      const outline: FigureBox = [f.box[0] - 1, f.box[1] - 1, f.box[2] + 1, f.box[3] + 1];
      let [ringPx, inked] = [0, 0];
      for (let y = outline[1]; y <= outline[3]; y++) {
        for (let x = outline[0]; x <= outline[2]; x++) {
          if (x !== outline[0] && x !== outline[2] && y !== outline[1] && y !== outline[3]) continue;
          ringPx++;
          if (blackAt.has(`${x},${y}`)) inked++;
        }
      }
      return { fill: f.colour, outline, ring: ringPx, inked };
    })
    .filter((e) => e.inked === e.ring);
  const inside = (p: Px): boolean => elements.some((e) => p.x >= e.outline[0] && p.x <= e.outline[2] && p.y >= e.outline[1] && p.y <= e.outline[3]);
  const outsideBlack = black.filter((p) => !inside(p));

  const byRows = lines === 'rows';
  let lineList: FlatLine[] = [];
  /** Em que linha (ou coluna) do desenho há uma linha de referência. */
  const lineAxis = new Set<number>();
  if (lines) {
    const at = [...new Set(outsideBlack.map((p) => (byRows ? p.y : p.x)))].sort((p, q) => p - q);
    for (const v of at) lineAxis.add(v - box[byRows ? 1 : 0]);
    lineList = at.map((v): FlatLine => {
      const along = black.filter((p) => (byRows ? p.y : p.x) === v).map((p) => (byRows ? p.x : p.y));
      const [from, to] = [Math.min(...along), Math.max(...along)];
      const cuts = elements.map((e): FlatCut => {
        const [lo, hi] = byRows ? [e.outline[1], e.outline[3]] : [e.outline[0], e.outline[2]];
        return v === lo ? (byRows ? 'top' : 'left') : v === hi ? (byRows ? 'bottom' : 'right') : v === (lo + hi) / 2 ? (byRows ? 'middle' : 'center') : null;
      });
      // Passa por trás do elemento: no meio dele o pixel é o preenchimento, não preto.
      const behindElement = elements.some((e) => (byRows ? v > e.outline[1] && v < e.outline[3] : v > e.outline[0] && v < e.outline[2]));
      return byRows
        ? { y: v - box[1], x: [from - box[0], to - box[0]], length: to - from + 1, cuts, behindElement }
        : { x: v - box[0], y: [from - box[1], to - box[1]], length: to - from + 1, cuts, behindElement };
    });
  }
  const markPx = outsideBlack.filter((p) => !lineAxis.has(byRows ? p.y - box[1] : p.x - box[0]));
  const marks: FlatMark[] = figureComponents(markPx, true).map((g) => ({
    box: rel(figureBox(g)),
    pixels: g.length,
    at: g.map((p): readonly [number, number] => [p.x - box[0], p.y - box[1]]),
  }));

  return {
    box,
    fills: fills.map((f) => ({ ...f, box: rel(f.box), size: sizeOf(f.box) })),
    elements: elements.map((e) => ({ fill: e.fill, outline: rel(e.outline), size: sizeOf(e.outline) })),
    ...(lines ? { lines: lineList } : {}),
    ...(marks.length ? { marks } : {}),
  };
}

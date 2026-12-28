// File > Print: o que sai em cada folha. Quais quadros, a matriz documento → folha, o recorte, as caixas, as linhas do Grid, as legendas;
// o SVG de cada folha e o HTML da impressão. Puro (só lê o documento).

import type { Matrix } from './affine';
import { documentHasVideo } from './embeddedVideo';
import type { Box, Point } from './geometry';
import { timelineFrameCount, type Doc, type Timeline } from './document';
import type { ExportSource } from './exportImage';
import { paperOf, printableArea, type PageSetup, type PrintFrames } from './pageSetup';
import { frameSvgParts, svgNumber, type SvgVideoPicture } from './svgExport';

/** Um quadro impresso: índice da cena em doc.timelines e quadro (0-based). */
export interface PrintFrame {
  readonly scene: number;
  readonly frame: number;
}

/** first: o quadro 0 de cada cena; all: 0..max(1, timelineFrameCount) − 1 de cada cena, cenas em ordem. Documento vazio = [{0, 0}]. */
export function printFrames(doc: Doc, frames: PrintFrames): readonly PrintFrame[] {
  const out: PrintFrame[] = [];
  doc.timelines.forEach((t, scene) => {
    const count = frames === 'first' ? 1 : Math.max(1, timelineFrameCount(t));
    for (let frame = 0; frame < count; frame++) out.push({ scene, frame });
  });
  return out.length ? out : [{ scene: 0, frame: 0 }];
}

export interface PrintCell {
  readonly scene: number;
  readonly frame: number;
  /** Documento (px) → folha (pt). Actual/Fit: escala s, sem deslocamento; Storyboard: escala w/Ws e o canto da caixa. */
  readonly matrix: Matrix;
  /** Recorte em pt: o retângulo das margens (Actual/Fit) ou a caixa (Storyboard). */
  readonly clip: Box;
  /** Storyboard: camadas escondidas saem. */
  readonly showHidden: boolean;
  /** "<cena> - <quadro>" com a origem da linha de base, só com Label frames. */
  readonly label: { readonly text: string; readonly at: Point } | null;
}

export interface PrintPage {
  readonly width: number; // pt, papel orientado
  readonly height: number;
  readonly cells: readonly PrintCell[];
  /** Boxes: a moldura de cada caixa com quadro. */
  readonly boxes: readonly Box[];
  /** Grid: as linhas do meio dos vãos. */
  readonly lines: readonly (readonly [Point, Point])[];
}

const EPS = 1e-9;
const scaleMatrix = (s: number, tx = 0, ty = 0): Matrix => ({ a: s, b: 0, c: 0, d: s, tx, ty });

/**
 * As folhas na ordem de impressão. Actual Size e Fit On One Page desenham igual (o palco encaixado na área útil, o canto (0, 0) no canto do papel, recorte
 * nas margens); Fit = uma folha por quadro e Actual Size tantas quantas o palco na escala pede, todas com o mesmo desenho (como o PDF do original). Storyboard:
 * caixas na proporção do palco, N linhas por folha. Só lê doc.timelines, doc.width e doc.height: seleção, onion, Preview Mode e edição de símbolo não entram.
 */
export function printPlan(doc: Doc, setup: PageSetup): readonly PrintPage[] {
  const paper = paperOf(setup);
  const area = printableArea(setup);
  const W = area.maxX - area.minX;
  const H = area.maxY - area.minY;
  const frames = printFrames(doc, setup.frames);
  const Ws = doc.width;
  const Hs = doc.height;
  const page = (cells: readonly PrintCell[], boxes: readonly Box[] = [], lines: readonly (readonly [Point, Point])[] = []): PrintPage => ({ width: paper.width, height: paper.height, cells, boxes, lines });

  if (setup.layout === 'actual' || setup.layout === 'fit') {
    const s = Math.min(W / Ws, H / Hs);
    const perFrame =
      setup.layout === 'fit' ? 1 : Math.max(1, Math.ceil((Ws * setup.scale) / 100 / W - EPS)) * Math.max(1, Math.ceil((Hs * setup.scale) / 100 / H - EPS));
    const pages: PrintPage[] = [];
    for (const f of frames) {
      const cell: PrintCell = { scene: f.scene, frame: f.frame, matrix: scaleMatrix(s), clip: area, showHidden: false, label: null };
      for (let i = 0; i < perFrame; i++) pages.push(page([cell]));
    }
    return pages;
  }

  // Storyboard.
  const n = setup.framesAcross;
  const g = setup.frameMargin;
  const w = Math.max(0.01, (W - (n - 1) * g) / n);
  const h = (w * Hs) / Ws;
  let rows = 1;
  while ((rows + 1) * h + rows * g <= H + EPS && rows < 100000) rows++;
  const step = setup.labelFrames ? H / rows : rows === 1 ? 0 : (H - h) / (rows - 1);
  const perPage = n * rows;
  const pages: PrintPage[] = [];
  for (let start = 0; start < frames.length; start += perPage) {
    const cells: PrintCell[] = [];
    const boxes: Box[] = [];
    frames.slice(start, start + perPage).forEach((f, k) => {
      const x = area.minX + (k % n) * (w + g);
      const y = area.minY + Math.floor(k / n) * step;
      const box: Box = { minX: x, minY: y, maxX: x + w, maxY: y + h };
      const sceneName = doc.timelines[f.scene]?.name ?? '';
      cells.push({
        scene: f.scene,
        frame: f.frame,
        matrix: scaleMatrix(w / Ws, x, y),
        clip: box,
        showHidden: true,
        label: setup.labelFrames ? { text: `${sceneName} - ${f.frame + 1}`, at: [x + 3, y + h + 11] } : null,
      });
      boxes.push(box);
    });
    const lines: (readonly [Point, Point])[] = [];
    if (setup.layout === 'grid') {
      for (let j = 0; j < n - 1; j++) {
        const x = area.minX + (j + 1) * (w + g) - g / 2;
        lines.push([[x, area.minY], [x, area.minY + H]]);
      }
      for (let i = 0; i < rows - 1; i++) {
        // Sem legenda a linha vai no meio do vão entre as caixas; com legenda, no topo da linha seguinte.
        const y = setup.labelFrames ? area.minY + (i + 1) * step : area.minY + i * step + (h + step) / 2;
        lines.push([[area.minX, y], [area.minX + W, y]]);
      }
    }
    pages.push(page(cells, setup.layout === 'boxes' ? boxes : [], lines));
  }
  return pages;
}

const printMemo = new WeakMap<Timeline, Map<boolean, Timeline>>();

/**
 * A Timeline como sai na folha: o que o exportTimeline faz (Guide some, contorno cheio) e, com showHidden, as escondidas que não são Guide visíveis (o
 * Storyboard as imprime; Actual e Fit não). Estável: a mesma Timeline dá o mesmo objeto.
 */
export function printTimeline(t: Timeline, showHidden: boolean): Timeline {
  let byFlag = printMemo.get(t);
  if (!byFlag) printMemo.set(t, (byFlag = new Map()));
  const hit = byFlag.get(showHidden);
  if (hit) return hit;
  const out = showHidden && t.layers.some((l) => !l.visible && l.layerType !== 'guide') ? { ...t, layers: t.layers.map((l) => (!l.visible && l.layerType !== 'guide' ? { ...l, visible: true } : l)) } : t;
  byFlag.set(showHidden, out);
  return out;
}

const num = (v: number): string => svgNumber(v, 3);
const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const matrixAttr = (m: Matrix): string => `matrix(${[m.a, m.b, m.c, m.d].map((v) => svgNumber(v, 6)).join(' ')} ${num(m.tx)} ${num(m.ty)})`;

/** O quadro que cada célula das folhas imprime, como fonte de exportação. */
export function printSources(doc: Doc, pages: readonly PrintPage[]): readonly ExportSource[] {
  return pages.flatMap((page) => page.cells.map((cell) => cellSource(doc, cell)));
}

function cellSource(doc: Doc, cell: PrintPage['cells'][number]): ExportSource {
  const timeline = printTimeline(doc.timelines[cell.scene] ?? doc.timelines[0]!, cell.showHidden);
  return { timeline, frame: cell.frame, library: doc.library ?? [], width: doc.width, height: doc.height, background: doc.backgroundColor, ...(documentHasVideo(doc) ? { media: doc.media! } : {}) };
}

/**
 * O <svg> de uma folha (width/height em pt, viewBox em pt): cada célula como <g clip-path><g transform> com frameSvgParts(…, `p${i}c${j}-`), depois molduras
 * (#000000, 0.24), linhas (#555555, 0.24) e legendas (sans-serif 10). Sem fundo: o fundo do documento não é pintado (nenhum retângulo branco nos PDFs do original).
 */
export function printPageSvg(doc: Doc, page: PrintPage, index: number, video?: SvgVideoPicture): string {
  let defs = '';
  let body = '';
  page.cells.forEach((cell, j) => {
    const id = `p${index}c${j}-`;
    const parts = frameSvgParts(cellSource(doc, cell), id, undefined, video);
    const c = cell.clip;
    defs += `<clipPath id="${id}clip"><rect x="${num(c.minX)}" y="${num(c.minY)}" width="${num(c.maxX - c.minX)}" height="${num(c.maxY - c.minY)}"/></clipPath>${parts.defs}`;
    body += `<g clip-path="url(#${id}clip)"><g transform="${matrixAttr(cell.matrix)}">${parts.body}</g></g>`;
  });
  for (const b of page.boxes) {
    body += `<rect x="${num(b.minX)}" y="${num(b.minY)}" width="${num(b.maxX - b.minX)}" height="${num(b.maxY - b.minY)}" fill="none" stroke="#000000" stroke-width="0.24"/>`;
  }
  for (const [a, b] of page.lines) body += `<path d="M${num(a[0])} ${num(a[1])}L${num(b[0])} ${num(b[1])}" fill="none" stroke="#555555" stroke-width="0.24"/>`;
  for (const cell of page.cells) {
    if (cell.label) body += `<text x="${num(cell.label.at[0])}" y="${num(cell.label.at[1])}" font-family="sans-serif" font-size="10" fill="#000000">${esc(cell.label.text)}</text>`;
  }
  const [W, H] = [num(page.width), num(page.height)];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}pt" height="${H}pt" viewBox="0 0 ${W} ${H}">${defs ? `<defs>${defs}</defs>` : ''}${body}</svg>`;
}

/** O documento HTML da impressão: @page do tamanho da 1ª folha, margem 0, uma `.sheet` por folha com quebra de página. */
export function printHtml(doc: Doc, pages: readonly PrintPage[], title: string, video?: SvgVideoPicture): string {
  const first = pages[0];
  const [W, H] = first ? [num(first.width), num(first.height)] : ['595.32', '841.92'];
  const sheets = pages.map((p, i) => `<div class="sheet">${printPageSvg(doc, p, i, video)}</div>`).join('\n');
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<title>${esc(title)}</title>
<style>
@page { size: ${W}pt ${H}pt; margin: 0; }
html, body { margin: 0; padding: 0; }
.sheet { width: ${W}pt; height: ${H}pt; overflow: hidden; break-inside: avoid; }
.sheet + .sheet { break-before: page; }
.sheet svg { display: block; }
</style>
</head>
<body>
${sheets}
</body>
</html>
`;
}

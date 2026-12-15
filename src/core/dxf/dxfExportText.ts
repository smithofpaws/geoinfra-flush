// O texto no DXF exportado: um TEXT por linha do campo, com a altura (o tamanho dividido por 1,4, o inverso do que o Import multiplica), o ponto da linha de base
// no sentido da escrita, o giro e a cor da primeira letra. A linha de base é a exata (a subida da fonte, sem o arredondamento para o pixel que o layout do palco faz)
// e o centralizado e o alinhado à direita usam a sobra exata. Puro; o ambiente de fontes decide as medidas (sem fonte, a subida é 0,9 do tamanho).

import type { Matrix } from '../affine';
import type { FrameElement } from '../document';
import { gridApply } from '../fixedMatrix';
import type { Point } from '../geometry';
import { textOf, type TextField, type TextRun } from '../text/field';
import type { FontEnvironment } from '../text/fonts';
import { layoutText, lineMetricsOf } from '../text/layout';
import type { FontFile } from '../text/sfnt';

/** A linha de texto pronta para o arquivo: o texto, o ponto da linha de base (do arquivo), a altura, o giro (graus do arquivo) e a cor da 1ª letra. */
export interface DxfTextLine {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly height: number;
  readonly rotation: number;
  readonly color: string;
}

/** O 1,4 do original entre o tamanho em twips e a altura do TEXT. */
const HEIGHT_DIVISOR = 1.4;

const twips = (px: number): number => Math.round(px * 20);
const roundHalfUp = (v: number): number => Math.floor(v + 0.5);

/** O campo quebra e alinha dentro da largura da área (o mesmo teste do layout: Static que cresce e vertical não). */
function alignsInsideArea(field: TextField): boolean {
  if (field.orientation !== 'horizontal') return false;
  if (field.textType === 'static' && field.autoExpand) return false;
  return (field.lineType === 'multiline' || field.textType === 'static') && field.lineType !== 'multilineNoWrap';
}

/** O giro do arquivo: o eixo x da matriz em graus, com o sinal trocado (o Y do arquivo sobe), em milésimos (a matriz de 16.16 bits erra o giro na 4ª casa: 30 graus viram 29,99993). */
function rotationOf(m: Matrix): number {
  const degrees = (-Math.atan2(m.b, m.a) * 180) / Math.PI;
  return Number(degrees.toFixed(3)) || 0;
}

/**
 * Um TEXT por linha do campo `e` (Static, Dynamic e Input iguais), na ordem do campo. `matrix` leva o campo ao palco; `toDxf` passa o ponto do palco (px) ao arquivo.
 * Linha vazia não sai; o campo vertical não sai (não conferido).
 */
export function dxfTextLines(e: FrameElement, matrix: Matrix, fonts: FontEnvironment, toDxf: (p: Point) => Point): readonly DxfTextLine[] {
  const field = e.text;
  if (!field || field.orientation !== 'horizontal') return [];
  const layout = layoutText(field, fonts);
  const all = textOf(field);
  const scale = Math.hypot(matrix.a, matrix.b);
  const fits = alignsInsideArea(field);
  const areaWidth = twips(field.area.maxX - field.area.minX);
  const rotation = rotationOf(matrix);
  const fileOf = (face: string): FontFile | undefined => fonts.files.get(face);
  const out: DxfTextLine[] = [];
  const originY = twips(field.area.minY);
  let baseline = originY;
  layout.lines.forEach((line, k) => {
    const glyphs = layout.glyphs.slice(line.first, line.first + line.count);
    const first = glyphs[0];
    const run: TextRun = field.runs[first?.run ?? 0] ?? field.runs[0]!;
    const size = twips(run.size);
    // A subida e o passo da linha em twips exatos: o maior da linha (a fonte de cada letra), ou a medida do trecho sozinho sem letras.
    let ascent = lineMetricsOf(run, fonts).ascentExact;
    let pitch = size + 20 * run.lineSpacing;
    if (glyphs.length > 0) {
      const sides = glyphs.map((g) => {
        const f = fileOf(g.face);
        const r = field.runs[g.run]!;
        const em = f ? twips(r.size) / f.metrics.unitsPerEm : 0;
        return { ascent: f ? f.metrics.ascender * em : twips(r.size) * 0.9, pitch: f ? (f.metrics.ascender - f.metrics.descender) * em + 20 * r.lineSpacing : twips(r.size) + 20 * r.lineSpacing };
      });
      ascent = Math.round(Math.max(...sides.map((x) => x.ascent)));
      pitch = Math.max(...sides.map((x) => x.pitch));
    }
    baseline = k === 0 ? originY + ascent : baseline + pitch;
    const text = all.slice(line.start, line.end);
    if (text === '') return;
    // O começo da linha: o do layout (que arredonda a sobra ao pixel) trocado pela sobra exata no centro e na direita.
    let x = line.x;
    if (fits && glyphs.length > 0 && (run.alignment === 'center' || run.alignment === 'right')) {
      const indent = k === 0 || all.charAt(line.start - 1) === '\r' ? twips(run.indent) : 0;
      let trailing = glyphs.length;
      while (trailing > 0 && all.charAt(glyphs[trailing - 1]!.index) === ' ') trailing--;
      const trimmed = glyphs.slice(0, trailing).reduce((sum, g) => sum + g.advance, 0);
      const spare = areaWidth - twips(run.leftMargin) - twips(run.rightMargin) - indent - trimmed;
      const rounded = twips(roundHalfUp(run.alignment === 'center' ? spare / 20 / 2 : spare / 20));
      x = line.x - rounded + (run.alignment === 'center' ? spare / 2 : spare);
    }
    const [fx, fy] = toDxf(gridApply(matrix, [x / 20, baseline / 20]));
    out.push({ text, x: fx, y: fy, height: Math.round((size * scale) / HEIGHT_DIVISOR), rotation, color: first?.color ?? run.fillColor });
  });
  return out;
}

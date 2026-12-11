// Onde o DXF lido cai no documento: cada TEXT e MTEXT vira um campo Static posto pelo dxfTextPlacement (a fonte de cada trecho, o tamanho, o alinhamento, o giro, a largura, a inclinação e o
// espelho); o grupo do arquivo junta a forma dos traços e os textos; o deslocamento do Import to Stage leva o centro da caixa ao centro da vista sem deixar a esquerda e o topo abaixo de 0.
// Puro: nada muta o que recebe.
import type { GroupElement } from '../document';
import type { Box, Point } from '../geometry';
import { pasteOffset } from '../stageClipboard';
import type { FontEnvironment } from '../text/fonts';
import type { FontFaceInfo } from '../text/sfnt';
import type { DxfDrawing, DxfNote } from './dxfImport';
import { dxfFaces, dxfPlacementNotes, dxfTextElement } from './dxfTextPlacement';

/** As faces que o layout dos textos pede (a de cada trecho, a substituta da que falta e o fallback CJK), sem repetir; [] sem texto. O renderer as carrega antes de `dxfGroup`. */
export function dxfTextFaces(drawing: DxfDrawing, env: FontEnvironment): readonly FontFaceInfo[] {
  return dxfFaces(drawing.texts, env);
}

/** As notas da colocação (`missingFont` e `textRange`), por entidade, somadas por tipo na ordem do arquivo. */
export function dxfTextNotes(drawing: DxfDrawing, env: FontEnvironment): readonly DxfNote[] {
  return dxfPlacementNotes(drawing.texts, env);
}

/**
 * O grupo do arquivo nas coordenadas do símbolo: `shape` = os traços e `elements` = um elemento por texto que entra (o campo, ou o grupo do campo com as linhas de sublinhado), na ordem do arquivo; sem
 * matriz, não é Drawing Object. null = nada desenhado (sem arestas e sem texto que entre).
 */
export function dxfGroup(drawing: DxfDrawing, env: FontEnvironment): GroupElement | null {
  const elements: GroupElement[] = [];
  for (const text of drawing.texts) {
    const element = dxfTextElement(text, env);
    if (element) elements.push(element);
  }
  if (drawing.shape.edges.length === 0 && elements.length === 0) return null;
  return { kind: 'group', shape: drawing.shape, elements };
}

const twips = (v: number): number => Math.round(v * 20 + 1e-6) / 20;

/**
 * O deslocamento do Import to Stage: o centro de `box` vai ao centro da vista (`pasteOffset`) e, depois, a esquerda e o topo ficam em 0 se passariam dele (cada eixo à parte); a direita e
 * a de baixo podem passar do palco. No twip.
 */
export function dxfStageOffset(box: Box, center: Point): Point {
  const [dx, dy] = pasteOffset(box, center);
  return [box.minX + dx < 0 ? twips(-box.minX) : dx, box.minY + dy < 0 ? twips(-box.minY) : dy];
}

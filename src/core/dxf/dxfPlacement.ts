// Onde o DXF lido cai no documento: cada TEXT e MTEXT vira um campo Static posto pelo dxfTextPlacement (a fonte de cada trecho, o tamanho, o alinhamento, o giro, a largura, a inclinação e o
// espelho); cada bloco inserido vira um Graphic da Library (Layer 1, um keyframe com a forma solta e os membros) e cada INSERT uma instância dele; o grupo do arquivo junta a forma dos traços
// e os membros; o deslocamento do Import to Stage leva o centro da caixa ao centro da vista sem deixar a esquerda e o topo abaixo de 0. Puro: nada muta o que recebe.
import type { Matrix } from '../affine';
import { blankKeyframe, createLayer, type FrameElement, type GroupElement, type SymbolItem } from '../document';
import type { Box, Point } from '../geometry';
import type { Shape } from '../shape';
import { pasteOffset } from '../stageClipboard';
import { symbolAllocator, type SymbolAllocator } from '../svg/svgPlacement';
import { libraryInstanceElement } from '../symbolEdit';
import type { FontEnvironment } from '../text/fonts';
import type { FontFaceInfo } from '../text/sfnt';
import type { DxfDrawing, DxfItem, DxfNote, DxfText } from './dxfImport';
import { dxfFaces, dxfPlacementNotes, dxfTextElement } from './dxfTextPlacement';

/** Os textos do nível do arquivo e os de cada Graphic, na ordem. */
const allTexts = (drawing: DxfDrawing): readonly DxfText[] => [...drawing.texts, ...drawing.graphics.flatMap((g) => g.texts)];

/** As faces que o layout dos textos pede (a de cada trecho, a substituta da que falta e o fallback CJK), sem repetir; [] sem texto. O renderer as carrega antes de `dxfPlaced`. */
export function dxfTextFaces(drawing: DxfDrawing, env: FontEnvironment): readonly FontFaceInfo[] {
  return dxfFaces(allTexts(drawing), env);
}

/** As notas da colocação (`missingFont` e `textRange`), por entidade, somadas por tipo na ordem do arquivo (os textos do arquivo e depois os de cada Graphic). */
export function dxfTextNotes(drawing: DxfDrawing, env: FontEnvironment): readonly DxfNote[] {
  return dxfPlacementNotes(allTexts(drawing), env);
}

/** Um membro de um grupo ou de um Graphic: o texto já posto (ou outro elemento) ou a instância do Graphic de índice `graphic` (ainda sem montar), com a matriz no espaço de quem a contém. */
export type DxfMember = { readonly kind: 'element'; readonly element: GroupElement } | { readonly kind: 'instance'; readonly graphic: number; readonly matrix: Matrix };
export interface DxfPlacedGraphic {
  readonly name: string;
  readonly shape: Shape;
  readonly members: readonly DxfMember[];
}
export interface DxfPlaced {
  readonly shape: Shape;
  readonly members: readonly DxfMember[];
  /** Os Graphics, cada um depois dos que ele usa. */
  readonly graphics: readonly DxfPlacedGraphic[];
}

/** Os itens na ordem: o texto que entra vira elemento (o que não entra some), a instância fica por índice. */
function membersOf(items: readonly DxfItem[], texts: readonly DxfText[], env: FontEnvironment): DxfMember[] {
  const members: DxfMember[] = [];
  for (const item of items) {
    if (item.kind === 'instance') {
      members.push({ kind: 'instance', graphic: item.graphic, matrix: item.matrix });
      continue;
    }
    const element = dxfTextElement(texts[item.index]!, env);
    if (element) members.push({ kind: 'element', element });
  }
  return members;
}

/**
 * Os textos postos com as fontes (`dxfTextElement`), as instâncias ainda por índice. null = nada desenhado no grupo do arquivo (sem aresta e sem membro): o arquivo não entra, mesmo que algum
 * bloco tenha dado Graphic.
 */
export function dxfPlaced(drawing: DxfDrawing, env: FontEnvironment): DxfPlaced | null {
  const members = membersOf(drawing.items, drawing.texts, env);
  if (drawing.shape.edges.length === 0 && members.length === 0) return null;
  const graphics = drawing.graphics.map((g): DxfPlacedGraphic => ({ name: g.name, shape: g.shape, members: membersOf(g.items, g.texts, env) }));
  return { shape: drawing.shape, members, graphics };
}

/**
 * Os `SymbolItem` dos Graphics (Layer 1, um keyframe com a forma solta e os membros; a instância por `libraryInstanceElement` do Graphic já montado) e o grupo do arquivo (a forma e os membros,
 * sem matriz, não é Drawing Object). Os nomes e os ids vêm de `alloc`: o primeiro Graphic de um nome o leva, os outros ganham `<nome> copy`, `copy 2`… e o nome vazio é o próximo "Symbol N". Cada
 * Graphic vem depois dos que ele usa.
 */
export function dxfSymbols(placed: DxfPlaced, alloc: SymbolAllocator, now?: number): { readonly symbols: readonly SymbolItem[]; readonly group: GroupElement } {
  const built: SymbolItem[] = [];
  const elementsOf = (members: readonly DxfMember[]): FrameElement[] => members.map((m) => (m.kind === 'element' ? m.element : libraryInstanceElement(built[m.graphic]!, m.matrix)));
  for (const graphic of placed.graphics) {
    const name = alloc.name(graphic.name);
    const layer = { ...createLayer(1), keyframes: [{ ...blankKeyframe(0), shape: graphic.shape, elements: elementsOf(graphic.members) }] };
    built.push({ id: alloc.nextId(), name, symbolType: 'graphic', timeline: { name, layers: [layer] }, ...(now !== undefined ? { modified: now } : {}) });
  }
  return { symbols: built, group: { kind: 'group', shape: placed.shape, elements: elementsOf(placed.members) } };
}

/** O grupo do arquivo nas coordenadas do símbolo, com um alocador sobre a Library vazia (os testes e o arquivo sem bloco); null = nada desenhado. */
export function dxfGroup(drawing: DxfDrawing, env: FontEnvironment): GroupElement | null {
  const placed = dxfPlaced(drawing, env);
  return placed ? dxfSymbols(placed, symbolAllocator([], new Set())).group : null;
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

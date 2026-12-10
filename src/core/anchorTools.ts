// Add, Delete e Convert Anchor Point e a Pen sobre um caminho existente: o que cada clique faz com o desenho e
// com os caminhos mostrados. Puro, como o resto do core: o StageArea só traduz o ponteiro em pontos do documento
// Comportamentos como o original
//.

import { reverseCubic, type Cubic } from './cubic';
import type { Point } from './geometry';
import { frameContentAt, pickableLayers, type Doc } from './document';
import { groupAt } from './group';
import { penClosesAt, penRepeatsAt, type PenAnchor, type PenPath } from './pen';
import { CLICK_TOLERANCE_PX } from './selection';
import { pointKey, type Shape } from './shape';
import {
  allChains,
  anchorKind,
  chainCubic,
  collapseHandles,
  deleteAnchors,
  freeHandleAt,
  handlesAt,
  insertAnchor,
  isShown,
  pullHandles,
  showPath,
  subselectionHit,
  type SubEdit,
  type SubHit,
  type Subselection,
} from './subselection';

export type AnchorToolId = 'addAnchor' | 'deleteAnchor' | 'convertAnchor';

/** Resultado de um clique das sub-ferramentas (ou da Pen sobre uma forma). */
export interface AnchorEdit {
  /** O desenho depois; o MESMO objeto quando nada mudou. */
  shape: Shape;
  /** Caminhos mostrados e pontos selecionados depois. */
  sub: Subselection;
  /** O desenho mudou: a interface grava um passo de Desfazer antes de aplicar. */
  edited: boolean;
}

/** O ponto do caminho que `hit` mostra: o próprio ponto, ou a ponta `from` do pedaço da aresta. */
const seedOf = (hit: NonNullable<SubHit>): Point => (hit.kind === 'point' ? hit.point : hit.seed);

/** Só mostra o caminho (como o clique da Subselection com Shift): o desenho fica o mesmo objeto. */
const showOnly = (shape: Shape, sub: Subselection, seed: Point): AnchorEdit => ({ shape, sub: showPath(shape, sub, seed), edited: false });

/**
 * Um clique (aperto sem arraste) de Add, Delete ou Convert em p sobre `shape`, com os caminhos mostrados `sub`
 * (EMPTY_SUBSELECTION se eram de outra camada ou quadro). `pixel` = 1 / zoom.
 * - addAnchor: `insertAnchor` → desenho novo, o caminho mostrado e só o ponto novo selecionado (age no primeiro
 *   clique). Sem ponto novo (em cima de um ponto) mas com algo sob p, só mostra. Nada sob p → null.
 * - deleteAnchor: ponto → o Delete da Subselection com esse ponto selecionado, mesmo com o caminho ainda não
 *   mostrado; depois o caminho mostrado sem ponto selecionado. Aresta → só mostra. Nada → null.
 * - convertAnchor: ponto de caminho NÃO mostrado → só mostra (o primeiro clique);
 *   de caminho mostrado → `collapseHandles`, sem ponto selecionado (canto: nada muda). Aresta → só mostra. Nada → null.
 * Pura: não muda `shape` nem `sub`.
 */
export function anchorToolClick(tool: AnchorToolId, shape: Shape, sub: Subselection, p: Point, pixel: number): AnchorEdit | null {
  if (tool === 'addAnchor') {
    const inserted = insertAnchor(shape, p, pixel);
    if (inserted) return { shape: inserted.shape, sub: { paths: showPath(inserted.shape, sub, inserted.point).paths, points: [inserted.point] }, edited: true };
    const hit = subselectionHit(shape, p, pixel);
    return hit ? showOnly(shape, sub, seedOf(hit)) : null;
  }
  const hit = subselectionHit(shape, p, pixel);
  if (!hit) return null;
  if (hit.kind === 'path') return showOnly(shape, sub, hit.seed);
  if (tool === 'deleteAnchor') {
    const edit = deleteAnchors(shape, { paths: showPath(shape, sub, hit.point).paths, points: [hit.point] });
    return edit ? { shape: edit.shape, sub: edit.sub, edited: true } : showOnly(shape, sub, hit.point);
  }
  if (!isShown(shape, sub, hit.point)) return showOnly(shape, sub, hit.point);
  const next = collapseHandles(shape, hit.point);
  return next ? { shape: next, sub: { paths: sub.paths, points: [] }, edited: true } : { shape, sub, edited: false };
}

/** O que a Pen faz com um aperto em p sobre uma forma, sem caminho da Pen em andamento. Também escolhe o cursor. */
export type PenTarget =
  /** Vazio ou miolo de preenchimento: começa caminho novo. Cursor pena com "x". */
  | { kind: 'empty' }
  /** Traço, borda ou ponto de caminho NÃO mostrado: só mostra. Cursor pena simples. */
  | { kind: 'show'; seed: Point }
  /** Segmento de caminho mostrado: acrescenta (ponto vazado). Cursor pena com "+". */
  | { kind: 'add' }
  /** Ponto de curva de caminho mostrado: converte em canto. Cursor pena com a marca de ângulo. */
  | { kind: 'convert'; point: Point }
  /** Canto ou junção de caminho mostrado: tira. Cursor pena com "−". */
  | { kind: 'delete'; point: Point }
  /** Ponta de caminho aberto, mostrado ou não: a Pen continua o caminho por ela. Cursor pena com "/". */
  | { kind: 'end'; point: Point };

/**
 * O alvo da Pen em p: nada sob p (`subselectionHit`) → 'empty'; ponta de caminho aberto (`anchorKind` 'end'), mostrado ou
 * não → 'end' (o primeiro clique já continua o caminho); a junção de um caminho que termina nela
 * (`penOrigin` não nulo), com o caminho não mostrado, também → 'end'; caminho não mostrado → 'show'; aresta de
 * caminho mostrado → 'add'; ponto de caminho mostrado pelo `anchorKind`: 'curve' → 'convert', 'corner' e 'junction' →
 * 'delete'. Pura.
 */
export function penTarget(shape: Shape, sub: Subselection, p: Point, pixel: number): PenTarget {
  const hit = subselectionHit(shape, p, pixel);
  if (!hit) return { kind: 'empty' };
  if (hit.kind === 'point') {
    const kind = anchorKind(shape, hit.point);
    if (kind === 'end') return { kind: 'end', point: hit.point };
    // Junção onde um caminho termina (a ponta encostada noutra forma), sem o caminho mostrado: continua sendo ponta.
    if (kind === 'junction' && !isShown(shape, sub, hit.point) && penOrigin(shape, hit.point)) return { kind: 'end', point: hit.point };
  }
  const seed = seedOf(hit);
  if (!isShown(shape, sub, seed)) return { kind: 'show', seed };
  if (hit.kind === 'path') return { kind: 'add' };
  switch (anchorKind(shape, hit.point)) {
    case 'curve':
      return { kind: 'convert', point: hit.point };
    case 'corner':
    case 'junction':
      return { kind: 'delete', point: hit.point };
    default:
      return { kind: 'show', seed };
  }
}

/**
 * O alvo da Pen em p sem caminho aberto: só o desenho solto da camada `layer` (a atual) no quadro `frame` conta, e só se
 * ela é pegável (`pickableLayers`: visível, destravada, com keyframe) e nenhum grupo ou Drawing Object dela está sob p (`groupAt`,
 * tolerância CLICK_TOLERANCE_PX · pixel). As outras camadas não contam: a ponta ou o meio de um traço de outra camada é como o vazio
 *. null = 'empty': o aperto começa um caminho novo na camada atual, ou abre
 * o aviso se ela está travada ou escondida. `sub`: os caminhos mostrados nessa camada e quadro. Pura.
 */
export function penLayerTarget(
  doc: Doc,
  layer: number,
  frame: number,
  sub: Subselection,
  p: Point,
  pixel: number,
): { shape: Shape; target: Exclude<PenTarget, { kind: 'empty' }> } | null {
  if (!pickableLayers(doc.timelines[0]!, frame).includes(layer)) return null;
  const content = frameContentAt(doc, layer, frame)!;
  // Um grupo está em cima do desenho solto: o aperto não chega nele.
  if (groupAt(content.elements, p, CLICK_TOLERANCE_PX * pixel) !== null) return null;
  const target = penTarget(content.shape, sub, p, pixel);
  return target.kind === 'empty' ? null : { shape: content.shape, target };
}

/** Os alvos que a Pen resolve sozinha sobre a forma (sem caminho da Pen). */
export type PenShapeTarget = Extract<PenTarget, { kind: 'show' | 'add' | 'convert' | 'delete' }>;

/**
 * O clique da Pen sobre a forma, com o ponto novo sempre vazado (não selecionado):
 * - show → só mostra;
 * - add → `insertAnchor`; sem ponto novo (em cima de um ponto) só mostra o caminho de p;
 * - convert → `collapseHandles`; sem alça para recolher nada muda;
 * - delete → `deleteAnchors` com o ponto selecionado (o caminho já está mostrado).
 * Pura.
 */
export function penShapeClick(shape: Shape, sub: Subselection, target: PenShapeTarget, p: Point, pixel: number): AnchorEdit {
  const unchanged: AnchorEdit = { shape, sub, edited: false };
  switch (target.kind) {
    case 'show':
      return showOnly(shape, sub, target.seed);
    case 'add': {
      const inserted = insertAnchor(shape, p, pixel);
      if (inserted) return { shape: inserted.shape, sub: { paths: showPath(inserted.shape, sub, inserted.point).paths, points: [] }, edited: true };
      const hit = subselectionHit(shape, p, pixel);
      return hit ? showOnly(shape, sub, seedOf(hit)) : unchanged;
    }
    case 'convert': {
      const next = collapseHandles(shape, target.point);
      return next ? { shape: next, sub: { paths: sub.paths, points: [] }, edited: true } : unchanged;
    }
    case 'delete': {
      const edit = deleteAnchors(shape, { paths: sub.paths, points: [target.point] });
      return edit ? { shape: edit.shape, sub: edit.sub, edited: true } : unchanged;
    }
  }
}

/**
 * Convert: o aperto em p pode virar arraste? O ponto de ancoragem sob p (a regra de ponto de `subselectionHit`,
 * o mais perto) com um ou dois pedaços; null se não há ponto ou ele tem 3 ou mais pedaços (`pullHandles` não faz
 * nada com eles). Não depende do caminho estar mostrado. Pura.
 */
export function convertDragStart(shape: Shape, p: Point, pixel: number): Point | null {
  const hit = subselectionHit(shape, p, pixel);
  if (hit?.kind !== 'point') return null;
  const kind = anchorKind(shape, hit.point);
  return kind === 'end' || kind === 'corner' || kind === 'curve' ? hit.point : null;
}

/**
 * Convert arrastando, sempre a partir de `base` (o desenho do aperto): o Alt+arraste da Subselection
 * (`pullHandles`: ponto parado, alça no mouse, espelho no outro pedaço); o caminho do ponto fica mostrado e o ponto
 * selecionado, com as duas alças à vista. `sub` é a do aperto. Pura.
 */
export function convertDragAt(base: Shape, sub: Subselection, anchor: Point, mouse: Point): SubEdit {
  return { shape: pullHandles(base, sub, anchor, mouse).shape, sub: { paths: showPath(base, sub, anchor).paths, points: [anchor] } };
}

/**
 * O caminho que a Pen continua pela ponta `end`, como `PenAnchor[]` do outro extremo até `end`: cada ponto com
 * `in`/`out` = as alças das cúbicas dos pedaços (`chainCubic`) que chegam e saem dele; o primeiro com `in` = o ponto; `end` com
 * `out` = `freeHandleAt(shape, end)` ou o próprio ponto. O passeio a partir de `end` atravessa os pontos com exatamente dois
 * pedaços e para no primeiro com um (o outro extremo) ou com três ou mais (junção, que vira o primeiro ponto). null se `end`
 * não é ponta de caminho aberto.
 * `end` pode ser uma junção (3 ou mais pedaços). Cada braço é seguido do mesmo jeito; se **exatamente um** termina numa
 * ponta de verdade (um pedaço), o caminho é esse braço, do outro extremo até a junção (a junção por último, com `in` = a alça do
 * braço e `out` = o próprio ponto). Nenhum ou mais de um braço assim: null. Pura.
 */
export function penOrigin(shape: Shape, end: Point): PenAnchor[] | null {
  const chains = allChains(shape);
  const starts = handlesAt(chains, end);
  // Passeio para fora: cada passo é um pedaço, com a cúbica de `near` (mais perto de `end`) para `far`.
  const arm = (start: (typeof starts)[number]): { walk: { far: Point; cubic: Cubic }[]; atEnd: boolean } => {
    const walk: { far: Point; cubic: Cubic }[] = [];
    const seen = new Set<number>();
    let here = start;
    for (;;) {
      seen.add(here.chain);
      const chain = chains[here.chain]!;
      const cubic = chainCubic(shape, chain);
      const outward = here.end === 'from';
      const far = outward ? chain.to : chain.from;
      walk.push({ far, cubic: outward ? cubic : reverseCubic(cubic) });
      // Em `far` se encontram o pedaço de agora (pela outra ponta) e, se for ponto de passagem, mais um.
      const all = handlesAt(chains, far);
      const other = all.length === 2 ? all.find((x) => x.chain !== here.chain || x.end === here.end) : undefined;
      if (!other || seen.has(other.chain)) return { walk, atEnd: all.length === 1 };
      here = other;
    }
  };
  let walk: { far: Point; cubic: Cubic }[];
  if (starts.length === 1) walk = arm(starts[0]!).walk;
  else if (starts.length >= 3) {
    const ending = starts.map(arm).filter((a) => a.atEnd);
    if (ending.length !== 1) return null;
    walk = ending[0]!.walk;
  } else return null;
  // Em ordem de caminho (do outro extremo até `end`): o ponto k do passeio (0 = `end`) chega pela cúbica k (alça [1]) e sai
  // pela cúbica k − 1 (alça [2]); o último do passeio é o primeiro ponto; `end` sai pela alça livre.
  const points = [end, ...walk.map((w) => w.far)];
  return points
    .map((point, k): PenAnchor => ({
      point,
      in: walk[k] ? walk[k]!.cubic[1] : point,
      out: k === 0 ? freeHandleAt(shape, end) ?? point : walk[k - 1]!.cubic[2],
    }))
    .reverse();
}

/**
 * O clique de novo no ponto atual da continuação apaga o que chega em `to`, como o Delete do ponto: com `to` ponta ou
 * junção (`anchorKind` 'end' ou 'junction'), `deleteAnchors(shape, { paths: showPath(shape, sub, to).paths, points: [to] })` com
 * `edited: true` — o pedaço até o ponto vizinho (o trecho inteiro depois do `joinCollinear`) ou, numa
 * junção, todos os braços. Canto, curva, ponto fora da forma ou nada apagado: null (nada muda e a continuação
 * segue). Pura.
 */
export function penEraseSegment(shape: Shape, sub: Subselection, to: Point): AnchorEdit | null {
  const kind = anchorKind(shape, to);
  if (kind !== 'end' && kind !== 'junction') return null;
  const edit = deleteAnchors(shape, { paths: showPath(shape, sub, to).paths, points: [to] });
  return edit ? { shape: edit.shape, sub: edit.sub, edited: true } : null;
}

/**
 * A ponta de outro caminho aberto em que a Pen juntaria `path` com um aperto em p, ou null. Só para a continuação de
 * uma ponta (`path.origin` definido; o caminho comum fica de fora até o usuário decidir), aberta, sem aperto, e
 * quando o aperto não fecharia (`penClosesAt`) nem seria o clique de novo no ponto atual (`penRepeatsAt`). O ponto vem de
 * `subselectionHit(shape, p, pixel)` (tipo 'point'), com `anchorKind` 'end' (a ponta encostada noutra forma é junção e não junta)
 * e `pointKey` diferente da do primeiro e da do último ponto do caminho. `shape`: o desenho solto da camada e do
 * quadro do caminho. Também decide o cursor (a pena com o círculo entre tracinhos). Pura.
 */
export function penJoinTarget(shape: Shape, path: PenPath | null, p: Point, pixel: number): Point | null {
  if (!path || path.origin === undefined || path.closed || path.press || path.anchors.length < 2) return null;
  if (penClosesAt(path, p, pixel) || penRepeatsAt(path, p, pixel)) return null;
  const hit = subselectionHit(shape, p, pixel);
  if (hit?.kind !== 'point' || anchorKind(shape, hit.point) !== 'end') return null;
  const key = pointKey(hit.point);
  if (key === pointKey(path.anchors[0]!.point) || key === pointKey(path.anchors.at(-1)!.point)) return null;
  return hit.point;
}

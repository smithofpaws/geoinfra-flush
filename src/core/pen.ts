// Ferramenta Pen: o caminho ponto a ponto (cantos e pontos de curva), fechar, terminar, Shift de 45°, o que
// mostrar enquanto desenha e a regra do Desfazer. Uma máquina de estados pura, como o Lasso: a interface só
// traduz ponteiro e teclado em entradas daqui. Comportamentos como o original
//.

import { cubicToSegments, type Cubic } from './cubic';
import { lineSeg, quantize, samePoint, type Point } from './geometry';
import { centeredStroke, fitDrawnPaints, penBitmapAnchor } from './gradientPlace';
import { exceedsDragThreshold } from './lasso';
import { splitSelfCrossings } from './planar';
import type { CubicRun, FreeHandles, Shape, Stroke } from './shape';

/** Distância de tela, em px (círculo), em que apertar no primeiro ponto fecha o caminho. */
export const PEN_CLOSE_PX = 3;
/** Tempo (ms) e distância (px de tela) entre dois apertos da Pen para valerem como duplo clique (o padrão do Windows: 500 ms). */
export const PEN_DOUBLE_CLICK_MS = 500;
export const PEN_DOUBLE_CLICK_PX = 4;
/** Cor do círculo do ponto sozinho. Cor do palco do original, não da interface. */
export const PEN_LONE_POINT_COLOR = '#000000';

/** Ponto colocado. Tudo no twip. Num canto as duas alças são o próprio ponto. */
export interface PenAnchor {
  readonly point: Point;
  /** Alça de entrada: controle da cúbica que chega no ponto. */
  readonly in: Point;
  /** Alça de saída: controle da cúbica que sai do ponto. */
  readonly out: Point;
}

/** O botão apertado agora. */
export type PenPress =
  | {
      kind: 'anchor';
      /** Onde o botão desceu (sem arredondar): o limite de arraste conta daqui. */
      start: Point;
      /** O ponto sendo criado; no fechamento, o primeiro ponto com a entrada que o arraste der. */
      anchor: PenAnchor;
      closing: boolean;
      /**
       * Aperto na ponta de outro caminho aberto: `anchor.point` é a ponta (`down.join`), sem Shift; o arraste faz dela
       * ponto de curva como qualquer aperto, e soltar entrega o segmento que junta e termina o caminho. Ausente = não.
       */
      joining?: true;
      /** Passou do limite de arraste: é ponto de curva. */
      dragged: boolean;
      /** Alt apertado no meio do arraste: a entrada parou aqui (null = segue o espelho da saída). */
      frozenIn: Point | null;
      /** O caminho antes deste aperto (null = este aperto começa o caminho). É o que o passo de Desfazer grava. */
      before: PenPath | null;
    }
  /** Aperto que não faz nada até soltar: Alt antes do botão; mesmo twip do último ponto; o clique de novo que só recolhe a alça. */
  | { kind: 'ignored' }
  /**
   * Aperto na ponta que começa a continuação. Arrastado (limite de `exceedsDragThreshold` a partir de `start`): a
   * ponta (o último de `anchors`) fica com a saída no mouse (Shift: `constrain45`) e a chegada girada para o lado oposto, com
   * o comprimento de `base.in` (ou congelada pelo Alt em `frozenIn`).
   */
  | { kind: 'end'; start: Point; dragged: boolean; frozenIn: Point | null; base: PenAnchor; before: PenPath | null };

/** Um aperto da Pen na tela: instante (ms, `PointerEvent.timeStamp`) e posição do ponteiro (px de tela, `clientX`/`clientY`). */
export interface PenPressMark {
  readonly time: number;
  readonly x: number;
  readonly y: number;
}

/**
 * O aperto `next` é o segundo de um duplo clique depois de `prev`: no máximo PEN_DOUBLE_CLICK_MS depois e a até PEN_DOUBLE_CLICK_PX de
 * tela (distância euclidiana; os dois limites valem). No original o Windows entrega o duplo clique, o navegador não diz isso no
 * `pointerdown`, então vale o tempo e a distância do aperto anterior. `prev` null: não. Quem chama esquece `prev` depois de um duplo
 * clique (o terceiro aperto não forma outro). Pura.
 */
export function isPenDoubleClick(prev: PenPressMark | null, next: PenPressMark): boolean {
  return !!prev && next.time - prev.time <= PEN_DOUBLE_CLICK_MS && Math.hypot(next.x - prev.x, next.y - prev.y) <= PEN_DOUBLE_CLICK_PX;
}

/**
 * O aperto não faz nada, nem sobre a forma: é o segundo de um duplo clique (`double`) logo depois de o primeiro ter
 * fechado o caminho (`path.closed`) ou juntado com a ponta de outro (`joined` e nenhum caminho;
 * . Com caminho aberto o `double` vai para `penInput` (aperto 'ignored'), como antes. Pura.
 */
export function penSecondPressIgnored(path: PenPath | null, double: boolean, joined: boolean): boolean {
  if (!double) return false;
  return path ? path.closed : joined;
}

export interface PenPath {
  /** Identidade do caminho: o Desfazer só devolve o estado de um caminho ainda aberto com o mesmo id. */
  readonly id: number;
  /** Pontos já colocados (o do aperto em andamento não entra). */
  readonly anchors: readonly PenAnchor[];
  readonly press: PenPress | null;
  /** Fechado no primeiro ponto: terminado; só mostra as marcas até o próximo aperto. */
  readonly closed: boolean;
  /**
   * Continuação: quantos dos primeiros `anchors` são do caminho já desenhado (≥ 2; o último deles é a ponta onde a
   * continuação começou). Os segmentos entre eles já estão no desenho. Ausente = caminho começado no vazio.
   */
  readonly origin?: number;
  /**
   * Alça livre do primeiro ponto: no primeiro ponto arrastado, a entrada que o arraste daria e que nenhum segmento usa
   * até fechar — o espelho da saída, ou a parada pelo Alt. O primeiro segmento a leva em `commit.free.start`.
   * Ausente = primeiro ponto de canto (clique), continuação ou caminho já com dois pontos.
   */
  readonly firstFree?: Point;
}

/** Caminho e onde ele está (como PlacedSubselection). */
export interface PlacedPen {
  layer: number;
  frame: number;
  path: PenPath;
  /**
   * Drawing Object em que o caminho entra (criado no primeiro segmento com Object Drawing ligado): índice em elements do
   * quadro. Ausente = desenho solto.
   */
  object?: number;
}

export type PenInput =
  /**
   * `origin`: o caminho já desenhado cuja ponta está sob o aperto (`penOrigin`), quando o aperto não tem caminho aberto (nenhum,
   * ou fechado): começa a continuação. Com caminho aberto, ignorado.
   * `double`: o aperto é o segundo de um duplo clique (no original o Windows o entrega como duplo clique, não como aperto): com
   * caminho aberto é ignorado e o `double` que vem depois termina o caminho. Sem ele, na continuação o segundo aperto no ponto
   * que acabou de entrar seria o clique de novo e apagaria o segmento.
   */
  | {
      kind: 'down'; p: Point; shift: boolean; alt: boolean; ctrl: boolean; origin?: readonly PenAnchor[]; double?: boolean;
      /**
       * A ponta de outro caminho aberto sob o aperto (`penJoinTarget`), na grade de twips (é vértice do desenho). Com caminho
       * aberto: o ponto novo é ela e soltar junta e termina. Sem caminho aberto, ignorado. Quem chama manda `p` = `join`
       * (o aperto "grudou" na ponta, como o snap: o arraste anda o mesmo que o aperto andou).
       */
      join?: Point;
    }
  | { kind: 'move'; p: Point; shift: boolean; alt: boolean }
  | { kind: 'up'; p: Point; shift: boolean; alt: boolean }
  | { kind: 'double' }
  /** Esc, troca de ferramenta, de camada ou de quadro, New/Open, pointercancel. */
  | { kind: 'end' };

/** Mudança no caminho que já está no desenho; quem chama aplica num passo de Desfazer gravado com `before`. */
export type PenEdit =
  /** Soltar o arraste na ponta: a alça de chegada da ponta `end` passa a `arrival` (`setEndArrival`). `before`: o caminho antes do aperto. */
  | { kind: 'arrival'; end: Point; arrival: Point; before: PenPath | null }
  /** Clique de novo no ponto atual: apagar o que chega em `to` (`penEraseSegment`, como o Delete do ponto); a continuação encerra. */
  | { kind: 'erase'; to: Point; before: PenPath };

export interface PenStep {
  /** O caminho depois da entrada; null = nenhum (terminado, ou o aperto não começou nada). */
  path: PenPath | null;
  /** Segmento pronto nesta entrada (soltar): entra no desenho agora, num passo de Desfazer gravado com `before`. `free`: alças livres que o trecho guarda (null = nenhuma). */
  commit: { segment: Cubic; before: PenPath; free: FreeHandles | null; joined?: true } | null;
  /** Mudança no desenho que a continuação pede (nunca junto com `commit`). */
  edit: PenEdit | null;
}

/** Ponto de canto: as duas alças são o próprio ponto. */
const cornerAt = (point: Point): PenAnchor => ({ point, in: point, out: point });

/** Reflexo de `handle` em torno de `point`, na grade de twips (a conta 2·ponto − alça é exata no twip). */
const mirror = (point: Point, handle: Point): Point => quantize([2 * point[0] - handle[0], 2 * point[1] - handle[1]]);

const nothing = (path: PenPath | null): PenStep => ({ path, commit: null, edit: null });


/**
 * Uma entrada do ponteiro ou do teclado. `pixel` = 1 / zoom; `newId` = id do caminho, se esta entrada começar um.
 * - end e double: terminam (path null), sem commit (no duplo clique o ponto já entrou no primeiro clique); o double num caminho
 *   fechado o deixa como está.
 * - down com `ctrl`: termina (path null), o ponto clicado não entra; sem caminho aberto, nada.
 * - down com `alt`, ou o segundo aperto de um duplo clique (`double`): aperto 'ignored' (caminho aberto) ou nada (sem caminho aberto).
 * - down sem caminho ou com caminho fechado: caminho novo com o aperto em quantize(p), um canto; com `origin`, a continuação
 *   da ponta (aperto 'end': arrastar puxa a alça de saída e gira a de chegada; só soltar não muda nada).
 * - down com caminho aberto: perto do primeiro ponto (`penClosesAt`) é o aperto de fechar; na continuação, perto do ponto
 *   atual (`penRepeatsAt`) é o clique de novo (`repeatAt`: recolhe a alça, ou apaga o segmento que chega e encerra, ou nada);
 *   senão o ponto vai para quantize(p), travado em 45° com Shift; no mesmo twip do último ponto o aperto é ignorado.
 * - move com aperto: depois de passar do limite de arraste o ponto vira ponto de curva (saída no mouse,
 *   entrada no espelho, ou onde o Alt a congelou); no fechamento só a entrada do primeiro ponto muda.
 * - up: aplica o move em p e então entrega o segmento que o aperto completou (`commit`), com o caminho de antes e a alça
 *   livre da ponta; o aperto 'end' entrega `edit` 'arrival' se arrastou e a chegada mudou.
 * Pura: não muta `path`; devolve o mesmo objeto quando nada muda.
 */
export function penInput(path: PenPath | null, input: PenInput, opts: { pixel: number; newId: number }): PenStep {
  switch (input.kind) {
    case 'end':
      return nothing(null);
    case 'double':
      // O 2º aperto de um duplo clique depois de fechar não mudou nada: o caminho fechado fica com as marcas até o próximo aperto.
      return nothing(path?.closed ? path : null);
    case 'down':
      return pressDown(path, input, opts);
    case 'move':
      return nothing(dragTo(path, input.p, input.shift, input.alt, opts.pixel));
    case 'up':
      return release(path, input, opts.pixel);
  }
}

function pressDown(path: PenPath | null, input: Extract<PenInput, { kind: 'down' }>, opts: { pixel: number; newId: number }): PenStep {
  const { p, shift, alt, ctrl } = input;
  const open = path !== null && !path.closed;
  if (path?.press) return nothing(path);
  if (ctrl) return open ? nothing(null) : nothing(path);
  if (alt) return open ? nothing({ ...path, press: { kind: 'ignored' } }) : nothing(path);
  if (input.double && open) return nothing({ ...path, press: { kind: 'ignored' } });
  const press = (before: PenPath | null, anchor: PenAnchor, closing: boolean): PenPress => ({ kind: 'anchor', start: p, anchor, closing, dragged: false, frozenIn: null, before });
  if (!open || !path.anchors.length) {
    const origin = input.origin;
    if (origin && origin.length >= 2) {
      const base = origin.at(-1)!;
      return nothing({ id: opts.newId, anchors: origin, origin: origin.length, press: { kind: 'end', start: p, dragged: false, frozenIn: null, base, before: path }, closed: false });
    }
    return nothing({ id: opts.newId, anchors: [], press: press(null, cornerAt(quantize(p)), false), closed: false });
  }
  if (penClosesAt(path, p, opts.pixel)) {
    const first = path.anchors[0]!;
    return nothing({ ...path, press: press(path, { point: first.point, in: first.point, out: first.out }, true) });
  }
  if (penRepeatsAt(path, p, opts.pixel)) return repeatAt(path);
  if (input.join) return nothing({ ...path, press: { kind: 'anchor', start: p, anchor: cornerAt(input.join), closing: false, joining: true, dragged: false, frozenIn: null, before: path } });
  const last = path.anchors.at(-1)!;
  const target = quantize(shift ? constrain45(last.point, p) : p);
  if (samePoint(target, last.point)) return nothing({ ...path, press: { kind: 'ignored' } });
  return nothing({ ...path, press: press(path, cornerAt(target), false) });
}

/**
 * O clique de novo no ponto atual da continuação, nesta ordem:
 * 1. o ponto tem alça de saída → recolhe a alça (só no caminho da Pen) e a continuação segue;
 * 2. sem alça de saída, o segmento que chega foi acrescentado nesta continuação → com a chegada em cima do ponto apaga esse
 *    segmento e encerra (`edit` 'erase'); com a chegada fora do ponto nada muda e a continuação segue;
 * 3. sem alça de saída, o segmento que chega é do caminho original → apaga e encerra se o trecho cúbico é reto (as duas alças
 *    em cima das pontas); curvo, nada muda e a continuação segue.
 * "Nada muda e segue" é o aperto 'ignored' (soltar o limpa).
 */
function repeatAt(path: PenPath): PenStep {
  const { anchors } = path;
  const k = anchors.length - 1;
  const last = anchors[k]!;
  const ignored = (next: PenPath): PenStep => nothing({ ...next, press: { kind: 'ignored' } });
  if (!samePoint(last.out, last.point)) return ignored({ ...path, anchors: [...anchors.slice(0, k), { ...last, out: last.point }] });
  const erase: PenStep = { path: null, commit: null, edit: { kind: 'erase', to: last.point, before: path } };
  if (k >= path.origin!) return !samePoint(last.in, last.point) ? ignored(path) : erase;
  const prev = anchors[k - 1]!;
  return !samePoint(prev.out, prev.point) || !samePoint(last.in, last.point) ? ignored(path) : erase;
}

/** A alça `base` girada para o lado oposto a `out` em torno de `point`, com o comprimento que tinha (zero ou sem direção: `base`). */
function oppositeHandle(point: Point, out: Point, base: Point): Point {
  const [ov, bv] = [[out[0] - point[0], out[1] - point[1]], [base[0] - point[0], base[1] - point[1]]] as const;
  const [ol, bl] = [Math.hypot(ov[0], ov[1]), Math.hypot(bv[0], bv[1])];
  if (bl <= 1e-9 || ol <= 1e-9) return base;
  return quantize([point[0] - (ov[0] * bl) / ol, point[1] - (ov[1] * bl) / ol]);
}

/** O mouse em `p` com o botão apertado na ponta: a saída vai para o mouse e a chegada gira para o lado oposto (ou fica onde o Alt a congelou). */
function dragEnd(path: PenPath, press: Extract<PenPress, { kind: 'end' }>, p: Point, shift: boolean, alt: boolean, pixel: number): PenPath {
  if (!press.dragged && !exceedsDragThreshold(press.start, p, pixel)) return path;
  const last = path.anchors.at(-1)!;
  const out = quantize(shift ? constrain45(last.point, p) : p);
  const frozenIn = press.frozenIn ?? (alt ? last.in : null);
  const next: PenAnchor = { point: last.point, in: frozenIn ?? oppositeHandle(last.point, out, press.base.in), out };
  return { ...path, anchors: [...path.anchors.slice(0, -1), next], press: { ...press, dragged: true, frozenIn } };
}

/** O mouse em `p` com o botão apertado: o arraste que faz do ponto um ponto de curva. */
function dragTo(path: PenPath | null, p: Point, shift: boolean, alt: boolean, pixel: number): PenPath | null {
  const press = path?.press;
  if (path && press?.kind === 'end') return dragEnd(path, press, p, shift, alt, pixel);
  if (!path || !press || press.kind !== 'anchor') return path;
  if (!press.dragged && !exceedsDragThreshold(press.start, p, pixel)) return path;
  const { anchor } = press;
  const handle = quantize(shift ? constrain45(anchor.point, p) : p);
  // O Alt congela a entrada onde ela estava antes deste movimento; solto, ela continua congelada. No primeiro ponto a entrada de verdade
  // é o próprio ponto (só existe a alça de saída); o que o Alt congela ali é a alça livre, o espelho da saída de antes do movimento.
  const frozenIn = press.frozenIn ?? (alt ? (path.anchors.length ? anchor.in : mirror(anchor.point, anchor.out)) : null);
  const entry = frozenIn ?? mirror(anchor.point, handle);
  const next: PenAnchor = press.closing
    ? { ...anchor, in: entry }
    : { point: anchor.point, in: path.anchors.length ? entry : anchor.point, out: handle };
  return { ...path, press: { ...press, dragged: true, frozenIn, anchor: next } };
}

function release(path: PenPath | null, input: Extract<PenInput, { kind: 'up' }>, pixel: number): PenStep {
  if (!path?.press) return nothing(path);
  const moved = dragTo(path, input.p, input.shift, input.alt, pixel)!;
  const press = moved.press!;
  if (press.kind === 'ignored') return nothing({ ...moved, press: null });
  if (press.kind === 'end') {
    const last = moved.anchors.at(-1)!;
    const edit: PenEdit | null = press.dragged && !samePoint(last.in, press.base.in) ? { kind: 'arrival', end: last.point, arrival: last.in, before: press.before } : null;
    return { path: { ...moved, press: null }, commit: null, edit };
  }
  const before = press.before!;
  const last = moved.anchors.at(-1);
  if (press.closing) {
    // O segmento que fecha chega no primeiro ponto, exato, pela entrada que o arraste deu; ela fica no primeiro ponto.
    const [first, ...rest] = moved.anchors as [PenAnchor, ...PenAnchor[]];
    const segment: Cubic = [last!.point, last!.out, press.anchor.in, first.point];
    return { path: { id: moved.id, anchors: [{ ...first, in: press.anchor.in }, ...rest], press: null, closed: true }, commit: { segment, before, free: null }, edit: null };
  }
  if (press.joining && last) {
    // Junta na ponta do outro caminho: a saída do mouse é descartada e o caminho termina.
    const segment: Cubic = [last.point, last.out, press.anchor.in, press.anchor.point];
    return { path: null, commit: { segment, before, free: freeHandlesOf(before, cornerAt(press.anchor.point)), joined: true }, edit: null };
  }
  if (!last) {
    // O primeiro ponto: arrastado, guarda a alça livre dele (o espelho da saída, ou o que o Alt parou); só vale fora do ponto.
    const free = press.dragged ? press.frozenIn ?? mirror(press.anchor.point, press.anchor.out) : null;
    const firstFree = free && !samePoint(free, press.anchor.point) ? { firstFree: free } : {};
    return { path: { ...moved, anchors: [press.anchor], press: null, ...firstFree }, commit: null, edit: null };
  }
  const commit = last ? { segment: [last.point, last.out, press.anchor.in, press.anchor.point] as const, before, free: freeHandlesOf(before, press.anchor) } : null;
  return { path: { ...moved, anchors: [...moved.anchors, press.anchor], press: null }, commit, edit: null };
}

/**
 * As alças livres que o segmento recém-entregue guarda: a saída do ponto novo (a alça que nenhum segmento usa: o
 * espelho num arraste comum, a quebrada pelo Alt) e, se o caminho de antes tinha um ponto só (e não é continuação) com a
 * saída arrastada, a alça livre do primeiro ponto (`firstFree`: o espelho dela, ou o que o Alt parou). null = nenhuma.
 */
function freeHandlesOf(before: PenPath, anchor: PenAnchor): FreeHandles | null {
  const start = before.anchors.length === 1 && before.origin === undefined ? before.firstFree ?? null : null;
  const end = !samePoint(anchor.out, anchor.point) ? anchor.out : null;
  return start || end ? { ...(start ? { start } : {}), ...(end ? { end } : {}) } : null;
}

/** Os oito sentidos de 45°, a partir da direita, no sentido horário na tela (y para baixo). */
const DIRECTIONS: readonly Point[] = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];

/**
 * Shift da Pen: a direção de `from` até `to` vai para o múltiplo de 45° mais perto e a distância é
 * m = max(|dx|, |dy|) (não a projeção): eixo → (±m, 0) ou (0, ±m), diagonal → (±m, ±m).
 * Sem arredondar. Pura.
 */
export function constrain45(from: Point, to: Point): Point {
  const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
  const m = Math.max(Math.abs(dx), Math.abs(dy));
  const k = Math.round(Math.atan2(dy, dx) / (Math.PI / 4));
  const [ux, uy] = DIRECTIONS[((k % 8) + 8) % 8]!;
  return [from[0] + ux * m, from[1] + uy * m];
}

/** Apertar em p fecharia o caminho: aberto, sem aperto, 2+ pontos e |p − primeiro| ≤ PEN_CLOSE_PX · pixel. Também decide o cursor. */
export function penClosesAt(path: PenPath | null, p: Point, pixel: number): boolean {
  if (!path || path.closed || path.press || path.anchors.length < 2) return false;
  const first = path.anchors[0]!.point;
  return Math.hypot(p[0] - first[0], p[1] - first[1]) <= PEN_CLOSE_PX * pixel + 1e-9;
}

/**
 * Apertar em p seria o clique de novo no ponto atual da continuação: `origin` definido, caminho aberto, sem aperto
 * e |p − último ponto| ≤ PEN_CLOSE_PX · pixel. Também decide o cursor (a marca de ângulo). Pura.
 */
export function penRepeatsAt(path: PenPath | null, p: Point, pixel: number): boolean {
  if (!path || path.origin === undefined || path.closed || path.press) return false;
  const last = path.anchors.at(-1);
  return !!last && Math.hypot(p[0] - last.point[0], p[1] - last.point[1]) <= PEN_CLOSE_PX * pixel + 1e-9;
}

/**
 * O segmento como forma a fundir: sem preenchimento dos dois lados, traço `stroke`. Alças em cima das
 * pontas → uma reta SEM `run` (a aresta é o próprio trecho; retas alinhadas em sequência se juntam no
 * `joinCollinear`). Senão as quadráticas de `cubicToSegments` num `run` compartilhado
 * (alças alinhadas dão uma reta com run), divididas onde a cúbica cruza ela mesma. null se for uma reta de
 * comprimento zero. `free`: as alças livres das pontas vão no trecho (`run.free`); uma reta com alça livre
 * também ganha trecho, senão não teria onde guardá-la.
 */
export function penSegmentShape(segment: Cubic, stroke: Stroke, free?: FreeHandles | null): Shape | null {
  if (samePoint(segment[1], segment[0]) && samePoint(segment[2], segment[3])) {
    if (samePoint(segment[0], segment[3])) return null;
    if (!free) return fitDrawnPaints({ edges: [{ seg: lineSeg(segment[0], segment[3]), left: null, right: null, stroke }] }, { penSegment: true });
  }
  const run: CubicRun = free ? { cubic: segment, free } : { cubic: segment };
  const shape: Shape = { edges: cubicToSegments(segment).map((seg) => ({ seg, left: null, right: null, stroke, run })) };
  // O gradiente do traço da Pen ganha uma matriz por segmento, sem a espessura.
  return fitDrawnPaints(shape.edges.length > 1 ? splitSelfCrossings(shape) : shape, { penSegment: true });
}

/**
 * O segmento (penSegmentShape) com o bitmap do traço centrado no que a forma de destino já tinha antes dele (penBitmapAnchor); sem traço de bitmap, o mesmo
 * objeto. `before` = o desenho solto ou o do Drawing Object em que ele entra (vazio num objeto novo).
 */
export function penSegmentOver(segment: Shape, before: Shape): Shape {
  if (!segment.edges.some((e) => e.stroke?.bitmap)) return segment;
  const anchor = penBitmapAnchor(before);
  const strokes = new Map<Stroke, Stroke>();
  const placed = (t: Stroke): Stroke => {
    let n = strokes.get(t);
    if (!n) strokes.set(t, (n = centeredStroke(t, anchor)));
    return n;
  };
  return { edges: segment.edges.map((e) => (e.stroke ? { ...e, stroke: placed(e.stroke) } : e)) };
}

/**
 * O caminho que vale depois de um Desfazer/Refazer: `restored` (o do passo) só se `current` está aberto
 * (não fechado) e `restored` tem o mesmo id; senão null (o caminho desfeito não reabre). Uma
 * continuação desfeita até a ponta original (sem ponto novo) termina.
 */
export function penAfterHistory(current: PenPath | null, restored: PenPath | null): PenPath | null {
  if (!current || current.closed || !restored || restored.id !== current.id) return null;
  return restored.origin !== undefined && restored.anchors.length <= restored.origin ? null : restored;
}

/** 'dot': o ponto cheio do último ponto com Show pen preview e Show solid points desmarcadas. */
export type PenMark = 'lone' | 'circle' | 'square' | 'filled' | 'dot';

/** As caixas da Pen de Preferences > Drawing que mudam o desenho (Show pen preview e Show solid points); Show precise cursors é do cursor. */
export interface PenLook {
  readonly preview: boolean;
  readonly solidPoints: boolean;
}

/** O das versões anteriores: Show pen preview marcada e Show solid points desmarcada (o Flush de fábrica). */
export const PEN_LOOK_DEFAULT: PenLook = { preview: true, solidPoints: false };

export interface PenView {
  /** Trechos do caminho na ordem; durante um aperto 'anchor', também o que chega no ponto sendo criado. */
  curves: Cubic[];
  /**
   * Do último ponto até o mouse: [último, último.out, alvo, alvo] (reta se out = ponto). null com o botão
   * apertado, sem mouse ou com o caminho fechado. Alvo: primeiro ponto se `penClosesAt`; senão o mouse
   * (com shift, constrain45 a partir do último).
   */
  elastic: Cubic | null;
  /** Alças mostradas (linha do ponto até a ponta, ponto cheio na ponta); só as que saem do ponto. */
  handles: { anchor: Point; handle: Point }[];
  /** Marcas dos pontos na ordem do caminho (o do aperto por último). */
  marks: { point: Point; mark: PenMark }[];
}

/**
 * O que desenhar. Marcas: aberto com 1 ponto → 'lone'; com n ≥ 2 → primeiro 'circle' (n = 2) ou 'square'
 * (n > 2), meio 'square', último 'circle' (como o original com Show pen preview ligado; desligado, ele o
 * enche); fechado → primeiro 'filled', os outros 'square'. `look`: sem Show pen preview não há elástico e o último ponto
 * é o ponto cheio ('dot'); com Show solid points os pontos já postos (o primeiro também, com n = 2) são 'filled' e o último fica 'circle'. Alças: com
 * aperto, a saída do anterior e a entrada e a saída do ponto sendo criado; sem aperto, a saída do penúltimo
 * e a entrada e a saída do último; fechamento arrastado: a entrada do primeiro e a saída do último;
 * fechado: nenhuma. Alça igual ao ponto não aparece. Pura.
 */
export function penView(path: PenPath, hover: { p: Point; shift: boolean } | null, pixel: number, look: PenLook = PEN_LOOK_DEFAULT): PenView {
  const { anchors } = path;
  const press = path.press?.kind === 'anchor' ? path.press : null;
  const placed = press && !press.closing ? [...anchors, press.anchor] : anchors;
  const [first, last] = [anchors[0], anchors.at(-1)];

  const curves: Cubic[] = [];
  for (let i = 1; i < placed.length; i++) curves.push([placed[i - 1]!.point, placed[i - 1]!.out, placed[i]!.in, placed[i]!.point]);
  if (first && last && (press?.closing || (path.closed && anchors.length > 1))) {
    curves.push([last.point, last.out, press?.closing ? press.anchor.in : first.in, first.point]);
  }

  let elastic: Cubic | null = null;
  if (look.preview && hover && last && !path.press && !path.closed) {
    const target = penClosesAt(path, hover.p, pixel) ? first!.point : hover.shift ? constrain45(last.point, hover.p) : hover.p;
    elastic = [last.point, last.out, target, target];
  }

  const handles: PenView['handles'] = [];
  const add = (anchor: Point, handle: Point) => {
    if (!samePoint(anchor, handle)) handles.push({ anchor, handle });
  };
  if (!path.closed) {
    if (press?.closing) {
      add(first!.point, press.anchor.in);
      add(last!.point, last!.out);
    } else if (press) {
      if (last) add(last.point, last.out);
      add(press.anchor.point, press.anchor.in);
      add(press.anchor.point, press.anchor.out);
    } else {
      const before = anchors.at(-2);
      if (before) add(before.point, before.out);
      if (last) {
        add(last.point, last.in);
        add(last.point, last.out);
      }
    }
  }

  const n = placed.length;
  const marks = placed.map((a, i): PenView['marks'][number] => {
    if (path.closed) return { point: a.point, mark: i === 0 ? 'filled' : 'square' };
    if (n === 1) return { point: a.point, mark: 'lone' };
    if (i === n - 1) return { point: a.point, mark: look.solidPoints || look.preview ? 'circle' : 'dot' };
    if (look.solidPoints) return { point: a.point, mark: 'filled' };
    return { point: a.point, mark: i === 0 && n === 2 ? 'circle' : 'square' };
  });
  return { curves, elastic, handles, marks };
}

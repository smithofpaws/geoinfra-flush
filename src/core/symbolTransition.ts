// A transição ao entrar e sair da edição de um símbolo no lugar, como o original: um retângulo pontilhado que inverte o que está embaixo e cresce do
// centro da instância até a vista inteira (entrar) ou volta dela (sair), em 20 passos, sobre a vista de origem parada. Aqui mora a conta toda: os
// passos, o tempo, os retângulos, o tracejado, o ponto de partida e quais caminhos animam. Código puro e imutável; a interface só desenha o que sai daqui.
import { frameContentAt, type Doc } from './document';
import { focusDocument } from './editInPlace';
import type { Point } from './geometry';
import { screenMatrix } from './screenTree';
import { instanceMarks } from './symbol';
import { symbolView, viewSplit, type SymbolLevel, type SymbolSession } from './symbolEdit';

/** Passos entre o quadrado pequeno e a vista. */
export const TRANSITION_STEPS = 20;
/** Um passo: 1/64 s (o original troca de retângulo a cada 15,6 ms, medido). */
export const TRANSITION_STEP_MS = 1000 / 64;
/** A transição inteira: depois dela a vista mostra o destino. */
export const TRANSITION_MS = TRANSITION_STEPS * TRANSITION_STEP_MS;
/** Meia largura do quadrado pequeno (11 × 11), em pixels de tela. */
export const TRANSITION_HALF = 5;
/** Traço e vão do pontilhado, em pixels de tela. */
export const TRANSITION_DASH = 3;

export type TransitionDirection = 'enter' | 'exit';

/** Retângulo em pixels inteiros, bordas inclusivas (a linha passa nelas): [left, top, right, bottom]. */
export type TransitionRect = readonly [left: number, top: number, right: number, bottom: number];
/** Um trecho aceso do pontilhado: x, y do primeiro pixel e w × h pixels. */
export interface DashRun {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * O retângulo do passo `k`: 0 = o quadrado de 2·half + 1 px com centro em `anchor`, TRANSITION_STEPS = `view`; cada borda é a mistura linear das duas,
 * arredondada ao pixel. `anchor` em pixels, fracionário (o ponto do palco levado à tela); `view` = as bordas da vista.
 */
export function transitionStepRect(anchor: Point, view: TransitionRect, k: number, half: number = TRANSITION_HALF): TransitionRect {
  const small = [anchor[0] - half, anchor[1] - half, anchor[0] + half, anchor[1] + half];
  const t = k / TRANSITION_STEPS;
  const edge = (i: number): number => Math.round(small[i]! + (view[i]! - small[i]!) * t);
  return [edge(0), edge(1), edge(2), edge(3)];
}

/**
 * O passo mostrado `elapsedMs` depois do começo: entrar 0, 1, …, 19; sair 20, 19, …, 1; null a partir de TRANSITION_MS (acabou). Antes do começo
 * (tempo negativo) mostra o primeiro.
 */
export function transitionStepAt(direction: TransitionDirection, elapsedMs: number): number | null {
  if (elapsedMs >= TRANSITION_MS) return null;
  const n = Math.min(TRANSITION_STEPS - 1, Math.max(0, Math.floor(elapsedMs / TRANSITION_STEP_MS)));
  return direction === 'enter' ? n : TRANSITION_STEPS - n;
}

/**
 * Os trechos acesos do pontilhado de `rect`: o contorno é um caminho só, no sentido horário desde a quina de cima à esquerda (borda de cima, a da
 * direita sem a quina, a de baixo da direita para a esquerda sem a quina, a da esquerda de baixo para cima), e o pixel de índice i acende quando
 * `i mod (2·dash) < dash`; a conta não recomeça nas quinas. Só o que cai dentro de `clip` (a instância pode estar fora da vista). Trechos de 1 px de
 * espessura, um por borda (cada um é um fillRect).
 */
export function transitionDashRuns(rect: TransitionRect, clip: TransitionRect, dash: number = TRANSITION_DASH): readonly DashRun[] {
  const [left, top, right, bottom] = rect;
  const w = right - left + 1;
  const h = bottom - top + 1;
  if (w < 1 || h < 1) return [];
  // As bordas na ordem do caminho: onde começa, para onde anda e quantos pixels tem. Com 1 px de altura ou de largura a de baixo ou a da esquerda
  // seria a de cima ou a da direita de novo, e some.
  const edges: { x: number; y: number; dx: number; dy: number; length: number }[] = [
    { x: left, y: top, dx: 1, dy: 0, length: w },
    { x: right, y: top + 1, dx: 0, dy: 1, length: h - 1 },
    { x: right - 1, y: bottom, dx: -1, dy: 0, length: h > 1 ? w - 1 : 0 },
    { x: left, y: bottom - 1, dx: 0, dy: -1, length: h > 1 && w > 1 ? h - 2 : 0 },
  ];
  const period = 2 * dash;
  const runs: DashRun[] = [];
  let start = 0;
  for (const e of edges) {
    let j = 0;
    while (j < e.length) {
      const phase = (start + j) % period;
      if (phase >= dash) {
        j += period - phase;
        continue;
      }
      const end = Math.min(e.length, j + dash - phase);
      const run = clippedRun(e.x + e.dx * j, e.y + e.dy * j, e.x + e.dx * (end - 1), e.y + e.dy * (end - 1), clip);
      if (run) runs.push(run);
      j = end + dash;
    }
    start += e.length;
  }
  return runs;
}

/** O trecho entre os dois pixels (na mesma linha ou coluna, em qualquer sentido) cortado em `clip`; null se nada sobra. */
function clippedRun(x0: number, y0: number, x1: number, y1: number, clip: TransitionRect): DashRun | null {
  const x = Math.max(Math.min(x0, x1), clip[0]);
  const y = Math.max(Math.min(y0, y1), clip[1]);
  const right = Math.min(Math.max(x0, x1), clip[2]);
  const bottom = Math.min(Math.max(y0, y1), clip[3]);
  return right < x || bottom < y ? null : { x, y, w: right - x + 1, h: bottom - y + 1 };
}

// ---- Quais caminhos animam e de onde o retângulo parte ----

/** De onde veio a entrada ou a saída da edição de um símbolo. */
export type SymbolEditRoute =
  | 'doubleClick' // duplo clique na instância, também aninhado
  | 'editInPlace' // Edit > Edit in Place (e o do menu de contexto)
  | 'isolated' // Ctrl+E e Edit Selected com a instância, o botão Edit Symbols, a Library (ícone e prévia)
  | 'emptyDoubleClick' // duplo clique no vazio ou no esmaecido
  | 'back' // a seta de voltar
  | 'editBar' // o item da barra: a cena ou um nível acima
  | 'editDocument' // Ctrl+E ou Edit > Edit Document saindo
  | 'editScene'; // o botão Edit Scene

/** Quais caminhos animam, como o original: os que entram ou saem da edição no lugar pelo mouse; Ctrl+E saindo e o Edit Scene trocam na hora, e a edição isolada nunca anima. */
export const ROUTE_ANIMATES: Readonly<Record<SymbolEditRoute, boolean>> = {
  doubleClick: true,
  editInPlace: true,
  emptyDoubleClick: true,
  back: true,
  editBar: true,
  isolated: false,
  editDocument: false,
  editScene: false,
};

export interface SymbolTransition {
  readonly direction: TransitionDirection;
  /** O centro do quadrado pequeno em coordenadas do palco (o deslocamento da vista já somado; o palco leva à tela por canvas + p × scale). */
  readonly anchor: Point;
}

/**
 * Onde a transição do nível `levels[depth]` começa (entrar) ou acaba (sair), em coordenadas do palco: o centro do quadrilátero do destaque da
 * instância editada no nível de fora (o centro da caixa dela como aparece, não o registro nem o clique) mais o deslocamento desse nível (o das telas na
 * cena, o da vista dentro de um símbolo, como o fundo da edição). Símbolo vazio: o registro (o quadrilátero é um ponto). null se o nível é isolado, não
 * existe ou a instância não está mais lá.
 */
export function inPlaceAnchor(root: Doc, levels: readonly SymbolLevel[], depth: number): Point | null {
  const level = levels[depth];
  if (!level || level.mode === 'isolated' || !level.host) return null;
  const outerLevels = levels.slice(0, depth);
  const outerDoc = symbolView(root, outerLevels);
  // Numa edição de grupo do nível de fora, a instância é elemento do conteúdo do grupo aberto.
  const view = level.outer.scope ? focusDocument(outerDoc, level.outer.scope) : outerDoc;
  const element = frameContentAt(view, level.host.layer, level.host.frame)?.elements[level.host.index];
  const marks = element && instanceMarks(element);
  if (!marks) return null;
  const [a, , c] = marks.quad;
  const base = screenMatrix(root);
  const [dx, dy] = outerLevels.length === 0 ? [base.tx, base.ty] : viewSplit(outerLevels).offset;
  return [(a[0] + c[0]) / 2 + dx, (a[1] + c[1]) / 2 + dy];
}

const sharesPrefix = (longer: readonly SymbolLevel[], shorter: readonly SymbolLevel[]): boolean => shorter.every((l, i) => l === longer[i]);

/**
 * A transição de `before` para `after` (a sessão de antes e a de depois de entrar ou sair): null se o caminho não anima. Entrar: `after` tem os níveis
 * de `before` (os mesmos objetos) mais um, e o ponto é o da instância desse nível. Sair: `after` tem só os primeiros níveis de `before`, e o ponto é o da
 * instância do nível de destino (o que se desenhou dentro já está no `after.root`). Qualquer outra troca (a edição isolada, nada mudou) não anima.
 */
export function symbolTransition(before: SymbolSession, after: SymbolSession, route: SymbolEditRoute): SymbolTransition | null {
  if (!ROUTE_ANIMATES[route]) return null;
  const was = before.levels;
  const now = after.levels;
  if (now.length === was.length + 1 && sharesPrefix(now, was)) {
    const anchor = inPlaceAnchor(after.root, now, was.length);
    return anchor && { direction: 'enter', anchor };
  }
  if (now.length < was.length && sharesPrefix(was, now)) {
    const anchor = inPlaceAnchor(after.root, was, now.length);
    return anchor && { direction: 'exit', anchor };
  }
  return null;
}

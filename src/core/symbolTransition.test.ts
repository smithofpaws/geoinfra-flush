import { describe, expect, it } from 'vitest';
import { drawOnLayer, frameContentAt, type Doc } from './document';
import type { FramesStageState } from './frames';
import type { PlacedSelection } from './selection';
import { rectangleShape } from './shape';
import { createEmptySymbol } from './symbol';
import { buildSymbolScene } from './symbolScenario';
import { enterSymbolInPlace, enterSymbolIsolated, exitSymbolLevels, placeLibraryItem, updateSymbolSession, type SymbolSession } from './symbolEdit';
import {
  ROUTE_ANIMATES,
  TRANSITION_DASH,
  TRANSITION_HALF,
  TRANSITION_MS,
  TRANSITION_STEPS,
  TRANSITION_STEP_MS,
  inPlaceAnchor,
  symbolTransition,
  transitionDashRuns,
  transitionStepAt,
  transitionStepRect,
  type DashRun,
  type SymbolEditRoute,
  type TransitionRect,
} from './symbolTransition';

/** Os pixels acesos de uma lista de trechos, como "x,y". */
function litPixels(runs: readonly DashRun[]): Set<string> {
  const lit = new Set<string>();
  for (const r of runs) for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) lit.add(`${x},${y}`);
  return lit;
}

/** O contorno do retângulo pixel a pixel, no sentido horário desde a quina de cima à esquerda, cada pixel uma vez (conta feita à mão, sem a função). */
function ringOf([left, top, right, bottom]: TransitionRect): [number, number][] {
  const ring: [number, number][] = [];
  for (let x = left; x <= right; x++) ring.push([x, top]);
  for (let y = top + 1; y <= bottom; y++) ring.push([right, y]);
  // De 1 px de altura ou de largura a borda de baixo ou a da esquerda já é a de cima ou a da direita.
  if (bottom > top) for (let x = right - 1; x >= left; x--) ring.push([x, bottom]);
  if (right > left) for (let y = bottom - 1; y > top; y--) ring.push([left, y]);
  return ring;
}

describe('transitionStepRect', () => {
  const view: TransitionRect = [0, 0, 299, 199];

  it('o passo 0 é o quadrado de 11 px em volta do centro e o último é a vista inteira', () => {
    expect(TRANSITION_HALF).toBe(5);
    expect(TRANSITION_STEPS).toBe(20);
    expect(transitionStepRect([100, 80], view, 0)).toEqual([95, 75, 105, 85]);
    expect(transitionStepRect([100, 80], view, TRANSITION_STEPS)).toEqual(view);
    // Centro fracionário (o ponto do palco levado à tela): as quatro bordas arredondam e o quadrado continua com 11 px.
    const [l, t, r, b] = transitionStepRect([100.4, 80.6], view, 0);
    expect([l, t, r, b]).toEqual([95, 76, 105, 86]);
    expect(r - l + 1).toBe(11);
    expect(b - t + 1).toBe(11);
    // Meia largura de outro tamanho.
    expect(transitionStepRect([100, 80], view, 0, 2)).toEqual([98, 78, 102, 82]);
  });

  it('cada borda anda em linha reta do quadrado até a vista, arredondada ao pixel', () => {
    expect(transitionStepRect([100, 80], view, 10)).toEqual([48, 38, 202, 142]);
    expect(transitionStepRect([100, 80], view, 5)).toEqual([71, 56, 154, 114]);
    // Em todo passo cada borda é a mistura das duas, arredondada, e o retângulo só cresce.
    let before = transitionStepRect([100, 80], view, 0);
    for (let k = 1; k <= TRANSITION_STEPS; k++) {
      const now = transitionStepRect([100, 80], view, k);
      const small = [95, 75, 105, 85];
      for (let i = 0; i < 4; i++) expect(now[i]).toBe(Math.round(small[i]! + (view[i]! - small[i]!) * (k / TRANSITION_STEPS)));
      expect(now[0]).toBeLessThanOrEqual(before[0]);
      expect(now[1]).toBeLessThanOrEqual(before[1]);
      expect(now[2]).toBeGreaterThanOrEqual(before[2]);
      expect(now[3]).toBeGreaterThanOrEqual(before[3]);
      before = now;
    }
  });

  it('o tamanho do retângulo e a posição da vista não mudam o quadrado de partida, só o centro', () => {
    expect(transitionStepRect([10, 10], [0, 0, 99, 99], 0)).toEqual([5, 5, 15, 15]);
    expect(transitionStepRect([10, 10], [-40, -40, 500, 500], 0)).toEqual([5, 5, 15, 15]);
  });
});

describe('transitionStepAt', () => {
  it('entrar mostra os passos 0 a 19 e sair 20 a 1, um a cada 1/64 s; depois de 312,5 ms acabou', () => {
    expect(TRANSITION_STEP_MS).toBe(15.625);
    expect(TRANSITION_MS).toBe(312.5);
    const enter: number[] = [];
    const exit: number[] = [];
    for (let n = 0; n < TRANSITION_STEPS; n++) {
      // Do começo do passo ao último instante antes do seguinte, o mesmo passo.
      expect(transitionStepAt('enter', n * TRANSITION_STEP_MS)).toBe(n);
      expect(transitionStepAt('enter', (n + 1) * TRANSITION_STEP_MS - 0.001)).toBe(n);
      enter.push(transitionStepAt('enter', n * TRANSITION_STEP_MS)!);
      exit.push(transitionStepAt('exit', n * TRANSITION_STEP_MS + 1)!);
    }
    expect(enter).toEqual(Array.from({ length: 20 }, (_, i) => i));
    expect(exit).toEqual(Array.from({ length: 20 }, (_, i) => 20 - i));
    expect(transitionStepAt('enter', TRANSITION_MS - 0.001)).toBe(19);
    expect(transitionStepAt('exit', TRANSITION_MS - 0.001)).toBe(1);
    expect(transitionStepAt('enter', TRANSITION_MS)).toBeNull();
    expect(transitionStepAt('exit', TRANSITION_MS)).toBeNull();
    expect(transitionStepAt('enter', 5000)).toBeNull();
  });

  it('antes do começo mostra o primeiro passo', () => {
    expect(transitionStepAt('enter', -3)).toBe(0);
    expect(transitionStepAt('exit', -3)).toBe(20);
  });
});

describe('transitionDashRuns', () => {
  const rect: TransitionRect = [10, 20, 19, 27];
  const all: TransitionRect = [0, 0, 1000, 1000];

  it('o pontilhado corre a volta no sentido horário desde a quina de cima à esquerda, 3 px aceso e 3 apagado, sem recomeçar nas quinas', () => {
    expect(TRANSITION_DASH).toBe(3);
    const lit = litPixels(transitionDashRuns(rect, all));
    const ring = ringOf(rect);
    expect(ring).toHaveLength(2 * 10 + 2 * 8 - 4);
    ring.forEach(([x, y], i) => expect(lit.has(`${x},${y}`), `pixel ${i} (${x},${y})`).toBe(i % 6 < 3));
    // Nada fora do contorno.
    expect(lit.size).toBe(ring.filter((_, i) => i % 6 < 3).length);
    // Pontos à mão: o começo, a quina de cima à direita no meio de um vão e a descida à direita que continua a conta.
    expect([...['10,20', '11,20', '12,20']].every((p) => lit.has(p))).toBe(true);
    expect(lit.has('13,20')).toBe(false);
    expect(lit.has('19,20')).toBe(false);
    expect(lit.has('19,21')).toBe(false);
    expect(lit.has('19,23')).toBe(true);
    // A quina de baixo à esquerda (10,27) é o pixel 25 e a volta fecha em (10,21), o 31.
    expect(lit.has('10,27')).toBe(true);
    expect(lit.has('10,21')).toBe(true);
  });

  it('cada trecho tem 1 px de espessura e fica numa borda só', () => {
    for (const r of transitionDashRuns(rect, all)) {
      expect(Math.min(r.w, r.h)).toBe(1);
      expect(r.w * r.h).toBeGreaterThanOrEqual(1);
      expect(r.w * r.h).toBeLessThanOrEqual(TRANSITION_DASH);
    }
  });

  it('o que cai fora da vista não é desenhado', () => {
    const clip: TransitionRect = [0, 0, 14, 23];
    const whole = litPixels(transitionDashRuns(rect, all));
    const clipped = litPixels(transitionDashRuns(rect, clip));
    const expected = new Set([...whole].filter((p) => {
      const [x, y] = p.split(',').map(Number) as [number, number];
      return x >= clip[0] && x <= clip[2] && y >= clip[1] && y <= clip[3];
    }));
    expect(clipped).toEqual(expected);
    expect(clipped.size).toBeGreaterThan(0);
    expect(clipped.size).toBeLessThan(whole.size);
    // Inteiro fora: nada.
    expect(transitionDashRuns(rect, [100, 100, 200, 200])).toEqual([]);
  });

  it('o traço e o vão de outro tamanho seguem a mesma regra', () => {
    const lit = litPixels(transitionDashRuns(rect, all, 2));
    ringOf(rect).forEach(([x, y], i) => expect(lit.has(`${x},${y}`)).toBe(i % 4 < 2));
  });

  it('o contorno de um retângulo de 1 px de largura ou de altura não repete pixel', () => {
    const column = litPixels(transitionDashRuns([5, 5, 5, 14], all));
    expect(column).toEqual(new Set(ringOf([5, 5, 5, 14]).filter((_, i) => i % 6 < 3).map(([x, y]) => `${x},${y}`)));
    const row = litPixels(transitionDashRuns([5, 5, 14, 5], all));
    expect(row).toEqual(new Set(ringOf([5, 5, 14, 5]).filter((_, i) => i % 6 < 3).map(([x, y]) => `${x},${y}`)));
  });
});

// ---- Quais caminhos animam e de onde o retângulo parte ----

const OVAL = ['oval', [60, 60, 180, 150], '#ff0000', '#000000'];

function sessionOf(steps: unknown[][], o: Partial<FramesStageState> = {}): SymbolSession {
  const scene = buildSymbolScene(steps);
  const state: FramesStageState = { doc: scene.doc, selection: scene.selection, subselection: null, pen: null, scope: null, layers: scene.layers, parked: [], frame: 0, cells: null, ...o };
  return { root: scene.doc, levels: [], state, memory: new Map() };
}
/** Um Graphic (Symbol 1, registro em cima à esquerda) com a instância na cena: a caixa vai de (60, 60) a (180, 150), centro (120, 105). */
const oneSymbol = () => sessionOf([OVAL, ['selectrect', [50, 50, 190, 160]], ['symbol', 'graphic', '', 'top left']]);
/** Symbol 1 ("Inner", 120 × 90) dentro do Symbol 2 ("Outer"), que também tem um retângulo azul de (300, 200) a (400, 260): a instância de Outer vai de (60, 60) a (400, 260). */
const nested = () =>
  sessionOf([
    OVAL, ['selectrect', [50, 50, 190, 160]], ['symbol', 'graphic', 'Inner', 'top left'], ['deselect'],
    ['rect', [300, 200, 400, 260], '#0000ff', null], ['all'], ['symbol', 'graphic', 'Outer', 'top left'],
  ]);
const enterAt = (s: SymbolSession, index = 0): SymbolSession => enterSymbolInPlace(s, { layer: 0, frame: 0 }, index, s.levels.length + 1)!;
const withRoot = (s: SymbolSession, root: Doc, selection: PlacedSelection | null): SymbolSession => ({ ...s, root, state: { ...s.state, doc: root, selection } });

describe('ROUTE_ANIMATES', () => {
  it('só o duplo clique, o Edit in Place, o duplo clique no vazio, a seta e a barra animam', () => {
    const animates = (Object.keys(ROUTE_ANIMATES) as SymbolEditRoute[]).filter((r) => ROUTE_ANIMATES[r]).sort();
    expect(animates).toEqual(['back', 'doubleClick', 'editBar', 'editInPlace', 'emptyDoubleClick']);
    expect(Object.keys(ROUTE_ANIMATES).sort()).toEqual(['back', 'doubleClick', 'editBar', 'editDocument', 'editInPlace', 'editScene', 'emptyDoubleClick', 'isolated']);
  });
});

describe('symbolTransition: entrar', () => {
  it('entrar no lugar parte do centro da caixa da instância, não do registro nem do clique', () => {
    const s = oneSymbol();
    const entered = enterAt(s);
    // O registro está em (60, 60), o canto: o ponto de partida é o meio da caixa.
    expect(symbolTransition(s, entered, 'doubleClick')).toEqual({ direction: 'enter', anchor: [120, 105] });
    expect(symbolTransition(s, entered, 'editInPlace')).toEqual({ direction: 'enter', anchor: [120, 105] });
  });

  it('instância de símbolo vazio parte do registro', () => {
    const s = oneSymbol();
    const made = createEmptySymbol(s.root, { name: 'Symbol 2', type: 'movieClip' });
    const placed = placeLibraryItem(made.doc, null, { layer: 0, frame: 0 }, made.symbolId, [400, 300], null);
    if ('refused' in placed) throw new Error('recusado');
    const empty = withRoot(s, placed.doc, placed.selection);
    const index = frameContentAt(placed.doc, 0, 0)!.elements.length - 1;
    const entered = enterAt(empty, index);
    expect(symbolTransition(empty, entered, 'doubleClick')!.anchor).toEqual([400, 300]);
  });

  it('instância girada parte do centro do quadrilátero do destaque', () => {
    const s = sessionOf([OVAL, ['selectrect', [50, 50, 190, 160]], ['symbol', 'graphic', '', 'top left'], ['transform', 1, 1, 30], ['move', 100, 0]]);
    const t = symbolTransition(s, enterAt(s), 'doubleClick')!;
    // O quadrilátero gira em torno do centro e anda 100 px; o registro (canto) fica longe do meio.
    expect(t.anchor[0]).toBeCloseTo(220, 1);
    expect(t.anchor[1]).toBeCloseTo(105, 1);
  });

  it('aninhada: o centro da instância de dentro na edição do símbolo de fora, com o deslocamento da vista', () => {
    const s = nested();
    const outer = enterAt(s);
    // Inner tem a caixa (0, 0)-(120, 90) no símbolo de fora, que está em (60, 60) no palco.
    const inner = enterAt(outer);
    expect(symbolTransition(outer, inner, 'doubleClick')).toEqual({ direction: 'enter', anchor: [120, 105] });
    // E a de fora, na cena, parte do centro da caixa dela: (60, 60)-(400, 260).
    expect(symbolTransition(s, outer, 'doubleClick')!.anchor).toEqual([230, 160]);
  });

  it('dentro da edição de um grupo, o centro vem do grupo aberto', () => {
    const s = sessionOf([OVAL, ['selectrect', [50, 50, 190, 160]], ['symbol', 'graphic', 'Inner', 'top left'], ['group']]);
    // No nível da cena o grupo é o elemento 0; aberto, a instância é o elemento 0 do conteúdo dele.
    const inGroup = { ...s, state: { ...s.state, scope: { layer: 0, frame: 0, levels: [{ index: 0, createdEmpty: false }] } } };
    const entered = enterAt(inGroup);
    expect(entered.levels[0]!.mode).toBe('inPlace');
    expect(symbolTransition(inGroup, entered, 'doubleClick')!.anchor).toEqual([120, 105]);
  });

  it('dentro da edição isolada, com o deslocamento do registro no centro', () => {
    const s = nested();
    const isolated = enterSymbolIsolated(s, 'sym-2', 1)!;
    const entered = enterAt(isolated);
    // Inner (0, 0)-(120, 90) em Outer, que fica com o registro em (275, 200), o meio do documento de 550 × 400.
    expect(symbolTransition(isolated, entered, 'doubleClick')).toEqual({ direction: 'enter', anchor: [335, 245] });
  });
});

describe('symbolTransition: sair', () => {
  it('sair pela seta, pelo duplo clique no vazio e pela barra acaba no centro da instância editada', () => {
    const s = oneSymbol();
    const entered = enterAt(s);
    const out = exitSymbolLevels(entered, 0);
    for (const route of ['back', 'emptyDoubleClick', 'editBar'] as const) {
      expect(symbolTransition(entered, out, route), route).toEqual({ direction: 'exit', anchor: [120, 105] });
    }
  });

  it('sair vários níveis acaba na instância do nível de destino', () => {
    const s = nested();
    const both = enterAt(enterAt(s));
    expect(both.levels).toHaveLength(2);
    // Até a cena: a instância de Outer, (60, 60)-(400, 260).
    expect(symbolTransition(both, exitSymbolLevels(both, 0), 'editBar')).toEqual({ direction: 'exit', anchor: [230, 160] });
    // Um nível só: a de Inner dentro de Outer.
    expect(symbolTransition(both, exitSymbolLevels(both, 1), 'back')).toEqual({ direction: 'exit', anchor: [120, 105] });
  });

  it('o que se desenhou dentro muda o ponto de chegada', () => {
    const s = oneSymbol();
    const entered = enterAt(s);
    // Um retângulo à direita estica a caixa do símbolo: (0, 0)-(330, 90) no símbolo, (60, 60)-(390, 150) no palco.
    const drawn = drawOnLayer(entered.state.doc, 0, 0, rectangleShape({ left: 130, top: 10, right: 330, bottom: 50 }, { color: '#00ff00' }, null));
    const edited = updateSymbolSession(entered, { ...entered.state, doc: drawn });
    const out = exitSymbolLevels(edited, 0);
    expect(symbolTransition(edited, out, 'back')).toEqual({ direction: 'exit', anchor: [225, 105] });
  });

  it('Ctrl+E saindo, o Edit Scene e toda entrada ou saída isolada não têm transição', () => {
    const s = oneSymbol();
    const entered = enterAt(s);
    const out = exitSymbolLevels(entered, 0);
    expect(symbolTransition(entered, out, 'editDocument')).toBeNull();
    expect(symbolTransition(entered, out, 'editScene')).toBeNull();
    // A edição isolada não anima por nenhum caminho, entrando nem saindo.
    const isolated = enterSymbolIsolated(s, 'sym-1', 1)!;
    for (const route of ['isolated', 'doubleClick', 'editInPlace'] as const) expect(symbolTransition(s, isolated, route), route).toBeNull();
    const back = exitSymbolLevels(isolated, 0);
    for (const route of ['back', 'editBar', 'emptyDoubleClick', 'editDocument'] as const) expect(symbolTransition(isolated, back, route), route).toBeNull();
    // Trocar a pilha por outra edição isolada, ou nada mudar, também não anima.
    const other = enterSymbolIsolated(nested(), 'sym-2', 1)!;
    expect(symbolTransition(isolated, other, 'doubleClick')).toBeNull();
    expect(symbolTransition(entered, entered, 'doubleClick')).toBeNull();
  });

  it('symbolTransition não muda as sessões', () => {
    const s = nested();
    const entered = enterAt(s);
    const snapshot = (x: SymbolSession) => JSON.stringify({ root: x.root, levels: x.levels, state: x.state });
    const before = [snapshot(s), snapshot(entered)];
    const first = symbolTransition(s, entered, 'doubleClick');
    expect([snapshot(s), snapshot(entered)]).toEqual(before);
    expect(symbolTransition(s, entered, 'doubleClick')).toEqual(first);
    expect(first).not.toBeNull();
  });
});

describe('inPlaceAnchor', () => {
  it('null para o nível isolado, para o que não existe e para a instância que não está lá', () => {
    const s = oneSymbol();
    const isolated = enterSymbolIsolated(s, 'sym-1', 1)!;
    expect(inPlaceAnchor(isolated.root, isolated.levels, 0)).toBeNull();
    const entered = enterAt(s);
    expect(inPlaceAnchor(entered.root, entered.levels, 0)).toEqual([120, 105]);
    expect(inPlaceAnchor(entered.root, entered.levels, 1)).toBeNull();
    expect(inPlaceAnchor(entered.root, entered.levels, -1)).toBeNull();
    // A instância some do nível de fora (o símbolo trocado de lugar na lista de camadas ou apagado): nada para ancorar.
    const t = entered.root.timelines[0]!;
    const emptied: Doc = { ...entered.root, timelines: [{ ...t, layers: t.layers.map((l) => ({ ...l, keyframes: l.keyframes.map((k) => ({ ...k, elements: [] })) })) }] };
    expect(inPlaceAnchor(emptied, entered.levels, 0)).toBeNull();
  });
});

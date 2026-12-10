import { describe, expect, it } from 'vitest';
import { createDocument, setLayerShape, type Doc } from './document';
import { singleLayer } from './layers';
import { documentForSave } from './nfl';
import {
  TAB_STRIP_ORIG,
  activateDocument,
  alreadyOpenText,
  closeDocument,
  closeOne,
  closeWindowDocuments,
  cycleTarget,
  exitDocuments,
  moveTab,
  openDocument,
  overflowMenuItems,
  planOpen,
  saveAsBlocked,
  savedDocumentOf,
  singleDocument,
  stageOnLeave,
  stageOnReturn,
  tabDropIndex,
  tabStripLayout,
  windowCloseOrder,
  windowMenuItems,
  type CloseIo,
  type OpenDocuments,
} from './openDocuments';
import { moveSelection, selectAll, type PlacedSelection } from './selection';
import { importedFile, openedFile, untitledFile } from './session';
import { rectangleShape } from './shape';
import type { StageViewState } from './symbolEdit';

const RED = { color: '#ff0000', alpha: 1 } as never;
const BLACK = { color: '#000000', width: 1 } as never;

/** Três abas 1, 2, 3 abertas na ordem, com 2 na frente. */
const three = (): OpenDocuments => activateDocument(openDocument(openDocument(singleDocument(1), 2), 3), 2);

describe('OpenDocuments', () => {
  it('openDocument põe a aba no fim, na abertura e na frente', () => {
    const d = openDocument(three(), 4);
    expect(d.tabs).toEqual([1, 2, 3, 4]);
    expect(d.opened).toEqual([1, 2, 3, 4]);
    expect(d.current).toBe(4);
    expect(d.used.at(-1)).toBe(4);
    // imutável
    expect(three().tabs).toEqual([1, 2, 3]);
  });

  it('activateDocument: o mesmo objeto se já é o da frente; id desconhecido não muda nada', () => {
    const d = three();
    expect(activateDocument(d, 2)).toBe(d);
    expect(activateDocument(d, 99)).toBe(d);
    expect(activateDocument(d, 1).used).toEqual([3, 2, 1]);
  });

  it('cycleTarget é circular na ordem das abas; com uma aba, a própria', () => {
    const d = three();
    expect(cycleTarget(d, 1)).toBe(3);
    expect(cycleTarget(activateDocument(d, 3), 1)).toBe(1);
    expect(cycleTarget(activateDocument(d, 1), -1)).toBe(3);
    expect(cycleTarget(singleDocument(7), 1)).toBe(7);
    expect(cycleTarget(singleDocument(7), -1)).toBe(7);
  });

  it('closeDocument: de trás não muda a da frente, da frente vai à usada antes, a última devolve null', () => {
    const d = three(); // usados: 1, 3, 2
    expect(closeDocument(d, 3)!.current).toBe(2);
    expect(closeDocument(d, 3)!.tabs).toEqual([1, 2]);
    const front = closeDocument(d, 2)!;
    expect(front.current).toBe(3);
    expect(front.opened).toEqual([1, 3]);
    expect(closeDocument(closeDocument(singleDocument(1), 9)!, 1)).toBeNull();
  });

  it('moveTab muda só a ordem das abas', () => {
    const d = moveTab(three(), 1, 2);
    expect(d.tabs).toEqual([2, 3, 1]);
    expect(d.opened).toEqual([1, 2, 3]);
    expect(d.used).toEqual(three().used);
    expect(d.current).toBe(2);
    expect(moveTab(d, 1, 2)).toBe(d);
    expect(moveTab(d, 1, 99).tabs).toEqual([2, 3, 1]);
    expect(moveTab(d, 1, -4).tabs).toEqual([1, 2, 3]);
  });

  it('windowCloseOrder: frente, esquerda do mais perto ao primeiro, direita do mais perto ao último', () => {
    let d = singleDocument(1);
    for (const id of [2, 3, 4, 5]) d = openDocument(d, id);
    expect(windowCloseOrder(activateDocument(d, 3))).toEqual([3, 2, 1, 4, 5]);
    expect(windowCloseOrder(activateDocument(d, 1))).toEqual([1, 2, 3, 4, 5]);
    expect(windowCloseOrder(d)).toEqual([5, 4, 3, 2, 1]);
  });
});

describe('barra e faixa', () => {
  it('tabDropIndex conta as outras abas cujo meio ficou à esquerda', () => {
    expect(tabDropIndex([5, 95, 190], [89, 94, 89], 1, 5)).toBe(0);
    expect(tabDropIndex([5, 95, 190], [89, 94, 89], 1, 1000)).toBe(2);
    expect(tabDropIndex([5, 95, 190], [89, 94, 89], 0, 200)).toBe(1);
  });

  it('tabStripLayout: sem sobra não rola; com sobra a rolagem fica presa', () => {
    const fits = tabStripLayout([89, 89], 1300, 50, 1);
    expect(fits).toMatchObject({ overflow: false, scroll: 0 });
    const many = Array(20).fill(89);
    const l = tabStripLayout(many, 1300, 99999, 0);
    expect(l.overflow).toBe(true);
    expect(l.scroll).toBe(0);
    expect(l.visible).toBe(1300 - TAB_STRIP_ORIG.moreWidth - TAB_STRIP_ORIG.moreGap);
    expect(tabStripLayout([], 1300, 0, 0).overflow).toBe(false);
  });

  it('tabStripLayout é idempotente, também numa faixa mais estreita que a aba', () => {
    for (const [width, show] of [[1300, 17], [1300, 0], [20, 0], [20, 3], [0, 1]] as const) {
      const widths = Array(18).fill(89);
      const once = tabStripLayout(widths, width, 0, show);
      expect(tabStripLayout(widths, width, once.scroll, show).scroll, `largura ${width}, aba ${show}`).toBe(once.scroll);
    }
  });

  it('windowMenuItems e overflowMenuItems', () => {
    const d = moveTab(three(), 3, 0);
    const name = (id: number) => `D${id}`;
    expect(windowMenuItems(d, name).map((i) => i.label)).toEqual(['1 D1', '2 D2', '3 D3']);
    expect(overflowMenuItems(d, name).map((i) => i.label)).toEqual(['D3', 'D1', 'D2']);
    expect(overflowMenuItems(d, name).filter((i) => i.checked).map((i) => i.id)).toEqual([2]);
  });
});

describe('arquivo já aberto e Save As', () => {
  const open = [
    { id: 1, file: untitledFile(1) },
    { id: 2, file: openedFile('C:\\x\\A.nfl') },
    { id: 3, file: importedFile('C:\\x\\B.fla') },
  ];
  it('planOpen: Open avisa, Open Recent e argumento vão direto', () => {
    expect(planOpen(open, 'c:/x/a.nfl', 'open', true)).toEqual({ kind: 'alreadyOpen', id: 2, notice: alreadyOpenText('a.nfl') });
    expect(planOpen(open, 'c:/x/a.nfl', 'openRecent', true)).toEqual({ kind: 'alreadyOpen', id: 2, notice: null });
    expect(planOpen(open, 'c:/x/a.nfl', 'argument', true)).toEqual({ kind: 'alreadyOpen', id: 2, notice: null });
    expect(planOpen(open, 'C:\\x\\C.nfl', 'open', true)).toEqual({ kind: 'load' });
    expect(planOpen(open, '/x/a.nfl', 'open', false)).toEqual({ kind: 'load' });
  });
  it('planOpen acha o .fla pelo caminho de origem', () => {
    expect(planOpen(open, 'C:\\x\\B.fla', 'openRecent', true)).toEqual({ kind: 'alreadyOpen', id: 3, notice: null });
    expect(alreadyOpenText('B.fla')).toBe('B.fla is already open in Flush.');
  });
  it('saveAsBlocked só recusa o caminho de OUTRO documento', () => {
    expect(saveAsBlocked(open, 'C:\\x\\A.nfl', 1, true)).toMatch(/^C:\\x\\A\.nfl could not be saved: the file is read-only/);
    expect(saveAsBlocked(open, 'C:\\x\\A.nfl', 2, true)).toBeNull();
    expect(saveAsBlocked(open, 'C:\\x\\B.fla', 1, true)).not.toBeNull();
    expect(saveAsBlocked(open, 'C:\\x\\novo.nfl', 1, true)).toBeNull();
  });
});

describe('troca: Pen, Subselection e seleção levantada', () => {
  const pen = { id: 'pen' } as never;
  const sub = { id: 'sub' } as never;
  const lifted = { id: 'lifted' } as never;
  const stage: StageViewState = { selection: lifted, subselection: sub, pen, scope: null, layers: singleLayer(2), parked: [], frame: 4, cells: null };

  it('stageOnReturn: sem a Pen o caminho sai; Subselection só com ferramenta de caminhos; a seleção levantada fica', () => {
    const asPen = stageOnReturn(stage, 'pen');
    expect(asPen).toBe(stage);
    const asSelection = stageOnReturn(stage, 'selection');
    expect(asSelection.pen).toBeNull();
    expect(asSelection.subselection).toBeNull();
    expect(asSelection.selection).toBe(lifted);
    expect(asSelection.layers).toBe(stage.layers);
    expect(asSelection.frame).toBe(4);
    expect(stageOnReturn(stage, 'subselection')).toMatchObject({ pen: null, subselection: sub });
    expect(stageOnReturn(stage, 'addAnchor').subselection).toBe(sub);
  });

  it('stageOnLeave: só o Ctrl+Tab termina a Pen', () => {
    expect(stageOnLeave(stage, 'tab')).toBe(stage);
    expect(stageOnLeave(stage, 'menu')).toBe(stage);
    expect(stageOnLeave(stage, 'open')).toBe(stage);
    expect(stageOnLeave(stage, 'ctrlTab')).toMatchObject({ pen: null, selection: lifted });
    const noPen = { ...stage, pen: null };
    expect(stageOnLeave(noPen, 'ctrlTab')).toBe(noPen);
  });
});

describe('savedDocumentOf', () => {
  const shape = rectangleShape({ left: 50, top: 50, right: 150, bottom: 120 }, RED, BLACK);
  const real: Doc = setLayerShape(createDocument('x'), 0, 0, shape);
  const base = { real, scenes: { ids: [0], current: 0 }, sceneMemory: new Map(), symbolLevels: [], symbolMemory: new Map() };
  const clean: StageViewState = { selection: null, subselection: null, pen: null, scope: null, layers: singleLayer(0), parked: [], frame: 0, cells: null };

  it('savedDocumentOf é o Save do documento da frente (seleção levantada fundida, edição de símbolo desfeita)', () => {
    expect(savedDocumentOf({ ...base, stage: clean })).toBe(real);
    const selection: PlacedSelection = { layer: 0, frame: 0, lifted: moveSelection(selectAll(shape), 30, 20) };
    const saved = savedDocumentOf({ ...base, stage: { ...clean, selection } });
    expect(saved).toEqual(documentForSave(real, selection));
    expect(saved).not.toBe(real);
    // a seleção levantada continua levantada: o documento de verdade não foi tocado
    expect(real.timelines[0]!.layers[0]!.keyframes[0]!.shape).toBe(shape);
  });
});

describe('fechar, Exit e o X da janela', () => {
  /** Documentos 1..n; `dirty` é o conjunto de alterados; `answers` as respostas na ordem das perguntas. */
  function bench(n: number, dirty: number[], answers: ('save' | 'dontSave' | 'cancel')[], front = n, saveWorks = true) {
    let docs: OpenDocuments | null = singleDocument(1);
    for (let i = 2; i <= n; i++) docs = openDocument(docs!, i);
    docs = activateDocument(docs!, front);
    const dirtySet = new Set(dirty);
    const asked: number[] = [];
    const saved: number[] = [];
    const closed: number[] = [];
    const queue = [...answers];
    const io: CloseIo = {
      isDirty: (id) => dirtySet.has(id),
      ask: async (id) => {
        asked.push(id);
        return queue.shift() ?? 'cancel';
      },
      save: async (id) => {
        if (!saveWorks) return false;
        saved.push(id);
        dirtySet.delete(id);
        return true;
      },
      close: (id) => {
        closed.push(id);
        docs = closeDocument(docs!, id);
      },
    };
    return { io, asked, saved, closed, docs: () => docs, start: docs! };
  }

  it('closeOne: intocado fecha sem perguntar; Cancel não fecha; Save grava e fecha; Don\'t Save fecha', async () => {
    const a = bench(2, [], []);
    expect(await closeOne(1, a.io)).toBe(true);
    expect(a.asked).toEqual([]);
    const b = bench(2, [1], ['cancel']);
    expect(await closeOne(1, b.io)).toBe(false);
    expect(b.closed).toEqual([]);
    const c = bench(2, [1], ['save']);
    expect(await closeOne(1, c.io)).toBe(true);
    expect(c.saved).toEqual([1]);
    const d = bench(2, [1], ['dontSave']);
    expect(await closeOne(1, d.io)).toBe(true);
    expect(d.saved).toEqual([]);
  });

  it('save que não grava para como Cancel no Exit e no X', async () => {
    const x = bench(3, [1, 2], ['save', 'save'], 3, false);
    expect(await exitDocuments(x.start, x.io)).toBe(false);
    expect(x.asked).toEqual([1]);
    const w = bench(3, [3, 1], ['save', 'save'], 3, false);
    expect(await closeWindowDocuments(w.start, w.io)).toBe(false);
    expect(w.closed).toEqual([]);
    expect(w.asked).toEqual([3]);
  });

  it('exitDocuments não fecha nada e todos os Don\'t Save deixam sair', async () => {
    const e = bench(3, [1, 3], ['dontSave', 'dontSave']);
    expect(await exitDocuments(e.start, e.io)).toBe(true);
    expect(e.closed).toEqual([]);
    expect(e.asked).toEqual([1, 3]);
  });

  it('exitDocuments pergunta na ordem de abertura, também com aba arrastada', async () => {
    // abas 3, 1, 2 (o 3 arrastado para o começo), aberto 1, 2, 3: as perguntas seguem a abertura (exit-follows-open-order)
    const base = bench(3, [1, 2, 3], ['dontSave', 'dontSave', 'dontSave']);
    const dragged = moveTab(base.start, 3, 0);
    expect(dragged.tabs).toEqual([3, 1, 2]);
    expect(await exitDocuments(dragged, base.io)).toBe(true);
    expect(base.asked).toEqual([1, 2, 3]);
  });

  it('closeWindowDocuments fecha todos na ordem fixada no começo', async () => {
    const w = bench(4, [2], ['dontSave'], 3);
    expect(await closeWindowDocuments(w.start, w.io)).toBe(true);
    expect(w.closed).toEqual([3, 2, 1, 4]);
    expect(w.docs()).toBeNull();
  });
});

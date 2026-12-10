import { describe, expect, it } from 'vitest';
import { enterScope } from './editInPlace';
import { frameContentAt } from './document';
import { buildSymbolScene } from './symbolScenario';
import { initialTrack } from './scenes';
import { enterSymbolIsolated, symbolView } from './symbolEdit';
import { insertScene } from './scenes';
import { clampCursor } from './frames';
import type { DocumentEditorState } from './openDocuments';
import {
  adoptViewContext,
  asksOnClose,
  documentTabs,
  duplicateView,
  duplicateViewEditor,
  lastUsedView,
  openDocumentView,
  removeDocumentViews,
  removeView,
  sameViewContext,
  startViewStore,
  switchView,
  updateParkedDocument,
  viewContextOf,
  viewIndex,
  viewSuffix,
  viewTitle,
  viewsOfDocument,
  type ViewStore,
} from './documentViews';

type S = { history: { past: string[] } };
type V = { zoom: number };
const file = (name: string, dirty = false) => ({ path: null, name, dirty });

describe('viewTitle', () => {
  it('viewTitle: a primeira sem sufixo, as outras :2, :3, com o asterisco depois do sufixo', () => {
    expect([0, 1, 2].map(viewSuffix)).toEqual(['', ':2', ':3']);
    expect(viewTitle(file('Untitled-1', true), 0)).toBe('Untitled-1*');
    expect(viewTitle(file('Untitled-1', true), 1)).toBe('Untitled-1:2*');
    expect(viewTitle(file('A.fla'), 2)).toBe('A.fla:3');
  });
});

describe('ViewStore', () => {
  const live1: S = { history: { past: ['a'] } };
  const live2: S = { history: { past: ['b'] } };

  it('DocumentStore migrado: uma vista por documento', () => {
    let store = startViewStore<S, V>(1);
    store = openDocumentView(store, live1, { zoom: 1 }, 2);
    const to1 = switchView(store, live2, { zoom: 2 }, 1);
    expect(to1.live).toBe(live1);
    expect(to1.live.history).toBe(live1.history);
    expect(to1.sameDocument).toBe(false);
    expect(to1.sameView).toBe(true);
    const back = switchView(to1.store, to1.live, { zoom: 1 }, 2);
    expect(back.live).toBe(live2);
    expect(back.view).toEqual({ zoom: 2 });
    expect(back.store.docs.current).toBe(2);
    const same = switchView(back.store, live2, { zoom: 2 }, 2);
    expect(same.store).toBe(back.store);
    expect(same.live).toBe(live2);
    expect(switchView(back.store, live2, { zoom: 2 }, 77).store).toBe(back.store);
    // removeDocument: o da frente (3) sai e vem o usado antes (2), de trás o da frente fica
    const live3: S = { history: { past: ['c'] } };
    const three = openDocumentView(openDocumentView(startViewStore<S, V>(1), live1, { zoom: 1 }, 2), live2, { zoom: 1 }, 3);
    expect(three.parked.get(1)!.session).toBe(live1);
    const front = removeView(three, 3, live3)!;
    expect(front.live).toBe(live2);
    expect(front.store.docs.current).toBe(2);
    expect(front.store.parked.has(2)).toBe(false);
    expect(front.store.parked.get(1)!.session).toBe(live1);
    const behind = removeView(three, 1, live3)!;
    expect(behind.live).toBeNull();
    expect(behind.store.docs.current).toBe(3);
    expect(behind.store.parked.get(2)!.session).toBe(live2);
    expect(removeView(startViewStore<S, V>(1), 1, live1)).toBeNull();
    expect(three.parked.size).toBe(2);
    const updated = updateParkedDocument(three, 1, () => live3);
    expect(updated.parked.get(1)!.session).toBe(live3);
    expect(updateParkedDocument(three, 99, () => live3)).toBe(three);
  });

  it('duplicateView: a vista nova entra no fim e vai para a frente; a sessão continua viva', () => {
    let store: ViewStore<S, V> = startViewStore<S, V>(1);
    store = openDocumentView(store, live1, { zoom: 1 }, 2); // documento 2 na frente
    const dup = duplicateView(store, { zoom: 3 }, 3);
    expect(dup.docs.tabs).toEqual([1, 2, 3]);
    expect(dup.docs.current).toBe(3);
    expect(dup.docOf.get(3)).toBe(2);
    expect(dup.parked.size).toBe(1);
    expect(dup.parked.has(2)).toBe(false);
    expect(dup.views.get(2)).toEqual({ zoom: 3 });
    expect(viewsOfDocument(dup, 2)).toEqual([2, 3]);
    expect(viewIndex(dup, 3)).toBe(1);
    expect(viewIndex(dup, 2)).toBe(0);
  });

  it('switchView no mesmo documento devolve a mesma sessão (o History idêntico) e a fatia da vista que entra', () => {
    const store = duplicateView(startViewStore<S, V>(1), { zoom: 2 }, 2);
    const out = switchView(store, live1, { zoom: 1 }, 1);
    expect(out.live).toBe(live1);
    expect(out.view).toEqual({ zoom: 2 });
    expect(out.sameDocument).toBe(true);
    expect(out.sameView).toBe(false);
    expect(out.store.docs.current).toBe(1);
  });

  it('switchView para outro documento guarda a sessão e diz se a vista que entra é a de onde ela saiu', () => {
    // documento 1 com as vistas 1 e 3; documento 2 (vista 2) entra na frente por New
    let store = duplicateView(startViewStore<S, V>(1), { zoom: 2 }, 3); // vista 3 na frente, doc 1
    store = openDocumentView(store, live1, { zoom: 1 }, 2); // doc 2 na frente; doc 1 guardado a partir da vista 3
    expect(store.parked.get(1)!.from).toBe(3);
    const toThree = switchView(store, live2, { zoom: 1 }, 3);
    expect(toThree.sameView).toBe(true);
    const toOne = switchView(store, live2, { zoom: 1 }, 1);
    expect(toOne.sameDocument).toBe(false);
    expect(toOne.sameView).toBe(false);
    expect(toOne.live).toBe(live1);
    expect(toOne.store.parked.get(2)).toEqual({ session: live2, from: 2 });
  });

  it('removeView: uma vista de várias sai sem tirar o documento; os sufixos se renumeram; a última tira o documento', () => {
    let store = duplicateView(duplicateView(startViewStore<S, V>(1), { zoom: 1 }, 2), { zoom: 1 }, 3); // 1, 2, 3 do documento 1; a 3 na frente
    expect(viewsOfDocument(store, 1)).toEqual([1, 2, 3]);
    const mid = removeView(store, 2, live1)!;
    expect(viewsOfDocument(mid.store, 1)).toEqual([1, 3]);
    expect(viewIndex(mid.store, 3)).toBe(1);
    expect(mid.live).toBeNull();
    const original = removeView(mid.store, 1, live1)!;
    expect(viewsOfDocument(original.store, 1)).toEqual([3]);
    expect(viewIndex(original.store, 3)).toBe(0);
    store = original.store;
    expect(removeView(store, 3, live1)).toBeNull();
    // com outro documento aberto, a última vista tira o documento
    const two = openDocumentView(store, live1, { zoom: 1 }, 9);

    const out = removeView(two, 9, live2)!;
    expect(out.live).toBe(live1);
    expect([...out.store.docOf.keys()]).toEqual([3]);
  });

  it('removeView da frente: vem a usada antes; do mesmo documento a sessão continua viva, de outro ela é guardada', () => {
    // doc 1: vistas 1 e 3 (a 3 na frente); doc 2 aberto antes de duplicar? ordem: 1, 2(doc 2), 3(doc 1)
    let store = openDocumentView(startViewStore<S, V>(1), live1, { zoom: 1 }, 2); // doc 2 na frente
    store = switchView(store, live2, { zoom: 1 }, 1).store; // doc 1 na frente
    store = duplicateView(store, { zoom: 1 }, 3); // vista 3 do doc 1 na frente; usadas: 2, 1, 3
    const sameDoc = removeView(store, 3, live1)!;
    // a usada antes da 3 é a 1 (do mesmo documento): a sessão continua viva
    expect(sameDoc.store.docs.current).toBe(1);
    expect(sameDoc.live).toBeNull();
    expect(sameDoc.sameDocument).toBe(true);
    // fecha a 1 e depois a 3 está na frente: com a 1 usada por último, a 2 vem
    const toOther = removeView(switchView(store, live1, { zoom: 1 }, 2).store, 2, live2);
    expect(toOther).not.toBeNull();
    // a 3 na frente, a vista usada antes dela é a 1; fecha a 1 de trás e depois a 3: vem a 2 (outro documento), a sessão do doc 1 some
    const behind = removeView(store, 1, live1)!;
    expect(behind.store.docs.current).toBe(3);
    const front = removeView(behind.store, 3, live1)!;
    expect(front.sameDocument).toBe(false);
    expect(front.live).toBe(live2);
    expect([...front.store.parked.keys()]).toEqual([]);
    // doc 1 com duas vistas e a da frente sai com a usada antes de OUTRO documento: a sessão fica guardada com from = a que sobra
    let s2 = openDocumentView(startViewStore<S, V>(1), live1, { zoom: 1 }, 2); // doc 2 (vista 2) na frente; usadas 1, 2
    s2 = duplicateView(s2, { zoom: 1 }, 3); // vista 3 do doc 2
    s2 = switchView(s2, live2, { zoom: 1 }, 1).store; // doc 1 na frente; usadas 2, 3, 1 (o 3 e o 2 são do doc 2)
    s2 = duplicateView(s2, { zoom: 1 }, 4); // vista 4 do doc 1; usadas 2, 3, 1, 4
    const out = removeView(s2, 4, live1)!; // a usada antes é a 1 (mesmo doc)
    expect(out.sameDocument).toBe(true);
    const out2 = removeView(out.store, 1, live1)!; // doc 1 sem vistas: o documento sai, vem a 3 (doc 2)
    expect(out2.sameDocument).toBe(false);
    expect(out2.live).toBe(live2);
    // a 4 na frente, fecha a vista 1 de trás e depois a 4 com a 3 antes: guardada? o doc 1 acabou, nada guardado
    const keep = removeView(duplicateView(s2, { zoom: 1 }, 5), 5, live1)!;
    expect(keep.sameDocument).toBe(true);
    expect(lastUsedView(keep.store, 1)).toBe(4);
    expect(lastUsedView(keep.store, 77)).toBeNull();
  });

  it('documentTabs: um id por documento na ordem de abertura da primeira vista; o da frente é o da vista da frente', () => {
    // doc 1 (vista 1), doc 2 (vista 2), vista 3 do doc 1 no fim e na frente
    let store = openDocumentView(startViewStore<S, V>(1), live1, { zoom: 1 }, 2);
    store = switchView(store, live2, { zoom: 1 }, 1).store;
    store = duplicateView(store, { zoom: 1 }, 3);
    const docs = documentTabs(store);
    expect(docs.tabs).toEqual([1, 2]);
    expect(docs.opened).toEqual([1, 2]);
    expect(docs.current).toBe(1);
    expect(docs.used.at(-1)).toBe(1);
    // com uma vista por documento é o store.docs
    const plain = openDocumentView(startViewStore<S, V>(1), live1, { zoom: 1 }, 2);
    expect(documentTabs(plain)).toEqual(plain.docs);
  });

  it('asksOnClose: só a última vista de um documento alterado pergunta', () => {
    const store = duplicateView(startViewStore<S, V>(1), { zoom: 1 }, 2);
    expect(asksOnClose(store, 2, true)).toBe(false);
    expect(asksOnClose(store, 1, true)).toBe(false);
    expect(asksOnClose(store, 2, false)).toBe(false);
    const single = startViewStore<S, V>(1);
    expect(asksOnClose(single, 1, true)).toBe(true);
    expect(asksOnClose(single, 1, false)).toBe(false);
  });

  it('removeDocumentViews tira todas as vistas, a da frente por último', () => {
    let store = openDocumentView(startViewStore<S, V>(1), live1, { zoom: 1 }, 2);
    store = duplicateView(store, { zoom: 1 }, 3); // doc 2: vistas 2 e 3, a 3 na frente
    const out = removeDocumentViews(store, 2, live2)!;
    expect([...out.store.docOf.keys()]).toEqual([1]);
    expect(out.store.docs.current).toBe(1);
    expect(out.live).toBe(live1);
    expect(out.sameDocument).toBe(false);
    // de trás: nada a aplicar
    const behind = removeDocumentViews(store, 1, live2)!;
    expect(behind.live).toBeNull();
    expect([...behind.store.docOf.keys()].sort()).toEqual([2, 3]);
    expect(behind.store.parked.size).toBe(0);
    // todas as abas: null
    expect(removeDocumentViews(startViewStore<S, V>(1), 1, live1)).toBeNull();
  });
});

// ---------- O contexto ----------

const RECT = ['rect', [20, 100, 120, 160], '#ff0000', '#000000'];
const RECT2 = ['rect', [220, 100, 320, 160], '#0000ff', '#000000'];

/** Um editor com um grupo no quadro 1 e 10 quadros; a seleção é a que `buildSymbolScene` deixa. */
function editorWithGroup(steps: unknown[][] = [RECT, ['selectall'], ['group'], ['insertFrames', 9, 1], ['frame', 1]]): DocumentEditorState {
  const scene = buildSymbolScene(steps);
  return {
    real: scene.doc,
    scenes: initialTrack(scene.doc, 1),
    sceneMemory: new Map(),
    symbolLevels: [],
    symbolMemory: new Map(),
    stage: { selection: scene.selection, subselection: null, pen: null, scope: null, layers: scene.layers, parked: [], frame: 0, cells: null },
  };
}

function editing(e: DocumentEditorState): DocumentEditorState {
  const doc = e.real;
  const entered = enterScope(doc, null, { layer: 0, frame: 0 }, 0, null)!;
  return { ...e, real: entered.doc, stage: { ...e.stage, scope: entered.scope, selection: entered.selection } };
}

describe('adoptViewContext', () => {
  it('adoptViewContext: mesmo contexto e outro quadro segue a seleção no mesmo keyframe; noutro keyframe a solta é fundida e sai', () => {
    const base = editorWithGroup();
    // grupo selecionado no quadro 1 (keyframe de 10 quadros): o quadro 5 é o mesmo keyframe
    const withSel: DocumentEditorState = { ...base, stage: { ...base.stage, selection: base.stage.selection } };
    const ctx = { ...viewContextOf(withSel), frame: 4 };
    const out = adoptViewContext(withSel, ctx);
    expect(out.stage.frame).toBe(4);
    expect(withSel.stage.selection).not.toBeNull();
    expect(out.stage.selection?.frame).toBe(4);
    expect(out.stage.layers).toBe(withSel.stage.layers);
    expect(out.stage.cells).toBe(withSel.stage.cells);
    // o quadro é limitado ao fim da linha do tempo
    expect(adoptViewContext(withSel, { ...ctx, frame: 99 }).stage.frame).toBe(clampCursor(withSel.real.timelines[0]!, 99));
    // mesmo contexto e mesmo quadro: o mesmo editor
    expect(adoptViewContext(withSel, viewContextOf(withSel))).toBe(withSel);
    // outro keyframe: a seleção sai
    const two = editorWithGroup([RECT, ['selectall'], ['group'], ['insertFrames', 4, 1], ['keyframe', 6], RECT2, ['frame', 1]]);
    const away = adoptViewContext(two, { ...viewContextOf(two), frame: 5 });
    expect(away.stage.frame).toBe(5);
    expect(away.stage.selection).toBeNull();
  });

  it('adoptViewContext: da edição de um grupo para a cena seleciona o grupo; de volta, o mesmo EditScope e a seleção lembrada', () => {
    const scene = editorWithGroup();
    const inGroup = editing(scene);
    const groupCtx = viewContextOf(inGroup);
    expect(groupCtx.scope).not.toBeNull();
    // para a cena (contexto sem scope): sai do grupo, que fica selecionado
    const outCtx = viewContextOf(scene);
    const out = adoptViewContext(inGroup, outCtx);
    expect(out.stage.scope).toBeNull();
    expect(out.stage.selection).not.toBeNull();
    // de volta: o scope é o MESMO objeto do contexto guardado
    const back = adoptViewContext(out, groupCtx);
    expect(back.stage.scope).toBe(groupCtx.scope);
    // identidade preservada quando o contexto é o mesmo
    expect(sameViewContext(viewContextOf(back), groupCtx)).toBe(true);
  });

  it('adoptViewContext: caminho que não existe mais para no nível de fora', () => {
    const scene = editorWithGroup();
    const inGroup = editing(scene);
    const ghost = { ...viewContextOf(inGroup), scope: { ...inGroup.stage.scope!, levels: [{ index: 7, createdEmpty: false }] } };
    const out = adoptViewContext(scene, ghost);
    expect(out.stage.scope).toBeNull();
  });

  it('adoptViewContext: outra cena pela memória; símbolo reaberto com a mesma entrada', () => {
    const symbols = buildSymbolScene([RECT, ['selectrect', [10, 90, 130, 170]], ['symbol', 'graphic', '', 'top left']]);
    const base: DocumentEditorState = {
      real: symbols.doc,
      scenes: initialTrack(symbols.doc, 1),
      sceneMemory: new Map(),
      symbolLevels: [],
      symbolMemory: new Map(),
      stage: { selection: null, subselection: null, pen: null, scope: null, layers: symbols.layers, parked: [], frame: 0, cells: null },
    };
    const session = { root: symbols.doc, levels: [], memory: new Map(), state: { ...base.stage, doc: symbols.doc } };
    const symbolId = symbols.doc.library![0]!.id;
    const entered = enterSymbolIsolated(session, symbolId, 5)!;
    const { doc: _d, ...stage } = entered.state;
    const inSymbol: DocumentEditorState = { ...base, real: entered.root, symbolLevels: entered.levels, symbolMemory: entered.memory, stage };
    const symCtx = viewContextOf(inSymbol);
    // da cena para o símbolo: entra com a MESMA entrada
    const down = adoptViewContext(base, symCtx);
    expect(down.symbolLevels).toHaveLength(1);
    expect(down.symbolLevels[0]!.entry).toBe(5);
    expect(down.symbolLevels[0]!.symbolId).toBe(symbolId);
    // do símbolo para a cena: sai
    const up = adoptViewContext(inSymbol, viewContextOf(base));
    expect(up.symbolLevels).toHaveLength(0);
    expect(symbolView(up.real, up.symbolLevels)).toBe(up.real);
    // símbolo apagado: encerra a descida na cena
    const gone = adoptViewContext(base, { ...symCtx, symbolLevels: [{ ...symCtx.symbolLevels[0]!, symbolId: 'nao-existe' }] });
    expect(gone.symbolLevels).toHaveLength(0);
    // cena que não existe: a atual
    const other = adoptViewContext(base, { ...viewContextOf(base), sceneId: 999, frame: 0 });
    expect(other.scenes.current).toBe(0);
    // uma cena a mais: o contexto da cena 2 com a edição de agora na 1 sai da edição e fica na atual (a troca de cena é do App)
    const two = insertScene(base.real, base.scenes, 50)!;
    const multi: DocumentEditorState = { ...base, real: two.doc, scenes: two.track };
    expect(adoptViewContext(multi, { ...viewContextOf(multi), sceneId: 1 }).scenes.ids).toEqual(multi.scenes.ids);
  });

  it('adoptViewContext e duplicateViewEditor terminam a Pen e a Subselection', () => {
    const scene = editorWithGroup();
    const pen = { ...scene, stage: { ...scene.stage, pen: { points: [] } as never, subselection: { paths: [] } as never } };
    const a = adoptViewContext(pen, viewContextOf(pen));
    expect(a.stage.pen).toBeNull();
    expect(a.stage.subselection).toBeNull();
    const b = duplicateViewEditor(pen);
    expect(b.stage.pen).toBeNull();
    expect(b.stage.subselection).toBeNull();
    expect(adoptViewContext(scene, viewContextOf(scene))).toBe(scene);
  });

  it('duplicateViewEditor: na cena, no mesmo quadro, o grupo editado selecionado; a solta na cena continua solta', () => {
    const scene = editorWithGroup();
    const inGroup = editing(scene);
    const out = duplicateViewEditor(inGroup);
    expect(out.stage.scope).toBeNull();
    expect(out.stage.frame).toBe(inGroup.stage.frame);
    expect(out.stage.selection).not.toBeNull();
    expect(frameContentAt(out.real, 0, 0)!.elements).toHaveLength(1);
    // na cena sem edição o editor é o mesmo (a seleção, também a levantada, fica como está)
    expect(duplicateViewEditor(scene)).toBe(scene);
  });
});

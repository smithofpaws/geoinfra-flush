// Timeline do original: árvore de pastas, contadores, Insert e Delete, seleção de linhas, renomear, arrastar, colunas, menu de
// contexto, contorno, avisos de desenho, seleção guardada da camada travada ou escondida e Layer Properties. As regras vêm de
//;
import { frameOutlineColor } from './layers';
import { setKeyframeTween } from './tweenFrames';
import { buildSymbolScene } from './symbolScenario';
import { describe, expect, it } from 'vitest';
import { screenTimeline, switchScreen } from './screenTree';
import { FACTORY_DOCUMENT_DEFAULTS } from './document';
import { insertScreen, newPresentation } from './screenEdit';
import { OUTLINE_COLORS, blankKeyframe, createDocument, createLayer, frameContentAt, setFrameContent, setLayerShape, timelineFrameCount, type Doc, type Layer, type Timeline } from './document';
import type { EditScope } from './editInPlace';
import { frameSelectionOf, groupsOnly, placeFrameSelection } from './group';
import type { PlacedPen } from './pen';
import {
  BLOCKED_CURSORS,
  DRAW_ALERT_TOOLS,
  LAYER_MENU,
  applyLayerProperties,
  applyTimelineEdit,
  checkLayerTree,
  columnOn,
  deleteLayers,
  deleteNeedsConfirm,
  descendants,
  dropIndicator,
  insertGuideRow,
  insertLayer,
  insertLayerBelow,
  isFolder,
  groupLinkBelow,
  guideOf,
  isMotionGuide,
  keepCounters,
  layerBlocksDrawing,
  layerCounters,
  layerDepth,
  layerDrop,
  layerMenuChecked,
  layerMenuEnabled,
  layerPropertiesOf,
  layersAfterRestore,
  layerTypeOptions,
  maskAbove,
  maskLinkBelow,
  maskOf,
  moveLayers,
  outlineDrawColor,
  pressSelected,
  propertiesNeedConfirm,
  renameLayer,
  sameLayerStructure,
  scopeAfterRestore,
  selectLayerContent,
  selectLayers,
  setAllFoldersExpanded,
  setColumn,
  setFolderExpanded,
  setOthersOn,
  showAllLayers,
  singleLayer,
  toggleColumn,
  toggleColumnHeader,
  visibleRows,
  withTimeline,
  type LayerSelection,
  type LayerStageState,
  type ParkedSelection,
} from './layers';
import { commitSelection, lift, moveSelection, noParts, partsAt, selectAll, type PlacedSelection } from './selection';
import { rectangleShape } from './shape';
import type { PlacedSubselection } from './subselection';

// ---- Montagem ----

/** Uma linha de teste: o id é o nome, então o pai se escreve pelo nome. */
const row = (name: string, o: Partial<Layer> = {}): Layer => ({ ...createLayer(1), id: name, name, ...o });
const folder = (name: string, o: Partial<Layer> = {}): Layer => row(name, { layerType: 'folder', keyframes: [], ...o });
const tl = (...layers: Layer[]): Timeline => ({ name: 'Scene 1', layers });
/** "Nome" + "/" se pasta + "<pai": a lista como a Timeline a mostra. */
const show = (t: Timeline) => t.layers.map((l) => `${l.name}${isFolder(l) ? '/' : ''}${l.parentId ? `<${l.parentId}` : ''}`);
const sel = (current: number, ...others: number[]): LayerSelection => ({ current, selected: [...new Set([current, ...others])].sort((a, b) => a - b) });

/** [Folder 1/, Layer 2<Folder 1, Layer 1<Folder 1, Layer 3]: a. */
const dropScene = (): Timeline => tl(folder('Folder 1'), row('Layer 2', { parentId: 'Folder 1' }), row('Layer 1', { parentId: 'Folder 1' }), row('Layer 3'));

describe('árvore de pastas', () => {
  const t = tl(folder('F1'), row('A', { parentId: 'F1' }), folder('F2', { parentId: 'F1', expanded: false }), row('B', { parentId: 'F2' }), row('C', { parentId: 'F2' }), row('D'));

  it('descendants, layerDepth e visibleRows: o bloco logo abaixo da pasta, o recuo por nível e as linhas que a Timeline mostra', () => {
    expect(descendants(t, 0)).toEqual([1, 2, 3, 4]);
    expect(descendants(t, 2)).toEqual([3, 4]);
    expect(descendants(t, 1)).toEqual([]);
    expect(descendants(t, 5)).toEqual([]);
    expect([0, 1, 2, 3, 5].map((i) => layerDepth(t, i))).toEqual([0, 1, 1, 2, 0]);
    // F2 fechada esconde B e C.
    expect(visibleRows(t)).toEqual([0, 1, 2, 5]);
    expect(visibleRows({ ...t, layers: t.layers.map((l, i) => (i === 0 ? { ...l, expanded: false } : l)) })).toEqual([0, 5]);
  });

  it('checkLayerTree: árvore válida dá null; id repetido, pai que não é pasta acima, bloco quebrado e pasta com keyframes dão o erro', () => {
    expect(checkLayerTree(t.layers)).toBeNull();
    expect(checkLayerTree([row('A'), row('A')])).toMatch(/^\[1\] has the same id as \[0\]/);
    // O pai tem de ser uma pasta, e vir antes.
    expect(checkLayerTree([row('A', { parentId: 'B' }), row('B')])).toMatch(/^\[0\]\.parent/);
    expect(checkLayerTree([row('P'), row('A', { parentId: 'P' })])).toMatch(/^\[1\]\.parent/);
    // As filhas ficam em bloco: uma linha de fora entre a pasta e a filha quebra a árvore.
    expect(checkLayerTree([folder('F'), row('X'), row('A', { parentId: 'F' })])).toMatch(/^\[2\]\.parent/);
    expect(checkLayerTree([folder('F', { keyframes: [blankKeyframe(0)] })])).toMatch(/^\[0\]\.keyframes/);
    expect(checkLayerTree([])).toBeNull();
  });

  it('withTimeline troca a linha do tempo 0 e sameLayerStructure compara ids, pais e tipos', () => {
    const doc = createDocument();
    const next = withTimeline(doc, t);
    expect(next.timelines[0]).toBe(t);
    expect(next.width).toBe(doc.width);
    expect(sameLayerStructure(t, { ...t, layers: t.layers.map((l) => ({ ...l, visible: false })) })).toBe(true);
    expect(sameLayerStructure(t, { ...t, layers: [...t.layers].reverse() })).toBe(false);
    expect(sameLayerStructure(t, { ...t, layers: t.layers.slice(1) })).toBe(false);
    expect(sameLayerStructure(t, { ...t, layers: t.layers.map((l, i) => (i === 1 ? { ...l, parentId: null } : l)) })).toBe(false);
    expect(sameLayerStructure(t, { ...t, layers: t.layers.map((l, i) => (i === 1 ? { ...l, layerType: 'folder' as const, keyframes: [] } : l)) })).toBe(false);
    // Abrir ou fechar uma pasta também conta (o clique no triângulo seleciona a pasta, e o Desfazer devolve a seleção de antes).
    expect(sameLayerStructure(t, { ...t, layers: t.layers.map((l, i) => (i === 0 ? { ...l, expanded: false } : l)) })).toBe(false);
  });
});

describe('insertLayerBelow', () => {
  it('insertLayerBelow: logo abaixo da linha, no nível dela, acima de uma pasta seguinte, nome e cor pelos contadores que sobem', () => {
    const t = tl(row('Layer 3'), row('Layer 2'), row('Layer 1'));
    const a = insertLayerBelow(t, 1, [blankKeyframe(0, 3)]);
    expect(a.index).toBe(2);
    expect(a.timeline.layers.map((l) => l.name)).toEqual(['Layer 3', 'Layer 2', 'Layer 4', 'Layer 1']);
    expect(a.timeline.layers[2]!.keyframes).toEqual([blankKeyframe(0, 3)]);
    expect(a.timeline.layers[2]!.outlineColor).toBe(OUTLINE_COLORS[3]);
    expect(a.timeline.counters).toEqual({ layers: 4, folders: 0, created: 4 });
    // Seguidas: os contadores sobem.
    const b = insertLayerBelow(a.timeline, a.index, []);
    expect(b.timeline.layers.map((l) => l.name)).toEqual(['Layer 3', 'Layer 2', 'Layer 4', 'Layer 5', 'Layer 1']);
    // Dentro de pasta, na pasta; a linha seguinte sendo uma pasta, a nova fica acima dela, fora.
    const inside = tl(folder('F1'), row('A', { parentId: 'F1' }), folder('F2'), row('B', { parentId: 'F2' }));
    const c = insertLayerBelow(inside, 1, []);
    expect(show(c.timeline)).toEqual(['F1/', 'A<F1', 'Layer 3<F1', 'F2/', 'B<F2']);
    const outside = tl(row('X'), folder('F2'), row('B', { parentId: 'F2' }));
    expect(show(insertLayerBelow(outside, 0, []).timeline)).toEqual(['X', 'Layer 3', 'F2/', 'B<F2']);
    // Fora da lista: no fim; não mexe na seleção nem muta o que recebeu.
    expect(insertLayerBelow(t, 9, []).index).toBe(3);
    expect(t.layers).toHaveLength(3);
    expect(a.timeline.layers[0]).toBe(t.layers[0]);
  });

  it('insertLayerBelow com nome gasta o contador de camadas e a cor (opaco.png, Sym B e Sym A gastam 2, 3 e 4)', () => {
    const t = tl(row('Layer 1'));
    const a = insertLayerBelow(t, 0, [blankKeyframe(0, 3)], 'opaco.png');
    const b = insertLayerBelow(a.timeline, a.index, [], 'Sym B');
    const c = insertLayerBelow(b.timeline, b.index, []);
    expect(c.timeline.layers.map((l) => l.name)).toEqual(['Layer 1', 'opaco.png', 'Sym B', 'Layer 4']);
    expect(c.timeline.layers.map((l) => l.outlineColor).slice(1)).toEqual([OUTLINE_COLORS[1], OUTLINE_COLORS[2], OUTLINE_COLORS[3]]);
    expect(c.timeline.counters).toEqual({ layers: 4, folders: 0, created: 4 });
  });
});

describe('Insert Layer, Insert Layer Folder e Delete Layer', () => {
  it('insertLayer: acima da atual, no mesmo nível, nome e cor dos contadores, só ela selecionada', () => {
    const t = tl(row('Layer 3'), row('Layer 2'), row('Layer 1'));
    const first = insertLayer(t, singleLayer(1), 'normal');
    expect(first.timeline.layers.map((l) => l.name)).toEqual(['Layer 3', 'Layer 4', 'Layer 2', 'Layer 1']);
    expect(first.layers).toEqual(singleLayer(1));
    const added = first.timeline.layers[1]!;
    // 4ª linha criada: OUTLINE_COLORS[3]; visível, destravada, sem contorno, 100%, um keyframe vazio.
    expect(added).toMatchObject({ layerType: 'normal', parentId: null, expanded: true, height: 100, visible: true, locked: false, outline: false, outlineColor: OUTLINE_COLORS[3] });
    expect(added.keyframes).toEqual([blankKeyframe(0, 1)]);
    expect(first.timeline.counters).toEqual({ layers: 4, folders: 0, created: 4 });
    // Várias selecionadas: segue só a atual (a do último clique).
    const many = insertLayer(t, sel(2, 0), 'normal');
    expect(many.timeline.layers.map((l) => l.name)).toEqual(['Layer 3', 'Layer 2', 'Layer 4', 'Layer 1']);
    expect(many.layers).toEqual(singleLayer(2));
    // Não muta o que recebeu e reaproveita as camadas que não mudam.
    expect(t.layers).toHaveLength(3);
    expect(first.timeline.layers[0]).toBe(t.layers[0]);
    // O keyframe novo ocupa todos os quadros da linha do tempo.
    const long = tl({ ...row('Layer 1'), keyframes: [blankKeyframe(0, 24)] });
    expect(timelineFrameCount(long)).toBe(24);
    expect(insertLayer(long, singleLayer(0), 'normal').timeline.layers[0]!.keyframes).toEqual([blankKeyframe(0, 24)]);
  });

  it('insertLayer com pasta atual (aberta ou fechada) fica acima dela, fora; com a atual dentro de pasta, dentro; pasta nova aberta, vazia e sem quadros', () => {
    const open = tl(folder('Folder 1'), row('Layer 2', { parentId: 'Folder 1' }), row('Layer 1'));
    const above = insertLayer(open, singleLayer(0), 'normal');
    expect(show(above.timeline)).toEqual(['Layer 3', 'Folder 1/', 'Layer 2<Folder 1', 'Layer 1']);
    expect(above.layers).toEqual(singleLayer(0));
    const closed = tl(folder('Folder 1', { expanded: false }), row('Layer 2', { parentId: 'Folder 1' }), row('Layer 1'));
    expect(show(insertLayer(closed, sel(0, 1), 'normal').timeline)).toEqual(['Layer 3', 'Folder 1/', 'Layer 2<Folder 1', 'Layer 1']);
    // Dentro da pasta: na mesma pasta, acima da atual.
    const inside = insertLayer(open, singleLayer(1), 'normal');
    expect(show(inside.timeline)).toEqual(['Folder 1/', 'Layer 3<Folder 1', 'Layer 2<Folder 1', 'Layer 1']);
    expect(inside.layers).toEqual(singleLayer(1));
    // A pasta: vazia, aberta, sem quadros; "Folder N" com contador próprio; pasta dentro de pasta com a atual dentro dela.
    const nested = insertLayer(open, singleLayer(1), 'folder')!;
    expect(show(nested.timeline)).toEqual(['Folder 1/', 'Folder 2/<Folder 1', 'Layer 2<Folder 1', 'Layer 1']);
    expect(nested.timeline.layers[1]).toMatchObject({ layerType: 'folder', expanded: true, keyframes: [], visible: true, locked: false, outline: false });
    expect(nested.timeline.counters).toEqual({ layers: 2, folders: 2, created: 4 });
    expect(checkLayerTree(nested.timeline.layers)).toBeNull();
    // Com a pasta atual a pasta nova fica ao lado dela, acima.
    expect(show(insertLayer(open, singleLayer(0), 'folder')!.timeline)).toEqual(['Folder 2/', 'Folder 1/', 'Layer 2<Folder 1', 'Layer 1']);
    // Pasta fechada como atual: acima dela, fora, também para a pasta.
    expect(show(insertLayer(closed, singleLayer(0), 'folder')!.timeline)).toEqual(['Folder 2/', 'Folder 1/', 'Layer 2<Folder 1', 'Layer 1']);
  });

  it('insertLayer: o id novo é único (layer-<criadas>, pulando os que já existem) e a cor segue o ciclo de 8', () => {
    const t = tl(row('layer-2'), row('layer-3'), row('Layer 1', { id: 'layer-1' }));
    const added = insertLayer(t, singleLayer(0), 'normal').timeline.layers[0]!;
    // 4ª criada: layer-4 está livre.
    expect(added.id).toBe('layer-4');
    const busy = tl(row('layer-4'), row('layer-5'), row('Layer 1', { id: 'layer-1' }));
    expect(insertLayer(busy, singleLayer(0), 'normal').timeline.layers[0]!.id).toBe('layer-6');
    // O 9º elemento volta à 1ª cor.
    let cur = tl(row('Layer 1', { id: 'layer-1' }));
    let layers = singleLayer(0);
    for (let k = 0; k < 8; k++) ({ timeline: cur, layers } = insertLayer(cur, layers, 'normal'));
    expect(cur.layers.map((l) => l.outlineColor).slice(0, 8)).toEqual(Array.from({ length: 8 }, (_, i) => OUTLINE_COLORS[(8 - i) % 8]));
    expect(cur.layers[0]!.name).toBe('Layer 9');
    expect(cur.layers[0]!.outlineColor).toBe(OUTLINE_COLORS[0]);
  });

  it('layerCounters deriva de nomes e quantidade; keepCounters fica com o máximo', () => {
    const t = tl(folder('Folder 3'), row('Layer 5', { parentId: 'Folder 3' }), row('Layer 1'), row('Outra'));
    // Camadas: 3 comuns, maior N = 5; pastas: 1, maior N = 3; 4 linhas criadas.
    expect(layerCounters(t)).toEqual({ layers: 5, folders: 3, created: 4 });
    expect(layerCounters(tl(row('Layer 1'), row('Layer 2'), row('Layer 3')))).toEqual({ layers: 3, folders: 0, created: 3 });
    // Quantidade maior que o maior N.
    expect(layerCounters(tl(row('a'), row('b'), row('Layer 1')))).toEqual({ layers: 3, folders: 0, created: 3 });
    // Com `counters` valem eles.
    expect(layerCounters({ ...t, counters: { layers: 9, folders: 8, created: 7 } })).toEqual({ layers: 9, folders: 8, created: 7 });

    const doc = (timeline: Timeline): Doc => ({ ...createDocument(), timelines: [timeline] });
    const present = doc({ ...tl(row('Layer 1'), row('Layer 2'), row('Layer 3')), counters: { layers: 5, folders: 2, created: 7 } });
    // Desfazer não devolve números: o restaurado (sem contadores) fica com os de agora.
    const restored = doc(tl(row('Layer 1'), row('Layer 2')));
    expect(keepCounters(present, restored).timelines[0]!.counters).toEqual({ layers: 5, folders: 2, created: 7 });
    // Máximo campo a campo.
    const mixed = doc({ ...tl(row('Layer 1')), counters: { layers: 9, folders: 0, created: 3 } });
    expect(keepCounters(present, mixed).timelines[0]!.counters).toEqual({ layers: 9, folders: 2, created: 7 });
    // Nada a mudar: o mesmo objeto.
    const same = doc(tl(row('Layer 1')));
    expect(keepCounters(same, same)).toBe(same);
    // Restaurar uma lista maior que a de agora não precisa de contadores novos.
    const bigger = doc(tl(row('Layer 1'), row('Layer 2')));
    expect(keepCounters(same, bigger)).toBe(bigger);
    // E uma lista menor que a de agora (o Insert desfeito) guarda os números de agora.
    expect(keepCounters(bigger, same).timelines[0]!.counters).toEqual({ layers: 2, folders: 0, created: 2 });

    // Os símbolos (pelo id) também mantêm os números de agora (depois do Ctrl+Z, Layer 6 e 7).
    const sym = (id: string, timeline: Timeline) => ({ id, name: id, symbolType: 'graphic' as const, timeline });
    const withSyms = (lib: ReturnType<typeof sym>[]): Doc => ({ ...createDocument(), library: lib });
    const nowSym = withSyms([sym('a', { ...tl(row('Layer 1'), row('Layer 2'), row('Layer 3')), counters: { layers: 7, folders: 0, created: 7 } }), sym('b', tl(row('Layer 1')))]);
    const backSym = withSyms([sym('a', tl(row('Layer 1'))), sym('b', tl(row('Layer 1'))), sym('c', tl(row('Layer 1')))]);
    const kept = keepCounters(nowSym, backSym);
    expect(kept.library![0]!.timeline.counters).toEqual({ layers: 7, folders: 0, created: 7 });
    // O símbolo sem mudança é o mesmo objeto (os memos por Library não se perdem); o que só existe de um lado não muda.
    expect(kept.library![1]).toBe(backSym.library![1]);
    expect(kept.library![2]).toBe(backSym.library![2]);
    expect(keepCounters(backSym, backSym)).toBe(backSym);
  });

  it('deleteLayers: selecionadas e filhas de pasta; atual no mesmo índice ou a de cima; null que esvaziaria a lista', () => {
    const t = tl(folder('F'), row('A', { parentId: 'F' }), row('B', { parentId: 'F' }), row('C'), row('D'));
    // A pasta leva as filhas; a atual é a linha que ficou no índice dela.
    const folderGone = deleteLayers(t, singleLayer(0))!;
    expect(show(folderGone.timeline)).toEqual(['C', 'D']);
    expect(folderGone.layers).toEqual(singleLayer(0));
    // Camada do meio: a de baixo vira a atual (mesmo índice).
    const middle = deleteLayers(t, singleLayer(3))!;
    expect(show(middle.timeline)).toEqual(['F/', 'A<F', 'B<F', 'D']);
    expect(middle.layers).toEqual(singleLayer(3));
    // A última: a de cima.
    const last = deleteLayers(t, singleLayer(4))!;
    expect(show(last.timeline)).toEqual(['F/', 'A<F', 'B<F', 'C']);
    expect(last.layers).toEqual(singleLayer(3));
    // Última filha: o índice cai numa linha de fora; primeira filha: a filha seguinte.
    expect(deleteLayers(t, singleLayer(2))!.layers).toEqual(singleLayer(2));
    expect(show(deleteLayers(t, singleLayer(2))!.timeline)).toEqual(['F/', 'A<F', 'C', 'D']);
    expect(show(deleteLayers(t, singleLayer(1))!.timeline)).toEqual(['F/', 'B<F', 'C', 'D']);
    expect(deleteLayers(t, singleLayer(1))!.layers).toEqual(singleLayer(1));
    // Várias selecionadas: todas, num só comando.
    const many = deleteLayers(t, sel(4, 3, 1))!;
    expect(show(many.timeline)).toEqual(['F/', 'B<F']);
    expect(many.layers).toEqual(singleLayer(1));
    // Pasta fechada com as filhas selecionadas: nada duplicado.
    expect(show(deleteLayers(t, sel(0, 1, 2))!.timeline)).toEqual(['C', 'D']);
    // Esvaziaria a lista: todas selecionadas, ou uma camada só.
    expect(deleteLayers(t, sel(0, 1, 2, 3, 4))).toBeNull();
    expect(deleteLayers(tl(row('Layer 1')), singleLayer(0))).toBeNull();
    // A lista pode ficar só com pastas.
    expect(show(deleteLayers(tl(folder('F'), row('A')), singleLayer(1))!.timeline)).toEqual(['F/']);
    // Não muta e reaproveita as camadas que ficam.
    expect(t.layers).toHaveLength(5);
    expect(middle.timeline.layers[0]).toBe(t.layers[0]);
    // Os contadores não mexem (só o Insert os sobe).
    expect(middle.timeline.counters).toBeUndefined();
  });

  it('deleteNeedsConfirm só com pasta que tem filhas', () => {
    const t = tl(folder('Vazia'), folder('F'), row('A', { parentId: 'F' }), row('B'));
    expect(deleteNeedsConfirm(t, singleLayer(0))).toBe(false);
    expect(deleteNeedsConfirm(t, singleLayer(1))).toBe(true);
    expect(deleteNeedsConfirm(t, singleLayer(2))).toBe(false);
    expect(deleteNeedsConfirm(t, singleLayer(3))).toBe(false);
    // Uma pasta com filhas entre as selecionadas basta.
    expect(deleteNeedsConfirm(t, sel(3, 1))).toBe(true);
    // A pasta fechada selecionada com as filhas também pede.
    expect(deleteNeedsConfirm(t, sel(1, 2))).toBe(true);
  });
});

describe('Selecionar, renomear e reordenar', () => {
  const t = tl(folder('F', { expanded: false }), row('A', { parentId: 'F' }), row('B', { parentId: 'F' }), row('C'), row('D'), row('E'));

  it('selectLayers: clique, Shift (faixa visível), Ctrl (soma e tira); pasta fechada leva as filhas', () => {
    expect(selectLayers(t, singleLayer(4), 3, 'none')).toEqual(singleLayer(3));
    // Pasta fechada: ela e as filhas, com a pasta atual.
    expect(selectLayers(t, singleLayer(4), 0, 'none')).toEqual(sel(0, 1, 2));
    // Shift: a faixa das linhas visíveis entre a atual e a clicada (a clicada vira a atual).
    expect(selectLayers(t, singleLayer(5), 3, 'shift')).toEqual(sel(3, 4, 5));
    expect(selectLayers(t, singleLayer(3), 5, 'shift')).toEqual(sel(5, 3, 4));
    // A faixa que passa pela pasta fechada leva as filhas escondidas.
    expect(selectLayers(t, singleLayer(3), 0, 'shift')).toEqual(sel(0, 1, 2, 3));
    expect(selectLayers(t, singleLayer(0), 4, 'shift')).toEqual(sel(4, 0, 1, 2, 3));
    // Ctrl soma (e a clicada vira a atual)...
    expect(selectLayers(t, singleLayer(3), 5, 'ctrl')).toEqual(sel(5, 3));
    expect(selectLayers(t, sel(5, 3), 0, 'ctrl')).toEqual(sel(0, 1, 2, 3, 5));
    // ...ou tira, se já estava e não é a única; a atual passa a ser a de cima das que ficam.
    expect(selectLayers(t, sel(5, 3, 4), 5, 'ctrl')).toEqual(sel(3, 4));
    expect(selectLayers(t, sel(5, 3, 4), 4, 'ctrl')).toEqual(sel(3, 5));
    expect(selectLayers(t, singleLayer(3), 3, 'ctrl')).toEqual(singleLayer(3));
    expect(selectLayers(t, sel(0, 1, 2, 3), 0, 'ctrl')).toEqual(singleLayer(3));
  });

  it('pressSelected: o aperto numa linha selecionada entre várias a faz atual e a seleção fica; fora dela, seleciona só ela', () => {
    // o Ctrl+Z devolve as duas, com a arrastada atual.
    expect(pressSelected(t, sel(5, 3), 3)).toEqual(sel(3, 5));
    expect(pressSelected(t, sel(3, 5), 5)).toEqual(sel(5, 3));
    expect(pressSelected(t, sel(3, 5), 4)).toEqual(singleLayer(4));
    expect(pressSelected(t, singleLayer(3), 3)).toEqual(singleLayer(3));
    // Fora da seleção, a pasta fechada leva as filhas, como o clique.
    expect(pressSelected(t, sel(3, 5), 0)).toEqual(sel(0, 1, 2));
  });

  it('renameLayer aceita vazio e devolve null sem mudança', () => {
    const renamed = renameLayer(t, 3, 'Fundo')!;
    expect(renamed.layers[3]!.name).toBe('Fundo');
    expect(renamed.layers[4]).toBe(t.layers[4]);
    expect(t.layers[3]!.name).toBe('C');
    expect(renameLayer(t, 3, '')!.layers[3]!.name).toBe('');
    expect(renameLayer(t, 3, 'C')).toBeNull();
    expect(renameLayer(t, 99, 'x')).toBeNull();
  });

  it('layerDrop e dropIndicator: lacunas de linha comum, de pasta aberta e fechada, vazio embaixo', () => {
    // [Folder 1 (aberta), Layer 2, Layer 1 (filhas), Layer 3].
    const d = dropScene();
    expect(layerDrop(d, 'below')).toEqual({ kind: 'end' });
    // t2: metade de baixo da última linha, fora de pasta.
    expect(layerDrop(d, { row: 3, fraction: 0.78 })).toEqual({ kind: 'after', layer: 3 });
    // t3: parte de cima da linha seguinte à última filha = logo abaixo da última filha (dentro da pasta).
    expect(layerDrop(d, { row: 3, fraction: 0.11 })).toEqual({ kind: 'after', layer: 2 });
    // t4: parte de cima da primeira linha.
    expect(layerDrop(d, { row: 0, fraction: 0.06 })).toEqual({ kind: 'start' });
    // t5: meio da primeira filha, vindo de baixo: dentro da pasta, como a primeira.
    expect(layerDrop(d, { row: 1, fraction: 0.44 })).toEqual({ kind: 'into', folder: 0 });
    // t6: metade de baixo da última filha: depois dela, na pasta.
    expect(layerDrop(d, { row: 2, fraction: 0.78 })).toEqual({ kind: 'after', layer: 2 });
    // o meio da linha da pasta põe dentro dela.
    expect(layerDrop(d, { row: 0, fraction: 0.56 })).toEqual({ kind: 'into', folder: 0 });
    expect(layerDrop(d, { row: 0, fraction: 0.24 })).toEqual({ kind: 'start' });
    expect(layerDrop(d, { row: 0, fraction: 0.25 })).toEqual({ kind: 'into', folder: 0 });
    // Linha comum: < 0,5 a lacuna de cima; senão a de baixo.
    expect(layerDrop(d, { row: 2, fraction: 0.49 })).toEqual({ kind: 'after', layer: 1 });
    expect(layerDrop(d, { row: 2, fraction: 0.5 })).toEqual({ kind: 'after', layer: 2 });
    // [Layer 3, Folder 1 (fechada, com Layer 1), Layer 2].
    const c = tl(row('Layer 3'), folder('Folder 1', { expanded: false }), row('Layer 1', { parentId: 'Folder 1' }), row('Layer 2'));
    expect(layerDrop(c, { row: 1, fraction: 0.44 })).toEqual({ kind: 'into', folder: 1 });
    expect(layerDrop(c, { row: 1, fraction: 0.78 })).toEqual({ kind: 'into', folder: 1 });
    // t3: parte de cima da linha logo abaixo da pasta fechada: depois dela e das filhas escondidas.
    expect(layerDrop(c, { row: 2, fraction: 0.06 })).toEqual({ kind: 'after', layer: 1 });
    expect(layerDrop(c, { row: 1, fraction: 0.1 })).toEqual({ kind: 'after', layer: 0 });

    // A linha preta: em cima da linha visível `row` (visíveis + 1 = embaixo de tudo), com o recuo do nível.
    expect(dropIndicator(d, { kind: 'start' })).toEqual({ row: 0, depth: 0 });
    expect(dropIndicator(d, { kind: 'end' })).toEqual({ row: 4, depth: 0 });
    expect(dropIndicator(d, { kind: 'into', folder: 0 })).toEqual({ row: 1, depth: 1 });
    // Depois da última filha: embaixo dela, recuada no nível das filhas (o caso "não muda nada" do original).
    expect(dropIndicator(d, { kind: 'after', layer: 2 })).toEqual({ row: 3, depth: 1 });
    expect(dropIndicator(d, { kind: 'after', layer: 3 })).toEqual({ row: 4, depth: 0 });
    // Pasta fechada: depois dela e das filhas escondidas, a linha vai logo abaixo da pasta.
    expect(dropIndicator(c, { kind: 'after', layer: 1 })).toEqual({ row: 2, depth: 0 });
    expect(dropIndicator(c, { kind: 'into', folder: 1 })).toEqual({ row: 2, depth: 1 });
  });

  it('moveLayers: pasta com as filhas, várias na ordem, pasta em pasta, para dentro de si e sem mudança devolvem null', () => {
    const d = dropScene();
    // t7: a pasta aberta vai para o fim e leva as filhas; fica atual só ela (aberta).
    const wholeFolder = moveLayers(d, singleLayer(0), 0, { kind: 'end' })!;
    expect(show(wholeFolder.timeline)).toEqual(['Layer 3', 'Folder 1/', 'Layer 2<Folder 1', 'Layer 1<Folder 1']);
    expect(wholeFolder.layers).toEqual(singleLayer(1));
    // t4: para o topo da lista.
    expect(show(moveLayers(d, singleLayer(3), 3, { kind: 'start' })!.timeline)).toEqual(['Layer 3', 'Folder 1/', 'Layer 2<Folder 1', 'Layer 1<Folder 1']);
    expect(moveLayers(d, singleLayer(3), 3, { kind: 'start' })!.layers).toEqual(singleLayer(0));
    // t5: para dentro da pasta, como a primeira filha.
    const into = moveLayers(d, singleLayer(3), 3, { kind: 'into', folder: 0 })!;
    expect(show(into.timeline)).toEqual(['Folder 1/', 'Layer 3<Folder 1', 'Layer 2<Folder 1', 'Layer 1<Folder 1']);
    expect(into.layers).toEqual(singleLayer(1));
    // t2: uma filha sai da pasta para depois da última do nível de cima.
    const out = moveLayers(d, singleLayer(2), 2, { kind: 'after', layer: 3 })!;
    expect(show(out.timeline)).toEqual(['Folder 1/', 'Layer 2<Folder 1', 'Layer 3', 'Layer 1']);
    expect(out.layers).toEqual(singleLayer(3));
    // t6: depois da última filha, na pasta.
    expect(show(moveLayers(d, singleLayer(3), 3, { kind: 'after', layer: 2 })!.timeline)).toEqual(['Folder 1/', 'Layer 2<Folder 1', 'Layer 1<Folder 1', 'Layer 3<Folder 1']);
    // A camada que muda de pasta ganha o pai novo; as outras continuam o mesmo objeto.
    expect(into.timeline.layers[0]).toBe(d.layers[0]);
    expect(d.layers[3]!.parentId).toBeNull();

    // Várias selecionadas vão juntas, na ordem em que estavam.
    const m = tl(row('Layer 3'), folder('Folder 1'), row('Layer 1', { parentId: 'Folder 1' }), row('Layer 2'));
    const multi = moveLayers(m, sel(0, 3), 0, { kind: 'into', folder: 1 })!;
    expect(show(multi.timeline)).toEqual(['Folder 1/', 'Layer 3<Folder 1', 'Layer 2<Folder 1', 'Layer 1<Folder 1']);
    // A arrastada fica atual e as duas selecionadas.
    expect(multi.layers).toEqual(sel(1, 2));
    // Se a arrastada não está entre as selecionadas, vai sozinha.
    expect(show(moveLayers(m, singleLayer(0), 3, { kind: 'start' })!.timeline)).toEqual(['Layer 2', 'Layer 3', 'Folder 1/', 'Layer 1<Folder 1']);

    // Pasta em pasta: a pasta solta no meio de outra vira filha dela (com as filhas, no mesmo bloco).
    const two = tl(folder('Folder 2'), folder('Folder 1'), row('Layer 5'));
    const nested = moveLayers(two, singleLayer(1), 1, { kind: 'into', folder: 0 })!;
    expect(show(nested.timeline)).toEqual(['Folder 2/', 'Folder 1/<Folder 2', 'Layer 5']);
    expect(nested.layers).toEqual(singleLayer(1));
    expect(checkLayerTree(nested.timeline.layers)).toBeNull();
    // As filhas de uma pasta movida não contam duas vezes, mesmo selecionadas (pasta fechada).
    const closed = tl(folder('F', { expanded: false }), row('A', { parentId: 'F' }), row('B'), row('C'));
    const closedMove = moveLayers(closed, sel(0, 1), 0, { kind: 'end' })!;
    expect(show(closedMove.timeline)).toEqual(['B', 'C', 'F/', 'A<F']);
    // Uma pasta fechada movida continua com as filhas selecionadas.
    expect(closedMove.layers).toEqual(sel(2, 3));
    // Para dentro de uma pasta fechada: a pasta vira a atual, selecionada com todas as filhas, e continua fechada.
    const intoClosed = moveLayers(tl(row('X'), folder('F', { expanded: false }), row('A', { parentId: 'F' })), singleLayer(0), 0, { kind: 'into', folder: 1 })!;
    expect(show(intoClosed.timeline)).toEqual(['F/', 'X<F', 'A<F']);
    expect(intoClosed.layers).toEqual(sel(0, 1, 2));
    expect(intoClosed.timeline.layers[0]!.expanded).toBe(false);

    // Para dentro de si ou de uma descendente: null. Depois de si mesma: null (nada muda).
    expect(moveLayers(d, singleLayer(0), 0, { kind: 'into', folder: 0 })).toBeNull();
    expect(moveLayers(nested.timeline, singleLayer(0), 0, { kind: 'into', folder: 1 })).toBeNull();
    expect(moveLayers(d, singleLayer(0), 0, { kind: 'after', layer: 1 })).toBeNull();
    expect(moveLayers(d, singleLayer(2), 2, { kind: 'after', layer: 2 })).toBeNull();
    // Já é a primeira filha: nada muda.
    expect(moveLayers(d, singleLayer(1), 1, { kind: 'into', folder: 0 })).toBeNull();
    expect(moveLayers(d, singleLayer(0), 0, { kind: 'start' })).toBeNull();
    expect(moveLayers(d, singleLayer(3), 3, { kind: 'end' })).toBeNull();
  });

  it('setFolderExpanded com e sem Alt; setAllFoldersExpanded null sem mudança; visibleRows esconde filhas de pasta fechada', () => {
    const n = tl(folder('Fora'), folder('Dentro', { parentId: 'Fora' }), row('A', { parentId: 'Dentro' }), row('B'));
    expect(visibleRows(n)).toEqual([0, 1, 2, 3]);
    // Sem Alt fecha só a clicada.
    const closed = setFolderExpanded(n, 0, false, false)!;
    expect(closed.layers.map((l) => l.expanded)).toEqual([false, true, true, true]);
    expect(visibleRows(closed)).toEqual([0, 3]);
    // Abrir a de fora sem Alt mostra a de dentro como estava; com Alt fecha todas as pastas de dentro.
    const altClosed = setFolderExpanded(n, 0, false, true)!;
    expect(altClosed.layers.map((l) => l.expanded)).toEqual([false, false, true, true]);
    expect(visibleRows(setFolderExpanded(altClosed, 0, true, false)!)).toEqual([0, 1, 3]);
    // Alt abre a pasta e as de dentro.
    expect(setFolderExpanded(altClosed, 0, true, true)!.layers.map((l) => l.expanded)).toEqual([true, true, true, true]);
    // Sem mudança: null (também em camada comum).
    expect(setFolderExpanded(n, 0, true, false)).toBeNull();
    expect(setFolderExpanded(n, 3, false, false)).toBeNull();
    // Com Alt, só muda se alguma pasta de dentro muda.
    expect(setFolderExpanded(closed, 0, false, true)!.layers.map((l) => l.expanded)).toEqual([false, false, true, true]);
    expect(setFolderExpanded(altClosed, 0, false, true)).toBeNull();
    // Collapse All e Expand All: todas, inclusive as aninhadas; null quando nada muda.
    expect(setAllFoldersExpanded(n, false)!.layers.map((l) => l.expanded)).toEqual([false, false, true, true]);
    expect(setAllFoldersExpanded(n, true)).toBeNull();
    expect(setAllFoldersExpanded(altClosed, false)).toBeNull();
    expect(setAllFoldersExpanded(altClosed, true)!.layers.map((l) => l.expanded)).toEqual([true, true, true, true]);
    expect(setAllFoldersExpanded(tl(row('A')), true)).toBeNull();
  });
});

describe('Olho, cadeado e contorno', () => {
  const three = (): Timeline => tl(row('L3'), row('L2'), row('L1'));
  const visible = (t: Timeline) => t.layers.map((l) => l.visible);
  const locked = (t: Timeline) => t.layers.map((l) => l.locked);
  const outlined = (t: Timeline) => t.layers.map((l) => l.outline);

  it('toggleColumn: um, Alt, Ctrl (oposto da clicada); toggleColumnHeader; setColumn do arraste', () => {
    const t = three();
    // Um alterna só a clicada, nas três colunas.
    expect(visible(toggleColumn(t, 1, 'eye', 'none'))).toEqual([true, false, true]);
    expect(locked(toggleColumn(t, 1, 'lock', 'none'))).toEqual([false, true, false]);
    expect(outlined(toggleColumn(t, 1, 'outline', 'none'))).toEqual([false, true, false]);
    expect(visible(toggleColumn(toggleColumn(t, 1, 'eye', 'none'), 1, 'eye', 'none'))).toEqual([true, true, true]);
    expect(columnOn(t.layers[0]!, 'eye')).toBe(false);
    expect(columnOn({ ...t.layers[0]!, visible: false }, 'eye')).toBe(true);
    expect(columnOn({ ...t.layers[0]!, locked: true }, 'lock')).toBe(true);
    expect(columnOn({ ...t.layers[0]!, outline: true }, 'outline')).toBe(true);

    // Alt: as outras entram no estado e a clicada fica como está; de novo, saem.
    const alt = toggleColumn(t, 1, 'eye', 'alt');
    expect(visible(alt)).toEqual([false, true, false]);
    expect(visible(toggleColumn(alt, 1, 'eye', 'alt'))).toEqual([true, true, true]);
    // Alt com as outras misturadas: a regra do topo nas outras.
    const mixed = toggleColumn(t, 2, 'eye', 'none'); // L1 escondida
    expect(visible(mixed)).toEqual([true, true, false]);
    const altMixed = toggleColumn(mixed, 1, 'eye', 'alt');
    expect(visible(altMixed)).toEqual([false, true, false]);
    expect(visible(toggleColumn(altMixed, 1, 'eye', 'alt'))).toEqual([true, true, true]);
    // Alt numa camada só não muda nada: o mesmo objeto.
    const one = tl(row('Só'));
    expect(toggleColumn(one, 0, 'eye', 'alt')).toBe(one);

    // Ctrl: todas no oposto do estado da clicada, a partir de estados misturados.
    expect(visible(toggleColumn(mixed, 1, 'eye', 'ctrl'))).toEqual([false, false, false]);
    expect(visible(toggleColumn(mixed, 2, 'eye', 'ctrl'))).toEqual([true, true, true]);
    const lockMixed = toggleColumn(t, 2, 'lock', 'none');
    expect(locked(toggleColumn(lockMixed, 0, 'lock', 'ctrl'))).toEqual([true, true, true]);
    expect(locked(toggleColumn(lockMixed, 2, 'lock', 'ctrl'))).toEqual([false, false, false]);

    // O topo: alguma desligada → todas ligam; todas ligadas → todas desligam.
    expect(visible(toggleColumnHeader(t, 'eye'))).toEqual([false, false, false]);
    expect(visible(toggleColumnHeader(toggleColumnHeader(t, 'eye'), 'eye'))).toEqual([true, true, true]);
    expect(visible(toggleColumnHeader(mixed, 'eye'))).toEqual([false, false, false]);
    expect(locked(toggleColumnHeader(lockMixed, 'lock'))).toEqual([true, true, true]);
    expect(outlined(toggleColumnHeader(t, 'outline'))).toEqual([true, true, true]);

    // O arraste pela coluna: o estado da primeira em todas por onde passa.
    expect(visible(setColumn(t, [0, 1], 'eye', true))).toEqual([false, false, true]);
    expect(visible(setColumn(setColumn(t, [0, 1], 'eye', true), [1, 2], 'eye', false))).toEqual([false, true, true]);
    // Não muta e reaproveita as camadas que não mudam.
    expect(t.layers.every((l) => l.visible)).toBe(true);
    expect(toggleColumn(t, 1, 'eye', 'none').layers[0]).toBe(t.layers[0]);
    // Sem mudança, o mesmo objeto.
    expect(setColumn(t, [0], 'eye', false)).toBe(t);
  });

  it('setOthersOn e showAllLayers devolvem null quando já valem; layerMenuEnabled', () => {
    const t = three();
    const hideOthers = setOthersOn(t, 1, 'eye')!;
    expect(visible(hideOthers)).toEqual([false, true, false]);
    expect(setOthersOn(hideOthers, 1, 'eye')).toBeNull();
    // A clicada não conta: com ela escondida e as outras também, já vale.
    expect(setOthersOn(toggleColumnHeader(t, 'eye'), 1, 'eye')).toBeNull();
    const lockOthers = setOthersOn(t, 0, 'lock')!;
    expect(locked(lockOthers)).toEqual([false, true, true]);
    expect(setOthersOn(lockOthers, 0, 'lock')).toBeNull();
    // Show All mostra e destrava; null com tudo visível e destravado.
    expect(showAllLayers(t)).toBeNull();
    const both = toggleColumn(toggleColumnHeader(t, 'eye'), 1, 'lock', 'ctrl');
    const shown = showAllLayers(both)!;
    expect(visible(shown)).toEqual([true, true, true]);
    expect(locked(shown)).toEqual([false, false, false]);
    expect(showAllLayers(shown)).toBeNull();
    expect(showAllLayers(both)!.layers[0]).not.toBe(both.layers[0]);
    expect(showAllLayers(setOthersOn(t, 1, 'lock')!)!.layers[1]).toBe(t.layers[1]);

    // Menu de contexto: a ordem do original e o que cada linha habilita.
    expect(LAYER_MENU.filter((i) => i !== 'separator')).toHaveLength(16);
    expect(LAYER_MENU[0]).toBe('Show All');
    expect(LAYER_MENU.at(-1)).toBe('Properties...');
    const tree = tl(folder('Folder 1'), row('Layer 2', { parentId: 'Folder 1' }), row('Layer 1'));
    const onFolder = layerMenuEnabled(tree, 0);
    // Na pasta: Delete Layer desabilitado, Delete Folder e Collapse Folder habilitados.
    expect(onFolder.has('Delete Layer')).toBe(false);
    expect(onFolder.has('Delete Folder')).toBe(true);
    expect(onFolder.has('Collapse Folder')).toBe(true);
    expect(onFolder.has('Expand Folder')).toBe(false);
    expect(onFolder.has('Collapse All Folders')).toBe(true);
    expect(onFolder.has('Expand All Folders')).toBe(false);
    // Tudo visível e destravado: Show All desabilitado; Hide Others e Lock Others habilitados.
    expect(onFolder.has('Show All')).toBe(false);
    expect(onFolder.has('Hide Others') && onFolder.has('Lock Others')).toBe(true);
    for (const always of ['Insert Layer', 'Insert Folder', 'Properties...'] as const) expect(onFolder.has(always)).toBe(true);
    // Guide e Add Classic Motion Guide desabilitados numa pasta (escolha do Flush: a janela da pasta desabilita Guide).
    expect(onFolder.has('Guide') || onFolder.has('Add Classic Motion Guide')).toBe(false);
    // Mask e Show Masking não valem numa pasta.
    expect(onFolder.has('Mask') || onFolder.has('Show Masking')).toBe(false);
    // Numa camada: Delete Layer sim, Delete Folder e Expand/Collapse Folder não.
    const onLayer = layerMenuEnabled(tree, 1);
    expect(onLayer.has('Delete Layer')).toBe(true);
    expect(onLayer.has('Delete Folder') || onLayer.has('Expand Folder') || onLayer.has('Collapse Folder')).toBe(false);
    // Pasta fechada: Expand Folder e Expand All.
    const shut = layerMenuEnabled(setFolderExpanded(tree, 0, false, false)!, 0);
    expect(shut.has('Expand Folder') && shut.has('Expand All Folders')).toBe(true);
    expect(shut.has('Collapse Folder') || shut.has('Collapse All Folders')).toBe(false);
    // Outras escondidas e travadas: Hide Others e Lock Others desabilitados, Show All habilitado.
    const others = setOthersOn(setOthersOn(tree, 1, 'eye')!, 1, 'lock')!;
    const menu = layerMenuEnabled(others, 1);
    expect(menu.has('Hide Others') || menu.has('Lock Others')).toBe(false);
    expect(menu.has('Show All')).toBe(true);
    // Uma camada só: nada a apagar.
    expect(layerMenuEnabled(tl(row('Layer 1')), 0).has('Delete Layer')).toBe(false);
  });

  it('pasta: olho, cadeado e contorno levam as filhas; a filha muda sozinha depois; o topo inclui pastas', () => {
    const t = tl(folder('F'), row('A', { parentId: 'F' }), row('B', { parentId: 'F' }), row('C'));
    // O olho da pasta esconde a pasta e todas as filhas.
    const hidden = toggleColumn(t, 0, 'eye', 'none');
    expect(visible(hidden)).toEqual([false, false, false, true]);
    // Uma filha mostra só ela; a pasta continua escondida (-eye-child).
    const childShown = toggleColumn(hidden, 1, 'eye', 'none');
    expect(visible(childShown)).toEqual([false, true, false, true]);
    // O olho da pasta de novo mostra a pasta e todas as filhas (-eye-back).
    expect(visible(toggleColumn(childShown, 0, 'eye', 'none'))).toEqual([true, true, true, true]);
    // Cadeado e contorno: o mesmo.
    expect(locked(toggleColumn(t, 0, 'lock', 'none'))).toEqual([true, true, true, false]);
    expect(outlined(toggleColumn(t, 0, 'outline', 'none'))).toEqual([true, true, true, false]);
    expect(locked(toggleColumn(toggleColumn(toggleColumn(t, 0, 'lock', 'none'), 1, 'lock', 'none'), 0, 'lock', 'none'))).toEqual([false, false, false, false]);
    // A pasta fechada leva as filhas escondidas da mesma forma.
    expect(visible(toggleColumn(setFolderExpanded(t, 0, false, false)!, 0, 'eye', 'none'))).toEqual([false, false, false, true]);
    // O topo inclui as pastas: com tudo visível esconde todas, pastas também; de novo, mostra todas.
    expect(visible(toggleColumnHeader(t, 'eye'))).toEqual([false, false, false, false]);
    expect(visible(toggleColumnHeader(toggleColumnHeader(t, 'eye'), 'eye'))).toEqual([true, true, true, true]);
    // Só a pasta escondida: o topo ainda acha alguma visível e esconde todas.
    const onlyFolder = tl({ ...folder('F'), visible: false }, row('A', { parentId: 'F' }), row('B'));
    expect(visible(toggleColumnHeader(onlyFolder, 'eye'))).toEqual([false, false, false]);
    // O arraste pela coluna leva as filhas de uma pasta por onde passa.
    expect(visible(setColumn(t, [0], 'eye', true))).toEqual([false, false, false, true]);
  });

  it('outlineDrawColor troca vermelho e azul (R = B não muda)', () => {
    expect(outlineDrawColor('#ff800a')).toBe('#0a80ff');
    expect(outlineDrawColor('#9933cc')).toBe('#cc3399');
    expect(outlineDrawColor('#ff0000')).toBe('#0000ff');
    expect(outlineDrawColor('#4fff4f')).toBe('#4fff4f');
    expect(outlineDrawColor('#808080')).toBe('#808080');
    expect(outlineDrawColor('azul')).toBe('azul');
    expect(OUTLINE_COLORS.map(outlineDrawColor)).toEqual(['#4fff4f', '#cc3399', '#0a80ff', '#ff4fff', '#ffff4f', '#808080', '#ff804f', '#4f4fff']);
  });

  it('DRAW_ALERT_TOOLS, BLOCKED_CURSORS e layerBlocksDrawing', () => {
    expect([...DRAW_ALERT_TOOLS].sort()).toEqual(['brush', 'line', 'oval', 'pen', 'pencil', 'rectangle']);
    for (const tool of ['paintBucket', 'inkBottle', 'eraser', 'eyedropper', 'lasso', 'freeTransform', 'subselection', 'selection'] as const) expect(DRAW_ALERT_TOOLS.has(tool)).toBe(false);
    expect(BLOCKED_CURSORS).toEqual({ line: 'pencil', rectangle: 'pencil', oval: 'pencil', pencil: 'pencil', brush: 'brush' });
    expect(BLOCKED_CURSORS.pen).toBeUndefined();
    const free = row('A');
    expect(layerBlocksDrawing(free)).toBe(false);
    expect(layerBlocksDrawing({ ...free, locked: true })).toBe(true);
    expect(layerBlocksDrawing({ ...free, visible: false })).toBe(true);
    expect(layerBlocksDrawing({ ...free, visible: false, locked: true })).toBe(true);
    // Pasta e nada: nunca (a pasta não tem quadro, desenhar nela não faz nada e não avisa).
    expect(layerBlocksDrawing(folder('F', { locked: true }))).toBe(false);
    expect(layerBlocksDrawing(undefined)).toBe(false);
  });
});

// ---- A cena Layer 3 (azul) em cima, Layer 2 (verde) e Layer 1 (vermelho) ----

const rect = (left: number, top: number, right: number, bottom: number, color: string) => rectangleShape({ left, top, right, bottom }, { color }, null);
function scene(): Doc {
  const base = createDocument();
  let doc: Doc = { ...base, timelines: [{ name: 'Scene 1', layers: [createLayer(3), createLayer(2), createLayer(1)] }] };
  doc = setLayerShape(doc, 0, 0, rect(300, 50, 450, 200, '#0000ff'));
  doc = setLayerShape(doc, 1, 0, rect(200, 150, 400, 300, '#00ff00'));
  return setLayerShape(doc, 2, 0, rect(100, 100, 300, 250, '#ff0000'));
}
const timelineOf = (doc: Doc): Timeline => doc.timelines[0]!;
const stage = (doc: Doc, o: Partial<LayerStageState> = {}): LayerStageState => ({ doc, selection: null, subselection: null, pen: null, scope: null, layers: singleLayer(0), parked: [], ...o });
/** Todo o desenho solto da camada selecionado, parado. */
const selectedAll = (doc: Doc, layer: number): PlacedSelection => ({ layer, frame: 0, lifted: selectAll(frameContentAt(doc, layer, 0)!.shape) });
const shapeOf = (doc: Doc, layer: number) => frameContentAt(doc, layer, 0)!.shape;
const penAt = (layer: number) => ({ layer, frame: 0, path: { id: 1 } }) as unknown as PlacedPen;
const subAt = (layer: number) => ({ layer, frame: 0, sub: { points: [], paths: [] } }) as unknown as PlacedSubselection;

describe('A seleção que a camada guarda', () => {
  it('applyTimelineEdit: travar ou esconder guarda a seleção parada e destravar ou mostrar a devolve; seleção movida é fundida e não volta; na edição no lugar nada é guardado', () => {
    const doc = scene();
    const t = timelineOf(doc);
    for (const column of ['lock', 'eye'] as const) {
      const placed = selectedAll(doc, 0);
      const closed = toggleColumn(t, 0, column, 'none');
      const away = applyTimelineEdit(stage(doc, { selection: placed }), closed, singleLayer(0), 0);
      // Sai do palco, vira guardada e o documento é o da lista nova.
      expect(away.selection).toBeNull();
      expect(timelineOf(away.doc).layers[0]).toMatchObject(column === 'lock' ? { locked: true } : { visible: false });
      expect(timelineOf(away.doc).layers.slice(1)).toEqual(closed.layers.slice(1));
      expect(away.parked).toHaveLength(1);
      expect(away.parked[0]).toMatchObject({ layerId: 'layer-3', frame: 0 });
      expect(away.layers).toEqual(singleLayer(0));
      const back = applyTimelineEdit(away, toggleColumn(timelineOf(away.doc), 0, column, 'none'), singleLayer(0), 0);
      expect(back.selection).toMatchObject({ layer: 0, frame: 0 });
      expect(back.selection!.lifted).toBe(placed.lifted);
      expect(back.parked).toEqual([]);
      // Depois de um clique no palco vazio no meio (nada selecionado, ainda guardada), também volta.
      const afterClick = applyTimelineEdit({ ...away, selection: null }, toggleColumn(timelineOf(away.doc), 0, column, 'none'), singleLayer(0), 0);
      expect(afterClick.selection!.lifted).toBe(placed.lifted);
    }

    // Seleção movida: é fundida no lugar novo e não volta ao destravar (diferença aceita 3).
    const placed = selectedAll(doc, 0);
    const movedSel: PlacedSelection = { ...placed, lifted: moveSelection(placed.lifted, 20, 0) };
    const locked = toggleColumn(t, 0, 'lock', 'none');
    const merged = applyTimelineEdit(stage(doc, { selection: movedSel }), locked, singleLayer(0), 0);
    expect(merged.selection).toBeNull();
    expect(merged.parked).toEqual([]);
    expect(shapeOf(merged.doc, 0)).toEqual(commitSelection(movedSel.lifted));
    expect(shapeOf(merged.doc, 0)).not.toEqual(shapeOf(doc, 0));
    expect(applyTimelineEdit(merged, toggleColumn(locked, 0, 'lock', 'none'), singleLayer(0), 0).selection).toBeNull();

    // Grupos selecionados: voltam também.
    const withGroup = setFrameContent(doc, 0, 0, { shape: shapeOf(doc, 0), elements: [{ kind: 'group', shape: rect(10, 10, 20, 20, '#ff00ff'), elements: [] }] });
    const groupSel = placeFrameSelection({ layer: 0, frame: 0 }, groupsOnly(shapeOf(withGroup, 0), [0]));
    const groupAway = applyTimelineEdit(stage(withGroup, { selection: groupSel }), toggleColumn(timelineOf(withGroup), 0, 'lock', 'none'), singleLayer(0), 0);
    expect(groupAway.selection).toBeNull();
    expect(groupAway.parked).toHaveLength(1);
    const groupBack = applyTimelineEdit(groupAway, toggleColumn(timelineOf(groupAway.doc), 0, 'lock', 'none'), singleLayer(0), 0);
    expect(groupBack.selection).toMatchObject({ layer: 0, groups: [0] });

    // O conteúdo mudou enquanto estava guardada: a seleção não volta.
    const away = applyTimelineEdit(stage(doc, { selection: placed }), locked, singleLayer(0), 0);
    const edited = { ...away, doc: setLayerShape(away.doc, 0, 0, rect(1, 1, 9, 9, '#123456')) };
    const lost = applyTimelineEdit(edited, toggleColumn(locked, 0, 'lock', 'none'), singleLayer(0), 0);
    expect(lost.selection).toBeNull();
    expect(lost.parked).toEqual([]);

    // Travar outra camada não mexe na seleção.
    const other = applyTimelineEdit(stage(doc, { selection: placed }), toggleColumn(t, 1, 'lock', 'none'), singleLayer(0), 0);
    expect(other.selection).toBe(placed);
    expect(other.parked).toEqual([]);

    // Várias guardadas voltam todas: a principal é a da camada atual, senão a de cima.
    const two = (): LayerStageState => {
      const first = applyTimelineEdit(stage(doc, { selection: selectedAll(doc, 0) }), toggleColumn(t, 0, 'lock', 'none'), singleLayer(1), 0);
      const second = applyTimelineEdit({ ...first, selection: selectedAll(first.doc, 1) }, toggleColumn(timelineOf(first.doc), 1, 'lock', 'none'), singleLayer(1), 0);
      expect(second.parked).toHaveLength(2);
      return second;
    };
    const free = (s: LayerStageState) => showAllLayers(timelineOf(s.doc))!;
    const byCurrentState = two();
    const byCurrent = applyTimelineEdit(byCurrentState, free(byCurrentState), singleLayer(1), 0);
    expect(byCurrent.selection).toMatchObject({ layer: 1 });
    expect(byCurrent.selection!.others!.map((o) => o.layer)).toEqual([0]);
    expect(byCurrent.parked).toEqual([]);
    const byTopState = two();
    const byTop = applyTimelineEdit(byTopState, free(byTopState), singleLayer(2), 0);
    expect(byTop.selection).toMatchObject({ layer: 0 });
    expect(byTop.selection!.others!.map((o) => o.layer)).toEqual([1]);
    // A seleção de outra camada do mesmo quadro soma: a guardada volta como mais uma parte e a de outra camada não é solta
    const first = applyTimelineEdit(stage(doc, { selection: selectedAll(doc, 0) }), locked, singleLayer(2), 0);
    const elsewhere = selectedAll(first.doc, 2);
    const movedElsewhere: PlacedSelection = { ...elsewhere, lifted: moveSelection(elsewhere.lifted, 5, 5) };
    const swapped = applyTimelineEdit({ ...first, selection: movedElsewhere }, toggleColumn(timelineOf(first.doc), 0, 'lock', 'none'), singleLayer(2), 0);
    expect(swapped.selection).toMatchObject({ layer: 2 });
    expect(swapped.selection!.lifted).toBe(movedElsewhere.lifted);
    expect(swapped.selection!.others!.map((o) => o.layer)).toEqual([0]);
    expect(shapeOf(swapped.doc, 2)).toEqual(shapeOf(first.doc, 2));
    // A seleção de outro quadro é fundida antes de a guardada voltar.
    const otherFrame = applyTimelineEdit({ ...first, selection: { ...movedElsewhere, frame: 1 } }, toggleColumn(timelineOf(first.doc), 0, 'lock', 'none'), singleLayer(2), 0);
    expect(otherFrame.selection).toMatchObject({ layer: 0, frame: 0 });
    expect('others' in otherFrame.selection!).toBe(false);

    // Na edição no lugar nada é guardado nem devolvido.
    const scope: EditScope = { layer: 0, frame: 0, levels: [{ index: 0, createdEmpty: false }] };
    const editing = applyTimelineEdit(stage(doc, { selection: placed, scope }), locked, singleLayer(0), 0);
    expect(editing.selection).toBe(placed);
    expect(editing.parked).toEqual([]);
    expect(editing.scope).toBe(scope);
    const parkedBefore: ParkedSelection = { layerId: 'layer-3', frame: 0, content: frameContentAt(doc, 0, 0)!, selection: frameSelectionOf(placed) };
    const noReturn = applyTimelineEdit(stage(doc, { scope, parked: [parkedBefore] }), t, singleLayer(0), 0);
    expect(noReturn.selection).toBeNull();
    // Nada muta o estado recebido.
    const received = stage(doc, { selection: placed });
    applyTimelineEdit(received, locked, singleLayer(0), 0);
    expect(received.selection).toBe(placed);
    expect(received.parked).toEqual([]);
    expect(received.doc).toBe(doc);
  });

  it('applyTimelineEdit remapeia seleção, edição, Subselection e Pen pelo id; camada apagada derruba o que era dela', () => {
    const doc = scene();
    const t = timelineOf(doc);
    const scope: EditScope = { layer: 1, frame: 0, levels: [{ index: 0, createdEmpty: false }] };
    const state = stage(doc, { selection: selectedAll(doc, 1), subselection: subAt(1), pen: penAt(1), scope, layers: singleLayer(1) });
    // Uma camada nova em cima empurra tudo uma linha para baixo.
    const inserted = insertLayer(t, singleLayer(0), 'normal');
    const moved = applyTimelineEdit(state, inserted.timeline, inserted.layers, 0);
    expect(moved.selection).toMatchObject({ layer: 2, frame: 0 });
    expect(moved.subselection).toMatchObject({ layer: 2 });
    expect(moved.pen).toMatchObject({ layer: 2 });
    expect(moved.scope).toMatchObject({ layer: 2, frame: 0, levels: scope.levels });
    expect(moved.layers).toEqual(inserted.layers);
    expect(moved.doc.timelines[0]).toBe(inserted.timeline);
    expect(state.selection!.layer).toBe(1);
    // Sem mudar de lugar, a seleção continua o mesmo objeto.
    const same = applyTimelineEdit(state, toggleColumn(t, 2, 'outline', 'none'), singleLayer(1), 0);
    expect(same.selection).toBe(state.selection);
    expect(same.scope).toBe(scope);
    // A camada apagada derruba o que era dela: a edição sai sem soltar.
    const deleted = deleteLayers(t, singleLayer(1))!;
    const gone = applyTimelineEdit({ ...state, parked: [{ layerId: 'layer-2', frame: 0, content: frameContentAt(doc, 1, 0)!, selection: frameSelectionOf(selectedAll(doc, 1)) }] }, deleted.timeline, deleted.layers, 0);
    expect([gone.selection, gone.subselection, gone.pen, gone.scope]).toEqual([null, null, null, null]);
    expect(gone.parked).toEqual([]);
    // Virar pasta também derruba (a camada perde o conteúdo).
    const folderized = applyLayerProperties(t, 1, { ...layerPropertiesOf(t.layers[1]!), layerType: 'folder' })!;
    const turned = applyTimelineEdit(state, folderized, singleLayer(1), 0);
    expect([turned.selection, turned.subselection, turned.pen, turned.scope]).toEqual([null, null, null, null]);
    // Travar ou esconder a camada da Subselection e da Pen as termina (na cena).
    const scene1 = stage(doc, { subselection: subAt(0), pen: penAt(0) });
    const locked = applyTimelineEdit(scene1, toggleColumn(t, 0, 'lock', 'none'), singleLayer(0), 0);
    expect(locked.subselection).toBeNull();
    expect(locked.pen).toBeNull();
    expect(applyTimelineEdit(scene1, toggleColumn(t, 0, 'eye', 'none'), singleLayer(0), 0).pen).toBeNull();
    expect(applyTimelineEdit(scene1, toggleColumn(t, 1, 'lock', 'none'), singleLayer(0), 0).pen).toBe(scene1.pen);
    // Na edição no lugar elas ficam (o grupo continua desenhado normal).
    const inScope = stage(doc, { subselection: subAt(0), pen: penAt(0), scope: { ...scope, layer: 0 } });
    expect(applyTimelineEdit(inScope, toggleColumn(t, 0, 'eye', 'none'), singleLayer(0), 0).pen).toBe(inScope.pen);
  });

  it('selectLayerContent seleciona todo o conteúdo da camada comum, visível e destravada (pasta, escondida e travada: nada)', () => {
    const doc = scene();
    const sel1 = selectLayerContent(doc, 1, 0)!;
    expect(sel1).toMatchObject({ layer: 1, frame: 0 });
    expect(sel1.lifted.floating.edges.length).toBeGreaterThan(0);
    expect(selectLayerContent(doc, 1, 5)).toBeNull();
    const t = timelineOf(doc);
    expect(selectLayerContent(withTimeline(doc, toggleColumn(t, 1, 'lock', 'none')), 1, 0)).toBeNull();
    expect(selectLayerContent(withTimeline(doc, toggleColumn(t, 1, 'eye', 'none')), 1, 0)).toBeNull();
    const withFolder = withTimeline(doc, tl(folder('Pasta'), ...t.layers));
    expect(selectLayerContent(withFolder, 0, 0)).toBeNull();
    // Camada vazia: nada.
    expect(selectLayerContent(withTimeline(doc, tl(row('Vazia'))), 0, 0)).toBeNull();
    // Um traço e um preenchimento: a região (e o clique pega o que o clique pega).
    const part = lift(shapeOf(doc, 1), partsAt(shapeOf(doc, 1), [300, 200], 3, false)!);
    expect(part.floating.edges.length).toBeGreaterThan(0);
    expect(lift(shapeOf(doc, 1), noParts()).floating.edges).toHaveLength(0);
  });

  it('sameLayerStructure e layersAfterRestore: o Desfazer devolve a seleção de linhas só quando a estrutura muda', () => {
    const doc = scene();
    const t = timelineOf(doc);
    const inserted = insertLayer(t, singleLayer(0), 'normal');
    const afterInsert = withTimeline(doc, inserted.timeline);
    // Desfazer o Insert: a estrutura mudou, vale a gravada (a seleção de antes do passo).
    expect(layersAfterRestore(afterInsert, doc, inserted.layers, sel(1, 2), null)).toEqual(sel(1, 2));
    // Refazer: idem.
    expect(layersAfterRestore(doc, afterInsert, sel(1, 2), singleLayer(0), null)).toEqual(singleLayer(0));
    // Mesma estrutura (cadeado): a seleção de agora fica.
    const lockedDoc = withTimeline(doc, toggleColumn(t, 0, 'lock', 'none'));
    expect(layersAfterRestore(lockedDoc, doc, sel(1, 2), singleLayer(0), null)).toEqual(sel(1, 2));
    // Com uma seleção do palco restaurada, a camada dela é a única.
    expect(layersAfterRestore(lockedDoc, doc, sel(1, 2), singleLayer(0), 2)).toEqual(singleLayer(2));
    // Os índices ficam dentro da lista restaurada.
    expect(layersAfterRestore(afterInsert, doc, inserted.layers, sel(7, 5, 1), null)).toEqual(sel(2, 1));
    expect(layersAfterRestore(lockedDoc, doc, sel(9, 8), singleLayer(0), null)).toEqual(singleLayer(2));
    expect(sameLayerStructure(t, timelineOf(lockedDoc))).toBe(true);
    expect(sameLayerStructure(t, inserted.timeline)).toBe(false);
  });
});

describe('A edição no lugar acompanha o Desfazer', () => {
  it('scopeAfterRestore acompanha o id da camada editada e a edição acaba se ela some ou vira pasta', () => {
    const doc = scene();
    const t = timelineOf(doc);
    const scope: EditScope = { layer: 1, frame: 0, levels: [{ index: 0, createdEmpty: false }] };
    // Na cena: nada. Sem mudar a lista: o mesmo objeto.
    expect(scopeAfterRestore(doc, doc, null)).toBeNull();
    expect(scopeAfterRestore(doc, doc, scope)).toBe(scope);
    // Insert Layer dentro da edição empurrou a camada editada para a linha 2; desfazer a devolve à linha 1 (e refazer, à 2).
    const inserted = withTimeline(doc, insertLayer(t, singleLayer(1), 'normal').timeline);
    expect(scopeAfterRestore(inserted, doc, { ...scope, layer: 2 })).toMatchObject({ layer: 1 });
    expect(scopeAfterRestore(inserted, doc, { ...scope, layer: 2 })!.levels).toBe(scope.levels);
    expect(scopeAfterRestore(doc, inserted, scope)).toMatchObject({ layer: 2 });
    // A camada editada não existe na lista restaurada (a camada nova, no Desfazer do Insert), ou lá é uma pasta: a edição acaba.
    expect(scopeAfterRestore(inserted, doc, { ...scope, layer: 1 })).toBeNull();
    const gone = withTimeline(doc, deleteLayers(t, singleLayer(1))!.timeline);
    expect(scopeAfterRestore(doc, gone, scope)).toBeNull();
    const folderized = withTimeline(doc, applyLayerProperties(t, 1, { ...layerPropertiesOf(t.layers[1]!), layerType: 'folder' })!);
    expect(scopeAfterRestore(doc, folderized, scope)).toBeNull();
    expect(scopeAfterRestore(doc, doc, { ...scope, layer: 9 })).toBeNull();
  });
});

describe('Layer Properties', () => {
  it('applyLayerProperties aplica tudo de uma vez e devolve null sem mudança; altura 200 e 300', () => {
    const t = tl(row('Layer 3'), row('Layer 2'), row('Layer 1'));
    const props = { ...layerPropertiesOf(t.layers[1]!), name: 'Fundo', visible: false, locked: true, outline: true, outlineColor: '#ff0000', height: 200 as const };
    const next = applyLayerProperties(t, 1, props)!;
    expect(next.layers[1]).toMatchObject({ id: 'Layer 2', name: 'Fundo', visible: false, locked: true, outline: true, outlineColor: '#ff0000', height: 200, layerType: 'normal' });
    expect(next.layers[0]).toBe(t.layers[0]);
    expect(next.layers[2]).toBe(t.layers[2]);
    expect(t.layers[1]!.name).toBe('Layer 2');
    expect(layerPropertiesOf(next.layers[1]!)).toEqual(props);
    expect(applyLayerProperties(next, 1, props)).toBeNull();
    expect(applyLayerProperties(t, 1, layerPropertiesOf(t.layers[1]!))).toBeNull();
    expect(applyLayerProperties(t, 9, props)).toBeNull();
    // 300%: a altura é um campo só.
    expect(applyLayerProperties(t, 0, { ...layerPropertiesOf(t.layers[0]!), height: 300 })!.layers[0]!.height).toBe(300);
    // O nome vazio vale.
    expect(applyLayerProperties(t, 0, { ...layerPropertiesOf(t.layers[0]!), name: '' })!.layers[0]!.name).toBe('');
  });

  it('Type Folder: propertiesNeedConfirm só com conteúdo; vira pasta vazia; pasta → Normal solta as filhas um nível', () => {
    const doc = scene();
    const t = timelineOf(doc);
    const asFolder = (i: number) => ({ ...layerPropertiesOf(t.layers[i]!), layerType: 'folder' as const });
    expect(propertiesNeedConfirm(t, 0, asFolder(0))).toBe(true);
    // Sem conteúdo ou sem pedir pasta: sem confirmação.
    const empty = tl(row('Vazia'));
    expect(propertiesNeedConfirm(empty, 0, { ...layerPropertiesOf(empty.layers[0]!), layerType: 'folder' })).toBe(false);
    expect(propertiesNeedConfirm(t, 0, layerPropertiesOf(t.layers[0]!))).toBe(false);
    const already = tl(folder('F'));
    expect(propertiesNeedConfirm(already, 0, layerPropertiesOf(already.layers[0]!))).toBe(false);
    // Yes: vira pasta vazia, aberta e sem quadros (o conteúdo vai embora).
    const folded = applyLayerProperties(t, 0, { ...asFolder(0), name: 'Pasta' })!;
    expect(folded.layers[0]).toMatchObject({ layerType: 'folder', keyframes: [], expanded: true, name: 'Pasta', id: 'layer-3' });
    expect(checkLayerTree(folded.layers)).toBeNull();
    // O No da confirmação: os outros campos, mantendo o tipo e o conteúdo.
    const kept = applyLayerProperties(t, 0, { ...layerPropertiesOf(t.layers[0]!), name: 'Só o nome' })!;
    expect(kept.layers[0]!.layerType).toBe('normal');
    expect(kept.layers[0]!.keyframes).toBe(t.layers[0]!.keyframes);
    // Pasta → Normal: as filhas sobem um nível, no mesmo lugar da lista; a linha ganha um keyframe vazio.
    const nested = tl(folder('Fora'), folder('Dentro', { parentId: 'Fora' }), row('A', { parentId: 'Dentro' }), row('B', { parentId: 'Fora' }), row('C'));
    const plain = applyLayerProperties(nested, 1, { ...layerPropertiesOf(nested.layers[1]!), layerType: 'normal' })!;
    expect(show(plain)).toEqual(['Fora/', 'Dentro<Fora', 'A<Fora', 'B<Fora', 'C']);
    expect(plain.layers[1]).toMatchObject({ layerType: 'normal', expanded: true });
    expect(plain.layers[1]!.keyframes).toEqual([blankKeyframe(0, 1)]);
    expect(checkLayerTree(plain.layers)).toBeNull();
    // Pasta de cima: as filhas ficam no nível de cima.
    const top = applyLayerProperties(tl(folder('F'), row('A', { parentId: 'F' })), 0, { ...layerPropertiesOf(folder('F')), layerType: 'normal' })!;
    expect(show(top)).toEqual(['F', 'A']);
    // O keyframe novo ocupa todos os quadros da linha do tempo.
    const long = tl(folder('F'), { ...row('L'), keyframes: [blankKeyframe(0, 12)] });
    expect(applyLayerProperties(long, 0, { ...layerPropertiesOf(long.layers[0]!), layerType: 'normal' })!.layers[0]!.keyframes).toEqual([blankKeyframe(0, 12)]);
  });

  it('layerTypeOptions: camada comum (Mask e Guide habilitados, Masked desabilitado) e pasta (só Normal e Folder)', () => {
    const t = tl(row('A'), folder('F'));
    expect(layerTypeOptions(t, 0)).toEqual({ Normal: 'enabled', Folder: 'enabled', Mask: 'enabled', Guide: 'enabled', Masked: 'disabled', Guided: 'hidden' });
    expect(layerTypeOptions(t, 1)).toEqual({ Normal: 'enabled', Folder: 'enabled', Mask: 'disabled', Guide: 'disabled', Masked: 'disabled', Guided: 'hidden' });
  });
});

describe('Comandos sem mudança', () => {
  it('comandos sem mudança devolvem null (nenhum passo): Delete de uma camada, renomear igual, arraste no lugar, Collapse All fechado, Layer Properties igual, Show All e Others já valendo', () => {
    const one = tl(row('Layer 1'));
    expect(deleteLayers(one, singleLayer(0))).toBeNull();
    expect(renameLayer(one, 0, 'Layer 1')).toBeNull();
    const d = dropScene();
    expect(moveLayers(d, singleLayer(2), 2, { kind: 'after', layer: 2 })).toBeNull();
    expect(moveLayers(d, singleLayer(1), 1, { kind: 'into', folder: 0 })).toBeNull();
    const shut = setAllFoldersExpanded(d, false)!;
    expect(setAllFoldersExpanded(shut, false)).toBeNull();
    expect(setFolderExpanded(shut, 0, false, false)).toBeNull();
    expect(applyLayerProperties(d, 3, layerPropertiesOf(d.layers[3]!))).toBeNull();
    expect(showAllLayers(d)).toBeNull();
    expect(setOthersOn(setOthersOn(d, 3, 'eye')!, 3, 'eye')).toBeNull();
    expect(setOthersOn(setOthersOn(d, 3, 'lock')!, 3, 'lock')).toBeNull();
    // Um clique no nome não é passo: devolve só a seleção.
    expect(selectLayers(d, singleLayer(1), 3, 'none')).toEqual(singleLayer(3));
  });
});

describe('Alcance da pasta', () => {
  it('insertLayer de pasta e Layer Properties guardam folderSpan com os quadros da linha do tempo', () => {
    const long = { ...row('Layer 1'), keyframes: [blankKeyframe(0, 12)] };
    const t = tl(long);
    const inserted = insertLayer(t, sel(0), 'folder')!.timeline;
    expect(inserted.layers[0]!.folderSpan).toBe(12);
    // A camada comum não ganha o campo, e o alcance não acompanha a linha do tempo depois.
    expect(insertLayer(t, sel(0), 'normal').timeline.layers[0]).not.toHaveProperty('folderSpan');
    const grown = { ...inserted, layers: inserted.layers.map((l) => (l.layerType === 'folder' ? l : { ...l, keyframes: [blankKeyframe(0, 20)] })) };
    expect(grown.layers[0]!.folderSpan).toBe(12);
    // Linha do tempo sem quadros: mínimo 1.
    const empty = tl({ ...row('Layer 1'), keyframes: [] });
    expect(insertLayer(empty, sel(0), 'folder')!.timeline.layers[0]!.folderSpan).toBe(1);
    // Layer Properties: comum -> pasta ganha o alcance; pasta -> comum perde o campo.
    const toFolder = applyLayerProperties(t, 0, { ...layerPropertiesOf(long), layerType: 'folder' })!;
    expect(toFolder.layers[0]!.folderSpan).toBe(12);
    const back = applyLayerProperties(toFolder, 0, { ...layerPropertiesOf(toFolder.layers[0]!), layerType: 'normal' })!;
    expect(back.layers[0]).not.toHaveProperty('folderSpan');
  });
});

describe('layersAfterRestore com recorded', () => {
  it('layersAfterRestore com recorded devolve a seleção de linhas gravada', () => {
    const doc = scene();
    // Mesma estrutura, sem seleção restaurada: de hoje fica a de agora; com recorded vale a gravada.
    expect(layersAfterRestore(doc, doc, sel(1, 2), singleLayer(0), null)).toEqual(sel(1, 2));
    expect(layersAfterRestore(doc, doc, sel(1, 2), singleLayer(0), null, true)).toEqual(singleLayer(0));
    // A gravada vence também a camada da seleção restaurada, e os índices ficam dentro da lista.
    expect(layersAfterRestore(doc, doc, singleLayer(0), singleLayer(1), 0, true)).toEqual(singleLayer(1));
    expect(layersAfterRestore(doc, doc, singleLayer(0), singleLayer(99), null, true).current).toBeLessThan(doc.timelines[0]!.layers.length);
  });
});

// ---- Camadas Mask ----

describe('camadas Mask', () => {
  const mask = (name: string, o: Partial<Layer> = {}) => row(name, { layerType: 'mask', ...o });
  const masked = (name: string, parentId: string, o: Partial<Layer> = {}) => row(name, { layerType: 'masked', parentId, ...o });
  const showTree = (t: Timeline) => t.layers.map((l) => `${l.name}${l.layerType === 'mask' ? '*' : l.layerType === 'masked' ? '~' : isFolder(l) ? '/' : ''}${l.parentId ? `<${l.parentId}` : ''}${l.locked ? '!' : ''}`);
  /** [Top, Mask*, A~, B~, Bottom]: a máscara com duas mascaradas, uma comum em cima e uma embaixo. */
  const group = (): Timeline => tl(row('Top'), mask('Mask'), masked('A', 'Mask'), masked('B', 'Mask'), row('Bottom'));

  it('descendants, layerDepth e checkLayerTree com máscara', () => {
    const t = group();
    expect(descendants(t, 1)).toEqual([2, 3]);
    expect(descendants(t, 2)).toEqual([]);
    expect(t.layers.map((_, i) => layerDepth(t, i))).toEqual([0, 0, 1, 1, 0]);
    expect(maskOf(t, 2)).toBe(1);
    expect(maskOf(t, 3)).toBe(1);
    expect(maskOf(t, 1)).toBeNull();
    expect(checkLayerTree(t.layers)).toBeNull();
    // A máscara guarda as mascaradas como a pasta guarda as filhas, e as duas dentro de uma pasta dão dois níveis.
    const inFolder = tl(folder('F'), mask('M', { parentId: 'F' }), masked('A', 'M'), row('X', { parentId: 'F' }));
    expect(descendants(inFolder, 0)).toEqual([1, 2, 3]);
    expect(inFolder.layers.map((_, i) => layerDepth(inFolder, i))).toEqual([0, 1, 2, 1]);
    expect(checkLayerTree(inFolder.layers)).toBeNull();
    // Árvore inválida: mascarada sem máscara, fora do bloco, dentro de pasta; comum, pasta ou máscara dentro de uma máscara.
    expect(checkLayerTree(tl(masked('A', 'X'), row('X')).layers)).toContain('[0].parent');
    expect(checkLayerTree(tl(row('A', { layerType: 'masked' })).layers)).toContain('needs its mask');
    expect(checkLayerTree(tl(folder('F'), row('A', { layerType: 'masked', parentId: 'F' })).layers)).toContain('must be a mask');
    expect(checkLayerTree(tl(mask('M'), row('A', { parentId: 'M' })).layers)).toContain('must be masked');
    expect(checkLayerTree(tl(mask('M'), mask('N', { parentId: 'M' })).layers)).toContain('must be masked');
    expect(checkLayerTree(tl(mask('M'), row('X'), masked('A', 'M')).layers)).toContain('[2].parent');
  });

  it('maskAbove e maskLinkBelow: o Masked só vale logo abaixo da máscara ou de uma mascarada dela, no mesmo nível', () => {
    const t = group();
    expect(maskAbove(t, 2)).toBeNull(); // já é mascarada
    expect(maskAbove(t, 4)).toBe(1);
    expect(maskAbove(t, 0)).toBeNull();
    expect(maskAbove(t, 1)).toBeNull(); // a máscara não vira mascarada
    const nested = tl(folder('F'), mask('M', { parentId: 'F' }), masked('A', 'M'), row('X', { parentId: 'F' }), row('Y'));
    expect(maskAbove(nested, 3)).toBe(1);
    expect(maskAbove(nested, 4)).toBeNull(); // a máscara está num nível acima... a de baixo está fora da pasta
    expect([0, 1, 2, 3, 4].map((i) => maskLinkBelow(t, i))).toEqual([false, true, true, false, false]);
  });

  it('layerMenuEnabled e layerMenuChecked com máscara', () => {
    const t = group();
    const plain = layerMenuEnabled(t, 0);
    expect(plain.has('Mask')).toBe(true);
    expect(plain.has('Show Masking')).toBe(false);
    expect(plain.has('Insert Folder')).toBe(true);
    expect(plain.has('Guide') && plain.has('Add Classic Motion Guide')).toBe(true);
    expect(layerMenuChecked(t, 0).size).toBe(0);
    const onMask = layerMenuEnabled(t, 1);
    expect(['Mask', 'Show Masking', 'Insert Folder', 'Collapse Folder'].every((i) => onMask.has(i as never))).toBe(true);
    expect(onMask.has('Guide') || onMask.has('Add Classic Motion Guide') || onMask.has('Expand Folder')).toBe(false);
    expect(layerMenuChecked(t, 1).has('Mask')).toBe(true);
    const onMasked = layerMenuEnabled(t, 2);
    expect(['Show Masking', 'Collapse Folder'].every((i) => onMasked.has(i as never))).toBe(true);
    expect(['Mask', 'Insert Folder', 'Guide', 'Add Classic Motion Guide'].some((i) => onMasked.has(i as never))).toBe(false);
    expect(layerMenuChecked(t, 2).size).toBe(0);
    // Delete Layer vale na máscara e na mascarada.
    expect(onMask.has('Delete Layer') && onMasked.has('Delete Layer')).toBe(true);
  });

  it('insertLayer e insertLayerBelow no grupo da máscara', () => {
    const t = group();
    // Com a mascarada atual a nova é mascarada da mesma máscara, logo acima dela; com a máscara atual é comum, acima da máscara.
    const onMasked = insertLayer(t, singleLayer(3), 'normal');
    expect(showTree(onMasked.timeline)).toEqual(['Top', 'Mask*', 'A~<Mask', 'Layer 6~<Mask', 'B~<Mask', 'Bottom']);
    expect(checkLayerTree(onMasked.timeline.layers)).toBeNull();
    const onMask = insertLayer(t, singleLayer(1), 'normal');
    expect(showTree(onMask.timeline)).toEqual(['Top', 'Layer 6', 'Mask*', 'A~<Mask', 'B~<Mask', 'Bottom']);
    // Insert Folder com a máscara atual põe a pasta acima dela; com a mascarada atual não faz nada.
    expect(showTree(insertLayer(t, singleLayer(1), 'folder')!.timeline).slice(0, 3)).toEqual(['Top', 'Folder 1/', 'Mask*']);
    expect(insertLayer(t, singleLayer(2), 'folder')).toBeNull();
    // insertLayerBelow: abaixo da máscara com mascaradas e de uma mascarada entra no grupo; abaixo da última mascarada, também; abaixo da comum, comum.
    expect(insertLayerBelow(t, 1, []).timeline.layers[2]).toMatchObject({ layerType: 'masked', parentId: 'Mask' });
    expect(insertLayerBelow(t, 2, []).timeline.layers[3]).toMatchObject({ layerType: 'masked', parentId: 'Mask' });
    expect(insertLayerBelow(t, 3, []).timeline.layers[4]).toMatchObject({ layerType: 'masked', parentId: 'Mask' });
    expect(insertLayerBelow(t, 0, []).timeline.layers[1]).toMatchObject({ layerType: 'normal', parentId: null });
    // A máscara sem mascaradas: a de baixo é comum.
    const alone = tl(mask('M'), row('X'));
    expect(insertLayerBelow(alone, 0, []).timeline.layers[1]).toMatchObject({ layerType: 'normal', parentId: null });
    for (const edited of [insertLayerBelow(t, 1, []).timeline, insertLayerBelow(t, 3, []).timeline]) expect(checkLayerTree(edited.layers)).toBeNull();
  });

  it('deleteLayers solta as mascaradas', () => {
    const t = tl(row('Top'), mask('Mask', { locked: true }), masked('A', 'Mask', { locked: true }), masked('B', 'Mask'), row('Bottom'));
    // Apagar a máscara: as mascaradas viram comuns no nível dela, cadeado como estava; não pergunta.
    expect(deleteNeedsConfirm(t, singleLayer(1))).toBe(false);
    const gone = deleteLayers(t, singleLayer(1))!;
    expect(showTree(gone.timeline)).toEqual(['Top', 'A!', 'B', 'Bottom']);
    expect(gone.timeline.layers.map((l) => l.layerType)).toEqual(['normal', 'normal', 'normal', 'normal']);
    expect(gone.layers.current).toBe(1);
    // Dentro de pasta, as soltas ficam na pasta.
    const inFolder = tl(folder('F'), mask('M', { parentId: 'F' }), masked('A', 'M'));
    expect(showTree(deleteLayers(inFolder, singleLayer(1))!.timeline)).toEqual(['F/', 'A<F']);
    // Apagar uma mascarada: as outras e a máscara ficam.
    expect(showTree(deleteLayers(t, singleLayer(2))!.timeline)).toEqual(['Top', 'Mask*!', 'B~<Mask', 'Bottom']);
    // A pasta com uma máscara dentro leva tudo (a pasta pergunta).
    expect(deleteNeedsConfirm(inFolder, singleLayer(0))).toBe(true);
    expect(deleteLayers(inFolder, singleLayer(0))).toBeNull();
    // Máscara e mascarada selecionadas juntas: somem as duas, as outras mascaradas soltam.
    expect(showTree(deleteLayers(t, sel(1, 2))!.timeline)).toEqual(['Top', 'B', 'Bottom']);
  });

  it('colunas não descem na máscara (só na pasta)', () => {
    const t = group();
    expect(toggleColumn(t, 1, 'lock', 'none').layers.map((l) => l.locked)).toEqual([false, true, false, false, false]);
    expect(toggleColumn(t, 1, 'eye', 'none').layers.map((l) => l.visible)).toEqual([true, false, true, true, true]);
    expect(setColumn(t, [1], 'lock', true).layers.map((l) => l.locked)).toEqual([false, true, false, false, false]);
    // Na pasta continua descendo, e a máscara dentro dela também leva as mascaradas.
    const inFolder = tl(folder('F'), mask('M', { parentId: 'F' }), masked('A', 'M'));
    expect(toggleColumn(inFolder, 0, 'lock', 'none').layers.map((l) => l.locked)).toEqual([true, true, true]);
  });

  it('layerDrop: a linha da máscara e o nível do mouse no fim do grupo', () => {
    const t = group();
    // Metade de baixo da linha da máscara com mascaradas: dentro dela (primeira mascarada).
    expect(layerDrop(t, { row: 1, fraction: 0.8 })).toEqual({ kind: 'into', folder: 1 });
    // A de cima da linha da primeira mascarada é a mesma lacuna; entre mascaradas, depois da primeira.
    expect(layerDrop(t, { row: 2, fraction: 0.2 })).toEqual({ kind: 'into', folder: 1 });
    expect(layerDrop(t, { row: 3, fraction: 0.2 })).toEqual({ kind: 'after', layer: 2 });
    expect(layerDrop(t, { row: 2, fraction: 0.8 })).toEqual({ kind: 'after', layer: 2 });
    // O meio da linha da máscara (< 0,5 = acima): depois da linha de cima.
    expect(layerDrop(t, { row: 1, fraction: 0.45 })).toEqual({ kind: 'after', layer: 0 });
    // No fim do grupo o nível do mouse escolhe: sem limite ou a partir do recuo, mascarada; mais à esquerda, comum depois do grupo.
    expect(layerDrop(t, { row: 3, fraction: 0.8 })).toEqual({ kind: 'after', layer: 3 });
    expect(layerDrop(t, { row: 3, fraction: 0.8 }, 1)).toEqual({ kind: 'after', layer: 3 });
    expect(layerDrop(t, { row: 3, fraction: 0.8 }, 0)).toEqual({ kind: 'after', layer: 1 });
    // O mesmo pela linha logo depois do grupo (metade de cima).
    expect(layerDrop(t, { row: 4, fraction: 0.2 }, 0)).toEqual({ kind: 'after', layer: 1 });
    expect(layerDrop(t, { row: 4, fraction: 0.2 }, 1)).toEqual({ kind: 'after', layer: 3 });
    // O vazio embaixo: só escolhe quando a lista termina num grupo.
    expect(layerDrop(t, 'below')).toEqual({ kind: 'end' });
    const ends = tl(row('Top'), mask('Mask'), masked('A', 'Mask'));
    expect(layerDrop(ends, 'below')).toEqual({ kind: 'after', layer: 2 });
    expect(layerDrop(ends, 'below', 0)).toEqual({ kind: 'after', layer: 1 });
    // A máscara sem mascaradas, metade de baixo: dentro se o nível alcança, senão depois dela.
    const lone = tl(mask('M'), row('X'));
    expect(layerDrop(lone, { row: 0, fraction: 0.8 }, 1)).toEqual({ kind: 'into', folder: 0 });
    expect(layerDrop(lone, { row: 0, fraction: 0.8 }, 0)).toEqual({ kind: 'after', layer: 0 });
    // Fora do fim de um grupo o x continua ignorado.
    expect(layerDrop(t, { row: 0, fraction: 0.8 }, 5)).toEqual(layerDrop(t, { row: 0, fraction: 0.8 }, 0));
    // O indicador: dentro da máscara no recuo dela + 1; depois do grupo no nível da máscara.
    expect(dropIndicator(t, { kind: 'into', folder: 1 })).toEqual({ row: 2, depth: 1 });
    expect(dropIndicator(t, { kind: 'after', layer: 1 })).toEqual({ row: 4, depth: 0 });
    expect(dropIndicator(t, { kind: 'after', layer: 3 })).toEqual({ row: 4, depth: 1 });
  });

  it('moveLayers: o tipo pelo destino; pasta ou máscara não entram num grupo', () => {
    const t = group();
    // Uma comum solta dentro do grupo vira mascarada (o cadeado não muda); fora dele, a mascarada vira comum.
    const into = moveLayers(t, singleLayer(0), 0, { kind: 'after', layer: 3 })!;
    expect(showTree(into.timeline)).toEqual(['Mask*', 'A~<Mask', 'B~<Mask', 'Top~<Mask', 'Bottom']);
    expect(checkLayerTree(into.timeline.layers)).toBeNull();
    const firstChild = moveLayers(t, singleLayer(4), 4, { kind: 'into', folder: 1 })!;
    expect(showTree(firstChild.timeline)).toEqual(['Top', 'Mask*', 'Bottom~<Mask', 'A~<Mask', 'B~<Mask']);
    const out = moveLayers(t, singleLayer(2), 2, { kind: 'start' })!;
    expect(showTree(out.timeline)).toEqual(['A', 'Top', 'Mask*', 'B~<Mask', 'Bottom']);
    // Arrastar a máscara leva as mascaradas, como uma pasta.
    const whole = moveLayers(t, singleLayer(1), 1, { kind: 'start' })!;
    expect(showTree(whole.timeline)).toEqual(['Mask*', 'A~<Mask', 'B~<Mask', 'Top', 'Bottom']);
    expect([...whole.layers.selected]).toEqual([0, 1, 2].slice(0, 1));
    // Pasta e máscara não entram num grupo de máscara.
    const withFolder = tl(folder('F'), mask('M'), masked('A', 'M'));
    expect(moveLayers(withFolder, singleLayer(0), 0, { kind: 'after', layer: 2 })).toBeNull();
    const two = tl(mask('M1'), mask('M2'), masked('A', 'M2'));
    expect(moveLayers(two, singleLayer(0), 0, { kind: 'after', layer: 2 })).toBeNull();
    // Mascarada solta logo depois dela mesma (t7): continua no lugar e devolve a lista nova (o original grava Move Layers); uma comum, nada.
    const same = moveLayers(t, singleLayer(3), 3, { kind: 'after', layer: 3 })!;
    expect(showTree(same.timeline)).toEqual(showTree(t));
    expect(same.timeline).not.toBe(t);
    expect(moveLayers(t, singleLayer(0), 0, { kind: 'after', layer: 0 })).toBeNull();
    // A comum que já estava embaixo da máscara solta ao lado do grupo muda de tipo mesmo sem mudar de lugar.
    const edge = moveLayers(t, singleLayer(4), 4, { kind: 'after', layer: 3 })!;
    expect(showTree(edge.timeline)).toEqual(['Top', 'Mask*', 'A~<Mask', 'B~<Mask', 'Bottom~<Mask']);
  });

  it('layerTypeOptions e applyLayerProperties com Mask e Masked', () => {
    const t = group();
    const types = (i: number) => layerTypeOptions(t, i);
    expect(types(0)).toEqual({ Normal: 'enabled', Mask: 'enabled', Masked: 'disabled', Folder: 'enabled', Guide: 'enabled', Guided: 'hidden' });
    expect(types(1)).toEqual({ Normal: 'enabled', Mask: 'enabled', Masked: 'disabled', Folder: 'disabled', Guide: 'disabled', Guided: 'hidden' });
    expect(types(2)).toEqual({ Normal: 'enabled', Mask: 'disabled', Masked: 'enabled', Folder: 'disabled', Guide: 'disabled', Guided: 'hidden' });
    // A comum logo abaixo da última mascarada pode virar mascarada.
    expect(types(4).Masked).toBe('enabled');
    const props = (i: number, o: Partial<ReturnType<typeof layerPropertiesOf>>) => ({ ...layerPropertiesOf(t.layers[i]!), ...o });
    // Mask só muda o tipo: a de baixo continua comum e nada trava.
    const asMask = applyLayerProperties(t, 0, props(0, { layerType: 'mask' }))!;
    expect(showTree(asMask)).toEqual(['Top*', 'Mask*', 'A~<Mask', 'B~<Mask', 'Bottom']);
    // Masked prende à máscara de cima sem travar nem mudar de lugar.
    const asMasked = applyLayerProperties(t, 4, props(4, { layerType: 'masked' }))!;
    expect(showTree(asMasked)).toEqual(['Top', 'Mask*', 'A~<Mask', 'B~<Mask', 'Bottom~<Mask']);
    expect(asMasked.layers[4]!.locked).toBe(false);
    // Normal na máscara solta todas; na última mascarada fica no lugar; na do meio vai para depois do grupo.
    expect(showTree(applyLayerProperties(t, 1, props(1, { layerType: 'normal' }))!)).toEqual(['Top', 'Mask', 'A', 'B', 'Bottom']);
    expect(showTree(applyLayerProperties(t, 3, props(3, { layerType: 'normal' }))!)).toEqual(['Top', 'Mask*', 'A~<Mask', 'B', 'Bottom']);
    expect(showTree(applyLayerProperties(t, 2, props(2, { layerType: 'normal' }))!)).toEqual(['Top', 'Mask*', 'B~<Mask', 'A', 'Bottom']);
    for (const edited of [asMask, asMasked, applyLayerProperties(t, 2, props(2, { layerType: 'normal' }))!]) expect(checkLayerTree(edited.layers)).toBeNull();
    // O tipo que a janela desabilita é ignorado e o resto aplica; sem outra mudança, null.
    expect(applyLayerProperties(t, 0, props(0, { layerType: 'masked' }))).toBeNull();
    expect(showTree(applyLayerProperties(t, 0, props(0, { layerType: 'masked', locked: true }))!)[0]).toBe('Top!');
    expect(applyLayerProperties(t, 1, props(1, { layerType: 'folder' }))).toBeNull();
    expect(applyLayerProperties(t, 2, props(2, { layerType: 'mask' }))).toBeNull();
  });
});

describe('camadas Guide', () => {
  const guide = (name: string, o: Partial<Layer> = {}) => row(name, { layerType: 'guide', ...o });
  const guided = (name: string, parentId: string, o: Partial<Layer> = {}) => row(name, { layerType: 'guided', parentId, ...o });
  const mask = (name: string, o: Partial<Layer> = {}) => row(name, { layerType: 'mask', ...o });
  const mark = (l: Layer) => (l.layerType === 'guide' ? '+' : l.layerType === 'guided' ? '^' : l.layerType === 'mask' ? '*' : l.layerType === 'masked' ? '~' : isFolder(l) ? '/' : '');
  const showTree = (t: Timeline) => t.layers.map((l) => `${l.name}${mark(l)}${l.parentId ? `<${l.parentId}` : ''}${l.locked ? '!' : ''}`);
  const props = (t: Timeline, i: number, o: Partial<ReturnType<typeof layerPropertiesOf>>) => ({ ...layerPropertiesOf(t.layers[i]!), ...o });
  /** [Top, Guide+, A^, B^, Bottom]: a guia com duas guiadas, uma comum em cima e uma embaixo. */
  const group = (): Timeline => tl(row('Top'), guide('Guide'), guided('A', 'Guide'), guided('B', 'Guide'), row('Bottom'));

  it('descendants, layerDepth, guideOf, isMotionGuide e checkLayerTree com guia', () => {
    const t = group();
    expect(descendants(t, 1)).toEqual([2, 3]);
    expect(descendants(t, 2)).toEqual([]);
    expect(t.layers.map((_, i) => layerDepth(t, i))).toEqual([0, 0, 1, 1, 0]);
    expect(guideOf(t, 2)).toBe(1);
    expect(guideOf(t, 1)).toBeNull();
    expect(isMotionGuide(t, 1)).toBe(true);
    expect(isMotionGuide(tl(guide('G'), row('X')), 0)).toBe(false); // guia comum
    expect(isMotionGuide(t, 0)).toBe(false);
    expect([0, 1, 2, 3, 4].map((i) => groupLinkBelow(t, i))).toEqual([false, true, true, false, false]);
    expect(checkLayerTree(t.layers)).toBeNull();
    // Em pasta: dois níveis para a guiada.
    const inFolder = tl(folder('F'), guide('G', { parentId: 'F' }), guided('A', 'G'), row('X', { parentId: 'F' }));
    expect(descendants(inFolder, 0)).toEqual([1, 2, 3]);
    expect(inFolder.layers.map((_, i) => layerDepth(inFolder, i))).toEqual([0, 1, 2, 1]);
    expect(checkLayerTree(inFolder.layers)).toBeNull();
    // Árvore inválida: guiada sem guia, fora do bloco, dentro de pasta; comum, pasta, máscara ou guia dentro de uma guia ou máscara.
    expect(checkLayerTree(tl(row('A', { layerType: 'guided' })).layers)).toContain('needs its guide');
    expect(checkLayerTree(tl(folder('F'), row('A', { layerType: 'guided', parentId: 'F' })).layers)).toContain('must be a guide');
    expect(checkLayerTree(tl(guide('G'), row('A', { parentId: 'G' })).layers)).toContain('must be guided');
    expect(checkLayerTree(tl(guide('G'), guide('H', { parentId: 'G' })).layers)).toContain('must be guided');
    expect(checkLayerTree(tl(guide('G'), mask('M', { parentId: 'G' })).layers)).toContain('must be guided');
    expect(checkLayerTree(tl(mask('M'), guide('G', { parentId: 'M' })).layers)).toContain('must be masked');
    expect(checkLayerTree(tl(guide('G'), row('X'), guided('A', 'G')).layers)).toContain('[2].parent');
  });

  it('layerMenuEnabled e layerMenuChecked com guia (Guide e Add Classic Motion Guide desabilitados na pasta)', () => {
    const t = group();
    const plain = layerMenuEnabled(t, 0);
    expect(plain.has('Guide') && plain.has('Add Classic Motion Guide') && plain.has('Mask')).toBe(true);
    const onGuide = layerMenuEnabled(t, 1);
    expect(onGuide.has('Guide')).toBe(true);
    expect(['Add Classic Motion Guide', 'Mask', 'Show Masking'].some((i) => onGuide.has(i as never))).toBe(false);
    expect(onGuide.has('Insert Folder') && onGuide.has('Collapse Folder')).toBe(true);
    const onGuided = layerMenuEnabled(t, 2);
    expect(['Guide', 'Add Classic Motion Guide', 'Mask', 'Show Masking', 'Insert Folder'].some((i) => onGuided.has(i as never))).toBe(false);
    expect(onGuided.has('Collapse Folder')).toBe(true);
    const onFolder = layerMenuEnabled(tl(folder('F'), row('X', { parentId: 'F' })), 0);
    expect(onFolder.has('Guide') || onFolder.has('Add Classic Motion Guide')).toBe(false);
    expect(layerMenuChecked(t, 1).has('Guide')).toBe(true);
    expect(layerMenuChecked(t, 0).has('Guide')).toBe(false);
    expect(layerMenuChecked(t, 2).size).toBe(0);
  });

  it('layerTypeOptions e applyLayerProperties com Guide e Guided', () => {
    const t = group();
    expect(layerTypeOptions(t, 0)).toEqual({ Normal: 'enabled', Mask: 'enabled', Masked: 'disabled', Folder: 'enabled', Guide: 'enabled', Guided: 'hidden' });
    expect(layerTypeOptions(t, 1)).toEqual({ Normal: 'enabled', Mask: 'disabled', Masked: 'disabled', Folder: 'disabled', Guide: 'enabled', Guided: 'hidden' });
    expect(layerTypeOptions(t, 2)).toEqual({ Normal: 'enabled', Mask: 'disabled', Masked: 'disabled', Folder: 'disabled', Guide: 'disabled', Guided: 'enabled' });
    // Comum → Guide só muda o tipo; Guided numa comum é ignorado (o Layer Properties só solta).
    expect(showTree(applyLayerProperties(t, 0, props(t, 0, { layerType: 'guide' }))!)[0]).toBe('Top+');
    expect(applyLayerProperties(t, 0, props(t, 0, { layerType: 'guided' }))).toBeNull();
    // Guia → Normal solta todas as guiadas, no nível dela.
    const freed = applyLayerProperties(t, 1, props(t, 1, { layerType: 'normal' }))!;
    expect(showTree(freed)).toEqual(['Top', 'Guide', 'A', 'B', 'Bottom']);
    expect(checkLayerTree(freed.layers)).toBeNull();
    // Guiada → Normal solta só ela; a do meio vai para logo depois do grupo.
    const one = applyLayerProperties(t, 2, props(t, 2, { layerType: 'normal' }))!;
    expect(showTree(one)).toEqual(['Top', 'Guide+', 'B^<Guide', 'A', 'Bottom']);
    expect(checkLayerTree(one.layers)).toBeNull();
    const last = applyLayerProperties(t, 3, props(t, 3, { layerType: 'normal' }))!;
    expect(showTree(last)).toEqual(['Top', 'Guide+', 'A^<Guide', 'B', 'Bottom']);
  });

  it('layerDrop e moveLayers com guia (tipo pelo destino, a guia leva as guiadas, pasta/máscara/guia não entram num grupo)', () => {
    const t = group();
    // A metade de baixo da linha da guia com guiadas é "dentro"; sem guiadas, só se o nível alcança.
    expect(layerDrop(t, { row: 1, fraction: 0.8 })).toEqual({ kind: 'into', folder: 1 });
    const bare = tl(row('Top'), guide('G'), row('Bottom'));
    expect(layerDrop(bare, { row: 1, fraction: 0.8 }, 0)).toEqual({ kind: 'after', layer: 1 });
    expect(layerDrop(bare, { row: 1, fraction: 0.8 }, 1)).toEqual({ kind: 'into', folder: 1 });
    // Fim do grupo: o nível escolhe a guiada ou a guia.
    expect(layerDrop(t, { row: 3, fraction: 0.8 }, 1)).toEqual({ kind: 'after', layer: 3 });
    expect(layerDrop(t, { row: 3, fraction: 0.8 }, 0)).toEqual({ kind: 'after', layer: 1 });
    // Comum solta dentro da guia vira guiada; guiada levada para fora vira comum.
    const into = moveLayers(t, singleLayer(4), 4, { kind: 'into', folder: 1 })!;
    expect(showTree(into.timeline)).toEqual(['Top', 'Guide+', 'Bottom^<Guide', 'A^<Guide', 'B^<Guide']);
    expect(checkLayerTree(into.timeline.layers)).toBeNull();
    const out = moveLayers(t, singleLayer(2), 2, { kind: 'after', layer: 4 })!;
    expect(showTree(out.timeline)).toEqual(['Top', 'Guide+', 'B^<Guide', 'Bottom', 'A']);
    // A guia leva as guiadas.
    const up = moveLayers(t, singleLayer(1), 1, { kind: 'start' })!;
    expect(showTree(up.timeline)).toEqual(['Guide+', 'A^<Guide', 'B^<Guide', 'Top', 'Bottom']);
    expect(checkLayerTree(up.timeline.layers)).toBeNull();
    // Pasta, máscara e guia não entram num grupo de guia.
    const mixed = tl(guide('G'), guided('A', 'G'), folder('F'), mask('M'), guide('H'));
    expect(moveLayers(mixed, singleLayer(2), 2, { kind: 'into', folder: 0 })).toBeNull();
    expect(moveLayers(mixed, singleLayer(3), 3, { kind: 'into', folder: 0 })).toBeNull();
    expect(moveLayers(mixed, singleLayer(4), 4, { kind: 'into', folder: 0 })).toBeNull();
    // Soltar uma guiada no próprio grupo sem mudar nada grava o passo vazio (como a mascarada).
    const same = moveLayers(t, singleLayer(3), 3, { kind: 'after', layer: 3 })!;
    expect(showTree(same.timeline)).toEqual(showTree(t));
  });

  it('insertLayer, insertLayerBelow e deleteLayers com guia', () => {
    const t = group();
    // Insert Layer com guiada atual: a nova nasce guiada; Insert Folder ali é null.
    const ins = insertLayer(t, singleLayer(2), 'normal');
    expect(showTree(ins.timeline).slice(0, 4)).toEqual(['Top', 'Guide+', 'Layer 6^<Guide', 'A^<Guide']);
    expect(insertLayer(t, singleLayer(2), 'folder')).toBeNull();
    // Com a guia atual a nova fica acima dela, fora do grupo.
    expect(showTree(insertLayer(t, singleLayer(1), 'normal').timeline).slice(0, 3)).toEqual(['Top', 'Layer 6', 'Guide+']);
    // Abaixo de uma guia com guiadas a nova entra no grupo.
    expect(showTree(insertLayerBelow(t, 1, [blankKeyframe(0, 1)]).timeline).slice(1, 4)).toEqual(['Guide+', 'Layer 6^<Guide', 'A^<Guide']);
    // Apagar a guia solta as guiadas, no nível dela, sem aviso.
    const del = deleteLayers(t, singleLayer(1))!;
    expect(showTree(del.timeline)).toEqual(['Top', 'A', 'B', 'Bottom']);
    expect(deleteNeedsConfirm(t, singleLayer(1))).toBe(false);
    expect(checkLayerTree(del.timeline.layers)).toBeNull();
  });

  it('insertGuideRow: acima da linha, no nível dela, com os contadores e a cor', () => {
    const t = tl(folder('F'), row('X', { parentId: 'F' }), row('Layer 1'));
    const before = layerCounters(t);
    const next = insertGuideRow(t, 1, 'Guide: X', [blankKeyframe(0, 4)]);
    expect(next.layers[1]).toMatchObject({ name: 'Guide: X', layerType: 'guide', parentId: 'F', visible: true, locked: false });
    expect(next.layers[1]!.keyframes).toEqual([blankKeyframe(0, 4)]);
    expect(next.layers[2]).toBe(t.layers[1]);
    // Gasta um número de "Layer N" e uma criação, como uma camada.
    expect(next.counters).toEqual({ layers: before.layers + 1, folders: before.folders, created: before.created + 1 });
    expect(next.layers[1]!.outlineColor).toBe(OUTLINE_COLORS[before.created % OUTLINE_COLORS.length]);
  });

  it('colunas não descem na guia: o cadeado e o olho da guia não passam às guiadas', () => {
    const t = group();
    const locked = toggleColumn(t, 1, 'lock', 'none');
    expect(showTree(locked)).toEqual(['Top', 'Guide+!', 'A^<Guide', 'B^<Guide', 'Bottom']);
    const hidden = toggleColumn(t, 1, 'eye', 'none');
    expect(hidden.layers.map((l) => l.visible)).toEqual([true, false, true, true, true]);
  });
});

describe('contadores de camada entre telas', () => {
  it('desfazer um passo de outra tela não mistura os contadores de camada das telas', () => {
    const one = newPresentation('p', FACTORY_DOCUMENT_DEFAULTS);
    const two = insertScreen(one, 'screen')!;
    // A tela 2 ganhou camadas (contador 4) e está atual; o documento restaurado tem a tela 1 atual.
    const busy = { ...two.doc, timelines: [{ ...two.doc.timelines[0]!, counters: { layers: 4, folders: 0, created: 4 } }] };
    const restored = switchScreen(busy, 'screen-2');
    const kept = keepCounters(busy, switchScreen(two.doc, 'screen-2'));
    expect(kept.timelines[0]!.counters).toBe(restored.timelines[0]!.counters);
    expect(screenTimeline(kept, two.id)!.counters).toEqual({ layers: 4, folders: 0, created: 4 });
  });
});

describe('frameOutlineColor', () => {
  it('frameOutlineColor: o keyframe troca vermelho e azul, o quadro do meio de um tween não', () => {
    const shapes = buildSymbolScene([['rect', [100, 100, 300, 250], '#ff0000', null], ['keyframe', 5], ['frame', 1]]).doc.timelines[0]!;
    const layer = { ...setKeyframeTween(shapes, 0, 0, {}).layers[0]!, outlineColor: '#ff800a' };
    expect([0, 2, 4].map((f) => frameOutlineColor(layer, f))).toEqual(['#0a80ff', '#ff800a', '#0a80ff']);
  });
});

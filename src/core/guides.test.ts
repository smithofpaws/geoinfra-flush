// Réguas e guias: o modelo, o dono, as guias na vista, o snap pelo documento, o Desfazer e a janela Edit Guides. A comparação com o
//
import { describe, expect, it } from 'vitest';
import { IDENTITY, translation, type Matrix } from './affine';
import { createDocument, createLayer, type Doc, type SymbolItem } from './document';
import {
  FACTORY_GUIDE_SETTINGS,
  GUIDE_ACCURACY_ITEMS,
  GUIDE_GESTURE_MARKS_CHANGED,
  addGuide,
  clearGuides,
  confirmGuidesDialog,
  guideOwner,
  guideSettingsOf,
  guideSnapOf,
  guideValueFromView,
  guidesInView,
  guidesOf,
  keepGuides,
  moveGuide,
  openGuidesDialog,
  pickGuide,
  quantizeGuide,
  removeGuide,
  rulersOn,
  setGuideSettings,
  setGuides,
  setRulers,
  type GuideOwner,
  type PlacedGuide,
} from './guides';
import { focusDocument, unfocusDocument } from './editInPlace';
import { symbolView, unSymbolView, type SymbolLevel } from './symbolEdit';

const SCENE: GuideOwner = { kind: 'scene' };
const SYM: GuideOwner = { kind: 'symbol', id: 'sym-1' };

function withSymbol(doc: Doc = createDocument()): Doc {
  const item: SymbolItem = { id: 'sym-1', name: 'Symbol 1', symbolType: 'graphic', timeline: { name: 'Symbol 1', layers: [createLayer(1)] } };
  return { ...doc, library: [item] };
}

const level = (mode: 'isolated' | 'inPlace', view: Matrix, symbolId = 'sym-1'): SymbolLevel => ({ symbolId, mode, entry: 1, view, outer: {} as never });

describe('setRulers: do documento, normalizado, mesmo objeto sem mudança', () => {
  it('documento novo sem réguas; ligar põe `rulers: true`, desligar tira a chave', () => {
    const doc = createDocument();
    expect(rulersOn(doc)).toBe(false);
    expect(setRulers(doc, false)).toBe(doc);
    const on = setRulers(doc, true);
    expect(on.rulers).toBe(true);
    expect(setRulers(on, true)).toBe(on);
    const off = setRulers(on, false);
    expect('rulers' in off).toBe(false);
    expect(off).toEqual(doc);
  });
});

describe('valores da janela: normalizados', () => {
  it('a fábrica some do objeto; um valor diferente fica e a cor é canônica', () => {
    const doc = createDocument();
    expect(guideSettingsOf(doc)).toEqual(FACTORY_GUIDE_SETTINGS);
    expect(setGuideSettings(doc, FACTORY_GUIDE_SETTINGS)).toBe(doc);
    const locked = setGuideSettings(doc, { ...FACTORY_GUIDE_SETTINGS, lock: true, color: '#FF0000FF' });
    expect(locked.guideSettings).toEqual({ ...FACTORY_GUIDE_SETTINGS, lock: true, color: '#ff0000' });
    expect(setGuideSettings(locked, { ...FACTORY_GUIDE_SETTINGS, lock: true, color: '#ff0000' })).toBe(locked);
    const back = setGuideSettings(locked, FACTORY_GUIDE_SETTINGS);
    expect('guideSettings' in back).toBe(false);
  });
  it('a lista de precisão: Must be close 4, Normal 10, Can be distant 16', () => {
    expect(GUIDE_ACCURACY_ITEMS.map((i) => [i.id, i.label, i.px])).toEqual([
      ['mustBeClose', 'Must be close', 4],
      ['normal', 'Normal', 10],
      ['canBeDistant', 'Can be distant', 16],
    ]);
  });
});

describe('addGuide no fim, no twip, liga o Show; com Lock cria', () => {
  it('acrescenta no fim da lista da cena, quantizada ao twip, sem tocar o resto', () => {
    const doc = createDocument();
    const a = addGuide(doc, SCENE, { direction: 'horizontal', at: 100.03 });
    expect(guidesOf(a, SCENE)).toEqual([{ direction: 'horizontal', at: 100.05 }]);
    const b = addGuide(a, SCENE, { direction: 'vertical', at: 200 });
    expect(guidesOf(b, SCENE).map((g) => g.direction)).toEqual(['horizontal', 'vertical']);
    expect(doc.timelines[0]!.guides).toBeUndefined();
    expect(quantizeGuide(0.025)).toBe(0.05);
  });
  it('com as guias escondidas criar liga o Show; com Lock cria sem mudar o Lock', () => {
    const hidden = setGuideSettings(createDocument(), { ...FACTORY_GUIDE_SETTINGS, show: false });
    const a = addGuide(hidden, SCENE, { direction: 'vertical', at: 10 });
    expect(guideSettingsOf(a).show).toBe(true);
    const locked = setGuideSettings(createDocument(), { ...FACTORY_GUIDE_SETTINGS, lock: true });
    const b = addGuide(locked, SCENE, { direction: 'vertical', at: 10 });
    expect(guidesOf(b, SCENE)).toHaveLength(1);
    expect(guideSettingsOf(b).lock).toBe(true);
  });
});

describe('moveGuide, removeGuide e duas no mesmo lugar', () => {
  it('mover troca a posição pelo índice; tirar remove; índice fora não muda nada', () => {
    let doc = addGuide(addGuide(createDocument(), SCENE, { direction: 'horizontal', at: 40 }), SCENE, { direction: 'vertical', at: 80 });
    const moved = moveGuide(doc, SCENE, 0, 55.26);
    expect(guidesOf(moved, SCENE)[0]).toEqual({ direction: 'horizontal', at: 55.25 });
    expect(moveGuide(doc, SCENE, 9, 1)).toBe(doc);
    expect(moveGuide(doc, SCENE, 0, 40)).toBe(doc);
    doc = removeGuide(moved, SCENE, 0);
    expect(guidesOf(doc, SCENE)).toEqual([{ direction: 'vertical', at: 80 }]);
    expect(removeGuide(doc, SCENE, 3)).toBe(doc);
  });
  it('duas guias no mesmo lugar continuam duas, na ordem de criação', () => {
    const doc = addGuide(addGuide(createDocument(), SCENE, { direction: 'horizontal', at: 100 }), SCENE, { direction: 'horizontal', at: 100 });
    expect(guidesOf(doc, SCENE)).toHaveLength(2);
  });
  it('a lista vazia tira o campo (nunca [])', () => {
    const doc = addGuide(createDocument(), SCENE, { direction: 'horizontal', at: 1 });
    const none = removeGuide(doc, SCENE, 0);
    expect('guides' in none.timelines[0]!).toBe(false);
    expect(none).toEqual(createDocument());
  });
});

describe('clearGuides esvazia também travadas e escondidas', () => {
  it('apaga todas do dono sem olhar Lock nem Show; sem guias devolve o mesmo objeto', () => {
    let doc = setGuideSettings(addGuide(createDocument(), SCENE, { direction: 'vertical', at: 9 }), { ...FACTORY_GUIDE_SETTINGS, lock: true, show: false });
    doc = clearGuides(doc, SCENE);
    expect(guidesOf(doc, SCENE)).toEqual([]);
    expect(clearGuides(doc, SCENE)).toBe(doc);
  });
  it('Clear Guides habilita só com guias do dono: guidesOf do dono vazio', () => {
    const doc = addGuide(withSymbol(), SYM, { direction: 'horizontal', at: 5 });
    expect(guidesOf(doc, SYM)).toHaveLength(1);
    expect(guidesOf(doc, SCENE)).toHaveLength(0);
    expect(guidesOf(doc, { kind: 'symbol', id: 'nao-existe' })).toEqual([]);
  });
});

describe('guideOwner e guidesInView: cena, grupo no lugar, instância no lugar, isolada', () => {
  const doc = addGuide(addGuide(withSymbol(), SCENE, { direction: 'horizontal', at: 100 }), SYM, { direction: 'vertical', at: 40 });

  it('na cena: dono = cena, guias como gravadas, nada esmaecido', () => {
    expect(guideOwner([])).toEqual(SCENE);
    const v = guidesInView(doc, []);
    expect(v.active).toEqual([{ direction: 'horizontal', at: 100, index: 0 }]);
    expect(v.faded).toEqual([]);
  });
  it('edição isolada: dono = símbolo, só as dele, sem a translação da vista', () => {
    const levels = [level('isolated', translation(275, 200))];
    expect(guideOwner(levels)).toEqual(SYM);
    const v = guidesInView(doc, levels);
    expect(v.active).toEqual([{ direction: 'vertical', at: 40, index: 0 }]);
    expect(v.faded).toEqual([]);
  });
  it('instância no lugar: as do símbolo ativas, as da cena esmaecidas (M da cena = identidade, menos a translação da vista)', () => {
    // O registro da instância em (100, 290) do palco: a guia h100 da cena cai em 100 − 290 na coordenada da vista.
    const levels = [level('inPlace', translation(100, 290))];
    const v = guidesInView(doc, levels);
    expect(v.active).toEqual([{ direction: 'vertical', at: 40, index: 0 }]);
    expect(v.faded).toEqual([{ direction: 'horizontal', at: 100 - 290, index: -1 }]);
  });
  it('instância escalada: a guia do símbolo usa a e d da matriz', () => {
    const doc2 = addGuide(withSymbol(), SYM, { direction: 'horizontal', at: 10 });
    const m: Matrix = { a: 2, b: 0, c: 0, d: 3, tx: 50, ty: 70 };
    expect(guidesInView(doc2, [level('inPlace', m)]).active).toEqual([{ direction: 'horizontal', at: 30, index: 0 }]);
  });
  it('instância dentro de símbolo isolado: as esmaecidas são as do símbolo de fora, na matriz dele', () => {
    const outerDoc: Doc = {
      ...doc,
      library: [
        ...doc.library!,
        { id: 'sym-2', name: 'Symbol 2', symbolType: 'graphic', timeline: { name: 'Symbol 2', layers: [createLayer(1)] } },
      ],
    };
    const withOuter = addGuide(outerDoc, { kind: 'symbol', id: 'sym-2' }, { direction: 'horizontal', at: 20 });
    const levels = [level('isolated', translation(275, 200), 'sym-2'), level('inPlace', translation(300, 230), 'sym-1')];
    expect(guidesInView(withOuter, levels).faded).toEqual([{ direction: 'horizontal', at: 20 + 200 - 230, index: -1 }]);
  });
});

describe('guideValueFromView inverte guidesInView', () => {
  it('no twip, dividindo por a ou d; matriz nula vale 1', () => {
    const levels = [level('inPlace', { a: 2, b: 0, c: 0, d: 4, tx: 10, ty: 20 })];
    expect(guideValueFromView(levels, 'vertical', [30, 0])).toBe(15);
    expect(guideValueFromView(levels, 'horizontal', [0, 30.1])).toBe(7.55);
    const flat = [level('inPlace', { a: 0, b: 0, c: 0, d: 0, tx: 0, ty: 0 })];
    expect(guideValueFromView(flat, 'vertical', [12.34, 0])).toBe(12.35);
    expect(guideValueFromView([], 'horizontal', [0, 99.999])).toBe(100);
  });
  it('ida e volta: o valor gravado volta à posição da vista', () => {
    const levels = [level('isolated', translation(275, 200))];
    const doc = addGuide(withSymbol(), SYM, { direction: 'vertical', at: guideValueFromView(levels, 'vertical', [37.5, 0]) });
    expect(guidesInView(doc, levels).active[0]!.at).toBe(37.5);
  });
});

describe('pickGuide: alcance, mais perto, empate a última', () => {
  const guides: PlacedGuide[] = [
    { direction: 'horizontal', at: 100, index: 0 },
    { direction: 'vertical', at: 100, index: 1 },
    { direction: 'horizontal', at: 102, index: 2 },
    { direction: 'horizontal', at: 98, index: 3 },
  ];
  it('pega a de dentro do alcance, a mais perto', () => {
    expect(pickGuide(guides, [500, 101.5], 3)).toBe(2);
    expect(pickGuide(guides, [100.5, 500], 3)).toBe(1);
    expect(pickGuide(guides, [500, 150], 3)).toBeNull();
  });
  it('empate de distância: a de maior índice (a última criada)', () => {
    expect(pickGuide(guides, [500, 100], 3)).toBe(0);
    expect(pickGuide(guides, [500, 100], 2)).toBe(0);
    const tie = [{ direction: 'horizontal', at: 10, index: 0 }, { direction: 'horizontal', at: 10, index: 4 }] as const;
    expect(pickGuide(tie, [0, 10], 1)).toBe(4);
  });
});

describe('guideSnapOf: raio pela precisão e pelo zoom; escondidas e travadas atraem; esmaecidas não', () => {
  const doc = addGuide(addGuide(createDocument(), SCENE, { direction: 'horizontal', at: 100 }), SCENE, { direction: 'vertical', at: 200 });
  it('null com o Snap to Guides desligado ou sem guias', () => {
    expect(guideSnapOf(createDocument(), [], 1)).toBeNull();
    expect(guideSnapOf(setGuideSettings(doc, { ...FACTORY_GUIDE_SETTINGS, snap: false }), [], 1)).toBeNull();
  });
  it('as listas por eixo e o raio = px da precisão × pixel', () => {
    expect(guideSnapOf(doc, [], 1)).toEqual({ horizontal: [100], vertical: [200], radius: 10 });
    expect(guideSnapOf(doc, [], 0.5)!.radius).toBe(5);
    expect(guideSnapOf(setGuideSettings(doc, { ...FACTORY_GUIDE_SETTINGS, accuracy: 'mustBeClose' }), [], 1)!.radius).toBe(4);
    expect(guideSnapOf(setGuideSettings(doc, { ...FACTORY_GUIDE_SETTINGS, accuracy: 'canBeDistant' }), [], 0.5)!.radius).toBe(8);
  });
  it('escondidas e travadas continuam atraindo', () => {
    const quiet = setGuideSettings(doc, { ...FACTORY_GUIDE_SETTINGS, show: false, lock: true });
    expect(guideSnapOf(quiet, [], 1)).toEqual({ horizontal: [100], vertical: [200], radius: 10 });
  });
  it('só as do dono: as esmaecidas da cena não atraem dentro do símbolo no lugar', () => {
    const d = addGuide(withSymbol(doc), SYM, { direction: 'vertical', at: 5 });
    expect(guideSnapOf(d, [level('inPlace', translation(0, 0))], 1)).toEqual({ horizontal: [], vertical: [5], radius: 10 });
    expect(guideSnapOf(withSymbol(doc), [level('inPlace', translation(0, 0))], 1)).toBeNull();
  });
});

describe('as lentes carregam as guias', () => {
  it('symbolView e unSymbolView: as guias do símbolo e da cena atravessam a lente sem mudar', () => {
    const doc = addGuide(addGuide(withSymbol(), SCENE, { direction: 'horizontal', at: 100 }), SYM, { direction: 'vertical', at: 40 });
    const levels = [level('isolated', translation(275, 200))];
    const view = symbolView(doc, levels);
    expect(view.timelines[0]!.guides).toEqual([{ direction: 'vertical', at: 40 }]);
    expect(unSymbolView(doc, levels, view)).toBe(doc);
  });
  it('symbolView com a parte linear da instância editada: a Timeline da vista leva as guias', () => {
    const doc = addGuide(withSymbol(), SYM, { direction: 'vertical', at: 40 });
    const levels = [level('inPlace', { a: 2, b: 0, c: 0, d: 2, tx: 5, ty: 5 })];
    const view = symbolView(doc, levels);
    expect(view.timelines[0]!.guides).toEqual([{ direction: 'vertical', at: 40 }]);
    expect(unSymbolView(doc, levels, view)).toBe(doc);
  });
  it('focusDocument e unfocusDocument (grupo no lugar) carregam as guias da cena', () => {
    const doc = addGuide(createDocument(), SCENE, { direction: 'horizontal', at: 100 });
    const focused = focusDocument(doc, { layer: 0, frame: 0, levels: [] } as never);
    expect(focused.timelines[0]!.guides).toEqual([{ direction: 'horizontal', at: 100 }]);
    expect(unfocusDocument(doc, { layer: 0, frame: 0, levels: [] } as never, focused).timelines[0]!.guides).toEqual([{ direction: 'horizontal', at: 100 }]);
  });
});

describe('keepGuides: réguas, valores e guias da cena (índice) e dos símbolos (id) ficam os de agora', () => {
  it('o Desfazer devolve o documento de antes, mas não as guias, as réguas nem os valores', () => {
    const before = withSymbol();
    let now = addGuide(addGuide(before, SCENE, { direction: 'horizontal', at: 100 }), SYM, { direction: 'vertical', at: 40 });
    now = setRulers(setGuideSettings(now, { ...FACTORY_GUIDE_SETTINGS, lock: true }), true);
    const kept = keepGuides(now, before);
    expect(guidesOf(kept, SCENE)).toEqual([{ direction: 'horizontal', at: 100 }]);
    expect(guidesOf(kept, SYM)).toEqual([{ direction: 'vertical', at: 40 }]);
    expect(kept.rulers).toBe(true);
    expect(guideSettingsOf(kept).lock).toBe(true);
  });
  it('mesmo objeto quando nada difere; guia que o presente não tem some do restaurado', () => {
    const doc = addGuide(createDocument(), SCENE, { direction: 'horizontal', at: 1 });
    expect(keepGuides(doc, doc)).toBe(doc);
    const restoredWithGuide = addGuide(createDocument(), SCENE, { direction: 'horizontal', at: 9 });
    expect(guidesOf(keepGuides(createDocument(), restoredWithGuide), SCENE)).toEqual([]);
  });
  it('nenhum gesto grava passo: as funções são puras (não tocam o documento de entrada)', () => {
    const doc = createDocument();
    const frozen = JSON.stringify(doc);
    addGuide(doc, SCENE, { direction: 'vertical', at: 3 });
    setRulers(doc, true);
    clearGuides(doc, SCENE);
    expect(JSON.stringify(doc)).toBe(frozen);
    expect(setGuides(doc, { kind: 'symbol', id: 'x' }, [{ direction: 'vertical', at: 1 }])).toBe(doc);
  });
  it('a tabela do que marca o documento: criar, mover, tirar e OK sim; Clear Guides, Show, Lock, Snap e Rulers não', () => {
    expect(GUIDE_GESTURE_MARKS_CHANGED).toEqual({ create: true, move: true, remove: true, dialogOk: true, clear: false, show: false, lock: false, snap: false, rulers: false });
  });
});

describe('a janela Edit Guides', () => {
  it('openGuidesDialog mostra os valores do documento, sem Clear All', () => {
    const doc = setGuideSettings(createDocument(), { ...FACTORY_GUIDE_SETTINGS, lock: true });
    expect(openGuidesDialog(doc)).toEqual({ settings: { ...FACTORY_GUIDE_SETTINGS, lock: true }, clearAll: false });
    expect(openGuidesDialog(createDocument()).settings).toBe(FACTORY_GUIDE_SETTINGS);
  });
  it('confirmGuidesDialog aplica tudo; clearAll só no OK; normaliza a fábrica', () => {
    const doc = addGuide(createDocument(), SCENE, { direction: 'vertical', at: 9 });
    const d = { settings: { color: '#FF0000', show: false, lock: true, snap: false, accuracy: 'canBeDistant' as const }, clearAll: false };
    const ok = confirmGuidesDialog(doc, SCENE, d);
    expect(guideSettingsOf(ok)).toEqual({ ...d.settings, color: '#ff0000' });
    expect(guidesOf(ok, SCENE)).toHaveLength(1);
    const cleared = confirmGuidesDialog(doc, SCENE, { ...d, clearAll: true });
    expect(guidesOf(cleared, SCENE)).toEqual([]);
    // Cancel: o chamador não chama; o documento de entrada não mudou.
    expect(guidesOf(doc, SCENE)).toHaveLength(1);
    expect('guideSettings' in confirmGuidesDialog(ok, SCENE, { settings: FACTORY_GUIDE_SETTINGS, clearAll: false })).toBe(false);
  });
  it('IDENTITY continua sendo a matriz da cena (sanidade da conta de guidesInView)', () => {
    expect(guidesInView(addGuide(createDocument(), SCENE, { direction: 'horizontal', at: 7 }), []).active[0]!.at).toBe(IDENTITY.d * 7);
  });
});

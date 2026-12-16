import { describe, expect, it } from 'vitest';
import { checkDocument } from '../checkDocument';
import { createDocument, frameContentAt, type Doc, type GroupElement, type Timeline } from '../document';
import { emptyShape } from '../shape';
import { screensDocument } from '../screensScenario';
import { createEmptySymbol, resolveInstances } from '../symbol';
import { textOf, type TextField } from './field';
import { fakeEnvironment, fakeFont, sampleField, sampleRun, textElement } from './fixtures';
import { enterAt, exitEdit, selectAllKey, typeText, type TextState } from './textFlow';
import { applyTextParams, fieldMarkers, isParamName, textParamNames, textParamWarningText, unknownParamsText, type TextParamsResult } from './textParams';
import { forEachText } from './walk';

// Fonte falsa com todo o ASCII visível (5 px por letra a 10 px): 'ç' e 'é' ficam sem desenho.
const ASCII = Object.fromEntries(Array.from({ length: 95 }, (_, i) => [32 + i, 500]));
const env = fakeEnvironment(fakeFont({ advances: ASCII }));

const run = (characters: string, over = {}) => sampleRun({ characters, face: 'Fake', postScript: 'Fake', size: 10, ...over });
const field = (runs: ReturnType<typeof run>[], over: Partial<TextField> = {}): TextField =>
  sampleField({ area: { minX: 0, minY: 0, maxX: 100, maxY: 12 }, autoExpand: false, lineType: 'multiline', runs, ...over });
const element = (f: TextField): GroupElement => textElement(f, { matrix: { a: 1, b: 0, c: 0, d: 1, tx: 10, ty: 10 } });
const doc = (...elements: GroupElement[]): Doc => withTimeline(createDocument('t.fla'), 0, elements);

/** Põe `elements` no 1º keyframe da camada 0 da cena `scene`. */
function withTimeline(d: Doc, scene: number, elements: readonly GroupElement[]): Doc {
  const t = d.timelines[scene]!;
  const layer = t.layers[0]!;
  const timelines = d.timelines.map((x, i) => (i === scene ? { ...t, layers: [{ ...layer, keyframes: [{ ...layer.keyframes[0]!, elements: [...elements] }, ...layer.keyframes.slice(1)] }, ...t.layers.slice(1)] } : x));
  return { ...d, timelines };
}
const params = (o: Record<string, string>): ReadonlyMap<string, string> => new Map(Object.entries(o));
const ok = (r: TextParamsResult) => {
  if (!r.ok) throw new Error(`esperava ok, veio erro: ${r.unknown.join(',')}`);
  return r;
};
const fieldAt = (d: Doc, i = 0): TextField => frameContentAt(d, 0, 0)!.elements[i]!.text!;
const runsOf = (f: TextField) => f.runs.map((r) => [r.characters, r.bold ? 'b' : '-', r.size]);

describe('textParams: os marcadores de um campo', () => {
  it('isParamName: letra ou _, depois letras, dígitos, _, - e . (Unicode)', () => {
    for (const good of ['area', '_x', 'título', 'a-b', 'a.b', 'a1', 'Ação_2']) expect(isParamName(good), good).toBe(true);
    for (const bad of ['', '1a', '-a', '.a', 'a b', 'a=b', 'a{', '{{a}}']) expect(isParamName(bad), bad).toBe(false);
  });

  it('fieldMarkers: nome, posições e trecho de cada {{nome}}; espaços dentro das chaves valem', () => {
    const f = field([run('Lote {{ area }} e {{título}}')]);
    expect(fieldMarkers(f)).toEqual([
      { name: 'area', start: 5, end: 15, run: 0, split: false },
      { name: 'título', start: 18, end: 28, run: 0, split: false },
    ]);
  });

  it('fieldMarkers: o que não tem forma de marcador fica de fora', () => {
    const f = field([run('{{}} {{1x}} {{a b}} {a} {{a} {{ a')]);
    expect(fieldMarkers(f)).toEqual([]);
  });

  it('fieldMarkers: o trecho é o do início do marcador; o que atravessa dois trechos é split', () => {
    const f = field([run('A {{x}} B '), run('{{y}}', { bold: true }), run('{{z'), run('}}', { size: 12 })]);
    expect(fieldMarkers(f).map((m) => [m.name, m.run, m.split])).toEqual([
      ['x', 0, false],
      ['y', 1, false],
      ['z', 2, true],
    ]);
  });

  it('textParamNames: marcadores inteiros de cenas, telas e símbolos e nomes de Dynamic/Input, ordenados e sem repetir', () => {
    const lib = createEmptySymbol(doc(), { name: 'Rotulo', type: 'graphic' });
    let d = lib.doc;
    d = { ...d, library: [{ ...d.library![0]!, timeline: tl(d.library![0]!.timeline, [element(field([run('{{dentro}} {{area}}')]))]) }] };
    d = withTimeline(d, 0, [
      element(field([run('{{titulo}} {{area}}')])),
      element(field([run('x')], { textType: 'dynamic', name: 'campo_1' })),
      element(field([run('x')], { textType: 'input', name: '' })),
      element(field([run('x')], { textType: 'static', name: 'estatico' })),
      element(field([run('{{partido'), run('}}', { bold: true })])),
    ]);
    expect(textParamNames(d)).toEqual(['area', 'campo_1', 'dentro', 'titulo']);
  });
});

/** A timeline de uma camada com `elements` no 1º keyframe. */
function tl(t: Timeline, elements: readonly GroupElement[]): Timeline {
  const layer = t.layers[0]!;
  return { ...t, layers: [{ ...layer, keyframes: [{ ...layer.keyframes[0]!, elements: [...elements] }, ...layer.keyframes.slice(1)] }, ...t.layers.slice(1)] };
}

describe('textParams: a troca', () => {
  it('troca só o marcador e mantém o estilo do trecho dele', () => {
    const d = doc(element(field([run('Area: '), run('{{area}}', { bold: true }), run(' m2')])));
    const r = ok(applyTextParams(d, params({ area: '12,5' }), env));
    expect(runsOf(fieldAt(r.doc))).toEqual([['Area: ', '-', 10], ['12,5', 'b', 10], [' m2', '-', 10]]);
    expect(r.warnings).toEqual([]);
  });

  it('marcador no meio de um trecho: o texto em volta fica no mesmo trecho', () => {
    const d = doc(element(field([run('Lote {{n}} de 9', { bold: true })])));
    const r = ok(applyTextParams(d, params({ n: '3' }), env));
    expect(runsOf(fieldAt(r.doc))).toEqual([['Lote 3 de 9', 'b', 10]]);
  });

  it('marcador que começa um trecho leva o estilo dele, não o do trecho de antes', () => {
    const d = doc(element(field([run('A '), run('{{n}} B', { bold: true, size: 14 })])));
    const r = ok(applyTextParams(d, params({ n: '1' }), env));
    expect(runsOf(fieldAt(r.doc))).toEqual([['A ', '-', 10], ['1 B', 'b', 14]]);
  });

  it('Dynamic e Input pelo nome de instância trocam o texto inteiro com o estilo do primeiro trecho', () => {
    for (const textType of ['dynamic', 'input'] as const) {
      const d = doc(element(field([run('Velho', { bold: true }), run(' texto', { size: 14 })], { textType, name: 'titulo' })));
      const r = ok(applyTextParams(d, params({ titulo: 'Lote 3' }), env));
      expect(runsOf(fieldAt(r.doc)), textType).toEqual([['Lote 3', 'b', 10]]);
    }
  });

  it('Static e campo sem nome não contam como campo nomeado', () => {
    const d = doc(element(field([run('a')], { textType: 'static', name: 'titulo' })), element(field([run('b')], { textType: 'dynamic', name: '' })));
    const r = applyTextParams(d, params({ titulo: 'x' }), env);
    expect(r).toMatchObject({ ok: false, unknown: ['titulo'], names: [] });
    expect(applyTextParams(d, params({ '': 'x' }), env).ok).toBe(false);
  });

  it('o marcador de um campo nomeado que recebe o valor não é procurado: o valor entra como está', () => {
    const d = doc(element(field([run('{{x}}')], { textType: 'dynamic', name: 'titulo' })), element(field([run('{{x}}')])));
    const r = ok(applyTextParams(d, params({ titulo: 'a {{x}} b', x: 'ZZ' }), env));
    expect(textOf(fieldAt(r.doc, 0))).toBe('a {{x}} b');
    expect(textOf(fieldAt(r.doc, 1))).toBe('ZZ');
  });

  it('o mesmo nome troca vários marcadores e vários campos', () => {
    const d = doc(
      element(field([run('{{n}} e {{n}} e {{m}}')])),
      element(field([run('{{n}}', { bold: true })])),
      element(field([run('?')], { textType: 'dynamic', name: 'n' })),
      element(field([run('?')], { textType: 'input', name: 'n' })),
    );
    const r = ok(applyTextParams(d, params({ n: '7', m: '8' }), env));
    expect([0, 1, 2, 3].map((i) => textOf(fieldAt(r.doc, i)))).toEqual(['7 e 7 e 8', '7', '7', '7']);
  });

  it('uma passada só: {{x}} dentro de um valor fica como texto', () => {
    const d = doc(element(field([run('{{a}} {{b}}')])));
    const r = ok(applyTextParams(d, params({ a: '{{b}}', b: 'B' }), env));
    expect(textOf(fieldAt(r.doc))).toBe('{{b}} B');
  });

  it('troca nos símbolos e as instâncias mostram o texto novo', () => {
    const made = createEmptySymbol(createDocument('t.fla'), { name: 'Rotulo', type: 'graphic' });
    const item = made.doc.library![0]!;
    const inside = element(field([run('{{area}}')]));
    let d: Doc = { ...made.doc, library: [{ ...item, timeline: tl(item.timeline, [inside]) }] };
    d = withTimeline(d, 0, [{ kind: 'group', shape: emptyShape(), elements: [], instance: { symbolId: made.symbolId, type: 'graphic' } }]);
    d = resolveInstances(d);
    const r = ok(applyTextParams(d, params({ area: '99' }), env));
    expect(textOf(r.doc.library![0]!.timeline.layers[0]!.keyframes[0]!.elements[0]!.text!)).toBe('99');
    const shown = frameContentAt(r.doc, 0, 0)!.elements[0]!;
    expect(textOf(shown.elements[0]!.text!)).toBe('99');
    expect(r.doc.library![0]!.timeline.layers[0]!.keyframes[0]!.elements[0]).toBe(shown.elements[0]);
  });

  it('troca dentro de grupos, mas não entra nas cópias das instâncias', () => {
    const inner = element(field([run('{{n}}')]));
    const grouped: GroupElement = { kind: 'group', shape: emptyShape(), elements: [{ kind: 'group', shape: emptyShape(), elements: [inner] }] };
    const r = ok(applyTextParams(doc(grouped), params({ n: '5' }), env));
    expect(textOf(frameContentAt(r.doc, 0, 0)!.elements[0]!.elements[0]!.elements[0]!.text!)).toBe('5');
  });

  it('troca em todas as cenas e nas telas guardadas', () => {
    const base = createDocument('t.fla');
    const d: Doc = { ...base, timelines: [tl(base.timelines[0]!, [element(field([run('1:{{n}}')]))]), { ...tl(base.timelines[0]!, [element(field([run('2:{{n}}')]))]), name: 'Scene 2' }] };
    const r = ok(applyTextParams(d, params({ n: 'X' }), env));
    expect(r.doc.timelines.map((t) => textOf(t.layers[0]!.keyframes[0]!.elements[0]!.text!))).toEqual(['1:X', '2:X']);

    const screens = screensDocument(1);
    const stored = screens.screens!.screens.find((s) => s.timeline)!;
    const withText: Doc = {
      ...screens,
      timelines: [tl(screens.timelines[0]!, [element(field([run('atual {{n}}')]))])],
      screens: { ...screens.screens!, screens: screens.screens!.screens.map((s) => (s === stored ? { ...s, timeline: tl(s.timeline!, [element(field([run('guardada {{n}}')]))]) } : s)) },
    };
    const out = ok(applyTextParams(withText, params({ n: 'Y' }), env));
    const seen: string[] = [];
    forEachText(out.doc, (e) => seen.push(textOf(e.text!)));
    expect(seen).toEqual(['atual Y', 'guardada Y']);
  });
});

describe('textParams: a área do campo', () => {
  const typed = (d: Doc, value: string): GroupElement => {
    let s: TextState = { doc: d, session: null, selection: null };
    s = enterAt(s, 0, 0, 0, 0).state;
    s = selectAllKey(s)!.state;
    s = typeText(s, value, env)!.state;
    s = exitEdit(s, env, false)!.state;
    return frameContentAt(s.doc, 0, 0)!.elements[0]!;
  };

  it('a área do campo trocado é a de digitar o mesmo texto e sair da edição', () => {
    const long = 'um texto bem longo que passa da largura do campo e quebra em varias linhas';
    const cases: [string, GroupElement, string][] = [
      ['largura fixa que quebra', element(field([run('{{n}}')], { textType: 'static' })), long],
      ['static que cresce', element(field([run('{{n}}')], { textType: 'static', autoExpand: true })), long],
      ['dynamic que cresce', element(field([run('?')], { textType: 'dynamic', name: 'n', autoExpand: true })), long],
      ['dynamic de largura fixa', element(field([run('?')], { textType: 'dynamic', name: 'n' })), long],
      ['input com duas linhas', element(field([run('?')], { textType: 'input', name: 'n' })), 'a\nb'],
      ['rolável guarda a altura', element(field([run('?')], { textType: 'dynamic', name: 'n', scrollable: true })), long + long],
    ];
    for (const [label, e, value] of cases) {
      const d = doc(e);
      const direct = frameContentAt(ok(applyTextParams(d, params({ n: value }), env)).doc, 0, 0)!.elements[0]!;
      expect(direct.text!.area, label).toEqual(typed(d, value).text!.area);
      expect(textOf(direct.text!), label).toBe(textOf(typed(d, value).text!));
    }
    // a largura fixa quebrou de verdade: a altura passou de uma linha
    const wrapped = ok(applyTextParams(doc(cases[0]![1]), params({ n: long }), env));
    expect(fieldAt(wrapped.doc).area.maxY).toBeGreaterThan(20);
  });
});

describe('textParams: erros, avisos e bordas', () => {
  it('parâmetro sem marcador nem campo é erro com a lista dos nomes do documento', () => {
    const d = doc(element(field([run('{{area}} {{titulo}}')])), element(field([run('x')], { textType: 'dynamic', name: 'campo_1' })));
    const r = applyTextParams(d, params({ area: '1', nada: '2', outro: '3' }), env);
    expect(r).toMatchObject({ ok: false, unknown: ['nada', 'outro'], names: ['area', 'campo_1', 'titulo'] });
  });

  it('marcador partido conta como ausente no erro', () => {
    const d = doc(element(field([run('{{partido'), run('}}', { bold: true })])));
    const r = applyTextParams(d, params({ partido: 'x' }), env);
    expect(r).toMatchObject({ ok: false, unknown: ['partido'], names: [] });
  });

  it('marcador sem parâmetro fica como está, com aviso e contagem', () => {
    const d = doc(element(field([run('{{a}} {{b}} {{b}}')])), element(field([run('{{b}}')])));
    const r = ok(applyTextParams(d, params({ a: '1' }), env));
    expect(textOf(fieldAt(r.doc, 0))).toBe('1 {{b}} {{b}}');
    expect(textOf(fieldAt(r.doc, 1))).toBe('{{b}}');
    expect(r.warnings).toEqual([{ kind: 'noValue', name: 'b', count: 3 }]);
  });

  it('marcador partido entre dois estilos não é trocado e avisa', () => {
    const d = doc(element(field([run('{{a}} {{par'), run('tido}}', { bold: true })])));
    const r = ok(applyTextParams(d, params({ a: '1' }), env));
    expect(textOf(fieldAt(r.doc))).toBe('1 {{partido}}');
    expect(r.warnings).toEqual([{ kind: 'split', name: 'partido', count: 1 }]);
  });

  it('valor com acento, aspas, {{ literal e quebra de linha', () => {
    const d = doc(element(field([run('{{v}}')])), element(field([run('?')], { textType: 'dynamic', name: 'w' })));
    const value = 'Ação "x" {{ y\nz\r\nw\tq';
    const r = ok(applyTextParams(d, params({ v: value, w: value }), env));
    for (const i of [0, 1]) expect(textOf(fieldAt(r.doc, i))).toBe('Ação "x" {{ y\rz\rwq');
  });

  it('Input com Max chars menor que o valor recebe o valor inteiro, com aviso', () => {
    const d = doc(element(field([run('?')], { textType: 'input', name: 'n', maxCharacters: 5 })), element(field([run('?')], { textType: 'input', name: 'm', maxCharacters: 50 })), element(field([run('?')], { textType: 'dynamic', name: 'k', maxCharacters: 2 })));
    const r = ok(applyTextParams(d, params({ n: 'abcdefgh', m: 'abcdefgh', k: 'abcdefgh' }), env));
    expect(textOf(fieldAt(r.doc, 0))).toBe('abcdefgh');
    expect(r.warnings).toEqual([{ kind: 'maxChars', name: 'n', max: 5, length: 8 }]);
  });

  it('letra que a fonte do trecho não tem avisa', () => {
    const embedded = { embedRanges: [1] };
    const d = doc(
      element(field([run('{{v}}')])),
      element(field([run('?')], { textType: 'dynamic', name: 'w', ...embedded })),
      element(field([run('?')], { textType: 'dynamic', name: 'dev' })),
      element(field([run('{{v}}')], { renderingMode: 'device' })),
    );
    const r = ok(applyTextParams(d, params({ v: 'Ação', w: 'Ação', dev: 'Ação' }), env));
    expect(textOf(fieldAt(r.doc, 0))).toBe('Ação');
    // Static pelo contorno e Dynamic com letras embutidas avisam (ç e ã uma vez cada); o de dispositivo é do sistema e não avisa.
    expect(r.warnings).toEqual([
      { kind: 'missingGlyphs', name: 'v', characters: 'çã' },
      { kind: 'missingGlyphs', name: 'w', characters: 'çã' },
    ]);
  });

  it('valor vazio deixa o campo vazio', () => {
    const d = doc(element(field([run('Velho', { bold: true })], { textType: 'dynamic', name: 'n' })), element(field([run('a {{x}} b')])));
    const r = ok(applyTextParams(d, params({ n: '', x: '' }), env));
    expect(frameContentAt(r.doc, 0, 0)!.elements).toHaveLength(2);
    expect(fieldAt(r.doc, 0).runs).toHaveLength(1);
    expect(textOf(fieldAt(r.doc, 0))).toBe('');
    expect(fieldAt(r.doc, 0).runs[0]!.bold).toBe(true);
    expect(textOf(fieldAt(r.doc, 1))).toBe('a  b');
  });

  it('não muda o documento recebido e sem troca devolve o mesmo', () => {
    const d = doc(element(field([run('{{a}} {{b}}')])), element(field([run('?')], { textType: 'dynamic', name: 'n' })));
    const before = JSON.stringify(d);
    const r = ok(applyTextParams(d, params({ a: 'um', n: 'dois' }), env));
    expect(r.doc).not.toBe(d);
    expect(JSON.stringify(d)).toBe(before);
    const none = ok(applyTextParams(d, params({}), env));
    expect(none.doc).toBe(d);
    expect(none.warnings).toEqual([{ kind: 'noValue', name: 'a', count: 1 }, { kind: 'noValue', name: 'b', count: 1 }]);
    const plain = doc(element(field([run('sem marcador')])));
    expect(ok(applyTextParams(plain, params({}), env))).toEqual({ ok: true, doc: plain, warnings: [] });
  });

  it('o documento trocado passa no checkDocument', () => {
    const d = doc(element(field([run('{{a}}')])), element(field([run('?')], { textType: 'input', name: 'n' })));
    const r = ok(applyTextParams(d, params({ a: 'Ação "x"\nz', n: '' }), env));
    expect(checkDocument(r.doc)).toEqual([]);
  });

  it('textos dos avisos e do erro', () => {
    expect(textParamWarningText({ kind: 'noValue', name: 'a', count: 1 })).toBe('Warning: {{a}} has no value and was left as it is.');
    expect(textParamWarningText({ kind: 'noValue', name: 'a', count: 3 })).toBe('Warning: {{a}} has no value and was left as it is (3 places).');
    expect(textParamWarningText({ kind: 'split', name: 'a', count: 2 })).toBe('Warning: {{a}} is split between two text styles and was not replaced (2 places).');
    expect(textParamWarningText({ kind: 'maxChars', name: 'n', max: 5, length: 8 })).toBe('Warning: "n" accepts at most 5 characters and the value has 8; it was entered whole.');
    expect(textParamWarningText({ kind: 'missingGlyphs', name: 'v', characters: 'çã' })).toBe('Warning: the font of "v" has no drawing for: ç ã.');
    expect(unknownParamsText(['x'], ['area', 'titulo'])).toBe('Error: no text in the document uses the parameter "x". Names that exist: area, titulo.');
    expect(unknownParamsText(['x', 'y'], [])).toBe('Error: no text in the document uses the parameters "x", "y". The document has no parameter names.');
  });
});

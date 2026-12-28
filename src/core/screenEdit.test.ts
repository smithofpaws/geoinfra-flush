import { describe, expect, it } from 'vitest';
import { IDENTITY } from './affine';
import { checkDocument, SAVED_DOCUMENT_RULES } from './checkDocument';
import { createDocument, FACTORY_DOCUMENT_DEFAULTS, type Doc, type Screen } from './document';
import { emptyHistory, record, redo, undo } from './history';
import { STEP_ACTIONS, stepRecord } from './historyPanel';
import { parseDocument, serializeDocument } from './nfl';
import { publishSettingsOf } from './publish';
import { copyScreens, planScreenPaste } from './screenClipboard';
import {
  canDeleteScreen,
  canDeleteScreens,
  cutScreens,
  deleteScreens,
  moveScreens,
  revealScreens,
  setScreensHidden,
  canInsertScreen,
  deleteScreen,
  INSERT_SCREEN_COMMANDS,
  insertScreen,
  moveScreen,
  newPresentation,
  nextScreenId,
  nextSlideName,
  renameScreen,
  screenDropAt,
  screenNameMessage,
  screenNameProblem,
  SLIDE_PARAMS,
  type ScreenDrop,
  type ScreenEdit,
  type ScreenNameProblem,
} from './screenEdit';
import { areScreensHidden, currentScreen, MAX_SCREEN_DEPTH, screenById, screenMatrix, screenOutlineRows, screenTimeline, switchScreen } from './screenTree';
import { screenTimeline as screenTimelineOf } from './screensScenario';

/** Congela o objeto inteiro: qualquer escrita nele passa a lançar (os módulos são ES e rodam em modo estrito). */
function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value as object)) deepFreeze(v);
  }
  return value;
}

type Spec = readonly (readonly [name: string, parent: string | null])[];
/** presentation > slide1, slide2 > slide2a: cada tela com um retângulo de posição própria (o desenho que vai e volta). */
const BASE: Spec = [['presentation', null], ['slide1', 'presentation'], ['slide2', 'presentation'], ['slide2a', 'slide2']];

/** Um documento de telas pela lista (pré-ordem, a mãe pelo nome); `current` é a tela atual e `offsets` dá a matriz de cada tela pelo nome. */
function tree(spec: Spec, current: string = spec[0]![0], offsets: Readonly<Record<string, readonly [number, number]>> = {}): Doc {
  const screens = spec.map(([name, parent], i): Screen => ({
    id: `screen-${i + 1}`,
    name,
    parent: parent === null ? null : `screen-${spec.findIndex((s) => s[0] === parent) + 1}`,
    screenType: 'Slide',
    className: 'mx.screens.Slide',
    matrix: { ...IDENTITY, tx: offsets[name]?.[0] ?? 0, ty: offsets[name]?.[1] ?? 0 },
    params: SLIDE_PARAMS,
    timeline: screenTimelineOf(name, [i * 10, 0, i * 10 + 5, 5]),
  }));
  // A atual perde a timeline guardada: ela fica em timelines[0].
  const at = screens.find((s) => s.name === current)!;
  const { timeline, ...bare } = at;
  return { ...createDocument('t.nfl'), timelines: [timeline!], screens: { sceneName: 'Scene 1', screens: screens.map((s) => (s === at ? bare : s)) } };
}

const names = (doc: Doc): readonly string[] => doc.screens!.screens.map((s) => s.name);
const shape = (doc: Doc): readonly (readonly [string, string | null])[] => doc.screens!.screens.map((s) => [s.name, s.parent === null ? null : screenById(doc, s.parent)!.name]);
const here = (doc: Doc): string => currentScreen(doc)!.name;
const edit = (e: ScreenEdit | { readonly problem: ScreenNameProblem } | null): ScreenEdit => {
  if (!e || 'problem' in e) throw new Error('sem edição');
  return e;
};

describe('a apresentação nova', () => {
  it('presentation > slide1 com o slide1 atual, 550 x 400, AS 2.0 e uma camada em cada tela', () => {
    const doc = newPresentation('Untitled-2', FACTORY_DOCUMENT_DEFAULTS);
    expect(shape(doc)).toEqual([['presentation', null], ['slide1', 'presentation']]);
    expect(here(doc)).toBe('slide1');
    expect([doc.name, doc.width, doc.height, doc.frameRate, doc.backgroundColor]).toEqual(['Untitled-2', 550, 400, 24, '#ffffff']);
    expect(publishSettingsOf(doc).script).toBe(2);
    expect(doc.screens!.sceneName).toBe('Scene 1');
    expect(doc.timelines.map((t) => [t.name, t.layers.map((l) => l.name)])).toEqual([['slide1', ['Layer 1']]]);
    expect(screenTimeline(doc, 'screen-1')!.layers.map((l) => l.name)).toEqual(['Layer 1']);
    expect(checkDocument(doc, 10, SAVED_DOCUMENT_RULES)).toEqual([]);
  });
  it('usa o tamanho, o fps e o fundo dos padrões do documento', () => {
    const doc = newPresentation('x', { ...FACTORY_DOCUMENT_DEFAULTS, width: 800, height: 600, frameRate: 12, backgroundColor: '#336699' });
    expect([doc.width, doc.height, doc.frameRate, doc.backgroundColor]).toEqual([800, 600, 12, '#336699']);
  });
});

describe('nomes e ids da tela nova', () => {
  it('slideN é o menor N que nenhuma tela do documento usa', () => {
    expect(nextSlideName(tree(BASE))).toBe('slide3');
    expect(nextSlideName(tree([['presentation', null], ['intro', 'presentation'], ['slide2', 'presentation']]))).toBe('slide1');
    expect(nextSlideName(newPresentation('x', FACTORY_DOCUMENT_DEFAULTS))).toBe('slide2');
    expect(nextSlideName(tree([['presentation', null], ['slide1', 'presentation'], ['Slide2', 'presentation']]))).toBe('slide2');
  });
  it('screen-<n> é 1 mais o maior n do documento', () => {
    expect(nextScreenId(tree(BASE))).toBe('screen-5');
    const doc = deleteScreen(tree(BASE, 'slide2'), 'screen-3')!.doc;
    expect(nextScreenId(doc)).toBe('screen-3');
  });
});

describe('inserir', () => {
  it('+ e Insert > Screen entram depois da atual e das filhas dela; com a raiz atual, última filha da raiz como Insert Nested Screen', () => {
    const cases: readonly [string, readonly (readonly [string, string | null])[], string][] = [
      ['slide1', [['presentation', null], ['slide1', 'presentation'], ['slide3', 'presentation'], ['slide2', 'presentation'], ['slide2a', 'slide2']], 'screen.insert'],
      ['slide2', [['presentation', null], ['slide1', 'presentation'], ['slide2', 'presentation'], ['slide2a', 'slide2'], ['slide3', 'presentation']], 'screen.insert'],
      ['slide2a', [['presentation', null], ['slide1', 'presentation'], ['slide2', 'presentation'], ['slide2a', 'slide2'], ['slide3', 'slide2']], 'screen.insert'],
      ['presentation', [['presentation', null], ['slide1', 'presentation'], ['slide2', 'presentation'], ['slide2a', 'slide2'], ['slide3', 'presentation']], 'screen.insertNested'],
    ];
    for (const [current, expected, action] of cases) {
      const out = edit(insertScreen(tree(BASE, current), 'screen'));
      expect(shape(out.doc), current).toEqual(expected);
      expect(out.action, current).toBe(action);
      expect(out.id, current).toBe('screen-5');
    }
  });
  it('Insert > Nested Screen entra como última filha; a mãe sem filhas passa a ter', () => {
    const cases: readonly [string, readonly (readonly [string, string | null])[]][] = [
      ['slide1', [['presentation', null], ['slide1', 'presentation'], ['slide3', 'slide1'], ['slide2', 'presentation'], ['slide2a', 'slide2']]],
      ['slide2', [['presentation', null], ['slide1', 'presentation'], ['slide2', 'presentation'], ['slide2a', 'slide2'], ['slide3', 'slide2']]],
      ['slide2a', [['presentation', null], ['slide1', 'presentation'], ['slide2', 'presentation'], ['slide2a', 'slide2'], ['slide3', 'slide2a']]],
      ['presentation', [['presentation', null], ['slide1', 'presentation'], ['slide2', 'presentation'], ['slide2a', 'slide2'], ['slide3', 'presentation']]],
    ];
    for (const [current, expected] of cases) {
      const out = edit(insertScreen(tree(BASE, current), 'nested'));
      expect(shape(out.doc), current).toEqual(expected);
      expect(out.action, current).toBe('screen.insertNested');
    }
    const lone = edit(insertScreen(tree(BASE, 'slide1'), 'nested')).doc;
    expect(screenOutlineRows(lone, new Set()).find((r) => r.name === 'slide1')!.hasChildren).toBe(true);
  });
  it('a tela nova vira a atual e a timeline da que saiu fica guardada', () => {
    const before = tree(BASE, 'slide1');
    const drawn = before.timelines[0]!;
    const out = edit(insertScreen(before, 'screen')).doc;
    expect(here(out)).toBe('slide3');
    expect(out.timelines).toHaveLength(1);
    expect(out.timelines[0]!.name).toBe('slide3');
    expect(out.timelines[0]!.layers.map((l) => [l.name, l.keyframes.length])).toEqual([['Layer 1', 1]]);
    expect(screenById(out, 'screen-2')!.timeline).toBe(drawn);
    expect(screenTimeline(out, 'screen-2')).toBe(drawn);
    expect(checkDocument(out, 10, SAVED_DOCUMENT_RULES)).toEqual([]);
  });
  it('a tela nova é Slide, mx.screens.Slide, com os cinco parâmetros e a matriz identidade', () => {
    const out = edit(insertScreen(tree(BASE, 'slide2a'), 'nested')).doc;
    const s = screenById(out, 'screen-5')!;
    expect([s.screenType, s.className, s.parent]).toEqual(['Slide', 'mx.screens.Slide', 'screen-4']);
    expect(s.matrix).toEqual(IDENTITY);
    expect(s.params.map((p) => p.name)).toEqual(['autoKeyNav', 'autoLoad', 'contentPath', 'overlayChildren', 'playHidden']);
    expect(s.instanceName).toBeUndefined();
    expect(s.componentXml).toBeUndefined();
  });
  it('o formulário não insere', () => {
    const doc = tree(BASE, 'slide1');
    const form: Doc = { ...doc, screens: { ...doc.screens!, screens: doc.screens!.screens.map((s, i) => (i === 0 ? { ...s, screenType: 'Form' as const } : s)) } };
    expect(canInsertScreen(form)).toBe(false);
    expect(insertScreen(form, 'screen')).toBeNull();
    expect(insertScreen(form, 'nested')).toBeNull();
    expect(canInsertScreen(doc)).toBe(true);
    expect(canInsertScreen(createDocument('x'))).toBe(false);
    expect(insertScreen(createDocument('x'), 'screen')).toBeNull();
  });
  it('inserir além do teto de níveis não faz nada', () => {
    const chain: Spec = [['presentation', null], ...Array.from({ length: MAX_SCREEN_DEPTH }, (_, i): readonly [string, string] => [`d${i + 1}`, i === 0 ? 'presentation' : `d${i}`])];
    const deepest = tree(chain, `d${MAX_SCREEN_DEPTH}`);
    expect(insertScreen(deepest, 'nested')).toBeNull();
    expect(insertScreen(deepest, 'screen')).not.toBeNull();
    const above = tree(chain, `d${MAX_SCREEN_DEPTH - 1}`);
    expect(insertScreen(above, 'nested')).not.toBeNull();
  });
  it('revealScreens tira das recolhidas as mães da tela e devolve o mesmo conjunto quando nada muda', () => {
    const doc = tree(BASE, 'slide2a');
    const collapsed = new Set(['screen-3', 'screen-2']);
    const open = revealScreens(doc, collapsed, ['screen-4']);
    expect([...open]).toEqual(['screen-2']);
    expect(revealScreens(doc, open, ['screen-4'])).toBe(open);
    expect(revealScreens(doc, collapsed, ['screen-3'])).toBe(collapsed);
    expect([...collapsed]).toEqual(['screen-3', 'screen-2']);
  });
});

describe('apagar', () => {
  it('apagar leva as filhas e o desenho; a atual passa à linha seguinte, senão à anterior', () => {
    // [apagada, atual antes, árvore depois, atual depois]
    const cases: readonly [string, readonly (readonly [string, string | null])[], string][] = [
      ['slide1', [['presentation', null], ['slide2', 'presentation'], ['slide2a', 'slide2']], 'slide2'],
      ['slide2', [['presentation', null], ['slide1', 'presentation']], 'slide1'],
      ['slide2a', [['presentation', null], ['slide1', 'presentation'], ['slide2', 'presentation']], 'slide2'],
    ];
    for (const [gone, expected, after] of cases) {
      const doc = tree(BASE, gone);
      const out = edit(deleteScreen(doc, doc.screens!.screens.find((s) => s.name === gone)!.id));
      expect(shape(out.doc), gone).toEqual(expected);
      expect(here(out.doc), gone).toBe(after);
      expect(out.action).toBe('screen.delete');
      expect(out.doc.timelines, gone).toHaveLength(1);
      expect(checkDocument(out.doc, 10, SAVED_DOCUMENT_RULES), gone).toEqual([]);
    }
    // Uma tela que não é a atual: a atual não muda, a timeline guardada some junto.
    const doc = tree(BASE, 'slide1');
    const out = edit(deleteScreen(doc, 'screen-3')).doc;
    expect(shape(out)).toEqual([['presentation', null], ['slide1', 'presentation']]);
    expect(here(out)).toBe('slide1');
    expect(out.timelines).toBe(doc.timelines);
    // A regra é a da linha do painel: no sl-deep a slide1a (última filha da slide1) passa à slide2; a slide2, à slide1a.
    const deep: Spec = [['presentation', null], ['slide1', 'presentation'], ['slide1a', 'slide1'], ['slide2', 'presentation'], ['slide2a', 'slide2']];
    expect(here(edit(deleteScreen(tree(deep, 'slide1a'), 'screen-3')).doc)).toBe('slide2');
    expect(here(edit(deleteScreen(tree(deep, 'slide2'), 'screen-4')).doc)).toBe('slide1a');
    expect(here(edit(deleteScreen(tree(deep, 'slide1'), 'screen-2')).doc)).toBe('slide2');
    expect(here(edit(deleteScreen(tree(deep, 'slide2a'), 'screen-5')).doc)).toBe('slide2');
  });
  it('a linha seguinte e a anterior são as visíveis: com a mãe recolhida, a seguinte é a irmã dela', () => {
    const deep: Spec = [['presentation', null], ['slide1', 'presentation'], ['slide1a', 'slide1'], ['slide2', 'presentation']];
    const doc = tree(deep, 'slide1');
    expect(here(edit(deleteScreen(doc, 'screen-2', new Set(['screen-2']))).doc)).toBe('slide2');
  });
  it('a raiz não se apaga', () => {
    const doc = tree(BASE, 'presentation');
    expect(canDeleteScreen(doc, 'screen-1')).toBe(false);
    expect(deleteScreen(doc, 'screen-1')).toBeNull();
    expect(canDeleteScreen(doc, 'screen-2')).toBe(true);
    expect(canDeleteScreen(doc, 'nope')).toBe(false);
    expect(deleteScreen(doc, 'nope')).toBeNull();
    expect(deleteScreen(createDocument('x'), 'screen-2')).toBeNull();
  });
});

describe('renomear', () => {
  const doc = tree(BASE, 'slide1');
  const problem = (name: string, id = 'screen-2') => screenNameProblem(doc, id, name);
  it('o renomear aceita acento, _, $ e maiúsculas e recusa vazio, espaço, hífen, ponto, dígito no começo e nome de outra tela em qualquer nível', () => {
    for (const ok of ['título', 'ação', 'a_b', 'a$b', 'Abc', '_x', '$y', 'a1', 'slide1']) expect(problem(ok), ok).toBeNull();
    expect(problem('')).toBe('blank');
    expect(problem('a b')).toBe('space');
    expect(problem(' ')).toBe('space');
    expect(problem('a-b')).toBe('identifier');
    expect(problem('Ensaio-PA')).toBe('identifier');
    expect(problem('a.b')).toBe('identifier');
    expect(problem('1abc')).toBe('identifierStart');
    expect(problem('slide2')).toBe('taken');
    expect(problem('slide2a')).toBe('taken');
    expect(problem('presentation')).toBe('taken');
    // O texto exato: maiúsculas contam.
    expect(problem('Slide2')).toBeNull();
    // A ordem dos avisos quando mais de um vale: vazio, espaço, dígito no começo, identificador, repetido.
    expect(problem('1 a')).toBe('space');
    expect(problem('1-a')).toBe('identifierStart');
  });
  it('o texto do aviso de cada recusa traz o nome digitado onde cabe', () => {
    expect(screenNameMessage('blank', '')).toBe('Type a name for the screen.');
    expect(screenNameMessage('space', 'a b')).toBe('Screen names cannot have spaces.');
    expect(screenNameMessage('taken', 'slide2')).toBe('The name "slide2" is already in use. Type a different name.');
    expect(screenNameMessage('identifier', 'a-b')).toBe('"a-b" cannot be a screen name: use letters, digits, _ and $ only.');
    expect(screenNameMessage('identifierStart', '1abc')).toBe('"1abc" cannot be a screen name: it starts with a digit.');
  });
  it('renomear muda o nome da instância e o da timeline; o mesmo nome não é passo', () => {
    const withInstance: Doc = { ...doc, screens: { ...doc.screens!, screens: doc.screens!.screens.map((s) => (s.name === 'slide1' ? { ...s, instanceName: 'velho' } : s)) } };
    // A atual: o nome da timeline em timelines[0].
    const out = edit(renameScreen(withInstance, 'screen-2', 'intro'));
    expect(out.action).toBe('screen.rename');
    expect(out.id).toBe('screen-2');
    expect(screenById(out.doc, 'screen-2')!.name).toBe('intro');
    expect(screenById(out.doc, 'screen-2')!.instanceName).toBeUndefined();
    expect(out.doc.timelines[0]!.name).toBe('intro');
    expect(here(out.doc)).toBe('intro');
    // Uma guardada: o nome da timeline dela.
    const other = edit(renameScreen(doc, 'screen-3', 'outra')).doc;
    expect(screenById(other, 'screen-3')!.timeline!.name).toBe('outra');
    expect(other.timelines).toBe(doc.timelines);
    // O mesmo nome, id inexistente: nenhum passo.
    expect(renameScreen(doc, 'screen-2', 'slide1')).toBeNull();
    expect(renameScreen(doc, 'nope', 'x')).toBeNull();
    // Recusado: o problema e o documento fica.
    expect(renameScreen(doc, 'screen-2', 'a b')).toEqual({ problem: 'space' });
    expect(renameScreen(doc, 'screen-2', 'slide2')).toEqual({ problem: 'taken' });
    // O nome de um arquivo com hífen não vira problema quando o texto não muda.
    const hyphen = edit(renameScreen(doc, 'screen-3', 'a_b')).doc;
    expect(renameScreen(hyphen, 'screen-3', 'a_b')).toBeNull();
  });
});

describe('soltar e mover', () => {
  const doc = tree(BASE, 'slide2a');
  const rows = screenOutlineRows(doc, new Set());
  const pointer = (row: number, lower: boolean, pastName: boolean) => ({ row, lower, pastName });
  const drop = (dragged: string, p: ReturnType<typeof pointer>, from: Doc = doc, list = rows) => screenDropAt(from, list, [dragged], p);

  it('soltar: fronteira pelo meio das linhas, dentro pelo x, a raiz só antes da primeira filha, abaixo de tudo no fim da raiz, com a marca de cada caso', () => {
    // A metade de cima do slide1 (A = a raiz): antes do slide1, com qualquer x.
    expect(drop('screen-4', pointer(1, false, false))).toEqual({ drop: { kind: 'before', target: 'screen-2' }, mark: { row: 1, edge: 'top', inside: false } });
    expect(drop('screen-4', pointer(1, false, true))?.drop).toEqual({ kind: 'before', target: 'screen-2' });
    // A metade de baixo da raiz é a mesma fronteira.
    expect(drop('screen-4', pointer(0, true, false))).toEqual({ drop: { kind: 'before', target: 'screen-2' }, mark: { row: 1, edge: 'top', inside: false } });
    // A metade de baixo do slide1: dentro (x depois do nome) ou depois dele.
    expect(drop('screen-4', pointer(1, true, true))).toEqual({ drop: { kind: 'into', target: 'screen-2' }, mark: { row: 1, edge: 'bottom', inside: true } });
    expect(drop('screen-4', pointer(1, true, false))).toEqual({ drop: { kind: 'after', target: 'screen-2' }, mark: { row: 1, edge: 'bottom', inside: false } });
    // A metade de cima do slide2: a fronteira slide1|slide2, dentro do slide1 ou antes do slide2.
    expect(drop('screen-4', pointer(2, false, true))).toEqual({ drop: { kind: 'into', target: 'screen-2' }, mark: { row: 1, edge: 'bottom', inside: true } });
    expect(drop('screen-4', pointer(2, false, false))).toEqual({ drop: { kind: 'after', target: 'screen-2' }, mark: { row: 1, edge: 'bottom', inside: false } });
    // Abaixo de todas as linhas: o fim da raiz, com a marca na borda de baixo da última filha da raiz (a slide2, não a slide2a).
    const flat = tree([['presentation', null], ['slide1', 'presentation'], ['slide2', 'presentation'], ['slide3', 'presentation']], 'slide1');
    const flatRows = screenOutlineRows(flat, new Set());
    expect(drop('screen-2', pointer(4, false, false), flat, flatRows)).toEqual({ drop: { kind: 'end' }, mark: { row: 3, edge: 'bottom', inside: false } });
    const below = drop('screen-2', pointer(4, true, true));
    expect(below).toEqual({ drop: { kind: 'end' }, mark: { row: 2, edge: 'bottom', inside: false } });
    // Com a árvore funda: o x à esquerda fica na metade de baixo da filha (depois dela).
    const deep = tree([['presentation', null], ['slide1', 'presentation'], ['slide1a', 'slide1'], ['slide2', 'presentation'], ['slide2a', 'slide2']], 'slide2a');
    const deepRows = screenOutlineRows(deep, new Set());
    expect(drop('screen-5', pointer(2, true, false), deep, deepRows)).toEqual({ drop: { kind: 'after', target: 'screen-3' }, mark: { row: 2, edge: 'bottom', inside: false } });
    expect(drop('screen-5', pointer(2, false, true), deep, deepRows)).toEqual({ drop: { kind: 'into', target: 'screen-2' }, mark: { row: 1, edge: 'bottom', inside: true } });
    expect(drop('screen-3', pointer(5, false, false), deep, deepRows)?.drop).toEqual({ kind: 'end' });
  });
  it('soltar recusa a raiz, a própria linha, as fronteiras dela, as descendentes e o mesmo lugar', () => {
    // A raiz não se move.
    expect(drop('screen-1', pointer(2, true, true))).toBeNull();
    // A metade de cima da raiz: nada.
    expect(drop('screen-4', pointer(0, false, true))).toBeNull();
    // A própria linha e as fronteiras que a tocam (slide1 arrastado).
    expect(drop('screen-2', pointer(1, true, true))).toBeNull();
    expect(drop('screen-2', pointer(1, false, false))).toBeNull();
    expect(drop('screen-2', pointer(2, false, false))).toBeNull();
    // A slide2a, filha única da slide2: nem pelas fronteiras dela nem pelo fim do painel.
    expect(drop('screen-4', pointer(3, false, false))).toBeNull();
    expect(drop('screen-4', pointer(3, true, true))).toBeNull();
    expect(drop('screen-4', pointer(4, false, false))).toBeNull();
    // As descendentes: a slide2 não entra na slide2a nem nela mesma.
    expect(drop('screen-3', pointer(3, true, true))).toBeNull();
    expect(drop('screen-3', pointer(3, false, false))).toBeNull();
    // Dentro de uma descendente (a fronteira que cai depois dela).
    const deep = tree([['presentation', null], ['slide1', 'presentation'], ['slide1a', 'slide1'], ['slide2', 'presentation']], 'slide1');
    const deepRows = screenOutlineRows(deep, new Set());
    expect(drop('screen-2', pointer(2, true, true), deep, deepRows)).toBeNull();
    // O mesmo lugar: a slide2 já é a última filha da raiz; a slide1, a primeira.
    expect(drop('screen-3', pointer(4, false, false))).toBeNull();
    expect(drop('screen-2', pointer(0, true, false))).toBeNull();
    // Linha que não existe.
    expect(drop('nope', pointer(1, true, true))).toBeNull();
  });
  it('mover leva as descendentes, fica atual e mantém o lugar no palco (screenMatrix igual antes e depois)', () => {
    const placed = tree(BASE, 'slide1', { presentation: [275, 180], slide1: [-25, 40], slide2: [-50, -15], slide2a: [-10, 0] });
    const into: ScreenDrop = { kind: 'into', target: 'screen-2' };
    const out = edit(moveScreen(placed, 'screen-4', into));
    expect(out.action).toBe('screen.move');
    expect(shape(out.doc)).toEqual([['presentation', null], ['slide1', 'presentation'], ['slide2a', 'slide1'], ['slide2', 'presentation']]);
    expect(here(out.doc)).toBe('slide2a');
    expect(screenMatrix(out.doc, 'screen-4')).toEqual(screenMatrix(placed, 'screen-4'));
    expect(screenById(out.doc, 'screen-4')!.matrix.tx).toBe(275 - 50 - 10 - (275 - 25));
    expect(screenTimeline(out.doc, 'screen-4')).toBe(screenTimeline(placed, 'screen-4'));
    expect(checkDocument(out.doc, 10, SAVED_DOCUMENT_RULES)).toEqual([]);

    // Com as descendentes: a slide2 (com a slide2a) vai para o começo da raiz.
    const first = edit(moveScreen(placed, 'screen-3', { kind: 'before', target: 'screen-2' }));
    expect(shape(first.doc)).toEqual([['presentation', null], ['slide2', 'presentation'], ['slide2a', 'slide2'], ['slide1', 'presentation']]);
    expect(here(first.doc)).toBe('slide2');
    // Irmãs: a matriz não muda.
    expect(screenById(first.doc, 'screen-3')!.matrix).toEqual(screenById(placed, 'screen-3')!.matrix);

    // As filhas ficam com a matriz local, e o que está entre as telas não se mexe: a slide2 dentro da slide2a? Não: ela é mãe dela.
    expect(moveScreen(placed, 'screen-3', { kind: 'into', target: 'screen-4' })).toBeNull();
    expect(moveScreen(placed, 'screen-3', { kind: 'into', target: 'screen-3' })).toBeNull();
    expect(moveScreen(placed, 'screen-1', { kind: 'into', target: 'screen-2' })).toBeNull();
    expect(moveScreen(placed, 'screen-3', { kind: 'before', target: 'screen-1' })).toBeNull();
    expect(moveScreen(placed, 'screen-3', { kind: 'into', target: 'nope' })).toBeNull();
    expect(moveScreen(placed, 'screen-3', { kind: 'end' })).toBeNull();
  });
  it('mover na grade de twips e mantém a matriz quando a mãe nova não inverte', () => {
    const odd = tree(BASE, 'slide1', { slide1: [10.123456, 0], slide2: [0, 0], slide2a: [0.1, 0.0333] });
    const out = edit(moveScreen(odd, 'screen-4', { kind: 'into', target: 'screen-2' }));
    const m = screenById(out.doc, 'screen-4')!.matrix;
    expect(m.tx * 20).toBeCloseTo(Math.round(m.tx * 20), 9);
    expect(m.ty * 20).toBeCloseTo(Math.round(m.ty * 20), 9);
    // Mãe com matriz singular: a matriz da tela fica como está.
    const flat = tree(BASE, 'slide1');
    const singular: Doc = { ...flat, screens: { ...flat.screens!, screens: flat.screens!.screens.map((s) => (s.name === 'slide1' ? { ...s, matrix: { a: 0, b: 0, c: 0, d: 0, tx: 5, ty: 6 } } : s)) } };
    const kept = edit(moveScreen(singular, 'screen-4', { kind: 'into', target: 'screen-2' }));
    expect(screenById(kept.doc, 'screen-4')!.matrix).toEqual(screenById(singular, 'screen-4')!.matrix);
  });
  it('mover além do teto de níveis não faz nada', () => {
    const chain: Spec = [['presentation', null], ...Array.from({ length: MAX_SCREEN_DEPTH }, (_, i): readonly [string, string] => [`d${i + 1}`, i === 0 ? 'presentation' : `d${i}`]), ['solta', 'presentation']];
    const doc = tree(chain, 'solta');
    const last = doc.screens!.screens.find((s) => s.name === `d${MAX_SCREEN_DEPTH}`)!.id;
    const solta = doc.screens!.screens.find((s) => s.name === 'solta')!.id;
    expect(moveScreen(doc, solta, { kind: 'into', target: last })).toBeNull();
    const before = doc.screens!.screens.find((s) => s.name === `d${MAX_SCREEN_DEPTH - 1}`)!.id;
    expect(moveScreen(doc, solta, { kind: 'into', target: before })).not.toBeNull();
  });
});

describe('Desfazer e Refazer', () => {
  const base = tree(BASE, 'slide1');
  const pasted = (d: Doc, mode: 'sibling' | 'nested'): ScreenEdit => {
    const plan = planScreenPaste(d, copyScreens(d, ['screen-3'], 1)!, mode, { target: 1 });
    if (plan?.kind !== 'tree') throw new Error('sem colagem');
    return plan.edit;
  };
  const actions: readonly (readonly [string, (d: Doc) => ScreenEdit])[] = [
    ['inserir', (d) => edit(insertScreen(d, 'screen'))],
    ['inserir aninhada', (d) => edit(insertScreen(d, 'nested'))],
    ['apagar', (d) => edit(deleteScreen(d, 'screen-2'))],
    ['renomear', (d) => edit(renameScreen(d, 'screen-2', 'intro'))],
    ['mover', (d) => edit(moveScreen(d, 'screen-4', { kind: 'into', target: 'screen-2' }))],
    ['inserir pelo tipo', (d) => edit(insertScreen(d, 'type'))],
    ['copiar', (d) => ({ doc: d, action: 'screen.copy', id: 'screen-3' })],
    ['cortar', (d) => edit(cutScreens(switchScreen(d, 'screen-3'), ['screen-3']))],
    ['colar', (d) => pasted(d, 'sibling')],
    ['colar aninhada', (d) => pasted(d, 'nested')],
    ['esconder', (d) => edit(setScreensHidden(d, ['screen-2'], false))],
  ];
  it('Ctrl+Z e Ctrl+Y de cada ação devolvem a árvore, o desenho de cada tela e a tela atual', () => {
    for (const [label, run] of actions) {
      const doc = deepFreeze(structuredClone(base));
      const out = run(doc);
      const h = record(emptyHistory<Doc>(), doc, stepRecord(out.action));
      expect(h.past.at(-1)!.name, label).toBe(STEP_ACTIONS[out.action]);
      const back = undo(h, out.doc)!;
      expect(back.present, label).toEqual(base);
      expect(shape(back.present), label).toEqual(shape(base));
      expect(here(back.present), label).toBe('slide1');
      for (const s of base.screens!.screens) expect(screenTimeline(back.present, s.id), `${label} ${s.name}`).toEqual(screenTimeline(base, s.id));
      const again = redo(back.history, back.present)!;
      expect(again.present, label).toEqual(out.doc);
      expect(here(again.present), label).toBe(here(out.doc));
    }
  });
  it('as ações não mudam o documento recebido (congelado) e cada uma é um passo com o nome do History', () => {
    const frozen = deepFreeze(structuredClone(base));
    const snapshot = structuredClone(base);
    for (const [label, run] of actions) {
      const out = run(frozen);
      // O Copy grava a linha com o documento igual.
      if (out.action !== 'screen.copy') expect(out.doc, label).not.toBe(frozen);
      expect(frozen, label).toEqual(snapshot);
    }
    expect(actions.map(([, run]) => STEP_ACTIONS[run(frozen).action])).toEqual(['Insert Screen', 'Insert Nested Screen', 'Delete Screen', 'Rename Screen', 'Move Screen', 'Insert Screen', 'Copy', 'Cut', 'Paste', 'Paste', 'Screen Property']);
  });
});

describe('o .nfl', () => {
  it('a apresentação criada e organizada grava e relê pelo .nfl igual, com a tela atual, e passa pelo checkDocument', () => {
    let doc = newPresentation('Untitled-3.nfl', FACTORY_DOCUMENT_DEFAULTS);
    doc = edit(insertScreen(doc, 'screen')).doc; // slide2
    doc = edit(insertScreen(doc, 'nested')).doc; // slide3 em slide2
    doc = edit(insertScreen(doc, 'screen')).doc; // slide4 em slide2, depois da slide3
    doc = edit(renameScreen(doc, 'screen-3', 'abertura')).doc;
    doc = edit(moveScreen(doc, 'screen-5', { kind: 'into', target: 'screen-2' })).doc;
    doc = edit(deleteScreen(doc, 'screen-4')).doc;
    const read = parseDocument(serializeDocument(doc), doc.name);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.doc).toEqual(doc);
    expect(here(read.doc)).toBe(here(doc));
    expect(shape(read.doc)).toEqual(shape(doc));
    expect(checkDocument(read.doc, 10, SAVED_DOCUMENT_RULES)).toEqual([]);
  });
  it('o slide novo é Slide, mx.screens.Slide, com os cinco parâmetros e a matriz identidade, e o .nfl o guarda assim', () => {
    const doc = edit(insertScreen(newPresentation('x', FACTORY_DOCUMENT_DEFAULTS), 'screen')).doc;
    const read = parseDocument(serializeDocument(doc), 'x.nfl');
    if (!read.ok) throw new Error('não leu');
    const s = screenById(read.doc, 'screen-3')!;
    expect([s.screenType, s.className]).toEqual(['Slide', 'mx.screens.Slide']);
    expect(s.matrix).toEqual(IDENTITY);
    expect(s.params).toEqual(SLIDE_PARAMS);
    expect(names(read.doc)).toEqual(['presentation', 'slide1', 'slide2']);
  });
});

describe('comandos do menu Insert', () => {
  it('Insert Screen insere ao lado da atual e Insert Nested Screen dentro dela; só esses dois comandos', () => {
    expect(INSERT_SCREEN_COMMANDS).toEqual({ 'Insert Screen': 'screen', 'Insert Nested Screen': 'nested' });
    expect(Object.keys(INSERT_SCREEN_COMMANDS).map((label) => STEP_ACTIONS[insertScreen(newPresentation('Untitled-1', FACTORY_DOCUMENT_DEFAULTS), INSERT_SCREEN_COMMANDS[label]!)!.action])).toEqual(['Insert Screen', 'Insert Nested Screen']);
  });
});

describe('Insert Screen Type e Hide Screen', () => {
  it('Insert Screen Type > Slide entra onde o Insert Screen entra e se chama Insert Screen também na raiz', () => {
    const doc = tree(BASE, 'slide2');
    expect(shape(edit(insertScreen(doc, 'type')).doc)).toEqual(shape(edit(insertScreen(doc, 'screen')).doc));
    const root = tree(BASE);
    const out = edit(insertScreen(root, 'type'));
    expect(out.doc).toEqual(edit(insertScreen(root, 'screen')).doc);
    expect([out.action, edit(insertScreen(root, 'screen')).action]).toEqual(['screen.insert', 'screen.insertNested']);
  });
  it('Hide Screen troca só a marca; a de nascença do tipo não fica gravada', () => {
    const doc = tree(BASE, 'slide1');
    const off = edit(setScreensHidden(doc, ['screen-3'], false));
    expect(off.action).toBe('screen.property');
    expect(screenById(off.doc, 'screen-3')!.hidden).toBe(false);
    expect([off.doc.timelines, here(off.doc), shape(off.doc)]).toEqual([doc.timelines, 'slide1', shape(doc)]);
    expect('hidden' in screenById(edit(setScreensHidden(off.doc, ['screen-3'], true)).doc, 'screen-3')!).toBe(false);
    expect(setScreensHidden(doc, ['screen-3'], true)).toBeNull();
    expect(setScreensHidden(doc, ['nope'], false)).toBeNull();
    // Vale na raiz e na atual.
    expect(edit(setScreensHidden(doc, ['screen-1'], false)).id).toBe('screen-1');
    expect(screenById(edit(setScreensHidden(doc, ['screen-2'], false)).doc, 'screen-2')!.hidden).toBe(false);
  });
});

describe('várias telas escolhidas', () => {
  // 1 presentation, 2 slide1, 3 slide1a, 4 slide2, 5 slide2a, 6 slide3.
  const SPEC: Spec = [['presentation', null], ['slide1', 'presentation'], ['slide1a', 'slide1'], ['slide2', 'presentation'], ['slide2a', 'slide2'], ['slide3', 'presentation']];
  const id = (n: number) => `screen-${n}`;
  const ids = (...n: number[]) => n.map(id);
  const made = (current = 'slide1') => tree(SPEC, current, { presentation: [275, 180], slide1: [-25, 40], slide1a: [10, 10], slide2: [-50, -15], slide3: [5, 0] });

  it('apagar várias tira cada uma com as filhas, poupa a raiz e escolhe a linha que sobra depois da mais alta', () => {
    const out = edit(deleteScreens(made(), ids(6, 2, 2, 9)));
    expect(names(out.doc)).toEqual(['presentation', 'slide2', 'slide2a']);
    expect([here(out.doc), out.id, out.action]).toEqual(['slide2', id(2), 'screen.delete']);
    // Sem linha depois: a logo antes. A atual de fora da escolha deixa de ser a atual.
    const tail = edit(deleteScreens(made(), ids(4, 6))).doc;
    expect([names(tail).join(' '), here(tail)]).toEqual(['presentation slide1 slide1a', 'slide1a']);
    const withRoot = edit(deleteScreens(made(), ids(1, 4)));
    expect([names(withRoot.doc).join(' '), here(withRoot.doc)]).toEqual(['presentation slide1 slide1a slide3', 'presentation']);
    expect(deleteScreens(made(), ids(1))).toBeNull();
    expect(deleteScreens(made(), [])).toBeNull();
    expect(edit(cutScreens(made(), ids(2, 6))).action).toBe('screen.cut');
    expect(checkDocument(out.doc, 10, SAVED_DOCUMENT_RULES)).toEqual([]);
  });
  it('todas menos a raiz: fica a raiz', () => {
    const out = edit(deleteScreens(made(), ids(2, 3, 4, 5, 6))).doc;
    expect([names(out).join(' '), here(out)]).toEqual(['presentation', 'presentation']);
  });
  it('apagar e cortar pedem a atual e uma escolhida fora da raiz', () => {
    expect(canDeleteScreens(made(), ids(1, 4))).toBe(true);
    expect(canDeleteScreens(made('presentation'), ids(1, 4))).toBe(false);
    expect(canDeleteScreens(made(), ids(1))).toBe(false);
  });
  it('a marca Hide Screen vai a todas, e o visto pede todas marcadas', () => {
    const doc = made();
    const off = edit(setScreensHidden(doc, ids(1, 4), false));
    expect([areScreensHidden(doc, ids(1, 4)), areScreensHidden(off.doc, ids(1, 4)), areScreensHidden(off.doc, ids(1, 2)), areScreensHidden(doc, [])]).toEqual([true, false, false, false]);
    expect(setScreensHidden(off.doc, ids(1, 4), false)).toBeNull();
    expect(off.id).toBe(id(1));
  });
  it('mover várias as põe seguidas na ordem do painel, sem trocar a atual e no mesmo lugar do palco', () => {
    const doc = made('slide2');
    const out = edit(moveScreens(doc, ids(6, 2), { kind: 'into', target: id(4) }));
    expect(shape(out.doc)).toEqual([['presentation', null], ['slide2', 'presentation'], ['slide2a', 'slide2'], ['slide1', 'slide2'], ['slide1a', 'slide1'], ['slide3', 'slide2']]);
    expect([here(out.doc), out.action, out.id]).toEqual(['slide2', 'screen.move', id(2)]);
    for (const n of ids(2, 3, 6)) expect(screenMatrix(out.doc, n)).toEqual(screenMatrix(doc, n));
    expect(checkDocument(out.doc, 10, SAVED_DOCUMENT_RULES)).toEqual([]);
  });
  it('mãe e filha escolhidas viram irmãs', () => {
    const doc = made();
    const out = edit(moveScreens(doc, ids(3, 2), { kind: 'after', target: id(4) })).doc;
    expect(shape(out)).toEqual([['presentation', null], ['slide2', 'presentation'], ['slide2a', 'slide2'], ['slide1', 'presentation'], ['slide1a', 'presentation'], ['slide3', 'presentation']]);
    expect(screenMatrix(out, id(3))).toEqual(screenMatrix(doc, id(3)));
  });
  it('mover várias recusa a raiz, o destino numa escolhida ou dentro dela, o mesmo lugar e o teto de níveis', () => {
    const doc = made();
    expect(moveScreens(doc, ids(1, 2), { kind: 'end' })).toBeNull();
    expect(moveScreens(doc, ids(2, 6), { kind: 'into', target: id(3) })).toBeNull();
    expect(moveScreens(doc, ids(2, 6), { kind: 'before', target: id(6) })).toBeNull();
    expect(moveScreens(doc, ids(4, 6), { kind: 'end' })).toBeNull();
    expect(moveScreens(doc, [], { kind: 'end' })).toBeNull();
    const chain: Spec = Array.from({ length: MAX_SCREEN_DEPTH + 1 }, (_, i) => [`s${i}`, i === 0 ? null : `s${i - 1}`] as const);
    const deep = tree([...chain, ['a', 's0'], ['b', 's0']]);
    const bottom = `screen-${MAX_SCREEN_DEPTH + 1}`;
    expect(moveScreens(deep, [`screen-${MAX_SCREEN_DEPTH + 2}`, `screen-${MAX_SCREEN_DEPTH + 3}`], { kind: 'into', target: bottom })).toBeNull();
  });
  it('soltar dentro da tela logo acima da arrastada', () => {
    const doc = made();
    const rows = screenOutlineRows(doc, new Set());
    // Metade de cima do slide3, à direita: dentro do slide2 é o mesmo lugar de nada; com o slide3 arrastado, entra depois do slide2a.
    expect(screenDropAt(doc, rows, ids(6), { row: 5, lower: false, pastName: true })).toEqual({ drop: { kind: 'into', target: id(5) }, mark: { row: 4, edge: 'bottom', inside: true } });
    const flat = tree([['presentation', null], ['slide1', 'presentation'], ['slide2', 'presentation'], ['slide3', 'presentation']], 'slide1');
    const flatRows = screenOutlineRows(flat, new Set());
    expect(screenDropAt(flat, flatRows, ids(4), { row: 3, lower: false, pastName: true })).toEqual({ drop: { kind: 'into', target: id(3) }, mark: { row: 2, edge: 'bottom', inside: true } });
    // A mesma fronteira à esquerda já é o lugar dela.
    expect(screenDropAt(flat, flatRows, ids(4), { row: 3, lower: false, pastName: false })).toBeNull();
  });
  it('três mil telas escolhidas: apagar, mover, esconder, copiar e o lugar de soltar em tempo linear', () => {
    const spec: Spec = [['r', null], ...Array.from({ length: 3001 }, (_, i) => [`t${i}`, 'r'] as const)];
    const doc = tree(spec, 't0');
    const all = doc.screens!.screens.slice(1, -1).map((s) => s.id);
    const rows = screenOutlineRows(doc, new Set(), new Set(all));
    const start = performance.now();
    const moved = edit(moveScreens(doc, all, { kind: 'end' }));
    screenDropAt(doc, rows, all, { row: rows.length, lower: false, pastName: false });
    deleteScreens(doc, all);
    setScreensHidden(doc, all, false);
    copyScreens(doc, all, 1);
    revealScreens(doc, new Set([moved.doc.screens!.screens[0]!.id]), all);
    expect(performance.now() - start).toBeLessThan(1000);
  });
  it('as ações com várias não mudam o documento recebido', () => {
    const doc = deepFreeze(made());
    expect(() => {
      deleteScreens(doc, ids(2, 4));
      cutScreens(doc, ids(3));
      moveScreens(doc, ids(2, 6), { kind: 'into', target: id(4) });
      setScreensHidden(doc, ids(2, 4), false);
    }).not.toThrow();
  });
});

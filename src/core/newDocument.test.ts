import { describe, expect, it } from 'vitest';
import { createDocument, FACTORY_DOCUMENT_DEFAULTS, type DocumentDefaults } from './document';
import { parseDocument, serializeDocument } from './nfl';
import { FACTORY_PAGE_SETUP, pageSetupOf } from './pageSetup';
import { FACTORY_PUBLISH, publishSettingsOf } from './publish';
import { newPresentation } from './screenEdit';
import { FACTORY_SHORTCUT_SET, commandsForKey } from './shortcuts';
import {
  DOCUMENT_TEMPLATES,
  FACTORY_NEW_DOCUMENT_MEMORY,
  NEW_DOCUMENT_TAB_ORDER,
  NEW_DOCUMENT_TYPES,
  TEMPLATE_CATEGORIES,
  createFromDialog,
  directNewRequest,
  newDocumentClick,
  newDocumentFrom,
  newDocumentKey,
  newDocumentOpening,
  newDocumentTitle,
  openNewDocumentDialog,
  parseNewDocumentMemory,
  requestOfType,
  serializeNewDocumentMemory,
  templatePreviewSize,
  templatesIn,
  type NewDocumentDialogState,
  type NewDocumentStep,
} from './newDocument';

const open = () => openNewDocumentDialog(FACTORY_NEW_DOCUMENT_MEMORY);
const openTemplates = () => openNewDocumentDialog({ ...FACTORY_NEW_DOCUMENT_MEMORY, tab: 'templates' });
const stateOf = (step: NewDocumentStep): NewDocumentDialogState => {
  if (step.kind !== 'state') throw new Error(`esperava state, veio ${step.kind}`);
  return step.state;
};

describe('New Document: Ctrl+N e a janela', () => {
  it('Ctrl+N continua dando File > New...', () => {
    expect(commandsForKey(FACTORY_SHORTCUT_SET, 'main', 'Ctrl+N').map((c) => c.id)).toEqual(['File > New...']);
  });

  it('abre na General, com AS 3.0 escolhido e o foco na lista de tipos', () => {
    const s = open();
    expect(s).toMatchObject({ tab: 'general', type: 'as3', focus: 'type', generalShown: true });
    expect(newDocumentTitle('general')).toBe('New Document');
    expect(newDocumentTitle('templates')).toBe('New from Template');
  });

  it('Templates: Print com 595 x 842 - A4 Portrait, título New from Template', () => {
    const s = openTemplates();
    expect(s).toMatchObject({ tab: 'templates', category: 'Print', template: 'a4-portrait', focus: 'category', generalShown: false });
    expect(TEMPLATE_CATEGORIES).toEqual(['Print']);
    expect(templatesIn('Print').map((t) => t.label)).toEqual(['595 x 842 - A4 Portrait']);
    expect(templatesIn('Nada')).toEqual([]);
  });

  it('opts força a aba e a categoria', () => {
    expect(openNewDocumentDialog(FACTORY_NEW_DOCUMENT_MEMORY, { tab: 'templates', category: 'Print' })).toMatchObject({ tab: 'templates', focus: 'category' });
  });

  it('Enter na lista, OK e duplo clique num tipo habilitado devolvem create; Esc e Cancel devolvem cancel', () => {
    const general = { kind: 'general', script: 3 } as const;
    expect(newDocumentKey(open(), { key: 'Enter' })).toMatchObject({ kind: 'create', request: general });
    expect(newDocumentClick(open(), { button: 'ok' })).toMatchObject({ kind: 'create', request: general });
    expect(newDocumentClick(open(), { type: 'as2' }, true)).toMatchObject({ kind: 'create', request: { kind: 'general', script: 2 } });
    expect(newDocumentKey(open(), { key: 'Escape' })).toEqual({ kind: 'cancel' });
    expect(newDocumentClick(open(), { button: 'cancel' })).toEqual({ kind: 'cancel' });
    const t = openTemplates();
    expect(newDocumentKey(t, { key: 'Enter' })).toMatchObject({ kind: 'create', request: { kind: 'template', template: 'a4-portrait' } });
    expect(newDocumentClick(t, { template: 'a4-portrait' }, true)).toMatchObject({ kind: 'create', request: { kind: 'template', template: 'a4-portrait' } });
    // Com o foco em Cancel o Enter cancela.
    expect(newDocumentKey({ ...open(), focus: 'cancel' }, { key: 'Enter' })).toEqual({ kind: 'cancel' });
  });

  it('a General lista AS 3.0, AS 2.0 e Flush Slide Presentation, AS 3.0 de fábrica, Description do escolhido', () => {
    expect(NEW_DOCUMENT_TYPES.map((t) => t.id)).toEqual(['as3', 'as2', 'slides']);
    expect(NEW_DOCUMENT_TYPES.map((t) => t.label)).toEqual(['Flush File (ActionScript 3.0)', 'Flush File (ActionScript 2.0)', 'Flush Slide Presentation']);
    expect(NEW_DOCUMENT_TYPES.map((t) => t.script)).toEqual([3, 2, 2]);
    expect(open().type).toBe('as3');
    expect(NEW_DOCUMENT_TYPES[0]!.description).toContain('ActionScript 3.0');
    expect(NEW_DOCUMENT_TYPES[1]!.description).toContain('ActionScript 2.0');
    expect(NEW_DOCUMENT_TYPES[0]!.description).not.toBe(NEW_DOCUMENT_TYPES[1]!.description);
    expect(NEW_DOCUMENT_TYPES[2]!.description).toContain('slide presentation');
    expect(new Set(NEW_DOCUMENT_TYPES.map((t) => t.description)).size).toBe(3);
  });

  it('teclado e mouse na lista de tipos: setas param nas pontas, Home/End, a letra F passa pelos três tipos e outra letra não muda, duplo clique cria, clique no vazio não muda a escolha', () => {
    const s = open();
    const key = (st: NewDocumentDialogState, k: Parameters<typeof newDocumentKey>[1]) => stateOf(newDocumentKey(st, k));
    const as2 = key(s, { key: 'ArrowDown' });
    const slides = key(as2, { key: 'ArrowDown' });
    expect(as2.type).toBe('as2');
    expect(slides.type).toBe('slides');
    expect(key(slides, { key: 'ArrowDown' }).type).toBe('slides');
    expect(key(as2, { key: 'ArrowUp' }).type).toBe('as3');
    expect(key(s, { key: 'ArrowUp' }).type).toBe('as3');
    expect(key(s, { key: 'End' }).type).toBe('slides');
    expect(key(slides, { key: 'Home' }).type).toBe('as3');
    expect(key(s, { key: 'Home' })).toEqual(s);
    // A letra escolhe o próximo que começa com ela (dando a volta), sem diferenciar maiúscula.
    expect(key(s, { key: 'Char', char: 'F' }).type).toBe('as2');
    expect(key(as2, { key: 'Char', char: 'f' }).type).toBe('slides');
    expect(key(slides, { key: 'Char', char: 'f' }).type).toBe('as3');
    expect(key(s, { key: 'Char', char: 'x' })).toEqual(s);
    expect(key(s, { key: 'Char' })).toEqual(s);
    expect(key(s, { key: 'Char', char: '' })).toEqual(s);
    // Foco em OK, Cancel e abas: Home, End e letra não mudam nada.
    for (const focus of ['ok', 'cancel', 'tabs'] as const) {
      for (const k of [{ key: 'Home' }, { key: 'End' }, { key: 'Char', char: 'f' }] as const) expect(key({ ...s, focus }, k)).toEqual({ ...s, focus });
    }
    // Templates: Home, End e letra nas duas listas (a letra olha o rótulo: "595 x ...", "Print").
    const t = openTemplates();
    expect(key(t, { key: 'Home' }).template).toBe('a4-portrait');
    expect(key(t, { key: 'Char', char: 'p' })).toEqual(t);
    expect(key(t, { key: 'Char', char: 'z' })).toEqual(t);
    const tl = { ...t, focus: 'template' as const };
    expect(key(tl, { key: 'End' }).template).toBe('a4-portrait');
    expect(key(tl, { key: 'Char', char: '5' }).template).toBe('a4-portrait');
    expect(key(tl, { key: 'Char', char: 'p' })).toEqual(tl);
    // Mouse: duplo clique cria, clique no vazio da lista só põe o foco, id de fora não muda nada.
    expect(newDocumentClick(s, { type: 'as2' }, true)).toMatchObject({ kind: 'create', request: { kind: 'general', script: 2 } });
    expect(stateOf(newDocumentClick({ ...s, focus: 'ok' }, { list: 'type' }))).toEqual({ ...s, focus: 'type' });
    expect(newDocumentClick(s, { type: 'air' as never }, true)).toEqual({ kind: 'state', state: s });
  });
});

describe('New Document: teclado e mouse', () => {
  it('Tab e Shift+Tab seguem a ordem de cada aba', () => {
    for (const tab of ['general', 'templates'] as const) {
      const order = NEW_DOCUMENT_TAB_ORDER[tab];
      let s = openNewDocumentDialog({ ...FACTORY_NEW_DOCUMENT_MEMORY, tab });
      const seen = [s.focus];
      for (let i = 1; i < order.length; i++) {
        s = stateOf(newDocumentKey(s, { key: 'Tab' }));
        seen.push(s.focus);
      }
      expect(seen).toEqual(order);
      expect(stateOf(newDocumentKey(s, { key: 'Tab' })).focus).toBe(order[0]);
      const first = openNewDocumentDialog({ ...FACTORY_NEW_DOCUMENT_MEMORY, tab });
      expect(stateOf(newDocumentKey(first, { key: 'Tab', shift: true })).focus).toBe('tabs');
    }
  });

  it('Ctrl+Tab troca de aba e põe o foco na primeira lista', () => {
    const t = stateOf(newDocumentKey({ ...open(), focus: 'cancel' }, { key: 'Tab', ctrl: true }));
    expect(t).toMatchObject({ tab: 'templates', focus: 'category' });
    expect(stateOf(newDocumentKey(t, { key: 'Tab', ctrl: true }))).toMatchObject({ tab: 'general', focus: 'type', generalShown: true });
  });

  it('setas entre OK e Cancel; outras teclas não mudam nada', () => {
    const ok = { ...open(), focus: 'ok' as const };
    expect(stateOf(newDocumentKey(ok, { key: 'ArrowDown' })).focus).toBe('cancel');
    expect(stateOf(newDocumentKey({ ...ok, focus: 'cancel' }, { key: 'ArrowUp' })).focus).toBe('ok');
    expect(stateOf(newDocumentKey(open(), { key: 'ArrowLeft' }))).toEqual(open());
  });

  it('esquerda e direita nas abas trocam de aba', () => {
    expect(stateOf(newDocumentKey({ ...open(), focus: 'tabs' }, { key: 'ArrowRight' })).tab).toBe('templates');
  });

  it('clique na aba, no vazio da lista e nos botões', () => {
    const t = stateOf(newDocumentClick(open(), { tab: 'templates' }));
    expect(t).toMatchObject({ tab: 'templates', focus: 'category' });
    expect(stateOf(newDocumentClick(open(), { list: 'type' })).type).toBe('as3');
    expect(stateOf(newDocumentClick(open(), { type: 'as2' })).type).toBe('as2');
    expect(stateOf(newDocumentClick(t, { template: 'a4-portrait' })).focus).toBe('template');
    expect(stateOf(newDocumentClick(t, { category: 'Print' })).focus).toBe('category');
  });
});

describe('New Document: o documento e o que a janela lembra', () => {
  const defaults = FACTORY_DOCUMENT_DEFAULTS;

  it('AS 3.0 é o createDocument de hoje com os padrões dados', () => {
    const custom: DocumentDefaults = { ...defaults, width: 320, height: 200, frameRate: 12, backgroundColor: '#336699' };
    expect(newDocumentFrom({ kind: 'general', script: 3 }, 'Untitled-4', custom)).toEqual(createDocument('Untitled-4', custom));
    expect(newDocumentFrom({ kind: 'general', script: 3 }, 'Untitled-4', defaults).publish).toBeUndefined();
  });

  it('AS 2.0 dá ao texto o Var de ActionScript 2.0', () => {
    const doc = newDocumentFrom({ kind: 'general', script: 2 }, 'Untitled-2', defaults);
    expect(publishSettingsOf(doc).script).toBe(2);
    expect(doc.publish).toEqual({ ...FACTORY_PUBLISH, script: 2 });
    const { publish: _p, ...rest } = doc;
    expect(rest).toEqual(createDocument('Untitled-2', defaults));
  });

  it('A4: 595 × 842, Page Setup A4 retrato, resto igual à General AS 3.0', () => {
    for (const d of [defaults, { ...defaults, width: 100, height: 100, frameRate: 30, backgroundColor: '#ff0000' }]) {
      const doc = newDocumentFrom({ kind: 'template', template: 'a4-portrait' }, 'Untitled-3', d);
      expect(doc).toMatchObject({ width: 595, height: 842, frameRate: d.frameRate, backgroundColor: d.backgroundColor, name: 'Untitled-3' });
      expect(pageSetupOf(doc)).toEqual(FACTORY_PAGE_SETUP);
      expect(doc.publish).toBeUndefined();
      expect(doc).toEqual(createDocument('Untitled-3', { ...d, width: 595, height: 842 }));
    }
    const back = parseDocument(serializeDocument(newDocumentFrom({ kind: 'template', template: 'a4-portrait' }, 'x', defaults)), 'x');
    expect(back.ok && [back.doc.width, back.doc.height]).toEqual([595, 842]);
    expect(back.ok && pageSetupOf(back.doc)).toEqual(FACTORY_PAGE_SETUP);
    expect(DOCUMENT_TEMPLATES[0]).toMatchObject({ paper: 'A4', orientation: 'portrait' });
  });

  it('templatePreviewSize: 120x240 -> 92x184, 300x250 -> 180x150, A4 -> 130x184', () => {
    expect(templatePreviewSize(120, 240)).toEqual({ width: 92, height: 184 });
    expect(templatePreviewSize(300, 250)).toEqual({ width: 180, height: 150 });
    expect(templatePreviewSize(595, 842)).toEqual({ width: 130, height: 184 });
  });

  it('createFromDialog: a aba da frente decide; a memória guarda a escolha de cada aba', () => {
    const as2 = { ...open(), type: 'as2' as const };
    expect(createFromDialog(as2)).toEqual({
      request: { kind: 'general', script: 2 },
      memory: { tab: 'general', type: 'as2', category: 'Print', template: 'a4-portrait' },
    });
    // Aberta na Templates com a General mostrada: o tipo da General é lembrado como estava.
    const shown = { ...openTemplates(), type: 'as2' as const, generalShown: true };
    expect(createFromDialog(shown).memory).toEqual({ tab: 'templates', type: 'as2', category: 'Print', template: 'a4-portrait' });
    // Capricho do original: a General não mostrada volta ao AS 3.0 ao criar um template.
    const unseen = { ...openTemplates(), type: 'as2' as const };
    expect(createFromDialog(unseen).memory.type).toBe('as3');
    expect(createFromDialog(unseen).request).toEqual({ kind: 'template', template: 'a4-portrait' });
  });

  it('Esc não grava; a janela que abre com a memória nova volta a ela', () => {
    const made = createFromDialog({ ...openTemplates(), generalShown: true, type: 'as2' as const }).memory;
    expect(openNewDocumentDialog(made)).toMatchObject({ tab: 'templates', type: 'as2', focus: 'category' });
    expect(newDocumentKey(open(), { key: 'Escape' })).toEqual({ kind: 'cancel' });
  });

  it('criar a apresentação pela janela pede presentation e lembra slides; Main > New e a partida New Document repetem', () => {
    const slides = { ...open(), type: 'slides' as const };
    expect(createFromDialog(slides)).toEqual({
      request: { kind: 'presentation' },
      memory: { tab: 'general', type: 'slides', category: 'Print', template: 'a4-portrait' },
    });
    expect(newDocumentClick(open(), { type: 'slides' }, true)).toMatchObject({ kind: 'create', request: { kind: 'presentation' }, memory: { type: 'slides' } });
    expect(requestOfType('slides')).toEqual({ kind: 'presentation' });
    expect(requestOfType('as2')).toEqual({ kind: 'general', script: 2 });
    expect(requestOfType('as3')).toEqual({ kind: 'general', script: 3 });
    // A janela que abre depois já traz o tipo escolhido, e o Main > New e a partida repetem o pedido.
    const made = createFromDialog(slides).memory;
    expect(openNewDocumentDialog(made).type).toBe('slides');
    expect(directNewRequest(made)).toEqual({ kind: 'presentation' });
    // Na aba Templates com a General mostrada, o tipo escolhido na General também fica lembrado.
    expect(createFromDialog({ ...openTemplates(), type: 'slides' as const, generalShown: true }).memory.type).toBe('slides');
    expect(createFromDialog({ ...openTemplates(), type: 'slides' as const }).memory.type).toBe('as3');
  });

  it('a apresentação nova é a de newPresentation: telas, AS 2.0 e os padrões do documento', () => {
    const custom: DocumentDefaults = { ...defaults, width: 320, height: 200, frameRate: 12, backgroundColor: '#336699' };
    const doc = newDocumentFrom({ kind: 'presentation' }, 'Untitled-5', custom);
    expect(doc).toEqual(newPresentation('Untitled-5', custom));
    expect(doc.screens!.screens.map((s) => s.name)).toEqual(['presentation', 'slide1']);
    expect([doc.width, doc.height, doc.frameRate, doc.backgroundColor, publishSettingsOf(doc).script]).toEqual([320, 200, 12, '#336699', 2]);
  });

  it('newDocumentOpening: só a apresentação nasce com asterisco, Fit in Window e o painel Screen', () => {
    expect(newDocumentOpening({ kind: 'presentation' })).toEqual({ dirty: true, fitInWindow: true, screenPicked: true });
    const plain = { dirty: false, fitInWindow: false, screenPicked: false };
    expect(newDocumentOpening({ kind: 'general', script: 3 })).toEqual(plain);
    expect(newDocumentOpening({ kind: 'general', script: 2 })).toEqual(plain);
    expect(newDocumentOpening({ kind: 'template', template: 'a4-portrait' })).toEqual(plain);
  });

  it('a preferência gravada com slides cria a apresentação; o que lia slides como AS 3.0 passa a criar a apresentação', () => {
    const m = { tab: 'general', type: 'slides', category: 'Print', template: 'a4-portrait' } as const;
    expect(parseNewDocumentMemory(serializeNewDocumentMemory(m))).toEqual(m);
    expect(JSON.parse(serializeNewDocumentMemory(m))).toEqual({ version: 1, ...m });
    expect(directNewRequest(parseNewDocumentMemory(JSON.stringify({ version: 1, ...m })))).toEqual({ kind: 'presentation' });
    // A fábrica e o arquivo de antes (sem slides) leem igual.
    expect(directNewRequest(parseNewDocumentMemory(JSON.stringify({ version: 1, ...m, type: 'as2' })))).toEqual({ kind: 'general', script: 2 });
  });

  it('directNewRequest usa o tipo lembrado', () => {
    expect(directNewRequest(FACTORY_NEW_DOCUMENT_MEMORY)).toEqual({ kind: 'general', script: 3 });
    expect(directNewRequest({ ...FACTORY_NEW_DOCUMENT_MEMORY, type: 'as2', tab: 'templates' })).toEqual({ kind: 'general', script: 2 });
  });

  it('serialize/parse da memória; inválido ou versão outra voltam à fábrica', () => {
    const m = { tab: 'templates', type: 'as2', category: 'Print', template: 'a4-portrait' } as const;
    expect(parseNewDocumentMemory(serializeNewDocumentMemory(m))).toEqual(m);
    expect(JSON.parse(serializeNewDocumentMemory(m))).toEqual({ version: 1, ...m });
    const f = FACTORY_NEW_DOCUMENT_MEMORY;
    expect(parseNewDocumentMemory(null)).toEqual(f);
    expect(parseNewDocumentMemory('{nao-json')).toEqual(f);
    expect(parseNewDocumentMemory('null')).toEqual(f);
    expect(parseNewDocumentMemory(JSON.stringify({ version: 2, ...m }))).toEqual(f);
    expect(parseNewDocumentMemory(JSON.stringify({ version: 1, ...m, tab: 'outra' }))).toEqual(f);
    expect(parseNewDocumentMemory(JSON.stringify({ version: 1, ...m, category: 'Nada' }))).toEqual(f);
    expect(parseNewDocumentMemory(JSON.stringify({ version: 1, ...m, template: 'nada' }))).toEqual(f);
  });

  it('memória com tipo removido ou desconhecido lê AS 3.0 e mantém aba e template; AS 2.0 continua; estragada volta à fábrica sem lançar', () => {
    const m = { tab: 'templates', type: 'as2', category: 'Print', template: 'a4-portrait' } as const;
    const read = (type: unknown) => parseNewDocumentMemory(JSON.stringify({ version: 1, ...m, type }));
    for (const type of ['air', 'jsfl', 'project', 'xyz', 7, 'as3']) expect(read(type), String(type)).toEqual({ ...m, type: 'as3' });
    expect(parseNewDocumentMemory(JSON.stringify({ version: 1, tab: 'templates', category: 'Print', template: 'a4-portrait' }))).toEqual({ ...m, type: 'as3' });
    expect(read('as2')).toEqual(m);
    expect(directNewRequest(read('as2'))).toEqual({ kind: 'general', script: 2 });
    expect(directNewRequest(read('air'))).toEqual({ kind: 'general', script: 3 });
    const f = FACTORY_NEW_DOCUMENT_MEMORY;
    for (const text of [null, '{x', 'null', '7', JSON.stringify({ version: 2, ...m, type: 'air' }), JSON.stringify({ version: 1, ...m, type: 'air', template: 'nada' })]) {
      expect(parseNewDocumentMemory(text)).toEqual(f);
    }
  });

  it('criar não muda o documento de origem: os passos da janela são puros', () => {
    const s = open();
    const frozen = JSON.stringify(s);
    newDocumentKey(s, { key: 'Tab' });
    newDocumentKey(s, { key: 'ArrowDown' });
    newDocumentClick(s, { type: 'as2' }, true);
    expect(JSON.stringify(s)).toBe(frozen);
    const base = createDocument('Untitled-1');
    const before = JSON.stringify(base);
    newDocumentFrom({ kind: 'template', template: 'a4-portrait' }, 'Untitled-2', FACTORY_DOCUMENT_DEFAULTS);
    expect(JSON.stringify(base)).toBe(before);
  });
});

describe('a apresentação pedida pelo MCP', () => {
  it('a apresentação pedida pelo MCP é presentation > slide1, com o slide1 atual e as medidas dadas', () => {
    const doc = newDocumentFrom({ kind: 'presentation' }, 'Untitled-1', { ...FACTORY_DOCUMENT_DEFAULTS, width: 800, height: 600, frameRate: 30, backgroundColor: '#112233' });
    expect(doc.screens!.screens.map((s) => s.name)).toEqual(['presentation', 'slide1']);
    expect(doc.screens!.screens.find((s) => !s.timeline)!.name).toBe('slide1');
    expect(doc).toMatchObject({ width: 800, height: 600, frameRate: 30, backgroundColor: '#112233' });
  });
});

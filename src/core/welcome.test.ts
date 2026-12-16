// A regra da tela inicial, da partida e do Last Documents Open (src/core/welcome.ts).
import { describe, expect, it } from 'vitest';
import { createFromDialog, FACTORY_NEW_DOCUMENT_MEMORY, NEW_DOCUMENT_TYPES, openNewDocumentDialog } from './newDocument';
import { openDocument, singleDocument } from './openDocuments';
import {
  BOOTING,
  DONT_SHOW_AGAIN_ALERT,
  dontShowAgainChecked,
  homeAfterClosingLast,
  homeAfterPrefs,
  initialHome,
  LAUNCH_ARG_PREFIX,
  launchArgument,
  launchPlan,
  lastDocumentsOf,
  NO_DOCUMENTS,
  NO_DOCUMENT_FILE,
  parseLastDocuments,
  parseLaunchArgument,
  reopenPaths,
  serializeLastDocuments,
  toggleDontShowAgain,
  welcomeCreateRequest,
  welcomeRecentItems,
  welcomeTemplateItems,
  welcomeTemplateMemory,
  WELCOME_CREATE_NEW,
} from './welcome';

describe('welcomeRecentItems', () => {
  const all = Array.from({ length: 10 }, (_, i) => `C:/pasta/f${i + 1}.nfl`);
  it('ordem do Open Recent, ausentes fora antes do corte, no máximo 8, rótulo sem a pasta', () => {
    expect(welcomeRecentItems(all, () => true).map((i) => i.label)).toEqual(['f1.nfl', 'f2.nfl', 'f3.nfl', 'f4.nfl', 'f5.nfl', 'f6.nfl', 'f7.nfl', 'f8.nfl']);
    // O corte vem depois de tirar os ausentes: f1 e f2 não existem, entram f3 a f10.
    const items = welcomeRecentItems(all, (p) => !p.endsWith('f1.nfl') && !p.endsWith('f2.nfl'));
    expect(items.map((i) => i.label)).toEqual(['f3.nfl', 'f4.nfl', 'f5.nfl', 'f6.nfl', 'f7.nfl', 'f8.nfl', 'f9.nfl', 'f10.nfl']);
    expect(items[0]!.path).toBe('C:/pasta/f3.nfl');
  });
  it('lista vazia: nenhum item (a tela mostra só o Open...)', () => {
    expect(welcomeRecentItems([], () => true)).toEqual([]);
    expect(welcomeRecentItems(all, () => false)).toEqual([]);
  });
  it('reopenPaths e welcomeRecentItems usam a mesma pergunta exists; o ausente não chega a load', () => {
    const exists = (p: string) => p !== 'b';
    expect(reopenPaths(['a', 'b', 'c'], exists)).toEqual(['a', 'c']);
    expect(welcomeRecentItems(['a', 'b', 'c'], exists).map((i) => i.path)).toEqual(['a', 'c']);
  });
});

describe('Create New e Create from Template', () => {
  it('Create New = os tipos da General, com o mesmo pedido', () => {
    expect(WELCOME_CREATE_NEW.map((t) => t.id)).toEqual(['as3', 'as2', 'slides']);
    expect(WELCOME_CREATE_NEW).toEqual(NEW_DOCUMENT_TYPES);
    expect(welcomeCreateRequest('as3')).toEqual({ kind: 'general', script: 3 });
    expect(welcomeCreateRequest('as2')).toEqual({ kind: 'general', script: 2 });
    expect(welcomeCreateRequest('slides')).toEqual({ kind: 'presentation' });
    for (const t of WELCOME_CREATE_NEW) expect(welcomeCreateRequest(t.id)).toEqual(createFromDialog({ ...openNewDocumentDialog(FACTORY_NEW_DOCUMENT_MEMORY), type: t.id }).request);
  });
  it('welcomeTemplateItems: Print só, sem More... com uma categoria', () => {
    expect(welcomeTemplateItems(['Print'])).toEqual([{ kind: 'category', category: 'Print' }]);
    expect(welcomeTemplateItems([])).toEqual([]);
    expect(welcomeTemplateItems(['A', 'B']).at(-1)).toEqual({ kind: 'more' });
  });
  it('welcomeTemplateMemory: aba Templates, a categoria clicada, o template lembrado dela ou o primeiro', () => {
    const m = welcomeTemplateMemory(FACTORY_NEW_DOCUMENT_MEMORY, 'Print');
    expect(m).toEqual({ ...FACTORY_NEW_DOCUMENT_MEMORY, tab: 'templates', category: 'Print', template: 'a4-portrait' });
    // Categoria sem template conhecido: fica vazio, sem inventar um.
    expect(welcomeTemplateMemory(FACTORY_NEW_DOCUMENT_MEMORY, 'Outra').template).toBe('');
    expect(m.type).toBe('as3');
  });
});

describe('o estado sem documento', () => {
  it('homeAfterClosingLast: a tela só com Welcome Screen; as outras a área vazia; sempre fase closed', () => {
    expect(homeAfterClosingLast('welcomeScreen', 'a.nfl')).toEqual({ screen: 'welcome', phase: 'closed', lastName: 'a.nfl' });
    for (const o of ['noDocument', 'newDocument', 'lastDocumentsOpen'] as const) expect(homeAfterClosingLast(o, null).screen, o).toBe('empty');
  });
  it('launchPlan: argumento vence, depois cada opção', () => {
    const base = { onLaunch: 'welcomeScreen' as const, startupFiles: false, lastDocuments: ['a'], newDocumentMemory: { ...FACTORY_NEW_DOCUMENT_MEMORY, type: 'as2' as const } };
    expect(launchPlan({ ...base, startupFiles: true })).toEqual({ kind: 'arguments' });
    expect(launchPlan(base)).toEqual({ kind: 'welcome' });
    expect(launchPlan({ ...base, onLaunch: 'noDocument' })).toEqual({ kind: 'empty' });
    expect(launchPlan({ ...base, onLaunch: 'newDocument' })).toEqual({ kind: 'newDocument', request: { kind: 'general', script: 2 } });
    expect(launchPlan({ ...base, onLaunch: 'lastDocumentsOpen' })).toEqual({ kind: 'reopen', paths: ['a'] });
    expect(launchPlan({ ...base, onLaunch: 'lastDocumentsOpen', lastDocuments: [] })).toEqual({ kind: 'empty' });
  });
  it('parseLaunchArgument/launchArgument ida e volta; ausente ou inválido = partida de verdade; initialHome: automação nasce com o Untitled-1, o resto sem documento', () => {
    expect(parseLaunchArgument(['a', launchArgument({ automation: true })])).toEqual({ automation: true });
    expect(parseLaunchArgument([launchArgument({ automation: false })])).toEqual({ automation: false });
    expect(parseLaunchArgument([])).toEqual({ automation: false });
    expect(parseLaunchArgument([`${LAUNCH_ARG_PREFIX}{lixo`])).toEqual({ automation: false });
    expect(parseLaunchArgument([`${LAUNCH_ARG_PREFIX}null`])).toEqual({ automation: false });
    expect(initialHome({ automation: true })).toBeNull();
    expect(initialHome({ automation: false })).toBe(BOOTING);
  });
});

describe('totalMemory no argumento da janela', () => {
  it('launchArgument leva totalMemory; ausente ou inválido fica ausente', () => {
    const GIB = 2 ** 30;
    expect(parseLaunchArgument([launchArgument({ automation: false, totalMemory: 16 * GIB })])).toEqual({ automation: false, totalMemory: 16 * GIB });
    expect(launchArgument({ automation: true })).not.toContain('totalMemory');
    expect(parseLaunchArgument([launchArgument({ automation: true })])).toEqual({ automation: true });
    for (const ruim of ['"x"', '0', '-4', 'null']) {
      expect(parseLaunchArgument([`${LAUNCH_ARG_PREFIX}{"automation":true,"totalMemory":${ruim}}`])).toEqual({ automation: true });
    }
  });
});

describe("Don't show again e as Preferences", () => {
  it('toggleDontShowAgain e homeAfterPrefs só mudam On launch e a área (nada de documento nem History)', () => {
    expect(toggleDontShowAgain('welcomeScreen', true)).toEqual({ onLaunch: 'noDocument', alert: DONT_SHOW_AGAIN_ALERT });
    expect(toggleDontShowAgain('noDocument', false)).toEqual({ onLaunch: 'welcomeScreen', alert: null });
    expect(dontShowAgainChecked('welcomeScreen')).toBe(false);
    expect(dontShowAgainChecked('noDocument')).toBe(true);
    const empty = homeAfterClosingLast('noDocument', 'x');
    expect(homeAfterPrefs(empty, 'welcomeScreen')).toEqual({ ...empty, screen: 'welcome' });
    expect(homeAfterPrefs(empty, 'noDocument')).toBe(empty);
    const tela = homeAfterClosingLast('welcomeScreen', null);
    expect(homeAfterPrefs(tela, 'noDocument')).toBe(tela);
    expect(homeAfterPrefs(null, 'welcomeScreen')).toBeNull();
  });
});

describe('Last Documents Open', () => {
  it('serialize/parse last-documents.json; inválido → []', () => {
    expect(parseLastDocuments(serializeLastDocuments(['a', 'b']))).toEqual(['a', 'b']);
    expect(parseLastDocuments(null)).toEqual([]);
    expect(parseLastDocuments('{lixo')).toEqual([]);
    expect(parseLastDocuments('{"version":2,"documents":["a"]}')).toEqual([]);
    expect(parseLastDocuments('{"version":1,"documents":["a",3,null,"b"]}')).toEqual(['a', 'b']);
    expect(parseLastDocuments('{"version":1}')).toEqual([]);
  });
  it('lastDocumentsOf: .fla importado pelo caminho de origem, Untitled fora', () => {
    const files = new Map([
      [1, { path: 'C:/a.nfl', name: 'a.nfl', dirty: false }],
      [2, { path: null, name: 'Untitled-1', dirty: true }],
      [3, { path: null, name: 'b.fla', dirty: false, source: 'C:/b.fla' }],
    ]);
    const docs = openDocument(openDocument(singleDocument(1), 2), 3);
    expect(lastDocumentsOf(docs, (id) => files.get(id)!)).toEqual(['C:/a.nfl', 'C:/b.fla']);
    expect(lastDocumentsOf(NO_DOCUMENTS, (id) => files.get(id)!)).toEqual([]);
  });
  it('a sessão vazia não é documento', () => {
    expect(NO_DOCUMENTS.tabs).toEqual([]);
    expect(NO_DOCUMENT_FILE).toEqual({ path: null, name: '', dirty: false });
  });
});

describe('tema no argumento da janela', () => {
  it('launchArgument leva o tema; ausente ou inválido = dark', () => {
    // as strings de antes não mudam: o tema só entra quando presente
    expect(launchArgument({ automation: true })).not.toContain('theme');
    expect(launchArgument({ automation: true, theme: 'light' })).toContain('"theme":"light"');
    expect(parseLaunchArgument([launchArgument({ automation: false, theme: 'light' })])).toEqual({ automation: false, theme: 'light' });
    expect(parseLaunchArgument([launchArgument({ automation: true, totalMemory: 2 ** 30, theme: 'dark' })])).toEqual({ automation: true, totalMemory: 2 ** 30, theme: 'dark' });
    // ausente: a leitura não inventa campo (quem usa lê `theme ?? 'dark'`)
    expect(parseLaunchArgument([launchArgument({ automation: true })])).toEqual({ automation: true });
    for (const ruim of ['"system"', '"Light"', '3', 'null', '"claro"', 'true']) {
      expect(parseLaunchArgument([`${LAUNCH_ARG_PREFIX}{"automation":true,"theme":${ruim}}`])).toEqual({ automation: true });
    }
    expect(parseLaunchArgument([`${LAUNCH_ARG_PREFIX}{lixo`])).toEqual({ automation: false });
  });
});

describe('originalInterface no argumento da janela', () => {
  it('launchArgument leva originalInterface só quando true; sem ele a string de antes', () => {
    expect(launchArgument({ automation: true })).toBe('--flush-launch={"automation":true}');
    expect(launchArgument({ automation: true, originalInterface: true })).toBe('--flush-launch={"automation":true,"originalInterface":true}');
    expect(parseLaunchArgument([launchArgument({ automation: true, originalInterface: true })])).toEqual({ automation: true, originalInterface: true });
    expect(parseLaunchArgument([launchArgument({ automation: false })])).toEqual({ automation: false });
    expect(parseLaunchArgument(['--flush-launch={"automation":true,"originalInterface":"sim"}'])).toEqual({ automation: true });
  });
});

describe('cli no argumento da janela', () => {
  it('launchArgument leva cli e a janela nasce como automação', () => {
    expect(launchArgument({ automation: true, cli: true })).toBe('--flush-launch={"automation":true,"cli":true}');
    expect(launchArgument({ automation: true })).toBe('--flush-launch={"automation":true}');
    const info = parseLaunchArgument([launchArgument({ automation: true, cli: true })]);
    expect(info).toEqual({ automation: true, cli: true });
    expect(initialHome(info)).toBeNull();
    // Sozinho, cli já vale automação (Untitled-1, sem On launch, sem tela de boas-vindas).
    expect(parseLaunchArgument(['--flush-launch={"cli":true}'])).toEqual({ automation: true, cli: true });
    expect(parseLaunchArgument(['--flush-launch={"automation":true,"cli":"sim"}'])).toEqual({ automation: true });
  });
});

// A tela inicial (Welcome Screen), o estado "sem documento" e a partida do programa. Regras como o original
// o que a tela lista, quando ela aparece (ao abrir e ao fechar a última aba),
// o que cada On launch faz, o Don't show again e o Last Documents Open. Puro: a interface (App, WelcomeScreen) só aplica o que sai daqui.

import {
  directNewRequest,
  NEW_DOCUMENT_TYPES,
  requestOfType,
  templatesIn,
  type NewDocumentMemory,
  type NewDocumentRequest,
  type NewDocumentType,
  type NewDocumentTypeId,
} from './newDocument';
import type { OpenDocuments } from './openDocuments';
import { documentPathOf, fileNameOf, type DocumentFile } from './session';
import type { UiTheme } from './uiTheme';

export type OnLaunch = 'noDocument' | 'newDocument' | 'lastDocumentsOpen' | 'welcomeScreen';
/** Na ordem da lista On launch. */
export const ON_LAUNCH_VALUES: readonly OnLaunch[] = ['noDocument', 'newDocument', 'lastDocumentsOpen', 'welcomeScreen'];
export const FACTORY_ON_LAUNCH: OnLaunch = 'welcomeScreen';

/** 'launch' = o programa abriu sem documento (barra curta); 'closed' = fechou o último (barra completa, itens cinza). */
export type NoDocumentPhase = 'launch' | 'closed';
export interface NoDocumentState {
  readonly screen: 'welcome' | 'empty';
  readonly phase: NoDocumentPhase;
  /** 'closed': o nome do último documento fechado (a Library cinza mostra); 'launch': null. */
  readonly lastName: string | null;
}
/** Enquanto a partida decide (preferências, memória da New Document e lista do Last Documents Open ainda chegando): área vazia, barra curta. */
export const BOOTING: NoDocumentState = { screen: 'empty', phase: 'launch', lastName: null };

// ---- O argumento da janela ----

/** O que a janela sabe na hora, sem IPC (o main põe no argumento da janela; o preload devolve em `host.launchArgument`). */
export interface LaunchInfo {
  /** screenshot, compare, layout, swf-check, sonda ou e2e sem a ação `startup`: On launch = New Document fixo, como nas versões anteriores. */
  readonly automation: boolean;
  /** Os bytes de RAM da máquina (os.totalmem() no main); ausente = desconhecido. */
  readonly totalMemory?: number;
  /** O tema efetivo quando a janela nasceu (a página nasce no tema certo, sem piscar o Dark); ausente = 'dark'. */
  readonly theme?: UiTheme;
  /** Lote e e2e sem startup.honorHideUnavailable: as caixas "Hide features unavailable", "Show theme switcher" e "Stroke hinting on by default" partem desmarcadas nesta execução. */
  readonly originalInterface?: true;
  /** Exportação pela linha de comando: a janela nasce escondida, com o Untitled-1 e sem On launch nem tela de boas-vindas (vale também `automation`). */
  readonly cli?: true;
}
export const LAUNCH_ARG_PREFIX = '--flush-launch=';
/** Só grava o que está presente: as strings de antes do totalMemory e do tema não mudam. */
export const launchArgument = (info: LaunchInfo): string =>
  LAUNCH_ARG_PREFIX +
  JSON.stringify({
    automation: info.automation,
    ...(info.totalMemory === undefined ? {} : { totalMemory: info.totalMemory }),
    ...(info.theme === undefined ? {} : { theme: info.theme }),
    ...(info.originalInterface === true ? { originalInterface: true } : {}),
    ...(info.cli === true ? { cli: true } : {}),
  });

/** Ausente ou inválido → a partida de verdade (`automation: false`). */
export function parseLaunchArgument(argv: readonly string[]): LaunchInfo {
  const arg = argv.find((a) => a.startsWith(LAUNCH_ARG_PREFIX));
  if (arg === undefined) return { automation: false };
  try {
    const raw: unknown = JSON.parse(arg.slice(LAUNCH_ARG_PREFIX.length));
    const { automation, totalMemory, theme, originalInterface, cli } = (raw as { automation?: unknown; totalMemory?: unknown; theme?: unknown; originalInterface?: unknown; cli?: unknown } | null) ?? {};
    return {
      automation: automation === true || cli === true,
      ...(typeof totalMemory === 'number' && Number.isFinite(totalMemory) && totalMemory > 0 ? { totalMemory } : {}),
      ...(theme === 'dark' || theme === 'light' ? { theme } : {}),
      ...(originalInterface === true ? { originalInterface: true as const } : {}),
      ...(cli === true ? { cli: true as const } : {}),
    };
  } catch {
    return { automation: false };
  }
}

/** Como a janela nasce: null = com o Untitled-1 (automação, contador 1); senão sem documento (BOOTING, contador 0). */
export const initialHome = (info: LaunchInfo): NoDocumentState | null => (info.automation ? null : BOOTING);

// ---- A partida ----

export type LaunchPlan =
  | { readonly kind: 'arguments' } // os arquivos do argumento abrem pelo; a área fica vazia até o primeiro abrir
  | { readonly kind: 'welcome' }
  | { readonly kind: 'empty' }
  | { readonly kind: 'newDocument'; readonly request: NewDocumentRequest }
  | { readonly kind: 'reopen'; readonly paths: readonly string[] };

export interface LaunchInput {
  readonly onLaunch: OnLaunch;
  /** A partida tem arquivo no argumento. */
  readonly startupFiles: boolean;
  /** last-documents.json (ordem de abertura). */
  readonly lastDocuments: readonly string[];
  readonly newDocumentMemory: NewDocumentMemory;
}

/**
 * Como no original: o argumento abre só o arquivo, com qualquer opção. Senão: Welcome Screen → a tela; No Document → vazio; New Document → o tipo
 * lembrado na General; Last Documents Open → reabre a lista (vazia → vazio).
 */
export function launchPlan(input: LaunchInput): LaunchPlan {
  if (input.startupFiles) return { kind: 'arguments' };
  switch (input.onLaunch) {
    case 'welcomeScreen':
      return { kind: 'welcome' };
    case 'noDocument':
      return { kind: 'empty' };
    case 'newDocument':
      return { kind: 'newDocument', request: directNewRequest(input.newDocumentMemory) };
    case 'lastDocumentsOpen':
      return input.lastDocuments.length > 0 ? { kind: 'reopen', paths: input.lastDocuments } : { kind: 'empty' };
  }
}

/** Fechar o último (Ctrl+W, ×, Close All) ou o argumento que não abriu: a tela só com Welcome Screen; senão a área vazia. Nunca cria documento. */
export const homeAfterClosingLast = (onLaunch: OnLaunch, lastName: string | null): NoDocumentState => ({
  screen: onLaunch === 'welcomeScreen' ? 'welcome' : 'empty',
  phase: 'closed',
  lastName,
});

// ---- Open a Recent Item ----

export const WELCOME_RECENT_LIMIT = 8;
export interface WelcomeRecentItem {
  readonly path: string;
  readonly label: string;
}

/** Na ordem do Open Recent, sem os que `exists` nega, cortada em 8 (o corte vem DEPOIS de tirar os ausentes). */
export function welcomeRecentItems(recent: readonly string[], exists: (path: string) => boolean): WelcomeRecentItem[] {
  return recent
    .filter((p) => exists(p))
    .slice(0, WELCOME_RECENT_LIMIT)
    .map((path) => ({ path, label: fileNameOf(path) }));
}

// ---- Create New e Create from Template ----

/** O Create New: os mesmos 3 tipos da General, na mesma ordem (o original lista 8 e não tem a apresentação: ela é uma decisão do Flush). */
export const WELCOME_CREATE_NEW: readonly NewDocumentType[] = NEW_DOCUMENT_TYPES;

/** O pedido do clique: igual ao da General. */
export const welcomeCreateRequest = (id: NewDocumentTypeId): NewDocumentRequest => requestOfType(id);

export type WelcomeTemplateItem = { readonly kind: 'category'; readonly category: string } | { readonly kind: 'more' };

/** As categorias na ordem recebida; 'more' nunca com uma categoria (o único caso como o original). */
export function welcomeTemplateItems(categories: readonly string[]): WelcomeTemplateItem[] {
  const items: WelcomeTemplateItem[] = categories.map((category) => ({ kind: 'category', category }));
  return categories.length > 1 ? [...items, { kind: 'more' }] : items;
}

/** O que a New Document lembra ao abrir pela categoria (gravado já na abertura, mesmo que se cancele): aba Templates, a categoria e o template lembrado dela (ou o primeiro). */
export function welcomeTemplateMemory(memory: NewDocumentMemory, category: string): NewDocumentMemory {
  const remembered = memory.category === category && templatesIn(category).some((t) => t.id === memory.template);
  return { ...memory, tab: 'templates', category, template: remembered ? memory.template : (templatesIn(category)[0]?.id ?? '') };
}

// ---- Don't show again e Preferences ----

/** O texto do aviso, só com OK; título = nome do programa. */
export const DONT_SHOW_AGAIN_ALERT = 'To see the Welcome Screen again, choose Welcome Screen in On launch (Preferences, General category).';

/** A caixa mostrada: marcada sempre que o On launch não é Welcome Screen (a tela que ficou depois de marcar). */
export const dontShowAgainChecked = (onLaunch: OnLaunch): boolean => onLaunch !== 'welcomeScreen';

/** Marcar → noDocument + o aviso; desmarcar → welcomeScreen, sem aviso. A tela continua como está (quem chama não mexe em `home`). */
export function toggleDontShowAgain(_onLaunch: OnLaunch, checked: boolean): { readonly onLaunch: OnLaunch; readonly alert: string | null } {
  return checked ? { onLaunch: 'noDocument', alert: DONT_SHOW_AGAIN_ALERT } : { onLaunch: 'welcomeScreen', alert: null };
}

/** OK das Preferences: com a área vazia e On launch = Welcome Screen, a tela aparece na hora; com a tela na frente ou com documento, nada muda (devolve `home`). */
export function homeAfterPrefs(home: NoDocumentState | null, next: OnLaunch): NoDocumentState | null {
  return home && home.screen === 'empty' && next === 'welcomeScreen' ? { ...home, screen: 'welcome' } : home;
}

// ---- Last Documents Open ----

/** Os documentos que o Exit e o X gravam: na ordem de ABERTURA (`docs.opened`), o caminho de cada um; Untitled (sem caminho) fica de fora. */
export function lastDocumentsOf(docs: OpenDocuments, fileOf: (id: number) => DocumentFile): string[] {
  return docs.opened.flatMap((id) => {
    const path = documentPathOf(fileOf(id));
    return path === null ? [] : [path];
  });
}

/** Os que a partida reabre: na ordem, sem os que `exists` nega (pulados em silêncio). O último da lista fica na frente (é o último aberto). */
export const reopenPaths = (saved: readonly string[], exists: (path: string) => boolean): string[] => saved.filter((p) => exists(p));

const LAST_DOCUMENTS_VERSION = 1;
/** last-documents.json: { version: 1, documents: [...] }. */
export const serializeLastDocuments = (paths: readonly string[]): string => JSON.stringify({ version: LAST_DOCUMENTS_VERSION, documents: paths }, null, 2) + '\n';

/** null, JSON inválido ou versão outra → []; item não-texto é ignorado (os textos válidos ficam). */
export function parseLastDocuments(text: string | null): string[] {
  if (text === null) return [];
  try {
    const root = JSON.parse(text) as { version?: unknown; documents?: unknown } | null;
    if (!root || root.version !== LAST_DOCUMENTS_VERSION || !Array.isArray(root.documents)) return [];
    return root.documents.filter((p): p is string => typeof p === 'string' && p !== '');
  } catch {
    return [];
  }
}

/** As abas quando não há documento: nenhuma (Exit, Close All, Save All, Window, Library, MCP). */
export const NO_DOCUMENTS: OpenDocuments = { tabs: [], opened: [], used: [], current: -1 };
/** O arquivo da sessão vazia: sem caminho, sem nome, nunca alterado. */
export const NO_DOCUMENT_FILE: DocumentFile = { path: null, name: '', dirty: false };

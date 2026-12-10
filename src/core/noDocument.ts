// O programa sem documento: quais menus e itens aparecem (barra curta ao abrir o programa, barra completa e cinza depois de fechar o
// último), quais comandos agem e o estado de cada painel. Como o original (› programState). Genérico sobre a forma dos menus: o core não importa menus.ts.

import type { NoDocumentPhase } from './welcome';
import { APP_NAME } from './packaging';
import { tidySeparators as tidy } from './menuPrune';

export type NoDocMenuEntry = {
  readonly label: string;
  readonly command?: string;
  readonly submenu?: true | readonly (NoDocMenuEntry | 'separator')[];
};
export interface NoDocMenu<T extends NoDocMenuEntry> {
  readonly label: string;
  readonly items: readonly (T | 'separator')[];
}

/** Barra curta (fase 'launch'): os menus de cima que aparecem e, em cada um, os itens (por command ?? label, em qualquer nível); '*' = todos. */
export const LAUNCH_MENU_ITEMS: Readonly<Record<string, readonly string[] | '*'>> = {
  File: ['New...', 'Open...', 'Open Recent', 'Close', 'Close All', 'Save', 'Save As...', 'Save All', 'Import', 'Open External Library...', 'Page Setup...', 'Print...', 'Exit'],
  Edit: ['Undo', 'Redo', 'Cut', 'Copy', 'Paste in Center', 'Clear', 'Preferences...', 'Font Mapping...', 'Keyboard Shortcuts...'],
  Window: ['Toolbars', 'Main', 'Controller', 'Tools', 'Other Panels', 'Accessibility', 'History', 'Scene', 'Screens', 'Strings', 'Web Services', 'Project', 'Workspace', 'Hide Panels'],
  Help: '*',
};

/** O que age sem documento (menu e atalho), por command ?? label. */
const ENABLED_WITHOUT_DOCUMENT: ReadonlySet<string> = new Set([
  'New...', 'Open...', 'Open Recent', 'Open External Library...', 'Exit',
  'Preferences...', 'Font Mapping...', 'Keyboard Shortcuts...',
  'Main', 'Controller', 'Timeline', 'Tools', 'Properties', 'Library', 'Align', 'Color', 'Info', 'Swatches', 'Transform',
  'Accessibility', 'History', 'Strings', 'Web Services', 'Project', 'Hide Panels',
  `${APP_NAME} Help`, 'Associate .flu Files...', 'Updates...', `About ${APP_NAME}`,
]);

/** Comandos que agem sem documento (menu e atalho). Find and Replace só na fase 'closed' (na 'launch' ele nem aparece). */
export function noDocumentCommandEnabled(command: string, phase: NoDocumentPhase): boolean {
  return ENABLED_WITHOUT_DOCUMENT.has(command) || (phase === 'closed' && command === 'Find and Replace');
}

const idOf = (e: NoDocMenuEntry): string => e.command ?? e.label;

/** Itens que ficam na barra curta: o próprio item tem de estar na lista; o submenu fixo é filtrado pela mesma lista. */
function keepOnly<E extends NoDocMenuEntry>(items: readonly (E | 'separator')[], allowed: ReadonlySet<string>): (E | 'separator')[] {
  const kept: (E | 'separator')[] = [];
  for (const it of items) {
    if (it === 'separator') {
      kept.push(it);
      continue;
    }
    if (!allowed.has(idOf(it))) continue;
    kept.push(Array.isArray(it.submenu) ? ({ ...it, submenu: keepOnly(it.submenu as readonly (NoDocMenuEntry | 'separator')[], allowed) } as E) : it);
  }
  return tidy(kept);
}

/** As folhas de todos os níveis sem comando habilitado. O pai com submenu nunca é cinza. */
function collectDisabled(items: readonly (NoDocMenuEntry | 'separator')[], phase: NoDocumentPhase, out: Set<string>): void {
  for (const it of items) {
    if (it === 'separator') continue;
    if (it.submenu === undefined) {
      if (!noDocumentCommandEnabled(idOf(it), phase)) out.add(idOf(it));
    } else if (Array.isArray(it.submenu)) collectDisabled(it.submenu as readonly (NoDocMenuEntry | 'separator')[], phase, out);
  }
}

/**
 * A barra sem documento: 'launch' filtra menus e itens por LAUNCH_MENU_ITEMS; 'closed' devolve os menus inteiros. `disabled` = toda folha sem
 * `noDocumentCommandEnabled` (o pai com submenu nunca é cinza); `labels` = 'Paste in Center' → 'Paste' na 'launch', como no original.
 */
export function noDocumentMenus<T extends NoDocMenuEntry>(
  menus: readonly NoDocMenu<T>[],
  phase: NoDocumentPhase,
): { readonly menus: NoDocMenu<T>[]; readonly disabled: ReadonlySet<string>; readonly labels: ReadonlyMap<string, string> } {
  const shown: NoDocMenu<T>[] =
    phase === 'closed'
      ? [...menus]
      : menus.flatMap((m): NoDocMenu<T>[] => {
          const rule = LAUNCH_MENU_ITEMS[m.label];
          if (rule === undefined) return [];
          return [rule === '*' ? m : { ...m, items: keepOnly(m.items, new Set(rule)) }];
        });
  const disabled = new Set<string>();
  for (const m of shown) collectDisabled(m.items, phase, disabled);
  const labels = new Map<string, string>(phase === 'launch' ? [['Paste in Center', 'Paste']] : []);
  return { menus: shown, disabled, labels };
}

export type NoDocumentPanelState = 'normal' | 'empty' | 'blank' | 'disabled' | 'hidden';
export type NoDocumentPanel =
  | 'timeline' | 'properties' | 'tools' | 'color' | 'info' | 'swatches' | 'align' | 'transform' | 'scene' | 'library' | 'history' | 'findReplace' | 'editBar' | 'documentTabs';

/**
 * Timeline 'empty' (sem camadas, "-" no fps e no tempo); Properties 'blank' ("Document", FPS "-", Size "--- x ---", inerte); Tools, Color, Info,
 * Swatches, Align, Transform e Scene 'disabled'; Library 'empty' na 'launch' ("Empty library", busca cinza) e 'disabled' na 'closed' (o nome do
 * último); History 'empty'; Edit Bar e as abas 'hidden' (a camada da área vazia cobre); Find and Replace 'disabled' (o painel abre, os botões não agem).
 */
export function noDocumentPanel(panel: NoDocumentPanel, phase: NoDocumentPhase): NoDocumentPanelState {
  switch (panel) {
    case 'timeline':
    case 'history':
      return 'empty';
    case 'properties':
      return 'blank';
    case 'library':
      return phase === 'launch' ? 'empty' : 'disabled';
    case 'editBar':
    case 'documentTabs':
      return 'hidden';
    default:
      return 'disabled';
  }
}

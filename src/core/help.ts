// A página de ajuda local (Help > Flush Help, F1), montada das tabelas do programa (ferramentas, menus e menus de painel) com as teclas
// do conjunto de atalhos atual, e o filtro do campo de busca da barra. Puro: o core recebe os menus como dado (`HelpInput`), não importa o renderer.
// Texto nosso, do zero (clean-room): as frases são as `description` do catálogo de atalhos. Decisões

import { ALL_TOOLS } from './tools';
import { shortcutCommand, SHORTCUT_COMMANDS } from './shortcutCatalog';
import { shortcutKeys, type ShortcutSet } from './shortcuts';
import { PANEL_SPECS, isExtraLibraryPanel, isExternalLibraryPanel, type FixedPanelId, type PanelId } from './workspaceLayout';
import { APP_NAME } from './packaging';

/** A forma de um item de menu que a página lê: a do MenuEntry do renderer, só leitura. */
export type HelpMenuEntry =
  | { readonly label: string; readonly command?: string; readonly shortcut?: string; readonly submenu?: true | readonly HelpMenuEntry[]; readonly disabled?: true; readonly radio?: true }
  | 'separator';
export interface HelpMenu { readonly label: string; readonly items: readonly HelpMenuEntry[] }
/** O menu do botão da faixa de abas de um painel fixo, como o renderer o mostra (panelMenuOf em menus.ts). */
export interface HelpPanelMenu { readonly panel: FixedPanelId; readonly items: readonly HelpMenuEntry[] }

export interface HelpInput {
  readonly menus: readonly HelpMenu[];
  readonly panels: readonly HelpPanelMenu[];
  readonly set: ShortcutSet;
}

export const HELP_TITLE = `${APP_NAME} Help`;
export const HELP_NOT_AVAILABLE = `Not available in ${APP_NAME}`;

export interface HelpRow {
  /** Único na página: 'tool:<ToolId>', 'menu:<caminho com " > ">', 'panel:<FixedPanelId>:<rótulo>'. */
  readonly key: string;
  readonly kind: 'folder' | 'item';
  /** 0 = primeiro nível da seção; submenus aumentam 1. */
  readonly depth: number;
  /** A key da pasta acima (undefined no primeiro nível). */
  readonly parent?: string;
  readonly label: string;
  /** Todas as teclas do comando no conjunto atual, na ordem do conjunto ([] sem atalho; pastas sempre []). */
  readonly shortcuts: readonly string[];
  /** A frase do catálogo (ShortcutCommand.description), quando o comando está lá. */
  readonly description?: string;
  /** false = fora do escopo (ferramenta inScope false, item disabled, item de painel inerte). */
  readonly available: boolean;
}

export type HelpSectionGroup = 'tools' | 'menus' | 'panels';
export interface HelpSection {
  /** A âncora: 'tools', 'menu-<menu em minúsculas, espaços por hífen>', 'panel-<FixedPanelId>'. */
  readonly id: string;
  readonly group: HelpSectionGroup;
  readonly title: string;
  /** Só painéis: o comando que abre o painel e as teclas dele no conjunto (null = nenhum menu o abre). */
  readonly opener?: { readonly path: string; readonly shortcuts: readonly string[] } | null;
  /** false = painel inerte. Ferramentas e menus: true. */
  readonly available: boolean;
  readonly rows: readonly HelpRow[];
}

export interface HelpPage {
  readonly title: string;
  readonly intro: string;
  readonly setName: string;
  readonly sections: readonly HelpSection[];
}

/** Os comandos do catálogo que abrem cada painel fixo (os que não estão aqui não abrem por menu). */
export const HELP_PANEL_OPENERS: Readonly<Partial<Record<FixedPanelId, string>>> = {
  swatches: 'Window > Swatches',
  color: 'Window > Color',
  align: 'Window > Align',
  transform: 'Window > Transform',
  info: 'Window > Info',
  properties: 'Window > Properties',
  library: 'Window > Library',
  timeline: 'Window > Timeline',
  tools: 'Window > Tools',
  history: 'Window > Other Panels > History',
  scene: 'Window > Other Panels > Scene',
  project: 'Window > Other Panels > Project',
  findReplace: 'Edit > Find and Replace',
};

const INTRO = `This page lists the tools, the menu commands and the panel menus of ${APP_NAME}, with their keyboard shortcuts.`;

const sectionIdOfMenu = (label: string): string => `menu-${label.toLowerCase().replace(/\s+/g, '-')}`;

/** 'FIND AND REPLACE' → 'Find and Replace' (só a inicial em maiúscula; "and" fica minúsculo). */
function titleCase(tab: string): string {
  return tab
    .toLowerCase()
    .split(/\s+/)
    .map((w) => (w === 'and' ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(' ');
}

function toolsSection(set: ShortcutSet): HelpSection {
  const rows: HelpRow[] = ALL_TOOLS.map((tool) => {
    const id = `tool:${tool.id}`;
    const description = shortcutCommand(id)?.description;
    return {
      key: id,
      kind: 'item',
      depth: 0,
      label: tool.label,
      shortcuts: shortcutKeys(set, id),
      ...(description === undefined ? {} : { description }),
      available: tool.inScope,
    };
  });
  return { id: 'tools', group: 'tools', title: 'Tools', available: true, rows };
}

function menuSection(menu: HelpMenu, set: ShortcutSet): HelpSection {
  const rows: HelpRow[] = [];
  const walk = (items: readonly HelpMenuEntry[], path: readonly string[], depth: number, parent: string | undefined): void => {
    for (const entry of items) {
      if (entry === 'separator') continue;
      const at = [...path, entry.label];
      const id = at.join(' > ');
      const key = `menu:${id}`;
      const base = { depth, ...(parent === undefined ? {} : { parent }) };
      if (entry.submenu !== undefined) {
        rows.push({ key, kind: 'folder', ...base, label: entry.label, shortcuts: [], available: true });
        if (Array.isArray(entry.submenu)) walk(entry.submenu, at, depth + 1, key);
        else {
          // Submenu montado pelo AppBar (Go to, Publish Preview, Workspace): os filhos são os comandos do catálogo.
          for (const c of SHORTCUT_COMMANDS) {
            if (c.group !== 'drawingMenu' || !c.id.startsWith(`${id} > `) || c.path.length !== at.length + 1) continue;
            rows.push({ key: `menu:${c.id}`, kind: 'item', depth: depth + 1, parent: key, label: c.path[c.path.length - 1]!, shortcuts: shortcutKeys(set, c.id), description: c.description, available: !c.disabled });
          }
        }
        continue;
      }
      const description = shortcutCommand(id)?.description;
      rows.push({
        key,
        kind: 'item',
        ...base,
        label: entry.label,
        shortcuts: shortcutKeys(set, id),
        ...(description === undefined ? {} : { description }),
        available: !entry.disabled,
      });
    }
  };
  walk(menu.items, [menu.label], 0, undefined);
  return { id: sectionIdOfMenu(menu.label), group: 'menus', title: menu.label, available: true, rows };
}

function panelSection(panelMenu: HelpPanelMenu, set: ShortcutSet): HelpSection {
  const spec = PANEL_SPECS[panelMenu.panel];
  const available = !spec.inert;
  const path = HELP_PANEL_OPENERS[panelMenu.panel];
  const rows: HelpRow[] = [];
  for (const entry of panelMenu.items) {
    if (entry === 'separator') continue;
    rows.push({ key: `panel:${panelMenu.panel}:${entry.label}`, kind: 'item', depth: 0, label: entry.label, shortcuts: [], available: !entry.disabled && available });
  }
  return {
    id: `panel-${panelMenu.panel}`,
    group: 'panels',
    title: `${titleCase(spec.tab)} panel`,
    opener: path === undefined ? null : { path, shortcuts: shortcutKeys(set, path) },
    available,
    rows,
  };
}

/** A página inteira: Tools, um menu por seção e um painel por seção, na ordem dada. Não lê `MenuEntry.shortcut`: as teclas são as do conjunto. */
export function helpPage(input: HelpInput): HelpPage {
  return {
    title: HELP_TITLE,
    intro: `${INTRO} Keyboard shortcuts: ${input.set.name}.`,
    setName: input.set.name,
    sections: [toolsSection(input.set), ...input.menus.map((m) => menuSection(m, input.set)), ...input.panels.map((p) => panelSection(p, input.set))],
  };
}

export interface HelpFilterResult {
  /** O texto sem espaços nas pontas ('' = sem filtro). */
  readonly query: string;
  readonly sections: readonly HelpSection[];
  /** Linhas `item` que ficaram (com filtro vazio, todas). */
  readonly matches: number;
  /** null quando algo combina ou sem filtro; senão `No topics match "<query>".` */
  readonly message: string | null;
}

const rowText = (r: HelpRow): string => [r.label, ...r.shortcuts, r.description ?? '', r.available ? '' : HELP_NOT_AVAILABLE].join(' ').toLowerCase();

const countItems = (sections: readonly HelpSection[]): number => sections.reduce((n, s) => n + s.rows.filter((r) => r.kind === 'item').length, 0);

/** O filtro da busca da barra: sem diferenciar maiúsculas, por pedaço de texto. */
export function filterHelp(page: HelpPage, query: string): HelpFilterResult {
  const trimmed = query.trim();
  const q = trimmed.toLowerCase();
  if (q === '') return { query: '', sections: page.sections, matches: countItems(page.sections), message: null };

  const sections: HelpSection[] = [];
  for (const section of page.sections) {
    if (section.title.toLowerCase().includes(q)) {
      sections.push(section);
      continue;
    }
    const keep = new Set<string>();
    const byKey = new Map(section.rows.map((r) => [r.key, r]));
    const up = (r: HelpRow): HelpRow | undefined => (r.parent === undefined ? undefined : byKey.get(r.parent));
    for (const r of section.rows) {
      if (!rowText(r).includes(q)) continue;
      keep.add(r.key);
      // O item que combina leva as pastas acima (o caminho dá contexto).
      for (let p = up(r); p; p = up(p)) keep.add(p.key);
      // A pasta que combina leva todos os descendentes.
      if (r.kind === 'folder') {
        for (const d of section.rows) for (let p = up(d); p; p = up(p)) if (p.key === r.key) keep.add(d.key);
      }
    }
    const rows = section.rows.filter((r) => keep.has(r.key));
    if (rows.length > 0) sections.push({ ...section, rows });
  }
  const matches = countItems(sections);
  if (matches === 0) return { query: trimmed, sections: [], matches: 0, message: `No topics match "${trimmed}".` };
  return { query: trimmed, sections, matches, message: null };
}

/** A âncora da seção de um painel: 'panel-<id>'; library-N e extlib-N → 'panel-library'. */
export function helpPanelAnchor(panel: PanelId): string {
  return isExtraLibraryPanel(panel) || isExternalLibraryPanel(panel) ? 'panel-library' : `panel-${panel}`;
}

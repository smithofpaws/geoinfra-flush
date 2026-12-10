// Os lugares do painel Tools e a janela Edit > Customize Tools Panel. Cada lugar é um botão do Tools com a lista de
// ferramentas do menu dele; o usuário escolhe quais ferramentas ficam em cada lugar. Regra pura (sem DOM): a interface só desenha e
// grava o arquivo.
import { ALL_TOOLS, TOOL_GROUPS, type ToolId, type ToolInfo } from './tools';

/**
 * Os lugares do Tools na ordem do painel; `null` = separador entre seções (a forma de TOOL_GROUPS, só com ids). Cada lugar lista as
 * ferramentas na ordem do menu dele; a 1ª é a do botão. "Lugar n" = o n-ésimo lugar não nulo (0-based), o índice usado em todo o módulo.
 */
export type ToolSlots = readonly (readonly ToolId[] | null)[];

/** Os lugares de fábrica: TOOL_GROUPS (`factorySlots`, 18 lugares, 3 separadores). Congelado: um push acidental falha. */
export const FACTORY_TOOL_SLOTS: ToolSlots = Object.freeze(
  TOOL_GROUPS.map((g) => (g ? Object.freeze(g.map((t) => t.id)) : null)),
);

const INFO_BY_ID = new Map<ToolId, ToolInfo>(ALL_TOOLS.map((t) => [t.id, t]));

/** O ToolInfo do catálogo (ALL_TOOLS); toda ToolId existe. */
export function toolInfo(id: ToolId): ToolInfo {
  return INFO_BY_ID.get(id)!;
}

/** Os lugares sem os separadores, na ordem: `slotList(s)[n]` é o lugar n (inclui lugar vazio, que só existe dentro da janela). */
export function slotList(slots: ToolSlots): readonly (readonly ToolId[])[] {
  return slots.filter((s): s is readonly ToolId[] => s !== null);
}

/** Mesmos lugares, mesmas ferramentas, mesma ordem e mesmos separadores. */
export function sameToolSlots(a: ToolSlots, b: ToolSlots): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  return a.every((x, i) => {
    const y = b[i]!;
    if (x === null || y === null) return x === y;
    return x.length === y.length && x.every((id, k) => id === y[k]);
  });
}

/**
 * Os lugares que o OK guarda e o Tools mostra: sem lugar vazio (some no OK), sem ferramenta repetida no mesmo lugar e sem
 * separador no começo, no fim ou repetido (a seção esvaziada some; não conferido). Idempotente; devolve o mesmo objeto se nada muda.
 */
export function normalizeToolSlots(slots: ToolSlots): ToolSlots {
  const out: (readonly ToolId[] | null)[] = [];
  for (const entry of slots) {
    if (entry === null) {
      if (out.length > 0 && out[out.length - 1] !== null) out.push(null);
      continue;
    }
    const unique = entry.filter((id, i) => entry.indexOf(id) === i);
    if (unique.length === 0) continue;
    out.push(unique.length === entry.length ? entry : unique);
  }
  if (out[out.length - 1] === null) out.pop();
  return sameToolSlots(out, slots) ? slots : out;
}

/**
 * Os lugares sem as ferramentas de `hidden` (Unavailable.tools), por normalizeToolSlots: lugar que fica vazio e separador sobrando somem.
 * `hidden` vazio: o mesmo objeto. O arquivo gravado não muda: quem grava usa keepHiddenTools.
 */
export function visibleToolSlots(slots: ToolSlots, hidden: ReadonlySet<ToolId>): ToolSlots {
  if (hidden.size === 0) return slots;
  return normalizeToolSlots(slots.map((entry) => (entry === null || !entry.some((id) => hidden.has(id)) ? entry : entry.filter((id) => !hidden.has(id)))));
}

/** A ferramenta ativa depois de esconder: ela mesma, ou a Selection se está em `hidden`. */
export const toolAfterHiding = (active: ToolId, hidden: ReadonlySet<ToolId>): ToolId => (hidden.has(active) ? 'selection' : active);

export const TOOLS_PANEL_FILE_VERSION = 1;

/** `{"version":1,"slots":[["selection"],…,null,…]}`. */
export function serializeToolSlots(slots: ToolSlots): string {
  return JSON.stringify({ version: TOOLS_PANEL_FILE_VERSION, slots });
}

/**
 * null, JSON inválido, versão ≠ 1, `slots` que não é lista, entrada que não é null nem lista de strings, ou id que não é ToolId →
 * FACTORY_TOOL_SLOTS. O resto passa por normalizeToolSlots (arquivo com lugar vazio ou separador sobrando é aceito e limpo).
 */
export function parseToolSlots(text: string | null): ToolSlots {
  if (text === null) return FACTORY_TOOL_SLOTS;
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return FACTORY_TOOL_SLOTS;
  }
  if (typeof data !== 'object' || data === null) return FACTORY_TOOL_SLOTS;
  const file = data as { version?: unknown; slots?: unknown };
  if (file.version !== TOOLS_PANEL_FILE_VERSION || !Array.isArray(file.slots)) return FACTORY_TOOL_SLOTS;
  const slots: (readonly ToolId[] | null)[] = [];
  for (const entry of file.slots as unknown[]) {
    if (entry === null) {
      slots.push(null);
      continue;
    }
    if (!Array.isArray(entry)) return FACTORY_TOOL_SLOTS;
    for (const id of entry as unknown[]) if (typeof id !== 'string' || !INFO_BY_ID.has(id as ToolId)) return FACTORY_TOOL_SLOTS;
    slots.push(entry as ToolId[]);
  }
  return normalizeToolSlots(slots);
}

// ---------- Tools ----------

/** O que o Tools desenha, em ordem: separador (n = 1, 2, 3… para o data-layout `tools.sep<n>`) ou lugar (com o índice n). */
export type ToolsPanelRow =
  | { readonly kind: 'separator'; readonly n: number }
  | { readonly kind: 'slot'; readonly slot: number; readonly tools: readonly ToolId[] };

/** Lugar vazio não gera linha (defensivo: o Tools só recebe lugares normalizados). */
export function toolsPanelRows(slots: ToolSlots): readonly ToolsPanelRow[] {
  const rows: ToolsPanelRow[] = [];
  let slot = 0;
  let sep = 0;
  for (const entry of slots) {
    if (entry === null) {
      rows.push({ kind: 'separator', n: ++sep });
      continue;
    }
    if (entry.length > 0) rows.push({ kind: 'slot', slot, tools: entry });
    slot++;
  }
  return rows;
}

export interface ToolsPanelState {
  readonly slots: ToolSlots;
  /** A ferramenta que o lugar n mostra quando não é a 1ª dele (a última escolhida nele). */
  readonly shown: Readonly<Partial<Record<number, ToolId>>>;
  /** O lugar afundado: o que mostra a ferramenta ativa; null = a ativa está fora do Tools. */
  readonly active: number | null;
}

/** Estado novo: `active` = o 1º lugar que tem `activeTool` (ou null), e só esse lugar mostra outra que não a 1ª (a ativa). */
export function toolsPanelState(slots: ToolSlots, activeTool: ToolId): ToolsPanelState {
  const active = slotList(slots).findIndex((tools) => tools.includes(activeTool));
  if (active < 0) return { slots, shown: {}, active: null };
  return { slots, shown: { [active]: activeTool }, active };
}

/** A ferramenta mostrada no lugar n: `shown[n]` se ela ainda está no lugar, senão a 1ª. */
export function slotShows(state: ToolsPanelState, slot: number): ToolId {
  const tools = slotList(state.slots)[slot]!;
  const chosen = state.shown[slot];
  return chosen !== undefined && tools.includes(chosen) ? chosen : tools[0]!;
}

/**
 * A ferramenta escolhida: `from` = o lugar de onde veio o gesto (clique no botão ou num item do menu dele), usado se ele tem a
 * ferramenta; sem `from` (tecla, Eyedropper, menu Modify > Transform) é o 1º lugar que a tem (E com a Eraser em dois
 * lugares). O lugar passa a mostrá-la e afunda. Fora do Tools: `active` null e `shown` igual (Y com o Pencil tirado).
 */
export function chooseTool(state: ToolsPanelState, tool: ToolId, from?: number): ToolsPanelState {
  const lists = slotList(state.slots);
  const slot = from !== undefined && lists[from]?.includes(tool) ? from : lists.findIndex((tools) => tools.includes(tool));
  if (slot < 0) return state.active === null ? state : { ...state, active: null };
  if (state.active === slot && state.shown[slot] === tool) return state;
  return { slots: state.slots, shown: { ...state.shown, [slot]: tool }, active: slot };
}

/** Lugares lidos do arquivo na partida: sameToolSlots → o mesmo `state`; senão toolsPanelState(slots, activeTool). */
export function replaceToolSlots(state: ToolsPanelState, slots: ToolSlots, activeTool: ToolId): ToolsPanelState {
  return sameToolSlots(state.slots, slots) ? state : toolsPanelState(slots, activeTool);
}

/**
 * OK da janela. Com lugares novos, como o original: nenhum lugar afunda e cada lugar mostra a 1ª ferramenta até outra dele ser escolhida; a ativa continua ativa
 * por dentro, e escolher uma ferramenta volta a afundar (chooseTool). Lugares iguais: o mesmo `state`.
 */
export function confirmToolSlots(state: ToolsPanelState, slots: ToolSlots): ToolsPanelState {
  return sameToolSlots(state.slots, slots) ? state : { slots, shown: {}, active: null };
}

// ---------- Janela Customize Tools Panel ----------

/** As ferramentas de extensão do original, que vêm depois das embutidas na lista Available (`availableList.order`). */
export const EXTENSION_TOOLS: readonly ToolId[] = ['bind', 'bone'];

/** Todas: as embutidas pelo `label` em ordem de código (comparação `<`, não localeCompare), depois EXTENSION_TOOLS na mesma ordem. sem as de `hidden`. */
export function availableTools(hidden?: ReadonlySet<ToolId>): readonly ToolId[] {
  const builtIn = ALL_TOOLS.filter((t) => !EXTENSION_TOOLS.includes(t.id)).sort((a, b) => (a.label < b.label ? -1 : a.label > b.label ? 1 : 0));
  const all = [...builtIn.map((t) => t.id), ...EXTENSION_TOOLS];
  return hidden === undefined || hidden.size === 0 ? all : all.filter((id) => !hidden.has(id));
}

/**
 * "Nome (Tecla)"; sem tecla, só o nome. O mesmo texto dos itens do menu do lugar. `key` é a tecla do conjunto escolhido em Edit >
 * Keyboard Shortcuts (null = sem tecla); omitida, vale a de fábrica (`ToolInfo.shortcut`).
 */
export function toolListText(id: ToolId, key?: string | null): string {
  const { label, shortcut } = toolInfo(id);
  const k = key === undefined ? shortcut : key;
  return k ? `${label} (${k})` : label;
}

export interface CustomizeToolsDialog {
  /** Os lugares na janela; podem ter lugar vazio até o OK. */
  readonly slots: ToolSlots;
  /** O lugar escolhido no desenho (lugar n); null só quando não há lugar nenhum. */
  readonly slot: number | null;
  /** A escolhida em Available tools (continua ao trocar de lugar). */
  readonly available: ToolId | null;
  /** A escolhida em Current selection. */
  readonly current: ToolId | null;
  /** As ferramentas escondidas (Unavailable.tools): fora de Available e dos lugares da janela. Ausente = nada escondido. */
  readonly hidden?: ReadonlySet<ToolId>;
}

/**
 * Abre com os lugares guardados, o lugar 1 escolhido (o 0 se só há um; null se nenhum) e nada escolhido nas listas.
 * Com `hidden` os lugares são os visíveis (visibleToolSlots) e o campo `hidden` fica no estado; sem ele o objeto é o de antes.
 */
export function openCustomizeTools(saved: ToolSlots, hidden?: ReadonlySet<ToolId>): CustomizeToolsDialog {
  const shown = hidden === undefined || hidden.size === 0 ? saved : visibleToolSlots(saved, hidden);
  const count = slotList(shown).length;
  const d = { slots: shown, slot: count === 0 ? null : count === 1 ? 0 : 1, available: null, current: null };
  return shown === saved && hidden === undefined ? d : { ...d, hidden: hidden ?? new Set<ToolId>() };
}

/** As ferramentas do lugar escolhido (vazio sem lugar). */
export function currentTools(d: CustomizeToolsDialog): readonly ToolId[] {
  return d.slot === null ? [] : (slotList(d.slots)[d.slot] ?? []);
}

/** Clique numa célula: escolhe o lugar e esvazia a escolha de Current; Available fica. Fora da faixa: o mesmo objeto. */
export function pickSlot(d: CustomizeToolsDialog, slot: number): CustomizeToolsDialog {
  if (!Number.isInteger(slot) || slot < 0 || slot >= slotList(d.slots).length) return d;
  if (d.slot === slot && d.current === null) return d;
  return { ...d, slot, current: null };
}

/** Clique (também Ctrl+clique) num item: troca a escolha (uma só). */
export function pickAvailable(d: CustomizeToolsDialog, tool: ToolId): CustomizeToolsDialog {
  return d.available === tool ? d : { ...d, available: tool };
}

/** Clique num item de Current: só aceita ferramenta do lugar escolhido (senão o mesmo objeto). */
export function pickCurrent(d: CustomizeToolsDialog, tool: ToolId): CustomizeToolsDialog {
  if (d.current === tool || !currentTools(d).includes(tool)) return d;
  return { ...d, current: tool };
}

/** Os mesmos lugares com o lugar n trocado pelo resultado de `change`. */
function withSlot(slots: ToolSlots, n: number, change: (tools: readonly ToolId[]) => readonly ToolId[]): ToolSlots {
  let k = -1;
  return slots.map((entry) => {
    if (entry === null) return null;
    k++;
    return k === n ? change(entry) : entry;
  });
}

/** >> Add >>: `available` no fim do lugar; sem escolha, sem lugar ou já no lugar → o mesmo objeto. */
export function addTool(d: CustomizeToolsDialog): CustomizeToolsDialog {
  const { available, slot } = d;
  if (available === null || slot === null || currentTools(d).includes(available)) return d;
  return { ...d, slots: withSlot(d.slots, slot, (tools) => [...tools, available]) };
}

/** << Remove <<: tira `current` do lugar e deixa nada escolhido; sem escolha → o mesmo objeto. O lugar pode ficar vazio. */
export function removeTool(d: CustomizeToolsDialog): CustomizeToolsDialog {
  const { current, slot } = d;
  if (current === null || slot === null) return d;
  return { ...d, slots: withSlot(d.slots, slot, (tools) => tools.filter((id) => id !== current)), current: null };
}

/** Restore Default: os lugares de fábrica; o lugar escolhido fica (limitado aos de fábrica), Available fica, Current esvazia. a fábrica visível (sem `d.hidden`). */
export function restoreDefaultSlots(d: CustomizeToolsDialog): CustomizeToolsDialog {
  const factory = visibleToolSlots(FACTORY_TOOL_SLOTS, d.hidden ?? NO_TOOLS);
  const last = slotList(factory).length - 1;
  const slot = Math.min(d.slot ?? 0, last);
  if (d.slot === slot && d.current === null && sameToolSlots(d.slots, factory)) return d;
  return { ...d, slots: factory, slot, current: null };
}

const NO_TOOLS: ReadonlySet<ToolId> = new Set<ToolId>();

/**
 * O que o OK grava com `hidden` valendo. Nada mudado (confirmados = os visíveis do gravado) → o gravado, que guarda as escondidas; igual à
 * fábrica visível → a fábrica inteira; outra mudança → os confirmados (as escondidas só voltam por Restore Default com a caixa desmarcada).
 * `hidden` vazio: `confirmed`.
 */
export function keepHiddenTools(confirmed: ToolSlots, saved: ToolSlots, hidden: ReadonlySet<ToolId>): ToolSlots {
  if (hidden.size === 0) return confirmed;
  if (sameToolSlots(confirmed, visibleToolSlots(saved, hidden))) return saved;
  if (sameToolSlots(confirmed, visibleToolSlots(FACTORY_TOOL_SLOTS, hidden))) return FACTORY_TOOL_SLOTS;
  return confirmed;
}

/** OK: normalizeToolSlots(d.slots). */
export function confirmCustomizeTools(d: CustomizeToolsDialog): ToolSlots {
  return normalizeToolSlots(d.slots);
}

// ---------- Desenho dos lugares na janela (px a partir do canto do controle `picture`) ----------

export const PICTURE_CELL = 26;
export const PICTURE_PITCH = 27;
/** As duas colunas: x 16 e 43 da janela menos o x 14 do controle. */
export const PICTURE_COLUMNS_X: readonly [number, number] = [2, 29];
/** A 1ª linha: y 46 da janela menos o y 44 do controle. */
export const PICTURE_TOP = 2;
/** O vão a mais depois da linha que tem o último lugar de uma seção. */
export const PICTURE_SECTION_GAP = 4;

export interface PictureCell {
  readonly slot: number;
  readonly x: number;
  readonly y: number;
  /** O ícone: a 1ª ferramenta do lugar; null = lugar esvaziado (célula em branco). */
  readonly tool: ToolId | null;
}

/**
 * O lugar k fica na coluna k % 2 e na linha floor(k / 2); a linha r começa em PICTURE_TOP + r × PICTURE_PITCH + 4 × (linhas antes
 * de r que têm o último lugar de uma seção que não é a última). Inclui lugar vazio.
 */
export function slotPicture(slots: ToolSlots): readonly PictureCell[] {
  const lists = slotList(slots);
  // As linhas com o último lugar de uma seção que tem outra depois (duas na mesma linha dão um vão só).
  const gapRows = new Set<number>();
  let k = -1;
  let prev: 'slot' | 'separator' | null = null;
  for (const entry of slots) {
    if (entry === null) {
      if (prev === 'slot' && k + 1 < lists.length) gapRows.add(Math.floor(k / 2));
      prev = 'separator';
      continue;
    }
    k++;
    prev = 'slot';
  }
  return lists.map((tools, slot) => {
    const row = Math.floor(slot / 2);
    let gaps = 0;
    for (const r of gapRows) if (r < row) gaps++;
    return {
      slot,
      x: PICTURE_COLUMNS_X[slot % 2]!,
      y: PICTURE_TOP + row * PICTURE_PITCH + PICTURE_SECTION_GAP * gaps,
      tool: tools[0] ?? null,
    };
  });
}

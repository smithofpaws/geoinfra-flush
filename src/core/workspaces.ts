// Workspaces: os do usuário, os seis de fábrica, o atual, a lista do Window e do botão, as regras de
// nome (New e Rename), trocar, criar, renomear, apagar, Reset e o arquivo de preferência (versão 2). Preferência do programa: fora do
// documento e do Desfazer. Tudo puro.
import { FACTORY_LAYOUTS, FACTORY_WORKSPACES, type FactoryWorkspace } from './workspaceFactory';
import { DEFAULT_WORKSPACE_LAYOUT, fitWorkspace, readLayout, writeLayout, type Size, type WorkspaceLayout } from './workspaceLayout';

export { FACTORY_LAYOUTS, FACTORY_WORKSPACES, type FactoryWorkspace };

export interface WorkspaceEntry {
  readonly name: string;
  /** Layout salvo (New Workspace); null num de fábrica = o de fábrica. */
  readonly saved: WorkspaceLayout | null;
  /** Último layout usado; null = nunca usado. */
  readonly last: WorkspaceLayout | null;
}
export interface WorkspaceStore {
  readonly user: readonly WorkspaceEntry[];
  /** Os seis, nomes fixos. */
  readonly factory: readonly WorkspaceEntry[];
  /** Grafia guardada do atual. */
  readonly current: string;
}
export interface WorkspaceState {
  readonly store: WorkspaceStore;
  readonly layout: WorkspaceLayout;
}

export const DEFAULT_WORKSPACE_NAME = 'My Workspace';
const emptyFactory = (): WorkspaceEntry[] => FACTORY_WORKSPACES.map((name) => ({ name, saved: null, last: null }));
export const DEFAULT_WORKSPACE_STORE: WorkspaceStore = {
  user: [{ name: DEFAULT_WORKSPACE_NAME, saved: DEFAULT_WORKSPACE_LAYOUT, last: null }],
  factory: emptyFactory(),
  current: DEFAULT_WORKSPACE_NAME,
};

const norm = (s: string): string => s.trim().toLowerCase();
const same = (a: string, b: string): boolean => norm(a) === norm(b);
const byName = (a: string, b: string): number => a.localeCompare(b, undefined, { sensitivity: 'base' });

type Where = { readonly where: 'user' | 'factory'; readonly index: number; readonly entry: WorkspaceEntry };
function find(store: WorkspaceStore, name: string): Where | null {
  for (const where of ['user', 'factory'] as const) {
    const index = store[where].findIndex((e) => same(e.name, name));
    if (index >= 0) return { where, index, entry: store[where][index]! };
  }
  return null;
}
const setEntry = (store: WorkspaceStore, at: Where, entry: WorkspaceEntry): WorkspaceStore => ({
  ...store,
  [at.where]: store[at.where].map((e, i) => (i === at.index ? entry : e)),
});

// ---------- Lista e nomes ----------

export type WorkspaceMenuItem =
  | { readonly kind: 'workspace'; readonly name: string; readonly checked: boolean }
  | { readonly kind: 'separator' }
  | { readonly kind: 'reset' | 'new' | 'manage'; readonly label: string };

/** Os nomes do usuário em ordem alfabética (a lista do Manage). */
export function userWorkspaceNames(store: WorkspaceStore): readonly string[] {
  return store.user.map((e) => e.name).sort(byName);
}

/** A lista do Window > Workspace e do botão: do usuário, separador (só se houver), os de fábrica, separador, Reset, New, Manage. */
export function workspaceMenu(store: WorkspaceStore): readonly WorkspaceMenuItem[] {
  const items: WorkspaceMenuItem[] = [];
  const check = (name: string) => same(name, store.current);
  for (const name of userWorkspaceNames(store)) items.push({ kind: 'workspace', name, checked: check(name) });
  if (store.user.length > 0) items.push({ kind: 'separator' });
  for (const e of store.factory) items.push({ kind: 'workspace', name: e.name, checked: check(e.name) });
  items.push({ kind: 'separator' });
  items.push({ kind: 'reset', label: `Reset '${store.current}'` });
  items.push({ kind: 'new', label: 'New Workspace...' });
  items.push({ kind: 'manage', label: 'Manage Workspaces...' });
  return items;
}

/** O nome do atual em maiúsculas (o botão da barra). */
export const selectorLabel = (store: WorkspaceStore): string => store.current.toUpperCase();

export type NameCheck =
  /** OK desabilitado. */
  | { readonly kind: 'empty' }
  /** Rename: igual ao de antes, OK desabilitado. */
  | { readonly kind: 'same' }
  /** Só espaços: aviso, a janela fica. */
  | { readonly kind: 'blank' }
  /** Pergunta de sobrescrever (a grafia guardada). */
  | { readonly kind: 'exists'; readonly name: string }
  /** Sem os espaços das pontas. */
  | { readonly kind: 'ok'; readonly name: string };

export function checkNewWorkspaceName(store: WorkspaceStore, typed: string): NameCheck {
  if (typed === '') return { kind: 'empty' };
  const name = typed.trim();
  if (name === '') return { kind: 'blank' };
  const hit = find(store, name);
  return hit ? { kind: 'exists', name: hit.entry.name } : { kind: 'ok', name };
}

export function checkRenameWorkspace(store: WorkspaceStore, from: string, typed: string): NameCheck {
  if (typed === from) return { kind: 'same' };
  if (typed === '') return { kind: 'empty' };
  const name = typed.trim();
  if (name === '') return { kind: 'blank' };
  const other = [...store.user, ...store.factory].find((e) => e.name !== from && same(e.name, name));
  return other ? { kind: 'exists', name: other.name } : { kind: 'ok', name };
}

/** O que é guardado num workspace: sem o quadro do ícone; com F4 ativo, os grupos escondidos por ele voltam a aparecer. */
export function sessionFree(layout: WorkspaceLayout): WorkspaceLayout {
  return layout.flyout === null && layout.hiddenByF4 === null ? layout : { ...layout, flyout: null, hiddenByF4: null };
}

const layoutOf = (e: WorkspaceEntry, area: Size): WorkspaceLayout =>
  fitWorkspace(e.last ?? e.saved ?? FACTORY_LAYOUTS[e.name as FactoryWorkspace] ?? DEFAULT_WORKSPACE_LAYOUT, area);

// ---------- Operações ----------

/** Trocar grava o layout do que sai e aplica o último layout do que entra (o salvo só se nunca foi usado). */
export function switchWorkspace(state: WorkspaceState, area: Size, name: string): WorkspaceState {
  const target = find(state.store, name);
  if (!target || same(target.entry.name, state.store.current)) return state;
  let store = state.store;
  const cur = find(store, store.current);
  if (cur) store = setEntry(store, cur, { ...cur.entry, last: sessionFree(state.layout) });
  const entry = find(store, name)!.entry;
  return { store: { ...store, current: entry.name }, layout: layoutOf(entry, area) };
}

/** New Workspace confirmado (nome novo ou Yes): o layout não muda. */
export function saveWorkspaceAs(state: WorkspaceState, name: string): WorkspaceState {
  const free = sessionFree(state.layout);
  const hit = find(state.store, name);
  if (hit) {
    const store = setEntry(state.store, hit, { ...hit.entry, saved: free, last: free });
    return { store: { ...store, current: hit.entry.name }, layout: state.layout };
  }
  const entry: WorkspaceEntry = { name: name.trim(), saved: free, last: free };
  return { store: { ...state.store, user: [...state.store.user, entry], current: entry.name }, layout: state.layout };
}

/** Renomeia um do usuário; sobre um existente (escolha 6) o renomeado substitui o outro. */
export function renameWorkspace(state: WorkspaceState, from: string, to: string): WorkspaceState {
  const hit = find(state.store, from);
  const name = to.trim();
  if (!hit || hit.where !== 'user' || name === '') return state;
  const other = [...state.store.user.map((e, i) => ({ where: 'user' as const, index: i, entry: e })), ...state.store.factory.map((e, i) => ({ where: 'factory' as const, index: i, entry: e }))].find(
    (w) => same(w.entry.name, name) && !(w.where === 'user' && w.index === hit.index),
  );
  const wasCurrent = same(hit.entry.name, state.store.current);
  if (!other) {
    const user = state.store.user.map((e, i) => (i === hit.index ? { ...e, name } : e));
    return { ...state, store: { ...state.store, user, current: wasCurrent ? name : state.store.current } };
  }
  const user = state.store.user.filter((_, i) => i !== hit.index && !(other.where === 'user' && i === other.index));
  if (other.where === 'user') {
    const renamed = { ...hit.entry, name: other.entry.name };
    return { ...state, store: { ...state.store, user: [...user, renamed], current: wasCurrent || same(other.entry.name, state.store.current) ? renamed.name : state.store.current } };
  }
  // O outro é de fábrica: ele guarda o layout do renomeado e o renomeado sai da lista do usuário.
  const factory = state.store.factory.map((e, i) => (i === other.index ? { ...e, saved: hit.entry.saved, last: hit.entry.last } : e));
  return { ...state, store: { user, factory, current: wasCurrent || same(other.entry.name, state.store.current) ? other.entry.name : state.store.current } };
}

/** Apaga um do usuário; o atual passa ao primeiro da lista do usuário ou ao Essentials, e o layout dele é aplicado. */
export function deleteWorkspace(state: WorkspaceState, area: Size, name: string): WorkspaceState {
  const hit = find(state.store, name);
  if (!hit || hit.where !== 'user') return state;
  const user = state.store.user.filter((_, i) => i !== hit.index);
  let store: WorkspaceStore = { ...state.store, user };
  if (!same(hit.entry.name, state.store.current)) return { ...state, store };
  const next = userWorkspaceNames(store)[0] ?? 'Essentials';
  const entry = find(store, next)!.entry;
  store = { ...store, current: entry.name };
  return { store, layout: layoutOf(entry, area) };
}

/** Reset, sem pergunta: o layout salvo (do usuário: o da criação; de fábrica: o de fábrica ou o sobrescrito). */
export function resetWorkspace(state: WorkspaceState, area: Size): WorkspaceState {
  const cur = find(state.store, state.store.current);
  if (!cur) return state;
  const base = cur.entry.saved ?? FACTORY_LAYOUTS[cur.entry.name as FactoryWorkspace] ?? DEFAULT_WORKSPACE_LAYOUT;
  return { store: setEntry(state.store, cur, { ...cur.entry, last: cur.entry.saved }), layout: fitWorkspace(base, area) };
}

// ---------- Arquivo ----------

export const WORKSPACE_FILE_VERSION = 2;

const free = (l: WorkspaceLayout | null): unknown => (l ? writeLayout(sessionFree(l)) : null);
const entryJson = (e: WorkspaceEntry) => ({ name: e.name, saved: free(e.saved), last: free(e.last) });

export function serializeWorkspaceFile(state: WorkspaceState): string {
  return JSON.stringify({
    version: WORKSPACE_FILE_VERSION,
    current: state.store.current,
    layout: free(state.layout),
    user: state.store.user.map(entryJson),
    factory: state.store.factory.map(entryJson),
  });
}

const DEFAULT_STATE: WorkspaceState = { store: DEFAULT_WORKSPACE_STORE, layout: DEFAULT_WORKSPACE_LAYOUT };
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function readEntry(raw: unknown): WorkspaceEntry | null {
  if (!isObj(raw) || typeof raw.name !== 'string' || raw.name.trim() === '') return null;
  const one = (v: unknown): WorkspaceLayout | null | undefined => (v === null ? null : readLayout(v) ?? undefined);
  const saved = one(raw.saved);
  const last = one(raw.last);
  if (saved === undefined || last === undefined) return null;
  return { name: raw.name.trim(), saved, last };
}

/** null, JSON inválido, versão ≠ 2 ou qualquer layout inválido → o padrão. */
export function parseWorkspaceFile(text: string | null): WorkspaceState {
  if (text === null) return DEFAULT_STATE;
  try {
    const raw: unknown = JSON.parse(text);
    if (!isObj(raw) || raw.version !== WORKSPACE_FILE_VERSION || typeof raw.current !== 'string') return DEFAULT_STATE;
    if (!Array.isArray(raw.user) || !Array.isArray(raw.factory)) return DEFAULT_STATE;
    const layout = readLayout(raw.layout);
    if (!layout) return DEFAULT_STATE;
    const user: WorkspaceEntry[] = [];
    for (const r of raw.user) {
      const e = readEntry(r);
      if (!e || user.some((o) => same(o.name, e.name)) || FACTORY_WORKSPACES.some((n) => same(n, e.name))) return DEFAULT_STATE;
      user.push(e);
    }
    const factory = emptyFactory();
    for (const r of raw.factory) {
      const e = readEntry(r);
      const i = e ? factory.findIndex((f) => same(f.name, e.name)) : -1;
      if (!e || i < 0) return DEFAULT_STATE;
      factory[i] = { name: factory[i]!.name, saved: e.saved, last: e.last };
    }
    const store: WorkspaceStore = { user, factory, current: raw.current };
    const cur = find(store, raw.current);
    if (!cur) return DEFAULT_STATE;
    return { store: { ...store, current: cur.entry.name }, layout };
  } catch {
    return DEFAULT_STATE;
  }
}

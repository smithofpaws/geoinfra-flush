// Workspaces: lista, nomes, trocar, criar, renomear, apagar, Reset e o arquivo v2. As regras vêm
// (a3-*, a4-*, a5-*, b4-*);
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_WORKSPACE_STORE,
  FACTORY_LAYOUTS,
  checkNewWorkspaceName,
  checkRenameWorkspace,
  deleteWorkspace,
  parseWorkspaceFile,
  renameWorkspace,
  resetWorkspace,
  saveWorkspaceAs,
  selectorLabel,
  serializeWorkspaceFile,
  sessionFree,
  switchWorkspace,
  userWorkspaceNames,
  workspaceMenu,
  type WorkspaceState,
  type WorkspaceStore,
} from './workspaces';
import { DEFAULT_WORKSPACE_LAYOUT as D, toggleHidePanels, windowPanelCommand } from './workspaceLayout';

const AREA = { w: 1612, h: 994 };
const START: WorkspaceState = { store: DEFAULT_WORKSPACE_STORE, layout: D };
const labels = (s: WorkspaceStore) => workspaceMenu(s).map((i) => (i.kind === 'workspace' ? `${i.checked ? '*' : ''}${i.name}` : i.kind === 'separator' ? '---' : i.label));
/** O padrão com o Color flutuando, para ter um layout diferente do salvo. */
const moved = (s: WorkspaceState): WorkspaceState => ({ ...s, layout: windowPanelCommand(s.layout, AREA, 'history') });

describe('workspaceMenu e selectorLabel', () => {
  it('sem nenhum do usuário começa nos de fábrica; ordem alfabética sem maiúsculas', () => {
    const empty: WorkspaceStore = { ...DEFAULT_WORKSPACE_STORE, user: [], current: 'Essentials' };
    expect(labels(empty)).toEqual(['Animator', 'Classic', 'Debug', 'Designer', 'Developer', '*Essentials', '---', "Reset 'Essentials'", 'New Workspace...', 'Manage Workspaces...']);
    let s = START;
    for (const n of ['zeta', 'Alfa', 'beta']) s = saveWorkspaceAs(s, n);
    expect(userWorkspaceNames(s.store)).toEqual(['Alfa', 'beta', 'My Workspace', 'zeta']);
    expect(labels(s.store).slice(0, 5)).toEqual(['Alfa', '*beta', 'My Workspace', 'zeta', '---']);
  });
  it('a lista do padrão: My Workspace marcado, os seis, Reset, New, Manage', () => {
    expect(labels(DEFAULT_WORKSPACE_STORE)).toEqual([
      '*My Workspace', '---', 'Animator', 'Classic', 'Debug', 'Designer', 'Developer', 'Essentials', '---', "Reset 'My Workspace'", 'New Workspace...', 'Manage Workspaces...',
    ]);
  });
  it('selectorLabel em maiúsculas', () => {
    expect(selectorLabel(DEFAULT_WORKSPACE_STORE)).toBe('MY WORKSPACE');
    expect(selectorLabel({ ...DEFAULT_WORKSPACE_STORE, current: "Ana's Workspace" })).toBe("ANA'S WORKSPACE");
  });
});

describe('checkNewWorkspaceName e checkRenameWorkspace', () => {
  it('vazio, só espaços, existente sem maiúsculas (fábrica e usuário), novo sem as pontas', () => {
    const s = DEFAULT_WORKSPACE_STORE;
    expect(checkNewWorkspaceName(s, '')).toEqual({ kind: 'empty' });
    expect(checkNewWorkspaceName(s, '   ')).toEqual({ kind: 'blank' });
    expect(checkNewWorkspaceName(s, 'my workspace')).toEqual({ kind: 'exists', name: 'My Workspace' });
    expect(checkNewWorkspaceName(s, ' ANIMATOR ')).toEqual({ kind: 'exists', name: 'Animator' });
    expect(checkNewWorkspaceName(s, '  Teste  ')).toEqual({ kind: 'ok', name: 'Teste' });
  });
  it('igual, vazio, outro existente, só maiúsculas', () => {
    const s = saveWorkspaceAs(START, 'Zeta').store;
    expect(checkRenameWorkspace(s, 'Zeta', 'Zeta')).toEqual({ kind: 'same' });
    expect(checkRenameWorkspace(s, 'Zeta', '')).toEqual({ kind: 'empty' });
    expect(checkRenameWorkspace(s, 'Zeta', ' ')).toEqual({ kind: 'blank' });
    expect(checkRenameWorkspace(s, 'Zeta', 'my workspace')).toEqual({ kind: 'exists', name: 'My Workspace' });
    expect(checkRenameWorkspace(s, 'Zeta', 'ZETA')).toEqual({ kind: 'ok', name: 'ZETA' });
  });
});

describe('sessionFree', () => {
  it('tira o quadro do ícone e desfaz o F4 no que é guardado', () => {
    const f4 = toggleHidePanels(D, AREA);
    expect(f4.hiddenByF4).not.toBeNull();
    expect(sessionFree(f4)).toMatchObject({ flyout: null, hiddenByF4: null });
    expect(sessionFree(D)).toBe(D);
  });
});

describe('switchWorkspace', () => {
  it('com o atual devolve o mesmo estado; primeiro uso aplica o salvo, depois o último', () => {
    expect(switchWorkspace(START, AREA, 'my workspace')).toBe(START);
    const a = switchWorkspace(START, AREA, 'Animator');
    expect(a.store.current).toBe('Animator');
    expect(a.layout.left.length).toBe(1);
    expect(a.layout.top.map((g) => g.tabs[0])).toEqual(['timeline', 'motionEditor', 'tools']);
    const mine = moved(START);
    const out = switchWorkspace(mine, AREA, 'Animator');
    expect(out.store.user[0]!.last).toEqual(mine.layout);
    const back = switchWorkspace(out, AREA, 'My Workspace');
    expect(back.layout).toEqual(mine.layout);
    // O de fábrica usado volta com o último layout dele.
    const edited = { ...back, layout: windowPanelCommand(back.layout, AREA, 'history') };
    const again = switchWorkspace(switchWorkspace(out, AREA, 'My Workspace'), AREA, 'Animator');
    expect(again.layout).toEqual(out.layout);
    expect(edited.layout).not.toBe(back.layout);
  });
  it('nome que não existe não muda nada; não muta a entrada', () => {
    const copy = structuredClone(START);
    expect(switchWorkspace(START, AREA, 'Nada')).toBe(START);
    switchWorkspace(START, AREA, 'Debug');
    expect(START).toEqual(copy);
  });
  it('todo layout de fábrica é válido e se ajusta à área', () => {
    for (const n of ['Animator', 'Classic', 'Debug', 'Designer', 'Developer', 'Essentials'] as const) {
      const s = switchWorkspace(START, AREA, n);
      expect(s.layout.floating).toEqual([]);
      expect(FACTORY_LAYOUTS[n]).toBeDefined();
    }
  });
});

describe('saveWorkspaceAs', () => {
  it('cria e vira o atual; o layout não muda', () => {
    const mine = moved(START);
    const s = saveWorkspaceAs(mine, '  Novo ');
    expect(s.store.current).toBe('Novo');
    expect(s.layout).toBe(mine.layout);
    expect(s.store.user.find((e) => e.name === 'Novo')).toMatchObject({ saved: mine.layout, last: mine.layout });
  });
  it('sobrescreve mantendo a grafia; de fábrica continua de fábrica', () => {
    const mine = moved(START);
    const s = saveWorkspaceAs(mine, 'my WORKSPACE');
    expect(s.store.user.map((e) => e.name)).toEqual(['My Workspace']);
    expect(s.store.user[0]!.saved).toEqual(mine.layout);
    const f = saveWorkspaceAs(mine, 'animator');
    expect(f.store.current).toBe('Animator');
    expect(f.store.user.map((e) => e.name)).toEqual(['My Workspace']);
    expect(f.store.factory.find((e) => e.name === 'Animator')!.saved).toEqual(mine.layout);
  });
});

describe('renameWorkspace', () => {
  it('o atual acompanha; só do usuário', () => {
    const s = renameWorkspace(saveWorkspaceAs(START, 'Zeta'), 'Zeta', 'Omega');
    expect(s.store.current).toBe('Omega');
    expect(userWorkspaceNames(s.store)).toEqual(['My Workspace', 'Omega']);
    expect(renameWorkspace(START, 'Animator', 'X')).toBe(START);
  });
  it('sobre um existente: o renomeado substitui o outro (escolha 6)', () => {
    const two = saveWorkspaceAs(moved(START), 'Zeta');
    const s = renameWorkspace(two, 'Zeta', 'my workspace');
    expect(userWorkspaceNames(s.store)).toEqual(['My Workspace']);
    expect(s.store.current).toBe('My Workspace');
    const f = renameWorkspace(two, 'Zeta', 'Animator');
    expect(userWorkspaceNames(f.store)).toEqual(['My Workspace']);
    expect(f.store.current).toBe('Animator');
    expect(f.store.factory.find((e) => e.name === 'Animator')!.saved).not.toBeNull();
  });
});

describe('deleteWorkspace', () => {
  it('outro, o atual, o último; My Workspace pode ser apagado', () => {
    const two = saveWorkspaceAs(START, 'Zeta');
    const other = deleteWorkspace(two, AREA, 'My Workspace');
    expect(other.store.current).toBe('Zeta');
    expect(other.layout).toBe(two.layout);
    const cur = deleteWorkspace(two, AREA, 'Zeta');
    expect(cur.store.current).toBe('My Workspace');
    expect(userWorkspaceNames(cur.store)).toEqual(['My Workspace']);
    const last = deleteWorkspace(cur, AREA, 'My Workspace');
    expect(last.store.current).toBe('Essentials');
    expect(last.store.user).toEqual([]);
    expect(last.layout.bottom[0]!.tabs).toEqual(['timeline', 'motionEditor']);
    expect(deleteWorkspace(START, AREA, 'Debug')).toBe(START);
  });
});

describe('resetWorkspace', () => {
  it('do usuário ao salvo (o flutuante que não está nele some); de fábrica ao de fábrica ou ao sobrescrito', () => {
    const mine = moved(START);
    expect(mine.layout.floating[0]!.groups[0]!.hidden).toBe(false);
    const r = resetWorkspace(mine, AREA);
    expect(r.layout.floating[0]!.groups[0]!.hidden).toBe(true);
    const a = switchWorkspace(START, AREA, 'Animator');
    const edited = { ...a, layout: windowPanelCommand(a.layout, AREA, 'history') };
    expect(resetWorkspace(edited, AREA).layout.floating).toEqual([]);
    const over = saveWorkspaceAs(edited, 'Animator');
    const edited2 = { ...over, layout: { ...over.layout, floating: [] } };
    expect(resetWorkspace(edited2, AREA).layout.floating).toHaveLength(1);
  });
  it('nada disso muda a entrada', () => {
    const copy = structuredClone(START);
    resetWorkspace(START, AREA);
    renameWorkspace(START, 'My Workspace', 'X');
    deleteWorkspace(START, AREA, 'My Workspace');
    saveWorkspaceAs(START, 'Y');
    expect(START).toEqual(copy);
  });
});

describe('serializeWorkspaceFile e parseWorkspaceFile', () => {
  const state = (() => {
    let s = switchWorkspace(switchWorkspace(moved(START), AREA, 'Animator'), AREA, 'Debug');
    s = saveWorkspaceAs(s, 'Lembrar');
    return s;
  })();
  it('ida e volta guarda os do usuário, os de fábrica usados ou sobrescritos, o atual e o layout com os flutuantes; não guarda o quadro nem o F4', () => {
    const withSession = { ...state, layout: { ...state.layout, flyout: 'properties' as const, hiddenByF4: { groups: ['color'] } } };
    const text = serializeWorkspaceFile(withSession);
    expect(text).not.toMatch(/flyout|hiddenByF4/);
    const back = parseWorkspaceFile(text);
    expect(back.store.current).toBe('Lembrar');
    expect(back.store.user.map((e) => e.name)).toEqual(['My Workspace', 'Lembrar']);
    expect(back.store.factory.find((e) => e.name === 'Animator')!.last).not.toBeNull();
    expect(back.layout).toEqual(sessionFree({ ...state.layout }));
    expect(back.store.user[0]!.last).toEqual(state.store.user[0]!.last);
  });
  it('null, JSON inválido, versão 1 (o arquivo), versão 3, layout inválido → o padrão', () => {
    const def = parseWorkspaceFile(null);
    expect(def.store).toBe(DEFAULT_WORKSPACE_STORE);
    expect(def.layout).toBe(D);
    expect(parseWorkspaceFile('{oops').layout).toBe(D);
    expect(parseWorkspaceFile(JSON.stringify({ version: 1, timeline: {}, tools: {} })).layout).toBe(D);
    const ok = JSON.parse(serializeWorkspaceFile(state));
    const bad = (mut: (x: any) => void) => {
      const c = JSON.parse(JSON.stringify(ok));
      mut(c);
      return parseWorkspaceFile(JSON.stringify(c)).layout;
    };
    expect(bad((c) => (c.version = 3))).toBe(D);
    expect(bad((c) => c.layout.left[0].groups[0].tabs.push('variables'))).toBe(D);
    expect(bad((c) => (c.layout.left[0].groups[1].front = 'output'))).toBe(D);
    expect(bad((c) => (c.layout.left[0].groups[0].tabs = []))).toBe(D);
    expect(bad((c) => (c.layout.left[0].groups[0].id = c.layout.left[0].groups[1].id))).toBe(D);
    expect(bad((c) => (c.current = 'Nada'))).toBe(D);
    expect(bad((c) => (c.user[0].saved = 5))).toBe(D);
    expect(bad((c) => (c.user[1].name = 'my workspace'))).toBe(D);
  });
  it('números fora da faixa são presos; o texto gravado não tem nada do documento', () => {
    const ok = JSON.parse(serializeWorkspaceFile(START));
    ok.layout.heights.timeline = 5;
    expect(parseWorkspaceFile(JSON.stringify(ok)).layout.heights.timeline).toBe(114);
    expect(serializeWorkspaceFile(START)).not.toMatch(/timelines|symbols|shape|layers/);
  });
});

describe('panel-layout.json', () => {
  it('panel-layout.json não tem chave com as palavras do original (nada a migrar)', () => {
    const keys = (v: unknown): string[] => (Array.isArray(v) ? v.flatMap(keys) : typeof v === 'object' && v !== null ? Object.entries(v).flatMap(([k, x]) => [k, ...keys(x)]) : []);
    const file = JSON.parse(serializeWorkspaceFile({ store: DEFAULT_WORKSPACE_STORE, layout: D }));
    const all = keys(file);
    expect(all.length).toBeGreaterThan(10);
    for (const k of all) expect(k.toLowerCase(), k).not.toMatch(/fl[a]sh|c[s]4/);
    // e as chaves de topo e do layout são só as que o formato tem
    expect(Object.keys(file).sort()).toEqual(['current', 'factory', 'layout', 'user', 'version']);
  });
});

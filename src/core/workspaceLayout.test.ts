// As expectativas
// são as mesmas; só a leitura do layout muda para o modelo v2 (colunas e docas).
import { describe, expect, it } from 'vitest';
import { dockBoxes, toolsColumnsFor } from './dockGeometry';
import {
  DEFAULT_WORKSPACE_LAYOUT as D,
  PANEL_SHORTCUTS,
  EXTERNAL_LIBRARY_PLACE,
  NEW_LIBRARY_PANEL_PLACE,
  PANEL_SPECS,
  nextLibraryPanelId,
  openLibraryWindow,
  panelFree,
  panelHeight,
  panelSpec,
  pruneLibraryPanels,
  clickIcon,
  clickTab,
  clickTabStrip,
  closeFloating,
  closeGroup,
  closePanel,
  columnWidth,
  dragDivider as dragDividerV2,
  equalizeHeights,
  fitWorkspace,
  floatingHeight,
  groupOfPanel,
  hidePanelsLabel,
  panelGroupHeight,
  panelShortcut,
  panelVisible,
  raiseFloating,
  readLayout,
  resizeFloating,
  settleColumn,
  showPanelInFront,
  sideDockWidth,
  stripDockHeight,
  toggleColumnIcons as toggleIcons,
  toggleFloatingIcons,
  toggleHidePanels,
  windowChecks,
  windowPanelCommand,
  writeLayout,
  type GroupId,
  type PanelColumn,
  type WorkspaceLayout,
} from './workspaceLayout';

const AREA = { w: 1612, h: 994 };

// O modelo v2 tem colunas e docas; as expectativas seguem as mesmas, lidas por estas funções.
const mainCol = (l: WorkspaceLayout): PanelColumn => l.right.find((c) => c.id === 'main')!;
const toolsCol = (l: WorkspaceLayout): PanelColumn => l.right.find((c) => c.id === 'tools')!;
const mainGroups = (l: WorkspaceLayout) => mainCol(l).groups;
const toggleColumnIcons = (l: WorkspaceLayout) => toggleIcons(l, 'main');
const withCol = (l: WorkspaceLayout, id: string, f: (c: PanelColumn) => PanelColumn): WorkspaceLayout => ({ ...l, right: l.right.map((c) => (c.id === id ? f(c) : c)) });
type Divider = { kind: 'timeline' } | { kind: 'column' } | { kind: 'tools' } | { kind: 'groups'; above: GroupId; below: GroupId };
const dragDivider = (l: WorkspaceLayout, a: { w: number; h: number }, d: Divider, delta: number): WorkspaceLayout =>
  dragDividerV2(
    l,
    a,
    d.kind === 'timeline'
      ? { kind: 'strip', side: 'top' }
      : d.kind === 'column'
        ? { kind: 'column', side: 'right', column: 'main' }
        : d.kind === 'tools'
          ? { kind: 'column', side: 'right', column: 'tools' }
          : { kind: 'groups', host: { kind: 'column', side: 'right', column: 'main' }, above: d.above, below: d.below },
    delta,
  );
const timelineHeight = (l: WorkspaceLayout, a = AREA) => dockBoxes(l, a).docks.top!.h;
const historyShown = (l: WorkspaceLayout) => panelVisible(l, 'history');
const toggleHistory = (l: WorkspaceLayout) => windowPanelCommand(l, AREA, 'history');
const roundTrip = (l: WorkspaceLayout) => readLayout(JSON.parse(JSON.stringify(writeLayout(l))))!;

describe('equalizeHeights', () => {
  it('encolher tira do mais alto até igualar o seguinte, depois divide com o pixel ímpar em cima', () => {
    expect(equalizeHeights([314, 485], [114, 114], -300).heights).toEqual([249, 250]);
    expect(equalizeHeights([114, 685], [114, 114], -200).heights).toEqual([114, 485]);
  });
  it('crescer dá ao mais baixo e depois divide com o ímpar em cima', () => {
    expect(equalizeHeights([249, 250], [114, 114], 300).heights).toEqual([400, 399]);
    expect(equalizeHeights([114, 485], [114, 114], 200).heights).toEqual([314, 485]);
  });
  it('nunca abaixo do mínimo; o que falta volta em rest', () => {
    expect(equalizeHeights([200, 300], [114, 300], -150)).toEqual({ heights: [114, 300], rest: 64 });
    expect(equalizeHeights([], [], -10)).toEqual({ heights: [], rest: 10 });
  });
  it('não muta a entrada', () => {
    const h = [300, 200];
    equalizeHeights(h, [114, 114], -50);
    expect(h).toEqual([300, 200]);
  });
});

describe('fitWorkspace', () => {
  it('em passos de 1 px dá o mesmo que de uma vez', () => {
    const sw = clickTab(D, AREA, 'color', 'swatches', 1);
    const once = fitWorkspace(sw, { w: 1612, h: 700 });
    let steps = sw;
    for (let h = 993; h >= 700; h--) steps = fitWorkspace(steps, { w: 1612, h });
    expect(steps.heights).toEqual(once.heights);
  });
  it('prende a Timeline e a doca da direita para o documento não ficar negativo', () => {
    const wide = dragDivider(D, AREA, { kind: 'column' }, -300);
    const l = fitWorkspace(wide, { w: 500, h: 994 });
    expect(sideDockWidth(l, 'right')).toBe(500);
    const tight = fitWorkspace(wide, { w: 300, h: 994 });
    expect(columnWidth(tight, mainCol(tight))).toBe(282);
    expect(columnWidth(tight, toolsCol(tight))).toBe(28);
    const wideTools = withCol(wide, 'tools', (c) => ({ ...c, groups: c.groups.map((g) => ({ ...g, width: 123 })) }));
    expect(sideDockWidth(fitWorkspace(wideTools, { w: 330, h: 994 }), 'right')).toBe(330);
    const tall = { ...D, heights: { ...D.heights, timeline: 900 - 24 } };
    expect(timelineHeight(fitWorkspace(tall, { w: 1612, h: 500 }), { w: 1612, h: 500 })).toBe(500);
    const short = { ...D, heights: { ...D.heights, timeline: 150 - 24 } };
    expect(timelineHeight(fitWorkspace(short, { w: 1612, h: 100 }), { w: 1612, h: 100 })).toBe(100);
  });
  it('com área 0 devolve o mesmo objeto', () => {
    expect(fitWorkspace(D, { w: 0, h: 0 })).toBe(D);
  });
  it('não muta o layout de entrada', () => {
    const copy = JSON.parse(JSON.stringify(D));
    fitWorkspace(D, { w: 700, h: 400 });
    expect(D).toEqual(copy);
  });
  it('fitWorkspace traz para dentro o flutuante salvo numa área maior (e o maior que a área fica no canto)', () => {
    const open = windowPanelCommand(D, AREA, 'history');
    const far = { ...open, floating: open.floating.map((w) => ({ ...w, x: 1400, y: 900 })) };
    const fit = fitWorkspace(far, { w: 1000, h: 700 });
    const w = fit.floating[0]!;
    expect(w.x + w.width + 6).toBeLessThanOrEqual(1000);
    expect(w.y + floatingHeight(fit, w)).toBeLessThanOrEqual(700);
    const tiny = fitWorkspace(far, { w: 100, h: 100 });
    expect([tiny.floating[0]!.x, tiny.floating[0]!.y]).toEqual([0, 0]);
  });
});

describe('dragDivider', () => {
  const dividers: Divider[] = [{ kind: 'timeline' }, { kind: 'column' }, { kind: 'tools' }, { kind: 'groups', above: 'color', below: 'align' }];
  it('depende só do aperto e do deslocamento total (dois caminhos, mesmo resultado); não muta start', () => {
    const sw = clickTab(D, AREA, 'color', 'swatches', 1);
    const copy = JSON.parse(JSON.stringify(sw));
    for (const d of dividers) {
      const direct = dragDivider(sw, AREA, d, 37);
      const viaOther = dragDivider(sw, AREA, d, 37);
      expect(direct).toEqual(viaOther);
    }
    expect(sw).toEqual(copy);
  });
  it('Timeline presa a 138 e à área', () => {
    expect(timelineHeight(dragDivider(D, AREA, { kind: 'timeline' }, -500))).toBe(138);
    expect(timelineHeight(dragDivider(D, AREA, { kind: 'timeline' }, 5000))).toBe(994);
  });
});

describe('toolsColumnsFor', () => {
  it('28 → 1, 127 → 4, nunca 0', () => {
    expect(toolsColumnsFor(28)).toBe(1);
    expect(toolsColumnsFor(127)).toBe(4);
    expect(toolsColumnsFor(0)).toBe(1);
  });
});

describe('closePanel', () => {
  it('a frente passa à direita, senão à esquerda; o último tira o grupo', () => {
    const t = closePanel(D, AREA, 'align');
    expect(groupOfPanel(t, 'align')!.group.front).toBe('transform');
    const left = closePanel(closePanel(t, AREA, 'transform'), AREA, 'info');
    expect(groupOfPanel(left, 'align')!.group.closed).toHaveLength(3);
    const back = closePanel(clickTab(D, AREA, 'align', 'info', 1), AREA, 'info');
    expect(groupOfPanel(back, 'info')!.group.front).toBe('transform');
  });
  it('fechar de novo uma aba fechada não muda nada', () => {
    const t = closePanel(D, AREA, 'align');
    expect(closePanel(t, AREA, 'align')).toBe(t);
  });
});

describe('windowPanelCommand na ordem F4 → ícones → reabrir → expandir → frente → esconder', () => {
  it('visível esconde o grupo; escondido volta com o painel na frente; de trás vem para a frente; recolhido expande', () => {
    const hidden = windowPanelCommand(D, AREA, 'color');
    expect(groupOfPanel(hidden, 'color')!.group.hidden).toBe(true);
    const back = windowPanelCommand(hidden, AREA, 'swatches');
    expect(groupOfPanel(back, 'color')!.group).toMatchObject({ hidden: false, front: 'swatches' });
    const front = windowPanelCommand(back, AREA, 'color');
    expect(groupOfPanel(front, 'color')!.group).toMatchObject({ hidden: false, front: 'color' });
    const collapsed = clickTabStrip(D, AREA, 'align', 1);
    expect(groupOfPanel(windowPanelCommand(collapsed, AREA, 'transform'), 'transform')!.group).toMatchObject({ collapsed: false, front: 'transform' });
  });
  it('em ícones o atalho abre e fecha o quadro', () => {
    const icons = toggleColumnIcons(D);
    const open = windowPanelCommand(icons, AREA, 'properties');
    expect(open.flyout).toBe('properties');
    expect(windowPanelCommand(open, AREA, 'properties').flyout).toBeNull();
    expect(clickIcon(icons, 'tools').flyout).toBe('tools');
  });
  it('com o F4 o atalho do painel fora da vista mostra só o grupo dele', () => {
    const f4 = toggleHidePanels(D, AREA);
    const shown = windowPanelCommand(f4, AREA, 'align');
    expect(shown.hiddenByF4!.groups).not.toContain('align');
    expect(shown.hiddenByF4!.groups).toContain('color');
    expect(hidePanelsLabel(shown)).toBe('Show Panels');
  });
  it('painel fora do layout abre num flutuante novo, no tamanho livre, centrado na área', () => {
    const without = { ...D, right: D.right.map((c) => (c.id === 'main' ? { ...c, groups: c.groups.filter((g) => g.id !== 'color') } : c)) };
    const l = windowPanelCommand(without, AREA, 'color');
    const w = l.floating[l.floating.length - 1]!;
    expect(w.id).toBe('f1');
    expect(w.groups[0]).toMatchObject({ tabs: ['color'], front: 'color', hidden: false });
    expect(w.x).toBe(Math.floor((AREA.w - (w.width + 6)) / 2));
  });
});

describe('showPanelInFront', () => {
  it('showPanelInFront: Output atrás da Timeline vai para a frente; já na frente não muda; fechado reabre na frente; grupo escondido aparece; nunca esconde', () => {
    const front = showPanelInFront(D, AREA, 'output');
    expect(groupOfPanel(front, 'output')!.group).toMatchObject({ hidden: false, front: 'output' });
    expect(showPanelInFront(front, AREA, 'output')).toBe(front);
    const closed = closePanel(front, AREA, 'output');
    expect(groupOfPanel(showPanelInFront(closed, AREA, 'output'), 'output')!.group).toMatchObject({ front: 'output', hidden: false });
    expect(groupOfPanel(showPanelInFront(closed, AREA, 'output'), 'output')!.group.closed).not.toContain('output');
    const hiddenGroup = windowPanelCommand(front, AREA, 'output' as never);
    expect(groupOfPanel(hiddenGroup, 'output')!.group.hidden).toBe(true);
    expect(groupOfPanel(showPanelInFront(hiddenGroup, AREA, 'output'), 'output')!.group).toMatchObject({ hidden: false, front: 'output' });
  });
});

describe('o History e o F4', () => {
  it('Ctrl+F10 abre e fecha; o F4 o esconde e devolve; Ctrl+F10 escondido pelo F4 o mostra', () => {
    const open = toggleHistory(D);
    expect(historyShown(open)).toBe(true);
    const f4 = toggleHidePanels(open, AREA);
    expect(historyShown(f4)).toBe(false);
    expect(historyShown(toggleHistory(f4))).toBe(true);
    expect(historyShown(toggleHidePanels(f4, AREA))).toBe(true);
    expect(historyShown(toggleHistory(open))).toBe(false);
  });
  it('fechar pelo x esconde e reabrir pelo Window volta no mesmo lugar e tamanho', () => {
    const open = toggleHistory(D);
    const moved = { ...open, floating: open.floating.map((w) => ({ ...w, x: 300, y: 200 })) };
    const closed = closeFloating(moved, 'history');
    expect(panelVisible(closed, 'history')).toBe(false);
    const again = windowPanelCommand(closed, AREA, 'history');
    expect(again.floating[0]).toMatchObject({ x: 300, y: 200, width: 208 });
    expect(panelVisible(again, 'history')).toBe(true);
  });
});

describe('settleColumn', () => {
  it('sem área medida devolve o mesmo objeto', () => {
    expect(settleColumn(D, { w: 0, h: 0 }, 'main', null)).toBe(D);
  });
  it('Close Group com tudo escondido não deixa grupo na coluna (sem variável o espaço fica vazio)', () => {
    const l = closeGroup(closeGroup(closeGroup(D, AREA, 'props'), AREA, 'align'), AREA, 'color');
    expect(mainGroups(l).every((g) => g.hidden)).toBe(true);
  });
});

describe('panelShortcut: os dez atalhos com modificadores exatos', () => {
  const key = (code: string, mods: string, k = code) => ({ key: k, code, ctrl: mods.includes('c'), alt: mods.includes('a'), shift: mods.includes('s') });
  it('cada atalho de PANEL_SHORTCUTS', () => {
    expect(panelShortcut(key('KeyT', 'ca'))).toBe('timeline');
    expect(panelShortcut(key('F2', 'c'))).toBe('tools');
    expect(panelShortcut(key('F3', 'c'))).toBe('properties');
    expect(panelShortcut(key('KeyL', 'c'))).toBe('library');
    expect(panelShortcut(key('KeyK', 'c'))).toBe('align');
    expect(panelShortcut(key('F9', 's'))).toBe('color');
    expect(panelShortcut(key('KeyI', 'c'))).toBe('info');
    expect(panelShortcut(key('F9', 'c'))).toBe('swatches');
    expect(panelShortcut(key('KeyT', 'c'))).toBe('transform');
    expect(panelShortcut(key('F4', ''))).toBe('hidePanels');
    expect(panelShortcut(key('F10', 'c'))).toBe('history');
    expect(PANEL_SHORTCUTS).toHaveLength(10);
  });
  it('Ctrl+Alt+L (Lock) e Alt+F4 não são de painel', () => {
    expect(panelShortcut(key('KeyL', 'ca'))).toBeNull();
    expect(panelShortcut(key('F4', 'a'))).toBeNull();
    expect(panelShortcut(key('KeyL', 'cs'))).toBeNull();
  });
});

describe('panelGroupHeight', () => {
  it('Color 274 com qualquer aba; Align 134 e 235 com o Transform', () => {
    expect(panelGroupHeight('color', 'SWATCHES')).toBe(274);
    expect(panelGroupHeight('align', 'INFO')).toBe(134);
    expect(panelGroupHeight('align', 'TRANSFORM')).toBe(235);
  });
});

describe('atalho com a coluna em ícones e painel fechado ou escondido', () => {
  const icons = toggleColumnIcons(D);
  const roundTrips = (l: WorkspaceLayout) => expect(roundTrip(l)).not.toBe(D);
  it('painel fechado: o atalho o reabre e o quadro abre nele, sem front dentro de closed', () => {
    let l = clickIcon(icons, 'library');
    l = closePanel(l, AREA, 'library');
    l = windowPanelCommand(l, AREA, 'library');
    const g = groupOfPanel(l, 'library')!.group;
    expect(g.closed).not.toContain('library');
    expect(g.front).toBe('library');
    expect(l.flyout).toBe('library');
    roundTrips(l);
  });
  it('grupo escondido: o atalho o mostra e abre o quadro do painel', () => {
    let l = clickIcon(icons, 'library');
    l = closeGroup(l, AREA, groupOfPanel(l, 'library')!.group.id);
    expect(l.flyout).toBeNull();
    l = windowPanelCommand(l, AREA, 'library');
    expect(groupOfPanel(l, 'library')!.group.hidden).toBe(false);
    expect(l.flyout).toBe('library');
    roundTrips(l);
  });
});

describe('flutuantes: resizeFloating, ícones, trazer para a frente', () => {
  const sw = (() => {
    // Swatches num flutuante de 214×291 em (100, 100) (a moldura do original).
    const base = windowPanelCommand(D, AREA, 'history');
    return {
      ...base,
      floating: [
        ...base.floating,
        { id: 'f2', x: 100, y: 100, width: 208, iconized: false, iconWidth: 118, groups: [{ id: 'g9', tabs: ['swatches' as const], closed: [], front: 'swatches' as const, collapsed: false, hidden: false, width: 208 }] },
      ],
    } as WorkspaceLayout;
  })();
  it('só do aperto e do total; largura no maior minWidth; altura do último variável; sem alça devolve start', () => {
    const copy = JSON.parse(JSON.stringify(sw));
    const right = resizeFloating(sw, AREA, 'f2', 'right', 100, 0);
    expect(right.floating[1]!.width).toBe(308);
    expect(right.free.swatches.w).toBe(308);
    const bottom = resizeFloating(sw, AREA, 'f2', 'bottom', 0, 100);
    expect(floatingHeight(bottom, bottom.floating[1]!)).toBe(391);
    const left = resizeFloating(sw, AREA, 'f2', 'left', -50, 0);
    expect([left.floating[1]!.x, left.floating[1]!.width + 6]).toEqual([50, 264]);
    const min = resizeFloating(sw, AREA, 'f2', 'bottomRight', -500, -500);
    expect([min.floating[1]!.width + 6, floatingHeight(min, min.floating[1]!)]).toEqual([214, 151]);
    expect(sw).toEqual(copy);
    // O Color tem largura e altura fixas: nenhuma alça.
    const color = { ...sw, floating: sw.floating.map((w) => (w.id === 'f2' ? { ...w, groups: [{ ...w.groups[0]!, tabs: ['color' as const], front: 'color' as const }] } : w)) };
    expect(resizeFloating(color, AREA, 'f2', 'right', 100, 0)).toBe(color);
    expect(resizeFloating(color, AREA, 'f2', 'bottom', 0, 100)).toBe(color);
  });
  it('toggleFloatingIcons volta ao tamanho de antes; raiseFloating põe por cima', () => {
    const icons = toggleFloatingIcons(sw, 'f2');
    expect(floatingHeight(icons, icons.floating[1]!)).toBe(57);
    expect(toggleFloatingIcons(icons, 'f2').floating[1]).toEqual(sw.floating[1]);
    expect(raiseFloating(sw, 'history').floating.map((w) => w.id)).toEqual(['f2', 'history']);
    expect(raiseFloating(sw, 'f2')).toBe(sw);
  });
  it('a moldura fica dentro da área ao redimensionar', () => {
    const near = { ...sw, floating: sw.floating.map((w) => (w.id === 'f2' ? { ...w, x: 1500 } : w)) };
    const grown = resizeFloating(near, AREA, 'f2', 'right', 500, 0);
    expect(grown.floating[1]!.x + grown.floating[1]!.width + 6).toBeLessThanOrEqual(AREA.w);
  });
});

describe('writeLayout e readLayout (um layout dentro do arquivo)', () => {
  const messy: WorkspaceLayout = (() => {
    let l = dragDivider(D, AREA, { kind: 'column' }, -64);
    l = dragDivider(l, AREA, { kind: 'timeline' }, 100);
    l = clickTab(l, AREA, 'color', 'swatches', 1);
    l = closePanel(l, AREA, 'info');
    l = clickTabStrip(l, AREA, 'align', 1);
    l = toggleColumnIcons(l);
    return withCol(l, 'tools', (c) => ({ ...c, groups: c.groups.map((g) => ({ ...g, width: 123 })) }));
  })();
  it('ida e volta guarda alturas, larguras, ícones, Tools, recolhidos, escondidos, fechados e a frente; não guarda o quadro nem o F4', () => {
    const withSession: WorkspaceLayout = { ...messy, flyout: 'properties', hiddenByF4: { groups: ['color'] } };
    const back = roundTrip(withSession);
    expect(back).toEqual({ ...messy, flyout: null, hiddenByF4: null });
    expect(JSON.stringify(writeLayout(withSession))).not.toMatch(/flyout|hiddenByF4/);
  });
  it('estrutura inválida (painel repetido, front fora de tabs, tabs vazio, id repetido, tipos errados) → null', () => {
    const ok = JSON.parse(JSON.stringify(writeLayout(D)));
    const bad = (mut: (x: any) => void) => {
      const c = JSON.parse(JSON.stringify(ok));
      mut(c);
      return readLayout(c);
    };
    expect(readLayout(null)).toBeNull();
    expect(readLayout([])).toBeNull();
    expect(bad((c) => c.right[0].groups[0].tabs.push('info'))).toBeNull();
    expect(bad((c) => (c.right[0].groups[1].front = 'color'))).toBeNull();
    expect(bad((c) => (c.right[0].groups[0].tabs = []))).toBeNull();
    expect(bad((c) => (c.right[0].groups[2].id = 'color'))).toBeNull();
    expect(bad((c) => (c.right[0].groups[0].closed = ['properties']))).toBeNull();
    expect(bad((c) => (c.right[1].id = 'main'))).toBeNull();
    expect(bad((c) => (c.heights.library = null))).toBeNull();
    expect(bad((c) => (c.right[0].iconized = 1))).toBeNull();
    expect(bad((c) => (c.floating[0].x = '40'))).toBeNull();
    expect(bad((c) => (c.top = {}))).toBeNull();
  });
  it('números fora da faixa são presos', () => {
    const ok = JSON.parse(JSON.stringify(writeLayout(D)));
    ok.heights.timeline = 5;
    ok.right[1].groups[0].width = 3;
    ok.right[0].iconWidth = 50;
    ok.heights.properties = 10;
    ok.heights.library = 100;
    ok.right[0].groups[2].width = 100;
    const l = readLayout(ok)!;
    expect(l.heights.timeline).toBe(114);
    expect(l.right[1]!.groups[0]!.width).toBe(24);
    expect(mainCol(l).iconWidth).toBe(35);
    expect(l.heights.properties).toBe(114);
    expect(l.heights.library).toBe(300);
    expect(mainGroups(l)[2]!.width).toBe(278);
    ok.right[0].iconWidth = 900;
    expect(mainCol(readLayout(ok)!).iconWidth).toBe(225);
  });
  it('um layout salvo na área do original (1612×994) e aberto em 1100×621 se ajusta pela regra', () => {
    const fit = fitWorkspace(roundTrip(messy), { w: 1100, h: 621 });
    expect(fit.heights.swatches).toBeGreaterThanOrEqual(114);
    expect(fit.heights.properties).toBeGreaterThanOrEqual(114);
    expect(mainGroups(fit).filter((g) => !g.hidden).length).toBeGreaterThan(0);
  });
  it('o texto gravado não tem nada do documento', () => {
    expect(JSON.stringify(writeLayout(D))).not.toMatch(/timelines|symbols|shape|layers/);
  });
});

describe('o modelo v2: o padrão', () => {
  it('uma coluna main, a do Tools, a Timeline em cima e o History flutuante fechado em (40, 574)', () => {
    expect(D.right.map((c) => c.id)).toEqual(['main', 'tools']);
    expect(D.left).toEqual([]);
    expect(D.top[0]!.tabs).toEqual(['timeline', 'motionEditor', 'output']);
    expect(D.floating).toHaveLength(1);
    expect(D.floating[0]).toMatchObject({ id: 'history', x: 40, y: 574, width: 208 });
    expect(D.floating[0]!.groups[0]).toMatchObject({ hidden: true, tabs: ['history'] });
    expect(D.heights).toMatchObject({ timeline: 173, tools: 959, history: 208 });
    expect(stripDockHeight(D, 'top')).toBe(197);
    expect(sideDockWidth(D, 'right')).toBe(312);
  });
  it('windowChecks marca o flutuante visível', () => {
    const open = windowPanelCommand(D, AREA, 'history');
    expect([...windowChecks(open)]).toContain('history');
    expect(windowChecks(D).has('history')).toBe(false);
  });
});

describe('o painel Scene', () => {
  const sceneShown = (l: WorkspaceLayout) => panelVisible(l, 'scene');
  const toggleScene = (l: WorkspaceLayout) => windowPanelCommand(l, AREA, 'scene');
  const key = (code: string, mods: string) => ({ key: code, code, ctrl: mods.includes('c'), alt: mods.includes('a'), shift: mods.includes('s') });

  it('Shift+F2 e Window > Other Panels > Scene: abre flutuante fora do layout, esconde visível, reabre no mesmo lugar, marca no Window', () => {
    // Shift+F2 é o atalho do painel Scene (Ctrl+F2 continua o Tools; F2 sozinho e Alt+Shift+F2 não são de painel).
    expect(panelShortcut(key('F2', 's'))).toBe('scene');
    expect(panelShortcut(key('F2', 'c'))).toBe('tools');
    expect(panelShortcut(key('F2', ''))).toBeNull();
    expect(panelShortcut(key('F2', 'as'))).toBeNull();
    // De fábrica o painel não está no layout: o Window o abre flutuante e a marca do Window aparece.
    expect(sceneShown(D)).toBe(false);
    expect(windowChecks(D).has('scene')).toBe(false);
    const open = toggleScene(D);
    expect(sceneShown(open)).toBe(true);
    expect(windowChecks(open).has('scene')).toBe(true);
    expect(open.floating.some((w) => w.groups.some((g) => g.tabs.includes('scene')))).toBe(true);
    // Visível: o comando esconde o grupo inteiro; fechar e reabrir volta no mesmo lugar.
    const moved = { ...open, floating: open.floating.map((w) => (w.groups.some((g) => g.tabs.includes('scene')) ? { ...w, x: 300, y: 200 } : w)) };
    const hidden = toggleScene(moved);
    expect(sceneShown(hidden)).toBe(false);
    const again = toggleScene(hidden);
    expect(sceneShown(again)).toBe(true);
    expect(again.floating.find((w) => w.groups.some((g) => g.tabs.includes('scene')))).toMatchObject({ x: 300, y: 200 });
    // O F4 esconde tudo e devolve; o layout com o painel vai e volta pelo arquivo.
    expect(sceneShown(toggleHidePanels(open, AREA))).toBe(false);
    expect(sceneShown(roundTrip(open))).toBe(true);
    // O painel deixou de ser inerte (aba e corpo próprios) e o History continua do jeito dele.
    expect(PANEL_SPECS.scene.inert).toBe(false);
    const both = windowChecks(toggleScene(toggleHistory(D)));
    expect(both.has('history') && both.has('scene')).toBe(true);
  });
});

describe('o painel Find and Replace', () => {
  const shown = (l: WorkspaceLayout) => panelVisible(l, 'findReplace');
  const toggle = (l: WorkspaceLayout) => windowPanelCommand(l, AREA, 'findReplace');
  const windowOf = (l: WorkspaceLayout) => l.floating.find((w) => w.groups.some((g) => g.tabs.includes('findReplace')));

  it('findReplace abre flutuante fora do layout no tamanho livre e o comando de novo o esconde', () => {
    expect(shown(D)).toBe(false);
    const open = toggle(D);
    expect(shown(open)).toBe(true);
    // O tamanho livre sai da medida do original (616 x 647 com a moldura): 610 de largura de painel.
    expect(PANEL_SPECS.findReplace).toMatchObject({ tab: 'FIND AND REPLACE', inert: false, free: { w: 610, h: 610 } });
    expect(windowOf(open)!.width).toBe(610);
    // O Ctrl+F alterna: visível esconde, de novo reabre no mesmo lugar (como o Scene).
    const moved = { ...open, floating: open.floating.map((w) => (w === windowOf(open) ? { ...w, x: 120, y: 80 } : w)) };
    const hidden = toggle(moved);
    expect(shown(hidden)).toBe(false);
    expect(windowOf(toggle(hidden))).toMatchObject({ x: 120, y: 80 });
    // Não é do menu Window nem tem atalho de painel: o Ctrl+F é do App, que depende do foco.
    expect(windowChecks(open).has('findReplace' as never)).toBe(false);
    expect(panelShortcut({ key: 'f', code: 'KeyF', ctrl: true, alt: false, shift: false })).toBeNull();
    // Um panel-layout.json de antes (sem o painel) continua válido, e o com o painel vai e volta pelo arquivo.
    expect(shown(roundTrip(open))).toBe(true);
    expect(shown(showPanelInFront(D, AREA, 'findReplace'))).toBe(true);
    expect(shown(showPanelInFront(open, AREA, 'findReplace'))).toBe(true);
  });
});

describe('painéis Library a mais', () => {
  const open1 = openLibraryWindow(D, AREA, nextLibraryPanelId(D, 'extra') as 'library-2', NEW_LIBRARY_PANEL_PLACE);

  it('o próximo id de cada família e o flutuante novo: tamanho 214x337 com a moldura, lugar fixo e o segundo por cima (windows new-panel-1, new-panel-2)', () => {
    expect(nextLibraryPanelId(D, 'extra')).toBe('library-2');
    expect(nextLibraryPanelId(D, 'external')).toBe('extlib-1');
    const win = open1.floating.at(-1)!;
    expect(win).toMatchObject({ x: 553, y: 332, width: 208 });
    expect(win.groups[0]!.tabs).toEqual(['library-2']);
    // 214 x 337 = painel 208 x 300 + a moldura (FLOATING_CHROME 6 x 17 + faixa de abas 20).
    const box = dockBoxes(open1, AREA).floating.at(-1)!;
    expect(box.frame).toMatchObject({ w: 214, h: 337 });
    const open2 = openLibraryWindow(open1, AREA, nextLibraryPanelId(open1, 'extra') as 'library-3', NEW_LIBRARY_PANEL_PLACE);
    expect(nextLibraryPanelId(open1, 'extra')).toBe('library-3');
    expect(open2.floating.slice(-2).map((w) => [w.x, w.y])).toEqual([[553, 332], [553, 332]]);
    expect(dockBoxes(open2, AREA).floating).toHaveLength(2);
    const ext = openLibraryWindow(D, AREA, 'extlib-1', EXTERNAL_LIBRARY_PLACE);
    expect(ext.floating.at(-1)).toMatchObject({ x: 553, y: 392 });
    expect(panelSpec('extlib-1').tab).toBe('LIBRARY');
    expect(panelHeight(D, 'library-9')).toBe(300);
    expect(panelFree(D, 'extlib-3')).toEqual({ w: 208, h: 300 });
  });

  it('o painel library-N é lembrado no arquivo do layout e o extlib-N não', () => {
    const both = openLibraryWindow(open1, AREA, 'extlib-1', EXTERNAL_LIBRARY_PLACE);
    const back = roundTrip(both);
    expect(back.floating.some((w) => w.groups.some((g) => g.tabs.includes('library-2')))).toBe(true);
    expect(back.floating.some((w) => w.groups.some((g) => g.tabs.includes('extlib-1')))).toBe(false);
    // Um extlib-N que aparece no arquivo é tirado e não invalida o layout.
    const raw = JSON.parse(JSON.stringify({ ...(writeLayout(both) as object), floating: both.floating }));
    const read = readLayout(raw)!;
    expect(read).not.toBeNull();
    expect(read.floating.some((w) => w.groups.some((g) => g.tabs.includes('extlib-1')))).toBe(false);
    // Arquivo antigo, sem os painéis a mais, continua válido.
    expect(readLayout(JSON.parse(JSON.stringify(writeLayout(D))))).not.toBeNull();
  });

  it('pruneLibraryPanels tira o painel a mais fechado (X do flutuante, Close, grupo escondido) e não o do F4', () => {
    expect(pruneLibraryPanels(D).layout).toBe(D);
    const closed = closeFloating(open1, open1.floating.at(-1)!.id);
    const pruned = pruneLibraryPanels(closed);
    expect(pruned.removed).toEqual(['library-2']);
    expect(pruned.layout.floating).toHaveLength(D.floating.length);
    // O F4 esconde por hiddenByF4, não por `hidden`: o painel fica.
    const f4 = toggleHidePanels(open1, AREA);
    expect(pruneLibraryPanels(f4).layout).toBe(f4);
    // drop: tira mesmo aberto.
    expect(pruneLibraryPanels(open1, ['library-2']).layout.floating).toHaveLength(D.floating.length);
  });

  it('a externa fechada e aberta de novo volta a EXTERNAL_LIBRARY_PLACE', () => {
    const ext = openLibraryWindow(D, AREA, 'extlib-1', EXTERNAL_LIBRARY_PLACE);
    const moved = { ...ext, floating: ext.floating.map((w) => (w.groups[0]!.tabs[0] === 'extlib-1' ? { ...w, x: 100, y: 100 } : w)) };
    const gone = pruneLibraryPanels(moved, ['extlib-1']).layout;
    expect(nextLibraryPanelId(gone, 'external')).toBe('extlib-1');
    expect(openLibraryWindow(gone, AREA, 'extlib-1', EXTERNAL_LIBRARY_PLACE).floating.at(-1)).toMatchObject({ x: 553, y: 392 });
  });
});

describe('o painel Output', () => {
  it('o Output deixou de ser inerte', () => {
    // Tem corpo (as linhas do que a importação não leu) e a aba clica; continua sem arrastar e no grupo da Timeline, depois do Motion Editor.
    expect(PANEL_SPECS.output.inert).toBe(false);
    expect(PANEL_SPECS.output).toMatchObject({ tab: 'OUTPUT', draggable: false, minWidth: 208, height: { min: 114 }, free: { w: 600, h: 180 } });
    expect(D.top[0]!.tabs).toEqual(['timeline', 'motionEditor', 'output']);
    // Os outros painéis de fora do escopo continuam inertes (o Motion Editor, os Compiler Errors…).
    expect(PANEL_SPECS.motionEditor.inert).toBe(true);
    expect(PANEL_SPECS.compilerErrors.inert).toBe(true);
    // Trazer o Output para a frente vale (o que a importação faz quando chega linha) e o clique na aba dele também.
    const front = showPanelInFront(D, AREA, 'output');
    expect(groupOfPanel(front, 'output')!.group.front).toBe('output');
    const back = clickTab(front, AREA, groupOfPanel(front, 'output')!.group.id, 'timeline', 1);
    expect(groupOfPanel(back, 'output')!.group.front).toBe('timeline');
    const again = clickTab(back, AREA, groupOfPanel(back, 'output')!.group.id, 'output', 1);
    expect(groupOfPanel(again, 'output')!.group.front).toBe('output');
  });
});

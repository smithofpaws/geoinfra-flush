// Caixas das docas e zonas das divisórias: facts.dividers, em coordenadas da área.
// As expectativas são as mesmas; o modelo v2 dá as caixas por coluna.
import { describe, expect, it } from 'vitest';
import { dockBoxes, toolsColumnsFor } from './dockGeometry';
import {
  DEFAULT_WORKSPACE_LAYOUT as D,
  clickTab,
  dragDivider as dragV2,
  toggleColumnIcons,
  toggleHidePanels,
  windowPanelCommand,
  type Divider,
  type WorkspaceLayout,
} from './workspaceLayout';

const AREA = { w: 1612, h: 994 };
const zone = (b: ReturnType<typeof dockBoxes>, kind: string) => b.dividers.filter((d) => d.divider.kind === kind);
const TOP: Divider = { kind: 'strip', side: 'top' };
const MAIN: Divider = { kind: 'column', side: 'right', column: 'main' };
const TOOLS: Divider = { kind: 'column', side: 'right', column: 'tools' };
const col = (b: ReturnType<typeof dockBoxes>, id: string) => b.columns.find((c) => c.id === id);

describe('facts.dividers: zonas e cursores', () => {
  it('p1: 5 linhas da Timeline, 3 colunas da doca, Tools −2..+2; entre grupos nenhuma com Color e Align na frente', () => {
    const b = dockBoxes(D, AREA);
    expect(zone(b, 'strip')).toEqual([{ divider: TOP, box: { x: 0, y: 192, w: 1300, h: 5 }, cursor: 'ns-resize' }]);
    expect(b.dividers.filter((d) => d.divider.kind === 'column' && d.divider.column === 'main')).toEqual([{ divider: MAIN, box: { x: 1300, y: 0, w: 3, h: 994 }, cursor: 'ew-resize' }]);
    expect(b.dividers.find((d) => d.divider.kind === 'column' && d.divider.column === 'tools')!.box).toEqual({ x: 1582, y: 12, w: 5, h: 982 });
    expect(zone(b, 'groups')).toEqual([]);
    expect(zone(b, 'icons')).toEqual([]);
  });
  it('Swatches na frente: as duas divisórias dos vãos (as 3 linhas)', () => {
    const b = dockBoxes(clickTab(D, AREA, 'color', 'swatches', 1), AREA);
    const g = zone(b, 'groups');
    expect(g.map((z) => z.box)).toEqual([
      { x: 1301, y: 286, w: 282, h: 3 },
      { x: 1301, y: 423, w: 282, h: 3 },
    ]);
    expect(g.map((z) => z.cursor)).toEqual(['ns-resize', 'ns-resize']);
  });
  it('coluna em ícones: a borda vai de 1 px antes a 4 depois, só na altura dos ícones; a zona da coluna sai', () => {
    const b = dockBoxes(toggleColumnIcons(D, 'main'), AREA);
    expect(b.dividers.filter((d) => d.divider.kind === 'column' && d.divider.column === 'main')).toEqual([]);
    expect(zone(b, 'icons')[0]!.box).toEqual({ x: 1464, y: 12, w: 6, h: 251 });
  });
  it('com o F4 nenhuma zona de doca escondida', () => {
    const b = dockBoxes(toggleHidePanels(D, AREA), AREA);
    expect(b.dividers).toEqual([]);
    expect(b.docks.top).toEqual({ x: 0, y: 0, w: 1602, h: 10 });
    expect(b.f4Strips.top).toBe(true);
    expect(b.headers).toEqual([]);
  });
  it('a divisória arrastada muda as caixas na hora (Timeline +100, coluna −64)', () => {
    const l = dragV2(dragV2(D, AREA, TOP, 100), AREA, MAIN, -64);
    const b = dockBoxes(l, AREA);
    expect(b.docks.top!.h).toBe(297);
    expect(b.document).toEqual({ x: 0, y: 297, w: 1236, h: 697 });
    expect(col(b, 'main')!.box.w).toBe(346);
  });
});

describe('Tools em colunas', () => {
  it('toolsColumnsFor segue o passo de 26 px', () => {
    expect([28, 54, 55, 80, 81, 127].map(toolsColumnsFor)).toEqual([1, 1, 2, 2, 3, 4]);
  });
  it('o Tools arrastado alarga a doca e o documento cede', () => {
    const l = dragV2(D, AREA, TOOLS, -99);
    const b = dockBoxes(l, AREA);
    expect(col(b, 'tools')!.box.w).toBe(127);
    expect(toolsColumnsFor(col(b, 'tools')!.box.w)).toBe(4);
    expect(b.docks.right!.w).toBe(411);
    expect(b.document.w).toBe(1201);
  });
});

describe('botões » e «', () => {
  it('ficam na ponta direita de cada coluna, 12×12 na faixa', () => {
    const b = dockBoxes(D, AREA);
    expect(col(b, 'main')!.button).toEqual({ x: 1301 + 282 - 12, y: 0, w: 12, h: 12 });
    expect(col(b, 'tools')!.button).toEqual({ x: 1584 + 28 - 12, y: 0, w: 12, h: 12 });
  });
});

describe('painéis e docas novas', () => {
  const left = (l: WorkspaceLayout): WorkspaceLayout => ({
    ...l,
    left: [{ id: 'c1', groups: [{ id: 'g1', tabs: ['swatches'], closed: [], front: 'swatches', collapsed: false, hidden: false, width: 208 }], iconized: false, iconWidth: 118 }],
  });
  it('doca da esquerda: coluna a 0, 1 px do lado do documento; o documento começa depois dela', () => {
    const b = dockBoxes(left(D), AREA);
    expect(b.docks.left).toEqual({ x: 0, y: 0, w: 213, h: 994 });
    expect(col(b, 'c1')!.box).toMatchObject({ x: 0, y: 12, w: 212 });
    expect(b.docks.top).toEqual({ x: 213, y: 0, w: 1087 + 0, h: 197 });
    expect(b.document.x).toBe(213);
  });
  it('doca de baixo: 1 px em cima, grupos, 3 embaixo; o documento fica entre as quatro', () => {
    const l: WorkspaceLayout = { ...D, bottom: [{ id: 'g1', tabs: ['output'], closed: [], front: 'output', collapsed: false, hidden: false, width: 208 }], heights: { ...D.heights, output: 180 } };
    const b = dockBoxes(l, AREA);
    expect(b.docks.bottom).toEqual({ x: 0, y: 994 - 204, w: 1300, h: 204 });
    expect(b.groups.find((g) => g.id === 'g1')!.box).toEqual({ x: 0, y: 994 - 203, w: 1300, h: 200 });
    expect(b.document).toEqual({ x: 0, y: 197, w: 1300, h: 994 - 197 - 204 });
  });
  it('o flutuante visível: moldura = painel + 6, barra de 13, alças só com painel de largura variável', () => {
    const open = windowPanelCommand(D, AREA, 'history');
    const b = dockBoxes(open, AREA);
    const f = b.floating[0]!;
    expect(f.frame).toEqual({ x: 40, y: 574, w: 214, h: 245 });
    expect(f.bar).toEqual({ x: 40, y: 574, w: 214, h: 13 });
    expect(f.close).toEqual({ x: 241, y: 574, w: 13, h: 13 });
    expect(f.resize.map((z) => z.edge)).toEqual(['left', 'right', 'bottom', 'bottomLeft', 'bottomRight']);
    const g = b.groups.find((x) => x.mode === 'floating')!;
    expect(g.panel).toEqual({ x: 43, y: 605, w: 208, h: 208 });
    expect(b.panels.find((p) => p.panel === 'history')!.z).toBe(10);
  });
  it('Tools na horizontal numa doca de cima ou de baixo', () => {
    const l: WorkspaceLayout = { ...D, top: [...D.top, { id: 'tools', tabs: ['tools'], closed: [], front: 'tools', collapsed: false, hidden: false, width: 24 }], right: D.right.filter((c) => c.id !== 'tools'), heights: { ...D.heights, tools: 24 } };
    const b = dockBoxes(l, AREA);
    expect(b.panels.find((p) => p.panel === 'tools')!.orientation).toBe('horizontal');
  });
});

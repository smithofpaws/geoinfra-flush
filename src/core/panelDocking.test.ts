// Arrastar e encaixar painéis. Os números vêm (a1-*, a2-*); a comparação estado a estado fica em
//
import { describe, expect, it } from 'vitest';
import { dockBoxes } from './dockGeometry';
import {
  canDrag,
  dropAt,
  dropTargetAt,
  dropZones,
  floatingOrigin,
  ghostBox,
  liftSource,
  moveTab,
  tabReorderIndex,
  type DragSource,
} from './panelDocking';
import { DEFAULT_WORKSPACE_LAYOUT as D, findFloating, findGroup, groupOfPanel, windowPanelCommand, type WorkspaceLayout } from './workspaceLayout';

const AREA = { w: 1612, h: 994 };

/** O padrão com o History aberto (para ter um flutuante) e Library atrás do Properties. */
const COLOR: DragSource = { kind: 'panel', panel: 'color' };
const ALIGN_GROUP: DragSource = { kind: 'group', group: 'align' };

describe('canDrag', () => {
  it('os sete e o History pela aba; Timeline, Tools e inertes não; grupo com Timeline ou Tools não', () => {
    for (const p of ['swatches', 'color', 'align', 'transform', 'info', 'properties', 'library'] as const) expect(canDrag(D, { kind: 'panel', panel: p })).toBe(true);
    expect(canDrag(D, { kind: 'panel', panel: 'history' })).toBe(true);
    expect(canDrag(D, { kind: 'panel', panel: 'timeline' })).toBe(false);
    expect(canDrag(D, { kind: 'panel', panel: 'tools' })).toBe(false);
    expect(canDrag(D, { kind: 'panel', panel: 'motionEditor' })).toBe(false);
    expect(canDrag(D, { kind: 'group', group: 'timeline' })).toBe(false);
    expect(canDrag(D, { kind: 'group', group: 'tools' })).toBe(false);
    expect(canDrag(D, { kind: 'group', group: 'align' })).toBe(true);
    expect(canDrag(D, { kind: 'floating', window: 'history' })).toBe(true);
  });
});

describe('liftSource e dropAt', () => {
  it('a aba COLOR levantada some do grupo (Swatches na frente); fantasma 290×288 em (608, 554)', () => {
    const { layout, payload } = liftSource(D, AREA, COLOR);
    const g = findGroup(layout, 'color')!.group;
    expect(g.tabs).toEqual(['swatches']);
    expect(g.front).toBe('swatches');
    expect(payload.groups[0]).toMatchObject({ tabs: ['color'], front: 'color' });
    const origin = floatingOrigin(COLOR, payload, AREA, [635, 566], { dx: 23, dy: 8 });
    expect(origin).toEqual([611, 545]);
    expect(ghostBox(COLOR, payload, origin)).toEqual({ x: 608, y: 554, w: 290, h: 288 });
  });
  it('soltar fora de zona flutua com o agarre no lugar: Color 214×291 em (611, 545); Align (grupo) 214×151 em (90, 645)', () => {
    const lifted = liftSource(D, AREA, COLOR);
    const dropped = dropAt(lifted.layout, AREA, lifted.payload, null, [611, 545]);
    const fb = dockBoxes(dropped, AREA).floating.find((f) => f.id === dropped.floating[dropped.floating.length - 1]!.id)!;
    expect(fb.frame).toEqual({ x: 611, y: 545, w: 214, h: 291 });
    const g = liftSource(D, AREA, ALIGN_GROUP);
    const origin = floatingOrigin(ALIGN_GROUP, g.payload, AREA, [295, 666], { dx: 204, dy: 8 });
    expect(origin).toEqual([90, 645]);
    const d2 = dropAt(g.layout, AREA, g.payload, null, origin);
    const fb2 = dockBoxes(d2, AREA).floating[dockBoxes(d2, AREA).floating.length - 1]!;
    expect(fb2.frame).toEqual({ x: 90, y: 645, w: 214, h: 151 });
    expect(g.payload.groups[0]!.tabs).toEqual(['align', 'transform', 'info']);
  });
  it('liftSource e dropAt não mutam a entrada; ids novos determinísticos', () => {
    const copy = structuredClone(D);
    const a = liftSource(D, AREA, COLOR);
    const b = liftSource(D, AREA, COLOR);
    expect(a).toEqual(b);
    const d1 = dropAt(a.layout, AREA, a.payload, null, [10, 10]);
    const d2 = dropAt(b.layout, AREA, b.payload, null, [10, 10]);
    expect(d1).toEqual(d2);
    expect(D).toEqual(copy);
    expect(d1.floating.map((w) => w.id)).toEqual(['history', 'f1']);
  });
  it('o último painel do grupo: o grupo some e o de baixo sobe; coluna sem grupos some', () => {
    const l0 = liftSource(D, AREA, { kind: 'panel', panel: 'properties' });
    const l1 = liftSource(l0.layout, AREA, { kind: 'panel', panel: 'library' });
    expect(findGroup(l1.layout, 'props')).toBeNull();
    const colsGroups = l1.layout.right[0]!.groups.map((g) => g.id);
    expect(colsGroups).toEqual(['color', 'align']);
    // O variável que sobra (Swatches não está na frente; Color e Align são fixos) deixa a coluna sem variável: nenhuma altura inventada.
    let l = l1.layout;
    for (const g of ['color', 'align']) l = liftSource(l, AREA, { kind: 'group', group: g }).layout;
    expect(l.right.map((c) => c.id)).toEqual(['tools']);
  });
  it('o flutuante fica inteiro dentro da área ao soltar (também maior que a área: preso no canto)', () => {
    const lifted = liftSource(D, AREA, COLOR);
    const far = floatingOrigin(COLOR, lifted.payload, AREA, [5000, 5000], { dx: 0, dy: 0 });
    expect(far).toEqual([AREA.w - 214, AREA.h - 291]);
    const small = floatingOrigin(COLOR, lifted.payload, { w: 100, h: 100 }, [50, 50], { dx: 0, dy: 0 });
    expect(small).toEqual([0, 0]);
    const dropped = dropAt(lifted.layout, { w: 100, h: 100 }, lifted.payload, null, [60, 60]);
    expect(findFloating(dropped, 'f1')).toMatchObject({ x: 0, y: 0 });
  });
  it('pela barra: o flutuante some do layout levantado e volta com o mesmo id no lugar novo', () => {
    const open = windowPanelCommand(D, AREA, 'history');
    const src: DragSource = { kind: 'floating', window: 'history' };
    const l = liftSource(open, AREA, src);
    expect(l.layout.floating).toEqual([]);
    const origin = floatingOrigin(src, l.payload, AREA, [300, 200], { dx: 20, dy: 5 });
    expect(origin).toEqual([280, 195]);
    expect(ghostBox(src, l.payload, origin)).toEqual({ x: 280, y: 195, w: 214, h: 245 });
    const back = dropAt(l.layout, AREA, l.payload, null, origin);
    expect(back.floating[0]).toMatchObject({ id: 'history', x: 280, y: 195 });
  });
});

describe('dropZones', () => {
  const lifted = liftSource(D, AREA, { kind: 'panel', panel: 'transform' }).layout;
  const zones = dropZones(lifted, AREA);
  const at = (x: number, y: number) => dropTargetAt(zones, [x, y]);
  it('faixa de abas do Properties: contorno do grupo inteiro; a da Timeline também', () => {
    const z = at(1400, 440)!;
    expect(z.target).toEqual({ kind: 'tabs', group: 'props' });
    expect(z.highlight).toMatchObject({ kind: 'outline' });
    expect(at(500, 10)!.target).toEqual({ kind: 'tabs', group: 'timeline' });
    expect(at(500, 40)).toBeNull();
  });
  it('topo, vão e fim da coluna: linhas de 5 px em y 12, vão − 1 e fim − 4', () => {
    const top = at(1400, 5)!;
    expect(top.target).toEqual({ kind: 'insert', host: { kind: 'column', side: 'right', column: 'main' }, index: 0 });
    expect(top.highlight).toEqual({ kind: 'line', box: { x: 1301, y: 12, w: 282, h: 5 } });
    const gs = dockBoxes(lifted, AREA).groups.filter((g) => g.host.kind === 'column' && g.host.column === 'main');
    const gap = gs[0]!.box.y + gs[0]!.box.h;
    const between = at(1400, gap)!;
    expect(between.target).toMatchObject({ kind: 'insert', index: 1 });
    expect(between.highlight).toEqual({ kind: 'line', box: { x: 1301, y: gap - 1, w: 282, h: 5 } });
    const end = gs[gs.length - 1]!.box.y + gs[gs.length - 1]!.box.h;
    const bottom = at(1400, end - 2)!;
    expect(bottom.target).toMatchObject({ kind: 'insert', index: 3 });
    expect(bottom.highlight).toEqual({ kind: 'line', box: { x: 1301, y: end - 4, w: 282, h: 5 } });
  });
  it('as quatro faixas do documento de 23 px; a linha azul só quando o solto cria doca', () => {
    const left = at(10, 500)!;
    expect(left.target).toEqual({ kind: 'edge', side: 'left' });
    expect(left.highlight).toEqual({ kind: 'shade', box: { x: 0, y: 0, w: 23, h: 994 }, line: { x: 0, y: 0, w: 5, h: 994 } });
    const right = at(1290, 500)!;
    expect(right.highlight).toMatchObject({ kind: 'shade', line: null });
    expect(right.box).toEqual({ x: 1277, y: 0, w: 23, h: 994 });
    const top = at(600, 205)!;
    expect(top.box).toEqual({ x: 0, y: 197, w: 1300, h: 23 });
    expect(top.highlight).toMatchObject({ line: null });
    const bottom = at(600, 980)!;
    expect(bottom.box).toEqual({ x: 0, y: 971, w: 1300, h: 23 });
    expect(bottom.highlight).toMatchObject({ line: { x: 0, y: 989, w: 1300, h: 5 } });
  });
  it('conteúdo de painel, palco e Tools não são zona de encaixe', () => {
    expect(at(1400, 700)).toBeNull();
    expect(at(600, 500)).toBeNull();
    expect(at(1600, 300)).toBeNull();
    expect(at(1600, 20)).toBeNull();
  });
  it('flutuante por cima bloqueia as zonas de baixo; o corpo não é zona (flutua)', () => {
    const open = windowPanelCommand(lifted, AREA, 'history');
    const z = dropZones(open, AREA);
    const f = dockBoxes(open, AREA).floating[0]!.frame;
    expect(dropTargetAt(z, [f.x + 100, f.y + 100])!.target).toBeNull();
    expect(dropTargetAt(z, [f.x + 100, f.y + 5])!.target).toMatchObject({ kind: 'insert', host: { kind: 'floating' } });
    expect(dropTargetAt(z, [f.x + 100, f.y + 25])!.target).toEqual({ kind: 'tabs', group: 'history' });
    expect(dropTargetAt(z, [f.x + 100, f.y + f.h + 10])!.target).toMatchObject({ kind: 'insert', index: 1 });
  });
  it('sem zona para o Tools e para colunas em ícones', () => {
    const z = dropZones(lifted, AREA);
    expect(z.some((q) => q.target?.kind === 'tabs' && q.target.group === 'tools')).toBe(false);
    const icons: WorkspaceLayout = { ...lifted, right: lifted.right.map((c) => (c.id === 'main' ? { ...c, iconized: true } : c)) };
    expect(dropZones(icons, AREA).some((q) => q.target?.kind === 'insert' && q.target.host.kind === 'column' && q.target.host.column === 'main')).toBe(false);
  });
});

describe('dropAt nos alvos', () => {
  it('tabs: entra como última aba e vai para a frente (também sobre a 1ª aba)', () => {
    const { layout, payload } = liftSource(D, AREA, COLOR);
    const l = dropAt(layout, AREA, payload, { kind: 'tabs', group: 'props' }, [0, 0]);
    expect(findGroup(l, 'props')!.group).toMatchObject({ tabs: ['properties', 'library', 'color'], front: 'color' });
    expect(groupOfPanel(l, 'color')!.group.id).toBe('props');
  });
  it('tabs: grupo e flutuante de vários grupos entram no fim com a frente do primeiro', () => {
    const { layout, payload } = liftSource(D, AREA, ALIGN_GROUP);
    const l = dropAt(layout, AREA, payload, { kind: 'tabs', group: 'props' }, [0, 0]);
    expect(findGroup(l, 'props')!.group.tabs).toEqual(['properties', 'library', 'align', 'transform', 'info']);
    expect(findGroup(l, 'props')!.group.front).toBe('align');
  });
  it('edge esquerda: doca nova de 213 com o Swatches; direita: coluna no índice 0 (doca 595)', () => {
    const sw = liftSource(D, AREA, { kind: 'panel', panel: 'swatches' });
    const left = dropAt(sw.layout, AREA, sw.payload, { kind: 'edge', side: 'left' }, [0, 0]);
    expect(dockBoxes(left, AREA).docks.left).toMatchObject({ x: 0, w: 213 });
    const lib = liftSource(D, AREA, { kind: 'panel', panel: 'library' });
    const right = dropAt(lib.layout, AREA, lib.payload, { kind: 'edge', side: 'right' }, [0, 0]);
    expect(right.right.map((c) => c.id)).toEqual(['c1', 'main', 'tools']);
    expect(dockBoxes(right, AREA).docks.right!.w).toBe(595);
  });
  it('edge de cima: grupo no fim da doca (Color: doca 474); de baixo: doca nova (Align: 138)', () => {
    const c = liftSource(D, AREA, COLOR);
    const top = dropAt(c.layout, AREA, c.payload, { kind: 'edge', side: 'top' }, [0, 0]);
    expect(dockBoxes(top, AREA).docks.top!.h).toBe(474);
    const a = liftSource(D, AREA, ALIGN_GROUP);
    const bottom = dropAt(a.layout, AREA, a.payload, { kind: 'edge', side: 'bottom' }, [0, 0]);
    expect(dockBoxes(bottom, AREA).docks.bottom!.h).toBe(138);
  });
  it('insert: grupo novo no topo da coluna; o variável cede', () => {
    const sw = liftSource(D, AREA, { kind: 'panel', panel: 'swatches' });
    const l = dropAt(sw.layout, AREA, sw.payload, { kind: 'insert', host: { kind: 'column', side: 'right', column: 'main' }, index: 0 }, [0, 0]);
    const ids = l.right[0]!.groups.map((g) => g.front);
    expect(ids).toEqual(['swatches', 'color', 'align', 'properties']);
    const gs = dockBoxes(l, AREA).groups.filter((g) => g.host.kind === 'column' && g.host.column === 'main');
    expect(gs[gs.length - 1]!.box.y + gs[gs.length - 1]!.box.h + 3).toBe(994);
  });
  it('insert num flutuante: o flutuante cresce (291 → 428 com o Swatches embaixo do Color)', () => {
    const c = liftSource(D, AREA, COLOR);
    const withColor = dropAt(c.layout, AREA, c.payload, null, [300, 100]);
    const id = withColor.floating[withColor.floating.length - 1]!.id;
    // O Swatches no tamanho mínimo, como na corrente do original (a2-h-float-tabs).
    const small = { ...withColor, free: { ...withColor.free, swatches: { w: 208, h: 114 } } };
    const s = liftSource(small, AREA, { kind: 'panel', panel: 'swatches' });
    const both = dropAt(s.layout, AREA, s.payload, { kind: 'insert', host: { kind: 'floating', window: id }, index: 1 }, [0, 0]);
    expect(dockBoxes(both, AREA).floating.find((f) => f.id === id)!.frame.h).toBe(428);
  });
});

describe('moveTab e tabReorderIndex', () => {
  it('reordenar na própria faixa (TRANSFORM, INFO, COLOR → TRANSFORM, COLOR, INFO)', () => {
    const l = moveTab(D, 'align', 'info', 1);
    expect(findGroup(l, 'align')!.group.tabs).toEqual(['align', 'info', 'transform']);
    expect(moveTab(D, 'align', 'align', 0)).toBe(D);
    expect(findGroup(moveTab(D, 'align', 'align', 5), 'align')!.group.tabs).toEqual(['transform', 'info', 'align']);
  });
  it('tabReorderIndex conta os centros à esquerda', () => {
    expect(tabReorderIndex([50, 120, 200], 100)).toBe(1);
    expect(tabReorderIndex([50, 120, 200], 10)).toBe(0);
    expect(tabReorderIndex([50, 120, 200], 500)).toBe(3);
  });
});

import { describe, expect, it } from 'vitest';
import {
  compareLayout,
  edgeGapProblem,
  edgeValue,
  formatLayoutReport,
  layoutArea,
  layoutRule,
  measuredFor,
  parseLayoutConfig,
  parseReferenceBoxes,
  type ExtraItem,
  type LayoutConfig,
  type MeasuredBox,
  type ReferenceBox,
} from './layoutCompare';

const config: LayoutConfig = {
  origin: [5, 5],
  window: { w: 1612, h: 1023 },
  tolerance: 2,
  prints: [{ name: 'p', actions: [], roots: ['appbar'] }],
  text: ['^transform\\..*\\.value$'],
  frames: ['^tools\\.selection$'],
  anchors: [{ match: '^props\\..*\\.label$', anchor: 'right' }],
  fonts: [{ match: '^menu\\.', face: 'Segoe UI', px: 12, weight: 400 }],
  families: [],
  accepted: [],
  evidence: [],
};
const ref = (id: string, kind: string, method: ReferenceBox['method'], x: number, y: number, w: number, h: number): ReferenceBox => ({ id, kind, method, x, y, w, h });
const mb = (id: string, x: number, y: number, w: number, h: number, extra: Partial<MeasuredBox> = {}): MeasuredBox => ({ id, box: { x, y, w, h }, ...extra });
const run = (refs: ReferenceBox[], measured: MeasuredBox[], cfg = config, extra: ExtraItem[] = []) => compareLayout('p', refs, measured, extra, cfg);

describe('compareLayout', () => {
  it('caixa: as quatro bordas, com a origem descontada', () => {
    const r = run([ref('panel.a', 'panel', 'hwnd', 105, 55, 100, 50)], [mb('panel.a', 100, 50, 100, 50)]);
    expect(r.rows[0]!.ref).toEqual({ x: 100, y: 50, w: 100, h: 50 });
    expect(r.rows[0]!.status).toBe('ok');
    expect(r.rows[0]!.delta).toEqual({ left: 0, top: 0, right: 0, bottom: 0 });
    const off = run([ref('panel.a', 'panel', 'hwnd', 105, 55, 100, 50)], [mb('panel.a', 100, 50, 103, 50)]);
    expect(off.rows[0]!.status).toBe('over');
    expect(off.rows[0]!.delta.right).toBe(3);
    expect(off.failures).toBe(1);
    const edge = run([ref('panel.a', 'panel', 'hwnd', 105, 55, 100, 50)], [mb('panel.a', 100, 50, 102, 50)]);
    expect(edge.rows[0]!.status).toBe('ok');
  });

  it('texto: topo, base e a borda de alinhamento; a outra só informa', () => {
    const refs = [ref('menu.File', 'label', 'ink', 51, 13, 17, 9)];
    const glyph = { x: 46, y: 8, w: 25, h: 9 };
    const font = { family: '"Segoe UI", sans-serif', px: 12, weight: 400 };
    const r = run(refs, [mb('menu.File', 40, 0, 40, 24, { glyph, font })]);
    expect(r.rows[0]!.rule).toEqual({ kind: 'text', anchor: 'left' });
    expect(r.rows[0]!.ours).toEqual(glyph);
    expect(r.rows[0]!.delta).toEqual({ top: 0, bottom: 0, left: 0 });
    expect(r.rows[0]!.status).toBe('ok');
    // âncora à direita: a esquerda não conta
    const right = run([ref('props.fps.label', 'label', 'ink', 105, 55, 20, 10)], [mb('props.fps.label', 0, 0, 50, 20, { glyph: { x: 85, y: 50, w: 35, h: 10 } })]);
    expect(right.rows[0]!.delta).toEqual({ top: 0, bottom: 0, right: 0 });
    expect(right.rows[0]!.status).toBe('ok');
  });

  it('a aceita com edges vale também na regra de texto', () => {
    const refs = [ref('transform.x.value', 'label', 'ink', 105, 55, 40, 11)];
    const measured = [mb('transform.x.value', 0, 0, 80, 20, { glyph: { x: 100, y: 50, w: 20, h: 6 } })];
    expect(run(refs, measured).rows[0]!.status).toBe('over');
    const cfg = { ...config, accepted: [{ id: 'transform.x.value', edges: ['left', 'top'] as const, reason: 'texto mais curto' }] };
    const r = run(refs, measured, cfg);
    expect(r.rows[0]!.delta).toEqual({ left: 0, top: 0 });
    expect(r.rows[0]!.status).toBe('accepted');
  });

  it('ícone: só o centro', () => {
    const r = run([ref('appbar.logo', 'icon', 'ink', 10, 6, 24, 23)], [mb('appbar.logo', 3, -1, 28, 27)]);
    expect(r.rows[0]!.rule).toEqual({ kind: 'center' });
    expect(r.rows[0]!.status).toBe('ok');
    const moved = run([ref('appbar.logo', 'icon', 'ink', 10, 6, 24, 23)], [mb('appbar.logo', 8, -1, 28, 27)]);
    expect(moved.rows[0]!.status).toBe('over');
  });

  it('o rótulo de uma aba é o texto dentro da aba (.label)', () => {
    const measured = [mb('color.tab.COLOR', 0, 0, 47, 17, { glyph: { x: 6, y: 4, w: 35, h: 8 } })];
    expect(measuredFor('color.tab.COLOR.label', measured)?.box).toEqual({ x: 6, y: 4, w: 35, h: 8 });
    expect(measuredFor('color.tab.COLOR', measured)?.box).toEqual({ x: 0, y: 0, w: 47, h: 17 });
    expect(measuredFor('nada', measured)).toBeUndefined();
  });

  it('faltando e sobrando contam como falha', () => {
    const extra: ExtraItem = { root: 'appbar', tag: 'button', box: { x: 1, y: 1, w: 2, h: 2 } };
    const r = run([ref('panel.a', 'panel', 'hwnd', 5, 5, 10, 10)], [], config, [extra]);
    expect(r.rows[0]!.status).toBe('missing');
    expect(r.failures).toBe(2);
  });

  it('fonte diferente da regra conta como falha', () => {
    const refs = [ref('menu.File', 'label', 'ink', 51, 13, 17, 9)];
    const glyph = { x: 46, y: 8, w: 17, h: 9 };
    const r = run(refs, [mb('menu.File', 40, 0, 40, 24, { glyph, font: { family: 'Tahoma', px: 11, weight: 400 } })]);
    expect(r.rows[0]!.status).toBe('font');
    expect(r.rows[0]!.note).toContain('Segoe UI 12px/400');
    expect(r.failures).toBe(1);
  });

  it('aceitas: skip, edges, shift e shiftBy', () => {
    const accepted = (a: LayoutConfig['accepted']): LayoutConfig => ({ ...config, accepted: a });
    const skip = run([ref('window', 'window', 'box', 0, 0, 1622, 1033)], [], accepted([{ id: 'window', reason: 'moldura', skip: true }]));
    expect(skip.rows[0]!.status).toBe('accepted');
    expect(skip.failures).toBe(0);
    const edges = run([ref('menubar', 'bar', 'hwnd', 42, 6, 543, 24)], [mb('menubar', 37, 1, 413, 24)], accepted([{ id: 'menubar', reason: 'sem menus', edges: ['left', 'top', 'bottom'] }]));
    expect(edges.rows[0]!.status).toBe('accepted');
    const shift = run([ref('menu.Control', 'icon', 'box', 380, 13, 39, 9)], [mb('menu.Control', 297, 8, 39, 9)], accepted([{ id: 'menu.Control', reason: 'sem Commands', shift: [-78, 0] }]));
    expect(shift.rows[0]!.ref.x).toBe(297);
    expect(shift.rows[0]!.status).toBe('accepted');
    const by = run(
      [ref('doc.tab.label', 'label', 'hwnd', 14, 237, 64, 8), ref('doc.tab.close', 'icon', 'box', 85, 238, 8, 7)],
      [mb('doc.tab.label', 9, 232, 60, 8), mb('doc.tab.close', 76, 233, 8, 7)],
      accepted([{ id: 'doc.tab.close', reason: 'nome mais curto', shiftBy: { id: 'doc.tab.label', edge: 'right' } }]),
    );
    expect(by.rows[1]!.ref.x).toBe(76);
    expect(by.rows[1]!.status).toBe('accepted');
    const still = run([ref('menubar', 'bar', 'hwnd', 42, 6, 543, 24)], [mb('menubar', 30, 1, 413, 24)], accepted([{ id: 'menubar', reason: 'x', edges: ['left'] }]));
    expect(still.rows[0]!.status).toBe('over');
    expect(still.rows[0]!.note).toBe('x');
  });

  it('não muta o que recebe', () => {
    const refs = [ref('panel.a', 'panel', 'hwnd', 105, 55, 100, 50)];
    const copy = structuredClone(refs);
    run(refs, [mb('panel.a', 100, 50, 100, 50)]);
    expect(refs).toEqual(copy);
  });
});

describe('layoutRule', () => {
  it('botão com tinta é centro, salvo moldura; label hwnd é caixa; valor do Transform é texto', () => {
    expect(layoutRule(ref('tools.pen', 'button', 'ink', 0, 0, 1, 1), config)).toEqual({ kind: 'center' });
    expect(layoutRule(ref('tools.selection', 'button', 'ink', 0, 0, 1, 1), config)).toEqual({ kind: 'box' });
    expect(layoutRule(ref('color.label.R', 'label', 'hwnd', 0, 0, 1, 1), config)).toEqual({ kind: 'box' });
    expect(layoutRule(ref('transform.w.value', 'field', 'ink', 0, 0, 1, 1), config)).toEqual({ kind: 'text', anchor: 'left' });
    expect(layoutRule(ref('props.fps.label', 'label', 'ink', 0, 0, 1, 1), config)).toEqual({ kind: 'text', anchor: 'right' });
  });
});

describe('layoutArea', () => {
  it('layoutArea separa janela e painéis', () => {
    for (const id of ['window', 'appbar.logo', 'menubar', 'menu.File', 'timeline.ruler.5', 'doc.tab', 'editbar.scene', 'stageview.vscroll', 'stage', 'rdock.header', 'tools.pen', 'color.group', 'align.tabstrip', 'props.tab.PROPERTIES', 'library.palette', 'swatches.menu']) {
      expect(layoutArea(id), id).toBe('janela');
    }
    expect(layoutArea('color.stroke')).toBe('color');
    expect(layoutArea('align.Align left edge')).toBe('align');
    expect(layoutArea('props.doc.icon')).toBe('properties');
    expect(layoutArea('library.count')).toBe('library');
    expect(layoutArea('info.r')).toBe('info');
  });
});

describe('parseLayoutConfig', () => {
  const valid = JSON.parse(JSON.stringify(config));
  it('aceita a configuração válida', () => {
    expect(parseLayoutConfig(valid).tolerance).toBe(2);
  });
  it('parseLayoutConfig recusa configuração inválida', () => {
    expect(() => parseLayoutConfig(null)).toThrow(/objeto/);
    expect(() => parseLayoutConfig({ ...valid, tolerance: 'x' })).toThrow(/tolerance/);
    expect(() => parseLayoutConfig({ ...valid, text: ['('] })).toThrow(/expressão regular/);
    expect(() => parseLayoutConfig({ ...valid, accepted: [{ id: 'a' }] })).toThrow(/reason/);
    expect(() => parseLayoutConfig({ ...valid, prints: [valid.prints[0], valid.prints[0]] })).toThrow(/repetido/);
    expect(() => parseLayoutConfig({ ...valid, evidence: [{ name: 'e', print: 'nada' }] })).toThrow(/nada/);
  });
  it('parseReferenceBoxes valida ids e métodos', () => {
    expect(parseReferenceBoxes({ boxes: [{ id: 'a', kind: 'bar', method: 'hwnd', x: 0, y: 0, w: 1, h: 1 }] })).toHaveLength(1);
    expect(() => parseReferenceBoxes({ boxes: [{ id: 'a', kind: 'bar', method: 'x', x: 0, y: 0, w: 1, h: 1 }] })).toThrow(/método/);
    const b = { id: 'a', kind: 'bar', method: 'hwnd', x: 0, y: 0, w: 1, h: 1 };
    expect(() => parseReferenceBoxes([b, b])).toThrow(/repetido/);
  });
});

describe('formatLayoutReport', () => {
  it('relatório por print, área e controle', () => {
    const r = run([ref('panel.a', 'panel', 'hwnd', 105, 55, 100, 50), ref('color.x', 'panel', 'hwnd', 5, 5, 1, 1)], [mb('panel.a', 100, 50, 110, 50), mb('color.x', 0, 0, 1, 1)]);
    const text = formatLayoutReport([r], config);
    expect(text).toContain('## Resumo');
    expect(text).toContain('### p / outros');
    expect(text).toContain('### p / color');
    expect(text).toContain('right +10');
    expect(text.indexOf('panel.a')).toBeGreaterThan(-1);
  });
});

describe('edgeGapProblem', () => {
  const box = (x: number, y: number, w: number, h: number) => ({ x, y, w, h });
  const a = box(10, 20, 30, 24); // direita 40, base 44
  const b = box(44, 22, 50, 20); // esquerda 44, topo 22

  it('edgeGapProblem: distância exata com tolerância, mínimo e pedido sem px nem min', () => {
    // d = borda de `to` menos borda de `from`
    expect(edgeValue(a, 'right')).toBe(40);
    expect(edgeGapProblem(a, 'right', b, 'left', { px: 4 })).toBeNull();
    // a tolerância padrão é 0,5 px, nos dois sentidos
    expect(edgeGapProblem(a, 'right', box(44.5, 0, 1, 1), 'left', { px: 4 })).toBeNull();
    expect(edgeGapProblem(a, 'right', box(43.5, 0, 1, 1), 'left', { px: 4 })).toBeNull();
    const far = edgeGapProblem(a, 'right', box(44.6, 0, 1, 1), 'left', { px: 4 });
    expect(far).not.toBeNull();
    expect(far).toContain('4,6');
    expect(far).toContain('4');
    // tolerância pedida
    expect(edgeGapProblem(a, 'right', box(45, 0, 1, 1), 'left', { px: 4, tolerance: 1 })).toBeNull();
    expect(edgeGapProblem(a, 'right', box(45.1, 0, 1, 1), 'left', { px: 4, tolerance: 1 })).not.toBeNull();
    expect(edgeGapProblem(a, 'right', box(44.1, 0, 1, 1), 'left', { px: 4, tolerance: 0 })).not.toBeNull();
    // o sinal conta: elementos que se sobrepõem dão distância negativa
    expect(edgeGapProblem(a, 'right', box(36, 0, 1, 1), 'left', { px: 4 })).toContain('-4');
    // mínimo
    expect(edgeGapProblem(a, 'right', b, 'left', { min: 4 })).toBeNull();
    expect(edgeGapProblem(a, 'right', b, 'left', { min: 0 })).toBeNull();
    expect(edgeGapProblem(a, 'right', b, 'left', { min: 4.5 })).not.toBeNull();
    expect(edgeGapProblem(a, 'right', box(38, 0, 1, 1), 'left', { min: 0 })).not.toBeNull();
    // px e min juntos: os dois valem
    expect(edgeGapProblem(a, 'right', b, 'left', { px: 4, min: 3 })).toBeNull();
    expect(edgeGapProblem(a, 'right', b, 'left', { px: 4, min: 5 })).not.toBeNull();
    // bordas verticais
    expect(edgeGapProblem(a, 'top', b, 'top', { px: 2 })).toBeNull();
    expect(edgeGapProblem(a, 'bottom', b, 'bottom', { px: -2 })).toBeNull();
    // sem px nem min o pedido é inválido: mensagem, mesmo com a distância que for
    expect(edgeGapProblem(a, 'right', b, 'left', {})).toMatch(/px|min/);
    expect(edgeGapProblem(a, 'right', b, 'left', { tolerance: 1 })).not.toBeNull();
  });
});

import { describe, expect, it } from 'vitest';
import { iconBox, iconGridProblems, isMonochromeIcon, type IconNode } from './iconGrid';

const el = (tag: string, attrs: Record<string, string | number> = {}, ...children: IconNode[]): IconNode => ({ tag, attrs, children });
/** O ícone de w × h px com o que o desenho na grade pede na raiz: 1:1, sem suavização, traço de 1 px com ponta quadrada. */
const icon = (children: IconNode[], root: Record<string, string | number> = {}, w = 16, h = 16): IconNode =>
  el('svg', {
    viewBox: `0 0 ${w} ${h}`, width: w, height: h, fill: 'none', stroke: 'currentColor', strokeWidth: 1, strokeLinecap: 'square',
    strokeLinejoin: 'miter', shapeRendering: 'crispEdges', 'aria-hidden': 'true', ...root,
  }, ...children);
const rules = (node: IconNode) => iconGridProblems(node).map((p) => p.rule);

describe('iconGridProblems', () => {
  it('traço de 1 px no meio do pixel, retângulo cheio em pixel inteiro e ponta quadrada passam', () => {
    const node = icon([
      el('path', { d: 'M2.5 13.5 L13.5 2.5' }),
      el('rect', { x: 3.5, y: 4.5, width: 9, height: 7 }),
      el('rect', { x: 4, y: 5, width: 3, height: 3, fill: 'currentColor', stroke: 'none' }),
      el('circle', { cx: 8.5, cy: 8.5, r: 3 }),
      el('line', { x1: 2.5, y1: 1.5, x2: 2.5, y2: 14.5 }),
      el('g', {}, el('polyline', { points: '1.5,1.5 4.5,1.5 4.5,4.5' })),
    ]);
    expect(iconGridProblems(node)).toEqual([]);
  });

  it('um traço de 2 px cai na coordenada inteira e o de 3 px no meio do pixel', () => {
    expect(rules(icon([el('path', { d: 'M3 3 L13 3', strokeWidth: 2 })]))).toEqual([]);
    expect(rules(icon([el('path', { d: 'M3.5 3.5 L13.5 3.5', strokeWidth: 3 })]))).toEqual([]);
    const off = iconGridProblems(icon([el('path', { d: 'M3.5 3 L13.5 3', strokeWidth: 2 })]));
    expect(off.map((p) => p.rule)).toEqual(['off-grid', 'off-grid']);
    expect(off[0]!.at).toBe('svg > path[0]#0');
    expect(off[0]!.detail).toContain('x 3,5');
  });

  it('ícone fora da grade é apontado: traço em coordenada inteira, largura 1,2 e retângulo cheio em meio pixel', () => {
    const stroked = iconGridProblems(icon([el('path', { d: 'M2 13 L13 2' })]));
    expect(stroked.map((p) => p.rule)).toEqual(['off-grid', 'off-grid', 'off-grid', 'off-grid']);
    expect(stroked[0]).toEqual({ rule: 'off-grid', at: 'svg > path[0]#0', detail: 'x 2 de traço de 1 px: no meio do pixel, 1,5 ou 2,5' });

    const thick = iconGridProblems(icon([el('rect', { x: 2.5, y: 2.5, width: 8, height: 8, strokeWidth: 1.2 })]));
    expect(thick.map((p) => p.rule)).toEqual(['stroke-width']);
    expect(thick[0]!.at).toBe('svg > rect[0]');

    const filled = iconGridProblems(icon([el('rect', { x: 2.5, y: 3, width: 6, height: 6, fill: 'currentColor', stroke: 'none' })]));
    expect(filled).toHaveLength(1);
    expect(filled[0]).toMatchObject({ rule: 'off-grid', at: 'svg > rect[0]' });
    expect(filled[0]!.detail).toContain('x 2,5');

    const fraction = iconGridProblems(icon([el('rect', { x: 2.5, y: 2.5, width: 7.5, height: 8 })]));
    expect(fraction.map((p) => p.rule)).toEqual(['off-grid']);
    expect(fraction[0]!.detail).toContain('width 7,5');
  });

  it('um elemento com traço e preenchimento segue o traço', () => {
    const both = icon([el('rect', { x: 3.5, y: 3.5, width: 6, height: 6, fill: 'currentColor' })]);
    expect(iconGridProblems(both)).toEqual([]);
    const wrong = icon([el('rect', { x: 3, y: 3, width: 6, height: 6, fill: 'currentColor' })]);
    expect(rules(wrong)).toEqual(['off-grid', 'off-grid']);
  });

  it('viewBox diferente do tamanho, sem crispEdges, transform e opacidade parcial são apontados', () => {
    expect(rules(icon([], { viewBox: '0 0 16 15' }))).toEqual(['size']);
    expect(rules(icon([], { viewBox: '1 0 16 16' }))).toEqual(['size']);
    expect(rules(icon([], { viewBox: '0 0 16.5 16', width: 16.5 }))).toEqual(['size']);
    expect(rules(icon([], { width: 12 }))).toEqual(['size']);
    expect(rules(el('g', {}))).toEqual(['size']);

    const soft = icon([]);
    const noCrisp: IconNode = { ...soft, attrs: Object.fromEntries(Object.entries(soft.attrs).filter(([k]) => k !== 'shapeRendering')) };
    expect(rules(noCrisp)).toEqual(['aliasing']);
    expect(rules(icon([el('path', { d: 'M1.5 1.5 L5.5 5.5', shapeRendering: 'geometricPrecision' })]))).toEqual(['aliasing']);

    expect(rules(icon([el('g', { transform: 'rotate(45)' }, el('path', { d: 'M1.5 1.5 L5.5 1.5' }))]))).toEqual(['attribute']);
    expect(rules(icon([el('path', { d: 'M1.5 1.5 L5.5 1.5', style: 'opacity: .5' })]))).toEqual(['attribute']);
    expect(rules(icon([el('text', {})]))).toEqual(['element']);

    expect(rules(icon([el('rect', { x: 2.5, y: 2.5, width: 4, height: 4, fillOpacity: 0.45, fill: 'currentColor' })]))).toEqual(['opacity']);
    expect(rules(icon([el('path', { d: 'M1.5 1.5 L5.5 1.5', strokeOpacity: '0.55' })]))).toEqual(['opacity']);
    expect(rules(icon([el('path', { d: 'M1.5 1.5 L5.5 1.5', opacity: 1 })]))).toEqual([]);
  });

  it('a ponta do traço é quadrada e a largura é inteira', () => {
    expect(rules(icon([el('path', { d: 'M1.5 1.5 L5.5 1.5', strokeLinecap: 'round' })]))).toEqual(['linecap']);
    expect(rules(icon([el('path', { d: 'M1.5 1.5 L5.5 1.5', strokeLinecap: 'butt' })]))).toEqual(['linecap']);
    const noCap = icon([el('path', { d: 'M1.5 1.5 L5.5 1.5' })]);
    const attrs = { ...noCap.attrs } as Record<string, string | number>;
    delete attrs.strokeLinecap;
    expect(rules({ ...noCap, attrs })).toEqual(['linecap']);
    expect(rules(icon([el('path', { d: 'M1.5 1.5 L5.5 1.5', strokeWidth: 0.5 })]))).toEqual(['stroke-width']);
    // Sem traço (só preenchimento) a ponta e a largura não contam.
    expect(rules(icon([el('rect', { x: 1, y: 1, width: 4, height: 4, fill: 'currentColor', stroke: 'none', strokeLinecap: 'butt', strokeWidth: 1.2 })]))).toEqual([]);
  });

  it('tracejado com intervalo menor que 2 px é apontado (a ponta quadrada o fecharia)', () => {
    expect(rules(icon([el('rect', { x: 1.5, y: 1.5, width: 12, height: 12, strokeDasharray: '1 2' })]))).toEqual([]);
    expect(rules(icon([el('rect', { x: 1.5, y: 1.5, width: 12, height: 12, strokeDasharray: '2 3' })]))).toEqual([]);
    expect(rules(icon([el('rect', { x: 1.5, y: 1.5, width: 12, height: 12, strokeDasharray: '1.6 1.4' })]))).toEqual(['dash']);
    expect(rules(icon([el('rect', { x: 1.5, y: 1.5, width: 12, height: 12, strokeDasharray: '2 1' })]))).toEqual(['dash']);
    expect(rules(icon([el('rect', { x: 1.5, y: 1.5, width: 12, height: 12, strokeDasharray: '0 3' })]))).toEqual(['dash']);
    expect(rules(icon([el('rect', { x: 1.5, y: 1.5, width: 12, height: 12, strokeDasharray: '1' })]))).toEqual(['dash']);
    // Um número só vale como traço e intervalo iguais.
    expect(rules(icon([el('rect', { x: 1.5, y: 1.5, width: 12, height: 12, strokeDasharray: '2' })]))).toEqual([]);
    expect(rules(icon([el('rect', { x: 1.5, y: 1.5, width: 12, height: 12, strokeDasharray: '1 2', strokeDashoffset: 0.5 })]))).toEqual(['dash']);
    // O intervalo cresce com a largura do traço: com 2 px a ponta quadrada come 2 px do intervalo.
    expect(rules(icon([el('path', { d: 'M1 1 L15 1', strokeWidth: 2, strokeDasharray: '2 2' })]))).toEqual(['dash']);
    expect(rules(icon([el('path', { d: 'M1 1 L15 1', strokeWidth: 2, strokeDasharray: '2 3' })]))).toEqual([]);
  });

  it('curva e arco: só os pontos da curva contam e os raios são inteiros', () => {
    // Os controles da curva ficam livres; o fim dela cai no meio do pixel.
    expect(rules(icon([el('path', { d: 'M3.5 13.5 C3.2 4.7 9.9 2.1 13.5 2.5' })]))).toEqual([]);
    expect(rules(icon([el('path', { d: 'M3.5 13.5 Q8 2 13 2.5' })]))).toEqual(['off-grid']);
    expect(rules(icon([el('path', { d: 'M3.5 13.5 Q8 2 13.5 2.5' })]))).toEqual([]);
    const curve = iconGridProblems(icon([el('path', { d: 'M3.5 13.5 C3.2 4.7 9.9 2.1 13 2.5' })]));
    expect(curve).toHaveLength(1);
    expect(curve[0]!.at).toBe('svg > path[0]#1');
    // Arco: raios inteiros, ponto final no meio do pixel.
    expect(rules(icon([el('path', { d: 'M3.5 8.5 A5 5 0 0 1 13.5 8.5' })]))).toEqual([]);
    expect(rules(icon([el('path', { d: 'M3.5 8.5 A4.5 4.5 0 0 1 13.5 8.5' })]))).toEqual(['off-grid', 'off-grid']);
    // Relativos e H/V também valem (o path é lido como absoluto).
    expect(rules(icon([el('path', { d: 'M2.5 2.5 h10 v10 H2.5 z' })]))).toEqual([]);
    expect(rules(icon([el('path', { d: 'M2.5 2.5 h10 v9.5' })]))).toEqual(['off-grid']);
    // O fim do subcaminho com Z não cria ponto novo.
    expect(rules(icon([el('path', { d: 'M2.5 2.5 L8.5 2.5 L8.5 8.5 Z M10.5 10.5 L12.5 12.5' })]))).toEqual([]);
    // Elipse e círculo: centro no meio do pixel, raios inteiros.
    expect(rules(icon([el('ellipse', { cx: 8.5, cy: 8.5, rx: 5, ry: 3 })]))).toEqual([]);
    expect(rules(icon([el('ellipse', { cx: 8.5, cy: 8.5, rx: 5.5, ry: 3 })]))).toEqual(['off-grid']);
    expect(rules(icon([el('circle', { cx: 8, cy: 8, r: 3 })]))).toEqual(['off-grid', 'off-grid']);
    expect(rules(icon([el('circle', { cx: 8, cy: 8, r: 3, fill: 'currentColor', stroke: 'none' })]))).toEqual([]);
    expect(rules(icon([el('circle', { cx: 8, cy: 8, r: 2.5, fill: 'currentColor', stroke: 'none' })]))).toEqual(['off-grid']);
    // Raio do canto do retângulo.
    expect(rules(icon([el('rect', { x: 1.5, y: 1.5, width: 10, height: 6, rx: 2 })]))).toEqual([]);
    expect(rules(icon([el('rect', { x: 1.5, y: 1.5, width: 10, height: 6, rx: 1.6 })]))).toEqual(['off-grid']);
    // Path ilegível.
    expect(rules(icon([el('path', { d: 'M1 1 X' })]))).toEqual(['attribute']);
  });

  it('a tinta, o traço e a ponta herdam da raiz e se desfazem no filho', () => {
    // O filho sem traço (stroke none) do ícone de traço é só preenchimento: coordenada inteira.
    const node = icon([el('g', { stroke: 'none', fill: 'currentColor' }, el('rect', { x: 3, y: 3, width: 4, height: 4 }))]);
    expect(iconGridProblems(node)).toEqual([]);
    // O traço de 2 px num g vale para o que está dentro.
    const wide = icon([el('g', { strokeWidth: 2 }, el('path', { d: 'M3 3 L9 3' }))]);
    expect(iconGridProblems(wide)).toEqual([]);
    // A raiz sem fill (o padrão do SVG é preto) com um retângulo cheio.
    const inherit = icon([el('rect', { x: 2, y: 2, width: 3, height: 3, stroke: 'none' })], { fill: 'currentColor' });
    expect(iconGridProblems(inherit)).toEqual([]);
  });
});

describe('isMonochromeIcon', () => {
  it('isMonochromeIcon: currentColor e none sim; var() de token não', () => {
    expect(isMonochromeIcon(icon([el('rect', { x: 1.5, y: 1.5, width: 4, height: 4, fill: 'currentColor' })]))).toBe(true);
    expect(isMonochromeIcon(icon([el('rect', { x: 1.5, y: 1.5, width: 4, height: 4, fill: 'var(--panel)' })]))).toBe(false);
    expect(isMonochromeIcon(icon([el('rect', { x: 1.5, y: 1.5, width: 4, height: 4, stroke: 'var(--icon-red)' })]))).toBe(false);
    expect(isMonochromeIcon(icon([el('rect', { x: 1.5, y: 1.5, width: 4, height: 4, stroke: '#ff0000' })]))).toBe(false);
    expect(isMonochromeIcon(icon([el('g', { color: 'red' }, el('path', { d: 'M1.5 1.5 L5.5 1.5' }))]))).toBe(false);
    // Sem fill declarado em nenhum ponto o padrão do SVG é preto: não é a tinta do texto.
    const noFill = el('svg', { viewBox: '0 0 16 16', width: 16, height: 16 }, el('rect', { x: 1, y: 1, width: 4, height: 4 }));
    expect(isMonochromeIcon(noFill)).toBe(false);
    expect(isMonochromeIcon(icon([]))).toBe(true);
  });

  it('não muda o desenho recebido', () => {
    const node = icon([el('path', { d: 'M2 13 L13 2' }), el('g', {}, el('rect', { x: 2.5, y: 3, width: 6, height: 6 }))]);
    const before = JSON.stringify(node);
    iconGridProblems(node);
    isMonochromeIcon(node);
    expect(JSON.stringify(node)).toBe(before);
  });

});

describe('iconGridProblems: o que o volume e as tintas declaradas pedem', () => {
  const PAINTS: ReadonlySet<string> = new Set(['none', 'currentColor', 'url(#icon-face)', 'var(--icon-shadow)']);

  it('translate inteiro passa; translate fracionário, escala e rotação são apontados', () => {
    expect(rules(icon([el('g', { transform: 'translate(1 2)' }, el('path', { d: 'M2.5 2.5 L8.5 2.5' }))]))).toEqual([]);
    expect(rules(icon([el('g', { transform: 'translate(-1, 3)' }, el('path', { d: 'M2.5 2.5 L8.5 2.5' }))]))).toEqual([]);
    expect(rules(icon([el('g', { transform: 'translate(0.5 2)' }, el('path', { d: 'M2.5 2.5 L8.5 2.5' }))]))).toEqual(['attribute']);
    expect(rules(icon([el('g', { transform: 'translate(1)' })]))).toEqual(['attribute']);
    expect(rules(icon([el('g', { transform: 'scale(2)' })]))).toEqual(['attribute']);
    expect(rules(icon([el('g', { transform: 'rotate(45)' })]))).toEqual(['attribute']);
    expect(rules(icon([el('g', { transform: 'translate(1 2) rotate(5)' })]))).toEqual(['attribute']);
    // O deslocamento inteiro não muda a paridade dos filhos: a coordenada inteira de um traço de 1 px continua apontada.
    expect(rules(icon([el('g', { transform: 'translate(1 1)' }, el('path', { d: 'M2 2 L8 2' }))]))).toEqual(['off-grid', 'off-grid', 'off-grid', 'off-grid']);
  });

  it('tinta fora da lista declarada é apontada', () => {
    const ok = icon([el('g', { fill: 'url(#icon-face)', stroke: 'none' }, el('rect', { x: 3, y: 3, width: 4, height: 4 })), el('path', { d: 'M2.5 2.5 L8.5 2.5', stroke: 'var(--icon-shadow)' })]);
    expect(iconGridProblems(ok, { paints: PAINTS })).toEqual([]);
    const bad = icon([el('rect', { x: 2.5, y: 2.5, width: 4, height: 4, fill: 'var(--icon-red)' }), el('path', { d: 'M2.5 2.5 L8.5 2.5', stroke: '#ff0000' }), el('g', { color: 'red' })]);
    const found = iconGridProblems(bad, { paints: PAINTS });
    expect(found.map((p) => p.rule)).toEqual(['paint', 'paint', 'paint']);
    expect(found[0]).toMatchObject({ at: 'svg > rect[0]' });
    expect(found[0]!.detail).toContain('var(--icon-red)');
    // Sem a lista a tinta não é conferida.
    expect(iconGridProblems(bad)).toEqual([]);
    // A raiz também conta: o fill e o stroke da raiz têm de estar na lista.
    expect(iconGridProblems(icon([], { stroke: 'var(--panel)' }), { paints: PAINTS }).map((p) => p.rule)).toEqual(['paint']);
  });

  it('opacidade parcial é apontada em qualquer ícone (a mistura criaria um tom que o desenho não declara)', () => {
    const colored = icon([el('circle', { cx: 8, cy: 8, r: 3, fill: 'var(--icon-green)', stroke: 'none', opacity: 0.85 })]);
    expect(iconGridProblems(colored).map((p) => p.rule)).toEqual(['opacity']);
    const mono = icon([el('circle', { cx: 8, cy: 8, r: 3, fill: 'currentColor', stroke: 'none', opacity: 0.85 })]);
    expect(iconGridProblems(mono).map((p) => p.rule)).toEqual(['opacity']);
    expect(rules(icon([el('circle', { cx: 8, cy: 8, r: 3, fill: 'var(--icon-green)', stroke: 'none', opacity: 1 })]))).toEqual([]);
  });

  it('a face reusa a geometria do contorno: a paridade é a do traço herdado', () => {
    const body = (layer: string, extra: Record<string, string | number> = {}) => el('g', { 'data-volume': layer, fill: 'url(#icon-face)', stroke: 'none', ...extra }, el('rect', { x: 3.5, y: 3.5, width: 6, height: 6 }));
    // O retângulo em meio pixel dentro da face é o do contorno de 1 px que o cobre: passa.
    expect(iconGridProblems(icon([body('face')]))).toEqual([]);
    expect(iconGridProblems(icon([body('flat')]))).toEqual([]);
    // Em pixel inteiro, a face não encaixa no contorno.
    const off = icon([el('g', { 'data-volume': 'face', fill: 'url(#icon-face)', stroke: 'none' }, el('rect', { x: 3, y: 3, width: 6, height: 6 }))]);
    expect(iconGridProblems(off).map((p) => p.rule)).toEqual(['off-grid', 'off-grid']);
    // Fora da face e do liso, sem traço, a coordenada segue em pixel inteiro.
    expect(rules(icon([el('g', { 'data-volume': 'solid', fill: 'currentColor', stroke: 'none' }, el('rect', { x: 3, y: 3, width: 6, height: 6 }))]))).toEqual([]);
    expect(rules(icon([el('g', { 'data-volume': 'solid', fill: 'currentColor', stroke: 'none' }, el('rect', { x: 3.5, y: 3.5, width: 6, height: 6 }))]))).toEqual(['off-grid', 'off-grid']);
    // O g mais próximo manda: um solid dentro da face volta à regra do preenchimento.
    const nested = icon([el('g', { 'data-volume': 'face' }, el('g', { 'data-volume': 'solid', fill: 'currentColor', stroke: 'none' }, el('rect', { x: 3, y: 3, width: 2, height: 2 })))]);
    expect(iconGridProblems(nested)).toEqual([]);
  });

  it('iconBox devolve o tamanho do ícone ou null', () => {
    expect(iconBox(icon([], {}, 12, 10))).toEqual([12, 10]);
    expect(iconBox(icon([], { viewBox: '0 0 16.5 16' }))).toBeNull();
    expect(iconBox(el('g'))).toBeNull();
  });
});

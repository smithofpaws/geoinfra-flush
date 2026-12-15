import { describe, expect, it } from 'vitest';
import type { IconNode } from './iconGrid';
import { iconRasterAt, IconRasterError, paintIconRaster, rasterizeIcon, type IconRaster } from './iconRaster';

const el = (tag: string, attrs: Record<string, string | number> = {}, ...children: IconNode[]): IconNode => ({ tag, attrs, children });
/** O ícone de w × h px como o `px` do desenho o monta: 1:1, sem preenchimento, traço de 1 px na tinta do texto. */
const icon = (children: IconNode[], w = 8, h = 8): IconNode =>
  el('svg', { viewBox: `0 0 ${w} ${h}`, width: w, height: h, fill: 'none', stroke: 'currentColor', strokeWidth: 1, strokeLinecap: 'square', shapeRendering: 'crispEdges' }, ...children);
/** O raster em texto, uma linha por linha de pixels: '#' para a tinta, '+' para qualquer outra e '.' para nada. */
const art = (raster: IconRaster): string[] => {
  const rows: string[] = [];
  for (let y = 0; y < raster.height; y++) {
    let row = '';
    for (let x = 0; x < raster.width; x++) {
      const p = iconRasterAt(raster, x, y);
      row += p === null ? '.' : p.paint === 'currentColor' ? '#' : '+';
    }
    rows.push(row);
  }
  return rows;
};
const solid = (attrs: Record<string, string | number>): IconNode => el('rect', { fill: 'currentColor', stroke: 'none', ...attrs });

describe('rasterizeIcon', () => {
  it('pinta retângulo e traço de 1 px na grade como o navegador com crispEdges', () => {
    expect(art(rasterizeIcon(icon([solid({ x: 2, y: 1, width: 3, height: 2 })])))).toEqual([
      '........',
      '..###...',
      '..###...',
      '........',
      '........',
      '........',
      '........',
      '........',
    ]);
    // O contorno de 1 px no meio do pixel cobre o anel de pixels de x 1 a 5 e de y 1 a 4, com as pontas.
    expect(art(rasterizeIcon(icon([el('rect', { x: 1.5, y: 1.5, width: 4, height: 3 })])))).toEqual([
      '........',
      '.#####..',
      '.#...#..',
      '.#...#..',
      '.#####..',
      '........',
      '........',
      '........',
    ]);
    // Segmento horizontal e vertical: a ponta quadrada inclui os dois pixels das pontas.
    expect(art(rasterizeIcon(icon([el('path', { d: 'M1.5 0.5 H4.5 M6.5 2.5 V5.5' })])))).toEqual([
      '.####...',
      '........',
      '......#.',
      '......#.',
      '......#.',
      '......#.',
      '........',
      '........',
    ]);
  });

  it('o traço a 45° pinta só a diagonal: nem a quina com o horizontal nem a ponta quadrada pintam pixel a mais', () => {
    expect(art(rasterizeIcon(icon([el('path', { d: 'M1.5 1.5 L4.5 4.5' })])))).toEqual([
      '........',
      '.#......',
      '..#.....',
      '...#....',
      '....#...',
      '........',
      '........',
      '........',
    ]);
    // A quina de um octógono: horizontal, diagonal e vertical em seguida, cada pixel uma vez.
    expect(art(rasterizeIcon(icon([el('path', { d: 'M1.5 0.5 H3.5 L5.5 2.5 V4.5' })])))).toEqual([
      '.###....',
      '....#...',
      '.....#..',
      '.....#..',
      '.....#..',
      '........',
      '........',
      '........',
    ]);
    // A diagonal que sobe, de baixo para a direita.
    expect(art(rasterizeIcon(icon([el('path', { d: 'M1.5 4.5 L4.5 1.5' })])))).toEqual([
      '........',
      '....#...',
      '...#....',
      '..#.....',
      '.#......',
      '........',
      '........',
      '........',
    ]);
  });

  it('o preenchimento pinta o interior e a borda, e o traço do mesmo elemento a cobre', () => {
    // Só preenchimento, na coordenada do contorno: o centro do pixel sobre a borda conta como dentro.
    expect(art(rasterizeIcon(icon([el('rect', { x: 1.5, y: 1.5, width: 3, height: 2, fill: 'currentColor', stroke: 'none' })])))).toEqual([
      '........',
      '.####...',
      '.####...',
      '.####...',
      '........',
      '........',
      '........',
      '........',
    ]);
    // Com o traço de outra tinta, a borda é do traço e o miolo é do preenchimento.
    const both = rasterizeIcon(icon([el('rect', { x: 1.5, y: 1.5, width: 4, height: 3, fill: 'var(--icon-flat)', stroke: 'currentColor' })]));
    expect(art(both)).toEqual([
      '........',
      '.#####..',
      '.#+++#..',
      '.#+++#..',
      '.#####..',
      '........',
      '........',
      '........',
    ]);
    expect(iconRasterAt(both, 2, 2)!.paint).toBe('var(--icon-flat)');
    // A forma de 45° e preenchimento com contorno: o miolo é do preenchimento, a diagonal do traço.
    const octagon = rasterizeIcon(icon([el('path', { d: 'M1.5 0.5 H3.5 L5.5 2.5 V3.5 L3.5 5.5 H1.5 L0.5 4.5 V1.5 Z', fill: 'var(--icon-flat)' })]));
    expect(art(octagon)).toEqual([
      '.###....',
      '#+++#...',
      '#++++#..',
      '#++++#..',
      '#+++#...',
      '.###....',
      '........',
      '........',
    ]);
  });

  it('evenodd abre o buraco; nonzero não', () => {
    const rings = 'M0 0 H6 V6 H0 Z M2 2 H4 V4 H2 Z';
    const filled = (rule: string): string[] => art(rasterizeIcon(icon([el('path', { d: rings, fill: 'currentColor', stroke: 'none', fillRule: rule })], 6, 6)));
    expect(filled('nonzero')).toEqual(['######', '######', '######', '######', '######', '######']);
    expect(filled('evenodd')).toEqual(['######', '######', '##..##', '##..##', '######', '######']);
  });

  it('translate inteiro desloca o que está dentro do g, soma com o do g de fora e o que cai fora do desenho não aparece', () => {
    const inner = el('g', { transform: 'translate(1 2)' }, solid({ x: 0, y: 0, width: 2, height: 1 }));
    const outer = el('g', { transform: 'translate(2 -1)' }, inner, solid({ x: 6, y: 1, width: 4, height: 1 }));
    expect(art(rasterizeIcon(icon([outer], 8, 4)))).toEqual(['........', '...##...', '........', '........']);
    // O que passa da borda direita é cortado.
    expect(art(rasterizeIcon(icon([el('g', { transform: 'translate(6 0)' }, solid({ x: 0, y: 0, width: 4, height: 1 }))], 8, 2)))).toEqual(['......##', '........']);
  });

  it('cada pixel guarda a tinta herdada, a camada e o matiz do g mais próximo', () => {
    const drawn = rasterizeIcon(icon([
      el('g', { 'data-part': 0, 'data-hue': 'violet' },
        el('g', { 'data-volume': 'flat', fill: 'var(--icon-flat)', stroke: 'none' }, el('rect', { x: 1, y: 1, width: 4, height: 4 })),
        el('g', { 'data-volume': 'contour', fill: 'none' }, el('rect', { x: 1.5, y: 1.5, width: 3, height: 3 })),
        el('g', { 'data-volume': 'solid', fill: 'currentColor', stroke: 'none' }, el('rect', { x: 3, y: 3, width: 1, height: 1 })),
      ),
      el('g', { 'data-volume': 'light', fill: 'var(--icon-highlight)', stroke: 'none' }, el('rect', { x: 6, y: 6, width: 1, height: 1 })),
    ]));
    expect(iconRasterAt(drawn, 2, 2)).toEqual({ paint: 'var(--icon-flat)', layer: 'flat', hue: 'violet' });
    // O contorno vem depois do liso e cobre a borda dele; o sólido vem depois do contorno.
    expect(iconRasterAt(drawn, 1, 1)).toEqual({ paint: 'currentColor', layer: 'contour', hue: 'violet' });
    expect(iconRasterAt(drawn, 3, 3)).toEqual({ paint: 'currentColor', layer: 'solid', hue: 'violet' });
    expect(iconRasterAt(drawn, 6, 6)).toEqual({ paint: 'var(--icon-highlight)', layer: 'light', hue: null });
    expect(iconRasterAt(drawn, 0, 0)).toBeNull();
    expect(iconRasterAt(drawn, -1, 0)).toBeNull();
    expect(iconRasterAt(drawn, 8, 0)).toBeNull();
  });

  it('o preenchimento sem traço de aresta inclinada vale na face e no liso, onde o contorno cobre a borda, e só ali', () => {
    const chamfered = (layer: string): IconNode => icon([el('g', { 'data-volume': layer, fill: 'var(--icon-flat)', stroke: 'none' }, el('path', { d: 'M1.5 0.5 H4.5 L5.5 1.5 V3.5 H1.5 Z' }))]);
    expect(() => rasterizeIcon(chamfered('flat'))).not.toThrow();
    expect(() => rasterizeIcon(chamfered('face'))).not.toThrow();
    expect(() => rasterizeIcon(chamfered('solid'))).toThrow(IconRasterError);
  });

  it('curva, círculo, rect arredondado, tracejado, traço de 2 px, segmento inclinado fora de 45° e sólido com aresta inclinada são recusados com o caminho do elemento', () => {
    const refused = (node: IconNode): string => {
      try {
        rasterizeIcon(node);
      } catch (e) {
        expect(e).toBeInstanceOf(IconRasterError);
        return (e as IconRasterError).at;
      }
      return 'aceito';
    };
    expect(refused(icon([el('g', {}, el('circle', { cx: 4.5, cy: 4.5, r: 2 }))]))).toBe('svg > g[0] > circle[0]');
    expect(refused(icon([el('ellipse', { cx: 4.5, cy: 4.5, rx: 2, ry: 3 })]))).toBe('svg > ellipse[0]');
    expect(refused(icon([el('line', { x1: 1.5, y1: 1.5, x2: 4.5, y2: 1.5 })]))).toBe('svg > line[0]');
    expect(refused(icon([el('path', { d: 'M1.5 1.5 H4.5' }), el('path', { d: 'M1.5 4.5 C2.5 2.5 4.5 2.5 5.5 4.5' })]))).toBe('svg > path[1]');
    expect(refused(icon([el('path', { d: 'M1.5 4.5 Q3.5 2.5 5.5 4.5' })]))).toBe('svg > path[0]');
    expect(refused(icon([el('path', { d: 'M1.5 4.5 A3 3 0 0 1 5.5 4.5' })]))).toBe('svg > path[0]');
    expect(refused(icon([el('rect', { x: 1.5, y: 1.5, width: 4, height: 4, rx: 1 })]))).toBe('svg > rect[0]');
    expect(refused(icon([el('path', { d: 'M1.5 1.5 H6.5', strokeDasharray: '1 3' })]))).toBe('svg > path[0]');
    expect(refused(icon([el('path', { d: 'M2 2 H6', strokeWidth: 2 })]))).toBe('svg > path[0]');
    expect(refused(icon([el('path', { d: 'M1.5 1.5 L4.5 2.5' })]))).toBe('svg > path[0]');
    expect(refused(icon([el('g', {}, el('g', {}, el('path', { d: 'M1 1 L5 2 L1 3 Z', fill: 'currentColor', stroke: 'none' })))]))).toBe('svg > g[0] > g[0] > path[0]');
    expect(refused(icon([el('g', { transform: 'rotate(45)' }, solid({ x: 1, y: 1, width: 2, height: 2 }))]))).toBe('svg > g[0]');
    // Dentro do que o rasterizador pinta, nada é recusado.
    expect(refused(icon([solid({ x: 1, y: 1, width: 2, height: 2 }), el('path', { d: 'M1.5 5.5 H6.5 L7.5 6.5' })]))).toBe('aceito');
  });

  it('uma quina mais fechada que um ângulo reto é recusada: a emenda passaria do pixel', () => {
    expect(() => rasterizeIcon(icon([el('path', { d: 'M1.5 1.5 H5.5 L2.5 4.5' })]))).toThrow(IconRasterError);
    // O triângulo retângulo tem os dois ângulos de 45°: as quinas de 135°.
    expect(() => rasterizeIcon(icon([el('path', { d: 'M1.5 1.5 H5.5 V5.5 Z' })]))).toThrow(IconRasterError);
  });
});

describe('paintIconRaster', () => {
  it('pinta com a cor de cada pixel sobre o fundo, com a folga em volta', () => {
    const raster = rasterizeIcon(icon([solid({ x: 1, y: 0, width: 1, height: 1 }), el('rect', { x: 0, y: 1, width: 1, height: 1, fill: 'var(--icon-flat)', stroke: 'none' })], 2, 2));
    const colours: Record<string, readonly [number, number, number]> = { currentColor: [10, 20, 30], 'var(--icon-flat)': [128, 128, 128] };
    const image = paintIconRaster(raster, (p) => colours[p.paint]!, [200, 210, 220], 1);
    expect([image.width, image.height]).toEqual([4, 4]);
    const at = (x: number, y: number): number[] => [...image.data.slice((y * image.width + x) * 4, (y * image.width + x) * 4 + 4)];
    expect(at(0, 0)).toEqual([200, 210, 220, 255]);
    expect(at(2, 1)).toEqual([10, 20, 30, 255]);
    expect(at(1, 2)).toEqual([128, 128, 128, 255]);
    expect(at(2, 2)).toEqual([200, 210, 220, 255]);
    expect(at(3, 3)).toEqual([200, 210, 220, 255]);
  });
});

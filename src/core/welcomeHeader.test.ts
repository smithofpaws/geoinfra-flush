// O fundo do cabeçalho da tela inicial: a cópia de icone/cabecalho/.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { applyMatrix, compose, IDENTITY, type Matrix } from './affine';
import { ICONOGRAPHY_PALETTE, WELCOME_HEADER_FILE } from './appIcon';
import type { Point } from './geometry';
import { parsePathData, parseTransform, pathSubpaths } from './svg/svgGeometry';
import { attributeOf, parseXml, type XmlElement } from './xml';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const svgText = () => readFileSync(join(ROOT, 'icone', WELCOME_HEADER_FILE), 'utf8');

const load = (): XmlElement => {
  const parsed = parseXml(svgText());
  if (!parsed.ok) throw new Error(parsed.error.message);
  return parsed.root;
};
const kids = (el: XmlElement): XmlElement[] => el.children.filter((c): c is XmlElement => c.kind === 'element');
const walk = (el: XmlElement): XmlElement[] => [el, ...kids(el).flatMap(walk)];
const PALETTE = new Set(Object.values(ICONOGRAPHY_PALETTE).map((c) => c.toLowerCase()));

/** Os paths do arquivo com a matriz acumulada dos `g` que os contêm. */
function pathsWithMatrix(el: XmlElement, outer: Matrix = IDENTITY, inClip = false): { d: string; m: Matrix; clipped: boolean; group: XmlElement | null }[] {
  const out: { d: string; m: Matrix; clipped: boolean; group: XmlElement | null }[] = [];
  const visit = (node: XmlElement, m: Matrix, clipped: boolean, group: XmlElement | null): void => {
    for (const child of kids(node)) {
      if (child.local === 'defs') continue;
      if (child.local === 'g') {
        const t = attributeOf(child, 'transform');
        const own = t ? parseTransform(t) : IDENTITY;
        visit(child, compose(m, own ?? IDENTITY), clipped || attributeOf(child, 'clip-path') !== undefined, child);
      } else if (child.local === 'path') out.push({ d: attributeOf(child, 'd') ?? '', m, clipped, group });
    }
  };
  visit(el, outer, inClip, null);
  return out;
}

/** Quantas vezes o raio horizontal y = `y`, de x = -inf até `x`, cruza o contorno (regra par-ímpar por caminho). */
function insideAt(path: { d: string; m: Matrix }, x: number, y: number): boolean {
  let crossings = 0;
  for (const sub of pathSubpaths(parsePathData(path.d).commands, path.m)) {
    for (const s of sub.segs) {
      const N = s.line ? 1 : 48;
      let prev = s.a;
      for (let i = 1; i <= N; i++) {
        const t = i / N;
        const u = 1 - t;
        const p: Point = s.line ? s.b : [u * u * s.a[0] + 2 * u * t * s.c[0] + t * t * s.b[0], u * u * s.a[1] + 2 * u * t * s.c[1] + t * t * s.b[1]];
        if (prev[1] > y !== p[1] > y) {
          const cx = prev[0] + ((y - prev[1]) / (p[1] - prev[1])) * (p[0] - prev[0]);
          if (cx < x) crossings++;
        }
        prev = p;
      }
    }
    // subcaminho aberto no SVG fecha-se implicitamente para o preenchimento
    const first = sub.segs[0];
    const last = sub.segs[sub.segs.length - 1];
    if (first && last && (first.a[1] > y !== last.b[1] > y)) {
      const cx = last.b[0] + ((y - last.b[1]) / (first.a[1] - last.b[1])) * (first.a[0] - last.b[0]);
      if (cx < x && !sub.closed) crossings++;
    }
  }
  return crossings % 2 === 1;
}

describe('o cabeçalho copiado', () => {
  it('a cópia do cabeçalho: viewBox 0 0 650 104, tile #23282D sem rx, cada transform só translate e scale de um número, só cores da paleta, sem texto, degradê, filtro, pattern, máscara nem imagem', () => {
    const text = svgText();
    expect(text).not.toContain('\n');
    const root = load();
    expect(root.local).toBe('svg');
    expect(attributeOf(root, 'viewBox')).toBe('0 0 650 104');
    const all = walk(root);
    const forbidden = ['text', 'tspan', 'title', 'linearGradient', 'radialGradient', 'filter', 'pattern', 'mask', 'image', 'use', 'style', 'foreignObject'];
    expect(all.filter((e) => forbidden.includes(e.local)).map((e) => e.local)).toEqual([]);
    const tile = all.find((e) => e.local === 'rect' && attributeOf(e, 'fill') !== undefined)!;
    expect(attributeOf(tile, 'fill')?.toUpperCase()).toBe('#23282D');
    expect(attributeOf(tile, 'width')).toBe('650');
    expect(attributeOf(tile, 'height')).toBe('104');
    expect(attributeOf(tile, 'rx')).toBeUndefined();
    expect(attributeOf(tile, 'ry')).toBeUndefined();
    for (const el of all) {
      const fill = attributeOf(el, 'fill');
      if (fill !== undefined) expect(PALETTE.has(fill.toLowerCase()), `fill ${fill}`).toBe(true);
      expect(attributeOf(el, 'stroke'), `stroke em ${el.local}`).toBeUndefined();
      const t = attributeOf(el, 'transform');
      if (t === undefined) continue;
      // só translate(x y) e scale(k) com um número: nada de matrix, rotate, skew nem escala diferente por eixo
      expect(t, t).toMatch(/^translate\(-?[\d.]+ -?[\d.]+\) scale\([\d.]+\)$|^scale\([\d.]+\)$/);
      const m = parseTransform(t)!;
      expect(m.a).toBeCloseTo(m.d, 12);
      expect(m.b).toBe(0);
      expect(m.c).toBe(0);
    }
  });

  it('a paisagem atravessa a base de ponta a ponta (x 1 e 649 dentro de uma forma na linha y 103,5), sangra sem chegar ao recorte (a base cai em y ≤ 251 do logo) e não encosta na caixa do redemoinho', () => {
    const root = load();
    const paths = pathsWithMatrix(root);
    const landscape = paths.filter((p) => p.clipped);
    const glyph = paths.filter((p) => !p.clipped);
    expect(landscape.length).toBeGreaterThanOrEqual(5);
    expect(glyph.length).toBe(3);
    // a base da faixa
    for (const x of [1, 649]) expect(landscape.some((p) => insideAt(p, x, 103.5)), `x ${x}`).toBe(true);
    // a linha da base, no logo, nunca passa do recorte do texto (y 257, com folga de 6)
    for (const p of landscape) {
      expect(p.m.a).toBeCloseTo(p.m.d, 12);
      expect((104 - p.m.ty) / p.m.d).toBeLessThanOrEqual(251 + 1e-9);
    }
    // uma escala só e maior que 1 (a faixa foi esticada igualmente nos dois eixos, sem deformar)
    expect(landscape[0]!.m.a).toBeGreaterThan(1);
    // a caixa do redemoinho na tela
    const pts = glyph.flatMap((p) => parsePathData(p.d).commands.flatMap((c) => (c.args.length >= 2 ? [applyMatrix(p.m, [c.args[0]!, c.args[1]!] as Point)] : [])));
    const box = { x0: Math.min(...pts.map((p) => p[0])), y0: Math.min(...pts.map((p) => p[1])), x1: Math.max(...pts.map((p) => p[0])), y1: Math.max(...pts.map((p) => p[1])) };
    expect(box.x0).toBeGreaterThan(0);
    expect(box.y0).toBeGreaterThan(0);
    expect(box.x1).toBeLessThan(79);
    expect(box.y1).toBeLessThan(104);
    for (const p of landscape) {
      for (const sub of pathSubpaths(parsePathData(p.d).commands, p.m)) {
        for (const s of sub.segs) {
          for (let i = 0; i <= 16; i++) {
            const t = i / 16;
            const u = 1 - t;
            const x = u * u * s.a[0] + 2 * u * t * s.c[0] + t * t * s.b[0];
            const y = u * u * s.a[1] + 2 * u * t * s.c[1] + t * t * s.b[1];
            const dentro = x >= box.x0 && x <= box.x1 && y >= box.y0 && y <= box.y1;
            expect(dentro, `ponto ${x.toFixed(1)},${y.toFixed(1)} na caixa do redemoinho`).toBe(false);
          }
        }
      }
    }
  });
});

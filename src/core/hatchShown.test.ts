// A hachura com o Color Effect de fora e com o esmaecido da edição no lugar.
import { describe, expect, it } from 'vitest';
import { IDENTITY } from './affine';
import { applyColorEffects, colorTransformOf, recolorContent, type ColorTransform } from './colorEffect';
import type { FrameContent, GroupElement } from './document';
import { fadeColor, fadeContent } from './editInPlace';
import { hatchTileFor, NO_HATCH_LIBRARY, type HatchTile } from './hatch';
import { shownHatchTile } from './hatchShown';
import { rectangleShape, withBitmapRecolor, type Fill, type HatchFill, type Shape } from './shape';

const tint: ColorTransform = colorTransformOf({ style: 'tint', color: '#ff0000', percent: 100 });
const presetTile = (color: string, recolor?: HatchFill['recolor']): { fill: HatchFill; tile: HatchTile } => {
  const fill: HatchFill = { source: { preset: 'grid' }, matrix: IDENTITY, color, ...(recolor ? { recolor } : {}) };
  const tile = hatchTileFor(fill, NO_HATCH_LIBRARY);
  if (!tile || tile === 'missing') throw new Error('esperado um ladrilho');
  return { fill, tile };
};
const content = (color: string): FrameContent => ({ shape: rectangleShape({ left: 0, top: 0, right: 4, bottom: 4 }, { color }, null), elements: [] });
const symbolTile = (c: FrameContent): HatchTile => ({ kind: 'symbol', period: { minX: 0, minY: 0, maxX: 4, maxY: 4 }, ink: { minX: 0, minY: 0, maxX: 4, maxY: 4 }, content: c });
const colorOf = (c: FrameContent): string => c.shape.edges[0]!.right!.color;

describe('a hachura com recolor', () => {
  it('o Color Effect recolore as linhas da pronta e o conteúdo do símbolo', () => {
    const { fill, tile } = presetTile('#336699', { transform: tint });
    const out = shownHatchTile(fill, tile);
    expect(out.kind).toBe('preset');
    expect(out.kind === 'preset' && out.color).toBe('#ff0000');
    // Sem recolor, o mesmo ladrilho.
    const plain = presetTile('#336699');
    expect(shownHatchTile(plain.fill, plain.tile)).toBe(plain.tile);
    // O símbolo: o conteúdo transformado como o de uma instância com o mesmo efeito.
    const c = content('#00ff00');
    const sym = symbolTile(c);
    const shown = shownHatchTile({ source: { symbolId: 's' }, matrix: IDENTITY, recolor: { transform: tint } }, sym);
    expect(shown.kind).toBe('symbol');
    if (shown.kind !== 'symbol') return;
    expect(colorOf(shown.content)).toBe('#ff0000');
    expect(shown.content).toBe(recolorContent(c, tint));
    // O mesmo efeito de uma instância: o grupo com a mesma forma sai igual.
    const group: GroupElement = { kind: 'group', shape: c.shape, elements: [] };
    expect(applyColorEffects([group], tint)[0]!.shape.edges[0]!.right!.color).toBe(colorOf(shown.content));
    // A cor do original fica.
    expect(colorOf(c)).toBe('#00ff00');
  });

  it('o esmaecido da edição no lugar vale para a hachura', () => {
    const { fill, tile } = presetTile('#ff0000', { faded: true });
    const out = shownHatchTile(fill, tile);
    expect(out.kind === 'preset' && out.color).toBe(fadeColor('#ff0000'));
    // O efeito vem antes do esmaecido.
    const both = presetTile('#336699', { transform: tint, faded: true });
    const shownBoth = shownHatchTile(both.fill, both.tile);
    expect(shownBoth.kind === 'preset' && shownBoth.color).toBe(fadeColor('#ff0000'));
    // O símbolo esmaece como o conteúdo esmaecido.
    const c = content('#00ff00');
    const sym = symbolTile(c);
    const faded = shownHatchTile({ source: { symbolId: 's' }, matrix: IDENTITY, recolor: { faded: true } }, sym);
    expect(faded.kind === 'symbol' && faded.content).toEqual(fadeContent(c));
    // Memo: o mesmo ladrilho com o mesmo recolor é o mesmo objeto.
    expect(shownHatchTile(fill, tile)).toBe(out);
  });

  it('withBitmapRecolor marca a hachura e a recolorShape da forma a deixa sem cor própria', () => {
    const shape: Shape = rectangleShape({ left: 0, top: 0, right: 4, bottom: 4 }, { color: '#00000000', hatch: { source: { preset: 'dots' }, matrix: IDENTITY, color: '#336699' } } as Fill, null);
    const marked = withBitmapRecolor(shape, { transform: tint });
    expect(marked.edges[0]!.right!.hatch!.recolor).toEqual({ transform: tint });
    expect(marked.edges[0]!.right!.hatch!.color).toBe('#336699');
  });
});

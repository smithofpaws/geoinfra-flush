// Campos de texto prontos para os testes (e só para eles). Nada daqui entra no app.
import type { GroupElement } from '../document';
import { emptyShape } from '../shape';
import type { TextField, TextRun } from './field';
import type { FontEnvironment } from './fonts';
import type { FontFile } from './sfnt';

export const sampleRun = (over: Partial<TextRun> = {}): TextRun => ({
  characters: 'Ab',
  face: 'Arial',
  postScript: 'ArialMT',
  fontKind: 0x40000000,
  pitchFamily: 0x22,
  size: 12,
  bold: false,
  italic: false,
  fillColor: '#000000',
  letterSpacing: 0,
  lineSpacing: 2,
  alignment: 'left',
  indent: 0,
  leftMargin: 0,
  rightMargin: 0,
  autoKern: true,
  characterPosition: 'normal',
  rotation: false,
  url: '',
  target: '',
  ...over,
});

export const sampleField = (over: Partial<TextField> = {}): TextField => ({
  textType: 'static',
  area: { minX: 2, minY: 0, maxX: 31.35, maxY: 13.35 },
  autoExpand: true,
  orientation: 'horizontal',
  lineType: 'singleLine',
  renderingMode: 'advanced',
  antiAliasThickness: 0,
  antiAliasSharpness: 0,
  selectable: false,
  renderAsHTML: false,
  border: false,
  scrollable: false,
  name: '',
  variableName: '',
  maxCharacters: 0,
  embedRanges: [],
  embeddedCharacters: '',
  runs: [sampleRun()],
  ...over,
});

/** Uma fonte sem arquivo para os testes do layout: 1000 por em, ascent 800, descent 200; o glifo é o próprio código quando está nos avanços. */
export interface FakeFontOptions {
  readonly advances?: Readonly<Record<number, number>>; // por código
  readonly kerning?: Readonly<Record<string, number>>; // "A,B" → unidades
  readonly ascender?: number;
  readonly vdmx?: { readonly yMax: number; readonly yMin: number } | null;
  /** O contorno de cada letra dada (por código) é o retângulo [minX, minY, maxX, maxY] (y para cima); a letra ganha o avanço 600 se `advances` não o diz. As medidas de maiúscula (`A`), de x e de descendente (`p`). */
  readonly boxes?: Readonly<Record<number, readonly [number, number, number, number]>>;
}
export function fakeFont(opts: FakeFontOptions = {}): FontFile {
  const advances: Record<number, number> = { 32: 300, 42: 400, 65: 600, 66: 500, 87: 1000, ...opts.advances };
  for (const code of Object.keys(opts.boxes ?? {})) advances[Number(code)] ??= 600;
  const boxes = opts.boxes ?? {};
  return {
    info: { file: 'fake.ttf', index: 0, family: 'Fake', style: 'Regular', postScript: 'Fake', fullName: 'Fake', bold: false, italic: false, outlines: 'truetype' },
    metrics: { unitsPerEm: 1000, ascender: opts.ascender ?? 800, descender: -200, lineGap: 0, underlinePosition: -100, underlineThickness: 50 },
    glyphOf: (code) => (code in advances ? code : 0),
    advanceOf: (glyph) => (glyph === 0 ? 500 : advances[glyph] ?? 0),
    kerningOf: (l, r) => opts.kerning?.[`${String.fromCharCode(l)},${String.fromCharCode(r)}`] ?? 0,
    // O contorno de toda letra é o retângulo do avanço por 700 de altura (y para cima).
    outlineOf: (glyph) => {
      if (glyph === 0) return [];
      const box = boxes[glyph];
      if (box) return [['M', box[0], box[1]], ['L', box[0], box[3]], ['L', box[2], box[3]], ['L', box[2], box[1]]];
      return [['M', 0, 0], ['L', 0, 700], ['L', advances[glyph] ?? 500, 700], ['L', advances[glyph] ?? 500, 0]];
    },
    vdmxAt: () => opts.vdmx ?? null,
    copyright: '',
    kerningPairs: () => [],
  };
}

/** O ambiente com a fonte falsa como `Fake` (todo trecho de `sampleRun({ postScript: 'Fake' })` a usa). */
export function fakeEnvironment(font = fakeFont()): FontEnvironment {
  return { catalog: [font.info], files: new Map([['fake.ttf#0', font]]), mapping: [], defaultFont: '_sans' };
}

/** O campo como elemento do palco; `over` muda matriz, trava ou ponto. */
export const textElement = (field: TextField = sampleField(), over: Partial<GroupElement> = {}): GroupElement => ({ kind: 'group', shape: emptyShape(), elements: [], text: field, ...over });

import { describe, expect, it } from 'vitest';
import type { TextEditSession } from './edit';
import type { TextField } from './field';
import { fakeEnvironment, sampleField, sampleRun } from './fixtures';
import type { FontFaceInfo } from './sfnt';
import { completeFamily, familyStyles, formatTextNumber, runStyleName, textPanelView } from './textPanel';
import type { TextTarget } from './textProps';
import { TEXT_TOOL_FACTORY } from './textTool';

const face = (family: string, style: string, ps: string, bold = false, italic = false): FontFaceInfo => ({ file: `${ps}.ttf`, index: 0, family, style, postScript: ps, fullName: `${family} ${style}`, bold, italic, outlines: 'truetype' });
const catalog: FontFaceInfo[] = [
  face('Arial', 'Regular', 'ArialMT'), face('Arial', 'Bold', 'Arial-BoldMT', true), face('Arial', 'Italic', 'Arial-ItalicMT', false, true), face('Arial', 'Bold Italic', 'Arial-BoldItalicMT', true, true),
  face('Arial', 'Black', 'Arial-Black', true), face('Bahnschrift', 'Regular', 'Bahnschrift'), face('Calibri', 'Regular', 'Calibri'),
];
const env = { ...fakeEnvironment(), catalog };
const field = (over: Partial<TextField> = {}, run = {}): TextField => sampleField({ runs: [sampleRun({ characters: 'Hello', size: 20, ...run })], ...over });
const view = (target: TextTarget, script: 1 | 2 | 3 = 3) => textPanelView(target, catalog, env, script);
const one = (f: TextField) => view({ kind: 'fields', fields: [f] });

describe('textPanel: cabeçalho e Position and Size', () => {
  it('POSITION AND SIZE no campo e na edição, não na Text Tool; o cabeçalho diz Text Tool', () => {
    const f = field();
    expect(one(f)).toMatchObject({ header: 'field', position: true, textType: 'static', options: { link: expect.anything() } });
    const session: TextEditSession = { layer: 0, frame: 0, element: 0, anchor: 0, caret: 0 };
    expect(view({ kind: 'edit', field: f, session })).toMatchObject({ header: 'field', position: true });
    const tool = view({ kind: 'tool', attrs: TEXT_TOOL_FACTORY });
    expect(tool).toMatchObject({ header: 'tool', position: false, options: null, instanceName: null });
  });
  it('o nome da instância só no Dynamic/Input sozinho; tipos misturados = lista vazia', () => {
    expect(one(field()).instanceName).toBeNull();
    expect(one(field({ textType: 'dynamic', name: 'x' })).instanceName).toEqual({ value: 'x', enabled: true });
    expect(view({ kind: 'fields', fields: [field({ textType: 'dynamic' }), field({ textType: 'dynamic' })] }).instanceName).toBeNull();
    const mixed = view({ kind: 'fields', fields: [field(), field({ textType: 'dynamic' })] });
    expect(mixed.textType).toBeNull();
    expect(mixed.options).toBeNull();
  });
});

describe('textPanel: Character', () => {
  it('habilitação por tipo (Selectable, HTML, borda, sub/sobrescrito, Character Embedding)', () => {
    const st = one(field()).character;
    expect([st.selectable.enabled, st.renderAsHTML.enabled, st.border.enabled, st.superscript.enabled, st.subscript.enabled, st.embeddingButton]).toEqual([true, false, false, true, true, false]);
    const dy = one(field({ textType: 'dynamic' })).character;
    expect([dy.selectable.enabled, dy.renderAsHTML.enabled, dy.border.enabled, dy.superscript.enabled, dy.embeddingButton]).toEqual([true, true, true, false, true]);
    const inp = one(field({ textType: 'input' })).character;
    expect([inp.selectable.enabled, inp.renderAsHTML.enabled, inp.embeddingButton]).toEqual([false, true, true]);
  });
  it('Auto kern cinza com Use device fonts', () => {
    expect(one(field()).character.autoKern.enabled).toBe(true);
    expect(one(field({ renderingMode: 'device' })).character.autoKern.enabled).toBe(false);
  });
  it("Size misturado mostra '-' e o Style da família; os números têm uma casa (12,35 → 12.4)", () => {
    const f = field({ runs: [sampleRun({ characters: 'ab', size: 20 }), sampleRun({ characters: 'cd', size: 30, bold: true, postScript: 'Arial-BoldMT' })] });
    const mixed = one(f).character;
    expect(mixed.size.value).toBeNull();
    expect(mixed.sizeText).toBe('-');
    expect(mixed.style.value).toBeNull();
    // um trecho escolhido na edição
    const session: TextEditSession = { layer: 0, frame: 0, element: 0, anchor: 2, caret: 4 };
    const part = view({ kind: 'edit', field: f, session }).character;
    expect(part.size).toEqual({ value: 30, enabled: true });
    expect(part.style.value).toBe('Bold');
    expect(formatTextNumber(20)).toBe('20.0');
    expect(formatTextNumber(12.35)).toBe('12.4');
    expect(formatTextNumber(null)).toBe('-');
  });
  it('cursor sem trecho mostra o trecho do caractere antes e o estilo pendente', () => {
    const f = field({ runs: [sampleRun({ characters: 'ab', size: 20 }), sampleRun({ characters: 'cd', size: 30 })] });
    const caret: TextEditSession = { layer: 0, frame: 0, element: 0, anchor: 3, caret: 3 };
    expect(view({ kind: 'edit', field: f, session: caret }).character.size.value).toBe(30);
    expect(view({ kind: 'edit', field: f, session: { ...caret, pending: { size: 44 } } }).character.size.value).toBe(44);
  });
  it('Family completa pelo começo (sem diferenciar maiúsculas); a fonte que falta mostra "(PS) System Default Font"', () => {
    expect(completeFamily('bah', catalog)).toBe('Bahnschrift');
    expect(completeFamily('_s', catalog)).toBe('_sans');
    expect(completeFamily('zzz', catalog)).toBeNull();
    expect(completeFamily('', catalog)).toBeNull();
    const missing = one(field({}, { face: 'Zyxw', postScript: 'ZyxwvMT' })).character;
    expect(missing.familyLabel).toBe('(ZyxwvMT) System Default Font');
  });
  it('Style da família: Regular, Italic, Bold, Bold Italic e os outros', () => {
    expect(familyStyles('Arial', catalog)).toEqual(['Regular', 'Italic', 'Bold', 'Bold Italic', 'Black']);
    expect(familyStyles('Calibri', catalog)).toEqual(['Regular']);
    expect(familyStyles('_sans', catalog)).toEqual(['Regular', 'Italic', 'Bold', 'Bold Italic']);
    expect(runStyleName(sampleRun({ postScript: 'Arial-Black' }), catalog)).toBe('Black');
    expect(runStyleName(sampleRun({ postScript: '', bold: true, italic: true }), catalog)).toBe('Bold Italic');
  });
});

describe('textPanel: Paragraph e Options', () => {
  it('Behavior cinza no Static com o guardado; Password só no Input; Orientation só no Static; Rotate só no vertical', () => {
    const st = one(field({ lineType: 'singleLine' })).paragraph;
    expect(st.lineType).toEqual({ value: 'singleLine', enabled: false });
    expect(st.lineTypes).toEqual(['singleLine']);
    expect(one(field({ textType: 'dynamic' })).paragraph.lineTypes).toEqual(['singleLine', 'multiline', 'multilineNoWrap']);
    expect(one(field({ textType: 'input' })).paragraph.lineTypes).toContain('password');
    expect(st.orientation.enabled).toBe(true);
    expect(one(field({ textType: 'dynamic' })).paragraph.orientation.enabled).toBe(false);
    expect(st.rotate).toBeNull();
    const vert = one(field({ orientation: 'verticalLeftToRight' }, { rotation: true })).paragraph;
    expect(vert.vertical).toBe(true);
    expect(vert.rotate).toEqual({ value: true, enabled: true });
  });
  it('Options por tipo; Target cinza sem Link; Max chars só no Input; nome só no Dynamic/Input sozinho', () => {
    const st = one(field()).options!;
    expect(st).toMatchObject({ link: { value: '' }, target: { enabled: false }, variable: null, maxChars: null });
    const linked = one(field({}, { url: 'http://a.b/' })).options!;
    expect(linked.target!.enabled).toBe(true);
    const dy = one(field({ textType: 'dynamic' })).options!;
    expect(dy.link).not.toBeNull();
    expect(dy.variable).not.toBeNull();
    expect(dy.maxChars).toBeNull();
    const inp = one(field({ textType: 'input', maxCharacters: 7 })).options!;
    expect(inp.link).toBeNull();
    expect(inp.maxChars).toEqual({ value: 7, enabled: true });
  });
  it('Variable pela versão de ActionScript: cinza e vazio no 3.0 (o valor fica no campo), editável no 1.0 e no 2.0', () => {
    const f = field({ textType: 'dynamic', variableName: 'myvar' });
    expect(view({ kind: 'fields', fields: [f] }, 3).options!.variable).toEqual({ value: '', enabled: false });
    for (const v of [1, 2] as const) expect(view({ kind: 'fields', fields: [f] }, v).options!.variable).toEqual({ value: 'myvar', enabled: true });
    expect(f.variableName).toBe('myvar');
  });
  it('FILTERS em todo campo escolhido, não na Text sem nada escolhido', () => {
    expect(one(field()).filters).toBe(true);
    expect(one(field({ textType: 'input' })).filters).toBe(true);
  });
});

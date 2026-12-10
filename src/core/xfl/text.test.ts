// DOMStaticText, DOMDynamicText e DOMInputText no FlaElement de texto do .fla; o `textFromFla` faz o resto.
import { describe, expect, it } from 'vitest';
import { IDENTITY } from '../affine';
import { textFromFla } from '../fla/libraryItems';
import { fieldBox, textOf } from '../text/field';
import { parseXml } from '../xml';
import type { XflExtraKind } from './elements';
import { xflRunColor, xflText } from './text';

const el = (xml: string) => {
  const r = parseXml(xml);
  if (!r.ok) throw new Error(r.error.message);
  return r.root;
};
const run = (characters: string, attrs = 'face="ArialMT"') => `<DOMTextRun><characters>${characters}</characters><textAttrs><DOMTextAttrs ${attrs}/></textAttrs></DOMTextRun>`;
const tally = () => {
  const counts: Partial<Record<XflExtraKind, number>> = {};
  return { counts, count: (k: XflExtraKind, n = 1) => void (counts[k] = (counts[k] ?? 0) + n) };
};
const read = (tag: string, attrs: string, inner: string) => {
  const t = tally();
  const e = xflText(el(`<${tag} ${attrs}>${inner}</${tag}>`), t.count);
  return { e, rec: e.record, counts: t.counts, field: textFromFla(e, IDENTITY).text! };
};
const stat = (attrs: string, runs = '<textRuns>' + run('Abc') + '</textRuns>') => read('DOMStaticText', attrs, runs);
const runAttrs = (attrs: string) => stat('', `<textRuns>${run('A', attrs)}</textRuns>`).field.runs[0]!;

describe('caixa e matriz', () => {
  it('DOMStaticText left 78.25 width 65.75 height 28.2 tx 258.85 ty 127.4: area em twips e fieldBox = (335,1 125,4 69,75 32,2); top conta; girado e inclinado pela matriz 16.16', () => {
    const { rec } = stat('left="78.25" width="65.75" height="28.2"', '<matrix><Matrix tx="258.85" ty="127.4"/></matrix><textRuns>' + run('Abc') + '</textRuns>');
    expect(rec.area).toEqual([1565, 2880, 0, 564]);
    expect(rec.matrix).toEqual([1, 0, 0, 1, 5177, 2548]);
    const box = fieldBox(textFromFla(stat('left="78.25" width="65.75" height="28.2"', '<matrix><Matrix tx="258.85" ty="127.4"/></matrix><textRuns>' + run('Abc') + '</textRuns>').e, IDENTITY).text!);
    // a caixa no espaço do campo; a matriz leva ao palco
    expect([box.minX + 258.85, box.minY + 127.4, box.maxX - box.minX, box.maxY - box.minY].map((v) => Math.round(v * 100) / 100)).toEqual([335.1, 125.4, 69.75, 32.2]);
    expect(stat('top="10" height="5" width="20"').rec.area).toEqual([0, 400, 200, 300]);
    const turned = stat('width="10" height="10"', '<matrix><Matrix a="0.5" b="0.5" c="-0.5" d="0.5" tx="1" ty="2"/></matrix><textRuns>' + run('A') + '</textRuns>');
    expect(turned.rec.matrix).toEqual([0.5, 0.5, -0.5, 0.5, 20, 40]);
    const point = stat('width="10" height="10"', '<matrix><Matrix tx="1" ty="2"/></matrix><transformationPoint><Point x="3" y="4"/></transformationPoint><textRuns>' + run('A') + '</textRuns>');
    expect(point.e.point).toEqual([80, 120]);
    expect(stat('').e.point).toBeNull();
  });
});

describe('atributos do campo e padrões', () => {
  it('campo sem atributos: Static, cresce falso, advanced, selecionável; isSelectable false; autoExpand; fontRenderingMode device, bitmap, standard e custom com thickness/sharpness; orientation vertical', () => {
    const plain = stat('');
    expect(plain.e).toMatchObject({ kind: 'text', textType: 'static', locked: false });
    expect(plain.rec).toMatchObject({ autoExpand: false, marks: 0, marks2: 1, maxChars: 0, variable: '', name: '', accessibility: null, scrollable: false, embeddedChars: null, ranges: '', filters: [] });
    expect(plain.field).toMatchObject({ textType: 'static', autoExpand: false, renderingMode: 'advanced', selectable: true, orientation: 'horizontal', lineType: 'singleLine' });
    expect(stat('isSelectable="false"').field.selectable).toBe(false);
    expect(stat('autoExpand="true"').field.autoExpand).toBe(true);
    expect(stat('fontRenderingMode="device"').field.renderingMode).toBe('device');
    expect(stat('fontRenderingMode="bitmap"').field.renderingMode).toBe('bitmap');
    expect(stat('fontRenderingMode="standard"').field.renderingMode).toBe('standard');
    expect(stat('fontRenderingMode="advanced"').field.renderingMode).toBe('advanced');
    expect(stat('fontRenderingMode="qualquer"').field.renderingMode).toBe('advanced');
    const custom = stat('fontRenderingMode="customThicknessSharpness" antiAliasThickness="-50" antiAliasSharpness="NaN"').field;
    expect(custom).toMatchObject({ renderingMode: 'customThicknessSharpness', antiAliasThickness: -50, antiAliasSharpness: 0 });
    expect(stat('orientation="vertical right to left"').field.orientation).toBe('verticalRightToLeft');
    expect(stat('orientation="vertical left to right"').field.orientation).toBe('verticalLeftToRight');
    expect(stat('', '<textRuns>' + run('A') + '</textRuns>').field.runs[0]).toMatchObject({ rotation: false });
  });

  it('o tipo vem do nome do elemento e as marcas são as do .fla', () => {
    expect(read('DOMDynamicText', '', '<textRuns>' + run('A') + '</textRuns>').rec.marks).toBe(0x0003);
    expect(read('DOMInputText', '', '<textRuns>' + run('A') + '</textRuns>').rec.marks).toBe(0x0001);
    expect(read('DOMDynamicText', '', '<textRuns>' + run('A') + '</textRuns>').e.textType).toBe('dynamic');
    expect(read('DOMInputText', '', '<textRuns>' + run('A') + '</textRuns>').e.textType).toBe('input');
  });
});

describe('trechos', () => {
  it('trecho: size 12,5, fillColor + alpha truncado (0,5 → 7f, 0,50196… → 7f, 1/255 → 01, 1,5 → 7e, −0,5 → 81), bold, italic, alinhamentos, letterSpacing, lineSpacing (negativo fica), margens, recuo, autoKern, sub e sobrescrito, rotation, url e target; ausentes = a tabela (lineSpacing 2, kerning)', () => {
    expect(runAttrs('face="ArialMT" size="12.5"').size).toBe(12.5);
    expect(runAttrs('size="1e300"').size).toBe(65535 / 20);
    expect([0.5, 0.501960784313725, 1 / 255, 1.5, -0.5, 1, 0.25].map((a) => xflRunColor('#FF0000', a))).toEqual(['#ff00007f', '#ff00007f', '#ff000001', '#ff00007e', '#ff000081', '#ff0000', '#ff00003f']);
    expect(xflRunColor('nada', 1)).toBe('#000000');
    expect(xflRunColor(undefined, 1)).toBe('#000000');
    expect(runAttrs('fillColor="#00ff7f" alpha="0.5"').fillColor).toBe('#00ff7f7f');
    expect(runAttrs('bold="true" italic="true"')).toMatchObject({ bold: true, italic: true });
    expect(['left', 'right', 'center', 'justify', 'xx'].map((a) => runAttrs(`alignment="${a}"`).alignment)).toEqual(['left', 'right', 'center', 'justify', 'left']);
    expect(runAttrs('letterSpacing="1.5" lineSpacing="-3" indent="7" leftMargin="4" rightMargin="5"')).toMatchObject({ letterSpacing: 1.5, lineSpacing: -3, indent: 7, leftMargin: 4, rightMargin: 5 });
    expect(runAttrs('autoKern="false"').autoKern).toBe(false);
    expect(runAttrs('characterPosition="superscript"').characterPosition).toBe('superscript');
    expect(runAttrs('characterPosition="subscript"').characterPosition).toBe('subscript');
    expect(runAttrs('rotation="true"').rotation).toBe(true);
    expect(runAttrs('url="http://x.y" target="_blank"')).toMatchObject({ url: 'http://x.y', target: '_blank' });
    expect(runAttrs('')).toMatchObject({
      face: '',
      postScript: '',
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
    });
  });

  it('a fonte: face = PostScript = o texto; as de dispositivo levam fontKind 1', () => {
    const { rec } = stat('', '<textRuns>' + run('A', 'face="Arial-BoldMT"') + run('B', 'face="_sans"') + run('C', 'face="Arial Black"') + '</textRuns>');
    expect(rec.runs.map((r) => [r.face, r.postScript, r.fontKind])).toEqual([
      ['Arial-BoldMT', 'Arial-BoldMT', 0x40000000],
      ['_sans', '_sans', 1],
      ['Arial Black', 'Arial Black', 0x40000000],
    ]);
  });
});

describe('edge cases do texto', () => {
  it('<characters> vazio = campo vazio; trecho vazio no meio some; sem textRuns = Times New Roman 12; \\r separa parágrafos; vários trechos com atributos diferentes; trecho sem textAttrs fora e o campo conta text', () => {
    const empty = stat('', '<textRuns>' + run('', 'face="Georgia" size="30"') + '</textRuns>');
    expect(empty.rec.marks).toBe(0x4000);
    expect(empty.rec.runs).toEqual([]);
    expect(empty.rec.emptyStyle).toMatchObject({ characters: '', face: 'Georgia', sizeTwips: 600 });
    expect(empty.field.runs).toHaveLength(1);
    expect(textOf(empty.field)).toBe('');

    const mid = stat('', '<textRuns>' + run('A') + run('') + run('B', 'face="Arial-BoldMT"') + '</textRuns>');
    expect(mid.rec.runs.map((r) => r.characters)).toEqual(['A', 'B']);

    const none = stat('', '');
    expect(none.rec.marks).toBe(0x4000);
    expect(none.rec.emptyStyle).toMatchObject({ face: 'Times New Roman', postScript: 'TimesNewRomanPSMT', sizeTwips: 240, color: '#000000', lineSpacing: 40, align: 0, autoKern: true });

    const lines = stat('', '<textRuns>' + run('Ghi&#xD;Jkl') + '</textRuns>');
    expect(lines.rec.runs[0]!.characters).toBe('Ghi\rJkl');
    expect(textOf(lines.field)).toBe('Ghi\rJkl');

    const missingAttrs = stat('', '<textRuns><DOMTextRun><characters>X</characters></DOMTextRun>' + run('Y') + '</textRuns>');
    expect(missingAttrs.rec.runs.map((r) => r.characters)).toEqual(['Y']);
    expect(missingAttrs.counts).toEqual({ text: 1 });
    const onlyMissing = stat('', '<textRuns><DOMTextRun><characters>X</characters></DOMTextRun></textRuns>');
    expect(onlyMissing.rec.marks).toBe(0x4000);
    expect(onlyMissing.counts).toEqual({ text: 1 });

    expect(stat('').e.length).toBe(3);
    expect(stat('', '<textRuns>' + run('Ab') + run('Cde') + '</textRuns>').e.length).toBe(2);
  });

  it('os atributos do campo ficam em todo trecho (orientação, bitmap, modo) e o texto em DOMGroup e em símbolo vem pelo mesmo xflElements', async () => {
    const { rec } = stat('fontRenderingMode="bitmap" orientation="vertical left to right"', '<textRuns>' + run('A') + run('B') + '</textRuns>');
    expect(rec.runs.every((r) => r.bitmapText && r.vertical && !r.rightToLeft)).toBe(true);
    const { xflElements } = await import('./elements');
    const t = tally();
    const items = { bitmapOf: () => 0, itemOf: () => 1 };
    const group = el('<elements><DOMGroup><members><DOMStaticText><textRuns>' + run('A') + '</textRuns></DOMStaticText></members></DOMGroup></elements>');
    const out = xflElements(group, t.count, items);
    expect(out[0]).toMatchObject({ kind: 'group' });
    expect((out[0] as unknown as { children: { kind: string }[] }).children[0]!.kind).toBe('text');
    expect(t.counts).toEqual({});
    // sem os itens da Library, o texto só conta
    const bare = tally();
    expect(xflElements(group, bare.count)[0]).toMatchObject({ kind: 'group', children: [] });
    expect(bare.counts).toEqual({ text: 1 });
    const tlf = tally();
    expect(xflElements(el('<elements><DOMTLFText/></elements>'), tlf.count, items)).toEqual([]);
    expect(tlf.counts).toEqual({ text: 1 });
  });
});

describe('Dynamic e Input', () => {
  const one = (tag: 'DOMDynamicText' | 'DOMInputText', attrs: string) => read(tag, attrs, '<textRuns>' + run('A') + '</textRuns>');

  it('Dynamic e Input: lineType single, multiline, multiline no wrap, password; border; renderAsHTML; scrollable; isSelectable false; name; variableName guardado; maxCharacters preso a 0..65535; acessibilidade', () => {
    expect(one('DOMDynamicText', '').field).toMatchObject({ lineType: 'singleLine', border: false, renderAsHTML: false, scrollable: false, selectable: true, name: '', variableName: '', maxCharacters: 0 });
    expect(one('DOMDynamicText', 'lineType="multiline"').field.lineType).toBe('multiline');
    expect(one('DOMInputText', 'lineType="multiline no wrap"').field.lineType).toBe('multilineNoWrap');
    expect(one('DOMInputText', 'lineType="password"').field.lineType).toBe('password');
    expect(one('DOMInputText', 'lineType="xx"').field.lineType).toBe('singleLine');
    expect(one('DOMDynamicText', 'border="true" renderAsHTML="true" scrollable="true"').field).toMatchObject({ border: true, renderAsHTML: true, scrollable: true });
    expect(one('DOMDynamicText', 'isSelectable="false"').field.selectable).toBe(false);
    expect(one('DOMInputText', 'isSelectable="false"').field.selectable).toBe(true);
    expect(one('DOMDynamicText', 'name="caixa" variableName="v"').field).toMatchObject({ name: 'caixa', variableName: 'v' });
    expect(one('DOMInputText', 'maxCharacters="-5"').field.maxCharacters).toBe(0);
    expect(one('DOMInputText', 'maxCharacters="1000000000"').field.maxCharacters).toBe(65535);
    expect(one('DOMInputText', 'maxCharacters="12"').field.maxCharacters).toBe(12);
    expect(one('DOMDynamicText', 'hasAccessibleData="true" accName="n" description="d" shortcut="s" tabIndex="3" silent="true"').field.accessibility).toEqual({ silent: true, name: 'n', description: 'd', shortcut: 's', tabIndex: '3' });
    expect(one('DOMDynamicText', 'hasAccessibleData="true"').field.accessibility).toEqual({ silent: false, name: '', description: '', shortcut: '', tabIndex: '' });
    expect(one('DOMDynamicText', 'accName="n"').field.accessibility).toBeUndefined();
  });

  it('o Dynamic que não cresce e o Input guardam a caixa gravada', () => {
    expect(one('DOMInputText', 'left="1" width="50" height="22"').rec.area).toEqual([20, 1020, 0, 440]);
  });
});

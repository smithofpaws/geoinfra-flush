// O tipo de fonte do trecho (0x40000000 ou 1) só vai e volta ao arquivo: não muda o desenho, a publicação nem o que o .fla e o .nfl guardam.
import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { createDocument, type Doc } from '../document';
import { importFla } from '../fla/import';
import { writeFla } from '../fla/write/writeFla';
import { parseDocument, serializeDocument } from '../nfl';
import { FACTORY_PUBLISH } from '../publish';
import { encodeSwf } from '../swfWriter';
import { drawModeOf, type TextField } from './field';
import { fakeEnvironmentOf, fakeFont, sampleField, sampleRun, textElement } from './fixtures';
import { resolveTexts } from './layout';
import { isSwfEditText } from './swfText';
import { withTrueFamilies } from './fonts';
import { forEachText } from './walk';

const times = fakeFont({ family: 'Times New Roman', advances: { 32: 250, 50: 500, 61: 560, 65: 720, 97: 440, 101: 440, 109: 780, 114: 330 } });
const symbol = fakeFont({ family: 'Symbol', symbol: true, familyClass: 0x0c03, serifStyle: 5, codePages: 0x80000000, advances: { 97: 630, 98: 550, 100: 500, 103: 410 } });
const arial = fakeFont({ family: 'Arial', advances: { 32: 280, 65: 670, 97: 560, 98: 560 } });
const env = fakeEnvironmentOf([times, symbol, arial]);

const run = (face: string, characters: string, fontKind: number) => sampleRun({ face, postScript: face, characters, fontKind, size: 25 });
const AREA = { minX: 0, minY: 0, maxX: 300, maxY: 40 };
const fields: TextField[] = [
  // Times + Symbol de tipo 1 + Times, como o original grava depois de escolher a família no Properties
  sampleField({ area: AREA, runs: [run('Times New Roman', 'Area = ', 0x40000000), run('Symbol', 'abgd', 1), run('Times New Roman', ' m2', 0x40000000)] }),
  // Dynamic com caracteres embutidos e o trecho em tipo 1
  sampleField({ textType: 'dynamic', selectable: true, embedRanges: [2], area: AREA, runs: [run('Arial', 'aab', 1)] }),
  // Static todo em _sans, com os dois tipos
  sampleField({ area: AREA, runs: [run('_sans', 'Aa', 0x40000000)] }),
  sampleField({ area: AREA, runs: [run('_sans', 'Aa', 1)] }),
];

const documentOf = (list: readonly TextField[]): Doc => {
  const doc = createDocument('tipo.fla');
  const t = doc.timelines[0]!;
  return { ...doc, timelines: [{ ...t, layers: t.layers.map((l, i) => (i === 0 ? { ...l, keyframes: [{ ...l.keyframes[0]!, elements: list.map((f) => textElement(f)) }] } : l)) }] };
};
const fieldsOf = (doc: Doc): TextField[] => {
  const out: TextField[] = [];
  forEachText(doc, (e) => out.push(e.text!));
  return out;
};
const publish = (doc: Doc): string => Buffer.from(encodeSwf(doc, { ...FACTORY_PUBLISH, script: 3, includeXmp: false }, deflateSync, undefined, env)).toString('hex');
/** O que se vê de cada trecho: o tipo gravado, o modo de desenho e se o campo sai como DefineEditText. */
const seen = (doc: Doc): string[] => fieldsOf(doc).flatMap((f, i) => f.runs.map((r) => `${i}|${r.face}|${r.fontKind}|${drawModeOf(f, r)}|${isSwfEditText(f)}`));

describe('o tipo de fonte do trecho', () => {
  const doc = resolveTexts(documentOf(fields), env);

  it('o tipo de fonte do trecho fica como veio ao gravar .fla e .nfl e reabrir, com o mesmo modo de desenho e o mesmo SWF', () => {
    const before = seen(doc);
    // o trecho de Symbol de tipo 1 desenha com o anti-alias do campo; o de _sans, de qualquer tipo, é de dispositivo
    expect(before).toEqual([
      '0|Times New Roman|1073741824|readability|false',
      '0|Symbol|1|readability|false',
      '0|Times New Roman|1073741824|readability|false',
      '1|Arial|1|readability|true',
      '2|_sans|1073741824|device|true',
      '3|_sans|1|device|true',
    ]);
    const fla = importFla(writeFla(doc), 'tipo.fla');
    expect(fla.ok).toBe(true);
    const nfl = parseDocument(serializeDocument(doc), 'tipo.nfl');
    expect(nfl.ok).toBe(true);
    if (!fla.ok || !nfl.ok) return;
    const bytes = publish(doc);
    for (const back of [fla.doc, nfl.doc]) {
      const reopened = resolveTexts(withTrueFamilies(back, env.catalog), env);
      expect(seen(reopened)).toEqual(before);
      expect(publish(reopened)).toBe(bytes);
    }
  });

  it('os dois tipos de um mesmo documento publicam o mesmo SWF e desenham igual', () => {
    const regrave = (fontKind: (face: string) => number): Doc =>
      resolveTexts(documentOf(fields.map((f) => ({ ...f, runs: f.runs.map((r) => ({ ...r, fontKind: fontKind(r.face) })) }))), env);
    const asOriginal = regrave(() => 1);
    const asScript = regrave(() => 0x40000000);
    expect(publish(asOriginal)).toBe(publish(asScript));
    expect(fieldsOf(asOriginal).flatMap((f) => f.runs.map((r) => drawModeOf(f, r)))).toEqual(fieldsOf(asScript).flatMap((f) => f.runs.map((r) => drawModeOf(f, r))));
  });
});

// Texto e filtros com valores hostis (escrita à mão ou estragada) nunca travam e só viram documento que passa no checkDocument e reabre do .nfl igual.
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { checkDocument } from '../checkDocument';
import { documentDifference } from '../documentDiff';
import { parseDocument, serializeDocument } from '../nfl';
import { importXflZip } from './import';
import { buildZip } from './zipFixture';

const deflate = (d: Uint8Array): Uint8Array => new Uint8Array(deflateRawSync(d));
const zipOf = (document: string): Uint8Array =>
  buildZip([{ name: 'mimetype', data: 'application/x-xfl', method: 0 }, { name: 'DOMDocument.xml', data: document }], { deflate });
const doc = (elements: string): string =>
  `<DOMDocument xmlns="http://ns.adobe.com/xfl/2008/" width="400" height="300"><timelines><DOMTimeline name="Scene 1"><layers><DOMLayer name="L"><frames><DOMFrame index="0"><elements>${elements}</elements></DOMFrame></frames></DOMLayer></layers></DOMTimeline></timelines></DOMDocument>`;
const run = (attrs: string, characters = 'Abc') => `<DOMTextRun><characters>${characters}</characters><textAttrs><DOMTextAttrs ${attrs}/></textAttrs></DOMTextRun>`;

function opens(elements: string) {
  const r = importXflZip(zipOf(doc(elements)), 'x.xfl');
  if (!r.ok) throw new Error(`não abriu: ${JSON.stringify(r.error)}`);
  expect(checkDocument(r.doc)).toEqual([]);
  const reopened = parseDocument(serializeDocument(r.doc), r.doc.name);
  expect(reopened.ok).toBe(true);
  if (reopened.ok) expect(documentDifference(reopened.doc, r.doc, 'exact')).toBeNull();
  return r;
}

describe('texto hostil', () => {
  it('size 1e300, NaN, letterSpacing 99999, maxCharacters −5 e 1e9, left Infinity: abre, passa no checkDocument e reabre do .nfl igual', () => {
    const r = opens(
      `<DOMStaticText left="Infinity" top="NaN" width="1e300" height="-1e300"><matrix><Matrix a="1e300" tx="1e300" ty="-1e300"/></matrix><textRuns>${run('size="1e300" letterSpacing="99999" lineSpacing="NaN" indent="-99999" alpha="1e300" fillColor="zzz"')}</textRuns></DOMStaticText>` +
        `<DOMInputText maxCharacters="-5" width="100" height="20"><textRuns>${run('size="NaN" face="ArialMT"')}</textRuns></DOMInputText>` +
        `<DOMDynamicText maxCharacters="1000000000" lineType="multiline" fontRenderingMode="customThicknessSharpness" antiAliasThickness="1e300" antiAliasSharpness="-1e300" width="100" height="20"><textRuns>${run('size="12"')}</textRuns></DOMDynamicText>`,
    );
    const texts = r.doc.timelines[0]!.layers[0]!.keyframes[0]!.elements.filter((e) => e.text);
    expect(texts).toHaveLength(3);
    expect(texts[1]!.text!.maxCharacters).toBe(0);
    expect(texts[2]!.text!.maxCharacters).toBe(65535);
  });

  it('filtros hostis no campo e na instância: fora da faixa volta ao padrão e o documento passa', () => {
    const filters = '<filters><DropShadowFilter blurX="1e300" blurY="-1e300" strength="NaN" angle="Infinity" distance="1e30"/><AdjustColorFilter brightness="1e300" hue="-1e300"/><GradientGlowFilter><GradientEntry ratio="1e300"/></GradientGlowFilter></filters>';
    opens(`<DOMStaticText width="10" height="10"><textRuns>${run('face="ArialMT"')}</textRuns>${filters}</DOMStaticText>`);
  });

  it('texto vazio, sem trecho e com trecho sem atributos abre', () => {
    opens('<DOMStaticText/><DOMDynamicText width="5" height="5"><textRuns/></DOMDynamicText><DOMInputText><textRuns><DOMTextRun><characters>x</characters></DOMTextRun></textRuns></DOMInputText>');
  });
});

// A comparação de SWF passa a contar a marca de cache (cacheAsBitmap).
import { deflateSync, inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { Doc } from './document';
import { FACTORY_PUBLISH } from './publish';
import { readSwf } from './swfRead';
import { swfFrameDifferences, type SwfTolerance } from './swfCompare';
import { encodeSwf } from './swfWriter';
import { buildSymbolScene } from './symbolScenario';

const TOL: SwfTolerance = { twips: 0, abcd: 0, edges: 'exact' };
const inflate = (d: Uint8Array): Uint8Array => new Uint8Array(inflateSync(d));
const deflate = (d: Uint8Array): Uint8Array => new Uint8Array(deflateSync(d));
const scene = (cache: boolean): Doc => {
  const doc = buildSymbolScene([['rect', [10, 10, 60, 60], '#ff0000', null], ['selectall'], ['symbol', 'movieClip', '', 'top left'], ['deselect']]).doc;
  const key = doc.timelines[0]!.layers[0]!.keyframes[0]!;
  key.elements = key.elements.map((e) => ({ ...e, instance: cache ? { ...e.instance!, cacheAsBitmap: true as const } : e.instance }));
  return doc;
};
const swfOf = (cache: boolean) => readSwf(encodeSwf(scene(cache), FACTORY_PUBLISH, deflate), inflate);

describe('swfFrameDifferences e a marca de cache', () => {
  it('swfFrameDifferences aponta cache diferente', () => {
    const [on, off] = [swfOf(true), swfOf(false)];
    expect(swfFrameDifferences(on, off, 0, TOL)).toEqual(expect.arrayContaining([expect.stringContaining('cache true contra false')]));
    expect(swfFrameDifferences(on, on, 0, TOL)).toEqual([]);
    expect(swfFrameDifferences(off, off, 0, TOL)).toEqual([]);
  });
});

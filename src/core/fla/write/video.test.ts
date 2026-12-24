// O vídeo embutido no Save As: o gravador leva o item (a stream como veio) e a instância (matriz, caixa, nome), e o leitor os devolve iguais, no palco e dentro de grupo;
// o item de cabeçalho ilegível não é gravado e o aviso do Save o conta.
import { describe, expect, it } from 'vitest';
import { translation } from '../../affine';
import type { Doc, FrameElement, VideoItem } from '../../document';
import { syntheticVideoStream, videoAt, videoDoc, videoItem } from '../../embeddedVideoScenario';
import { emptyShape } from '../../shape';
import { importFla } from '../import';
import { flaSaveOmissions } from './fromDocument';
import { flaResaveDifference } from './precision';
import { writeFla } from './writeFla';

const reread = (bytes: Uint8Array): Doc => {
  const r = importFla(bytes, 'x.fla');
  if (!r.ok) throw new Error(r.error.message);
  return r.doc;
};
const videosOf = (doc: Doc): VideoItem[] => (doc.media ?? []).filter((m): m is VideoItem => m.kind === 'video');
const elementsOf = (doc: Doc): FrameElement[] => doc.timelines[0]!.layers[0]!.keyframes[0]!.elements;

describe('vídeo embutido gravado no .fla', () => {
  const item = videoItem('media-1', 'clip.flv', syntheticVideoStream(160, 120, 5, 2, 12, 64));

  it('o item e a instância no palco voltam iguais, com a stream byte a byte', () => {
    const doc = videoDoc([item], [videoAt(item, translation(40, 30), 'tela')]);
    expect(flaSaveOmissions(doc).counts).toEqual({});
    const back = reread(writeFla(doc));
    expect(videosOf(back)).toHaveLength(1);
    expect(videosOf(back)[0]!.name).toBe('clip.flv');
    expect(Array.from(videosOf(back)[0]!.stream)).toEqual(Array.from(item.stream));
    const el = elementsOf(back)[0]!;
    expect(el.video).toMatchObject({ width: 160, height: 120, name: 'tela' });
    expect(el.matrix).toMatchObject({ tx: 40, ty: 30 });
    expect(flaResaveDifference(doc, { ...back, name: doc.name }, flaSaveOmissions(doc))).toBeNull();
  });

  it('a instância dentro de um grupo volta dentro do grupo', () => {
    const inner = videoAt(item, translation(10, 10));
    const group: FrameElement = { kind: 'group', shape: emptyShape(), elements: [inner] };
    const doc = videoDoc([item], [group]);
    const back = reread(writeFla(doc));
    const g = elementsOf(back)[0]!;
    expect(g.video).toBeUndefined();
    expect(g.elements[0]!.video).toMatchObject({ width: 160, height: 120 });
    expect(Array.from(videosOf(back)[0]!.stream)).toEqual(Array.from(item.stream));
  });

  it('o item de cabeçalho ilegível não é gravado e o aviso do Save o conta', () => {
    const broken = videoItem('media-2', 'quebrado.flv', new Uint8Array([3, 2, 0, 0, 0]));
    const doc = videoDoc([item, broken], [videoAt(item)]);
    expect(flaSaveOmissions(doc).counts).toMatchObject({ unreadableVideo: 1 });
    const back = reread(writeFla(doc));
    expect(videosOf(back).map((m) => m.name)).toEqual(['clip.flv']);
  });
});

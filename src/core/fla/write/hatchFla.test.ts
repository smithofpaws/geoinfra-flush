// O .fla de um documento com hachura: as hachuras viram formas na gravação (o arquivo não tem hachura) e o arquivo reabre com a mesma tinta.
import { describe, expect, it } from 'vitest';
import { IDENTITY } from '../../affine';
import { createDocument, type Doc } from '../../document';
import { HATCH_PRESETS } from '../../hatch';
import { convertHatchDocument } from '../../hatchConvert';
import { hatchFill, mergeShapes, rectangleShape, summarizeShape, emptyShape, type Shape } from '../../shape';
import { importFla } from '../import';
import { flaTreeFromDocument } from './fromDocument';
import { writeFla } from './writeFla';

/** As oito prontas em retângulos de 64 × 32, quatro por linha, mais uma Grid girada 30 graus. */
function oito(): Doc {
  let shape: Shape = emptyShape();
  HATCH_PRESETS.forEach((preset, i) => {
    const [x, y] = [20 + (i % 4) * 80, 20 + Math.floor(i / 4) * 50];
    shape = mergeShapes(shape, rectangleShape({ left: x, top: y, right: x + 64, bottom: y + 32 }, hatchFill({ source: { preset }, matrix: IDENTITY, color: '#cc0000' }), null));
  });
  const base = createDocument('oito');
  const layer = base.timelines[0]!.layers[0]!;
  return { ...base, timelines: [{ ...base.timelines[0]!, layers: [{ ...layer, keyframes: [{ ...layer.keyframes[0]!, shape }] }] }] };
}

describe('o .fla com hachura', () => {
  it('o .fla de um documento com hachura reabre com as formas da conversão, sem hachura', () => {
    const doc = oito();
    const bytes = writeFla(doc);
    const reopened = importFla(bytes, 'oito.fla');
    if (!reopened.ok) throw new Error('o .fla gravado não reabriu');
    const shapeOf = (d: Doc): Shape => d.timelines[0]!.layers[0]!.keyframes[0]!.shape;
    const reopenedShape = shapeOf(reopened.doc);
    // Nenhuma hachura, nenhuma amostra transparente: só as formas.
    expect(reopenedShape.edges.some((e) => e.left?.hatch || e.right?.hatch || e.left?.color === '#00000000' || e.right?.color === '#00000000')).toBe(false);
    // As mesmas regiões e a mesma área por cor que a conversão.
    const converted = summarizeShape(shapeOf(convertHatchDocument(doc).doc));
    const back = summarizeShape(reopenedShape);
    expect(Object.keys(back.fills)).toEqual(Object.keys(converted.fills));
    for (const color of Object.keys(converted.fills)) {
      expect(back.fills[color]!.regions, color).toBe(converted.fills[color]!.regions);
      expect(back.fills[color]!.area, color).toBeCloseTo(converted.fills[color]!.area, 3);
    }
    expect(converted.fills['#cc0000']!.regions).toBeGreaterThan(8);
  });

  it('o relatório da conversão sai junto da árvore, e o documento sem hachura grava o que gravava', () => {
    const { hatch, omissions } = flaTreeFromDocument(oito());
    expect(hatch).toEqual({ converted: 8, tweens: 0, dense: 0 });
    expect(omissions.counts).toEqual({ hatchFill: 8 });
    const clean = createDocument('limpo');
    expect(flaTreeFromDocument(clean).hatch).toEqual({ converted: 0, tweens: 0, dense: 0 });
    expect(flaTreeFromDocument(clean).omissions).toEqual({ counts: {}, settings: [] });
  });
});

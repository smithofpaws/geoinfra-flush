// O palco desenha os bitmaps pelo mapa do documento na tela: trocar os itens por outros já decodificados (Cancel depois de um Stage
// Preview, Desfazer) precisa avisar quem desenha, porque nenhuma decodificação vai terminar para fazer isso.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { deflateSync } from 'node:zlib';
import { createDocument, type BitmapItem, type Doc } from '../core/document';
import { bitmapTick, ensureBitmaps } from './bitmapStore';

vi.mock('./canvasFactory', () => ({ newCanvas: (width: number, height: number) => ({ width, height }), context2d: () => ({ putImageData: () => {} }) }));

const item = (): BitmapItem => ({
  kind: 'bitmap', id: 'm1', name: 'a.png', width: 1, height: 1, compression: 'lossless',
  data: { format: 'lossless', hasAlpha: false, zlib: new Uint8Array(deflateSync(new Uint8Array([255, 1, 2, 3]))) },
});
const docWith = (m: BitmapItem): Doc => ({ ...createDocument(), media: [m] });

describe('os bitmaps do documento na tela', () => {
  beforeAll(() => {
    vi.stubGlobal('ImageData', class {});
  });
  afterAll(() => {
    vi.unstubAllGlobals();
  });

  it('voltar a um item já decodificado avisa quem desenha; o mesmo documento de novo, não', async () => {
    const first = docWith(item());
    const second = docWith(item());
    await ensureBitmaps(first, true);
    await ensureBitmaps(second, true);
    const before = bitmapTick();
    await ensureBitmaps(first, true);
    expect(bitmapTick()).toBe(before + 1);
    await ensureBitmaps(first, true);
    expect(bitmapTick()).toBe(before + 1);
  });

  it('decodificar um documento que não está na tela não redesenha nada ao trocar de itens', async () => {
    const first = docWith(item());
    const second = docWith(item());
    await ensureBitmaps(first);
    await ensureBitmaps(second);
    const before = bitmapTick();
    await ensureBitmaps(first);
    expect(bitmapTick()).toBe(before);
  });
});

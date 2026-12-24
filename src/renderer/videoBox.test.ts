// A caixa do vídeo embutido: só no palco (autoria), com o miolo e a borda de 1 px de tela em qualquer zoom. Contexto falso, sem DOM.
import { describe, expect, it } from 'vitest';
import { translation } from '../core/affine';
import { syntheticVideoStream, videoAt, videoItem } from '../core/embeddedVideoScenario';
import { drawElements, drawVideoBox, withTextAuthoring } from './contentDraw';

/** O que o desenho fez, na ordem: caminhos, preenchimentos e traços com a largura de linha do momento. */
function recorder() {
  const calls: string[] = [];
  const state = { fillStyle: '', strokeStyle: '', lineWidth: 0 };
  const ctx = new Proxy(state, {
    get(target, key: string) {
      if (key in target) return (target as Record<string, unknown>)[key];
      if (key === 'getTransform') return () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 });
      return (...args: unknown[]) => {
        calls.push(`${key}${args.length > 0 && ['moveTo', 'lineTo'].includes(key) ? `(${args.join(',')})` : ''}${key === 'stroke' ? `@${target.lineWidth}:${target.strokeStyle}` : ''}${key === 'fill' ? `:${target.fillStyle}` : ''}`);
      };
    },
    set(target, key: string, value) {
      (target as Record<string, unknown>)[key] = value;
      return true;
    },
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
}

const element = videoAt(videoItem('media-1', 'a.flv', syntheticVideoStream(40, 20)), translation(10, 5));

describe('caixa do vídeo embutido no palco', () => {
  it('a caixa do vídeo pinta o retângulo e a borda de 1 px de tela em qualquer zoom', () => {
    for (const zoom of [1, 2, 8]) {
      const { ctx, calls } = recorder();
      const pixel = 1 / zoom;
      withTextAuthoring(() => drawElements(ctx, [element], pixel));
      expect(calls.filter((c) => c.startsWith('moveTo') || c.startsWith('lineTo')).slice(0, 4), `zoom ${zoom}`).toEqual(['moveTo(10,5)', 'lineTo(50,5)', 'lineTo(50,25)', 'lineTo(10,25)']);
      expect(calls.some((c) => c.startsWith('fill:'))).toBe(true);
      // A borda é de 1 pixel de tela: a largura de linha é o pixel do zoom.
      expect(calls.filter((c) => c.startsWith('stroke')).map((c) => c.split('@')[1]!.split(':')[0])).toEqual([String(pixel)]);
    }
  });

  it('fora do palco (exportação, Library, raster) a caixa do vídeo não pinta nada', () => {
    const { ctx, calls } = recorder();
    drawElements(ctx, [element], 1);
    expect(calls).toEqual([]);
  });

  it('drawVideoBox ignora o que não é vídeo', () => {
    const { ctx, calls } = recorder();
    drawVideoBox(ctx, { kind: 'group', shape: { edges: [] }, elements: [] }, 1);
    expect(calls).toEqual([]);
  });
});

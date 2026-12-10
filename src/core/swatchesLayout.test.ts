import { describe, expect, it } from 'vitest';
import { SWATCHES_GRADIENT_INNER_DEFAULT, SWATCHES_GRADIENT_INNER_MIN, SWATCHES_ROW, draggedGradientInner, swatchesPanes } from './swatchesLayout';
import { DEFAULT_WORKSPACE_STORE, serializeWorkspaceFile } from './workspaces';
import { DEFAULT_WORKSPACE_LAYOUT } from './workspaceLayout';

describe('swatchesLayout', () => {
  it('as caixas do padrão batem com o CSS de hoje (cores até 208, faixa em 208, gradientes de 213 com 27 por fora)', () => {
    expect(swatchesPanes(254, SWATCHES_GRADIENT_INNER_DEFAULT)).toEqual({ solidTop: 1, solidHeight: 207, bandTop: 208, gradientsTop: 213, gradientsHeight: 27 });
  });

  it('o arraste passa para linhas inteiras de 12 e respeita os dois limites', () => {
    expect(SWATCHES_ROW).toBe(12);
    expect(swatchesPanes(254, draggedGradientInner(254, 100)).bandTop % SWATCHES_ROW).toBe(1);
    expect(swatchesPanes(254, draggedGradientInner(254, 0)).bandTop).toBe(13);
    expect(draggedGradientInner(254, 9999)).toBe(SWATCHES_GRADIENT_INNER_MIN);
  });

  it('painel baixo demais: as cores ficam com 1 linha e os gradientes encolhem', () => {
    const p = swatchesPanes(50, SWATCHES_GRADIENT_INNER_DEFAULT);
    expect(p.bandTop).toBe(13);
    expect(p.solidHeight).toBe(12);
    expect(p.gradientsTop + p.gradientsHeight).toBe(50 - 14);
    expect(swatchesPanes(20, 25).gradientsHeight).toBe(0);
  });

  it('a divisória não entra no layout gravado (o WorkspaceLayout não tem campo dela; serializeWorkspaceFile não muda com o arraste)', () => {
    // A divisória é estado da sessão: nenhuma chave do layout padrão nem do arquivo gravado a menciona.
    expect(JSON.stringify(DEFAULT_WORKSPACE_LAYOUT)).not.toMatch(/divider|gradientInner|bandTop/i);
    expect(serializeWorkspaceFile({ store: DEFAULT_WORKSPACE_STORE, layout: DEFAULT_WORKSPACE_LAYOUT })).not.toMatch(/divider|gradientInner|bandTop/i);
  });
});

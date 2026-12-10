// A parte do tema que o renderer faz sem DOM de verdade (applyUiTheme recebe a raiz). O hook useUiTheme e o repinte do canvas são conferidos pelos roteiros
import { describe, expect, it } from 'vitest';
import { applyUiTheme } from './themeActions';

describe('themeActions', () => {
  it('applyUiTheme põe data-theme na raiz', () => {
    const root = { dataset: {} as DOMStringMap };
    applyUiTheme('light', root);
    expect(root.dataset.theme).toBe('light');
    applyUiTheme('dark', root);
    expect(root.dataset.theme).toBe('dark');
    // só o atributo muda: nada mais na raiz
    expect(Object.keys(root.dataset)).toEqual(['theme']);
  });
});

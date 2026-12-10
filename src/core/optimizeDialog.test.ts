import { describe, expect, it } from 'vitest';
import { ADV_STRENGTH_RANGE } from './advancedDialog';
import {
  FACTORY_OPTIMIZE_MEMORY,
  NO_OPTIMIZE_PREVIEW,
  confirmOptimizePreview,
  openOptimizeDialog,
  optimizeStrength,
  optimizeTotalsMessage,
  parseOptimizePrefs,
  reductionPercent,
  rememberOptimize,
  serializeOptimizePrefs,
} from './optimizeDialog';

const withStrength = (text: string) => ({ ...openOptimizeDialog(FACTORY_OPTIMIZE_MEMORY), strength: { text, value: Number(text) } });

describe('optimizeDialog: memória e força', () => {
  it('FACTORY_OPTIMIZE_MEMORY marcadas; parseOptimizePrefs: null, texto inválido e versão desconhecida dão a fábrica; optimizeStrength trunca e prende (12.5 → 12); rememberOptimize não guarda a força', () => {
    expect(FACTORY_OPTIMIZE_MEMORY).toEqual({ totals: true, preview: true });
    expect(parseOptimizePrefs(null)).toEqual(FACTORY_OPTIMIZE_MEMORY);
    expect(parseOptimizePrefs('')).toEqual(FACTORY_OPTIMIZE_MEMORY);
    expect(parseOptimizePrefs('não é json')).toEqual(FACTORY_OPTIMIZE_MEMORY);
    expect(parseOptimizePrefs('{"version":2,"totals":false,"preview":false}')).toEqual(FACTORY_OPTIMIZE_MEMORY);
    expect(parseOptimizePrefs('{"version":1,"totals":"sim","preview":false}')).toEqual(FACTORY_OPTIMIZE_MEMORY);
    expect(parseOptimizePrefs('{"version":1,"totals":false,"preview":false}')).toEqual({ totals: false, preview: false });
    expect(parseOptimizePrefs(serializeOptimizePrefs({ totals: false, preview: true }))).toEqual({ totals: false, preview: true });
    expect(JSON.parse(serializeOptimizePrefs({ totals: true, preview: false }))).toEqual({ version: 1, totals: true, preview: false });

    expect(optimizeStrength(withStrength('12.5'))).toBe(12);
    expect(optimizeStrength(withStrength('0.9'))).toBe(0);
    expect(optimizeStrength(withStrength('100'))).toBe(100);
    expect(optimizeStrength({ ...withStrength('50'), strength: { text: '500', value: 500 } })).toBe(100);
    expect(optimizeStrength({ ...withStrength('50'), strength: { text: '-3', value: -3 } })).toBe(0);

    const edited = { ...withStrength('42'), totals: false };
    expect(rememberOptimize(edited)).toEqual({ totals: false, preview: true });
    expect(openOptimizeDialog({ totals: false, preview: true }).strength).toEqual({ text: '0', value: 0 });
  });

  it('a faixa do campo é a do Advanced Smooth (0 a 100)', () => {
    expect(ADV_STRENGTH_RANGE.max).toBe(100);
  });
});

describe('optimizeDialog: Preview', () => {
  it('confirmOptimizePreview: força >= 1 roda; 0 e 0.5 mostram o original e mantêm lastRun; Preview desligado idem; decimal roda com a parte inteira', () => {
    expect(NO_OPTIMIZE_PREVIEW).toEqual({ shown: null, lastRun: null });
    const p100 = confirmOptimizePreview(NO_OPTIMIZE_PREVIEW, withStrength('100'));
    expect(p100).toEqual({ shown: 100, lastRun: 100 });
    expect(confirmOptimizePreview(p100, withStrength('0'))).toEqual({ shown: null, lastRun: 100 });
    expect(confirmOptimizePreview(p100, withStrength('0.5'))).toEqual({ shown: null, lastRun: 100 });
    expect(confirmOptimizePreview(p100, { ...withStrength('100'), preview: false })).toEqual({ shown: null, lastRun: 100 });
    expect(confirmOptimizePreview(NO_OPTIMIZE_PREVIEW, withStrength('12.7'))).toEqual({ shown: 12, lastRun: 12 });
    expect(confirmOptimizePreview(NO_OPTIMIZE_PREVIEW, withStrength('0'))).toEqual(NO_OPTIMIZE_PREVIEW);
  });
});

describe('optimizeDialog: mensagem de totais', () => {
  it('reductionPercent é a parte inteira de 100·(N−M)/N (0 com N = 0) e a mensagem tem as três frases em parágrafos', () => {
    expect(reductionPercent({ original: 8, optimized: 5 })).toBe(37);
    expect(reductionPercent({ original: 138, optimized: 58 })).toBe(57);
    expect(reductionPercent({ original: 18, optimized: 11 })).toBe(38);
    expect(reductionPercent({ original: 4, optimized: 4 })).toBe(0);
    expect(reductionPercent({ original: 100, optimized: 0 })).toBe(100);
    expect(reductionPercent({ original: 0, optimized: 0 })).toBe(0);
    expect(optimizeTotalsMessage({ original: 100, optimized: 36 })).toBe(
      'Curves before: 100.\n\nCurves after: 36.\n\nReduction: 64%.',
    );
  });
});

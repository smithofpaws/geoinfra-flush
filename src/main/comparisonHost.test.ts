import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { COMPARISON_API, COMPARISON_FILE, COMPARISON_VARS, comparisonMode, comparisonModuleProblem, comparisonUnavailable, loadComparison, type ComparisonMode } from './comparisonHost';

const tmp = mkdtempSync(join(tmpdir(), 'comparison-host-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const file = join(tmp, COMPARISON_FILE);
const compare: ComparisonMode = { kind: 'compare', dir: 'x' };
const ok = { api: COMPARISON_API, runCompare: () => 0, runLayout: () => 0, runSwfCheck: () => 0 };

describe('comparisonMode', () => {
  it('comparisonMode: FLUSH_SWF_CHECK, depois FLUSH_LAYOUT, depois FLUSH_COMPARE; vazio conta como ausente; phase e only vazios viram undefined; FLUSH_SCREENSHOT, FLUSH_ACTIONS e FLUSH_PROBE sozinhos dão null', () => {
    expect(comparisonMode({ FLUSH_SWF_CHECK: 'a', FLUSH_LAYOUT: 'b', FLUSH_COMPARE: 'c', FLUSH_SWF_PHASE: 'build' })).toEqual({ kind: 'swf-check', dir: 'a', phase: 'build' });
    expect(comparisonMode({ FLUSH_SWF_CHECK: 'a' })).toEqual({ kind: 'swf-check', dir: 'a', phase: undefined });
    expect(comparisonMode({ FLUSH_SWF_CHECK: 'a', FLUSH_SWF_PHASE: '' })).toEqual({ kind: 'swf-check', dir: 'a', phase: undefined });
    expect(comparisonMode({ FLUSH_LAYOUT: 'b', FLUSH_COMPARE: 'c', FLUSH_LAYOUT_ONLY: 'p' })).toEqual({ kind: 'layout', dir: 'b', only: 'p' });
    expect(comparisonMode({ FLUSH_LAYOUT: 'b', FLUSH_LAYOUT_ONLY: '' })).toEqual({ kind: 'layout', dir: 'b', only: undefined });
    expect(comparisonMode({ FLUSH_COMPARE: 'c' })).toEqual({ kind: 'compare', dir: 'c' });
    expect(comparisonMode({ FLUSH_SWF_CHECK: '', FLUSH_LAYOUT: '', FLUSH_COMPARE: 'c' })).toEqual({ kind: 'compare', dir: 'c' });
    expect(comparisonMode({ FLUSH_SWF_CHECK: '', FLUSH_LAYOUT: '', FLUSH_COMPARE: '' })).toBeNull();
    expect(comparisonMode({ FLUSH_SCREENSHOT: 'a.png', FLUSH_ACTIONS: 'x', FLUSH_PROBE: 'p' })).toBeNull();
    expect(comparisonMode({})).toBeNull();
  });
});

describe('comparisonUnavailable', () => {
  it('comparisonUnavailable começa pelo modo e cita a variável, o porquê e comparison.js, numa linha', () => {
    for (const mode of [{ kind: 'swf-check', dir: 'd', phase: undefined }, { kind: 'layout', dir: 'd', only: undefined }, compare] as const) {
      const text = comparisonUnavailable(mode, 'falta o arquivo');
      expect(text.startsWith(`${mode.kind}: `)).toBe(true);
      expect(text).toContain('falta o arquivo');
      expect(text).toContain(COMPARISON_VARS[mode.kind]);
      expect(text).toContain('comparison.js');
      expect(text).not.toContain('\n');
    }
  });
});

describe('comparisonModuleProblem', () => {
  it('comparisonModuleProblem: aceita o módulo certo e diz o porquê dos outros', () => {
    expect(comparisonModuleProblem(ok)).toBeNull();
    expect(comparisonModuleProblem(undefined)).toMatch(/objeto/);
    expect(comparisonModuleProblem(null)).toMatch(/objeto/);
    expect(comparisonModuleProblem('x')).toMatch(/objeto/);
    const wrongApi = comparisonModuleProblem({ ...ok, api: 99 })!;
    expect(wrongApi).toContain('99');
    expect(wrongApi).toContain(String(COMPARISON_API));
    expect(comparisonModuleProblem({ ...ok, runLayout: 1 })).toContain('runLayout');
    expect(comparisonModuleProblem({ ...ok, runSwfCheck: undefined })).toContain('runSwfCheck');
    expect(comparisonModuleProblem({ ...ok, runCompare: 'x' })).toContain('runCompare');
  });
});

describe('loadComparison', () => {
  it('loadComparison: arquivo que falta devolve a frase sem chamar o importer; import que rejeita, default que não é objeto, api diferente e função faltando devolvem a frase com o porquê; um .mjs temporário com o export default certo devolve o módulo (import de verdade)', async () => {
    let calls = 0;
    const spy = async (): Promise<unknown> => {
      calls++;
      return { default: ok };
    };
    const missing = await loadComparison(join(tmp, 'nao-existe.js'), compare, spy);
    expect(missing).toBe(comparisonUnavailable(compare, 'falta o arquivo'));
    expect(calls).toBe(0);

    writeFileSync(file, 'export default {};\n');
    const rejects = await loadComparison(file, compare, async () => Promise.reject(new Error('quebrou')));
    expect(rejects).toBe(comparisonUnavailable(compare, 'o import falhou: quebrou'));
    for (const bad of [{ default: 5 }, { default: { ...ok, api: 7 } }, { default: { ...ok, runLayout: null } }, {}]) {
      const text = await loadComparison(file, compare, async () => bad);
      expect(typeof text).toBe('string');
      expect(text).toContain('comparison.js');
    }
    expect(await loadComparison(file, compare, async () => ({ default: ok }))).toBe(ok);

    writeFileSync(file.replace(/\.js$/, '.mjs'), `export default { api: ${COMPARISON_API}, runCompare: async () => 0, runLayout: async () => 0, runSwfCheck: async () => 0 };\n`);
    const real = await loadComparison(file.replace(/\.js$/, '.mjs'), compare);
    expect(typeof real).toBe('object');
    expect((real as { api: number }).api).toBe(COMPARISON_API);
  });
});

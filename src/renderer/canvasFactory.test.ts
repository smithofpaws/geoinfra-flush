import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { context2d, newCanvas, readsFrequently } from './canvasFactory';

// O desenho que o Worker de exportação roda não tem `document`; toda tela à parte nasce por newCanvas. Precedente: src/main/writeScan.test.ts.
const stripComments = (source: string): string => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');

/** As telas criadas direto pelo `document` que aparecem no código (depois de tirar os comentários). */
function documentCanvases(source: string): string[] {
  return [...stripComments(source).matchAll(/document\s*\.\s*createElement\(\s*['"`]canvas['"`]\s*\)/g)].map((m) => m[0]);
}

/** Os módulos relativos que `source` importa (import estático, `export … from` e import() dinâmico). */
function localImports(source: string): string[] {
  const code = stripComments(source);
  return [...code.matchAll(/(?:from\s*|import\s*\(\s*)['"](\.\/[^'"?]+)(?:\?[^'"]*)?['"]/g)].map((m) => m[1]!);
}

/** O fecho das importações locais de src/renderer a partir de `entries` (só os arquivos que existem). */
function closure(entries: readonly string[]): string[] {
  const seen = new Set<string>();
  const queue = [...entries];
  while (queue.length > 0) {
    const name = queue.pop()!;
    const file = ['.ts', '.tsx'].map((ext) => join(import.meta.dirname, name.replace(/^\.\//, '') + ext)).find(existsSync) ?? (existsSync(join(import.meta.dirname, name)) ? join(import.meta.dirname, name) : null);
    if (!file || seen.has(file)) continue;
    seen.add(file);
    for (const next of localImports(readFileSync(file, 'utf8'))) queue.push(next);
  }
  return [...seen];
}

describe('varredura do desenho do Worker', () => {
  it('nenhum módulo do desenho do Worker usa document.createElement(\'canvas\')', () => {
    const modules = closure(['./exportImage', './exportWorker']);
    // O desenho do palco inteiro está no fecho: se um deles sair da lista, a varredura deixou de cobrir o que o Worker importa.
    // O desenho do conteúdo saiu do drawShape (que ficou com os auxílios de autoria, fora do Worker) para o contentDraw, e os estados de fontes e bitmaps para o fontStore e o bitmapStore.
    for (const name of ['contentDraw', 'framePaint', 'maskPaint', 'filterPaint', 'gradientPaint', 'bitmapStore', 'videoStore', 'fontStore', 'bitmapCache', 'fontCache', 'exportImage']) {
      expect(modules.some((m) => /[\\/]/.test(m) && m.replace(/\\/g, '/').endsWith(`/${name}.ts`)), name).toBe(true);
    }
    const achados: string[] = [];
    // O canvasFactory é o único lugar que chama o document (e só quando ele existe).
    for (const file of modules.filter((f) => !/canvasFactory.ts$/.test(f))) for (const hit of documentCanvases(readFileSync(file, 'utf8'))) achados.push(`${file.replace(/\\/g, '/').split('/renderer/')[1]}: ${hit}`);
    expect(achados).toEqual([]);
  });

  it('o varredor acha as duas aspas e o espaço e ignora comentários', () => {
    expect(documentCanvases(`const a = document.createElement('canvas');`)).toHaveLength(1);
    expect(documentCanvases(`const a = document.createElement("canvas");`)).toHaveLength(1);
    expect(documentCanvases(`const a = Object.assign(document . createElement( 'canvas' ), { width });`)).toHaveLength(1);
    expect(documentCanvases(`// document.createElement('canvas')\n/* document.createElement('canvas') */ const b = 1;`)).toEqual([]);
    expect(documentCanvases(`const a = document.createElement('div');`)).toEqual([]);
    expect(localImports(`import { a } from './drawShape';\nexport { b } from './x';\nconst c = await import('./exportWorker.ts?worker&inline');\nimport { d } from '../core/x';`)).toEqual(['./drawShape', './x', './exportWorker.ts']);
  });
});

describe('newCanvas e context2d', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('na janela (com document) é o elemento canvas do tamanho pedido; sem tamanho, o 300 × 150 do HTML', () => {
    const made: { width: number; height: number }[] = [];
    vi.stubGlobal('document', { createElement: (tag: string) => (made.push({ width: 300, height: 150 }), { tag, ...made.at(-1)! }) });
    const c = newCanvas(30, 20) as unknown as { tag: string; width: number; height: number };
    expect(c).toMatchObject({ tag: 'canvas', width: 30, height: 20 });
    expect(newCanvas() as unknown as { width: number; height: number }).toMatchObject({ width: 300, height: 150 });
  });

  it('no Worker (sem document) é um OffscreenCanvas do tamanho pedido', () => {
    class FakeOffscreen {
      constructor(
        public width: number,
        public height: number,
      ) {}
    }
    vi.stubGlobal('OffscreenCanvas', FakeOffscreen);
    vi.stubGlobal('document', undefined);
    const c = newCanvas(7, 9) as unknown as FakeOffscreen;
    expect(c).toBeInstanceOf(FakeOffscreen);
    expect([c.width, c.height]).toEqual([7, 9]);
    expect(newCanvas() as unknown as FakeOffscreen).toMatchObject({ width: 300, height: 150 });
  });

  it('context2d repassa as opções ao getContext e devolve o contexto; sem contexto, erro', () => {
    const ctx = { fake: true };
    const calls: unknown[][] = [];
    const canvas = { getContext: (...args: unknown[]) => (calls.push(args), ctx) };
    expect(context2d(canvas as never, { willReadFrequently: true })).toBe(ctx);
    expect(context2d(canvas as never)).toBe(ctx);
    expect(calls).toEqual([['2d', { willReadFrequently: true }], ['2d', undefined]]);
    expect(() => context2d({ getContext: () => null } as never)).toThrow(/2D/);
  });

  it('readsFrequently lê o willReadFrequently do contexto: a tela de exportação sim, a do palco (sem opções) não', () => {
    const withAttrs = (attrs: CanvasRenderingContext2DSettings) => ({ getContextAttributes: () => attrs }) as unknown as CanvasRenderingContext2D;
    expect(readsFrequently(withAttrs({ willReadFrequently: true }))).toBe(true);
    expect(readsFrequently(withAttrs({ willReadFrequently: false }))).toBe(false);
    expect(readsFrequently(withAttrs({}))).toBe(false);
  });
});

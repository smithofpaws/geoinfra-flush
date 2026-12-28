// O que a página do Export HTML Canvas alcança: só o desenho do palco e o core. O desenho do conteúdo foi separado do resto do renderer (contentDraw, fontStore, bitmapStore) para
// entrar na página; este teste segue os imports de verdade e barra o que não pode ir junto.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '../../..');
const PAGE = join(root, 'src/renderer/htmlCanvas/page.ts');

/** O texto sem os comentários (a regra olha o código, não o que ele explica). */
const code = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

/** Os imports de valor de um arquivo: `import ... from 'x'`, `export ... from 'x'` e `import 'x'` (os `import type` somem no build e não contam). */
function importsOf(text: string): string[] {
  const out: string[] = [];
  for (const m of code(text).matchAll(/^\s*(import|export)\s+(type\s+)?([^;]*?)\s*from\s+['"]([^'"]+)['"]/gm)) if (!m[2]) out.push(m[4]!);
  for (const m of code(text).matchAll(/^\s*import\s+['"]([^'"]+)['"]/gm)) out.push(m[1]!);
  return out;
}

function resolveImport(from: string, spec: string): string | null {
  const base = resolve(dirname(from), spec);
  for (const candidate of [`${base}.ts`, `${base}.tsx`, join(base, 'index.ts')]) if (existsSync(candidate)) return candidate;
  return null;
}

/** Todos os arquivos que a página alcança, e os pacotes de fora que ela importa. */
function reach(entry: string): { files: Map<string, string>; packages: Set<string> } {
  const files = new Map<string, string>();
  const packages = new Set<string>();
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (files.has(file)) continue;
    const text = readFileSync(file, 'utf8');
    files.set(file, text);
    for (const spec of importsOf(text)) {
      if (!spec.startsWith('.')) packages.add(spec);
      else {
        const target = resolveImport(file, spec);
        if (target) queue.push(target);
      }
    }
  }
  return { files, packages };
}

describe('a página só alcança o desenho do palco e o core', () => {
  const { files, packages } = reach(PAGE);
  const names = [...files.keys()].map((f) => relative(root, f).replaceAll('\\', '/'));

  it('a página só alcança o desenho do palco e o core: sem React, componentes, App, drawShape, fontCache, bitmapCache nem window.host', () => {
    // Chega ao desenho do conteúdo e ao core.
    expect(names).toContain('src/renderer/contentDraw.ts');
    expect(names).toContain('src/renderer/framePaint.ts');
    expect(names).toContain('src/core/htmlCanvas/player.ts');
    // Nada da interface: nem React, nem componentes, nem o App, nem o que fala com a ponte.
    for (const forbidden of ['src/renderer/App.tsx', 'src/renderer/drawShape.ts', 'src/renderer/fontCache.ts', 'src/renderer/bitmapCache.ts', 'src/renderer/photoWorkerClient.ts', 'src/renderer/main.tsx']) expect(names).not.toContain(forbidden);
    expect(names.filter((n) => n.startsWith('src/renderer/components/') || n.endsWith('.tsx'))).toEqual([]);
    expect([...packages].filter((p) => p === 'react' || p.startsWith('react/') || p === 'react-dom' || p.startsWith('react-dom/') || p === 'electron' || p.startsWith('node:'))).toEqual([]);
    // Só renderer (o desenho) e core: nenhum arquivo de src/main, scripts ou tools.
    for (const n of names) expect(n.startsWith('src/renderer/') || n.startsWith('src/core/')).toBe(true);
    // Nenhum arquivo alcançado fala com a ponte do processo principal nem com o Node.
    for (const [file, text] of files) {
      const body = code(text);
      expect(body, relative(root, file)).not.toMatch(/window\.newfl[a]sh/);
      expect(body, relative(root, file)).not.toMatch(/from\s+['"]node:/);
      expect(body, relative(root, file)).not.toMatch(/\buseSyncExternalStore\b|\bfrom\s+['"]react['"]/);
    }
    // Os estados sem interface que o desenho usa existem e não importam React.
    for (const store of ['src/renderer/fontStore.ts', 'src/renderer/bitmapStore.ts', 'src/renderer/videoStore.ts']) expect(names).toContain(store);
    // O desenho do conteúdo (contentDraw) também chega à página sem as telas de autoria.
    expect(names).not.toContain('src/renderer/components/StageArea.tsx');
  });

  it('a página lê os dados só por readHtmlMovie', () => {
    const text = code(readFileSync(PAGE, 'utf8'));
    // O texto do script de dados só entra num JSON.parse, e o resultado só vai a readHtmlMovie.
    expect(text.match(/JSON\.parse\(/g)).toHaveLength(1);
    expect(text).toMatch(/readHtmlMovie\(JSON\.parse\(/);
    // Nada lê o filme de outro jeito: nenhum acesso aos dados antes de readHtmlMovie aceitar a versão.
    expect(text).not.toMatch(/\.textContent\s*\)\s*as\b/);
    expect(text).toMatch(/if \(!read\.ok\) return fail\(read\.message\)/);
    expect(text.indexOf('readHtmlMovie(')).toBeLessThan(text.indexOf('openHtmlMovie('));
  });
});

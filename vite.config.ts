import { configDefaults, defineConfig } from 'vitest/config';
import { build as viteBuild } from 'vite';
import react from '@vitejs/plugin-react';
import { copyFileSync, createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packageVersion } from './src/core/about';
import { isRuffleCopyFile, packageAuthor } from './src/core/packaging';
import { ruffleScriptCopy } from './src/core/ruffleCopy';

const rendererRoot = fileURLToPath(new URL('./src/renderer', import.meta.url));
const ruffleRoot = fileURLToPath(new URL('./node_modules/@ruffle-rs/ruffle', import.meta.url));

/**
 * O Ruffle (dependência, a página do Test Movie) servido em /ruffle/ no dev e copiado para out/renderer/ruffle/ no build. só os arquivos que o pacote leva
 * (isRuffleCopyFile: o ruffle.js, os .wasm e as licenças; o README, o package.json e o mapa ficam fora) e o ruffle.js passa por ruffleScriptCopy (a cópia do Flush: textos
 * trocados e painel de falha sem rodapé nem detalhes). Diferença aceita, só no dev: o main cai na dependência quando out/renderer/ruffle não existe, e aí a prévia do
 * navegador serve o ruffle.js sem troca.
 */
const ruffleFiles = () => {
  let copied: string | null = null;
  const copyOfScript = (): string => (copied ??= ruffleScriptCopy(readFileSync(join(ruffleRoot, 'ruffle.js'), 'utf8')));
  return {
    name: 'ruffle-files',
    configureServer(server: { middlewares: { use(fn: (req: { url?: string }, res: { setHeader(k: string, v: string): void; statusCode: number; end(body?: string): void }, next: () => void) => void): void } }) {
      server.middlewares.use((req, res, next) => {
        const url = (req.url ?? '').split('?')[0]!;
        if (!url.startsWith('/ruffle/')) return next();
        const name = url.slice('/ruffle/'.length);
        if (!isRuffleCopyFile(name)) return next();
        const file = normalize(join(ruffleRoot, name));
        if (!file.startsWith(ruffleRoot) || !existsSync(file) || !statSync(file).isFile()) return next();
        res.setHeader('Content-Type', extname(file) === '.wasm' ? 'application/wasm' : extname(file) === '.js' ? 'text/javascript' : 'application/octet-stream');
        if (name === 'ruffle.js') res.end(copyOfScript());
        else createReadStream(file).pipe(res as never);
      });
    },
    closeBundle() {
      const out = fileURLToPath(new URL('./out/renderer/ruffle', import.meta.url));
      mkdirSync(out, { recursive: true });
      for (const name of readdirSync(ruffleRoot).filter(isRuffleCopyFile)) {
        if (name === 'ruffle.js') writeFileSync(join(out, name), copyOfScript());
        else copyFileSync(join(ruffleRoot, name), join(out, name));
      }
    },
  };
};

/**
 * O módulo virtual `virtual:html-canvas-player` devolve, como texto, o build IIFE minificado de src/renderer/htmlCanvas/page.ts: o código que vai em cada página do Export HTML Canvas
 * (a página sempre leva o player do mesmo build dos dados). Um build do Vite aninhado, sem arquivo de configuração e sem gravar; falha se o código tiver `</script` ou `<!--` (o script
 * embutido fecharia ou mudaria de estado). Vale no `vite build`, no dev e no Vitest; o resultado fica guardado na vida do processo.
 */
const htmlPlayer = (define: Record<string, string>) => {
  const id = 'virtual:html-canvas-player';
  const resolved = '\0' + id;
  const entry = fileURLToPath(new URL('./src/renderer/htmlCanvas/page.ts', import.meta.url));
  let code: Promise<string> | null = null;
  const make = async (): Promise<string> => {
    const built = await viteBuild({
      configFile: false,
      root: rendererRoot,
      logLevel: 'silent',
      define,
      build: {
        write: false,
        minify: true,
        target: 'es2023',
        emptyOutDir: false,
        lib: { entry, name: 'CanvasPage', formats: ['iife'], fileName: () => 'player.js' },
      },
    });
    const result = (Array.isArray(built) ? built[0] : built) as { output: { type: string; code?: string }[] };
    const chunk = result.output.find((o) => o.type === 'chunk');
    if (!chunk?.code) throw new Error('O build do player da página não gerou código.');
    if (/<\/script/i.test(chunk.code) || chunk.code.includes('<!--')) throw new Error('O player da página tem "</script" ou "<!--": o script embutido não pode.');
    return chunk.code;
  };
  return {
    name: 'html-canvas-player',
    resolveId: (source: string) => (source === id ? resolved : null),
    async load(loadId: string) {
      if (loadId !== resolved) return null;
      code ??= make();
      return `export default ${JSON.stringify(await code)};`;
    },
  };
};

const packageText = readFileSync(fileURLToPath(new URL('./package.json', import.meta.url)), 'utf8');
// O titular (author do package.json) vai pelo mesmo caminho da versão, para o About Flush.
const versionDefine = { __APP_VERSION__: JSON.stringify(packageVersion(packageText)), __APP_AUTHOR__: JSON.stringify(packageAuthor(packageText)) };

/** Os testes que medem tempo ou processos: disputando a máquina com a suíte inteira eles passam do limite sem defeito nenhum. */
const TIMED_TESTS = ['src/**/{clipSoundsHostile,dxfHostile,hostileLines,looping,photoDeblock,publicoPublicar,screenClipboard,slideMovieSoundTime,soundPlay,soundPlay.*,svgImport}.test.ts'];

export default defineConfig({
  root: rendererRoot,
  // A versão do About, lida do package.json no build (packageVersion para o build se ela não existir).
  define: versionDefine,
  base: './',
  plugins: [react(), ruffleFiles(), htmlPlayer(versionDefine)],
  build: {
    outDir: fileURLToPath(new URL('./out/renderer', import.meta.url)),
    emptyOutDir: true,
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL('./src/renderer/index.html', import.meta.url)),
        compare: fileURLToPath(new URL('./src/renderer/compare.html', import.meta.url)),
        testmovie: fileURLToPath(new URL('./src/renderer/testmovie.html', import.meta.url)),
        videodecoder: fileURLToPath(new URL('./src/renderer/videodecoder.html', import.meta.url)),
      },
    },
  },
  server: { port: 5173, strictPort: true },
  test: {
    root: fileURLToPath(new URL('.', import.meta.url)),
    // com a suíte inteira em paralelo
    // 5 s estoura por carga da máquina, não por defeito (timeouts diferentes a cada corrida).
    testTimeout: 30000,
    // Dois grupos, um depois do outro no mesmo comando: a suíte e, com a máquina livre, os testes que medem tempo. O include fica em cada grupo porque as listas se somam às daqui.
    projects: [
      {
        extends: true,
        test: {
          name: 'suite',
          include: ['src/**/*.test.ts'],
          exclude: [...configDefaults.exclude, ...TIMED_TESTS],
          // As medidas do core rodam só com `vitest bench`; o `npm test` não as pega.
          benchmark: { include: ['src/**/*.bench.ts'] },
          sequence: { groupOrder: 0 },
        },
      },
      // Três arquivos de cada vez: com todos juntos eles disputam a CPU entre si e a medida dobra (2,6 s sozinho, 5,1 s em 8 núcleos); o grupo leva o mesmo, pelo arquivo mais longo.
      { extends: true, test: { name: 'tempo', include: TIMED_TESTS, benchmark: { include: [] }, maxWorkers: 3, sequence: { groupOrder: 1 } } },
    ],
  },
});

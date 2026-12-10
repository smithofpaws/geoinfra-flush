// O contrato entre o main e o arnês de comparação. O arnês (src/main/comparison/) lê a base privada do original e não vai a público:
// o main só sabe que, com FLUSH_COMPARE, FLUSH_LAYOUT ou FLUSH_SWF_CHECK, carrega out/main/comparison.js em tempo de execução.
// Este módulo só importa node:* e tipos do electron: o script de comparação o importa pelo Node, sem bundler.

import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import type { BrowserWindow, WebContents } from 'electron';

/** O arquivo do arnês, ao lado do main.js (out/main/). Só o repositório privado o compila. */
export const COMPARISON_FILE = 'comparison.js';
/** Sobe quando ComparisonHost ou ComparisonModule mudam: main.js e comparison.js de builds diferentes não rodam juntos. */
export const COMPARISON_API = 1;

export type ComparisonMode =
  | { readonly kind: 'swf-check'; readonly dir: string; readonly phase: string | undefined }
  | { readonly kind: 'layout'; readonly dir: string; readonly only: string | undefined }
  | { readonly kind: 'compare'; readonly dir: string };

/** A variável de cada modo (tabela, não `if`). */
export const COMPARISON_VARS: Readonly<Record<ComparisonMode['kind'], string>> = { 'swf-check': 'FLUSH_SWF_CHECK', layout: 'FLUSH_LAYOUT', compare: 'FLUSH_COMPARE' };

/** Qual comparação o ambiente pede: swf-check, depois layout, depois compare (a precedência de sempre). Valor vazio conta como ausente. */
export function comparisonMode(env: Readonly<Record<string, string | undefined>>): ComparisonMode | null {
  const swf = env.FLUSH_SWF_CHECK;
  if (swf) return { kind: 'swf-check', dir: swf, phase: env.FLUSH_SWF_PHASE || undefined };
  const layout = env.FLUSH_LAYOUT;
  if (layout) return { kind: 'layout', dir: layout, only: env.FLUSH_LAYOUT_ONLY || undefined };
  const compare = env.FLUSH_COMPARE;
  if (compare) return { kind: 'compare', dir: compare };
  return null;
}

/** A frase da saída 1 quando o arnês não serve, numa linha. */
export function comparisonUnavailable(mode: ComparisonMode, why: string): string {
  return `${mode.kind}: ${why}; ${COMPARISON_VARS[mode.kind]} precisa do arnês de comparação (${COMPARISON_FILE}), que este build não tem`;
}

/** O que o main empresta ao arnês; o resto (electron, node:*, src/core, ../fonts, ../atomicWrite, ../imageFiles) o arnês importa. */
export interface ComparisonHost {
  /** O preload.cjs do main (as janelas do layout precisam dele). */
  readonly preload: string;
  loadPage(win: BrowserWindow | WebContents, page: 'index' | 'compare' | 'testmovie', query?: Record<string, string>): Promise<void>;
  /** As ações do roteiro (as `actions` de cada print). */
  playActions(win: BrowserWindow, actions: readonly unknown[]): Promise<void>;
  windowIcon(): string | undefined;
  /** allowClose = true (antes de destruir a última janela). */
  allowClose(): void;
  /** Toca os bytes do SWF na janela do Test Movie (Ruffle), espera o primeiro quadro e devolve o PNG da página. */
  testMovieShot(bytes: Uint8Array, width: number, height: number, background: string): Promise<Buffer>;
}

/** O `export default` do comparison.js. Cada função devolve o código de saída: 0 → o main chama app.quit(); outro → app.exit(código). */
export interface ComparisonModule {
  readonly api: number;
  runCompare(outDir: string, host: ComparisonHost): Promise<number>;
  runLayout(outDir: string, only: string | undefined, host: ComparisonHost): Promise<number>;
  runSwfCheck(dir: string, phase: string | undefined, host: ComparisonHost): Promise<number>;
}

/** Recebe o `default` do módulo importado: null se serve, senão o porquê. */
export function comparisonModuleProblem(mod: unknown): string | null {
  if (typeof mod !== 'object' || mod === null) return 'o módulo não exporta um objeto por padrão';
  const m = mod as Record<string, unknown>;
  if (m.api !== COMPARISON_API) return `o arnês é da API ${String(m.api)} e este main é da ${COMPARISON_API}`;
  for (const name of ['runCompare', 'runLayout', 'runSwfCheck']) if (typeof m[name] !== 'function') return `${name} não é função`;
  return null;
}

/** Carrega o arnês; nunca rejeita: devolve o módulo ou a frase de comparisonUnavailable. */
export async function loadComparison(file: string, mode: ComparisonMode, importer: (url: string) => Promise<unknown> = (url) => import(/* @vite-ignore */ url)): Promise<ComparisonModule | string> {
  if (!existsSync(file)) return comparisonUnavailable(mode, 'falta o arquivo');
  let loaded: unknown;
  try {
    loaded = await importer(pathToFileURL(file).href);
  } catch (err) {
    return comparisonUnavailable(mode, `o import falhou: ${err instanceof Error ? err.message : String(err)}`);
  }
  const mod = (loaded as { default?: unknown } | null)?.default;
  const problem = comparisonModuleProblem(mod);
  return problem ? comparisonUnavailable(mode, problem) : (mod as ComparisonModule);
}

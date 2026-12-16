// O que roda no processo principal na exportação pela linha de comando: a janela escondida que faz o trabalho, a conversão do SVG em PDF, a gravação, o que vai
// ao stdout e ao stderr e a saída. A regra (argumentos, pedido, textos) é do core; o desenho e o Worker ficam no renderer. Electron + Node.
import { app, BrowserWindow } from 'electron';
import { join } from 'node:path';
import { CLI_EXIT } from '../core/cli/args';
import { figurePdfHtml, type CliJob, type CliOutcome } from '../core/cli/exportPlan';
import { writeFailureText } from '../core/mcp/files';
import { writeAtomicSync, writeAtomic } from './atomicWrite';
import { writeFileChecked } from './checkedWrite';

export interface CliMainDeps {
  /** O cli:done da janela (a resposta do renderer); a conferência do formato é daqui. */
  readonly done: Promise<unknown>;
  /** O preload da janela principal (a mesma ponte). */
  readonly preload: string;
  /** Carrega nela a página da janela principal. */
  readonly loadPage: (win: BrowserWindow) => Promise<void>;
  /** O argumento da janela (launchArgument com cli e automação). */
  readonly launchArgument: string;
  readonly icon: string | undefined;
  /** FLUSH_CLI_PROBE: onde gravar o que o e2e confere (se a janela chegou a aparecer, o caminho da exportação, a tela de boas-vindas). */
  readonly probeFile: string | undefined;
}

const fail = (message: string): CliOutcome => ({ ok: false, message: `Error: ${message}`, warnings: [], welcome: false });

/** O que a janela devolveu, ou null se não tem a forma de uma resposta. */
export function readOutcome(raw: unknown): CliOutcome | null {
  const o = raw as Partial<CliOutcome> | null;
  if (typeof o !== 'object' || o === null || typeof o.ok !== 'boolean') return null;
  const warnings = Array.isArray(o.warnings) ? o.warnings.filter((w): w is string => typeof w === 'string') : [];
  const welcome = o.welcome === true;
  if (!o.ok) return { ok: false, message: typeof (o as { message?: unknown }).message === 'string' ? (o as { message: string }).message : 'Error: the export failed.', warnings, welcome };
  const good = o as Extract<CliOutcome, { ok: true }>;
  if (!(good.bytes instanceof Uint8Array)) return null;
  return { ...good, warnings, welcome };
}

/** Escreve e espera o sistema aceitar o texto; um stream que não existe (executado sem console) ou fechado não impede a saída. */
const write = (stream: NodeJS.WriteStream, text: string): Promise<void> =>
  new Promise((done) => {
    try {
      stream.write(text, () => done());
    } catch {
      done();
    }
  });

/** Sai depois de o stdout e o stderr esgotarem (no Windows a escrita em pipe é assíncrona: sair antes perde o fim do texto). */
export async function exitAfterFlush(code: number): Promise<never> {
  await Promise.all([write(process.stdout, ''), write(process.stderr, '')]);
  app.exit(code);
  return new Promise<never>(() => undefined);
}

/** Escreve o texto no stream e sai no callback da escrita. */
export function writeAndExit(stream: NodeJS.WriteStream, text: string, code: number): void {
  void write(stream, text).then(() => app.exit(code));
}

/**
 * O SVG da figura numa folha do tamanho do palco, impresso em PDF pelo Chromium (preferCSSPageSize): uma janela escondida, sem JavaScript, que lê uma página gravada
 * na pasta da sessão (a pasta descartável deste processo).
 */
async function svgToPdf(svg: string, page: { readonly width: number; readonly height: number }): Promise<Buffer> {
  const file = join(app.getPath('sessionData'), 'figure.html');
  await writeAtomic(file, figurePdfHtml(svg, page.width, page.height));
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, javascript: false } });
  try {
    await win.loadFile(file);
    return await win.webContents.printToPDF({ preferCSSPageSize: true, printBackground: true, margins: { top: 0, bottom: 0, left: 0, right: 0 } });
  } finally {
    if (!win.isDestroyed()) win.destroy();
  }
}

/** A janela escondida faz o trabalho (abre, troca, exporta); aqui se grava o arquivo, se conta o que houve e se sai: 0 gravou, 1 falhou. */
export async function runCli(job: CliJob, deps: CliMainDeps): Promise<never> {
  const win = new BrowserWindow({
    show: false,
    width: 1440,
    height: 900,
    ...(deps.icon ? { icon: deps.icon } : {}),
    webPreferences: { contextIsolation: true, sandbox: true, backgroundThrottling: false, preload: deps.preload, additionalArguments: [deps.launchArgument] },
  });
  let shown = false;
  win.on('show', () => {
    shown = true;
  });
  const outcome = await new Promise<CliOutcome>((resolve) => {
    void deps.done.then((raw) => resolve(readOutcome(raw) ?? fail('The window answered with something that is not an export result.')));
    win.webContents.once('render-process-gone', (_e, details) => resolve(fail(`The window stopped working (${details.reason}).`)));
    win.once('closed', () => resolve(fail('The window closed before the export finished.')));
    deps.loadPage(win).catch((err: unknown) => resolve(fail(`The page did not load: ${err instanceof Error ? err.message : String(err)}`)));
  });
  const probe = (extra: { exportPath: string | null; kind: string | null }): void => {
    if (!deps.probeFile) return;
    try {
      writeAtomicSync(deps.probeFile, JSON.stringify({ shown: shown || (!win.isDestroyed() && win.isVisible()), lock: false, welcome: outcome.welcome, ...extra }, null, 2));
    } catch (err) {
      console.error(`probe: não gravou ${deps.probeFile}: ${(err as Error).message}`);
    }
  };
  for (const warning of outcome.warnings) await write(process.stderr, `${warning}\n`);
  if (!outcome.ok) {
    probe({ exportPath: null, kind: null });
    await write(process.stderr, `${outcome.message}\n`);
    return exitAfterFlush(CLI_EXIT.failed);
  }
  let bytes: Uint8Array = outcome.bytes;
  if (outcome.pdfPage) {
    try {
      bytes = await svgToPdf(Buffer.from(bytes).toString('utf8'), outcome.pdfPage);
    } catch (err) {
      probe({ exportPath: outcome.exportPath, kind: outcome.kind });
      await write(process.stderr, `Error: ${writeFailureText(job.output, 'export', { code: 'other', message: err instanceof Error ? err.message : String(err) })}\n`);
      return exitAfterFlush(CLI_EXIT.failed);
    }
  }
  const written = await writeFileChecked(job.output, bytes, { overwrite: true });
  probe({ exportPath: outcome.exportPath, kind: outcome.kind });
  if (!written.ok) {
    await write(process.stderr, `Error: ${writeFailureText(job.output, 'export', written)}\n`);
    return exitAfterFlush(CLI_EXIT.failed);
  }
  await write(process.stdout, `${job.output}\n`);
  return exitAfterFlush(CLI_EXIT.written);
}

// A gravação das exportações do MCP no renderer: os bytes saem do mesmo Worker de exportação da interface (runExportJob), na mesma fila, sobre a cópia do
// documento do momento da chamada e sem janela de progresso; vão para o main (writeFileChecked: nada pela metade) e a pasta e o tipo ficam lembrados como no Save da janela
// de arquivo. A regra (opções, avisos, erros) é do core (src/core/mcp/files.ts); nada daqui muda o documento, o Desfazer nem o History.
import { folderOf, parseExportPrefs, rememberMovieTarget, rememberTarget, serializeExportPrefs, type ExportPrefs } from '../core/exportDialog';
import type { ExportJob } from '../core/exportJob';
import { hatchOutputLines } from '../core/hatchConvert';
import { swfOutputLines } from '../core/swfExport';
import { videoLeftOutLines } from '../core/embeddedVideo';
import { htmlOutputLines } from '../core/htmlCanvas/exportHtml';
import { writeFailureText, type McpFileDone, type McpFilePlan } from '../core/mcp/files';
import { failOutcome, okOutcome, type McpOutcome } from '../core/mcp/world';
import { publishSettingsOf } from '../core/publish';
import { fileNameOf } from '../core/session';
import { runExportJob } from './exportWorkerClient';
import { loadPlayerSource } from './htmlCanvas/playerSource';

/** Grava com a gravação conferida e, se deu certo, lembra a pasta e o tipo (as preferências são relidas logo antes, como os hooks da interface). */
async function writeAndRemember(path: string, bytes: Uint8Array, overwrite: boolean, remember: (prefs: ExportPrefs, dir: string) => ExportPrefs): Promise<McpOutcome<McpFileDone>> {
  const api = window.host;
  const written = await api.writeFileChecked(path, bytes, overwrite);
  if (!written.ok) return failOutcome(writeFailureText(path, 'export', written));
  const prefs = parseExportPrefs(await api.getExportPrefs());
  api.setExportPrefs(serializeExportPrefs(remember(prefs, folderOf(path))));
  return okOutcome({ bytes: bytes.length });
}

const failed = (path: string, err: unknown): McpOutcome<McpFileDone> =>
  failOutcome(writeFailureText(path, 'export', { code: 'other', message: err instanceof Error ? err.message : String(err) }));

/** O pedido no Worker, na fila das exportações, de origem 'mcp' (a sonda do e2e a distingue da interface); sem janela de progresso, sem Cancel. */
const runForMcp = (job: ExportJob) => runExportJob(job, () => undefined, { origin: 'mcp' }).result;

/** A hachura que passou do teto de densidade e os sons que saíram em outro formato: o resultado da gravação leva as linhas do Output (sem eles, o mesmo resultado). */
function withOutputLines(written: McpOutcome<McpFileDone>, path: string, made: Parameters<typeof swfOutputLines>[1]): McpOutcome<McpFileDone> {
  const lines = swfOutputLines(fileNameOf(path), made);
  return written.ok && lines.length > 0 ? okOutcome({ ...written.value, output: lines }) : written;
}

/** runExportJob(image) → writeFileChecked → ok: rememberTarget(prefs, format, pasta). Bytes null só vem de um Yes, que o MCP não tem: seria erro. */
export async function mcpExportImage(plan: Extract<McpFilePlan, { kind: 'image' }>): Promise<McpOutcome<McpFileDone>> {
  try {
    const made = await runForMcp({ kind: 'image', doc: plan.doc, source: plan.source, request: plan.request });
    if (!made.bytes) throw new Error('A exportação da imagem não devolveu bytes');
    const written = await writeAndRemember(plan.path, made.bytes, plan.overwrite, (prefs, dir) => rememberTarget(prefs, plan.request.format, dir));
    return withOutputLines(written, plan.path, made);
  } catch (err) {
    return failed(plan.path, err);
  }
}

/**
 * swf (publishSettingsOf(doc)), gif ou mp4/webm: runExportJob (sem janela de progresso) → writeFileChecked → ok: rememberMovieTarget. O desenho e a codificação rodam no
 * Worker, sobre uma cópia do documento: a tela segue respondendo enquanto o arquivo monta, e uma edição durante a exportação não muda o arquivo.
 */
export async function mcpExportMovie(plan: Extract<McpFilePlan, { kind: 'movie' }>): Promise<McpOutcome<McpFileDone>> {
  try {
    const { doc, request } = plan;
    const job: ExportJob =
      request.format === 'swf'
        ? { kind: 'swf', doc, settings: publishSettingsOf(doc), deviceFaces: false }
        : request.format === 'gif'
          ? { kind: 'gif', doc, options: request.options, slideSeconds: request.slideSeconds }
          : { kind: 'video', doc, format: request.format, size: request.size, quality: request.quality, sound: request.sound, slideSeconds: request.slideSeconds };
    const made = await runForMcp(job);
    if (made.bytes === null) {
      // O vídeo parado antes do 1º quadro: o filme sem quadros. Do SWF e do GIF isso não acontece sem um Yes.
      if (job.kind === 'video') return failOutcome(`Could not export "${fileNameOf(plan.path)}". The movie has no frames.`);
      throw new Error('A exportação não devolveu bytes');
    }
    const written = await writeAndRemember(plan.path, made.bytes, plan.overwrite, (prefs, dir) => rememberMovieTarget(prefs, request.format, dir));
    return withOutputLines(written, plan.path, made);
  } catch (err) {
    return failed(plan.path, err);
  }
}

/**
 * RunExportJob(html) → writeFileChecked → ok: lembra só a pasta (o Fit to window do MCP não muda o que a janela lembra) e devolve as linhas do Output e os quadros guardados.
 * Bytes null só vem de um Yes, que o MCP não tem: seria erro.
 */
export async function mcpExportHtml(plan: Extract<McpFilePlan, { kind: 'html' }>): Promise<McpOutcome<McpFileDone>> {
  try {
    const made = await runForMcp({ kind: 'html', doc: plan.doc, options: plan.options, player: await loadPlayerSource() });
    if (!made.bytes || !made.html) throw new Error('A exportação da página não devolveu bytes');
    const written = await writeAndRemember(plan.path, made.bytes, plan.overwrite, (prefs, dir) => ({ ...prefs, dir }));
    return written.ok ? okOutcome({ ...written.value, output: [...htmlOutputLines(fileNameOf(plan.path), made.html), ...(made.hatch ? hatchOutputLines(fileNameOf(plan.path), made.hatch) : []), ...videoLeftOutLines(fileNameOf(plan.path), made.videoLeftOut ?? 0)], storedFrames: made.html.storedFrames }) : written;
  } catch (err) {
    return failed(plan.path, err);
  }
}

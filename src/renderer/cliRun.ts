// A janela escondida da exportação pela linha de comando: pede o trabalho ao main, abre o documento sem janela e sem aba, troca os textos, monta o pedido da exportação e o
// entrega ao mesmo Worker da interface; devolve ao main os bytes e os avisos (o main grava o arquivo, escreve no stdout/stderr e sai). A regra (a troca, o pedido, os textos) é do
// core (text/textParams.ts, cli/exportPlan.ts); aqui só se liga o que mora na janela (fontes, preferências lembradas, Worker). Nada vira aba, passo de Desfazer nem preferência gravada.
import { useEffect, useRef } from 'react';
import { cliFileWarnings, cliWarningLines, planCliExport, type CliJob, type CliOutcome } from '../core/cli/exportPlan';
import { parseExportPrefs } from '../core/exportDialog';
import { hatchOutputLines } from '../core/hatchConvert';
import { htmlTestMovieLines } from '../core/htmlCanvas/exportHtml';
import { fileNameOf } from '../core/session';
import { applyTextParams, textParamWarningText, unknownParamsText, type TextParamsResult } from '../core/text/textParams';
import type { Doc } from '../core/document';
import type { FileActions } from './fileActions';
import { ensureFonts } from './fontCache';
import { runExportJob } from './exportWorkerClient';
import { loadPlayerSource } from './htmlCanvas/playerSource';
import { videoFormatsAvailable } from './videoEncode';

export interface CliRunDeps {
  /** A janela nasceu para a linha de comando (o argumento da janela). */
  readonly enabled: boolean;
  /** As preferências lembradas já chegaram (o Slide number e as opções de exportação valem desde o primeiro pedido). */
  readonly prefsLoaded: boolean;
  readonly loadQuiet: FileActions['loadQuiet'];
  /** A opção do Flush de numerar os slides da página da apresentação. */
  slideNumber(): boolean;
  /** A tela de boas-vindas chegou a aparecer nesta janela (nunca deve; a sonda do e2e confere). */
  welcomeShown(): boolean;
}

const errorLine = (text: string): string => (text.startsWith('Error: ') ? text : `Error: ${text}`);

/** A troca dos textos: com o ambiente de agora e, se as fontes do texto novo trouxeram faces que não estavam (letras fora da fonte do campo), de novo a partir do documento original. */
async function swapTexts(doc: Doc, params: ReadonlyMap<string, string>): Promise<TextParamsResult> {
  const env = await ensureFonts(doc);
  const first = applyTextParams(doc, params, env);
  if (!first.ok) return first;
  const grown = await ensureFonts(first.doc);
  return grown === env ? first : applyTextParams(doc, params, grown);
}

/** O trabalho inteiro, do arquivo aos bytes. Toda falha volta como `ok: false` com a linha do stderr; nada lança. */
export async function runCliJob(job: CliJob, deps: Pick<CliRunDeps, 'loadQuiet' | 'slideNumber' | 'welcomeShown'>): Promise<CliOutcome> {
  const warnings: string[] = [];
  const fail = (message: string): CliOutcome => ({ ok: false, message: errorLine(message), warnings, welcome: deps.welcomeShown() });
  try {
    const loaded = await deps.loadQuiet(job.input);
    if ('failed' in loaded) return fail(loaded.failed);
    warnings.push(...cliFileWarnings(loaded));
    const swapped = await swapTexts(loaded.doc, new Map(job.params));
    warnings.push(...swapped.warnings.map(textParamWarningText));
    if (!swapped.ok) return fail(unknownParamsText(swapped.unknown, swapped.names));
    const exportPrefs = parseExportPrefs(await window.host.getExportPrefs());
    const video = job.format === 'mp4' || job.format === 'webm';
    const planned = planCliExport(swapped.doc, job, {
      exportPrefs,
      videoFormats: video ? await videoFormatsAvailable() : [],
      slideNumber: deps.slideNumber(),
      player: job.format === 'html' ? await loadPlayerSource() : '',
    });
    if (!planned.ok) return fail(planned.message);
    const made = await runExportJob(planned.plan.job, () => undefined).result;
    if (!made.bytes) return fail(`Could not export "${fileNameOf(job.output)}". The movie has no frames.`);
    const name = fileNameOf(job.output);
    warnings.push(...cliWarningLines([...(made.html ? htmlTestMovieLines(name, made.html) : []), ...(made.hatch ? hatchOutputLines(name, made.hatch) : [])]));
    return { ok: true, bytes: made.bytes, warnings, ...(planned.plan.pdfPage ? { pdfPage: planned.plan.pdfPage } : {}), exportPath: made.path, kind: planned.plan.job.kind, welcome: deps.welcomeShown() };
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err));
  }
}

/** Liga o trabalho uma vez, quando a janela é a da linha de comando e as preferências chegaram; o resultado vai ao main (`cli:done`). */
export function useCliRun(deps: CliRunDeps): void {
  const latest = useRef(deps);
  latest.current = deps;
  const started = useRef(false);
  useEffect(() => {
    if (!deps.enabled || !deps.prefsLoaded || started.current) return;
    started.current = true;
    void (async () => {
      const job = await window.host.cliJob().catch(() => null);
      const outcome: CliOutcome = job
        ? await runCliJob(job, { loadQuiet: (path) => latest.current.loadQuiet(path), slideNumber: () => latest.current.slideNumber(), welcomeShown: () => latest.current.welcomeShown() })
        : { ok: false, message: 'Error: this window has no export to run.', warnings: [], welcome: latest.current.welcomeShown() };
      window.host.cliDone(outcome);
    })();
  }, [deps.enabled, deps.prefsLoaded]);
}

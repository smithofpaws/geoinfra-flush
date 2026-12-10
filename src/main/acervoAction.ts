// A ação `acervo` do roteiro e2e. Para cada .fla chama a sonda da página (window.probeAcervo, renderer/acervoProbe.ts: abre pelo
// Open sem janela, devolve o .nfl, o resumo e o palco recortado, e fecha a aba) e grava <dir>/nfl/<id>.nfl, <dir>/stage/<id>.png, <dir>/window/<id>.png e, no fim, <dir>/run.json
// (AcervoRunFile). Toda gravação é por writeAtomic. A comparação é do script, com a regra de src/core/acervo.ts.
import type { WebContents } from 'electron';
import { mkdir } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { AcervoRawResult, AcervoRunFile, AcervoSummary } from '../core/acervo';
import { writeAtomic } from './atomicWrite';

export interface AcervoFileSpec {
  readonly key: string;
  readonly id: string;
  readonly path: string;
}
export interface AcervoActionSpec {
  readonly files: readonly AcervoFileSpec[];
  readonly dir: string;
  /** Por arquivo, do Open ao Close; padrão 180000. */
  readonly timeoutMs?: number;
}

/** O que a sonda devolve (o renderer a monta; aqui só o formato que atravessa o executeJavaScript). */
type ProbeOpen = { ok: true; omitted: string | null; missingFonts: string[] } | { ok: false; error: string };
interface ProbeSnapshot {
  nfl: string;
  summary: AcervoSummary;
  stage: string | null;
}

const DEFAULT_TIMEOUT_MS = 180_000;
/** A página acabou de carregar quando a ação começa: a sonda é instalada por um efeito do App. */
const PROBE_WAIT_MS = 15_000;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** `work` com o tempo contado; passado o limite a rodada falha (a página pode seguir presa no arquivo, mas o processo termina). */
async function within<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} passou de ${Math.round(ms / 1000)} s`)), ms);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Roda cada arquivo na janela e grava o que a sonda devolve. Devolve as falhas da rodada (vazio = ok); sonda ausente, tempo estourado ou exceção do main param a rodada ali. */
export async function runAcervoAction(wc: WebContents, a: AcervoActionSpec): Promise<readonly string[]> {
  const timeoutMs = a.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  try {
    const limit = Date.now() + PROBE_WAIT_MS;
    while (!(await wc.executeJavaScript('!!window.probeAcervo'))) {
      if (Date.now() > limit) return ['a página não tem window.probeAcervo (só existe em modo e2e, com ?e2e na URL)'];
      await sleep(100);
    }
    for (const sub of ['nfl', 'stage', 'window']) await mkdir(join(a.dir, sub), { recursive: true });

    const results: AcervoRawResult[] = [];
    for (const f of a.files) {
      const name = basename(f.path);
      const started = Date.now();
      const result = await within(
        (async (): Promise<AcervoRawResult> => {
          const opened = (await wc.executeJavaScript(`window.probeAcervo.open(${JSON.stringify(f.path)})`)) as ProbeOpen;
          const openMs = Date.now() - started;
          // O erro ao abrir é o resultado do arquivo (o que o usuário veria); nada abriu, nada a fechar.
          if (!opened.ok) return { key: f.key, id: f.id, openMs, ms: Date.now() - started, outcome: { kind: 'error', error: opened.error } };
          const snap = (await wc.executeJavaScript('window.probeAcervo.snapshot()')) as ProbeSnapshot;
          if (snap.stage === null) throw new Error(`${name}: o .stage-paint não tem o palco pintado`);
          await writeAtomic(join(a.dir, 'window', `${f.id}.png`), (await wc.capturePage()).toPNG());
          await writeAtomic(join(a.dir, 'stage', `${f.id}.png`), Buffer.from(snap.stage.slice(snap.stage.indexOf(',') + 1), 'base64'));
          await writeAtomic(join(a.dir, 'nfl', `${f.id}.nfl`), snap.nfl);
          await wc.executeJavaScript('window.probeAcervo.close()');
          return { key: f.key, id: f.id, openMs, ms: Date.now() - started, outcome: { kind: 'ok', omitted: opened.omitted, missingFonts: opened.missingFonts, summary: snap.summary } };
        })(),
        timeoutMs,
        name,
      );
      results.push(result);
      console.log(`acervo: ${name} ${result.outcome.kind === 'ok' ? 'ok' : 'erro'} ${result.ms} ms`);
    }
    const run: AcervoRunFile = { results };
    await writeAtomic(join(a.dir, 'run.json'), `${JSON.stringify(run, null, 2)}\n`);
    return [];
  } catch (error) {
    return [error instanceof Error ? error.message : String(error)];
  }
}

// A sonda do Worker de exportação. Só é instalada com `?e2e` na URL (o processo principal carrega a página assim em modo e2e), como a
// (frameCacheProbe.ts). Liga e desliga o Worker (desligado, o caminho das versões anteriores, para o roteiro comparar os bytes dos dois), guarda por exportação o
// caminho, os quadros, os hashes dos quadros e quantos Workers vivem. Sem a sonda o Worker é sempre usado e nenhum hash é calculado. Com a sonda os hashes vêm ligados
// de fábrica (os roteiros de igualdade os leem); o roteiro que mede o tempo os desliga (`hash: false`), porque o hash entra no tempo dos dois caminhos e diluiria a razão.
// O SWF e o Export Image entram como pedidos do mesmo Worker. A sonda passa a guardar de onde veio cada exportação (a interface ou o MCP), a vez dela na fila
// (`marks.begun`) e os títulos das janelas de progresso que abriram, na ordem.

export type ExportRunKind = 'gif' | 'mp4' | 'webm' | 'swf' | 'png' | 'jpeg' | 'svg' | 'dxf' | 'html';
export interface ExportRunStats {
  readonly path: 'worker' | 'main';
  readonly kind: ExportRunKind;
  /** Quem pediu: a interface (a janela de progresso) ou o MCP (sem janela). */
  readonly origin: 'ui' | 'mcp';
  readonly frames: number;
  readonly complete: boolean;
  readonly bytes: number;
  /** Um por imagem desenhada (GIF: duas por quadro com N colors; vídeo: uma por quadro entregue ao encoder). Vazio fora do e2e. */
  readonly frameHashes: readonly string[];
  /** Instantes da exportação (ms desde a época; `w.` = do Worker): a janela começou, a vez dela na fila (`begun`), as fontes, o Worker criado, o pedido enviado, o 1º progresso e o fim. Para medir o custo fixo. */
  readonly marks?: Readonly<Record<string, number>>;
  /** Imagens de vídeo embutido decodificadas; só com vídeo no documento. */
  readonly videoDecodes?: number;
}
export interface ExportProbeStats {
  readonly runs: readonly ExportRunStats[];
  readonly workersStarted: number;
  readonly workersTerminated: number;
  readonly workersAlive: number;
  /** O Worker de reserva (0 ou 1), criado em ocioso para o próximo pedido; não conta em workersStarted nem em workersAlive até um pedido o tomar. */
  readonly workersSpare: number;
  /** Os títulos das janelas de progresso que abriram desde o último reset, na ordem (o Export Image que o aviso de tamanho barrou não abre nenhuma). */
  readonly windows: readonly string[];
}

declare global {
  interface Window {
    probeExport?: {
      /** worker false = o caminho de hoje (GIF: gifBytes síncrono sem janela; vídeo: encodeVideo na janela com a janela de progresso; SWF por exportSwf e imagem por exportBytes, na janela). hash false = sem frameHash (as medidas). audio false = o vídeo como numa máquina sem encoder de áudio. */
      set(o: { worker?: boolean; hash?: boolean; audio?: boolean }): void;
      stats(): ExportProbeStats;
      reset(): void;
    };
  }
}

let installed = false;
let workerOn = true;
let hashOn = true;
let audioOn = true;
let runs: ExportRunStats[] = [];
let windows: string[] = [];
let started = 0;
let terminated = 0;
let spare = 0;

/** O Worker faz a exportação (de fábrica); só a sonda o desliga. */
export const exportWorkerOn = (): boolean => workerOn;
/** Os hashes dos quadros só são calculados com a sonda instalada e o hash ligado (de fábrica na sonda). */
export const exportHashFrames = (): boolean => installed && hashOn;
/** Há encoder de áudio para o vídeo (de fábrica); só a sonda finge que não. */
export const exportAudioOn = (): boolean => audioOn;

export function noteExportRun(run: ExportRunStats): void {
  if (installed) runs.push(run);
}
/** A janela de progresso `title` abriu (o withExportProgress chama na hora de mostrá-la). */
export function noteProgressWindow(title: string): void {
  if (installed) windows.push(title);
}
export function noteWorkerStarted(): void {
  started++;
}
export function noteWorkerTerminated(): void {
  terminated++;
}
/** Quantos Workers de reserva existem agora (0 ou 1). */
export function noteSpareWorker(count: number): void {
  spare = count;
}

export function exportProbeStats(): ExportProbeStats {
  return { runs: [...runs], workersStarted: started, workersTerminated: terminated, workersAlive: started - terminated, workersSpare: spare, windows: [...windows] };
}

/** Zera as exportações guardadas, as janelas de progresso e os contadores de Worker (o `worker` e o `hash` ligados/desligados ficam como estão). */
export function resetExportProbe(): void {
  runs = [];
  windows = [];
  started = 0;
  terminated = 0;
}

/** Põe window.probeExport só com ?e2e na URL. */
export function installExportProbe(): void {
  if (!new URLSearchParams(window.location.search).has('e2e')) return;
  installed = true;
  window.probeExport = {
    set(o) {
      if (o.worker !== undefined) workerOn = o.worker;
      if (o.hash !== undefined) hashOn = o.hash;
      if (o.audio !== undefined) audioOn = o.audio;
    },
    stats: exportProbeStats,
    reset: resetExportProbe,
  };
}

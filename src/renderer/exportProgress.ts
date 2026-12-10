// A janela de progresso das exportações (Export Movie, Publish, Test Movie, Export Image) e a pergunta do Cancel, uma só para os quatro gestos. O estado, a
// pergunta e o que fazer com o resultado depois de um Yes são do core (exportProgressStep e exportFinish em src/core/exportJob.ts); aqui só se liga isso ao Worker
// (runExportJob), à janela do componente (`show`) e à sonda do e2e. Nada daqui muda o documento nem o Desfazer.

import { exportFinish, exportProgressStep, initialExportProgress, type ExportJob, type ExportProgressEvent, type ExportProgressState } from '../core/exportJob';
import { noteProgressWindow } from './exportProbe';
import { runExportJob, type ExportRun, type ExportRunResult } from './exportWorkerClient';

/** A janela de progresso da exportação e a pergunta do Cancel (a que o ExportProgressDialog desenha). */
export interface ExportProgress {
  readonly title: string;
  readonly done: number;
  readonly total: number;
  /** A pergunta do Cancel aberta (a exportação parada). */
  readonly asking: boolean;
  /** Botão Cancel e Esc: abre a pergunta (já aberta: nada). */
  cancel(): void;
  /** Yes: fecha com o que foi feito (o SWF e a imagem: sem arquivo); No: continua. */
  answer(yes: boolean): void;
}

export interface ProgressRunner {
  /**
   * Põe o pedido na fila (runExportJob, origin 'ui'), com o gate desta janela; o progresso do pedido entra como offset + done (o total é o da janela). Ao terminar,
   * aplica exportFinish: espera a resposta com a pergunta aberta e devolve null em 'discard'; senão, o resultado. Rejeita com o erro do Worker.
   */
  run(job: ExportJob, offset?: number): Promise<ExportRunResult | null>;
  /** A barra em `done` (o .html do Publish gravado). */
  advance(done: number): void;
  /** Espera a pergunta fechar: 'go' (nenhuma ou No) ou 'stop' (Yes dado). */
  settle(): Promise<'go' | 'stop'>;
}

/**
 * Abre a janela `title` com `total` passos na hora (show, noteProgressWindow(title)) e roda `body`. O estado vem de initialExportProgress/exportProgressStep.
 * Cancel e answer repassam o gate à execução corrente: um Cancel antes de ela existir (na fila) vale desde o começo. Fecha a janela (show(null)) no
 * fim, também no erro. O body grava antes de devolver, então a janela fecha depois da última gravação.
 */
export async function withExportProgress<T>(show: (p: ExportProgress | null) => void, title: string, total: number, body: (r: ProgressRunner) => Promise<T>): Promise<T> {
  let state: ExportProgressState = initialExportProgress(total);
  let current: ExportRun | null = null;
  let closed = false;
  /** Quem espera a pergunta fechar (o resultado pronto com ela aberta, o settle do Publish). */
  let waiting: (() => void)[] = [];

  const refresh = (): void => {
    // Um progresso que chega depois do fim (um passo no ar) não reabre a janela.
    if (closed) return;
    show({
      title,
      done: state.done,
      total: state.total,
      asking: state.asking,
      cancel: () => step({ kind: 'cancel' }),
      answer: (yes) => step({ kind: 'answer', yes }),
    });
  };
  const step = (event: ExportProgressEvent): void => {
    const next = exportProgressStep(state, event);
    state = next.state;
    if (next.gate) current?.send(next.gate);
    if (!state.asking && waiting.length > 0) {
      const wake = waiting;
      waiting = [];
      for (const w of wake) w();
    }
    refresh();
  };
  /** Espera a pergunta fechar. */
  const questionClosed = (): Promise<void> => new Promise((resolve) => waiting.push(resolve));

  const runner: ProgressRunner = {
    async run(job, offset = 0) {
      const execution = runExportJob(job, (done) => step({ kind: 'progress', done: offset + done, total }), { origin: 'ui' });
      current = execution;
      // A pergunta aberta (ou um Yes já dado) antes de esta execução existir vale desde o começo dela. Um Yes dado enquanto ela espera a vez na fila fecha o `result` na
      // hora (runExportJob, `send`): a janela não fica aberta até os pedidos da frente acabarem.
      if (state.stopped) execution.send('stop');
      else if (state.asking) execution.send('pause');
      try {
        const result = await execution.result;
        // O resultado pronto com a pergunta aberta espera a resposta (a exportação fica parada, como no original).
        for (;;) {
          const finish = exportFinish(state, job.kind);
          if (finish === 'wait') {
            await questionClosed();
            continue;
          }
          return finish === 'discard' ? null : result;
        }
      } finally {
        if (current === execution) current = null;
      }
    },
    advance: (done) => step({ kind: 'progress', done, total }),
    async settle() {
      while (state.asking) await questionClosed();
      return state.stopped ? 'stop' : 'go';
    },
  };

  noteProgressWindow(title);
  refresh();
  try {
    return await body(runner);
  } finally {
    closed = true;
    show(null);
  }
}

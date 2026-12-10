// O Publish em fases. O plano da barra (o .swf antes do .html, uma parte igual para cada) e a ordem das gravações com a pergunta do Cancel entre elas
//. Puro: o Worker, o disco e a janela entram por parâmetro (src/renderer/publishActions.ts).

export interface PublishStep {
  readonly format: 'swf' | 'html';
  readonly path: string;
  /** A parte da barra, em passos da janela. */
  readonly from: number;
  readonly to: number;
}

/**
 * Os formatos marcados na ordem do original: o .swf antes do .html. Cada formato tem uma parte igual da barra (reference: swf 0 a 125 e html 125 a 250 de 250). Com o
 * .swf, cada parte tem swfSteps passos; só o .html, total 1. Sem nenhum, steps vazio e total 0.
 */
export function publishPlan(
  targets: { readonly swf: string | null; readonly html: string | null },
  swfSteps: number,
): { readonly steps: readonly PublishStep[]; readonly total: number } {
  const part = targets.swf ? swfSteps : 1;
  const steps: PublishStep[] = [];
  let at = 0;
  if (targets.swf) steps.push({ format: 'swf', path: targets.swf, from: at, to: (at += part) });
  if (targets.html) steps.push({ format: 'html', path: targets.html, from: at, to: (at += part) });
  return { steps, total: at };
}

export interface PublishDeps {
  /** O .swf no Worker (pela janela de progresso); `progress(d)` com d de 1 a swfSteps. null = parado (Yes). */
  swf(progress: (done: number) => void): Promise<Uint8Array | null>;
  write(path: string, data: Uint8Array | string): Promise<void>;
  /** O texto do .html (publishHtml). */
  html(): string;
  /** Espera a pergunta fechar: 'stop' depois de um Yes. */
  settle(): Promise<'go' | 'stop'>;
  progress(done: number, total: number): void;
}

/**
 * Para cada passo do plano:
 * - settle() antes ('stop' encerra);
 * - .swf: swf() e settle() de novo; null ou 'stop' encerram sem gravar o .swf; senão write(path, bytes) e progress(to);
 * - .html: write(path, html()) e progress(to).
 * Devolve os caminhos gravados, na ordem. Um write que falha rejeita: o que já foi gravado fica.
 * Como no original, um Yes entre o .swf pronto e o .html deixa o .swf novo e o .html antigo; um Yes durante o .swf não grava nenhum dos dois.
 */
export async function runPublish(plan: ReturnType<typeof publishPlan>, deps: PublishDeps): Promise<readonly string[]> {
  const written: string[] = [];
  for (const step of plan.steps) {
    if ((await deps.settle()) === 'stop') return written;
    if (step.format === 'swf') {
      const bytes = await deps.swf((done) => deps.progress(step.from + done, plan.total));
      if (!bytes || (await deps.settle()) === 'stop') return written;
      await deps.write(step.path, bytes);
    } else await deps.write(step.path, deps.html());
    written.push(step.path);
    deps.progress(step.to, plan.total);
  }
  return written;
}

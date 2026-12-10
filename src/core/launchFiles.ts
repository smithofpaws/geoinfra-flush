// Abrir pelo argumento e pelo duplo clique. Regras do original o recebido
// vira o documento atual, o já aberto não é recarregado nem perguntado, vários vão na ordem e na partida só o primeiro.

import { pathKey } from './recent';

export interface OpenRequest {
  readonly paths: readonly string[];
  readonly startup: boolean;
}

/** Caminhos de uma linha de comando: tira os `skip` primeiros (1 no pacote; 2 quando roda pelo `electron .`) e tudo que começa com "-". Não resolve relativo (o main faz com o cwd). */
export function argumentPaths(argv: readonly string[], skip: number): string[] {
  return argv.slice(skip).filter((a) => a.length > 0 && !a.startsWith('-'));
}

/** Na partida só o primeiro (s10, s13); com o programa aberto todos, na ordem (s7, s14). */
export function pathsToOpen(request: OpenRequest): string[] {
  return request.startup ? request.paths.slice(0, 1) : [...request.paths];
}

/** Mesmo arquivo pela chave do Open Recent (no Windows "/" = "\\" e sem maiúsculas). null nunca é igual. */
export function samePath(a: string, b: string | null, ignoreCase: boolean): boolean {
  return b !== null && pathKey(a, ignoreCase) === pathKey(b, ignoreCase);
}

/** s15: começar por um arquivo não gasta Untitled — o contador da partida (1, o Untitled-1 que estava na tela) volta a 0; outro valor fica. */
export function untitledCounterAfterStartupOpen(counter: number): number {
  return counter === 1 ? 0 : counter;
}

export interface ArgumentOpenIo<T> {
  /** O documento aberto com esse caminho (planOpen com via 'argument'), ou null. */
  openWith(path: string): number | null;
  /** Já aberto: vira o da frente, sem ler nem perguntar. */
  activate(id: number): void;
  /** Lê e monta o documento: falha avisa com OK e devolve null. */
  load(path: string): Promise<T | null>;
  /** Abre numa aba nova no fim, que vira a da frente; Open Recent e o aviso do .fla. */
  show(loaded: T, path: string): Promise<void>;
  /** Na partida, depois do show: o Untitled-1 da partida sai se ainda intocado (sem caminho, sem asterisco, History vazio) e o contador volta (untitledCounterAfterStartupOpen). */
  releaseStartupUntitled(): void;
}

/**
 * Abre um pedido, na ordem: para cada caminho de pathsToOpen, o já aberto só vem para a frente (s4, s5c: sem pergunta nem recarga);
 * senão load → (null: aviso, nada muda, segue com o próximo) → show numa aba nova; na partida, depois do show, releaseStartupUntitled.
 * Abrir nunca pergunta (o documento de antes continua aberto).
 */
export async function openArgumentFiles<T>(request: OpenRequest, io: ArgumentOpenIo<T>): Promise<void> {
  for (const path of pathsToOpen(request)) {
    const open = io.openWith(path);
    if (open !== null) {
      io.activate(open);
      continue;
    }
    const loaded = await io.load(path);
    if (loaded === null) continue;
    await io.show(loaded, path);
    if (request.startup) io.releaseStartupUntitled();
  }
}

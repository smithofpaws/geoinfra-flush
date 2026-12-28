// As mensagens entre o programa e a página escondida que decodifica os vídeos embutidos.

export interface DecodeRequest {
  readonly id: number;
  /** O player que atende (0 a PLAYERS - 1). */
  readonly player: number;
  /** Só quando o player troca de vídeo: a stream inteira (cópia). */
  readonly stream?: Uint8Array;
  /** O quadro com dados pedido, a partir de 0. */
  readonly frame: number;
}

export type DecodeReply =
  | { readonly type: 'ready' }
  | { readonly type: 'frame'; readonly id: number; readonly image: ImageBitmap }
  /** `panic`: o Ruffle parou de vez e a página tem de ser trocada. */
  | { readonly type: 'failed'; readonly id: number; readonly panic: boolean; readonly message: string };

export const PLAYERS = 4;

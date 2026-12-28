// A página escondida do decodificador de mentira, para os testes: responde pronta, decodifica cada pedido com atraso e conta o que decodificou por
// stream e quadro. `silent` engole pedidos (a página travada) e `throws` faz o envio lançar.
import type { DecodeRequest } from './videoDecoderProtocol';

export interface FakeBitmap {
  readonly width: number;
  readonly height: number;
  readonly stream: Uint8Array;
  readonly frame: number;
  closed: boolean;
  close(): void;
}

export interface FakeVideoPage {
  readonly decoded: { readonly stream: Uint8Array; readonly frame: number; readonly player: number }[];
  /** Quantas páginas nasceram. */
  pages(): number;
  silent(match: (request: DecodeRequest) => boolean): void;
  throws(match: (request: DecodeRequest) => boolean): void;
}

/** `stub` = o vi.stubGlobal do teste. */
export function installFakeVideoPage(stub: (name: string, value: unknown) => void): FakeVideoPage {
  const decoded: { stream: Uint8Array; frame: number; player: number }[] = [];
  let pages = 0;
  let silent: (request: DecodeRequest) => boolean = () => false;
  let throws: (request: DecodeRequest) => boolean = () => false;
  let listener: ((event: { source: unknown; data: unknown }) => void) | null = null;
  stub('location', { protocol: 'file:', href: 'file:///index.html' });
  stub('window', {
    addEventListener: (_type: string, l: typeof listener) => void (listener = l),
    removeEventListener: () => void (listener = null),
  });
  stub('document', {
    createElement: () => {
      const players: (Uint8Array | undefined)[] = [];
      const contentWindow = {
        postMessage(request: DecodeRequest) {
          if (throws(request)) throw new Error('envio recusado');
          if (request.stream) players[request.player] = request.stream;
          if (silent(request)) return;
          const stream = players[request.player]!;
          decoded.push({ stream, frame: request.frame, player: request.player });
          const image: FakeBitmap = { width: 6, height: 6, stream, frame: request.frame, closed: false, close: () => void (image.closed = true) };
          setTimeout(() => listener?.({ source: contentWindow, data: { type: 'frame', id: request.id, image } }), 0);
        },
      };
      pages++;
      return { contentWindow, style: {}, setAttribute: () => undefined, remove: () => undefined };
    },
    body: {
      appendChild: (el: { contentWindow: unknown }) => void setTimeout(() => listener?.({ source: el.contentWindow, data: { type: 'ready' } }), 0),
    },
  });
  return {
    decoded,
    pages: () => pages,
    silent: (match) => void (silent = match),
    throws: (match) => void (throws = match),
  };
}

// A rede do atualizador: `net.request` do Electron (proxy e certificados do sistema) numa sessão própria, em memória, sem cookies
// nem cache. O redirecionamento é conferido a cada salto (só https e só hosts do GitHub; com o servidor de teste, só a origem dele). É a única
// parte do atualizador que importa `electron`; o resto recebe esta porta pelo createUpdater.
import { net, session } from 'electron';
import type { ClientRequest, IncomingMessage } from 'electron';
import { UPDATE_LIMITS } from '../core/packaging';
import { isAllowedUpdateUrl } from '../core/update';
import type { UpdateEndpoint } from '../core/update';
import type { UpdateNet } from './updater';

/** Sem nenhum byte por tanto tempo, o download é dado por caído (o parcial fica e o próximo ciclo continua). */
const IDLE_MS = 30_000;

const failure = (code: 'offline' | 'redirect' | 'size' | 'aborted', message: string): Error => Object.assign(new Error(message), { code });

function headerRecord(h: Record<string, string | string[]>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(h)) out[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : v;
  return out;
}

export function createUpdateNet(endpoint: UpdateEndpoint, version: string, onRequest: () => void): UpdateNet {
  // Partição sem o prefixo "persist:": só na memória, nada de cookie ou cache que sobrevive ao programa.
  const ses = session.fromPartition('flush-updates');

  /** A requisição com o redirecionamento manual conferido; resolve com a resposta já recebida e a requisição (para abortar). */
  function open(url: string, headers: Record<string, string>, signal?: AbortSignal): Promise<{ request: ClientRequest; response: IncomingMessage }> {
    return new Promise((resolve, reject) => {
      if (!isAllowedUpdateUrl(url, endpoint)) return reject(failure('redirect', 'endereço não permitido'));
      onRequest();
      const request = net.request({ method: 'GET', url, session: ses, credentials: 'omit', cache: 'no-store', redirect: 'manual', useSessionCookies: false });
      for (const [k, v] of Object.entries({ 'User-Agent': `Flush/${version}`, ...headers })) request.setHeader(k, v);
      let hops = 0;
      let settled = false;
      // Sem resposta no prazo (portal cativo, proxy travado): aborta e conta como sem rede, para a conferência não pendurar.
      const wait = setTimeout(() => {
        if (settled) return;
        request.abort();
        fail(failure('offline', 'sem resposta'));
      }, IDLE_MS);
      const fail = (e: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(wait);
        reject(e);
      };
      const onAbort = () => {
        request.abort();
        fail(failure('aborted', 'cancelado'));
      };
      if (signal) {
        if (signal.aborted) return onAbort();
        signal.addEventListener('abort', onAbort, { once: true });
      }
      request.on('redirect', (_status, _method, redirectUrl) => {
        hops++;
        if (hops > UPDATE_LIMITS.redirects || !isAllowedUpdateUrl(redirectUrl, endpoint)) {
          request.abort();
          return fail(failure('redirect', 'redirecionamento recusado'));
        }
        request.followRedirect();
      });
      request.on('response', (response) => {
        if (settled) return;
        settled = true;
        clearTimeout(wait);
        resolve({ request, response });
      });
      request.on('error', (e) => fail(failure('offline', e.message)));
      request.on('abort', () => fail(failure('aborted', 'cancelado')));
      request.end();
    });
  }

  return {
    async getText(url, maxBytes) {
      const { request, response } = await open(url, { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' });
      return await new Promise((resolve, reject) => {
        const chunks: Buffer[] = [];
        let total = 0;
        // Corpo que para de chegar também tem prazo (inatividade).
        let idle: ReturnType<typeof setTimeout>;
        const arm = () => {
          clearTimeout(idle);
          idle = setTimeout(() => {
            request.abort();
            reject(failure('offline', 'sem dados'));
          }, IDLE_MS);
        };
        arm();
        response.on('data', (chunk: Buffer) => {
          arm();
          total += chunk.length;
          if (total > maxBytes) {
            clearTimeout(idle);
            request.abort();
            return reject(failure('size', 'resposta grande demais'));
          }
          chunks.push(chunk);
        });
        response.on('end', () => (clearTimeout(idle), resolve({ status: response.statusCode, headers: headerRecord(response.headers), body: Buffer.concat(chunks).toString('utf8') })));
        response.on('error', (e: Error) => (clearTimeout(idle), reject(failure('offline', e.message))));
        response.on('aborted', () => (clearTimeout(idle), reject(failure('offline', 'conexão interrompida'))));
      });
    },

    async download(url, writer, from, maxBytes, signal) {
      const headers: Record<string, string> = { Accept: 'application/octet-stream' };
      if (from > 0) headers.Range = `bytes=${from}-`;
      const { request, response } = await open(url, headers, signal);
      const status = response.statusCode;
      const h = headerRecord(response.headers);
      // Servidor que ignorou o Range (200), ou 206 de outro pedaço: nada é gravado e quem chamou recomeça do zero.
      const wrongRange = status === 206 && !new RegExp(`^bytes ${from}-`).test(h['content-range'] ?? '');
      if (status !== 200 && status !== 206) {
        request.abort();
        return { status, bytes: 0 };
      }
      if ((from > 0 && status === 200) || wrongRange) {
        request.abort();
        return { status: 200, bytes: 0 };
      }
      // O IncomingMessage do Electron é um Readable (pause/resume), mas os tipos dele não o dizem.
      const flow = response as unknown as { pause?: () => void; resume?: () => void };
      return await new Promise((resolve, reject) => {
        let bytes = 0;
        let chain: Promise<void> = Promise.resolve();
        let idle: ReturnType<typeof setTimeout> | null = null;
        let done = false;
        const finish = (fn: () => void) => {
          if (done) return;
          done = true;
          if (idle) clearTimeout(idle);
          fn();
        };
        const arm = () => {
          if (idle) clearTimeout(idle);
          idle = setTimeout(() => {
            request.abort();
            finish(() => reject(failure('offline', 'sem dados')));
          }, IDLE_MS);
        };
        arm();
        signal.addEventListener('abort', () => finish(() => (request.abort(), reject(failure('aborted', 'cancelado')))), { once: true });
        response.on('data', (chunk: Buffer) => {
          arm();
          bytes += chunk.length;
          if (bytes > maxBytes) {
            request.abort();
            return finish(() => reject(failure('size', 'o arquivo passa do tamanho do manifesto')));
          }
          // Um pedaço de cada vez no disco: a rede espera o ChunkWriter (nada se acumula na memória).
          flow.pause?.();
          chain = chain.then(() => writer.write(chunk)).then(() => void (done || flow.resume?.()));
          chain.catch((e: unknown) => finish(() => (request.abort(), reject(e))));
        });
        response.on('end', () => {
          chain.then(() => finish(() => resolve({ status, bytes })), (e: unknown) => finish(() => reject(e)));
        });
        response.on('error', (e: Error) => finish(() => reject(failure('offline', e.message))));
        response.on('aborted', () => finish(() => reject(failure('offline', 'conexão interrompida'))));
      });
    },
  };
}

// A sonda do acervo dos .fla reais. Só é instalada com `?e2e` na URL (o processo principal carrega a página assim em modo e2e), como a
//. Abre um.fla pelo Open sem janela (o mesmo caminho do MCP: lê, importa, confere, decodifica os bitmaps e carrega as fontes), põe a cena 1 no quadro 1 com
// o Show Frame, devolve o .nfl que o Save gravaria, o resumo do documento e o palco recortado do .stage-paint, e fecha a aba. Nada daqui muda o documento, o Desfazer nem o History:
// a regra (o resumo, a miniatura, a comparação) é de src/core/acervo.ts.
import { acervoOmittedText, acervoSummary, type AcervoSummary } from '../core/acervo';
import { videoStats } from './videoStore';
import type { Doc } from '../core/document';
import { MCP_FILE_BUSY_TEXT, type McpFileDone } from '../core/mcp/files';
import type { McpOutcome } from '../core/mcp/world';
import { ensureBitmaps } from './bitmapCache';
import { context2d, newCanvas } from './canvasFactory';
import { documentText } from './fileActions';
import { ensureFonts } from './fontCache';

/**
 * O que o App empresta à sonda; lido a cada chamada (o App passa um getter sobre uma ref que a renderização atualiza). Os três passos da navegação são separados, e cada um
 * roda dentro de flushSync: a renderização entre eles renova os fechamentos do App, e o passo seguinte tem de ler os novos (como o MCP, que chama `deps.current` a cada ferramenta).
 */
export interface AcervoProbeDeps {
  /** files.mcp.open(path, null): ok = a aba nova é a da frente. */
  open(path: string): Promise<McpOutcome<McpFileDone>>;
  /** goToScene(0). Nenhum dos três passos de navegação é passo de Desfazer. */
  goToFirstScene(): void;
  /** O go_to_frame { frame: 1 } do mcpTimeline; texto = a recusa dele (janela aberta, por exemplo). */
  goToFirstFrame(): string | null;
  /** View > Magnification > Show Frame: o palco inteiro na vista. */
  showFrame(): void;
  /** documentTarget(frente).saved(): o documento como o Save o grava; null sem documento. */
  frontDocument(): Doc | null;
  /** files.close() da aba da frente (o acervo não muda o documento: o Close não pergunta). */
  closeFront(): Promise<void>;
}

export type AcervoOpenResult =
  | { readonly ok: true; readonly omitted: string | null; readonly missingFonts: readonly string[] }
  | { readonly ok: false; readonly error: string };
/** `stage` é um data:image/png do palco recortado (null se o .stage-paint não tem o palco pintado). */
export interface AcervoSnapshot {
  readonly nfl: string;
  readonly summary: AcervoSummary;
  readonly stage: string | null;
}

declare global {
  interface Window {
    probeAcervo?: { open(path: string): Promise<AcervoOpenResult>; snapshot(): Promise<AcervoSnapshot>; close(): Promise<void> };
  }
}

/** Quanto a sonda espera por uma ação de arquivo da interface (a mesma janela de espera do pedido do argumento). */
const BUSY_WAIT_MS = 10_000;
const BUSY_RETRY_MS = 250;
/** O Close da aba: o tempo para terminar antes de a sonda desistir. */
const CLOSE_WAIT_MS = 10_000;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const frame = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => resolve()));
const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** O palco assentou: o redesenho dos bitmaps e das fontes recém-carregados e o do Show Frame, que vêm em quadros seguintes. */
async function settle(): Promise<void> {
  await frame();
  await frame();
  await sleep(150);
  // Os quadros dos vídeos embutidos ainda pedidos (o redesenho vem em seguida).
  for (const until = Date.now() + 20000; videoStats().pending > 0 && Date.now() < until; ) await sleep(100);
  await frame();
  await frame();
}

/** O recorte do palco (a caixa de dataset.stageBox, presa ao canvas) copiado 1:1, sem suavização, para uma tela de rascunho; null sem palco pintado. */
function stageImage(): string | null {
  const paint = document.querySelector<HTMLCanvasElement>('.stage-paint');
  const box = paint?.dataset.stageBox;
  if (!paint || !box) return null;
  const [bx, by, bw, bh] = box.split(' ').map((v) => Math.round(Number(v))) as [number, number, number, number];
  const x0 = Math.max(0, bx);
  const y0 = Math.max(0, by);
  const x1 = Math.min(paint.width, bx + bw);
  const y1 = Math.min(paint.height, by + bh);
  if (!(x1 > x0 && y1 > y0)) return null;
  const copy = newCanvas(x1 - x0, y1 - y0) as HTMLCanvasElement;
  const ctx = context2d(copy);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(paint, x0, y0, x1 - x0, y1 - y0, 0, 0, x1 - x0, y1 - y0);
  return copy.toDataURL('image/png');
}

/** Põe window.probeAcervo só com ?e2e na URL; `deps` é lido a cada chamada. */
export function installAcervoProbe(deps: () => AcervoProbeDeps): void {
  if (!new URLSearchParams(window.location.search).has('e2e')) return;
  window.probeAcervo = {
    async open(path) {
      const started = Date.now();
      for (;;) {
        let out: McpOutcome<McpFileDone>;
        try {
          out = await deps().open(path);
        } catch (error) {
          // O erro de um arquivo é resultado dele: fica guardado como o texto que a exceção deu.
          return { ok: false, error: `exceção: ${message(error)}` };
        }
        if (out.ok) return { ok: true, omitted: acervoOmittedText(out.value.omitted), missingFonts: [...(out.value.missingFonts ?? [])] };
        // A recusa por ação de arquivo em andamento não é resultado do arquivo: espera e tenta de novo; se não passa, é a sonda que falha.
        if (out.message !== MCP_FILE_BUSY_TEXT) return { ok: false, error: out.message };
        if (Date.now() - started > BUSY_WAIT_MS) throw new Error(`o Flush ficou ocupado com outra ação de arquivo por mais de ${BUSY_WAIT_MS / 1000} s`);
        await sleep(BUSY_RETRY_MS);
      }
    },

    async snapshot() {
      await frame();
      deps().goToFirstScene();
      const refused = deps().goToFirstFrame();
      if (refused !== null) throw new Error(`o quadro 1 não abriu: ${refused}`);
      deps().showFrame();
      const doc = deps().frontDocument();
      if (!doc) throw new Error('nenhum documento na frente');
      // Idempotentes: o Open já os esperou; aqui só garantem que o palco que vai ser recortado os tem.
      await ensureBitmaps(doc);
      await ensureFonts(doc);
      await settle();
      return { nfl: await documentText(doc), summary: acervoSummary(doc), stage: stageImage() };
    },

    async close() {
      const closing = deps().closeFront().then(() => true);
      for (let waited = 0; waited < CLOSE_WAIT_MS; waited += 50) {
        const done = await Promise.race([closing, sleep(50).then(() => false)]);
        // O documento teria mudado (um passo de Desfazer, um asterisco): a pergunta do Close denuncia.
        if (document.querySelector('.modal-backdrop')) throw new Error('o Close perguntou algo: o documento mudou durante a abertura');
        if (done) return;
      }
      throw new Error(`o Close não terminou em ${CLOSE_WAIT_MS / 1000} s`);
    },
  };
}

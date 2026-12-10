// A comparação de dois GIFs lidos: a estrutura (tela, repetições, quadros, atrasos, caixas) e a média por quadro da linha do tempo. Usada pelos
// testes e pela ação e2e `compareGif`. Puro; nada daqui entra no documento.

import { composeGifFrames, type GifFile } from './gif';
import type { RgbaImage } from './png';

const rgb = (c: string) => [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)] as const;

/** A imagem sobre `bg` (#rrggbb), opaca: cada canal arredonda(c·a + bg·(1 − a)) com o alfa direto (não pré-multiplicado). */
export function overBackground(image: RgbaImage, bg: string): RgbaImage {
  const [br, bgr, bb] = rgb(bg);
  const back = [br, bgr, bb];
  const out = new Uint8Array(image.data.length);
  for (let i = 0; i < image.data.length; i += 4) {
    const a = image.data[i + 3]! / 255;
    for (let c = 0; c < 3; c++) out[i + c] = Math.round(image.data[i + c]! * a + back[c]! * (1 - a));
    out[i + 3] = 255;
  }
  return { width: image.width, height: image.height, data: out };
}

/** Média da diferença por canal (RGB) de duas imagens do mesmo tamanho, as duas sobre `bg` (tamanhos diferentes: erro). */
export function meanOverBackground(a: RgbaImage, b: RgbaImage, bg: string): number {
  if (a.width !== b.width || a.height !== b.height) throw new Error(`Imagens de tamanhos diferentes: ${a.width}x${a.height} e ${b.width}x${b.height}`);
  const [x, y] = [overBackground(a, bg), overBackground(b, bg)];
  let sum = 0;
  const n = a.width * a.height;
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) sum += Math.abs(x.data[i * 4 + c]! - y.data[i * 4 + c]!);
  return n === 0 ? 0 : sum / (n * 3);
}

/**
 * Para cada quadro da linha do tempo (0..frameCount−1), o índice do quadro do GIF que o mostra: cada quadro do GIF vale
 * round(atraso / floor(100/fps)) quadros (1 quando o atraso por quadro é 0); faltando, o último.
 */
export function gifTimelineFrames(gif: GifFile, frameCount: number, fps: number): number[] {
  const per = Math.floor(100 / fps);
  const out: number[] = [];
  gif.frames.forEach((f, i) => {
    const n = per === 0 ? 1 : Math.round((f.delay ?? 0) / per);
    for (let k = 0; k < n; k++) out.push(i);
  });
  const last = Math.max(0, gif.frames.length - 1);
  return Array.from({ length: frameCount }, (_, t) => out[t] ?? last);
}

export interface GifStructureOptions {
  /** Px de tolerância em cada lado da caixa; null = não compara caixas (padrão 0). */
  readonly boxTolerance?: number | null;
  /** Compara o tamanho da tabela e o índice transparente (padrão true). */
  readonly table?: boolean;
  /** Compara o índice de fundo (padrão true). */
  readonly background?: boolean;
}

/** Tela, repetições, quantos quadros e, por quadro, atraso, descarte, entrelaçamento, índice transparente declarado e caixa; sem a versão do cabeçalho nem os bytes. Vazio = iguais. */
export function gifStructureDifferences(ours: GifFile, ref: GifFile, opts: GifStructureOptions = {}): string[] {
  const tolerance = opts.boxTolerance === undefined ? 0 : opts.boxTolerance;
  const table = opts.table ?? true;
  const background = opts.background ?? true;
  const out: string[] = [];
  const cmp = (what: string, a: unknown, b: unknown) => {
    if (a !== b) out.push(`${what}: ${String(a)} contra ${String(b)} (o original)`);
  };
  cmp('largura', ours.width, ref.width);
  cmp('altura', ours.height, ref.height);
  cmp('repetições', ours.loop, ref.loop);
  if (table) cmp('tamanho da tabela', ours.globalTable?.size ?? null, ref.globalTable?.size ?? null);
  if (background) cmp('índice de fundo', ours.backgroundIndex, ref.backgroundIndex);
  cmp('quadros', ours.frames.length, ref.frames.length);
  const n = Math.min(ours.frames.length, ref.frames.length);
  for (let i = 0; i < n; i++) {
    const [a, b] = [ours.frames[i]!, ref.frames[i]!];
    const q = `quadro ${i + 1}`;
    cmp(`${q} atraso`, a.delay, b.delay);
    cmp(`${q} descarte`, a.disposal, b.disposal);
    cmp(`${q} entrelaçado`, a.interlace, b.interlace);
    if (table) cmp(`${q} índice transparente`, a.transparentIndex, b.transparentIndex);
    if (tolerance !== null) {
      const near = (x: number, y: number) => Math.abs(x - y) <= tolerance;
      const [ar, br, ab, bb] = [a.left + a.width, b.left + b.width, a.top + a.height, b.top + b.height];
      if (!near(a.left, b.left) || !near(a.top, b.top) || !near(ar, br) || !near(ab, bb)) {
        out.push(`${q} caixa: ${a.left},${a.top} ${a.width}x${a.height} contra ${b.left},${b.top} ${b.width}x${b.height} (o original)`);
      }
    }
  }
  return out;
}

/** A média por canal de cada quadro da linha do tempo: os quadros compostos dos dois GIFs (gifTimelineFrames) sobre `bg`. */
export function gifFrameMeans(a: GifFile, b: GifFile, frameCount: number, fps: number, bg: string): number[] {
  const [ca, cb] = [composeGifFrames(a), composeGifFrames(b)];
  const [ia, ib] = [gifTimelineFrames(a, frameCount, fps), gifTimelineFrames(b, frameCount, fps)];
  return ia.map((x, t) => meanOverBackground(ca[x]!, cb[ib[t]!]!, bg));
}

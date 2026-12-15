// A cor que o original dá a cada índice de cor do arquivo (código 62), 1 a 255: dado medido, não uma regra. Sem 62, BYBLOCK (0), BYLAYER (256) e o que sai da faixa: preto.
// Além do original, a cor verdadeira (420) manda sobre o índice e a transparência (440) dá o alfa; dentro de um bloco o BYBLOCK (62 = 0, 440 de tipo 1) toma a pintura do INSERT que o chama.
import type { DxfPaintCodes } from './dxfParse';

/** A cor que o original dá a cada índice 1 a 255 (DXF_ACI_COLORS[i - 1]), "#rrggbb" canônica. */
export const DXF_ACI_COLORS: readonly string[] = [
  '#ff0000', '#ffff00', '#00ff00', '#00ffff', '#0000ff', '#ff00ff', '#000000', '#6d6d6d',
  '#b5b5b5', '#ff0000', '#ff7f7f', '#a50000', '#a55252', '#7f0000', '#7f3f3f', '#4c0000',
  '#4c2626', '#260000', '#261313', '#ff3f00', '#ff9f7f', '#a52900', '#a56752', '#7f1f00',
  '#7f4f3f', '#4c1300', '#4c2f26', '#260900', '#261713', '#ff7f00', '#ffbf7f', '#a55200',
  '#a57c52', '#7f3f00', '#7f5f3f', '#4c2600', '#4c3926', '#261300', '#261c13', '#ffbf00',
  '#ffdf7f', '#a57c00', '#a59152', '#7f5f00', '#7f6f3f', '#4c3900', '#4c4226', '#261c00',
  '#262113', '#ffff00', '#ffff7f', '#a5a500', '#a5a552', '#7f7f00', '#7f7f3f', '#4c4c00',
  '#4c4c26', '#262600', '#262613', '#bfff00', '#dfff7f', '#7ca500', '#91a552', '#5f7f00',
  '#6f7f3f', '#394c00', '#424c26', '#1c2600', '#212613', '#7fff00', '#bfff7f', '#52a500',
  '#7ca552', '#3f7f00', '#5f7f3f', '#264c00', '#394c26', '#132600', '#1c2613', '#3fff00',
  '#9fff7f', '#29a500', '#67a552', '#1f7f00', '#4f7f3f', '#134c00', '#2f4c26', '#092600',
  '#172613', '#00ff00', '#7fff7f', '#00a500', '#52a552', '#007f00', '#3f7f3f', '#004c00',
  '#264c26', '#002600', '#132613', '#00ff3f', '#7fff9f', '#00a529', '#52a567', '#007f1f',
  '#3f7f4f', '#004c13', '#264c2f', '#002609', '#132617', '#00ff7f', '#7fffbf', '#00a552',
  '#52a57c', '#007f3f', '#3f7f5f', '#004c26', '#264c39', '#002613', '#13261c', '#00ffbf',
  '#7fffdf', '#00a57c', '#52a591', '#007f5f', '#3f7f6f', '#004c39', '#264c42', '#00261c',
  '#132621', '#00ffff', '#7fffff', '#00a5a5', '#52a5a5', '#007f7f', '#3f7f7f', '#004c4c',
  '#264c4c', '#002626', '#132626', '#00bfff', '#7fdfff', '#007ca5', '#5291a5', '#005f7f',
  '#3f6f7f', '#00394c', '#26424c', '#001c26', '#132126', '#007fff', '#7fbfff', '#0052a5',
  '#527ca5', '#003f7f', '#3f5f7f', '#00264c', '#26394c', '#001326', '#131c26', '#003fff',
  '#7f9fff', '#0029a5', '#5267a5', '#001f7f', '#3f4f7f', '#00134c', '#262f4c', '#000926',
  '#131726', '#0000ff', '#7f7fff', '#0000a5', '#5252a5', '#00007f', '#3f3f7f', '#00004c',
  '#26264c', '#000026', '#131326', '#3f00ff', '#9f7fff', '#2900a5', '#6752a5', '#1f007f',
  '#4f3f7f', '#13004c', '#2f264c', '#090026', '#171326', '#7f00ff', '#bf7fff', '#5200a5',
  '#7c52a5', '#3f007f', '#5f3f7f', '#26004c', '#39264c', '#130026', '#1c1326', '#bf00ff',
  '#df7fff', '#7c00a5', '#9152a5', '#5f007f', '#6f3f7f', '#39004c', '#42264c', '#1c0026',
  '#211326', '#ff00ff', '#ff7fff', '#a500a5', '#a552a5', '#7f007f', '#7f3f7f', '#4c004c',
  '#4c264c', '#260026', '#261326', '#ff00bf', '#ff7fdf', '#a5007c', '#a55291', '#7f005f',
  '#7f3f6f', '#4c0039', '#4c2642', '#26001c', '#261321', '#ff007f', '#ff7fbf', '#a50052',
  '#a5527c', '#7f003f', '#7f3f5f', '#4c0026', '#4c2639', '#260013', '#26131c', '#ff003f',
  '#ff7f9f', '#a50029', '#a55267', '#7f001f', '#7f3f4f', '#4c0013', '#4c262f', '#260009',
  '#261317', '#545454', '#767676', '#989898', '#bababa', '#dcdcdc', '#ffffff',
];

const BLACK = '#000000';

/** 1 a 255 pela tabela; 0 (BYBLOCK), 256 (BYLAYER), negativo, fora da faixa, não inteiro e null: '#000000'. */
export function dxfColor(index: number | null): string {
  if (index === null || !Number.isInteger(index) || index < 1 || index > 255) return BLACK;
  return DXF_ACI_COLORS[index - 1]!;
}

/** O bit do `440` que diz "transparência por valor"; o byte de baixo é o alfa (255 opaco). */
const TRANSPARENCY_BY_VALUE = 0x02000000;
/** Os dois bits de tipo do `440`: 1 = BYBLOCK, 2 = por valor (0 = BYLAYER). */
const TRANSPARENCY_KIND = 0x03000000;
const TRANSPARENCY_BYBLOCK = 0x01000000;

/** O que um INSERT passa adiante para o BYBLOCK de dentro: a cor 0xRRGGBB e o alfa 0..255. */
export interface DxfBlockPaint {
  readonly rgb: number;
  readonly alpha: number;
}
/** O BYBLOCK no nível do arquivo, que não está dentro de bloco nenhum: preto e opaco. */
export const DXF_TOP_PAINT: DxfBlockPaint = { rgb: 0, alpha: 255 };

/** O índice (62) é BYBLOCK (0) e não há cor verdadeira por cima. */
export const isByBlockColor = (codes: DxfPaintCodes): boolean => codes.rgb === undefined && codes.color === 0;
/** A transparência (440) é BYBLOCK. */
export const isByBlockAlpha = (codes: DxfPaintCodes): boolean => codes.transparency !== undefined && (codes.transparency & TRANSPARENCY_KIND) === TRANSPARENCY_BYBLOCK;

/** A cor 0xRRGGBB: o 420 manda sobre o 62; o 62 em 0 (BYBLOCK) é a cor que o INSERT passa; o resto, pela tabela (BYLAYER e ausente: preto). */
function rgbOf(codes: DxfPaintCodes, byBlock: DxfBlockPaint | undefined): number {
  if (codes.rgb !== undefined) return codes.rgb & 0xffffff;
  if (codes.color === 0 && byBlock) return byBlock.rgb;
  return parseInt(dxfColor(codes.color).slice(1), 16);
}

/** O alfa 0..255: o 440 por valor dá o do byte baixo, BYBLOCK o que o INSERT passa; BYLAYER, ausente e o resto são opacos. */
function alphaOf(codes: DxfPaintCodes, byBlock: DxfBlockPaint | undefined): number {
  const t = codes.transparency;
  if (t === undefined) return 255;
  if ((t & TRANSPARENCY_BY_VALUE) !== 0) return t & 0xff;
  if (byBlock && isByBlockAlpha(codes)) return byBlock.alpha;
  return 255;
}

/**
 * A cor canônica ("#rrggbb" ou "#rrggbbaa") de uma entidade: o 420 manda sobre o 62 (dxfColor); o 440 com 0x02000000 dá o alfa, e BYLAYER ou ausente são opacos. `byBlock` é o que o INSERT de fora
 * passa para o BYBLOCK (cor 62 = 0 e transparência 0x01000000); sem ele, BYBLOCK é preto e opaco, como no nível do arquivo.
 */
export function dxfPaint(codes: DxfPaintCodes, byBlock?: DxfBlockPaint): string {
  const base = `#${rgbOf(codes, byBlock).toString(16).padStart(6, '0')}`;
  const alpha = alphaOf(codes, byBlock);
  return alpha === 0xff ? base : `${base}${alpha.toString(16).padStart(2, '0')}`;
}

/** O que a entidade (um INSERT ou uma cota) passa adiante para o BYBLOCK do bloco que ela chama: a própria pintura dela, com o BYBLOCK dela resolvido pelo que veio de fora. */
export function dxfBlockPaint(codes: DxfPaintCodes, byBlock: DxfBlockPaint): DxfBlockPaint {
  return { rgb: rgbOf(codes, byBlock), alpha: alphaOf(codes, byBlock) };
}

/** Os canais de cada cor da tabela, na ordem dos índices, para a busca da cor mais perto sem refazer o parse. */
const ACI_CHANNELS: readonly (readonly [number, number, number])[] = DXF_ACI_COLORS.map((c) => [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)]);

/**
 * O índice (1 a 255) da cor da tabela mais perto de `color` ("#rrggbb" ou "#rrggbbaa", o alfa é ignorado) pela soma das diferenças absolutas de R, G e B, como o
 * original ao gravar; empate fica no menor índice (o vermelho puro é 1, não 10). Cor que não é hexadecimal vira preto (7).
 */
export function nearestDxfColor(color: string): number {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})(?:[0-9a-f]{2})?$/i.exec(color);
  if (!m) return 7;
  const [r, g, b] = [parseInt(m[1]!, 16), parseInt(m[2]!, 16), parseInt(m[3]!, 16)];
  let best = 1;
  let bestDistance = Infinity;
  ACI_CHANNELS.forEach(([cr, cg, cb], i) => {
    const d = Math.abs(cr - r) + Math.abs(cg - g) + Math.abs(cb - b);
    if (d < bestDistance) {
      bestDistance = d;
      best = i + 1;
    }
  });
  return best;
}

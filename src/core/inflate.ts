// DEFLATE bruto (RFC 1951), escrito a partir da RFC. Síncrono e com teto de saída: o `importFla` é síncrono e chamado do renderer, do main e dos testes, e o
// `DecompressionStream` é assíncrono e sem teto (entrada hostil). Nunca aloca mais que `maxOutput`.

export type InflateProblem = 'data' | 'cut' | 'too-big';

export class InflateError extends Error {
  readonly problem: InflateProblem;
  constructor(problem: InflateProblem, message: string) {
    super(message);
    this.name = 'InflateError';
    this.problem = problem;
  }
}

const LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LENGTH_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const CODE_LENGTH_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

/** Código de Huffman canônico: contagem por comprimento e símbolos na ordem do código. */
interface Huffman {
  readonly count: Uint16Array; // 16
  readonly symbols: Uint16Array;
}

function huffman(lengths: ArrayLike<number>, n: number): Huffman {
  const count = new Uint16Array(16);
  for (let i = 0; i < n; i++) count[lengths[i]!]!++;
  // Conjunto de comprimentos sobre-assinado: nenhum código válido (o incompleto é aceito, como no zlib, e só falha se o código ausente aparecer).
  let left = 1;
  for (let len = 1; len < 16; len++) {
    left = (left << 1) - count[len]!;
    if (left < 0) throw new InflateError('data', 'Códigos de Huffman sobre-assinados');
  }
  const offs = new Uint16Array(16);
  for (let len = 1; len < 15; len++) offs[len + 1] = offs[len]! + count[len]!;
  const symbols = new Uint16Array(n);
  for (let i = 0; i < n; i++) if (lengths[i] !== 0) symbols[offs[lengths[i]!]!++] = i;
  return { count, symbols };
}

let fixedLit: Huffman | null = null;
let fixedDist: Huffman | null = null;

/** DEFLATE bruto (sem cabeçalho zlib). Lança InflateError: 'too-big' assim que a saída passaria de `maxOutput`, 'cut' se a entrada acaba antes do último bloco, 'data' para código ou distância inválidos. */
export function inflateRaw(data: Uint8Array, maxOutput: number): Uint8Array {
  let out = new Uint8Array(Math.min(maxOutput, Math.max(1024, data.length * 4)));
  let outPos = 0;
  let inPos = 0;
  let bitBuf = 0;
  let bitCnt = 0;

  const bits = (need: number): number => {
    while (bitCnt < need) {
      if (inPos >= data.length) throw new InflateError('cut', 'A entrada acabou antes do fim dos dados');
      bitBuf |= data[inPos++]! << bitCnt;
      bitCnt += 8;
    }
    const v = bitBuf & ((1 << need) - 1);
    bitBuf >>>= need;
    bitCnt -= need;
    return v;
  };

  const grow = (extra: number): void => {
    if (outPos + extra > maxOutput) throw new InflateError('too-big', 'A saída passaria do teto');
    if (outPos + extra <= out.length) return;
    const next = new Uint8Array(Math.min(maxOutput, Math.max(out.length * 2, outPos + extra)));
    next.set(out.subarray(0, outPos));
    out = next;
  };

  const decode = (h: Huffman): number => {
    let code = 0;
    let first = 0;
    let index = 0;
    for (let len = 1; len < 16; len++) {
      code |= bits(1);
      const c = h.count[len]!;
      if (code - c < first) return h.symbols[index + (code - first)]!;
      index += c;
      first = (first + c) << 1;
      code <<= 1;
    }
    throw new InflateError('data', 'Código de Huffman inválido');
  };

  const codes = (lit: Huffman, dist: Huffman): void => {
    for (;;) {
      const sym = decode(lit);
      if (sym < 256) {
        grow(1);
        out[outPos++] = sym;
      } else if (sym === 256) {
        return;
      } else {
        const li = sym - 257;
        if (li >= 29) throw new InflateError('data', 'Código de comprimento inválido');
        const len = LENGTH_BASE[li]! + bits(LENGTH_EXTRA[li]!);
        const di = decode(dist);
        if (di >= 30) throw new InflateError('data', 'Código de distância inválido');
        const d = DIST_BASE[di]! + bits(DIST_EXTRA[di]!);
        if (d > outPos) throw new InflateError('data', 'Distância além do começo da saída');
        grow(len);
        for (let i = 0; i < len; i++, outPos++) out[outPos] = out[outPos - d]!;
      }
    }
  };

  let last = 0;
  do {
    last = bits(1);
    const type = bits(2);
    if (type === 0) {
      bitBuf = 0;
      bitCnt = 0;
      if (inPos + 4 > data.length) throw new InflateError('cut', 'Bloco stored cortado');
      const len = data[inPos]! | (data[inPos + 1]! << 8);
      const nlen = data[inPos + 2]! | (data[inPos + 3]! << 8);
      if (len !== (~nlen & 0xffff)) throw new InflateError('data', 'LEN e NLEN do bloco stored não batem');
      inPos += 4;
      if (inPos + len > data.length) throw new InflateError('cut', 'Bloco stored cortado');
      grow(len);
      out.set(data.subarray(inPos, inPos + len), outPos);
      outPos += len;
      inPos += len;
    } else if (type === 1) {
      if (!fixedLit || !fixedDist) {
        const l = new Uint8Array(288);
        l.fill(8, 0, 144);
        l.fill(9, 144, 256);
        l.fill(7, 256, 280);
        l.fill(8, 280, 288);
        fixedLit = huffman(l, 288);
        fixedDist = huffman(new Uint8Array(30).fill(5), 30);
      }
      codes(fixedLit, fixedDist);
    } else if (type === 2) {
      const nlen = bits(5) + 257;
      const ndist = bits(5) + 1;
      const ncode = bits(4) + 4;
      if (nlen > 286 || ndist > 30) throw new InflateError('data', 'Tabelas dinâmicas grandes demais');
      const lengths = new Uint8Array(320);
      for (let i = 0; i < ncode; i++) lengths[CODE_LENGTH_ORDER[i]!] = bits(3);
      const lencode = huffman(lengths, 19);
      lengths.fill(0);
      let index = 0;
      while (index < nlen + ndist) {
        const sym = decode(lencode);
        if (sym < 16) {
          lengths[index++] = sym;
        } else {
          let prev = 0;
          let rep: number;
          if (sym === 16) {
            if (index === 0) throw new InflateError('data', 'Repetição sem comprimento anterior');
            prev = lengths[index - 1]!;
            rep = 3 + bits(2);
          } else if (sym === 17) rep = 3 + bits(3);
          else rep = 11 + bits(7);
          if (index + rep > nlen + ndist) throw new InflateError('data', 'Repetição passa do fim da tabela');
          while (rep--) lengths[index++] = prev;
        }
      }
      if (lengths[256] === 0) throw new InflateError('data', 'Sem código de fim de bloco');
      codes(huffman(lengths.subarray(0, nlen), nlen), huffman(lengths.subarray(nlen, nlen + ndist), ndist));
    } else {
      throw new InflateError('data', 'Tipo de bloco 3 não existe');
    }
  } while (!last);
  return out.slice(0, outPos);
}

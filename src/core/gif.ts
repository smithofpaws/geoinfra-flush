// O formato GIF, sem regra do original: o escritor GIF89a (cabeçalho, tela lógica, tabela global, NETSCAPE2.0, extensão de controle, descritor,
// LZW em sub-blocos, entrelaçamento) e o leitor (`readGif`, `composeGifFrames`) que as ferramentas e os testes usam para ler o GIF do original e o nosso.
// Escrito do zero pela especificação pública do formato. Puro e sem estado entre chamadas.

import type { RgbaImage } from './png';

/** A tela lógica e o que vem antes dos quadros. */
export interface GifScreen {
  readonly width: number;
  readonly height: number;
  /** Tabela global: 3 bytes por cor, de 2 a 256 cores, potência de 2. */
  readonly palette: Uint8Array;
  readonly backgroundIndex: number;
  /** NETSCAPE2.0: repetições (0 = para sempre); null = sem a extensão (toca uma vez). */
  readonly loop: number | null;
}

/** Um quadro: os índices da caixa (largura × altura, linha a linha) e a extensão de controle. */
export interface GifImage {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly indices: Uint8Array;
  /** Centésimos de segundo, 0 a 65535. */
  readonly delay: number;
  /** 1 = não apagar; 2 = voltar ao fundo. */
  readonly disposal: 1 | 2;
  /** null = sem índice transparente. */
  readonly transparentIndex: number | null;
  readonly interlace: boolean;
}

const concat = (parts: readonly Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

const u16 = (n: number): number[] => [n & 255, (n >> 8) & 255];
/** log2 de uma potência de 2. */
const log2 = (n: number): number => 31 - Math.clz32(n);

/** "GIF89a", descritor da tela (tabela global, sem ordenação, aspecto 0) + tabela + NETSCAPE2.0 (se loop !== null). */
export function gifHeader(screen: GifScreen): Uint8Array {
  const size = screen.palette.length / 3;
  if (size < 2 || size > 256 || (size & (size - 1)) !== 0) throw new Error(`Tabela de cores do GIF com ${size} entradas (precisa ser potência de 2, de 2 a 256)`);
  // A resolução de cor segue a que o original gravou (7 nas tabelas de 16 e 256, 3 nas outras); os visualizadores não a usam.
  const resolution = size === 16 || size === 256 ? 7 : 3;
  const parts: Uint8Array[] = [
    new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, ...u16(screen.width), ...u16(screen.height), 0x80 | ((resolution - 1) << 4) | (log2(size) - 1), screen.backgroundIndex, 0]),
    screen.palette,
  ];
  if (screen.loop !== null) {
    parts.push(new Uint8Array([0x21, 0xff, 11, ...'NETSCAPE2.0'.split('').map((c) => c.charCodeAt(0)), 3, 1, ...u16(screen.loop), 0]));
  }
  return concat(parts);
}

/** 0x3B. */
export const GIF_TRAILER: Uint8Array = new Uint8Array([0x3b]);

/** LZW do GIF (códigos de tamanho variável, LSB primeiro, limpar no começo e quando o dicionário chega a 4096, fim de informação). */
export function lzwCompress(indices: Uint8Array, minCodeSize: number): Uint8Array {
  // Saída crescente: o LZW de uma imagem de 8000 x 8000 passa de dezenas de MB, então nada de array de números.
  let out = new Uint8Array(Math.max(1024, indices.length >> 1));
  let length = 0;
  let acc = 0;
  let bits = 0;
  const emit = (code: number, size: number) => {
    acc |= code << bits;
    bits += size;
    while (bits >= 8) {
      if (length === out.length) {
        const bigger = new Uint8Array(out.length * 2);
        bigger.set(out);
        out = bigger;
      }
      out[length++] = acc & 255;
      acc >>>= 8;
      bits -= 8;
    }
  };
  const clear = 1 << minCodeSize;
  const eoi = clear + 1;
  let size = minCodeSize + 1;
  let next = eoi + 1;
  // Dicionário: tabela de hash aberta (chave = prefixo << 8 | símbolo), no máximo 4096 entradas em 16384 posições.
  const keys = new Int32Array(16384).fill(-1);
  const values = new Int16Array(16384);
  const find = (key: number): number => {
    let h = Math.imul(key, 0x9e3779b1) >>> 18;
    while (keys[h] !== -1) {
      if (keys[h] === key) return h;
      h = (h + 1) & 16383;
    }
    return -h - 1;
  };
  emit(clear, size);
  if (indices.length > 0) {
    let prefix = indices[0]!;
    for (let i = 1; i < indices.length; i++) {
      const symbol = indices[i]!;
      const key = (prefix << 8) | symbol;
      const slot = find(key);
      if (slot >= 0) {
        prefix = values[slot]!;
        continue;
      }
      emit(prefix, size);
      if (next === 4096) {
        emit(clear, size);
        keys.fill(-1);
        next = eoi + 1;
        size = minCodeSize + 1;
      } else {
        // A entrada de código 2^size já pede um bit a mais no código seguinte.
        if (next >= 1 << size) size++;
        keys[-slot - 1] = key;
        values[-slot - 1] = next++;
      }
      prefix = symbol;
    }
    emit(prefix, size);
    // O leitor acrescenta uma entrada a cada código lido (menos o primeiro depois de um clear): o fim de informação já vem no tamanho dele.
    if (next >= 1 << size && size < 12) size++;
  }
  emit(eoi, size);
  if (bits > 0) emit(0, 8 - bits);
  return out.slice(0, length);
}

/** Entrelaçado: as linhas na ordem das quatro passadas (0 de 8 em 8, 4 de 8 em 8, 2 de 4 em 4, 1 de 2 em 2). */
function interlaceRows(indices: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(indices.length);
  let row = 0;
  for (const [start, step] of [[0, 8], [4, 8], [2, 4], [1, 2]] as const) {
    for (let y = start; y < h; y += step) out.set(indices.subarray(y * w, y * w + w), row++ * w);
  }
  return out;
}

/** Extensão de controle + descritor (entrelaçado se pedido) + código mínimo max(2, log2(tamanho)) + LZW em sub-blocos de até 255 bytes + 0. */
export function gifImage(image: GifImage, tableSize: number): Uint8Array {
  const { width, height } = image;
  if (image.indices.length !== width * height) throw new Error('Quadro do GIF com índices que não cabem na caixa');
  const minCodeSize = Math.max(2, log2(tableSize));
  const rows = image.interlace ? interlaceRows(image.indices, width, height) : image.indices;
  const lzw = lzwCompress(rows, minCodeSize);
  const control = [0x21, 0xf9, 4, (image.disposal << 2) | (image.transparentIndex !== null ? 1 : 0), ...u16(image.delay), image.transparentIndex ?? 0, 0];
  const descriptor = [0x2c, ...u16(image.left), ...u16(image.top), ...u16(width), ...u16(height), image.interlace ? 0x40 : 0];
  const parts: Uint8Array[] = [new Uint8Array([...control, ...descriptor, minCodeSize])];
  for (let at = 0; at < lzw.length; at += 255) {
    const block = lzw.subarray(at, at + 255);
    parts.push(new Uint8Array([block.length]), block);
  }
  parts.push(new Uint8Array([0]));
  return concat(parts);
}

// ---- Leitor ----

export interface GifFrame {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly interlace: boolean;
  readonly localTable: { readonly size: number; readonly sorted: boolean; readonly colors: readonly string[] } | null;
  readonly delay: number | null;
  readonly disposal: number | null;
  readonly transparentIndex: number | null;
  readonly userInput: boolean | null;
  readonly minCodeSize: number;
  readonly dataBytes: number;
  /** Já desentrelaçados. */
  readonly indices: Uint8Array;
}
export interface GifFile {
  readonly version: string;
  readonly width: number;
  readonly height: number;
  readonly globalTable: { readonly size: number; readonly sorted: boolean; readonly colorResolution: number; readonly colors: readonly string[] } | null;
  readonly backgroundIndex: number;
  readonly aspect: number;
  /** Repetições da NETSCAPE2.0; null = sem a extensão. */
  readonly loop: number | null;
  readonly comments: readonly string[];
  readonly blocks: readonly string[];
  readonly frames: readonly GifFrame[];
  readonly trailer: boolean;
}

const hex = (r: number, g: number, b: number) => '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');

function readTable(d: Uint8Array, pos: number, size: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < size; i++) out.push(hex(d[pos + 3 * i]!, d[pos + 3 * i + 1]!, d[pos + 3 * i + 2]!));
  return out;
}

function subBlocks(d: Uint8Array, pos: number): { data: Uint8Array; end: number } {
  const parts: Uint8Array[] = [];
  while (d[pos]! !== 0) {
    const len = d[pos]!;
    parts.push(d.subarray(pos + 1, pos + 1 + len));
    pos += 1 + len;
  }
  return { data: concat(parts), end: pos + 1 };
}

/** LZW do GIF desfeito até `count` índices. */
function lzwExpand(data: Uint8Array, minCodeSize: number, count: number): Uint8Array {
  const out = new Uint8Array(count);
  const clear = 1 << minCodeSize;
  const eoi = clear + 1;
  const prefix = new Int32Array(4096);
  const suffix = new Uint8Array(4096);
  const first = new Uint8Array(4096);
  for (let i = 0; i < clear; i++) {
    prefix[i] = -1;
    suffix[i] = i;
    first[i] = i;
  }
  let size = minCodeSize + 1;
  let next = eoi + 1;
  let prev = -1;
  let o = 0;
  let bits = 0;
  let acc = 0;
  let p = 0;
  const stack = new Uint8Array(4097);
  while (o < count) {
    while (bits < size) {
      if (p >= data.length) return out;
      acc |= data[p++]! << bits;
      bits += 8;
    }
    const code = acc & ((1 << size) - 1);
    acc >>>= size;
    bits -= size;
    if (code === clear) {
      size = minCodeSize + 1;
      next = eoi + 1;
      prev = -1;
      continue;
    }
    if (code === eoi) break;
    let cur = code;
    if (prev !== -1 && next < 4096) {
      // Entrada nova = a anterior + o primeiro símbolo da atual (ou da própria anterior, quando o código é o que nasce agora).
      prefix[next] = prev;
      suffix[next] = code < next ? first[code]! : first[prev]!;
      first[next] = first[prev]!;
      next++;
      if (next === 1 << size && size < 12) size++;
    }
    if (cur >= next) throw new Error(`código LZW ${cur} além do dicionário (${next})`);
    let sp = 0;
    while (cur !== -1) {
      stack[sp++] = suffix[cur]!;
      cur = prefix[cur]!;
    }
    while (sp > 0 && o < count) out[o++] = stack[--sp]!;
    prev = code;
  }
  return out;
}

function deinterlace(idx: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(idx.length);
  let row = 0;
  for (const [start, step] of [[0, 8], [4, 8], [2, 4], [1, 2]] as const) {
    for (let y = start; y < h; y += step) out.set(idx.subarray(row++ * w, row * w), y * w);
  }
  return out;
}

/** Erro com a posição em bloco desconhecido ou código LZW fora do dicionário. */
export function readGif(d: Uint8Array): GifFile {
  const version = String.fromCharCode(...d.subarray(0, 6));
  if (!version.startsWith('GIF')) throw new Error('Arquivo não é um GIF');
  const width = d[6]! | (d[7]! << 8);
  const height = d[8]! | (d[9]! << 8);
  const packed = d[10]!;
  let pos = 13;
  let globalTable: GifFile['globalTable'] = null;
  if (packed & 0x80) {
    const size = 2 << (packed & 7);
    globalTable = { size, sorted: !!(packed & 8), colorResolution: ((packed >> 4) & 7) + 1, colors: readTable(d, pos, size) };
    pos += 3 * size;
  }
  let loop: number | null = null;
  const comments: string[] = [];
  const blocks: string[] = [];
  const frames: GifFrame[] = [];
  let trailer = false;
  let gce: { delay: number; disposal: number; transparentIndex: number | null; userInput: boolean } | null = null;
  while (pos < d.length) {
    const b = d[pos]!;
    if (b === 0x3b) {
      trailer = true;
      blocks.push('trailer');
      break;
    }
    if (b === 0x21) {
      const label = d[pos + 1]!;
      if (label === 0xf9) {
        const p = d[pos + 3]!;
        gce = { disposal: (p >> 2) & 7, userInput: !!(p & 2), transparentIndex: p & 1 ? d[pos + 6]! : null, delay: d[pos + 4]! | (d[pos + 5]! << 8) };
        blocks.push(`GCE(delay=${gce.delay},disposal=${gce.disposal},transparent=${gce.transparentIndex})`);
        pos = subBlocks(d, pos + 2).end;
      } else if (label === 0xff) {
        const id = String.fromCharCode(...d.subarray(pos + 3, pos + 14));
        const sb = subBlocks(d, pos + 2);
        // O primeiro sub-bloco é o identificador (11 bytes); o seguinte, no NETSCAPE2.0, é 1, repetições (16 bits).
        if (id === 'NETSCAPE2.0') {
          const rest = sb.data.subarray(11);
          if (rest[0] === 1) loop = rest[1]! | (rest[2]! << 8);
        }
        blocks.push(`APP(${id}${id === 'NETSCAPE2.0' ? `,loop=${loop}` : ''})`);
        pos = sb.end;
      } else if (label === 0xfe) {
        const sb = subBlocks(d, pos + 2);
        comments.push(String.fromCharCode(...sb.data));
        blocks.push('COMMENT');
        pos = sb.end;
      } else {
        blocks.push(`EXT(0x${label.toString(16)})`);
        pos = subBlocks(d, pos + 2).end;
      }
    } else if (b === 0x2c) {
      const left = d[pos + 1]! | (d[pos + 2]! << 8);
      const top = d[pos + 3]! | (d[pos + 4]! << 8);
      const w = d[pos + 5]! | (d[pos + 6]! << 8);
      const h = d[pos + 7]! | (d[pos + 8]! << 8);
      const ip = d[pos + 9]!;
      pos += 10;
      let localTable: GifFrame['localTable'] = null;
      if (ip & 0x80) {
        const size = 2 << (ip & 7);
        localTable = { size, sorted: !!(ip & 0x20), colors: readTable(d, pos, size) };
        pos += 3 * size;
      }
      const minCodeSize = d[pos]!;
      const sb = subBlocks(d, pos + 1);
      pos = sb.end;
      let indices = lzwExpand(sb.data, minCodeSize, w * h);
      const interlace = !!(ip & 0x40);
      if (interlace) indices = deinterlace(indices, w, h);
      frames.push({ left, top, width: w, height: h, interlace, localTable, delay: gce?.delay ?? null, disposal: gce?.disposal ?? null, transparentIndex: gce?.transparentIndex ?? null, userInput: gce?.userInput ?? null, minCodeSize, dataBytes: sb.data.length, indices });
      blocks.push(`IMAGE(${left},${top},${w}x${h}${interlace ? ',interlace' : ''}${localTable ? `,lct=${localTable.size}` : ''})`);
      gce = null;
    } else throw new Error(`bloco desconhecido 0x${b.toString(16)} em ${pos}`);
  }
  return { version, width, height, globalTable, backgroundIndex: d[11]!, aspect: d[12]!, loop, comments, blocks, frames, trailer };
}

const rgb = (c: string) => [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)] as const;

/** Os quadros como um visualizador os mostra (tela começa transparente; descarte 2 volta a caixa a transparente, 3 ao anterior; pixel transparente = alfa 0). */
export function composeGifFrames(gif: GifFile): RgbaImage[] {
  const W = gif.width;
  const H = gif.height;
  let canvas = new Uint8Array(W * H * 4);
  const out: RgbaImage[] = [];
  for (const f of gif.frames) {
    const before = f.disposal === 3 ? canvas.slice() : null;
    const table = (f.localTable ?? gif.globalTable)!.colors.map(rgb);
    for (let y = 0; y < f.height; y++) {
      for (let x = 0; x < f.width; x++) {
        const X = f.left + x;
        const Y = f.top + y;
        if (X >= W || Y >= H) continue;
        const i = f.indices[y * f.width + x]!;
        if (i === f.transparentIndex) continue;
        const c = table[i] ?? [0, 0, 0];
        canvas.set([c[0], c[1], c[2], 255], (Y * W + X) * 4);
      }
    }
    out.push({ width: W, height: H, data: canvas.slice() });
    if (f.disposal === 2) {
      for (let y = f.top; y < f.top + f.height && y < H; y++) {
        for (let x = f.left; x < f.left + f.width && x < W; x++) canvas.fill(0, (y * W + x) * 4, (y * W + x) * 4 + 4);
      }
    } else if (f.disposal === 3 && before) canvas = before;
  }
  return out;
}

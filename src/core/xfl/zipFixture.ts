// Só para testes: monta um zip byte a byte, com as variantes e os defeitos que o contêiner do XFL tem de tratar. O DEFLATE vem de quem chama
// (o node:zlib dos testes: src/core não importa de fora).
import { crc32 } from '../crc32';

export interface ZipFixtureEntry {
  /** Texto (UTF-8 com o bit 11 se `utf8`) ou os bytes do nome. */
  readonly name: string | Uint8Array;
  readonly data?: Uint8Array | string;
  /** 0 = sem compressão, 8 = DEFLATE (padrão), outro número só muda o campo. */
  readonly method?: number;
  readonly utf8?: boolean;
  readonly flags?: number;
  /** Mentiras no diretório central. */
  readonly declaredSize?: number;
  readonly declaredCompressed?: number;
  readonly declaredCrc?: number;
  /** Bit 3: o cabeçalho local zera tamanhos e CRC e um descritor de dados vem depois. */
  readonly dataDescriptor?: boolean;
  /** Bytes crus no lugar dos dados compactados. */
  readonly rawPacked?: Uint8Array;
}
export interface ZipFixtureOptions {
  /** DEFLATE bruto: obrigatório para entrada de método 8 sem `rawPacked`. */
  readonly deflate?: (data: Uint8Array) => Uint8Array;
  /** Bytes antes do primeiro cabeçalho local (um `mimetype` órfão, por exemplo). */
  readonly prefix?: Uint8Array;
  /** Quanto somar ao tamanho declarado do diretório central no registro de fim. */
  readonly directorySizeError?: number;
  readonly comment?: string;
  /** Mentira no número de entradas do registro de fim. */
  readonly declaredCount?: number;
}

const enc = new TextEncoder();
const bytesOf = (d: Uint8Array | string | undefined): Uint8Array => (d === undefined ? new Uint8Array(0) : typeof d === 'string' ? enc.encode(d) : d);

function put16(a: number[], v: number): void {
  a.push(v & 255, (v >>> 8) & 255);
}
function put32(a: number[], v: number): void {
  a.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255);
}

export function buildZip(entries: readonly ZipFixtureEntry[], options: ZipFixtureOptions = {}): Uint8Array {
  const deflateOf = (d: Uint8Array): Uint8Array => {
    if (!options.deflate) throw new Error('buildZip: falta options.deflate');
    return options.deflate(d);
  };
  const out: number[] = [...(options.prefix ?? [])];
  const central: number[] = [];
  for (const e of entries) {
    const data = bytesOf(e.data);
    const method = e.method ?? 8;
    const packed = e.rawPacked ?? (method === 8 ? deflateOf(data) : data);
    const name = typeof e.name === 'string' ? enc.encode(e.name) : e.name;
    const flags = (e.flags ?? 0) | (e.utf8 ? 0x800 : 0) | (e.dataDescriptor ? 8 : 0);
    const crc = crc32(data);
    const offset = out.length;
    out.push(0x50, 0x4b, 3, 4);
    put16(out, 20);
    put16(out, flags);
    put16(out, method);
    put32(out, 0); // hora e data
    put32(out, e.dataDescriptor ? 0 : crc);
    put32(out, e.dataDescriptor ? 0 : packed.length);
    put32(out, e.dataDescriptor ? 0 : data.length);
    put16(out, name.length);
    put16(out, 0);
    out.push(...name);
    for (let i = 0; i < packed.length; i++) out.push(packed[i]!);
    if (e.dataDescriptor) {
      out.push(0x50, 0x4b, 7, 8);
      put32(out, crc);
      put32(out, packed.length);
      put32(out, data.length);
    }
    central.push(0x50, 0x4b, 1, 2);
    put16(central, 20);
    put16(central, 20);
    put16(central, flags);
    put16(central, method);
    put32(central, 0);
    put32(central, e.declaredCrc ?? crc);
    put32(central, e.declaredCompressed ?? packed.length);
    put32(central, e.declaredSize ?? data.length);
    put16(central, name.length);
    put16(central, 0);
    put16(central, 0);
    put16(central, 0);
    put16(central, 0);
    put32(central, 0);
    put32(central, offset);
    central.push(...name);
  }
  const dirOffset = out.length;
  out.push(...central);
  const comment = enc.encode(options.comment ?? '');
  out.push(0x50, 0x4b, 5, 6);
  put16(out, 0);
  put16(out, 0);
  put16(out, options.declaredCount ?? entries.length);
  put16(out, options.declaredCount ?? entries.length);
  put32(out, central.length + (options.directorySizeError ?? 0));
  put32(out, dirOffset);
  put16(out, comment.length);
  out.push(...comment);
  return Uint8Array.from(out);
}

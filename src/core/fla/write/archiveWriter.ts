// O espelho do ArchiveReader: primitivos little-endian, CString, cor, matriz e as marcas de objeto do CArchive do MFC.
// O formato vem; nada aqui conhece o modelo do documento.
import { LONG_INDEX_MARK } from '../archive';
import type { FlaMatrix } from '../elements';

/** O que o gravador não consegue escrever: stream grande demais, nome repetido, coordenada fora de int32, elemento que este não grava. */
export class FlaWriteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FlaWriteError';
  }
}

const hex2 = (n: number): string => n.toString(16).padStart(2, '0');

export class ArchiveWriter {
  private buffer = new Uint8Array(1024);
  private view = new DataView(this.buffer.buffer);
  private length = 0;
  /** Contador de classes e objetos da stream (começa em 1, como o do ArchiveReader). */
  private counter = 1;
  private readonly classes = new Map<string, number>();

  /** Quantos bytes já foram escritos. */
  get size(): number {
    return this.length;
  }

  private grow(n: number): void {
    const need = this.length + n;
    if (need <= this.buffer.length) return;
    let cap = this.buffer.length;
    while (cap < need) cap *= 2;
    const next = new Uint8Array(cap);
    next.set(this.buffer.subarray(0, this.length));
    this.buffer = next;
    this.view = new DataView(next.buffer);
  }

  u8(v: number): void {
    this.grow(1);
    this.buffer[this.length++] = v & 0xff;
  }
  u16(v: number): void {
    this.grow(2);
    this.view.setUint16(this.length, v & 0xffff, true);
    this.length += 2;
  }
  i16(v: number): void {
    if (!Number.isInteger(v) || v < -0x8000 || v > 0x7fff) throw new FlaWriteError(`Valor ${v} fora de int16.`);
    this.grow(2);
    this.view.setInt16(this.length, v, true);
    this.length += 2;
  }
  u32(v: number): void {
    if (!Number.isInteger(v) || v < 0 || v > 0xffffffff) throw new FlaWriteError(`Valor ${v} fora de uint32.`);
    this.grow(4);
    this.view.setUint32(this.length, v, true);
    this.length += 4;
  }
  i32(v: number): void {
    if (!Number.isInteger(v) || v < -0x80000000 || v > 0x7fffffff) throw new FlaWriteError(`Valor ${v} fora de int32.`);
    this.grow(4);
    this.view.setInt32(this.length, v, true);
    this.length += 4;
  }
  f32(v: number): void {
    this.grow(4);
    this.view.setFloat32(this.length, v, true);
    this.length += 4;
  }
  f64(v: number): void {
    this.grow(8);
    this.view.setFloat64(this.length, v, true);
    this.length += 8;
  }
  bytes(b: ArrayLike<number>): void {
    this.grow(b.length);
    for (let i = 0; i < b.length; i++) this.buffer[this.length + i] = b[i]! & 0xff;
    this.length += b.length;
  }
  /** n bytes iguais (zeros por padrão). */
  fill(n: number, value = 0): void {
    this.grow(n);
    this.buffer.fill(value, this.length, this.length + n);
    this.length += n;
  }

  /** `ff fe ff`, o tamanho em caracteres (u8; `ff` + u16; `ff ff` + u32) e UTF-16LE. */
  cstring(text: string): void {
    this.bytes([0xff, 0xfe, 0xff]);
    const n = text.length;
    if (n < 0xff) this.u8(n);
    else if (n < 0xffff) {
      this.u8(0xff);
      this.u16(n);
    } else {
      this.u8(0xff);
      this.u16(0xffff);
      this.u32(n);
    }
    for (let i = 0; i < n; i++) this.u16(text.charCodeAt(i));
  }

  /** O nome da stream dentro do Contents: u8 tamanho e UTF-16LE, sem o `ff fe ff`. */
  streamName(name: string): void {
    if (name.length > 0xff) throw new FlaWriteError(`Nome de stream com ${name.length} caracteres.`);
    this.u8(name.length);
    for (let i = 0; i < name.length; i++) this.u16(name.charCodeAt(i));
  }

  /** '#rrggbb' ou '#rrggbbaa' → R, G, B, A (alfa 255 sem o último par). */
  color(css: string): void {
    const m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(css);
    if (!m) throw new FlaWriteError(`Cor "${css}" fora do formato #rrggbb ou #rrggbbaa.`);
    const rgb = m[1]!;
    this.bytes([parseInt(rgb.slice(0, 2), 16), parseInt(rgb.slice(2, 4), 16), parseInt(rgb.slice(4, 6), 16), m[2] ? parseInt(m[2], 16) : 255]);
  }

  /** a, b, c, d a 1/65536 e tx, ty ao twip; o que cai fora de int32 lança. */
  matrix(m: FlaMatrix): void {
    for (let i = 0; i < 4; i++) this.i32(Math.round(m[i]! * 65536));
    this.i32(Math.round(m[4]));
    this.i32(Math.round(m[5]));
  }

  /**
   * Marca de objeto novo: classe nova = `ffff`, schema, tamanho e nome (a classe e o objeto ocupam dois índices); classe já vista = `8000 | índice`,
   * ou `7fff` + u32 (`0x80000000 + índice`) a partir do índice 0x7FFF.
   * Devolve o índice do objeto (o que uma referência posterior usa).
   */
  newObject(className: string, schema: 0 | 1 = 1): number {
    const seen = this.classes.get(className);
    if (seen !== undefined) {
      if (seen < LONG_INDEX_MARK) this.u16(0x8000 | seen);
      else {
        this.u16(LONG_INDEX_MARK);
        this.u32(0x80000000 + seen); // o `|` do JS daria negativo
      }
      return this.counter++;
    }
    this.u16(0xffff);
    this.u16(schema);
    this.u16(className.length);
    for (let i = 0; i < className.length; i++) this.u8(className.charCodeAt(i));
    this.classes.set(className, this.counter++);
    return this.counter++;
  }
  /** Referência a um objeto já escrito: u16 até 0x7FFE, `7fff` + u32 daí em diante. */
  ref(index: number): void {
    if (!Number.isInteger(index) || index < 1 || index > 0x7fffffff) throw new FlaWriteError(`Índice de referência ${index} inválido.`);
    if (index >= this.counter) throw new FlaWriteError(`Referência ${index} a objeto ainda não escrito.`);
    if (index < LONG_INDEX_MARK) this.u16(index);
    else {
      this.u16(LONG_INDEX_MARK);
      this.u32(index);
    }
  }
  nullObject(): void {
    this.u16(0);
  }

  finish(): Uint8Array {
    return this.buffer.slice(0, this.length);
  }
}

/** Para mensagens de erro e testes: os bytes em hex. */
export const hexOf = (b: ArrayLike<number>): string => Array.from({ length: b.length }, (_, i) => hex2(b[i]!)).join(' ');

// Leitor do CArchive do MFC: primitivos little-endian, CString, cor, matriz e as marcas de objeto.
// O formato vem dos bytes dos .fla do original; nada aqui é cópia de código do original.

/** Erro de leitura de um .fla: o byte da stream onde a hipótese não serviu. */
export class FlaReadError extends Error {
  readonly offset: number;
  constructor(message: string, offset: number) {
    super(`${message} (byte ${offset})`);
    this.name = 'FlaReadError';
    this.offset = offset;
  }
}

export type ObjectTag =
  | { readonly kind: 'null' }
  | { readonly kind: 'new'; readonly className: string; readonly index: number }
  | { readonly kind: 'ref'; readonly index: number; readonly target: unknown };

const hex2 = (n: number) => n.toString(16).padStart(2, '0');

/** u16 que anuncia o índice de 32 bits (classe já vista com o bit 31 ligado, senão referência). */
export const LONG_INDEX_MARK = 0x7fff;

export type RawObjectTag =
  | { readonly kind: 'null'; readonly size: 2 }
  | { readonly kind: 'newClass'; readonly size: 2 } // só os 2 bytes ff ff; schema, tamanho e nome vêm depois
  | { readonly kind: 'class'; readonly classIndex: number; readonly size: 2 | 6 }
  | { readonly kind: 'ref'; readonly index: number; readonly size: 2 | 6 };

/**
 * A marca de objeto em `at`, sem consumir nem registrar; null = os bytes acabam antes da marca inteira (2 ou 6 bytes).
 * Índice até 0x7FFE em 16 bits (bit 15 = objeto de classe já vista); de 0x7FFF em diante, `7fff` + u32 (bit 31 = classe).
 * `ff ff` é sempre classe nova, nunca a classe 0x7FFF.
 */
export function rawObjectTag(data: Uint8Array, at: number): RawObjectTag | null {
  if (at + 2 > data.length) return null;
  const w = data[at]! | (data[at + 1]! << 8);
  if (w === 0) return { kind: 'null', size: 2 };
  if (w === 0xffff) return { kind: 'newClass', size: 2 };
  if (w === LONG_INDEX_MARK) {
    if (at + 6 > data.length) return null;
    const v = (data[at + 2]! | (data[at + 3]! << 8) | (data[at + 4]! << 16) | (data[at + 5]! << 24)) >>> 0;
    return v >= 0x80000000 ? { kind: 'class', classIndex: v - 0x80000000, size: 6 } : { kind: 'ref', index: v, size: 6 };
  }
  if (w & 0x8000) return { kind: 'class', classIndex: w & 0x7fff, size: 2 };
  return { kind: 'ref', index: w, size: 2 };
}

export class ArchiveReader {
  pos = 0;
  readonly length: number;
  private readonly view: DataView;
  readonly data: Uint8Array;
  /** Contador de classes e objetos da stream (começa em 1). */
  private counter = 1;
  private readonly classes = new Map<number, string>();
  private readonly objects = new Map<number, unknown>();

  constructor(bytes: Uint8Array) {
    this.data = bytes;
    this.length = bytes.length;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  /** Quantos bytes faltam. */
  get remaining(): number {
    return this.length - this.pos;
  }

  private need(n: number): void {
    if (n < 0 || this.pos + n > this.length) throw new FlaReadError(`Fim da stream: faltam ${n} bytes`, this.pos);
  }

  u8(): number {
    this.need(1);
    return this.data[this.pos++]!;
  }
  u16(): number {
    this.need(2);
    const v = this.view.getUint16(this.pos, true);
    this.pos += 2;
    return v;
  }
  i16(): number {
    this.need(2);
    const v = this.view.getInt16(this.pos, true);
    this.pos += 2;
    return v;
  }
  u32(): number {
    this.need(4);
    const v = this.view.getUint32(this.pos, true);
    this.pos += 4;
    return v;
  }
  i32(): number {
    this.need(4);
    const v = this.view.getInt32(this.pos, true);
    this.pos += 4;
    return v;
  }
  f32(): number {
    this.need(4);
    const v = this.view.getFloat32(this.pos, true);
    this.pos += 4;
    return v;
  }
  f64(): number {
    this.need(8);
    const v = this.view.getFloat64(this.pos, true);
    this.pos += 8;
    return v;
  }
  bytes(n: number): Uint8Array {
    this.need(n);
    const out = this.data.subarray(this.pos, this.pos + n);
    this.pos += n;
    return out;
  }
  skip(n: number): void {
    this.need(n);
    this.pos += n;
  }
  /** Os próximos bytes (sem consumir); menos que n perto do fim. */
  peek(n: number): Uint8Array {
    return this.data.subarray(this.pos, Math.min(this.length, this.pos + n));
  }
  /** Lê os bytes esperados ou falha no byte onde diferem. */
  expect(...expected: number[]): void {
    for (const e of expected) {
      const at = this.pos;
      const got = this.u8();
      if (got !== e) throw new FlaReadError(`Esperado ${hex2(e)}, lido ${hex2(got)}`, at);
    }
  }

  /** Lê o byte de versão de um registro; falha se não estiver em `known`. */
  version(what: string, known: readonly number[]): number {
    const at = this.pos;
    const v = this.u8();
    if (!known.includes(v)) throw new FlaReadError(`${what}: versão 0x${hex2(v)} desconhecida`, at);
    return v;
  }

  /** `ff fe ff`, tamanho u8 (ff → u16, ffff → u32) e UTF-16LE. */
  cstring(): string {
    const at = this.pos;
    if (this.u8() !== 0xff || this.u8() !== 0xfe || this.u8() !== 0xff) throw new FlaReadError('CString sem o prefixo ff fe ff', at);
    let n = this.u8();
    if (n === 0xff) {
      n = this.u16();
      if (n === 0xffff) n = this.u32();
    }
    this.need(n * 2);
    let out = '';
    for (let i = 0; i < n; i++) out += String.fromCharCode(this.view.getUint16(this.pos + i * 2, true));
    this.pos += n * 2;
    return out;
  }

  /** R, G, B, A → '#rrggbb' (A = 255) ou '#rrggbbaa', a convenção de src/core/color.ts. */
  color(): string {
    const [r, g, b, a] = [this.u8(), this.u8(), this.u8(), this.u8()];
    return `#${hex2(r)}${hex2(g)}${hex2(b)}${a === 255 ? '' : hex2(a)}`;
  }

  /** a, b, c, d em 16.16 (como número) e tx, ty em twips. */
  matrix(): readonly [number, number, number, number, number, number] {
    const [a, b, c, d] = [this.i32() / 65536, this.i32() / 65536, this.i32() / 65536, this.i32() / 65536];
    return [a, b, c, d, this.i32(), this.i32()];
  }

  /** Lê a marca de objeto e registra classe nova e objeto novo no contador da stream; `bind` associa o objeto lido ao índice. */
  objectTag(): ObjectTag {
    const at = this.pos;
    const t = rawObjectTag(this.data, at);
    if (t === null) throw new FlaReadError(`Fim da stream: faltam ${Math.max(0, this.length - at) < 2 ? 2 : 6} bytes da marca`, at);
    if (t.kind === 'null') {
      this.pos += t.size;
      return { kind: 'null' };
    }
    if (t.kind === 'newClass') {
      this.pos += t.size;
      this.u16(); // schema
      const n = this.u16();
      const name = String.fromCharCode(...this.bytes(n));
      if (!/^[A-Za-z]\w*$/.test(name)) throw new FlaReadError(`Nome de classe inválido "${name}"`, at);
      this.classes.set(this.counter++, name);
      return { kind: 'new', className: name, index: this.counter++ };
    }
    if (t.kind === 'class') {
      const className = this.classes.get(t.classIndex);
      if (className === undefined) throw new FlaReadError(`Marca ${t.classIndex.toString(16)} fora das classes vistas`, at);
      this.pos += t.size;
      return { kind: 'new', className, index: this.counter++ };
    }
    if (!this.objects.has(t.index)) throw new FlaReadError(`Referência ${t.index} a objeto não lido`, at);
    this.pos += t.size;
    return { kind: 'ref', index: t.index, target: this.objects.get(t.index) };
  }

  bind(index: number, target: unknown): void {
    this.objects.set(index, target);
  }

  /** Lê uma lista de objetos terminada pelo nulo. */
  list<T>(read: (tag: ObjectTag & { kind: 'new' | 'ref' }) => T): T[] {
    const out: T[] = [];
    for (;;) {
      const tag = this.objectTag();
      if (tag.kind === 'null') return out;
      out.push(read(tag));
    }
  }

  /** Estado do contador (para a ressincronização desfazer o que uma tentativa registrou). */
  snapshot(): { pos: number; counter: number; classes: Map<number, string>; objects: Map<number, unknown> } {
    return { pos: this.pos, counter: this.counter, classes: new Map(this.classes), objects: new Map(this.objects) };
  }
  restore(s: ReturnType<ArchiveReader['snapshot']>): void {
    this.pos = s.pos;
    this.counter = s.counter;
    this.classes.clear();
    for (const [k, v] of s.classes) this.classes.set(k, v);
    this.objects.clear();
    for (const [k, v] of s.objects) this.objects.set(k, v);
  }
  /** Nome da classe de índice i (ou undefined). */
  className(i: number): string | undefined {
    return this.classes.get(i);
  }
  /** Índice de uma classe já vista pelo nome. */
  classIndex(name: string): number | undefined {
    for (const [i, n] of this.classes) if (n === name) return i;
    return undefined;
  }
  /** Registra uma classe nova e o objeto dela (o que uma marca 0xFFFF faz), sem ler bytes: contagem de trechos pulados. */
  registerClass(name: string): void {
    this.classes.set(this.counter++, name);
    this.counter++;
  }
  /** Conta um objeto novo de classe já vista, sem ler bytes. */
  countObject(): void {
    this.counter++;
  }
  /** Marca de classe nova de índice i existe? */
  knowsClass(i: number): boolean {
    return this.classes.has(i);
  }
  hasObject(i: number): boolean {
    return this.objects.has(i);
  }
}

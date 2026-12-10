// O contêiner do XFL: o `.fla` zip do CS5 em diante e a pasta XFL como um pacote só, lido com limites (entrada hostil). Não confia no
// diretório central (o tamanho declarado dele está errado nas três amostras do usuário) e nunca descompacta nada antes de conferir os tetos.
//
import { crc32 } from '../crc32';
import { InflateError, inflateRaw } from '../inflate';

export interface XflLimits {
  readonly maxEntries: number;
  /** Descompactado, por entrada lida. */
  readonly maxEntrySize: number;
  /** Soma dos tamanhos descompactados declarados (zip) ou dos arquivos (pasta). */
  readonly maxTotalSize: number;
  /** Descompactado / compactado: acima disso é impossível em DEFLATE (o máximo é ~1032). */
  readonly maxRatio: number;
  /** Níveis de subpasta. */
  readonly maxFolderDepth: number;
}
export const XFL_LIMITS: XflLimits = { maxEntries: 10_000, maxEntrySize: 128 * 1024 * 1024, maxTotalSize: 1024 * 1024 * 1024, maxRatio: 1100, maxFolderDepth: 32 };

export type XflContainerProblem =
  | 'not-zip'
  | 'cut'
  | 'bad-entry'
  | 'encrypted'
  | 'method'
  | 'zip64'
  | 'crc'
  | 'bad-path'
  | 'inflate'
  | 'too-many-entries'
  | 'too-big'
  | 'ratio'
  | 'too-deep'
  | 'no-document';

export class XflContainerError extends Error {
  readonly problem: XflContainerProblem;
  readonly entry?: string;
  constructor(problem: XflContainerProblem, message: string, entry?: string) {
    super(message);
    this.name = 'XflContainerError';
    this.problem = problem;
    if (entry !== undefined) this.entry = entry;
  }
}

export interface XflEntry {
  readonly name: string;
  readonly size: number;
}
export interface XflPackage {
  readonly container: 'zip' | 'folder';
  /** Na ordem do diretório central (zip) ou da listagem ordenada por nome (pasta); nomes com '/', sem as pastas. */
  readonly entries: readonly XflEntry[];
  /** Os bytes conferidos (CRC no zip) da entrada com esse nome exato; null = não existe ou não foi trazida (pasta). Lança XflContainerError. */
  readonly file: (name: string) => Uint8Array | null;
}

/** '\' vira '/'; null = absoluto ('/x', '\x', 'C:x', '//srv') ou com um segmento '..'. */
export function normalizeXflName(raw: string): string | null {
  const name = raw.replace(/\\/g, '/');
  if (name.startsWith('/') || /^[A-Za-z]:/.test(name)) return null;
  if (name.split('/').includes('..')) return null;
  return name;
}

const DOCUMENT = 'domdocument.xml';
/** O nome da entrada `DOMDocument.xml` da raiz (sem diferenciar maiúsculas), a primeira na ordem de `entries`; null = não há. */
export function xflDocumentName(pkg: XflPackage): string | null {
  return pkg.entries.find((e) => e.name.toLowerCase() === DOCUMENT)?.name ?? null;
}

/**
 * As entradas cujos bytes a pasta XFL precisa trazer: DOMDocument.xml, LIBRARY/ + .xml, e `bin/*.dat`, os PNG e JPEG de `LIBRARY/` (o arquivo de origem de um
 * bitmap) e `PublishSettings.xml` da raiz (a Quality do documento). Sem diferenciar maiúsculas.
 */
export function xflWantsFile(name: string): boolean {
  const lower = name.toLowerCase();
  if (lower === DOCUMENT || lower === 'publishsettings.xml') return true;
  if (lower.startsWith('library/')) return /\.(xml|png|jpe?g)$/.test(lower);
  return lower.startsWith('bin/') && lower.endsWith('.dat');
}

/** 'LIBRARY/' + href normalizado por normalizeXflName; null = caminho absoluto ou com '..' (o item vira ausente). */
export function xflLibraryPath(href: string): string | null {
  const name = normalizeXflName(href);
  return name === null || name === '' ? null : `LIBRARY/${name}`;
}

/** O leitor de arquivos do pacote para o `Include`: o nome exato; senão a primeira entrada igual sem diferenciar maiúsculas (o Windows do Animate acha assim). */
export function xflFileReader(pkg: XflPackage): (name: string) => Uint8Array | null {
  let lowered: Map<string, string> | null = null;
  return (name) => {
    const exact = pkg.file(name);
    if (exact !== null) return exact;
    if (lowered === null) {
      lowered = new Map();
      for (const e of pkg.entries) if (!lowered.has(e.name.toLowerCase())) lowered.set(e.name.toLowerCase(), e.name);
    }
    const other = lowered.get(name.toLowerCase());
    return other !== undefined && other !== name ? pkg.file(other) : null;
  };
}

const u16 = (d: Uint8Array, at: number): number => d[at]! | (d[at + 1]! << 8);
const u32 = (d: Uint8Array, at: number): number => (d[at]! | (d[at + 1]! << 8) | (d[at + 2]! << 16) | (d[at + 3]! << 24)) >>> 0;

function latin1(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]!);
  return s;
}

interface ZipRecord {
  readonly name: string;
  readonly flags: number;
  readonly method: number;
  readonly crc: number;
  readonly compressed: number;
  readonly size: number;
  readonly offset: number;
}

/** Lança XflContainerError. Só valida o diretório e os limites; `file` descompacta sob demanda. */
export function readXflZip(bytes: Uint8Array, limits: XflLimits = XFL_LIMITS): XflPackage {
  let eocd = -1;
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 22 - 0xffff); at--) {
    if (u32(bytes, at) === 0x06054b50) {
      eocd = at;
      break;
    }
  }
  if (eocd < 0) throw new XflContainerError('not-zip', 'Sem o registro de fim do zip');
  const count = u16(bytes, eocd + 10);
  const dirOffset = u32(bytes, eocd + 16);
  if (count === 0xffff || dirOffset === 0xffffffff) throw new XflContainerError('zip64', 'ZIP64 não é lido');
  // Antes de ler qualquer registro: o teto de entradas vale pelo número declarado.
  if (count > limits.maxEntries) throw new XflContainerError('too-many-entries', `O zip declara ${count} entradas`);
  // O tamanho declarado do diretório não é usado (as três amostras erram nele): vale o offset e o número de entradas.
  const records = new Map<string, ZipRecord>();
  const entries: XflEntry[] = [];
  let total = 0;
  let at = dirOffset;
  for (let i = 0; i < count; i++) {
    if (at + 46 > bytes.length) throw new XflContainerError('cut', 'O diretório central acaba antes do fim');
    if (u32(bytes, at) !== 0x02014b50) throw new XflContainerError('bad-entry', 'Registro do diretório central com assinatura errada');
    const flags = u16(bytes, at + 8);
    const nameLength = u16(bytes, at + 28);
    const next = at + 46 + nameLength + u16(bytes, at + 30) + u16(bytes, at + 32);
    if (next > bytes.length) throw new XflContainerError('cut', 'O diretório central acaba antes do fim');
    const rawName = bytes.subarray(at + 46, at + 46 + nameLength);
    const decoded = flags & 0x800 ? new TextDecoder('utf-8').decode(rawName) : latin1(rawName);
    const name = normalizeXflName(decoded);
    if (name === null) throw new XflContainerError('bad-path', 'Caminho absoluto ou com ".." no zip', decoded);
    const record: ZipRecord = { name, flags, method: u16(bytes, at + 10), crc: u32(bytes, at + 16), compressed: u32(bytes, at + 20), size: u32(bytes, at + 24), offset: u32(bytes, at + 42) };
    at = next;
    total += record.size;
    if (total > limits.maxTotalSize) throw new XflContainerError('too-big', 'O zip declara mais que o teto descompactado', name);
    if (name.endsWith('/')) continue;
    if (!records.has(name)) {
      records.set(name, record);
      entries.push({ name, size: record.size });
    }
  }
  const memo = new Map<string, Uint8Array>();
  const file = (name: string): Uint8Array | null => {
    const r = records.get(name);
    if (!r) return null;
    const known = memo.get(name);
    if (known) return known;
    if (r.flags & 1) throw new XflContainerError('encrypted', 'Entrada criptografada', name);
    if (r.method !== 0 && r.method !== 8) throw new XflContainerError('method', `Método de compressão ${r.method} desconhecido`, name);
    if (r.size > limits.maxEntrySize) throw new XflContainerError('too-big', 'Entrada acima do teto descompactado', name);
    if (r.size / Math.max(1, r.compressed) > limits.maxRatio) throw new XflContainerError('ratio', 'Razão de compressão impossível', name);
    if (r.offset + 30 > bytes.length) throw new XflContainerError('cut', 'Cabeçalho local fora do arquivo', name);
    if (u32(bytes, r.offset) !== 0x04034b50) throw new XflContainerError('bad-entry', 'Cabeçalho local com assinatura errada', name);
    const start = r.offset + 30 + u16(bytes, r.offset + 26) + u16(bytes, r.offset + 28);
    if (start + r.compressed > bytes.length) throw new XflContainerError('cut', 'Dados da entrada além do fim do arquivo', name);
    const packed = bytes.subarray(start, start + r.compressed);
    let out: Uint8Array;
    if (r.method === 0) {
      if (r.compressed !== r.size) throw new XflContainerError('inflate', 'Entrada sem compressão com tamanhos diferentes', name);
      out = packed.slice();
    } else {
      try {
        out = inflateRaw(packed, r.size);
      } catch (e) {
        if (!(e instanceof InflateError)) throw e;
        throw new XflContainerError(e.problem === 'too-big' ? 'too-big' : 'inflate', e.message, name);
      }
      if (out.length !== r.size) throw new XflContainerError('inflate', 'A saída é menor que o tamanho declarado', name);
    }
    if (crc32(out) !== r.crc) throw new XflContainerError('crc', 'CRC da entrada não confere', name);
    memo.set(name, out);
    return out;
  };
  return { container: 'zip', entries, file };
}

export interface XflFolderFile {
  readonly name: string;
  readonly size: number;
  readonly bytes: Uint8Array | null;
}

/** Os arquivos que o main listou (nomes relativos à pasta). Lança XflContainerError (nome inválido, limites). */
export function xflFolderPackage(files: readonly XflFolderFile[], limits: XflLimits = XFL_LIMITS): XflPackage {
  if (files.length > limits.maxEntries) throw new XflContainerError('too-many-entries', `A pasta tem ${files.length} arquivos`);
  const byName = new Map<string, XflFolderFile>();
  const entries: XflEntry[] = [];
  let total = 0;
  for (const f of files) {
    const name = normalizeXflName(f.name);
    if (name === null) throw new XflContainerError('bad-path', 'Caminho absoluto ou com ".." na pasta', f.name);
    if (name.split('/').length - 1 > limits.maxFolderDepth) throw new XflContainerError('too-deep', 'Subpastas demais', name);
    total += f.size;
    if (total > limits.maxTotalSize) throw new XflContainerError('too-big', 'A pasta passa do teto de tamanho', name);
    if (f.size > limits.maxEntrySize) throw new XflContainerError('too-big', 'Arquivo acima do teto', name);
    if (byName.has(name)) continue;
    byName.set(name, f);
    entries.push({ name, size: f.size });
  }
  return { container: 'folder', entries, file: (name) => byName.get(name)?.bytes ?? null };
}

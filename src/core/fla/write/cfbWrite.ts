// Gravador de Compound File Binary (OLE2) v3, o contêiner do .fla. Baseado na especificação pública [MS-CFB].
// O original não confere arranjo de setores, cor da árvore do diretório, CLSID nem datas: o arquivo sai determinístico, com
// CLSID e datas zero e a árvore do diretório toda preta e equilibrada.
import { FlaWriteError } from './archiveWriter';

const SECTOR = 512;
const MINI_SECTOR = 64;
const MINI_CUTOFF = 4096;
const FAT_PER_SECTOR = SECTOR / 4;
const DIFAT_IN_HEADER = 109;
const END_OF_CHAIN = 0xfffffffe;
const FAT_SECTOR = 0xfffffffd;
const DIFAT_SECTOR = 0xfffffffc;
const FREE = 0xffffffff;
const NO_STREAM = 0xffffffff;
const MAX_NAME = 31;

interface Pending {
  readonly name: string;
  readonly bytes: Uint8Array;
}

const ceilDiv = (a: number, b: number): number => Math.ceil(a / b);

/** A ordem do diretório do CFB: o nome mais curto primeiro e, em empate, as letras maiúsculas em ordem. */
function compareNames(a: string, b: string): number {
  if (a.length !== b.length) return a.length - b.length;
  const [x, y] = [a.toUpperCase(), b.toUpperCase()];
  return x < y ? -1 : x > y ? 1 : 0;
}

/**
 * CFB v3 do zero: setor de 512 bytes, mini stream de 64 bytes para as streams abaixo de 4096, FAT, MiniFAT e diretório depois dos dados.
 * Nomes únicos (sem diferenciar maiúsculas, como o CFB) e de até 31 caracteres UTF-16. Determinístico: o mesmo conjunto dá os mesmos bytes.
 */
export function writeCfb(streams: readonly { readonly name: string; readonly bytes: Uint8Array }[]): Uint8Array {
  const seen = new Set<string>();
  for (const s of streams) {
    if (s.name.length === 0 || s.name.length > MAX_NAME) throw new FlaWriteError(`Nome de stream "${s.name}" com ${s.name.length} caracteres (o CFB aceita 1 a ${MAX_NAME}).`);
    if (/[/\\:!]/.test(s.name)) throw new FlaWriteError(`Nome de stream "${s.name}" com caractere que o CFB não aceita.`);
    const key = s.name.toUpperCase();
    if (seen.has(key)) throw new FlaWriteError(`Nome de stream repetido: "${s.name}".`);
    seen.add(key);
  }
  const sorted: Pending[] = [...streams].sort((a, b) => compareNames(a.name, b.name));
  const big = sorted.filter((s) => s.bytes.length >= MINI_CUTOFF);
  const small = sorted.filter((s) => s.bytes.length > 0 && s.bytes.length < MINI_CUTOFF);

  // A mini stream: as pequenas, cada uma em mini setores seguidos.
  const miniStart = new Map<Pending, number>();
  let miniSectors = 0;
  for (const s of small) {
    miniStart.set(s, miniSectors);
    miniSectors += ceilDiv(s.bytes.length, MINI_SECTOR);
  }
  const miniStream = new Uint8Array(miniSectors * MINI_SECTOR);
  for (const s of small) miniStream.set(s.bytes, miniStart.get(s)! * MINI_SECTOR);
  const miniFatSectors = ceilDiv(miniSectors, FAT_PER_SECTOR);

  const entryCount = sorted.length + 1;
  const dirSectors = ceilDiv(entryCount, SECTOR / 128);
  const bigSectors = big.map((s) => ceilDiv(s.bytes.length, SECTOR));
  const miniContainerSectors = ceilDiv(miniStream.length, SECTOR);
  const dataSectors = bigSectors.reduce((a, b) => a + b, 0) + miniContainerSectors + miniFatSectors + dirSectors;
  // FAT e DIFAT também ocupam setores: resolve pelo ponto fixo (cada FAT a mais cobre 128 setores).
  let fatSectors = 0;
  let difatSectors = 0;
  for (;;) {
    const total = dataSectors + fatSectors + difatSectors;
    const needFat = ceilDiv(total, FAT_PER_SECTOR);
    const needDifat = needFat > DIFAT_IN_HEADER ? ceilDiv(needFat - DIFAT_IN_HEADER, FAT_PER_SECTOR - 1) : 0;
    if (needFat === fatSectors && needDifat === difatSectors) break;
    fatSectors = needFat;
    difatSectors = needDifat;
  }
  const totalSectors = dataSectors + fatSectors + difatSectors;
  const fat = new Uint32Array(fatSectors * FAT_PER_SECTOR).fill(FREE);
  const out = new Uint8Array(SECTOR + totalSectors * SECTOR);
  const view = new DataView(out.buffer);
  let next = 0;
  /** Reserva `n` setores seguidos encadeados na FAT; devolve o primeiro. */
  const chain = (n: number): number => {
    const first = next;
    for (let i = 0; i < n; i++) fat[first + i] = i === n - 1 ? END_OF_CHAIN : first + i + 1;
    next += n;
    return first;
  };
  const sectorAt = (s: number): number => SECTOR + s * SECTOR;

  const start = new Map<Pending, number>();
  big.forEach((s, i) => {
    const first = chain(bigSectors[i]!);
    start.set(s, first);
    out.set(s.bytes, sectorAt(first));
  });
  const miniContainerStart = miniContainerSectors > 0 ? chain(miniContainerSectors) : END_OF_CHAIN;
  out.set(miniStream, miniContainerStart === END_OF_CHAIN ? 0 : sectorAt(miniContainerStart));
  const miniFatStart = miniFatSectors > 0 ? chain(miniFatSectors) : END_OF_CHAIN;
  if (miniFatSectors > 0) {
    const miniFat = new Uint32Array(miniFatSectors * FAT_PER_SECTOR).fill(FREE);
    for (const s of small) {
      const first = miniStart.get(s)!;
      const n = ceilDiv(s.bytes.length, MINI_SECTOR);
      for (let i = 0; i < n; i++) miniFat[first + i] = i === n - 1 ? END_OF_CHAIN : first + i + 1;
    }
    for (let i = 0; i < miniFat.length; i++) view.setUint32(sectorAt(miniFatStart) + i * 4, miniFat[i]!, true);
  }
  const dirStart = chain(dirSectors);

  // O diretório: a raiz e as streams; árvore binária equilibrada pelos irmãos (esquerda menor, direita maior), toda preta.
  const dirOffset = sectorAt(dirStart);
  const left = new Array<number>(entryCount).fill(NO_STREAM);
  const right = new Array<number>(entryCount).fill(NO_STREAM);
  const build = (lo: number, hi: number): number => {
    if (lo > hi) return NO_STREAM;
    const mid = (lo + hi) >> 1;
    left[mid + 1] = build(lo, mid - 1);
    right[mid + 1] = build(mid + 1, hi);
    return mid + 1;
  };
  const rootChild = build(0, sorted.length - 1);
  const writeEntry = (index: number, name: string, type: number, child: number, first: number, size: number): void => {
    const o = dirOffset + index * 128;
    for (let i = 0; i < name.length; i++) view.setUint16(o + i * 2, name.charCodeAt(i), true);
    view.setUint16(o + 64, name.length === 0 ? 0 : (name.length + 1) * 2, true);
    view.setUint8(o + 66, type);
    view.setUint8(o + 67, type === 0 ? 0 : 1);
    view.setUint32(o + 68, index < entryCount ? left[index]! : NO_STREAM, true);
    view.setUint32(o + 72, index < entryCount ? right[index]! : NO_STREAM, true);
    view.setUint32(o + 76, child, true);
    view.setUint32(o + 116, first, true);
    view.setUint32(o + 120, size, true);
  };
  writeEntry(0, 'Root Entry', 5, rootChild, miniContainerStart, miniStream.length);
  sorted.forEach((s, i) => {
    const first = s.bytes.length === 0 ? END_OF_CHAIN : s.bytes.length >= MINI_CUTOFF ? start.get(s)! : miniStart.get(s)!;
    writeEntry(i + 1, s.name, 2, NO_STREAM, first, s.bytes.length);
  });
  for (let i = entryCount; i < dirSectors * 4; i++) {
    const o = dirOffset + i * 128;
    view.setUint32(o + 68, NO_STREAM, true);
    view.setUint32(o + 72, NO_STREAM, true);
    view.setUint32(o + 76, NO_STREAM, true);
  }

  // FAT e DIFAT por último: os setores já reservados são conhecidos.
  const fatFirst = next;
  for (let i = 0; i < fatSectors; i++) fat[next + i] = FAT_SECTOR;
  next += fatSectors;
  const difatFirst = difatSectors > 0 ? next : END_OF_CHAIN;
  for (let i = 0; i < difatSectors; i++) fat[next + i] = DIFAT_SECTOR;
  next += difatSectors;
  for (let k = 0; k < fatSectors; k++) for (let i = 0; i < FAT_PER_SECTOR; i++) view.setUint32(sectorAt(fatFirst + k) + i * 4, fat[k * FAT_PER_SECTOR + i]!, true);

  // O cabeçalho.
  [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1].forEach((b, i) => view.setUint8(i, b));
  view.setUint16(0x18, 0x3e, true);
  view.setUint16(0x1a, 3, true);
  view.setUint16(0x1c, 0xfffe, true);
  view.setUint16(0x1e, 9, true);
  view.setUint16(0x20, 6, true);
  view.setUint32(0x2c, fatSectors, true);
  view.setUint32(0x30, dirStart, true);
  view.setUint32(0x38, MINI_CUTOFF, true);
  view.setUint32(0x3c, miniFatStart, true);
  view.setUint32(0x40, miniFatSectors, true);
  view.setUint32(0x44, difatFirst, true);
  view.setUint32(0x48, difatSectors, true);
  for (let i = 0; i < DIFAT_IN_HEADER; i++) view.setUint32(0x4c + i * 4, i < fatSectors ? fatFirst + i : FREE, true);
  // Os setores DIFAT: 127 entradas de FAT e o link para o próximo.
  for (let d = 0; d < difatSectors; d++) {
    const o = sectorAt(difatFirst + d);
    for (let i = 0; i < FAT_PER_SECTOR - 1; i++) {
      const k = DIFAT_IN_HEADER + d * (FAT_PER_SECTOR - 1) + i;
      view.setUint32(o + i * 4, k < fatSectors ? fatFirst + k : FREE, true);
    }
    view.setUint32(o + (FAT_PER_SECTOR - 1) * 4, d === difatSectors - 1 ? END_OF_CHAIN : difatFirst + d + 1, true);
  }
  return out;
}

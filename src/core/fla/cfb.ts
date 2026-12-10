// Leitor mínimo de Compound File Binary (OLE2), o contêiner dos FLAs da versão 8 do original ao original.
// Baseado na especificação pública [MS-CFB]. Só leitura.
//
// O arquivo pode estar estragado de propósito. Todo laço tem teto pelo tamanho do arquivo, a stream só é alocada depois de a cadeia de
// setores dela fechar com o tamanho declarado, e cada erro tem um tipo (`CfbError`) para o `tree.ts` escolher o aviso do original.
// Nada aqui usa recursão nem propriedade de parâmetro (as ferramentas rodam este arquivo direto no Node).

export interface CfbEntry {
  /** Caminho completo, com "/" separando storages. */
  path: string;
  type: 'storage' | 'stream' | 'root';
  size: number;
}

export interface CfbFile {
  entries: CfbEntry[];
  /** Conteúdo de um stream pelo caminho completo. Lança CfbError ('missing', 'short-chain', 'cut'). */
  read(path: string): Uint8Array;
}

/**
 * O que está errado:
 * - 'not-cfb': sem a assinatura OLE;
 * - 'version': a versão do contêiner não é 3 nem 4;
 * - 'corrupted': cabeçalho curto, setor de tamanho impossível, FAT, DIFAT, diretório ou mini FAT fora do arquivo, contagem maior que os setores do
 *   arquivo, laço nessas cadeias ou diretório sem a entrada raiz;
 * - 'missing': a stream não existe (só em `read`);
 * - 'short-chain': a cadeia da stream acaba antes de ceil(tamanho / setor) setores (tamanho declarado maior que o que há);
 * - 'cut': um setor da cadeia começa no fim do arquivo ou depois dele, ou um setor se repete antes de completar o tamanho.
 */
export type CfbProblem = 'not-cfb' | 'version' | 'corrupted' | 'missing' | 'short-chain' | 'cut';

export class CfbError extends Error {
  readonly problem: CfbProblem;
  constructor(problem: CfbProblem, message: string) {
    super(message);
    this.name = 'CfbError';
    this.problem = problem;
  }
}

const SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const END_OF_CHAIN = 0xfffffffe;
const NO_STREAM = 0xffffffff;
/** Do 0xFFFFFFFA em diante os valores da FAT não são setor: DIFAT, FAT, fim de cadeia e livre. */
const FIRST_SPECIAL = 0xfffffffa;
const HEADER_SIZE = 512;
const MINI_SECTOR_SIZE = 64;
const DIR_ENTRY_SIZE = 128;

interface DirEntry {
  name: string;
  type: number;
  left: number;
  right: number;
  child: number;
  start: number;
  size: number;
}

export function isCfb(bytes: Uint8Array): boolean {
  return SIGNATURE.every((b, i) => bytes[i] === b);
}

/** Frame da caminhada em ordem pela árvore de irmãos do diretório (sem recursão). */
interface WalkFrame {
  id: number;
  parent: string;
  phase: 0 | 1 | 2;
  entry?: DirEntry;
  path?: string;
}

export function readCfb(bytes: Uint8Array): CfbFile {
  if (!isCfb(bytes)) throw new CfbError('not-cfb', 'Não é um arquivo OLE/CFB.');
  if (bytes.length < HEADER_SIZE) throw new CfbError('corrupted', 'Cabeçalho OLE com menos de 512 bytes.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (o: number) => view.getUint16(o, true);
  const u32 = (o: number) => view.getUint32(o, true);

  const major = u16(0x1a);
  if (major !== 3 && major !== 4) throw new CfbError('version', `Versão ${major} do contêiner OLE.`);
  const sectorShift = u16(0x1e);
  if (sectorShift !== (major === 3 ? 9 : 12)) throw new CfbError('corrupted', `Tamanho de setor 2^${sectorShift} na versão ${major}.`);
  if (u16(0x20) !== 6) throw new CfbError('corrupted', 'Tamanho de mini setor diferente de 2^6.');
  const sectorSize = 1 << sectorShift;
  const fatSectorCount = u32(0x2c);
  const dirStart = u32(0x30);
  const miniCutoff = u32(0x38);
  const miniFatStart = u32(0x3c);
  const difatStart = u32(0x44);

  // O setor 0 vem depois do cabeçalho (que ocupa um setor inteiro).
  const sectorOffset = (s: number) => (s + 1) * sectorSize;
  /** Quantos setores cabem inteiros no arquivo depois do cabeçalho: o teto de toda cadeia do contêiner. */
  const wholeSectors = Math.max(0, Math.floor(bytes.length / sectorSize) - 1);
  const corrupted = (what: string): never => {
    throw new CfbError('corrupted', what);
  };
  /** O setor do contêiner (FAT, DIFAT, diretório, mini FAT) tem de estar inteiro dentro do arquivo. */
  const containerSector = (s: number, what: string): number => (s < wholeSectors ? s : corrupted(`${what}: setor ${s} fora do arquivo.`));

  if (fatSectorCount > wholeSectors) corrupted(`FAT com ${fatSectorCount} setores num arquivo de ${wholeSectors}.`);

  // Lista de setores da FAT: 109 no cabeçalho, o resto em setores DIFAT encadeados (laço e fim do arquivo cortam).
  const fatSectors: number[] = [];
  for (let i = 0; i < 109 && fatSectors.length < fatSectorCount; i++) fatSectors.push(containerSector(u32(0x4c + i * 4), 'FAT'));
  const difatSeen = new Set<number>();
  for (let next = difatStart; fatSectors.length < fatSectorCount; ) {
    if (next === END_OF_CHAIN || next === NO_STREAM) corrupted('DIFAT acaba antes de listar a FAT toda.');
    if (difatSeen.has(next) || difatSeen.size >= wholeSectors) corrupted('DIFAT em laço.');
    difatSeen.add(next);
    const base = sectorOffset(containerSector(next, 'DIFAT'));
    const perSector = sectorSize / 4 - 1;
    for (let i = 0; i < perSector && fatSectors.length < fatSectorCount; i++) fatSectors.push(containerSector(u32(base + i * 4), 'FAT'));
    next = u32(base + perSector * 4);
  }
  const perFatSector = sectorSize / 4;
  const fat = new Uint32Array(fatSectors.length * perFatSector);
  fatSectors.forEach((s, k) => {
    const base = sectorOffset(s);
    for (let i = 0; i < perFatSector; i++) fat[k * perFatSector + i] = u32(base + i * 4);
  });

  /** A cadeia de um setor de contêiner (diretório, mini FAT): sempre inteira no arquivo, sem laço, com o teto de setores do arquivo. */
  const containerChain = (start: number, table: ArrayLike<number>, what: string): number[] => {
    const out: number[] = [];
    const seen = new Set<number>();
    for (let s = start; s !== END_OF_CHAIN; s = table[s] ?? corrupted(`${what}: a cadeia sai da FAT.`)) {
      if (seen.has(s)) corrupted(`${what} em laço.`);
      seen.add(containerSector(s, what));
      out.push(s);
    }
    return out;
  };
  const sectorsBytes = (sectors: readonly number[]): Uint8Array => {
    const out = new Uint8Array(sectors.length * sectorSize);
    sectors.forEach((s, i) => out.set(bytes.subarray(sectorOffset(s), sectorOffset(s) + sectorSize), i * sectorSize));
    return out;
  };

  const dirBytes = sectorsBytes(containerChain(dirStart, fat, 'Diretório'));
  const dirView = new DataView(dirBytes.buffer, dirBytes.byteOffset, dirBytes.byteLength);
  const dir: DirEntry[] = [];
  for (let o = 0; o + DIR_ENTRY_SIZE <= dirBytes.length; o += DIR_ENTRY_SIZE) {
    const nameLen = dirView.getUint16(o + 64, true);
    const type = dirView.getUint8(o + 66);
    if (type !== 0 && nameLen > 64) corrupted('Nome de entrada do diretório com mais de 64 bytes.');
    let name = '';
    for (let i = 0; i < Math.max(0, nameLen / 2 - 1); i++) name += String.fromCharCode(dirView.getUint16(o + i * 2, true));
    dir.push({
      name,
      type,
      left: dirView.getUint32(o + 68, true),
      right: dirView.getUint32(o + 72, true),
      child: dirView.getUint32(o + 76, true),
      start: dirView.getUint32(o + 116, true),
      size: dirView.getUint32(o + 120, true),
    });
  }

  const root = dir[0];
  if (!root || root.type !== 5) corrupted('Entrada raiz ausente.');

  const miniFat: number[] = [];
  if (miniFatStart !== END_OF_CHAIN && miniFatStart !== NO_STREAM) {
    const miniFatBytes = sectorsBytes(containerChain(miniFatStart, fat, 'Mini FAT'));
    const miniView = new DataView(miniFatBytes.buffer, miniFatBytes.byteOffset, miniFatBytes.byteLength);
    for (let o = 0; o + 4 <= miniFatBytes.length; o += 4) miniFat.push(miniView.getUint32(o, true));
  }

  /**
   * Os `size` bytes de uma stream: a cadeia é seguida só pelos setores que o tamanho pede (o laço depois disso nunca é seguido) e a memória só é
   * pedida depois de a cadeia fechar. `table` é a FAT (setor do arquivo) ou a mini FAT (mini setor do mini stream `source`).
   */
  const readSized = (start: number, size: number, table: ArrayLike<number>, unit: number, source: Uint8Array | null): Uint8Array => {
    const needed = Math.ceil(size / unit);
    const chain: number[] = [];
    const seen = new Set<number>();
    const limit = source ? source.length : bytes.length;
    const at = (s: number) => (source ? s * unit : sectorOffset(s));
    for (let s = start; chain.length < needed; s = table[s] ?? END_OF_CHAIN) {
      if (s >= FIRST_SPECIAL) throw new CfbError('short-chain', `A cadeia acaba em ${chain.length} setores e o tamanho pede ${needed}.`);
      if (at(s) >= limit) throw new CfbError('cut', `O setor ${s} começa depois do fim do arquivo.`);
      if (seen.has(s)) throw new CfbError('cut', `A cadeia volta ao setor ${s} antes de completar o tamanho.`);
      seen.add(s);
      chain.push(s);
    }
    const out = new Uint8Array(needed * unit);
    const from = source ?? bytes;
    // Setor só em parte dentro do arquivo: o resto fica zerado.
    chain.forEach((s, i) => out.set(from.subarray(at(s), Math.min(at(s) + unit, from.length)), i * unit));
    return out.subarray(0, size);
  };

  // O mini stream (os dados da raiz) é lido na primeira stream pequena, com as mesmas regras: o erro vai para essa stream.
  let miniStream: Uint8Array | null = null;
  const miniStreamOf = (): Uint8Array => (miniStream ??= readSized(root!.start, root!.size, fat, sectorSize, null));

  const entries: CfbEntry[] = [{ path: '', type: 'root', size: root!.size }];
  const byPath = new Map<string, DirEntry>();
  // Os filhos de um storage formam uma árvore binária (rubro-negra); percorremos em ordem (esquerda, o nó, os filhos dele, direita), com pilha própria.
  const seenIds = new Set<number>();
  const stack: WalkFrame[] = [{ id: root!.child, parent: '', phase: 0 }];
  while (stack.length > 0) {
    const f = stack[stack.length - 1]!;
    if (f.phase === 0) {
      const e = f.id === NO_STREAM || seenIds.has(f.id) ? undefined : dir[f.id];
      if (!e) {
        stack.pop();
        continue;
      }
      seenIds.add(f.id);
      f.entry = e;
      f.phase = 1;
      stack.push({ id: e.left, parent: f.parent, phase: 0 });
    } else if (f.phase === 1) {
      const e = f.entry!;
      f.path = f.parent ? `${f.parent}/${e.name}` : e.name;
      if (e.type === 1 || e.type === 2) {
        entries.push({ path: f.path, type: e.type === 1 ? 'storage' : 'stream', size: e.size });
        byPath.set(f.path, e);
      }
      f.phase = 2;
      if (e.type === 1) stack.push({ id: e.child, parent: f.path, phase: 0 });
    } else {
      stack.pop();
      stack.push({ id: f.entry!.right, parent: f.parent, phase: 0 });
    }
  }

  return {
    entries,
    read(path) {
      const e = byPath.get(path);
      if (!e || e.type !== 2) throw new CfbError('missing', `Stream não encontrado: ${path}`);
      if (e.size === 0) return new Uint8Array(0);
      if (e.size >= miniCutoff) return readSized(e.start, e.size, fat, sectorSize, null);
      return readSized(e.start, e.size, miniFat, MINI_SECTOR_SIZE, miniStreamOf());
    },
  };
}

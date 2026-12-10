// Leitores puros dos formatos que o empacotamento confere: zip, app.asar, cabeçalhos PE e ELF.
// Sem imports: o scripts/dist.mts lê este módulo direto pelo Node (que não resolve import sem extensão).

/** Cabeçalho de executável: formato, arquitetura e (PE) se é de janela. */
export interface BinaryInfo {
  format: 'pe' | 'elf';
  arch: 'x64' | 'arm64' | 'other';
  gui: boolean | null;
}

const u16 = (b: Uint8Array, at: number) => (b[at]! | (b[at + 1]! << 8)) >>> 0;
const u32 = (b: Uint8Array, at: number) => (b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16) | (b[at + 3]! << 24)) >>> 0;

/** PE: e_lfanew em 0x3C, "PE\0\0", Machine (0x8664 x64, 0xAA64 arm64), Subsystem do cabeçalho opcional (2 = janela, 3 = console). null se não é PE. */
export function peInfo(head: Uint8Array): BinaryInfo | null {
  if (head.length < 0x40 || head[0] !== 0x4d || head[1] !== 0x5a) return null;
  const pe = u32(head, 0x3c);
  if (pe + 96 > head.length) return null;
  if (head[pe] !== 0x50 || head[pe + 1] !== 0x45 || head[pe + 2] !== 0 || head[pe + 3] !== 0) return null;
  const machine = u16(head, pe + 4);
  const arch = machine === 0x8664 ? 'x64' : machine === 0xaa64 ? 'arm64' : 'other';
  // O Subsystem fica 68 bytes depois do começo do cabeçalho opcional (igual em PE32 e PE32+).
  const subsystem = u16(head, pe + 24 + 68);
  return { format: 'pe', arch, gui: subsystem === 2 };
}

/** ELF de 64 bits, little endian: e_machine (0x3E x64, 0xB7 arm64); gui = null. null se não é ELF. */
export function elfInfo(head: Uint8Array): BinaryInfo | null {
  if (head.length < 0x40 || head[0] !== 0x7f || head[1] !== 0x45 || head[2] !== 0x4c || head[3] !== 0x46) return null;
  if (head[4] !== 2 || head[5] !== 1) return null;
  const machine = u16(head, 18);
  return { format: 'elf', arch: machine === 0x3e ? 'x64' : machine === 0xb7 ? 'arm64' : 'other', gui: null };
}

/** Fim do ELF (e_shoff + e_shnum·e_shentsize): onde começa o squashfs de um AppImage. */
export function elfEnd(head: Uint8Array): number {
  const shoff = u32(head, 0x28) + u32(head, 0x2c) * 0x100000000;
  return shoff + u16(head, 0x3c) * u16(head, 0x3a);
}

export interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  size: number;
  localOffset: number;
  directory: boolean;
}

/** O EOCD procurado em `tail` (os últimos ≤ 65557 bytes): quantas entradas, tamanho e posição absoluta do diretório central. null sem EOCD ou com zip64 (0xFFFF/0xFFFFFFFF). */
export function zipEndRecord(tail: Uint8Array): { count: number; cdSize: number; cdOffset: number } | null {
  for (let at = tail.length - 22; at >= Math.max(0, tail.length - 22 - 0xffff); at--) {
    if (u32(tail, at) !== 0x06054b50) continue;
    const count = u16(tail, at + 10);
    const cdSize = u32(tail, at + 12);
    const cdOffset = u32(tail, at + 16);
    if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) return null;
    return { count, cdSize, cdOffset };
  }
  return null;
}

/** As entradas do diretório central (os bytes dele, de cdOffset a cdOffset+cdSize). Lança Error se danificado. */
export function zipCentralEntries(cd: Uint8Array, count: number): ZipEntry[] {
  let at = 0;
  const entries: ZipEntry[] = [];
  for (let i = 0; i < count; i++) {
    if (at + 46 > cd.length || u32(cd, at) !== 0x02014b50) throw new Error('zip inválido: entrada do diretório central danificada');
    const flags = u16(cd, at + 8);
    const nameLength = u16(cd, at + 28);
    if (at + 46 + nameLength > cd.length) throw new Error('zip inválido: entrada do diretório central danificada');
    const rawName = cd.subarray(at + 46, at + 46 + nameLength);
    const name = flags & 0x800 ? new TextDecoder('utf-8').decode(rawName) : new TextDecoder('latin1').decode(rawName);
    entries.push({
      name,
      method: u16(cd, at + 10),
      compressedSize: u32(cd, at + 20),
      size: u32(cd, at + 24),
      localOffset: u32(cd, at + 42),
      directory: name.endsWith('/'),
    });
    at += 46 + nameLength + u16(cd, at + 30) + u16(cd, at + 32);
  }
  return entries;
}

/** Diretório central (EOCD procurado do fim; nomes em UTF-8 com o bit 11, senão CP437 tratado como latin1). Lança erro com zip inválido. */
export function readZipDirectory(zip: Uint8Array): ZipEntry[] {
  const end = zipEndRecord(zip);
  if (!end) throw new Error('zip inválido: sem o diretório central');
  return zipCentralEntries(zip.subarray(end.cdOffset, end.cdOffset + end.cdSize), end.count);
}

/** Onde começam os dados de uma entrada: localOffset + 30 + nome + extra, lidos dos 30 bytes do cabeçalho local. Lança Error sem a assinatura. */
export function zipLocalDataStart(localHeader: Uint8Array, entry: ZipEntry): number {
  if (localHeader.length < 30 || u32(localHeader, 0) !== 0x04034b50) throw new Error(`zip inválido: cabeçalho local de ${entry.name}`);
  return entry.localOffset + 30 + u16(localHeader, 26) + u16(localHeader, 28);
}

/** Os bytes da entrada como estão no zip (comprimidos se method = 8), pulando o cabeçalho local. O chamador descomprime. */
export function zipEntryData(zip: Uint8Array, entry: ZipEntry): Uint8Array {
  const at = entry.localOffset;
  if (u32(zip, at) !== 0x04034b50) throw new Error(`zip inválido: cabeçalho local de ${entry.name}`);
  const start = at + 30 + u16(zip, at + 26) + u16(zip, at + 28);
  return zip.subarray(start, start + entry.compressedSize);
}

interface AsarNode {
  files?: Record<string, AsarNode>;
}

/** Arquivos do app.asar (cabeçalho Pickle: u32 4, u32 tamanho, u32, u32 tamanho do JSON, JSON da árvore), com "/", sem as pastas. Lança erro se não é asar. */
export function asarFileList(asar: Uint8Array): string[] {
  if (asar.length < 16 || u32(asar, 0) !== 4) throw new Error('app.asar inválido');
  const jsonLength = u32(asar, 12);
  if (16 + jsonLength > asar.length) throw new Error('app.asar inválido: cabeçalho cortado');
  let root: AsarNode;
  try {
    root = JSON.parse(new TextDecoder('utf-8').decode(asar.subarray(16, 16 + jsonLength))) as AsarNode;
  } catch {
    throw new Error('app.asar inválido: árvore ilegível');
  }
  const out: string[] = [];
  const walk = (node: AsarNode, prefix: string) => {
    for (const [name, child] of Object.entries(node.files ?? {})) {
      if (child.files) walk(child, `${prefix}${name}/`);
      else out.push(`${prefix}${name}`);
    }
  };
  walk(root, '');
  return out;
}

/** Uma imagem de ícone: lado em pixels e os bytes (RT_ICON do executável ou imagem do .ico). */
export interface IconImage {
  size: number;
  bytes: Uint8Array;
}

/**
 * As imagens do primeiro RT_GROUP_ICON (14) de um PE inteiro, na ordem do grupo, cada uma com os bytes do RT_ICON (3) do nID da
 * entrada (primeira língua). Diretório de dados 2 (recursos) do cabeçalho opcional PE32 ou PE32+; RVA → arquivo pela tabela de
 * seções; "primeiro" = ordem do diretório (nomes, depois ids crescentes), a do índice 0 do Explorer. Lado 0 = 256.
 * null se não for PE, não houver recursos ou grupo, ou um ponteiro sair do arquivo (nunca lança).
 */
export function peIconGroup(pe: Uint8Array): IconImage[] | null {
  try {
    if (pe.length < 0x40 || pe[0] !== 0x4d || pe[1] !== 0x5a) return null;
    const nt = u32(pe, 0x3c);
    if (nt + 24 > pe.length || pe[nt] !== 0x50 || pe[nt + 1] !== 0x45 || pe[nt + 2] !== 0 || pe[nt + 3] !== 0) return null;
    const sectionCount = u16(pe, nt + 6);
    const optionalSize = u16(pe, nt + 20);
    const optional = nt + 24;
    const magic = u16(pe, optional);
    const dirsAt = optional + (magic === 0x20b ? 112 : 96);
    if (magic !== 0x20b && magic !== 0x10b) return null;
    const resourceRva = u32(pe, dirsAt + 2 * 8);
    if (resourceRva === 0) return null;
    const sections: { rva: number; size: number; raw: number }[] = [];
    for (let i = 0; i < sectionCount; i++) {
      const at = optional + optionalSize + 40 * i;
      if (at + 40 > pe.length) return null;
      sections.push({ rva: u32(pe, at + 12), size: Math.max(u32(pe, at + 8), u32(pe, at + 16)), raw: u32(pe, at + 20) });
    }
    const fileAt = (rva: number): number => {
      const s = sections.find((x) => rva >= x.rva && rva < x.rva + x.size);
      if (!s) throw new Error('rva fora das seções');
      const at = s.raw + (rva - s.rva);
      if (at > pe.length) throw new Error('fora do arquivo');
      return at;
    };
    const base = fileAt(resourceRva);
    // Entradas de um diretório de recursos: id (ou nome, bit 31), e o alvo (subdiretório com o bit 31 ou folha de dados).
    const entries = (dirOffset: number): { id: number; named: boolean; target: number; isDir: boolean }[] => {
      const at = base + dirOffset;
      if (at + 16 > pe.length) throw new Error('fora do arquivo');
      const count = u16(pe, at + 12) + u16(pe, at + 14);
      const list: { id: number; named: boolean; target: number; isDir: boolean }[] = [];
      for (let i = 0; i < count; i++) {
        const e = at + 16 + 8 * i;
        if (e + 8 > pe.length) throw new Error('fora do arquivo');
        const name = u32(pe, e);
        const off = u32(pe, e + 4);
        list.push({ id: name & 0x7fffffff, named: (name & 0x80000000) !== 0, target: off & 0x7fffffff, isDir: (off & 0x80000000) !== 0 });
      }
      return list;
    };
    const firstLeaf = (dirOffset: number): Uint8Array => {
      const lang = entries(dirOffset)[0];
      if (!lang || lang.isDir) throw new Error('sem folha');
      const d = base + lang.target;
      const size = u32(pe, d + 4);
      const at = fileAt(u32(pe, d));
      if (at + size > pe.length) throw new Error('fora do arquivo');
      return pe.subarray(at, at + size);
    };
    const types = entries(0);
    const groupType = types.find((t) => !t.named && t.id === 14 && t.isDir);
    const iconType = types.find((t) => !t.named && t.id === 3 && t.isDir);
    if (!groupType || !iconType) return null;
    const firstGroup = entries(groupType.target)[0];
    if (!firstGroup || !firstGroup.isDir) return null;
    const group = firstLeaf(firstGroup.target);
    if (group.length < 6) return null;
    const count = u16(group, 4);
    const icons = entries(iconType.target);
    const out: IconImage[] = [];
    for (let i = 0; i < count; i++) {
      const at = 6 + 14 * i;
      if (at + 14 > group.length) return null;
      const id = u16(group, at + 12);
      const icon = icons.find((e) => !e.named && e.id === id && e.isDir);
      if (!icon) return null;
      out.push({ size: group[at] === 0 ? 256 : group[at]!, bytes: firstLeaf(icon.target) });
    }
    return out;
  } catch {
    return null;
  }
}

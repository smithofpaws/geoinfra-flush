// O bloco de lugar de um item da Library (símbolo, mídia, pasta e símbolo de fonte), lido e escrito pelo mesmo código: `06 00 00 00`, `01 00 00 00`, o id da pasta-mãe (8 bytes),
// `01 00 00 00` e o id do próprio item (8 bytes).
import type { ArchiveReader } from './archive';
import type { FlaItemId } from './contents';
import type { ArchiveWriter } from './write/archiveWriter';

const hex2 = (n: number): string => n.toString(16).padStart(2, '0');

/** Os 8 bytes de um id em hex; '' = a raiz da Library (zeros). */
const idOf = (bytes: Uint8Array): FlaItemId => (bytes.every((b) => b === 0) ? '' : Array.from(bytes, hex2).join(''));

/** Os 8 bytes de um id; '' = zeros. */
export const id8 = (id: FlaItemId): number[] => (id === '' ? new Array<number>(8).fill(0) : (id.match(/../g) ?? []).map((h) => parseInt(h, 16)));

export function readPlace(r: ArchiveReader): { folder: FlaItemId; id: FlaItemId } {
  r.expect(0x06, 0, 0, 0, 0x01, 0, 0, 0);
  const folder = idOf(r.bytes(8));
  r.expect(0x01, 0, 0, 0);
  const id = idOf(r.bytes(8));
  return { folder, id };
}

export function writePlace(w: ArchiveWriter, folder: FlaItemId, id: FlaItemId): void {
  w.bytes([0x06, 0, 0, 0, 0x01, 0, 0, 0]);
  w.bytes(id8(folder));
  w.bytes([0x01, 0, 0, 0]);
  w.bytes(id8(id));
}

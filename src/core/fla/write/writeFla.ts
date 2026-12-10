// Do FlaTree ao arquivo .fla: Contents e uma stream por página, num contêiner CFB. O inverso de readFlaTree.
import type { Doc } from '../../document';
import { documentBaseName } from '../../session';
import type { FlaOpenView } from '../flaDocument';
import type { FlaTree } from '../tree';
import { writeCfb } from './cfbWrite';
import { writeContents } from './contents';
import { flaTreeFromDocument } from './fromDocument';
import { mediaStreamBytes } from './media';
import { writePage } from './page';

/** Os bytes do .fla de uma árvore. `fileName` é o nome do documento. Lança FlaWriteError com o que este formato não grava ainda. */
export function writeFlaTree(tree: FlaTree, fileName = 'Untitled-1'): Uint8Array {
  return writeCfb([
    { name: 'Contents', bytes: writeContents(tree, baseName(fileName)) },
    ...tree.scenes.map((s) => ({ name: s.stream, bytes: writePage(s) })),
    ...tree.symbols.map((s) => ({ name: s.entry.stream, bytes: writePage(s) })),
    ...tree.media.map((m) => ({ name: m.entry.stream, bytes: mediaStreamBytes(m) })),
  ]);
}

/** O nome do documento sem a extensão (vai nos nomes de saída da publicação). */
const baseName = (name: string): string => documentBaseName(name) || 'Untitled-1';

/** = writeFlaTree(flaTreeFromDocument(doc, view).tree, doc.name). Quem chama: fileActions (Save, Save As, Save All, MCP). */
export const writeFla = (doc: Doc, view?: FlaOpenView): Uint8Array => writeFlaTree(flaTreeFromDocument(doc, view).tree, doc.name);

// Abre um .fla: o OLE do original pela FlaTree e, desde o , o .fla zip do CS5 em diante (XFL) pelo leitor de src/core/xfl.
import { checkDocument, documentDamagedText, DOCUMENT_RULES, SAVED_DOCUMENT_RULES } from '../checkDocument';
import { createDocument, type Doc } from '../document';
import { importXflZip } from '../xfl/import';
import { documentFromFlaTree, type FlaOpenView } from './flaDocument';
import { type OmittedCounts, omittedCounts, primitiveCounts } from './omitted';
import { NO_PRIMITIVES, type PrimitiveCounts } from './primitives';
import { type FlaError, readFlaTree } from './tree';

export { documentFromFlaTree, type FlaOpenView };

export type FlaImportResult =
  | { readonly ok: true; readonly doc: Doc; readonly view: FlaOpenView; readonly omitted: OmittedCounts; readonly primitives: PrimitiveCounts }
  | { readonly ok: false; readonly error: FlaError };

/** O aviso genérico do original para o que não passa depois de lido (cena que cita página que não existe, documento fora das regras, exceção). */
const failedToOpen = (message = 'The file is damaged.'): FlaImportResult => ({ ok: false, error: { code: 'damaged', message, warning: 'failed-to-open' } });

/**
 * Nunca lança. `fileName` vira `doc.name` ("a1-full.fla"). Arquivo de 0 byte abre um documento novo em branco com o nome do arquivo (como o original:
 * o documento em branco é válido). Só devolve documento que passa no checkDocument. Bytes que começam por `PK` são o XFL zip.
 */
export function importFla(bytes: Uint8Array, fileName: string): FlaImportResult {
  if (bytes.length === 0) return { ok: true, doc: createDocument(fileName), view: { scene: 0, layer: 0, frame: 0, sceneViews: [{ layer: 0, frame: 0 }] }, omitted: {}, primitives: NO_PRIMITIVES };
  if (bytes.length >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4b) return importXflZip(bytes, fileName);
  try {
    const read = readFlaTree(bytes);
    if (!read.ok) return read;
    const { doc, view } = documentFromFlaTree(read.tree, fileName);
    const [problem] = checkDocument(doc, 1, read.tree.writtenBy === 'self' ? SAVED_DOCUMENT_RULES : DOCUMENT_RULES);
    return problem ? failedToOpen(documentDamagedText(problem)) : { ok: true, doc, view, omitted: omittedCounts(read.tree), primitives: primitiveCounts(read.tree) };
  } catch {
    return failedToOpen();
  }
}

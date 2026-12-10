// Abrir XFL: o `.fla` zip do CS5 em diante e a pasta XFL → contêiner → XML → FlaTree → documento. Nunca lança e só devolve documento que passa no checkDocument.
// Qual aviso cada estrago dá
import { checkDocument, documentDamagedText } from '../checkDocument';
import { unresolvedDocumentFromFlaTree } from '../fla/flaDocument';
import type { FlaImportResult } from '../fla/import';
import { addOmitted, omittedCounts, primitiveCounts } from '../fla/omitted';
import type { FlaError, FlaWarning } from '../fla/tree';
import { publishSettingsOf, setPublishSettings } from '../publish';
import { resolveInstances } from '../symbol';
import { decodeXmlBytes, parseXml, XML_LIMITS } from '../xml';
import { readXflZip, xflDocumentName, xflFileReader, xflFolderPackage, XflContainerError, type XflContainerProblem, type XflFolderFile, type XflPackage } from './container';
import { readXflDocument, XflDocumentError } from './document';

const NOT_FLA = 'This file is not a FLA document.';
const DAMAGED = 'The file is damaged.';

const fail = (code: FlaError['code'], message: string, warning: FlaWarning): FlaImportResult => ({ ok: false, error: { code, message, warning } });

/** O aviso do original para cada problema do contêiner. */
export function xflWarningOf(problem: XflContainerProblem): FlaWarning {
  switch (problem) {
    case 'too-many-entries':
    case 'too-big':
    case 'ratio':
    case 'too-deep':
      return 'unknown-error';
    case 'no-document':
      return 'error-opening';
    default:
      return 'unexpected-format';
  }
}

/** O erro de importação de um problema do contêiner; `no-document` (sem DOMDocument.xml) é "not-fla", como o sucessor ("An error occurred opening file"). */
export function xflContainerFailure(problem: XflContainerProblem): FlaImportResult {
  return problem === 'no-document' ? fail('not-fla', NOT_FLA, 'error-opening') : fail('damaged', DAMAGED, xflWarningOf(problem));
}

function importPackage(open: () => XflPackage, fileName: string): FlaImportResult {
  try {
    const pkg = open();
    const name = xflDocumentName(pkg);
    if (name === null) return xflContainerFailure('no-document');
    const bytes = pkg.file(name);
    if (bytes === null) return xflContainerFailure('no-document');
    const decoded = decodeXmlBytes(bytes);
    if (!decoded.ok) return fail('damaged', DAMAGED, 'failed-to-open');
    const parsed = parseXml(decoded.text, XML_LIMITS);
    if (!parsed.ok || parsed.root.local !== 'DOMDocument') return fail('damaged', DAMAGED, 'failed-to-open');
    const { tree, extra, jpegQuality } = readXflDocument(parsed.root, xflFileReader(pkg));
    const { doc: bare, view } = unresolvedDocumentFromFlaTree(tree, fileName);
    // Símbolo que se contém (o sucessor cai) e aninhamento fundo são recusados antes do resolveInstances, que é recursivo.
    const [early] = checkDocument(bare, 1, ['cycle', 'depth']);
    if (early) return fail('damaged', documentDamagedText(early), 'failed-to-open');
    // A Quality do documento: o item Photo sem qualidade própria é desenhado com ela; a de fábrica (80) é a ausência da chave.
    const doc = resolveInstances(jpegQuality === null ? bare : setPublishSettings(bare, { ...publishSettingsOf(bare), jpegQuality }));
    const [problem] = checkDocument(doc, 1);
    if (problem) return fail('damaged', documentDamagedText(problem), 'failed-to-open');
    return { ok: true, doc, view, omitted: addOmitted(omittedCounts(tree), extra), primitives: primitiveCounts(tree) };
  } catch (e) {
    if (e instanceof XflContainerError) return xflContainerFailure(e.problem);
    if (e instanceof XflDocumentError) return fail('damaged', DAMAGED, 'failed-to-open');
    return fail('damaged', DAMAGED, 'failed-to-open');
  }
}

/** Nunca lança. Só devolve documento que passa no checkDocument. `fileName` vira doc.name. */
export function importXflZip(bytes: Uint8Array, fileName: string): FlaImportResult {
  return importPackage(() => readXflZip(bytes), fileName);
}

/** A pasta XFL: os arquivos que o main listou (só os bytes de `xflWantsFile`). */
export function importXflFolder(files: readonly XflFolderFile[], fileName: string): FlaImportResult {
  return importPackage(() => xflFolderPackage(files), fileName);
}

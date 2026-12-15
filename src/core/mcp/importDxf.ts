// A ferramenta MCP import_dxf: File > Import > Import to Stage e Import to Library de um DXF de texto, pelo texto ou pelo caminho de um arquivo. Roda o mesmo planImport do menu
// (src/core/importMedia.ts), então o grupo de traços e textos, o Graphic da Library e a linha do History são os do Import de imagem. O arquivo é lido pelo renderer antes da chamada
// (McpEditEnv.dxfFile, como o import_svg), junto com as faces dos textos; aqui só a regra. Mensagens de erro nunca citam o texto do DXF. Puro.
import { keyframeAt, type Doc } from '../document';
import { dxfFailureText, readDxf, readDxfBytes, type DxfRead } from '../dxf/dxfImport';
import { dxfImportedFile, fileNameOf, planImport } from '../importMedia';
import { commitStageSelection } from '../multiLayer';
import type { DocumentEditorState } from '../openDocuments';
import { libraryOf } from '../symbol';
import { resolveDrawLayer, type DrawTarget } from './draw';
import type { McpEdit, McpEditEnv, McpImportFile } from './edit';
import { isAbsolutePath, windowsPathProblem } from './files';
import { failOutcome, nestingTooDeepText, nestsTooDeepIn, objectIdAt, okOutcome, type McpOutcome } from './world';

type Args = Readonly<Record<string, unknown>>;

const bad = (text: string) => failOutcome(`Invalid arguments: ${text}.`);

/**
 * O caminho serve para ler? null = sim (o renderer lê o arquivo); senão o McpImportFile de recusa, sem tocar em nenhum arquivo: relativo, no Windows nome reservado de dispositivo ou
 * caractere proibido e o que não termina em `.dxf`, como as outras ferramentas de arquivo.
 */
export function dxfPathProblem(path: string, platform: string): McpImportFile | null {
  if (!isAbsolutePath(path, platform)) return { path, failure: 'relative' };
  if (platform === 'win32') {
    const problem = windowsPathProblem(path);
    if (problem !== null) return { path, failure: 'path', message: problem };
  }
  if (!/\.dxf$/i.test(fileNameOf(path))) return { path, failure: 'path', message: 'path must end with .dxf' };
  return null;
}

/**
 * import_dxf, nesta ordem: `dxf` e `path` juntos, nenhum dos dois, `layer` com `target: 'library'`, o caminho (relativo, nome que o Windows reserva, ilegível), a leitura do DXF (a
 * recusa vira a mensagem), a camada do palco (as mesmas recusas do desenho), o plano do Import (nada desenhado, aninhamento). Um passo: `import.stage` ou `import.library`. No palco o
 * grupo vai ao centro do palco (o MCP não tem vista); na Library o nome repetido vira "<nome> copy" (não há janela para perguntar).
 */
export function importDxfTool(editor: DocumentEditorState, view: Doc, at: DrawTarget, env: McpEditEnv, args: Args): McpOutcome<McpEdit> {
  const hasDxf = args.dxf !== undefined;
  const hasPath = args.path !== undefined;
  if (hasDxf && hasPath) return bad('give dxf or path, not both');
  if (!hasDxf && !hasPath) return failOutcome('Invalid arguments: missing argument "dxf" or "path".');
  const target = args.target === 'library' ? 'library' : 'stage';
  if (target === 'library' && args.layer !== undefined) return bad('layer only applies to target "stage"');

  let read: DxfRead;
  let name = 'DXF';
  let path = '';
  if (hasPath) {
    path = args.path as string;
    const file = env.dxfFile;
    const mine = file !== undefined && file.path === path ? file : undefined;
    if (mine && 'failure' in mine && mine.failure === 'relative') return bad('path must be absolute');
    if (mine && 'failure' in mine && mine.failure === 'path') return bad(mine.message ?? 'path is not valid');
    name = fileNameOf(path);
    if (!mine || 'failure' in mine) return failOutcome(`Could not read "${name}".${mine && 'failure' in mine && mine.message ? ` ${mine.message}` : ''}`);
    // A leitura que o renderer já fez (para carregar as fontes) vale quando é do mesmo arquivo; senão lê aqui.
    read = env.dxfRead && env.dxfRead.source === mine.bytes ? env.dxfRead.read : readDxfBytes(mine.bytes);
  } else read = env.dxfRead && env.dxfRead.source === args.dxf ? env.dxfRead.read : readDxf(args.dxf as string);
  if (!read.ok) return failOutcome(`Could not read "${name}": ${dxfFailureText(read.failure)}`);
  const made = dxfImportedFile(name, path, undefined, read, env.fonts);
  const file = made.file!;
  if (file.placed === null) {
    // As notas dos tipos não lidos vêm antes; a última linha é a de nada desenhado (ou das extensões inválidas).
    const line = made.output.at(-1)!.slice(name.length + 2);
    return failOutcome(line === 'Nothing to draw.' ? 'Nothing to draw: the DXF has no drawn entities.' : `Nothing to draw: ${line}`);
  }

  let layer = at.layer;
  if (target === 'stage') {
    const found = resolveDrawLayer(view, at, args);
    if (!found.ok) return found;
    layer = found.value;
  }
  const plan = planImport({ view, selection: at.selection, layer, frame: at.frame, inScope: false }, [file], { target, center: [view.width / 2, view.height / 2], sequence: false, now: env.now, fps: view.frameRate, choice: 'keep' });
  if (!plan || plan.kind !== 'step') return failOutcome('Nothing to draw: the DXF has no drawn entities.');
  if (nestsTooDeepIn(editor, plan.doc)) return failOutcome(nestingTooDeepText('Import'));

  const stage = target === 'stage';
  // O Import to Stage solta a seleção de antes (commitStageSelection, que o checkpoint grava); o to Library não toca nela.
  const committed = stage && at.selection ? commitStageSelection(view, at.selection) : null;
  // O grupo novo é o último elemento do keyframe que cobre o quadro.
  const key = stage ? keyframeAt(plan.doc.timelines[0]!.layers[layer]!, at.frame) : undefined;
  const created = key ? objectIdAt(plan.doc.timelines[0]!, layer, at.frame, key.elements.length - 1) : null;
  const known = new Set(libraryOf(view).map((s) => s.id));
  const symbol = stage ? undefined : libraryOf(plan.doc).findLast((s) => !known.has(s.id))?.id;
  return okOutcome({
    action: plan.action,
    committed,
    view: plan.doc,
    selection: plan.selection,
    current: stage && args.layer !== undefined ? layer : null,
    clearCells: false,
    created: created === null ? [] : [created],
    ...(symbol !== undefined ? { symbolId: symbol } : {}),
    output: made.output,
  });
}

// A ferramenta MCP import_svg: File > Import > Import to Stage e Import to Library de um SVG, pelo texto ou pelo caminho de um arquivo. Roda o mesmo planImport do
// menu (src/core/importMedia.ts), então o grupo de Drawing Objects, o Graphic da Library e a linha do History são os do Import de imagem. O arquivo é lido pelo renderer antes
// da chamada (McpEditEnv.svgFile, como o add_text carrega a fonte); aqui só a regra. Mensagens de erro nunca citam o texto do SVG (só linha e coluna). Puro.
import { keyframeAt, type Doc } from '../document';
import { fileNameOf, planImport } from '../importMedia';
import { commitStageSelection } from '../multiLayer';
import type { DocumentEditorState } from '../openDocuments';
import { libraryOf } from '../symbol';
import { readSvg, readSvgBytes, svgOutputLines, type SvgRead } from '../svg/svgImport';
import { placeSvgTexts } from '../svg/svgTextPlacement';
import { resolveDrawLayer, type DrawTarget } from './draw';
import type { McpEdit, McpEditEnv, McpSvgFile } from './edit';
import { isAbsolutePath, windowsPathProblem } from './files';
import { failOutcome, nestingTooDeepText, nestsTooDeepIn, objectIdAt, okOutcome, type McpOutcome } from './world';

type Args = Readonly<Record<string, unknown>>;

const bad = (text: string) => failOutcome(`Invalid arguments: ${text}.`);

/**
 * O caminho serve para ler? null = sim (o renderer lê o arquivo); senão o McpSvgFile de recusa, sem tocar em nenhum arquivo: relativo (nada de ler o que não é absoluto), no
 * Windows nome reservado de dispositivo ou caractere proibido (ler `CON.svg` espera o teclado) e o que não termina em `.svg`, como as outras ferramentas de arquivo (que
 * recusam a extensão que não é a delas): senão qualquer arquivo do disco seria lido inteiro e o texto dele iria parar nas mensagens de erro do XML.
 */
export function svgPathProblem(path: string, platform: string): McpSvgFile | null {
  if (!isAbsolutePath(path, platform)) return { path, failure: 'relative' };
  if (platform === 'win32') {
    const problem = windowsPathProblem(path);
    if (problem !== null) return { path, failure: 'path', message: problem };
  }
  if (!/\.svg$/i.test(fileNameOf(path))) return { path, failure: 'path', message: 'path must end with .svg' };
  return null;
}

/**
 * import_svg, nesta ordem: `svg` e `path` juntos, nenhum dos dois, `layer` com `target: 'library'`, o caminho (relativo, nome que o Windows reserva, ilegível), a leitura do SVG (a
 * linha do Output vira a mensagem), a camada do palco (as mesmas recusas do desenho), o plano do Import (nada desenhado, aninhamento). Um passo: `import.stage` ou `import.library`.
 */
export function importSvgTool(editor: DocumentEditorState, view: Doc, at: DrawTarget, env: McpEditEnv, args: Args): McpOutcome<McpEdit> {
  const hasSvg = args.svg !== undefined;
  const hasPath = args.path !== undefined;
  if (hasSvg && hasPath) return bad('give svg or path, not both');
  if (!hasSvg && !hasPath) return failOutcome('Invalid arguments: missing argument "svg" or "path".');
  const target = args.target === 'library' ? 'library' : 'stage';
  if (target === 'library' && args.layer !== undefined) return bad('layer only applies to target "stage"');

  let read: SvgRead;
  let name = 'SVG';
  let path = '';
  if (hasPath) {
    path = args.path as string;
    const file = env.svgFile;
    const mine = file !== undefined && file.path === path ? file : undefined;
    if (mine && 'failure' in mine && mine.failure === 'relative') return bad('path must be absolute');
    if (mine && 'failure' in mine && mine.failure === 'path') return bad(mine.message ?? 'path is not valid');
    name = fileNameOf(path);
    if (!mine || 'failure' in mine) return failOutcome(`Could not read "${name}".${mine && 'failure' in mine && mine.message ? ` ${mine.message}` : ''}`);
    // A leitura que o renderer já fez (para carregar as fontes) vale quando é do mesmo arquivo; senão lê aqui.
    read = env.svgRead && env.svgRead.source === mine.bytes ? env.svgRead.read : readSvgBytes(mine.bytes);
  } else read = env.svgRead && env.svgRead.source === args.svg ? env.svgRead.read : readSvg(args.svg as string);
  // Os text viram campos com as fontes do ambiente (o renderer carregou as faces antes); as notas da colocação entram depois das da leitura.
  const placed: SvgRead = read.ok ? { ok: true, drawing: placeSvgTexts(read.drawing, env.fonts) } : read;
  const lines = svgOutputLines(name, placed);
  if (!placed.ok) return failOutcome(lines[0]!);
  const drawing = placed.drawing;

  let layer = at.layer;
  if (target === 'stage') {
    const found = resolveDrawLayer(view, at, args);
    if (!found.ok) return found;
    layer = found.value;
  }
  const file = { kind: 'svg' as const, name, path, drawing };
  const plan = planImport({ view, selection: at.selection, layer, frame: at.frame, inScope: false }, [file], { target, center: null, sequence: false, now: env.now, fps: view.frameRate });
  if (!plan || plan.kind !== 'step') return failOutcome('Nothing to draw: the SVG has no drawn elements.');
  if (nestsTooDeepIn(editor, plan.doc)) return failOutcome(nestingTooDeepText('Import'));

  const stage = target === 'stage';
  // O Import to Stage solta a seleção de antes (commitStageSelection, que o checkpoint grava); o to Library não toca nela.
  const committed = stage && at.selection ? commitStageSelection(view, at.selection) : null;
  // O grupo novo é o último elemento do keyframe que cobre o quadro (um arquivo só com `symbol` não põe grupo: só a Library ganha).
  const key = stage && drawing.items.length > 0 ? keyframeAt(plan.doc.timelines[0]!.layers[layer]!, at.frame) : undefined;
  const created = key ? objectIdAt(plan.doc.timelines[0]!, layer, at.frame, key.elements.length - 1) : null;
  const known = new Set(libraryOf(view).map((s) => s.id));
  // No Import to Library, o último Graphic novo: o do arquivo, quando há, que fica por último na Library.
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
    output: lines,
  });
}

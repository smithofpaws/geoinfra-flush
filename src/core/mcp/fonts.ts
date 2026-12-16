// As ferramentas MCP de fontes: list_fonts (as famílias que o add_text aceita, com os estilos e a origem) e load_font (usar a fonte de um arquivo sem instalá-la). A regra confere o pedido
// e devolve o plano que o renderer executa (o main lê, confere e guarda o arquivo); nada aqui toca o disco, muda o documento nem é passo de Desfazer. Puro.
import { faceKey, faceStyleName } from '../text/fonts';
import { entryStyles, fontFamilyEntries } from '../text/fontMenus';
import type { FontFaceInfo } from '../text/sfnt';
import { fontLoadFailureText, type FontLoadResult } from '../text/userFonts';
import { MCP_BUSY_TEXT, type McpBusy } from './edit';
import { MCP_FONT_TOOLS, isFontTool } from './fontTools';
import { MCP_FILE_BUSY_TEXT, isAbsolutePath, windowsPathProblem } from './files';
import type { McpToolResult } from './protocol';
import { checkToolArguments } from './tools';
import { failOutcome, okOutcome, type McpOutcome } from './world';

export type McpFontSource = 'installed' | 'loaded' | 'device';

export interface McpFontFamily {
  /** O nome que o add_text aceita: a chave da lista Family em inglês (FontFamilyEntry.key: a família tipográfica ou a do ID 1; o nome da fonte de dispositivo). */
  readonly family: string;
  /** Regular, Italic, Bold e Bold Italic que a família tem, depois os outros em ordem; a de dispositivo tem os quatro. */
  readonly styles: readonly string[];
  readonly source: McpFontSource;
}

/** O estado que a regra precisa; o renderer monta a cada chamada, depois das esperas. */
export interface McpFontEnv {
  /** O mcpBusyNow do App. 'playing' não recusa. */
  readonly busy: McpBusy | null;
  /** Uma ação de arquivo da interface em andamento (a Font Mapping guarda as fontes carregadas nesse intervalo). */
  readonly fileBusy: boolean;
  /** A plataforma do renderer: caminho absoluto e nome reservado (win32). */
  readonly platform: string;
  /** O catálogo do programa (as carregadas na frente, o sistema atrás), sem as fontes embutidas do documento. */
  readonly catalog: readonly FontFaceInfo[];
  /** As faces de <userData>/fonts, as carregadas. */
  readonly loaded: readonly FontFaceInfo[];
}

export type McpFontPlan =
  | { readonly kind: 'list'; readonly families: readonly McpFontFamily[] }
  /** O caminho já conferido (absoluto, com as regras do Windows); o renderer o pede ao main. */
  | { readonly kind: 'load'; readonly path: string };

type Args = Readonly<Record<string, unknown>>;

const bad = (text: string) => failOutcome(`Invalid arguments: ${text}.`);

/**
 * As famílias da lista Family em inglês (fontFamilyEntries, sem os itens de símbolo) com a origem: as de dispositivo (os três latinos e os dois japoneses) → 'device'; a que tem
 * alguma face (faceKey) entre as `loaded` → 'loaded'; as outras → 'installed'. `source` deixa só as dessa origem. A ordem é a da lista.
 */
export function fontFamilies(catalog: readonly FontFaceInfo[], loaded: readonly FontFaceInfo[], source?: McpFontSource): readonly McpFontFamily[] {
  const fromFile = new Set(loaded.map(faceKey));
  const families = fontFamilyEntries(catalog, { english: true }).map((entry): McpFontFamily => ({
    family: entry.key,
    styles: entryStyles(entry),
    source: entry.kind === 'device' ? 'device' : entry.faces.some((f) => fromFile.has(faceKey(f))) ? 'loaded' : 'installed',
  }));
  return source === undefined ? families : families.filter((f) => f.source === source);
}

/**
 * null = `name` não é de fonte. Ordem: argumentos (checkToolArguments) → list_fonts (só leitura: nunca recusa por ocupado) → load_font: env.busy 'modal'/'drag'/'textEdit'
 * (MCP_BUSY_TEXT; tocando segue) → env.fileBusy (MCP_FILE_BUSY_TEXT) → caminho (isAbsolutePath; no win32, windowsPathProblem). Não precisa de documento aberto; nunca muda nada e
 * nunca é passo de Desfazer.
 */
export function runFontTool(env: McpFontEnv, name: string, args: Args): McpOutcome<McpFontPlan> | null {
  if (!isFontTool(name)) return null;
  const invalid = checkToolArguments(MCP_FONT_TOOLS.find((t) => t.name === name)!, args);
  if (invalid !== null) return failOutcome(invalid);
  if (name === 'list_fonts') return okOutcome({ kind: 'list', families: fontFamilies(env.catalog, env.loaded, args.source as McpFontSource | undefined) });
  if (env.busy && env.busy !== 'playing') return failOutcome(MCP_BUSY_TEXT[env.busy]);
  if (env.fileBusy) return failOutcome(MCP_FILE_BUSY_TEXT);
  const path = args.path as string;
  if (!isAbsolutePath(path, env.platform)) return bad('path must be absolute');
  if (env.platform === 'win32') {
    const problem = windowsPathProblem(path);
    if (problem !== null) return bad(problem);
  }
  return okOutcome({ kind: 'load', path });
}

const json = (value: Record<string, unknown>): McpToolResult => ({ content: [{ type: 'text', text: JSON.stringify(value) }], structuredContent: value });

/**
 * list → { count, families }.
 * load ok → { path, file: o arquivo guardado, faces: [{ family, style, postScript, bold, italic }], replaced: os arquivos que ele substituiu }; family é a mesma chave do list_fonts
 * (a família tipográfica, senão a do ID 1) e style o nome do estilo na lista Style.
 * load que falhou → isError com fontLoadFailureText(plan.path, done); sem resposta do main (done ausente) também é erro.
 * O texto do content é o JSON do structuredContent.
 */
export function fontToolResult(plan: McpFontPlan, done?: FontLoadResult): McpToolResult {
  if (plan.kind === 'list') return json({ count: plan.families.length, families: plan.families });
  if (done === undefined) return { content: [{ type: 'text', text: 'The font file was not loaded.' }], isError: true };
  if (!done.ok) return { content: [{ type: 'text', text: fontLoadFailureText(plan.path, done) }], isError: true };
  return json({
    path: plan.path,
    file: done.stored,
    faces: done.faces.map((f) => ({ family: f.typographicFamily ?? f.family, style: faceStyleName(f), postScript: f.postScript, bold: f.bold, italic: f.italic })),
    replaced: done.removed,
  });
}

// O catálogo das ferramentas MCP de fontes: listar as famílias que o add_text aceita e carregar uma fonte de um arquivo sem instalá-la. Textos em inglês (é o que o cliente
// MCP e a LLM leem). A regra de cada ferramenta está em fonts.ts. Puro.
import type { JsonSchemaProperty, McpToolAnnotations, McpToolDefinition } from './protocol';
import { APP_NAME } from '../packaging';

export type McpFontToolName = 'list_fonts' | 'load_font';

const tool = (
  name: McpFontToolName,
  title: string,
  description: string,
  annotations: McpToolAnnotations,
  properties: Record<string, JsonSchemaProperty>,
  required: readonly string[] = [],
): McpToolDefinition => ({
  name,
  title,
  description,
  inputSchema: { type: 'object', properties, ...(required.length > 0 ? { required } : {}), additionalProperties: false },
  annotations,
});

/** As 2, nesta ordem, depois das de arquivo em tools/list. */
export const MCP_FONT_TOOLS: readonly McpToolDefinition[] = [
  tool(
    'list_fonts',
    'List fonts',
    'Lists the font families that add_text accepts: the device fonts (_sans, _serif, _typewriter and the two Japanese ones), the fonts installed on this computer and the fonts loaded with load_font. Each family comes with its styles (Regular, Italic, Bold and Bold Italic when it has them, then the others, such as Black) and its source: "device", "installed" or "loaded" (a family with at least one face from a loaded file is "loaded"). The fonts embedded in a document are not listed. Give source to list only the families of that source. Reading only: no Undo step.',
    { readOnlyHint: true },
    { source: { type: 'string', enum: ['installed', 'loaded', 'device'], description: 'Only the families of this source. Default: all.' } },
  ),
  tool(
    'load_font',
    'Load a font file',
    `Loads a font file so that text can use it at once, without installing it on the computer and without restarting ${APP_NAME}. It takes .ttf, .otf, .ttc and .otc files (WOFF, WOFF2 and Type 1 fonts are refused) and the path must be absolute. The file is copied to the data folder of ${APP_NAME} and stays loaded in the next sessions; loading the same file again, or another file with the same PostScript name, replaces it (the most recent wins), and a loaded face is used instead of an installed one with the same PostScript name. It works in the whole program (add_text, the Properties panel, the exports) and needs no open document. Loading is not an Undo step. The answer lists every face of the file with its family (the name add_text accepts), style and PostScript name, and the copy in the data folder as file: to take a loaded font away, delete that file.`,
    { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    { path: { type: 'string', description: 'Absolute path of a .ttf, .otf, .ttc or .otc file.' } },
    ['path'],
  ),
];

const NAMES: ReadonlySet<string> = new Set(MCP_FONT_TOOLS.map((t) => t.name));
export const isFontTool = (name: string): name is McpFontToolName => NAMES.has(name);

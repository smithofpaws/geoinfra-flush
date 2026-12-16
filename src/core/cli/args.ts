// A linha de comando que exporta uma figura sem abrir janela (puro): os argumentos, o texto da ajuda, o JSON dos parâmetros, a tabela de formatos e
// os códigos de saída. Quem lê o disco e abre a janela é o main; aqui só se decide o que foi pedido e se o pedido está certo.
import { LINUX_NAME } from '../packaging';
import { isParamName } from '../text/textParams';

/** 0 gravou, 1 falhou (documento, parâmetro, exportação ou gravação), 2 argumentos errados. */
export const CLI_EXIT = { written: 0, failed: 1, usage: 2 } as const;

export type CliFormat = 'png' | 'jpeg' | 'svg' | 'pdf' | 'dxf' | 'gif' | 'swf' | 'mp4' | 'webm' | 'html';

/** O formato de cada extensão (sem diferença de maiúsculas) e se é uma imagem de um quadro só, que aceita --frame. A interface grava .jpeg, .htm e .dxf pelo mesmo caminho. */
export const CLI_FORMATS: readonly { readonly extensions: readonly string[]; readonly format: CliFormat; readonly still: boolean }[] = [
  { extensions: ['.png'], format: 'png', still: true },
  { extensions: ['.jpg', '.jpeg'], format: 'jpeg', still: true },
  { extensions: ['.svg'], format: 'svg', still: true },
  { extensions: ['.pdf'], format: 'pdf', still: true },
  { extensions: ['.dxf'], format: 'dxf', still: true },
  { extensions: ['.gif'], format: 'gif', still: false },
  { extensions: ['.swf'], format: 'swf', still: false },
  { extensions: ['.mp4'], format: 'mp4', still: false },
  { extensions: ['.webm'], format: 'webm', still: false },
  { extensions: ['.html', '.htm'], format: 'html', still: false },
];

/** O formato pela extensão do último nome do caminho; null sem extensão ou desconhecida. */
export function cliFormatOf(path: string): CliFormat | null {
  const name = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return null;
  const extension = name.slice(dot).toLowerCase();
  return CLI_FORMATS.find((f) => f.extensions.includes(extension))?.format ?? null;
}

export type CliParamSource = { readonly kind: 'set'; readonly name: string; readonly value: string } | { readonly kind: 'file'; readonly path: string };
export interface CliExportArgs {
  readonly input: string;
  readonly output: string;
  readonly format: CliFormat;
  readonly sources: readonly CliParamSource[];
  /** O quadro da primeira cena (a partir de 1) das imagens de um quadro só. */
  readonly frame: number;
}
export type CliCommand =
  | { readonly kind: 'none' } // nenhuma chave nossa: a partida de sempre (os caminhos dos argumentos são abertos)
  | { readonly kind: 'help' }
  | { readonly kind: 'export'; readonly args: CliExportArgs }
  | { readonly kind: 'invalid'; readonly message: string };

/**
 * As chaves do Chromium e do Electron que passam sem erro (sem o `--`): o nome inteiro, ou o prefixo quando termina em "-". Valem como `--nome` e
 * `--nome=valor`; o valor nunca vem no argumento seguinte, como o Chromium os lê.
 */
export const CHROMIUM_SWITCHES: readonly string[] = [
  'enable-', 'disable-', 'use-', 'ignore-', 'ozone-', 'force-', 'allow-', 'js-', 'log-', 'remote-debugging-', 'proxy-', 'inspect', 'no-sandbox', 'no-zygote',
  'no-proxy-server', 'in-process-gpu', 'headless', 'lang', 'v', 'vmodule', 'user-data-dir', 'gtk-version', 'password-store', 'host-rules', 'disk-cache-dir',
];
const isChromiumSwitch = (arg: string): boolean => {
  const name = arg.slice(2).split('=')[0]!;
  return arg.startsWith('--') && CHROMIUM_SWITCHES.some((s) => (s.endsWith('-') ? name.startsWith(s) : name === s));
};

const VALUE_KEYS = ['--export', '--set', '--params', '--frame'] as const;
type ValueKey = (typeof VALUE_KEYS)[number];
const isValueKey = (key: string): key is ValueKey => (VALUE_KEYS as readonly string[]).includes(key);

/** \n (barra e n) vira quebra de linha e \\ vira uma barra; o resto fica como está. */
export function unescapeSetValue(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i]!;
    const next = raw[i + 1];
    if (c === '\\' && next === 'n') {
      out += '\n';
      i++;
    } else if (c === '\\' && next === '\\') {
      out += '\\';
      i++;
    } else out += c;
  }
  return out;
}

const stillNames = (): string => {
  const names = CLI_FORMATS.filter((f) => f.still).map((f) => f.extensions[0]!.slice(1));
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
};
const invalid = (message: string): CliCommand => ({ kind: 'invalid', message });

/**
 * Lê os argumentos (já sem o executável e, no `electron .`, sem o app). Entra no modo linha de comando quando aparece --export, --set, --params,
 * --frame (também como --chave=valor), --help ou -h; senão `none` e a partida de sempre abre os arquivos, com ou sem chaves desconhecidas.
 */
export function parseCommandLine(args: readonly string[]): CliCommand {
  if (args.some((a) => a === '--help' || a === '-h')) return { kind: 'help' };
  if (!args.some((a) => isValueKey(a.split('=')[0]!))) return { kind: 'none' };
  const inputs: string[] = [];
  const sources: CliParamSource[] = [];
  let output: string | null = null;
  let frame: number | null = null;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === '') continue;
    if (!arg.startsWith('-')) {
      inputs.push(arg);
      continue;
    }
    const eq = arg.indexOf('=');
    const key = eq < 0 ? arg : arg.slice(0, eq);
    if (!isValueKey(key)) {
      if (isChromiumSwitch(arg)) continue;
      return invalid(`unknown option "${arg}".`);
    }
    // O valor é o argumento seguinte como está, mesmo começando com "-".
    const value = eq >= 0 ? arg.slice(eq + 1) : args[++i];
    if (value === undefined) return invalid(`${key} needs a value.`);
    if (key === '--export') {
      if (output !== null) return invalid('--export was given more than once.');
      output = value;
    } else if (key === '--frame') {
      if (frame !== null) return invalid('--frame was given more than once.');
      if (!/^[1-9][0-9]*$/.test(value) || !Number.isSafeInteger(Number(value))) return invalid(`--frame needs a whole number from 1 (got "${value}").`);
      frame = Number(value);
    } else if (key === '--params') sources.push({ kind: 'file', path: value });
    else {
      const at = value.indexOf('=');
      if (at < 0) return invalid(`--set needs name=value (got "${value}").`);
      const name = value.slice(0, at);
      if (!isParamName(name)) return invalid(`"${name}" is not a valid parameter name (letters, digits, "_", "-" and "."; it cannot start with a digit).`);
      sources.push({ kind: 'set', name, value: unescapeSetValue(value.slice(at + 1)) });
    }
  }
  if (inputs.length === 0) return invalid(`give the document to open: ${LINUX_NAME} <document> --export <file>.`);
  if (inputs.length > 1) return invalid(`only one document can be given (got "${inputs[0]}" and "${inputs[1]}").`);
  if (output === null) return invalid('--export is required.');
  const format = cliFormatOf(output);
  if (format === null) {
    const list = CLI_FORMATS.flatMap((f) => f.extensions).join(', ');
    return invalid(`cannot tell the format of "${output}": end the file name in one of ${list}.`);
  }
  if (frame !== null && !CLI_FORMATS.find((f) => f.format === format)!.still) return invalid(`--frame only applies to ${stillNames()}.`);
  return { kind: 'export', args: { input: inputs[0]!, output, format, sources, frame: frame ?? 1 } };
}

/** O JSON do --params: um objeto de nome → texto ou número (BOM inicial aceito); o escape é o do próprio JSON. */
export function parseParamsJson(
  text: string,
  path: string,
): { readonly ok: true; readonly params: readonly (readonly [string, string])[] } | { readonly ok: false; readonly message: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  } catch {
    return { ok: false, message: `the file "${path}" is not valid JSON.` };
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { ok: false, message: `the file "${path}" must hold an object of name: text pairs.` };
  const params: (readonly [string, string])[] = [];
  for (const [name, value] of Object.entries(raw)) {
    if (!isParamName(name)) return { ok: false, message: `"${name}" in "${path}" is not a valid parameter name.` };
    if (typeof value === 'string') params.push([name, value]);
    else if (typeof value === 'number') params.push([name, String(value)]);
    else return { ok: false, message: `the value of "${name}" in "${path}" must be text or a number.` };
  }
  return { ok: true, params };
}

/** --set e --params na ordem da linha; o último valor de um nome vale (e fica na posição do primeiro). `texts` = o conteúdo de cada --params que o main leu, pelo caminho dado. */
export function mergeParams(
  sources: readonly CliParamSource[],
  texts: ReadonlyMap<string, string>,
): { readonly ok: true; readonly params: ReadonlyMap<string, string> } | { readonly ok: false; readonly message: string } {
  const params = new Map<string, string>();
  for (const source of sources) {
    if (source.kind === 'set') {
      params.set(source.name, source.value);
      continue;
    }
    const text = texts.get(source.path);
    if (text === undefined) return { ok: false, message: `the file "${source.path}" was not read.` };
    const parsed = parseParamsJson(text, source.path);
    if (!parsed.ok) return parsed;
    for (const [name, value] of parsed.params) params.set(name, value);
  }
  return { ok: true, params };
}

export function cliHelpText(): string {
  return [
    `Usage: ${LINUX_NAME} <document> --export <file> [options]`,
    '',
    'Opens a document without a window, replaces texts and writes the export. The',
    'document can be a .nfl or an original .fla file.',
    '',
    'Options:',
    '  --export <file>       File to write (overwritten if it exists; its folder must exist).',
    '                        The format comes from the extension: .png .jpg .gif .svg .pdf',
    '                        .dxf .swf .mp4 .webm .html',
    '  --set name=value      Text to put in the document. It replaces the marker {{name}} in any',
    '                        text (only the marker, keeping the style around it) and the whole',
    '                        text of a Dynamic or Input field whose instance name is "name".',
    '                        Repeat for more names. In the value, \\n is a line break and \\\\ a',
    '                        backslash.',
    '  --params <file.json>  The same, from a JSON object of name: text (or number) pairs.',
    '                        Mixed with --set in the order given; the last value of a name wins.',
    '  --frame <n>           Frame of the first scene to export (default 1); only for .png,',
    '                        .jpg, .svg, .pdf and .dxf.',
    '  -h, --help            Show this text.',
    '',
    'The file written is printed to stdout; warnings go to stderr.',
    'Exit codes: 0 written, 1 failed, 2 wrong arguments.',
    '',
    'Example:',
    `  ${LINUX_NAME} figure.nfl --set area="12,5 m²" --set title="Lot 3" --export figure.png`,
    '',
  ].join('\n');
}

/** A mensagem de argumento errado (stderr, saída 2). */
export const cliUsageError = (message: string): string => `Error: ${message}\nRun ${LINUX_NAME} --help to see the options.`;

/** O documento do argumento não existe (stderr, saída 1). */
export const cliMissingInputText = (path: string): string => `Error: cannot open "${path}": the file does not exist.`;

// O arquivo por trás do documento aberto: nome da aba, caminho e o asterisco de "alterado".
// Regras do asterisco como o original.

/** O arquivo por trás do documento aberto. */
export interface DocumentFile {
  /** Caminho completo, ou null se nunca foi salvo. */
  path: string | null;
  /** Nome na aba: "Untitled-N" ou o nome do arquivo com a extensão, sem a pasta. */
  name: string;
  /** Mudou desde o último save (ou desde que foi criado/aberto). */
  dirty: boolean;
  /** O caminho de onde o documento foi lido quando ele não tem `path` (o .fla importado): é por ele que o Open acha o já aberto. Ausente = nenhum. */
  source?: string;
}

/** A extensão do documento do Flush (o mesmo texto do .nfl, outro nome). */
export const FLU_EXT = '.flu';

export const untitledName = (n: number): string => `Untitled-${n}`;

export const untitledFile = (n: number): DocumentFile => ({ path: null, name: untitledName(n), dirty: false });

/** Nome do arquivo sem a pasta; aceita "/" e "\\" (Windows e Linux), acentos e espaços. */
export function fileNameOf(path: string): string {
  return path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
}

export const openedFile = (path: string): DocumentFile => ({ path, name: fileNameOf(path), dirty: false });

/** Termina em .flu, sem diferenciar maiúsculas. */
export const isFluPath = (path: string): boolean => path.toLowerCase().endsWith(FLU_EXT);

/** Termina em .nfl, sem diferenciar maiúsculas (o documento do Flush, que o Flush continua abrindo e gravando). */
export const isNflPath = (path: string): boolean => path.toLowerCase().endsWith('.nfl');

/** O nome do documento sem a extensão de documento (.flu, .nfl, .fla, .xfl): a base dos nomes de saída (publicação, exportação, o .fla gravado). */
export const documentBaseName = (name: string): string => name.replace(/\.(flu|nfl|fla|xfl)$/i, '');

/** Termina em .fla, sem diferenciar maiúsculas. */
export const isFlaPath = (path: string): boolean => path.toLowerCase().endsWith('.fla');

/** Termina em .xfl, sem diferenciar maiúsculas (o marcador da pasta XFL e o XFL gravado com essa extensão). */
export const isXflPath = (path: string): boolean => path.toLowerCase().endsWith('.xfl');

/**
 * Documento aberto de um .fla: sem caminho (Save vira Save As e nunca grava por cima do .fla), nome com .fla, sem asterisco.
 * Hoje o Save As grava .fla, mas o aberto continua sem caminho: o programa não grava por cima do arquivo do original sem o usuário escolher.
 */
export const importedFile = (path: string): DocumentFile => ({ path: null, name: fileNameOf(path), dirty: false, source: path });

/** O caminho que identifica o documento aberto: o do arquivo, senão o de onde o .fla foi lido; null = Untitled. */
export const documentPathOf = (file: DocumentFile): string | null => file.path ?? file.source ?? null;

/**
 * Qualquer alteração, undo ou redo. Como no original, voltar ao desenho salvo por undo não apaga o
 * asterisco: só salvar apaga. Devolve o mesmo objeto se já estava marcado.
 */
export function markChanged(file: DocumentFile): DocumentFile {
  return file.dirty ? file : { ...file, dirty: true };
}

/** Depois de gravar com sucesso em `path` (Save ou Save As). */
export const markSaved = (_file: DocumentFile, path: string): DocumentFile => openedFile(path);

/** Texto da aba e do título: nome + "*" se alterado. */
export const tabTitle = (file: DocumentFile): string => (file.dirty ? `${file.name}*` : file.name);

/** Os formatos que o Save grava. */
export type SaveFormat = 'nfl' | 'fla';

/** Um tipo da janela de abrir ou gravar. */
export interface DialogFilter {
  readonly name: string;
  readonly extensions: readonly string[];
}

/** Os tipos da janela do Save As, na ordem em que aparecem (o primeiro é o padrão). o .flu grava o texto do documento (format 'nfl'). */
export const SAVE_AS_FILTERS: readonly (DialogFilter & { readonly format: SaveFormat })[] = [
  { name: 'Flush Document (*.flu)', extensions: ['flu'], format: 'nfl' },
  { name: 'FLA Document (*.fla)', extensions: ['fla'], format: 'fla' },
];

/** O Open também abre o .fla do original. e o XFL (o .fla zip do CS5 em diante abre pelo filtro do .fla; a pasta XFL, pelo .xfl dela). .flu e .nfl. */
export const OPEN_FILTERS: readonly DialogFilter[] = [
  { name: 'All Formats (*.flu, *.nfl, *.fla, *.xfl)', extensions: ['flu', 'nfl', 'fla', 'xfl'] },
  { name: 'Flush Document (*.flu, *.nfl)', extensions: ['flu', 'nfl'] },
  { name: 'FLA Document (*.fla)', extensions: ['fla'] },
  { name: 'XFL Document (*.xfl)', extensions: ['xfl'] },
  { name: 'All Files', extensions: ['*'] },
];

/** O "Open as Library" continua com os tipos das versões anteriores (a Library de um XFL entra no ). */
export const LIBRARY_OPEN_FILTERS: readonly DialogFilter[] = [
  { name: 'All Formats (*.flu, *.nfl, *.fla)', extensions: ['flu', 'nfl', 'fla'] },
  { name: 'Flush Document (*.flu, *.nfl)', extensions: ['flu', 'nfl'] },
  { name: 'FLA Document (*.fla)', extensions: ['fla'] },
  { name: 'All Files', extensions: ['*'] },
];

/** O formato do caminho de gravação: .fla (sem diferenciar maiúsculas) é o original; o resto é o texto do documento (.flu e .nfl). */
export const saveFormatOf = (path: string): SaveFormat => (isFlaPath(path) ? 'fla' : 'nfl');

/** .fla, .flu e .nfl (sem diferenciar maiúsculas) ficam como estão; o resto ganha .flu. */
export const ensureSaveExtension = (path: string): string => (isFlaPath(path) || isFluPath(path) || isNflPath(path) ? path : path + FLU_EXT);

/** Nome sugerido no Save As: o nome atual sem .flu/.nfl/.fla/.xfl, com .flu ("Untitled-1" → "Untitled-1.flu"; "a.nfl" → "a.flu"; "B.FLA" → "B.flu"). */
export const suggestedFileName = (file: DocumentFile): string =>
  (isFluPath(file.name) || isNflPath(file.name) || isFlaPath(file.name) || isXflPath(file.name) ? file.name.slice(0, -FLU_EXT.length) : file.name) + FLU_EXT;

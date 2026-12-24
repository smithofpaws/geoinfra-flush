// Abre um .fla do original até a árvore de objetos: CFB → Contents → páginas das cenas. Nunca lança.
import { FlaReadError } from './archive';
import { CfbError, isCfb, readCfb } from './cfb';
import type { FlaFontEntry } from './fontRecord';
import { type FlaContents, type FlaDocumentFields, type FlaFolderEntry, type FlaUnreadableStream, type FlaMediaEntry, type FlaSymbolEntry, FlaMissingPageError, readContents } from './contents';
import { readFlaHeader } from './header';
import { checkBitmapStream, type FlaBitmapStream, MEDIA_PIXEL_BUDGET, readBitmapStream, readSoundStream } from './media';
import { type FlaPage, readPage } from './page';
import { APP_NAME } from '../packaging';

export type FlaErrorCode = 'not-fla' | 'newer-version' | 'other-version' | 'damaged' | 'unreadable';

/** Os cinco avisos do original ao abrir um .fla estragado. */
export type FlaWarning = 'unexpected-format' | 'error-opening' | 'docfile-corrupted' | 'failed-to-open' | 'unknown-error';

/** O .fla gravado no formato novo (ZIP com um XFL), sem o nome do programa que o gravou. */
export const FLA_NEWER_VERSION_TEXT = `It was saved in the newer FLA format (a compressed XFL), which ${APP_NAME} does not open. ${APP_NAME} opens XFL documents.`;
/** O .fla binário de outra versão (a versão do Contents fora de 0x0136 a 0x0147). */
export const FLA_OTHER_VERSION_TEXT = `It was saved by another version of the FLA format, which ${APP_NAME} does not open.`;

export interface FlaError {
  readonly code: FlaErrorCode;
  /** Para o usuário, em inglês, sem o nome do arquivo (sem `warning`, o renderer põe "Could not open "<nome>". " na frente). */
  readonly message: string;
  /** Onde parou (testes): stream e byte. */
  readonly at?: { readonly stream: string; readonly offset: number };
  /** Presente = a interface mostra o aviso do original (flaWarningText); ausente = o texto próprio com o nome. */
  readonly warning?: FlaWarning;
}

/** O texto do Flush para cada aviso do original; `path` = o caminho completo do arquivo. */
export function flaWarningText(warning: FlaWarning, path: string): string {
  switch (warning) {
    case 'unexpected-format':
      return 'The format of this file is not recognized.';
    case 'error-opening':
      return `The file '${path}' could not be opened.`;
    case 'docfile-corrupted':
      return 'The internal structure of the file is damaged.';
    case 'failed-to-open':
      return 'The document could not be opened.';
    case 'unknown-error':
      return `Reading ${path} stopped with an unknown error.`;
  }
}

/** O que a interface e o MCP mostram: o aviso do original, ou o texto próprio com o nome do arquivo na frente. */
export function flaFailureText(error: FlaError, path: string, fileName: string): string {
  return error.warning ? flaWarningText(error.warning, path) : `Could not open "${fileName}". ${error.message}`;
}

export interface FlaScene extends FlaPage {
  readonly name: string;
  readonly stream: string;
}

/** Um símbolo da Library: a página citada pelo registro (igual à de cena). `ok` falso = a página não abriu (camadas vazias). */
export interface FlaSymbol extends FlaPage {
  readonly entry: FlaSymbolEntry;
  readonly ok: boolean;
}

/** Um bitmap ou som da Library; sem `bitmap` nem `samples` = a stream não abriu. */
export interface FlaMedia {
  readonly entry: FlaMediaEntry;
  readonly bitmap?: FlaBitmapStream;
  readonly samples?: Uint8Array;
  /** O MP3 como veio (o formato do registro com `FLA_MP3_FORMAT`); `samples` é o PCM provisório da prévia. */
  readonly mp3?: Uint8Array;
  /** O vídeo embutido: a stream `Media n` como veio (cópia). Vazia quando a stream falta ou não se lê (o item existe mesmo assim). */
  readonly video?: Uint8Array;
}

export interface FlaTree {
  readonly document: FlaDocumentFields;
  /** View > Rulers e os valores da janela Edit Guides do arquivo. */
  readonly view: FlaContents['view'];
  /** A cena atual e o próximo número de cena do arquivo. */
  readonly scenesState: FlaContents['scenesState'];
  /** A versão de ActionScript do perfil de publicação (null = o arquivo não diz: 3.0). */
  readonly actionScript: FlaContents['actionScript'];
  readonly publishSound: FlaContents['publishSound'];
  /** O texto do fim do Contents é Flush. Ausente = gravado por outro programa (o original). */
  readonly writtenBy?: 'self';
  readonly scenes: readonly FlaScene[];
  /** Símbolos na ordem do Contents. */
  readonly symbols: readonly FlaSymbol[];
  /** As páginas de tela (entradas de tipo 4 do Contents); a Library não as mostra. `ok` falso = a página não abriu. */
  readonly screenPages: readonly FlaSymbol[];
  /** Bitmaps e sons na ordem do Contents. */
  readonly media: readonly FlaMedia[];
  readonly folders: readonly FlaFolderEntry[];
  /** Os clipes compilados da Library (componentes de antes do CS3): fora do documento, contam no aviso. Ausente = 0. */
  readonly compiledClips?: number;
  /** Os símbolos de fonte da Library na ordem do arquivo (o mais novo primeiro); [] sem fonte. */
  readonly fonts: readonly FlaFontEntry[];
  /** Símbolos e mídias que não abriram ou cujo registro não lê, com o tipo do registro (nunca pelo nome). */
  readonly unreadable: readonly FlaUnreadableStream[];
  /** Os órfãos do Contents (nome nunca citado), só para diagnóstico: não contam no aviso nem na Library. */
  readonly orphans: readonly string[];
}

export type FlaTreeResult = { readonly ok: true; readonly tree: FlaTree } | { readonly ok: false; readonly error: FlaError };

const fail = (code: FlaErrorCode, message: string, at?: FlaError['at'], warning?: FlaWarning): FlaTreeResult => ({
  ok: false,
  error: { code, message, ...(at ? { at } : {}), ...(warning ? { warning } : {}) },
});

const NOT_FLA = 'This file is not a FLA document.';
const DAMAGED = 'The file is damaged.';

/** Nunca lança. */
export function readFlaTree(bytes: Uint8Array): FlaTreeResult {
  try {
    return readTree(bytes);
  } catch (e) {
    // Exceção que nenhum passo previu: o aviso genérico do original, nunca uma exceção para quem chama.
    return fail('damaged', DAMAGED, e instanceof FlaReadError ? { stream: '?', offset: e.offset } : undefined, 'failed-to-open');
  }
}

/** Os 13 primeiros bytes zero e 68 ou mais no arquivo: o original diz "An error occurred opening file" em vez de "Unexpected file format." (conferido). */
const looksZeroed = (bytes: Uint8Array): boolean => bytes.length >= 68 && bytes.subarray(0, 13).every((b) => b === 0);

function readTree(bytes: Uint8Array): FlaTreeResult {
  // O CS5 em diante grava um ZIP (XFL compactado).
  if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b) {
    return fail('newer-version', FLA_NEWER_VERSION_TEXT);
  }
  if (!isCfb(bytes)) return fail('not-fla', NOT_FLA, undefined, looksZeroed(bytes) ? 'error-opening' : 'unexpected-format');
  let cfb;
  try {
    cfb = readCfb(bytes);
  } catch (e) {
    // Versão do contêiner desconhecida: "Failed to open document."; o resto do contêiner estragado: "The docfile has been corrupted.".
    return fail('damaged', DAMAGED, undefined, e instanceof CfbError && e.problem === 'version' ? 'failed-to-open' : 'docfile-corrupted');
  }
  // Contêiner bom sem a stream Contents, ou com ela de tamanho 0: "An error occurred opening file".
  const entry = cfb.entries.find((e) => e.type === 'stream' && e.path === 'Contents');
  if (!entry || entry.size === 0) return fail('not-fla', NOT_FLA, undefined, 'error-opening');
  let contents: Uint8Array;
  try {
    contents = cfb.read('Contents');
  } catch (e) {
    // Tamanho declarado maior que a cadeia de setores: "An unknown error..."; cortado ou em laço: "Unexpected file format.".
    return fail('damaged', DAMAGED, { stream: 'Contents', offset: 0 }, e instanceof CfbError && e.problem === 'short-chain' ? 'unknown-error' : 'unexpected-format');
  }
  const header = readFlaHeader(contents);
  if (!header.ok) {
    return header.reason === 'other-version' ? fail('other-version', FLA_OTHER_VERSION_TEXT) : fail('damaged', DAMAGED, { stream: 'Contents', offset: header.offset }, 'unexpected-format');
  }

  const streams = cfb.entries.filter((e) => e.type === 'stream').map((e) => e.path);
  let info;
  try {
    info = readContents(contents, streams, header.format);
  } catch (e) {
    // O Contents cita uma página que não existe: "Failed to open document." (o original abre sem cena; o Flush não abre pela metade).
    return fail('damaged', DAMAGED, { stream: 'Contents', offset: e instanceof FlaReadError ? e.offset : 0 }, e instanceof FlaMissingPageError ? 'failed-to-open' : 'unexpected-format');
  }
  const scenes: FlaScene[] = [];
  for (const scene of info.scenes) {
    let page: FlaPage;
    try {
      page = readPage(cfb.read(scene.stream));
    } catch (e) {
      // A stream da página não existe: "Failed to open document."; tamanho maior que a cadeia: "An unknown error..."; cortada: "Unexpected file format.".
      if (e instanceof CfbError) {
        const warning: FlaWarning = e.problem === 'short-chain' ? 'unknown-error' : e.problem === 'cut' ? 'unexpected-format' : 'failed-to-open';
        return fail('damaged', DAMAGED, { stream: scene.stream, offset: 0 }, warning);
      }
      if (!(e instanceof FlaReadError)) return fail('damaged', DAMAGED, { stream: scene.stream, offset: 0 }, 'failed-to-open');
      // A página que não começa como página é arquivo quebrado; o resto é registro que o Flush ainda não lê.
      const notPage = e.message.startsWith('A página não começa');
      return notPage
        ? fail('damaged', DAMAGED, { stream: scene.stream, offset: e.offset }, 'unexpected-format')
        : fail('unreadable', `${APP_NAME} cannot read scene "${scene.name}" of this file yet.`, { stream: scene.stream, offset: e.offset });
    }
    scenes.push({ ...page, name: scene.name, stream: scene.stream });
  }
  const unreadable: FlaUnreadableStream[] = [...info.unplaced];
  const symbols: FlaSymbol[] = info.symbols.map((entry) => {
    try {
      return { ...readPage(cfb.read(entry.stream)), entry, ok: true };
    } catch (e) {
      if (!(e instanceof FlaReadError) && !(e instanceof Error)) throw e;
      unreadable.push({ stream: entry.stream, kind: 'symbol' });
      return { layers: [], currentFrame: 0, nextLayerNumber: 2, nextFolderNumber: 1, resynced: 0, guides: [], entry, ok: false };
    }
  });
  // As páginas de tela. Uma que não abre fica `ok: false`; o que a cita some do documento, e as definições de tipo (sem página de tela) nunca contam como erro.
  const screenPages: FlaSymbol[] = info.screenSymbols.map((entry) => {
    try {
      return { ...readPage(cfb.read(entry.stream)), entry, ok: true };
    } catch (e) {
      if (!(e instanceof Error)) throw e;
      return { layers: [], currentFrame: 0, nextLayerNumber: 2, nextFolderNumber: 1, resynced: 0, guides: [], entry, ok: false };
    }
  });
  // Orçamento de pixels do documento (o mesmo do XFL): o cru cortado de 26 bytes vale 256 MB.
  let spent = 0;
  const media: FlaMedia[] = info.media.map((entry) => {
    // O vídeo só é copiado: decodificar é de quem o mostra. Stream que falta ou não lê dá o item com os bytes vazios (não é mídia ilegível).
    if (entry.info.kind === 'video') {
      try {
        return { entry, video: cfb.read(entry.stream).slice() };
      } catch (e) {
        if (!(e instanceof Error)) throw e;
        return { entry, video: new Uint8Array(0) };
      }
    }
    try {
      const bytes = cfb.read(entry.stream);
      if (entry.info.kind !== 'bitmap') return { entry, ...readSoundStream(bytes, entry.info) };
      // O zlib abre de verdade (com teto): a stream que não abre é a stream que não lê, como a cortada.
      const bitmap = readBitmapStream(bytes, entry.info, (n) => {
        if (spent >= MEDIA_PIXEL_BUDGET) throw new FlaReadError('Orçamento de pixels do .fla esgotado', 0);
        spent += n;
      });
      checkBitmapStream(bitmap);
      return { entry, bitmap };
    } catch (e) {
      if (!(e instanceof Error)) throw e;
      unreadable.push({ stream: entry.stream, kind: 'media' });
      return { entry };
    }
  });
  return { ok: true, tree: { document: info.document, view: info.view, scenesState: info.scenesState, actionScript: info.actionScript, publishSound: info.publishSound, ...(info.writtenBy ? { writtenBy: info.writtenBy } : {}), scenes, symbols, screenPages, media, folders: info.folders, ...(info.compiledClips > 0 ? { compiledClips: info.compiledClips } : {}), fonts: info.fonts, unreadable, orphans: info.orphans } };
}

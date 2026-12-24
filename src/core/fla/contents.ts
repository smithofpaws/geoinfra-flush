// Stream `Contents` do .fla do original: cabeçalho, cenas, símbolos, mídias, pastas e campos do documento. Os campos do
// documento são localizados a partir do fim.
// O nome de uma stream é opaco ("P 1 123", "Page 1", "Qualquer coisa"). Quem diz o que ela é, é o registro do Contents que a cita: as
// cenas são a lista de cenas lida em ordem, os símbolos e as mídias são os registros 19 (depois da lista) e 07 que citam o nome.
import { ArchiveReader, FlaReadError } from './archive';
import { type FlaFormat, readFlaHeader, SCENE_CLASS } from './header';
import { COMPILED_CLIP_KIND, MEDIA_FIELDS_MARK, MEDIA_KIND, MEDIA_TAG_OF_BODY, MEDIA_VIDEO_CLASS, PAGE_RECORD_TAIL } from './recordVersions';
import { toColor } from '../color';
import type { GridAccuracy, GridSettings, GuideAccuracy, GuideSettings, SnapAlignSettings } from '../document';
import type { ScriptVersion } from '../publish';
import type { FlaSoundCodes } from '../publishSound';
import { type FlaFontEntry, readFontList } from './fontRecord';
import type { FlaSoundFields } from './mediaRecord';
import { readPlace } from './placeRecord';

/** O texto que o gravador (fla/write/contents.ts) põe no fim do Contents. */
const SELF_SAVED_BY = 'Flush';

export interface FlaDocumentFields {
  readonly width: number; // px no twip: twips / 20, sem truncar (7957 vira 397.85)
  readonly height: number;
  readonly frameRate: number; // 8.8 → número (12,5; 0,5)
  readonly backgroundColor: string; // '#rrggbb'
}

/** Os 8 bytes do id de um item, em hex; '' = a raiz da Library (zeros). */
export type FlaItemId = string;
export interface FlaSymbolEntry {
  readonly stream: string;
  readonly n: number;
  readonly name: string;
  readonly symbolType: 0 | 1 | 2 | 4; // 0 Graphic, 1 Button, 2 Movie Clip, 4 página de tela ou definição de tipo de tela (a Library não mostra)
  readonly folder: FlaItemId;
  readonly id: FlaItemId;
}
export type FlaMediaInfo =
  | { readonly kind: 'bitmap'; readonly compression: 0 | 1 | 2; readonly quality: number; readonly smoothing: boolean; readonly jpegLength: number; readonly deblocking: boolean }
  | ({ readonly kind: 'sound' } & FlaSoundFields)
  /** O vídeo embutido: o registro acaba na marca (a stream `Media n` é o conteúdo). */
  | { readonly kind: 'video' };
export interface FlaMediaEntry {
  readonly stream: string;
  readonly n: number;
  readonly name: string;
  readonly sourcePath: string;
  readonly modified: number;
  readonly folder: FlaItemId;
  readonly id: FlaItemId;
  readonly info: FlaMediaInfo;
}
export interface FlaFolderEntry {
  readonly name: string;
  readonly folder: FlaItemId;
  readonly id: FlaItemId;
}

/** O que o registro do Contents diz que uma stream da Library é: a página de um símbolo (u8 19 depois da lista de cenas) ou um bitmap
 *  ou som (u8 07). O nome da stream não conta. */
export type FlaLibraryStreamKind = 'symbol' | 'media';

/** Stream de símbolo ou de mídia que não abriu (registro ilegível, nome citado por mais de um registro, página ou mídia que não lê),
 *  com o tipo do registro que a cita. */
export interface FlaUnreadableStream {
  readonly stream: string;
  readonly kind: FlaLibraryStreamKind;
}

export interface FlaContents {
  /** As cenas na ordem da lista de cenas; `stream` = o nome que o registro cita, qualquer que seja. */
  readonly scenes: readonly { readonly name: string; readonly stream: string }[];
  readonly document: FlaDocumentFields;
  /** Os símbolos (páginas citadas depois da lista de cenas) na ordem do Contents. */
  readonly symbols: readonly FlaSymbolEntry[];
  /** As entradas de tipo 4 (as páginas de tela e as definições de tipo): não viram itens da Library. */
  readonly screenSymbols: readonly FlaSymbolEntry[];
  /** Os bitmaps e sons (registros 07) na ordem do Contents. */
  readonly media: readonly FlaMediaEntry[];
  readonly folders: readonly FlaFolderEntry[];
  /** Os clipes compilados (componentes de antes do CS3) da Library: lidos e pulados, não viram item nem entram em `unplaced`; contam no aviso. */
  readonly compiledClips: number;
  /** Antes `string[]` classificado pelo prefixo. */
  readonly unplaced: readonly FlaUnreadableStream[];
  /** As streams (fora o Contents e as cenas) que nenhum registro cita, com qualquer nome: lixo do arquivo (o original as ignora e apaga ao regravar), só diagnóstico. */
  readonly orphans: readonly string[];
  /** O byte das réguas (o que segue `00 00 c8 00 03`, 0 ou 1), o Mute Sounds (bit 0x80 apagado, dois bytes depois) e os valores da janela Edit Guides; null = âncora não achada ou valor desconhecido (fábrica). */
  readonly view: { readonly rulers: boolean; readonly guides: GuideSettings | null; readonly grid: GridSettings | null; readonly snapAlign: SnapAlignSettings | null; readonly soundsMuted: boolean };
  /**
   * A cena atual (índice em `scenes`) e o número da próxima "Scene N", lidos dos campos do documento (u32 em âncora − 87: índice do CDocumentPage da cena
   * atual, 2 = a primeira; u16 em âncora − 91). null = valor fora do que cabe (a cena atual cai numa cena que não existe; o próximo número é menor que
   * cenas + 1): o chamador usa a primeira cena e o derivado dos nomes.
   */
  readonly scenesState: { readonly current: number | null; readonly next: number | null };
  /** `Vector::ActionScriptVersion` do perfil de publicação (CString "1", "2" ou "3"); null = chave não achada ou valor fora de 1..3. */
  readonly actionScript: ScriptVersion | null;
  /** Audio stream, Audio event e Override sound settings do perfil de publicação; null = alguma chave não achada. */
  readonly publishSound: FlaPublishSound | null;
  /** O texto do fim do Contents diz Flush (o .fla que o próprio programa gravou). Ausente = gravado por outro programa. */
  readonly writtenBy?: 'self';
  /** Os símbolos de fonte na ordem do arquivo (o original grava o mais novo primeiro); [] sem fonte. */
  readonly fonts: readonly FlaFontEntry[];
}

/** O maior tamanho do palco do original (2880 px) em twips. */
const MAX_STAGE_TWIPS = 57_600;
const MAX_FRAME_RATE = 120;

const utf16 = (text: string): number[] => Array.from(text).flatMap((c) => [c.charCodeAt(0) & 0xff, c.charCodeAt(0) >> 8]);

function indexOfBytes(data: Uint8Array, pattern: readonly number[], from = 0, to = data.length): number {
  outer: for (let i = from; i + pattern.length <= to; i++) {
    for (let j = 0; j < pattern.length; j++) if (data[i + j] !== pattern[j]) continue outer;
    return i;
  }
  return -1;
}

/** Os começos de `00 00 ?? ?? 03` entre from e to cujo int16 do meio (↔ da grade, em twips) é de 1 a 288 px (20 a 5760). */
function allMarkers(data: Uint8Array, from: number, to: number): number[] {
  const out: number[] = [];
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  for (let i = Math.max(0, from); i + 5 <= Math.min(to, data.length); i++) {
    if (data[i] !== 0 || data[i + 1] !== 0 || data[i + 4] !== 0x03) continue;
    const spacing = view.getInt16(i + 2, true);
    if (spacing >= 20 && spacing <= 5760) out.push(i);
  }
  return out;
}

/** O nome da cena: a CString logo depois do nome da stream. */
function sceneNameAt(data: Uint8Array, at: number): string {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (data[at] !== 0xff || data[at + 1] !== 0xfe || data[at + 2] !== 0xff) throw new FlaReadError('Nome da cena sem CString', at);
  const n = data[at + 3]!;
  if (n === 0xff || at + 4 + n * 2 > data.length) throw new FlaReadError('Nome da cena longo demais', at);
  let name = '';
  for (let i = 0; i < n; i++) name += String.fromCharCode(view.getUint16(at + 4 + i * 2, true));
  return name;
}

/** O Contents cita uma página de cena (`P n …`) que não existe como stream do arquivo (o original abre sem cena; o Flush recusa: nada abre pela metade). */
export class FlaMissingPageError extends FlaReadError {}

/** O nome de uma stream cabe em 31 caracteres (o CFB não aceita maior). */
const MAX_STREAM_NAME = 31;

const decodeUtf16 = (data: Uint8Array, at: number, chars: number): string => {
  let name = '';
  for (let k = 0; k < chars; k++) name += String.fromCharCode(data[at + k * 2]! | (data[at + 1 + k * 2]! << 8));
  return name;
};

/**
 * A lista de cenas lida em ordem a partir de `format.sceneListAt`. Cada cena é a versão do corpo (`19`, `18` ou `17`), u8 tamanho (1 a 31), o nome da stream em UTF-16, o nome da cena
 * (CString) e PAGE_RECORD_TAIL[corpo] bytes; depois `01 80` (outra cena) ou `00 00` (fim). `end` = o byte do nulo. Lança FlaReadError fora dessa forma
 * (sempre termina: cada volta anda mais de 340 bytes).
 */
function readSceneList(contents: Uint8Array, format: FlaFormat): { readonly scenes: readonly { readonly name: string; readonly stream: string; readonly at: number }[]; readonly end: number } {
  const listAt = format.sceneListAt;
  const tail = PAGE_RECORD_TAIL[format.body];
  if (indexOfBytes(contents, SCENE_CLASS, listAt, listAt + SCENE_CLASS.length) !== listAt) throw new FlaReadError('Lista de cenas fora da forma', listAt);
  const scenes: { name: string; stream: string; at: number }[] = [];
  let at = listAt + SCENE_CLASS.length;
  for (;;) {
    const n = contents[at + 1];
    if (contents[at] !== format.body || n === undefined || n < 1 || n > MAX_STREAM_NAME || at + 2 + n * 2 > contents.length) throw new FlaReadError('Registro de cena fora da forma', at);
    const nameAt = at + 2 + n * 2;
    const name = sceneNameAt(contents, nameAt);
    const end = nameAt + 4 + contents[nameAt + 3]! * 2 + tail;
    if (end + 2 > contents.length) throw new FlaReadError('Lista de cenas cortada', at);
    scenes.push({ name, stream: decodeUtf16(contents, at + 2, n), at });
    if (contents[end] === 0 && contents[end + 1] === 0) return { scenes, end };
    if (contents[end] !== 0x01 || contents[end + 1] !== 0x80) throw new FlaReadError('Lista de cenas sem fim', end);
    at = end + 2;
  }
}

/**
 * Todo nome citado por registro, numa passada só: em cada byte de símbolo (a versão do corpo) ou de mídia (07 no corpo 19, 06 nos outros) seguido de u8 tamanho de 1 a 31, o nome em UTF-16 e o `ff fe ff` da
 * CString do item. Por nome, os registros na ordem do arquivo. Linear no tamanho do Contents.
 */
function citations(contents: Uint8Array, format: FlaFormat): ReadonlyMap<string, readonly { readonly tag: number; readonly at: number }[]> {
  const out = new Map<string, { tag: number; at: number }[]>();
  const mediaTag = MEDIA_TAG_OF_BODY[format.body];
  for (let i = 0; i + 2 < contents.length; i++) {
    const tag = contents[i]!;
    if (tag !== format.body && tag !== mediaTag) continue;
    const n = contents[i + 1]!;
    const end = i + 2 + n * 2;
    if (n < 1 || n > MAX_STREAM_NAME || end + 3 > contents.length || contents[end] !== 0xff || contents[end + 1] !== 0xfe || contents[end + 2] !== 0xff) continue;
    const name = decodeUtf16(contents, i + 2, n);
    const list = out.get(name);
    if (list) list.push({ tag, at: i });
    else out.set(name, [{ tag, at: i }]);
  }
  return out;
}

/**
 * O mapa de publicação (`b4 00 00 00`, u16 n, n pares de CString) tem a chave `legacyLineSpacing` em `legacyAt`. Os campos do documento ficam a distâncias
 * fixas do primeiro par do mapa, e nem sempre `legacyLineSpacing` é o primeiro (um mapa que começa por outra chave, o Vector::Template, também existe). Devolve
 * o começo do primeiro par (a posição mais perto antes de `legacyAt` cujo mapa lê inteiro e tem um par em `legacyAt`) ou o próprio `legacyAt`.
 */
function publishMapStart(contents: Uint8Array, legacyAt: number, from: number): number {
  const r = new ArchiveReader(contents);
  for (let p = legacyAt - 6; p >= Math.max(from, legacyAt - 2048); p--) {
    if (contents[p] !== 0xb4 || contents[p + 1] !== 0 || contents[p + 2] !== 0 || contents[p + 3] !== 0) continue;
    const n = contents[p + 4]! | (contents[p + 5]! << 8);
    if (n < 1 || n > 64 || contents[p + 6] !== 0xff || contents[p + 7] !== 0xfe || contents[p + 8] !== 0xff) continue;
    r.pos = p + 6;
    try {
      for (let i = 0; i < n; i++) {
        if (r.pos === legacyAt) {
          for (let k = i; k < n; k++) {
            r.cstring();
            r.cstring();
          }
          return p + 6;
        }
        r.cstring();
        r.cstring();
      }
    } catch (e) {
      if (!(e instanceof FlaReadError)) throw e;
    }
  }
  return legacyAt;
}

/**
 * Cenas pela lista de cenas (a ordem das cenas é a ordem da lista; o nome da stream é o que o registro cita) e campos do documento pela âncora.
 * `streams` = todas as streams do CFB. Lança FlaReadError.
 */
export function readContents(contents: Uint8Array, streams: readonly string[], format?: FlaFormat): FlaContents {
  if (!format) {
    const verdict = readFlaHeader(contents);
    if (!verdict.ok) throw new FlaReadError(`Cabeçalho do Contents fora da forma (${verdict.reason})`, verdict.offset);
    format = verdict.format;
  }
  const list = readSceneList(contents, format);
  // Página citada que não existe como stream (apagada do diretório ou com o nome estragado) não abre o arquivo pela metade.
  const missing = list.scenes.find((s) => !streams.includes(s.stream));
  if (missing) throw new FlaMissingPageError(`A página "${missing.stream}" não existe no arquivo`, missing.at);
  const index = citations(contents, format);
  for (const scene of list.scenes) {
    if ((index.get(scene.stream)?.length ?? 0) > 1) throw new FlaReadError(`A stream "${scene.stream}" aparece mais de uma vez`, scene.at);
  }
  const found = list.scenes;
  const last = found[found.length - 1]!;

  const legacyAt = indexOfBytes(contents, [0xff, 0xfe, 0xff, 0x11, ...utf16('legacyLineSpacing')], last.at);
  if (legacyAt < 0) throw new FlaReadError('Âncora dos campos do documento não achada', contents.length);
  const anchor = publishMapStart(contents, legacyAt, last.at);

  const view = new DataView(contents.buffer, contents.byteOffset, contents.byteLength);
  // O marcador da caixa do palco é `00 00 ?? ?? 03` (o int16 do meio é o espaçamento ↔ da grade em twips: 200 = 10 px de fábrica) e o byte seguinte é o
  // das réguas (0 ou 1). Nas versões anteriores o marcador era fixo em `c8 00` e um .fla com outra grade não abria.
  const markers = allMarkers(contents, last.at, anchor).filter((m) => {
    if (m < 16 || m + 5 >= contents.length || contents[m + 5]! > 1) return false;
    const [left, right, top, bottom] = [0, 4, 8, 12].map((o) => view.getInt32(m - 16 + o, true));
    return left === 0 && top === 0 && right! > 0 && bottom! > 0 && right! <= MAX_STAGE_TWIPS && bottom! <= MAX_STAGE_TWIPS;
  });
  if (markers.length !== 1) throw new FlaReadError('Caixa do palco não localizada', anchor);
  const box = markers[0]! - 16;
  if (anchor < 21) throw new FlaReadError('Fundo e fps fora do Contents', anchor);
  const hex2 = (n: number) => n.toString(16).padStart(2, '0');
  const backgroundColor = `#${hex2(contents[anchor - 21]!)}${hex2(contents[anchor - 20]!)}${hex2(contents[anchor - 19]!)}`;
  const frameRate = view.getUint16(anchor - 12, true) / 256;
  if (!(frameRate > 0 && frameRate <= MAX_FRAME_RATE)) throw new FlaReadError(`Taxa de quadros inválida (${frameRate})`, anchor - 12);
  const sceneStreams = new Set(found.map((f) => f.stream));
  const library = readLibraryEntries(contents, format, index, streams.filter((s) => s !== 'Contents' && !sceneStreams.has(s)), list.end);
  const qt = readQtBlock(contents, last.at);
  return {
    scenes: found.map(({ name, stream }) => ({ name, stream })),
    ...library,
    view: { rulers: contents[markers[0]! + 5] === 1, soundsMuted: markers[0]! + 7 < contents.length && (contents[markers[0]! + 7]! & 0x80) === 0, guides: readGuideSettings(contents, qt), grid: readGridSettings(contents, markers[0]!, qt), snapAlign: readSnapAlignSettings(contents, qt) },
    fonts: qt?.fonts ?? [],
    scenesState: readScenesState(contents, view, last, found.length, format),
    actionScript: readActionScript(contents),
    publishSound: readPublishSoundCodes(contents),
    ...(writtenBySelf(contents) ? { writtenBy: 'self' as const } : {}),
    document: {
      width: view.getInt32(box + 4, true) / 20,
      height: view.getInt32(box + 12, true) / 20,
      frameRate,
      backgroundColor,
    },
  };
}

/** O fim do Contents traz u16 5 e "Flush", a até 40 bytes do fim (o original grava ali "Saved by ..."). */
export function writtenBySelf(contents: Uint8Array): boolean {
  const text = [SELF_SAVED_BY.length, 0x00, ...Array.from(SELF_SAVED_BY, (ch) => ch.charCodeAt(0))];
  const from = Math.max(0, contents.length - 40 - text.length);
  return indexOfBytes(contents, text, from) >= 0;
}

export interface FlaPublishSound {
  readonly stream: FlaSoundCodes;
  readonly event: FlaSoundCodes;
  readonly override: boolean;
}

/** O texto do valor que vem depois da chave no mapa de publicação (duas CString `ff fe ff <n> utf16`); null = chave não achada. */
function readPublishValue(contents: Uint8Array, key: string): string | null {
  const at = indexOfBytes(contents, [0xff, 0xfe, 0xff, key.length, ...utf16(key)]);
  if (at < 0) return null;
  const v = at + 4 + key.length * 2;
  const n = contents[v + 3];
  if (contents[v] !== 0xff || contents[v + 1] !== 0xfe || contents[v + 2] !== 0xff || n === undefined || n === 0xff || v + 4 + n * 2 > contents.length) return null;
  let text = '';
  for (let i = 0; i < n; i++) text += String.fromCharCode(contents[v + 4 + i * 2]! | (contents[v + 5 + i * 2]! << 8));
  return text;
}

function readPublishSoundCodes(contents: Uint8Array): FlaPublishSound | null {
  const number = (key: string): number | null => {
    const text = readPublishValue(contents, `Vector::${key}`);
    return text !== null && /^-?\d+$/.test(text) ? Number(text) : null;
  };
  const [streamFormat, streamCompress, eventFormat, eventCompress] = [number('Stream Format'), number('Stream Compress'), number('Event Format'), number('Event Compress')];
  if (streamFormat === null || streamCompress === null || eventFormat === null || eventCompress === null) return null;
  return {
    stream: { format: streamFormat, compress: streamCompress, use8k: number('StreamUse8kSampleRate') === 1 },
    event: { format: eventFormat, compress: eventCompress, use8k: false },
    override: number('Override Sounds') === 1,
  };
}

/** O valor da CString `Vector::ActionScriptVersion` (`ff fe ff <n> utf16`) seguida da CString do valor ("1", "2" ou "3"). */
function readActionScript(contents: Uint8Array): ScriptVersion | null {
  const key = 'Vector::ActionScriptVersion';
  const at = indexOfBytes(contents, [0xff, 0xfe, 0xff, key.length, ...utf16(key)]);
  if (at < 0) return null;
  const v = at + 4 + key.length * 2;
  if (v + 6 > contents.length || contents[v] !== 0xff || contents[v + 1] !== 0xfe || contents[v + 2] !== 0xff || contents[v + 3] !== 1 || contents[v + 5] !== 0) return null;
  const n = contents[v + 4]! - 0x30;
  return n === 1 || n === 2 || n === 3 ? (n as ScriptVersion) : null;
}

/**
 * O próximo número de cena e a cena atual (scn-current.fla: atual 2, próximo 4; scn-insert.fla: atual 1, próximo 7).
 * Ficam logo depois do nulo que fecha a lista de cenas (o registro de uma cena tem 337 bytes depois do nome dela): os 6 primeiros bytes dos campos do documento, antes dos
 * registros dos símbolos. Com símbolos na Library eles não estão mais a 91 bytes da âncora, por isso a conta parte da última cena.
 */
function readScenesState(contents: Uint8Array, view: DataView, last: { at: number; stream: string }, scenes: number, format: FlaFormat): FlaContents['scenesState'] {
  const nameAt = last.at + 2 + last.stream.length * 2;
  const end = nameAt + 4 + contents[nameAt + 3]! * 2 + PAGE_RECORD_TAIL[format.body];
  if (end + 8 > contents.length || view.getUint16(end, true) !== 0) return { current: null, next: null };
  const next = view.getUint16(end + 2, true);
  const current = view.getUint16(end + 6, true) - 2;
  return { current: current >= 0 && current < scenes ? current : null, next: next >= scenes + 1 ? next : null };
}

// ---- O bloco do CQTAudioSettings: símbolos de fonte e valores das janelas Edit Guides, Edit Grid e Edit Snapping ----

/** Onde estão os campos depois do nome `CQTAudioSettings` (E): `at` = E, `shift` = quanto a lista de fontes (E + 17) empurra o que vem de E + 21 em diante. */
interface QtBlock {
  readonly at: number;
  readonly shift: number;
  readonly fonts: readonly FlaFontEntry[];
}

/** A lista de símbolos de fonte em E + 17 (u32 + registros) desloca as guias, a grade e o Edit Snapping (E + 21 em diante); sem a âncora, null. */
function readQtBlock(contents: Uint8Array, from: number): QtBlock | null {
  const e = indexOfBytes(contents, Array.from('CQTAudioSettings', (c) => c.charCodeAt(0)), from);
  if (e < 0) return null;
  const at = e + 'CQTAudioSettings'.length;
  const list = readFontList(contents, at + 17);
  return { at, shift: list.end - (at + 21), fonts: list.fonts };
}

// ---- Valores da janela Edit Guides ----

const ACCURACY_BY_CODE: readonly GuideAccuracy[] = ['mustBeClose', 'normal', 'canBeDistant'];

/**
 * Os valores da janela Edit Guides, logo depois do nome `CQTAudioSettings` (E): cor R, G, B, A em E+6..E+9, Show E+10, Lock E+11, Snap E+12 e
 * Snap accuracy (0, 1, 2) em E+31 (/b/c e rg-settings-rulers-on). Sem a âncora ou com valor fora do conhecido: null (fábrica), sem erro.
 */
function readGuideSettings(contents: Uint8Array, qt: QtBlock | null): GuideSettings | null {
  if (!qt) return null;
  const { at, shift } = qt;
  if (at + 32 + shift > contents.length) return null;
  const flag = (i: number): boolean | null => (contents[at + i]! <= 1 ? contents[at + i] === 1 : null);
  const show = flag(10);
  const lock = flag(11);
  const snap = flag(12);
  const accuracy = ACCURACY_BY_CODE[contents[at + 31 + shift]!];
  if (show === null || lock === null || snap === null || !accuracy) return null;
  const [r, g, b, a] = [6, 7, 8, 9].map((i) => contents[at + i]!);
  return { color: toColor({ r: r!, g: g!, b: b!, a: a! }), show, lock, snap, accuracy };
}

// ---- A grade e a Edit Snapping ----

const GRID_ACCURACY_BY_CODE: readonly GridAccuracy[] = ['mustBeClose', 'normal', 'canBeDistant', 'alwaysSnap'];

/**
 * A grade: Show grid em m − 17 = B − 1 (m = o marcador `00 00 ?? ?? 03`; 0 ou 3), ↔ int16 em m + 2,
 * cor R, G, B, A em m + 41..44; e depois do nome `CQTAudioSettings` (E): Snap to grid E + 25 (0 ou 1), Snap accuracy E + 27 (0..3) e ↕ int16 E + 37.
 * Valor fora do conhecido: null (fábrica), sem erro.
 */
function readGridSettings(contents: Uint8Array, marker: number, qt: QtBlock | null): GridSettings | null {
  if (!qt || marker < 17 || marker + 45 > contents.length) return null;
  const { at, shift } = qt;
  if (at + 38 + shift > contents.length) return null;
  const view = new DataView(contents.buffer, contents.byteOffset, contents.byteLength);
  const showByte = contents[marker - 17]!;
  const snapByte = contents[at + 25 + shift]!;
  const accuracy = GRID_ACCURACY_BY_CODE[contents[at + 27 + shift]!];
  const [h, v] = [view.getInt16(marker + 2, true), view.getInt16(at + 37 + shift, true)];
  if ((showByte !== 0 && showByte !== 3) || snapByte > 1 || !accuracy || h < 20 || h > 5760 || v < 20 || v > 5760) return null;
  const [r, g, b, a] = [41, 42, 43, 44].map((i) => contents[marker + i]!);
  return { color: toColor({ r: r!, g: g!, b: b!, a: a! }), show: showByte === 3, snap: snapByte === 1, horizontal: h / 20, vertical: v / 20, accuracy };
}

/** Os valores avançados da Edit Snapping depois de `CQTAudioSettings` (E): centro vertical E + 68, horizontal E + 69 (0 ou 1), Object spacing H E + 71 e V E + 75 e Stage border E + 79 (int32 em px). */
function readSnapAlignSettings(contents: Uint8Array, qt: QtBlock | null): SnapAlignSettings | null {
  if (!qt) return null;
  const { at, shift } = qt;
  if (at + 83 + shift > contents.length) return null;
  const view = new DataView(contents.buffer, contents.byteOffset, contents.byteLength);
  const [vCenter, hCenter] = [contents[at + 68 + shift]!, contents[at + 69 + shift]!];
  const [spacingH, spacingV, stageBorder] = [71, 75, 79].map((i) => view.getInt32(at + i + shift, true));
  const ok = (n: number | undefined) => n !== undefined && n >= 0 && n <= 1440;
  if (vCenter > 1 || hCenter > 1 || !ok(spacingH) || !ok(spacingV) || !ok(stageBorder)) return null;
  return { stageBorder: stageBorder!, spacingH: spacingH!, spacingV: spacingV!, hCenter: hCenter === 1, vCenter: vCenter === 1 };
}

// ---- Library: símbolos, mídias e pastas ----

function readSymbolEntry(contents: Uint8Array, stream: string, after: number): FlaSymbolEntry {
  const r = new ArchiveReader(contents);
  r.pos = after;
  const name = r.cstring();
  const n = r.u32();
  const type = r.u8();
  if (type > 2 && type !== 4) throw new FlaReadError(`Tipo de símbolo ${type} desconhecido`, r.pos - 1);
  r.cstring();
  r.expect(0x01, 0, 0, 0);
  return { stream, n, name, symbolType: type as 0 | 1 | 2 | 4, ...readPlace(r) };
}

/** null = o registro é de um clipe compilado (CSwfPage): não é bitmap nem som. */
/**
 * O registro de mídia que começa em `tagAt` (o u8 06/07) e cujos campos acabam em `afterMark` é de vídeo: a classe literal declarada logo antes do tag é
 * CMediaVideoStream; ou, quando a classe vem por referência (o Contents não segue o contador do CArchive), o u16 em `afterMark` é um tag de objeto (0x0000,
 * 0xffff, 0x7fff ou bit 15 ligado) em vez de um byte de tipo com campos: o vídeo não tem nada depois da marca e o objeto seguinte começa ali.
 * O byte seguinte do bitmap (03 00, 04 xx), do som (0a 0f, 09 xx) e do clipe (05 01, 06 01) nunca tem o bit 15.
 */
export function mediaRecordIsVideo(contents: Uint8Array, tagAt: number, afterMark: number): boolean {
  const name = MEDIA_VIDEO_CLASS;
  const from = tagAt - name.length;
  if (from >= 2 && contents[from - 2] === name.length && contents[from - 1] === 0) {
    let same = true;
    for (let i = 0; i < name.length && same; i++) same = contents[from + i] === name.charCodeAt(i);
    if (same) return true;
  }
  if (afterMark + 2 > contents.length) return false;
  const tag = contents[afterMark]! | (contents[afterMark + 1]! << 8);
  return tag === 0x0000 || tag === 0xffff || tag === 0x7fff || (tag & 0x8000) !== 0;
}

function readMediaEntry(contents: Uint8Array, stream: string, after: number, format: FlaFormat): FlaMediaEntry | null {
  const r = new ArchiveReader(contents);
  r.pos = after;
  const name = r.cstring();
  const n = r.u16();
  const sourcePath = r.cstring();
  const modified = r.u32();
  const place = readPlace(r);
  const fieldsMark = MEDIA_FIELDS_MARK[format.body];
  const mark = indexOfBytes(contents, fieldsMark, r.pos, Math.min(contents.length, r.pos + 200));
  if (mark < 0) throw new FlaReadError('Campos da mídia não achados', r.pos);
  r.pos = mark + fieldsMark.length;
  if (mediaRecordIsVideo(contents, after - 2 - stream.length * 2, r.pos)) return { stream, n, name, sourcePath, modified, ...place, info: { kind: 'video' } };
  const kind = r.u8();
  if (kind === COMPILED_CLIP_KIND[format.body]) return null;
  let info: FlaMediaInfo;
  if (MEDIA_KIND[kind] === 'bitmap') {
    const compression = r.u8();
    if (compression > 2) throw new FlaReadError(`Compressão ${compression} desconhecida`, r.pos - 1);
    const quality = r.u8();
    const smoothing = r.u8() === 1;
    const jpegLength = r.u32();
    // O byte depois do tamanho do JPEG é o Enable deblocking (1 = marcado; outro valor ou fim do bloco = desmarcado).
    const deblocking = r.pos < contents.length && r.u8() === 1;
    info = { kind: 'bitmap', compression: compression as 0 | 1 | 2, quality, smoothing, jpegLength, deblocking };
  } else if (MEDIA_KIND[kind] === 'sound') {
    info = { kind: 'sound', ...readSoundFields(r, contents) };
  } else throw new FlaReadError(`Tipo de mídia ${kind} desconhecido`, r.pos - 1);
  return { stream, n, name, sourcePath, modified, ...place, info };
}

/** Os 23 bytes depois do u32 de amostras: A, B, tamanho do MP3, Use imported, prévia estéreo, 0, amostras da prévia, CString vazia e o u32 do fim. */
const SOUND_FIELDS_REST = 23;

/**
 * Os 30 bytes do registro de som (o u8 0a já foi lido). Um registro curto (arquivo antigo que acaba nos 7 bytes de antes, ou outro registro logo depois) não é erro: a
 * Compression fica Default e não há MP3. O fim é confirmado pela CString vazia (`ff fe ff 00`) em +15 e pelos dois bytes de caixa (0 ou 1).
 */
function readSoundFields(r: ArchiveReader, contents: Uint8Array): FlaSoundFields {
  const format = r.u8();
  r.u8();
  const sampleCount = r.u32();
  const view = new DataView(contents.buffer, contents.byteOffset, contents.byteLength);
  const at = r.pos;
  const whole =
    at + SOUND_FIELDS_REST <= contents.length &&
    contents[at + 8]! <= 1 &&
    contents[at + 9]! <= 1 &&
    contents[at + 15] === 0xff &&
    contents[at + 16] === 0xfe &&
    contents[at + 17] === 0xff &&
    contents[at + 18] === 0;
  if (!whole) return { format, sampleCount, a: 0xffff, b: 0xffff, mp3Length: 0, useImported: false, previewStereo: false, previewCount: 0, tail: 0 };
  r.pos = at + SOUND_FIELDS_REST;
  return {
    format,
    sampleCount,
    a: view.getUint16(at, true),
    b: view.getUint16(at + 2, true),
    mp3Length: view.getUint32(at + 4, true),
    useImported: contents[at + 8] === 1,
    previewStereo: contents[at + 9] === 1,
    previewCount: view.getUint32(at + 11, true),
    tail: view.getUint32(at + 19, true),
  };
}

const FOLDER_START = [0x04, 0x00, 0x00, 0x00, 0xff, 0xfe, 0xff];

/** Cada pasta: u32 4, nome (CString) e o bloco de lugar. Procura a partir de `from` e só aceita o que fecha como pasta inteira. */
function readFolders(contents: Uint8Array, from: number): FlaFolderEntry[] {
  const out: FlaFolderEntry[] = [];
  for (let at = indexOfBytes(contents, FOLDER_START, from); at >= 0; at = indexOfBytes(contents, FOLDER_START, at + 1)) {
    const r = new ArchiveReader(contents);
    r.pos = at + 4;
    try {
      const name = r.cstring();
      out.push({ name, ...readPlace(r) });
    } catch (e) {
      if (!(e instanceof FlaReadError)) throw e;
    }
  }
  return out;
}

/** Cada stream candidata pelo registro que a cita depois da lista de cenas: nenhum = órfã; um 19 = símbolo; um 07 = mídia; vários = ilegível. */
function readLibraryEntries(
  contents: Uint8Array,
  format: FlaFormat,
  index: ReturnType<typeof citations>,
  candidates: readonly string[],
  listEnd: number,
): Pick<FlaContents, 'symbols' | 'screenSymbols' | 'media' | 'folders' | 'compiledClips' | 'unplaced' | 'orphans'> {
  const symbols: { entry: FlaSymbolEntry; at: number }[] = [];
  const media: { entry: FlaMediaEntry; at: number }[] = [];
  const unplaced: FlaUnreadableStream[] = [];
  const orphans: string[] = [];
  let farthest = listEnd;
  // O clipe compilado leva dentro a lista dos itens do componente, com os nomes de stream deles (`Media 1`...); essas citações de dentro, depois da entrada do
  // clipe, não são registros da Library: se a stream tem uma citação antes dele, só vale essa; senão, a última (a que vem depois do bloco).
  const compiled: number[] = [];
  for (const stream of candidates) {
    for (const e of index.get(stream) ?? []) {
      if (e.at < listEnd || e.tag === format.body) continue;
      try {
        if (readMediaEntry(contents, stream, e.at + 2 + stream.length * 2, format) === null) compiled.push(e.at);
      } catch (err) {
        if (!(err instanceof FlaReadError)) throw err;
      }
    }
  }
  const firstCompiled = Math.min(...compiled, Infinity);
  for (const stream of candidates) {
    let entries = (index.get(stream) ?? []).filter((e) => e.at >= listEnd);
    if (entries.length > 1 && compiled.length > 0) {
      const before = entries.filter((e) => e.at < firstCompiled);
      entries = before.length > 0 ? before : entries.slice(-1);
    }
    if (entries.length === 0) {
      orphans.push(stream);
      continue;
    }
    const first = entries[0]!;
    const kind: FlaLibraryStreamKind = first.tag === format.body ? 'symbol' : 'media';
    if (entries.length > 1) {
      unplaced.push({ stream, kind });
      continue;
    }
    const after = first.at + 2 + stream.length * 2;
    try {
      if (kind === 'symbol') symbols.push({ entry: readSymbolEntry(contents, stream, after), at: after });
      else {
        const entry = readMediaEntry(contents, stream, after, format);
        if (entry) media.push({ entry, at: after });
      }
      farthest = Math.max(farthest, after);
    } catch (e) {
      if (!(e instanceof FlaReadError)) throw e;
      unplaced.push({ stream, kind });
    }
  }
  const byAt = <T extends { at: number }>(a: T, b: T) => a.at - b.at;
  const sorted = symbols.sort(byAt).map((s) => s.entry);
  return {
    symbols: sorted.filter((e) => e.symbolType !== 4),
    screenSymbols: sorted.filter((e) => e.symbolType === 4),
    media: media.sort(byAt).map((m) => m.entry),
    folders: readFolders(contents, farthest),
    compiledClips: compiled.length,
    unplaced,
    orphans,
  };
}

// A stream `Contents` no sentido de gravar: o inverso de readContents. Os campos que o leitor decodifica vêm do documento; os que ainda não se
// decodificam saem de flaTemplates.ts (os valores de um documento novo do original). Layout e o motivo de cada constante.
import type { GridAccuracy, GuideAccuracy } from '../../document';
import { parseColor } from '../../color';
import type { FlaItemId, FlaMediaEntry } from '../contents';
import { bitmapFieldBytes, soundFieldBytes } from '../mediaRecord';
import { writeFontList } from '../fontRecord';
import { id8, writePlace } from '../placeRecord';
import { MEDIA_VIDEO_CLASS } from '../recordVersions';
import type { FlaTree } from '../tree';
import { ArchiveWriter, FlaWriteError } from './archiveWriter';
import {
  FLA_AFTER_XMP,
  FLA_DOCUMENT_FIELDS,
  FLA_FILE_END,
  FLA_FOLDER_REST,
  FLA_MEDIA_MIDDLE,
  FLA_PAGE_TAIL,
  FLA_PAGE_TIME_AT,
  FLA_QT_AUDIO_NAME_AT,
  FLA_QT_BLOCK,
  FLA_SWATCH_CLASS_INDEX,
  FLA_SWATCHES,
} from './flaTemplates';
import { FLA_LEGACY_MAP, FLA_NEW_DOCUMENT_PUBLISH } from './publishDefaults';

const GUIDE_ACCURACY: readonly GuideAccuracy[] = ['mustBeClose', 'normal', 'canBeDistant'];
const GRID_ACCURACY: readonly GridAccuracy[] = ['mustBeClose', 'normal', 'canBeDistant', 'alwaysSnap'];
/** O texto que o original grava no fim do arquivo ("Saved by ..."): o programa assina o que grava; o original não confere o texto. */
const SAVED_BY = 'Flush';
/** O instante que o id de uma cena leva (fixo: o arquivo sai igual a cada gravação). */
const SCENE_TIME = 0x6ae49b14;

/**
 * O id de uma cena: o instante fixo do formato e um contador (cenas não aparecem na Library). O contador não repete o de nenhum símbolo nem pasta: o original trata ids iguais
 * como o mesmo item e lê o símbolo como cena. O número de item `n` do registro de uma cena é 0 (o dos símbolos é o `S n` da Library).
 */
function sceneId(index: number): FlaItemId {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setUint32(0, SCENE_TIME, true);
  new DataView(b.buffer).setUint32(4, index + 1, true);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

/**
 * Os Swatches do documento novo, com a marca de cada objeto `CColorDef` apontando para a classe pelo índice dela no contador do CArchive: a classe entra depois da classe
 * `CDocumentPage`, de um objeto por registro de página e por registro de mídia e de cada classe de mídia declarada, então o índice é (registros + classes + 2); o modelo foi
 * gravado com um registro só (índice 3). O original recusa o arquivo ("Unexpected file format.") se o índice não bate: visto (2 cenas, índice 4) e,
 * com mídia, em m-bmp-def (1 cena e 8 bitmaps: 12), m-snd-def (7 sons: 11) e y-bmp-nest (cena, símbolo e 2 bitmaps: 7).
 */
function swatches(index: number): Uint8Array {
  if (index >= 0x7fff) throw new FlaWriteError('Páginas demais para o contador de objetos do arquivo.');
  const out = Uint8Array.from(FLA_SWATCHES);
  const start = out.length;
  for (let i = 0; i + 1 < start; i++) {
    if (out[i] === FLA_SWATCH_CLASS_INDEX && out[i + 1] === 0x80) {
      out[i] = index & 0xff;
      out[i + 1] = 0x80 | (index >> 8);
      i++;
    }
  }
  return out;
}

/** O registro de um bitmap, som ou vídeo da Library (do u8 07 em diante): nome da stream, nome, n, origem, data, lugar, o trecho fixo e os campos próprios. */
function writeMediaRecord(w: ArchiveWriter, e: FlaMediaEntry): void {
  w.u8(0x07);
  w.streamName(e.stream);
  w.cstring(e.name);
  if (e.n > 0xffff) throw new FlaWriteError('Itens demais na Library para o número de item do arquivo.');
  w.u16(e.n);
  w.cstring(e.sourcePath);
  w.u32(e.modified);
  writePlace(w, e.folder, e.id);
  w.bytes(FLA_MEDIA_MIDDLE);
  // O vídeo não tem campos depois da marca: o objeto seguinte começa ali.
  if (e.info.kind === 'video') return;
  w.bytes(e.info.kind === 'bitmap' ? bitmapFieldBytes(e.info) : soundFieldBytes(e.info));
}

/** Um registro de página (cena ou símbolo): o nome da stream, o nome do item e os 337 bytes do resto com o tipo, o lugar e o instante do id. */
function writePageRecord(w: ArchiveWriter, first: boolean, stream: string, name: string, n: number, type: number, folder: FlaItemId, id: FlaItemId): void {
  if (first) {
    w.bytes([0xff, 0xff, 0x01, 0x00, 0x0d, 0x00]);
    w.bytes(Array.from('CDocumentPage', (c) => c.charCodeAt(0)));
  } else w.bytes([0x01, 0x80]);
  w.u8(0x19);
  w.streamName(stream);
  w.cstring(name);
  const tail = Uint8Array.from(FLA_PAGE_TAIL);
  new DataView(tail.buffer).setUint32(0, n, true);
  tail[4] = type;
  tail.set(id8(folder), 21);
  tail.set(id8(id), 33);
  // O instante em FLA_PAGE_TIME_AT repete os 4 primeiros bytes do id.
  tail.set(id8(id).slice(0, 4), FLA_PAGE_TIME_AT);
  w.bytes(tail);
}

const twips = (px: number): number => Math.round(px * 20);

function rgba(css: string, what: string): [number, number, number, number] {
  const c = parseColor(css);
  if (!c) throw new FlaWriteError(`Cor ${what} "${css}" inválida.`);
  return [c.r, c.g, c.b, c.a];
}

function documentFields(tree: FlaTree): Uint8Array {
  const f = Uint8Array.from(FLA_DOCUMENT_FIELDS);
  const v = new DataView(f.buffer);
  const d = tree.document;
  v.setUint16(0, tree.scenesState.next ?? tree.scenes.length + 1, true);
  v.setUint32(4, 2 + (tree.scenesState.current ?? 0), true);
  v.setUint32(8, tree.symbols.length + tree.media.length + 1, true);
  v.setInt32(17, 0, true);
  v.setInt32(21, twips(d.width), true);
  v.setInt32(25, 0, true);
  v.setInt32(29, twips(d.height), true);
  const grid = tree.view.grid;
  if (grid) {
    f[16] = grid.show ? 3 : 0;
    v.setInt16(35, twips(grid.horizontal), true);
    f.set(rgba(grid.color, 'da grade'), 74);
  }
  f[38] = tree.view.rulers ? 1 : 0;
  // O bit 0x80 do byte de opções aceso é som ligado.
  if (tree.view.soundsMuted) f[40]! &= 0x7f;
  const [r, g, b] = rgba(d.backgroundColor, 'de fundo');
  f.set([r, g, b, 255], 70);
  v.setUint16(79, Math.round(d.frameRate * 256), true);
  return f;
}

/** Os símbolos de fonte e os valores das janelas Edit Guides, Edit Grid e Edit Snapping, depois do nome `CQTAudioSettings` (deslocamentos). */
function qtBlock(tree: FlaTree): Uint8Array {
  const q = Uint8Array.from(FLA_QT_BLOCK);
  const v = new DataView(q.buffer);
  const e = FLA_QT_AUDIO_NAME_AT;
  const { guides, grid, snapAlign } = tree.view;
  if (guides) {
    q.set(rgba(guides.color, 'das guias'), e + 6);
    q[e + 10] = guides.show ? 1 : 0;
    q[e + 11] = guides.lock ? 1 : 0;
    q[e + 12] = guides.snap ? 1 : 0;
    q[e + 31] = GUIDE_ACCURACY.indexOf(guides.accuracy);
  }
  if (grid) {
    q[e + 25] = grid.snap ? 1 : 0;
    q[e + 27] = GRID_ACCURACY.indexOf(grid.accuracy);
    v.setInt16(e + 37, twips(grid.vertical), true);
  }
  if (snapAlign) {
    q[e + 68] = snapAlign.vCenter ? 1 : 0;
    q[e + 69] = snapAlign.hCenter ? 1 : 0;
    v.setInt32(e + 71, snapAlign.spacingH, true);
    v.setInt32(e + 75, snapAlign.spacingV, true);
    v.setInt32(e + 79, snapAlign.stageBorder, true);
  }
  // A lista de símbolos de fonte entra em E + 17 (u32 + registros) e empurra tudo o que vem de E + 21 em diante; os campos acima já foram escritos nos lugares de sempre.
  if (tree.fonts.length === 0) return q;
  const list = new ArchiveWriter();
  writeFontList(list, tree.fonts);
  const out = new Uint8Array(e + 17 + list.size + (q.length - (e + 21)));
  out.set(q.subarray(0, e + 17));
  out.set(list.finish(), e + 17);
  out.set(q.subarray(e + 21), e + 17 + list.size);
  return out;
}

/** Um par do mapa de publicação com o que depende do documento: o nome dos arquivos, o tamanho do palco e a versão de ActionScript. */
function publishPair(tree: FlaTree, docName: string, [key, value]: readonly [string, string]): readonly [string, string] {
  if (value.startsWith('Untitled-1.')) return [key, docName + value.slice('Untitled-1'.length)];
  if (/::Width$/.test(key) && value === '550') return [key, String(Math.round(tree.document.width))];
  if (/::Height$/.test(key) && value === '400') return [key, String(Math.round(tree.document.height))];
  if (key === 'Vector::ActionScriptVersion') return [key, String(tree.actionScript ?? 3)];
  const sound = tree.publishSound;
  if (sound) {
    const codes: Readonly<Record<string, number>> = {
      'Vector::Stream Format': sound.stream.format,
      'Vector::Stream Compress': sound.stream.compress,
      'Vector::Event Format': sound.event.format,
      'Vector::Event Compress': sound.event.compress,
      'Vector::Override Sounds': sound.override ? 1 : 0,
      'Vector::StreamUse8kSampleRate': sound.stream.use8k ? 1 : 0,
    };
    if (key in codes) return [key, String(codes[key])];
  }
  return [key, value];
}

/**
 * O `Contents` inteiro: cabeçalho, registros de página (cenas e depois símbolos), campos do documento, mapas de publicação, Swatches, pastas, QuickTime/guias/grade,
 * XMP vazio e o fim. `docName` é o nome do arquivo sem a extensão (vai nos nomes de saída da publicação).
 */
export function writeContents(tree: FlaTree, docName: string): Uint8Array {
  if (tree.scenes.length === 0) throw new FlaWriteError('Um documento tem pelo menos uma cena.');
  const w = new ArchiveWriter();
  w.bytes([0x47, 0x01]);
  w.fill(29);
  let first = true;
  tree.scenes.forEach((s, i) => {
    writePageRecord(w, first, s.stream, s.name, 0, 0, '', sceneId(tree.symbols.length + tree.folders.length + i));
    first = false;
  });
  w.u16(0); // fim da lista de cenas
  // Os campos do documento começam aqui: os 6 primeiros bytes (próxima cena, cena atual) vêm ANTES dos registros dos símbolos e o resto depois do nulo que fecha a lista deles
  // (os bytes 6 e 7 dos campos são esse nulo: a cena atual é um u32 e o índice nunca passa de 16 bits). Sem símbolo os dois nulos se juntam. Visto
  // e em y-lib-tree: com os campos todos depois dos símbolos o original lê o registro do símbolo como outra cena e a Library vem vazia.
  const fields = documentFields(tree);
  w.bytes(fields.subarray(0, 6));
  for (const s of tree.symbols) {
    writePageRecord(w, first, s.entry.stream, s.entry.name, s.entry.n, s.entry.symbolType, s.entry.folder, s.entry.id);
    first = false;
  }
  // Depois dos símbolos vêm o nulo que fecha a lista deles (bytes 6 e 7 dos campos) e o "próximo" (u16 dos bytes 8 e 9), e SÓ ENTÃO os registros de mídia, que fecham com outro
  // nulo (bytes 10 e 11) e a contagem de mídias + 1 (bytes 12 e 13). Visto em m-bmp-def, m-snd-def e y-bmp-nest: com a mídia antes do nulo, o original recusa o arquivo
  // ("Unexpected file format."). Sem mídia os bytes saem os mesmos de antes.
  w.u16(0);
  w.bytes(fields.subarray(8, 10));
  // Os registros de bitmap e som vêm depois dos de página, do nulo e do "próximo"; a classe (`CMediaBits` ou `CMediaSound`) é declarada no 1º uso e citada depois, e cada classe
  // e cada objeto ocupam um índice do contador do CArchive (que o índice dos Swatches, abaixo, tem de contar).
  let counter = tree.scenes.length + tree.symbols.length + 2;
  const mediaClasses = new Map<string, number>();
  for (const m of tree.media) {
    const className = m.entry.info.kind === 'bitmap' ? 'CMediaBits' : m.entry.info.kind === 'video' ? MEDIA_VIDEO_CLASS : 'CMediaSound';
    const seen = mediaClasses.get(className);
    if (seen === undefined) {
      w.u16(0xffff);
      w.u16(1);
      w.u16(className.length);
      w.bytes(Array.from(className, (c) => c.charCodeAt(0)));
      mediaClasses.set(className, counter++);
    } else w.u16(0x8000 | seen);
    counter++;
    writeMediaRecord(w, m.entry);
  }
  w.u16(0); // fim da lista de mídias (= bytes 10 e 11 dos campos)
  w.u16(tree.media.length + 1);
  w.bytes(fields.subarray(14));
  for (const [k, v] of FLA_LEGACY_MAP) {
    w.cstring(k);
    w.cstring(v);
  }
  w.u32(1);
  w.u16(FLA_NEW_DOCUMENT_PUBLISH.length);
  for (const pair of FLA_NEW_DOCUMENT_PUBLISH) {
    const [k, v] = publishPair(tree, docName, pair);
    w.cstring(k);
    w.cstring(v);
  }
  w.bytes(swatches(counter));
  w.u32(tree.folders.length);
  for (const f of tree.folders) {
    w.u32(4);
    w.cstring(f.name);
    writePlace(w, f.folder, f.id);
    w.bytes(FLA_FOLDER_REST);
  }
  w.bytes(qtBlock(tree));
  w.cstring(''); // sem XMP: o original abre e põe o seu ao salvar
  w.bytes(FLA_AFTER_XMP);
  w.u16(SAVED_BY.length);
  w.bytes(Array.from(SAVED_BY, (c) => c.charCodeAt(0)));
  w.bytes(FLA_FILE_END);
  return w.finish();
}

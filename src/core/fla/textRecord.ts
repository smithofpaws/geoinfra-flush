// O registro do campo de texto (`CPicText`) e o bloco de atributos do trecho, lidos e escritos pelo mesmo código: o que um escreve o outro lê. O bloco de
// atributos também é o miolo do símbolo de fonte (fontRecord.ts). Layout e o que o original aceita ("O registro CPicText") e
import { ArchiveReader, FlaReadError } from './archive';
import type { FlaText, FlaTextRun } from './elements';
import { readFilterList, writeFilterList } from './filterRecord';
import { RUN_ATTRIBUTES_RECORD, TEXT_RECORD } from './recordVersions';
import { type ArchiveWriter, FlaWriteError } from './write/archiveWriter';

/** O maior trecho que o original grava (e abre sem travar): 512 unidades UTF-16. */
export const FLA_TEXT_RUN_MAX = 512;

/** O bloco de atributos de um trecho, do `0f` até a segunda CString de link (sem a contagem nem as letras). */
export type FlaTextAttributes = Omit<FlaTextRun, 'characters'>;

/** Bytes que o acervo sempre grava com 0 (o byte depois do itálico): outro valor é variante não vista (a leitura falha e o keyframe ressincroniza). */
function zero(r: ArchiveReader, what: string, n = 1): void {
  for (let i = 0; i < n; i++) {
    const at = r.pos;
    const v = r.u8();
    if (v !== 0) throw new FlaReadError(`${what}: byte ${v} no lugar de 0`, at);
  }
}

function flag(r: ArchiveReader, what: string): boolean {
  const at = r.pos;
  const v = r.u8();
  if (v > 1) throw new FlaReadError(`${what}: ${v} no lugar de 0 ou 1`, at);
  return v === 1;
}

/** O tipo da fonte do sistema (o que o registro curto do CS3 não diz). */
const SYSTEM_FONT_KIND = 0x40000000;

/** Uma CString curta: u8 tamanho (ff → u16) e UTF-16, sem o prefixo `ff fe ff`. */
function shortString(r: ArchiveReader): string {
  let n = r.u8();
  if (n === 0xff) n = r.u16();
  return readUtf16(r, n);
}

/** Os atributos de um trecho, do `0f` (ou `0c`) até o link 2; as letras ficam por conta de quem chama. */
export function readTextRunAttributes(r: ArchiveReader): FlaTextAttributes {
  const { shortStrings, antiAlias } = RUN_ATTRIBUTES_RECORD[r.version('atributos do trecho', Object.keys(RUN_ATTRIBUTES_RECORD).map(Number))]!;
  const str = shortStrings ? () => shortString(r) : () => r.cstring();
  const sizeTwips = r.u16();
  const face = str();
  const postScript = shortStrings ? '' : r.cstring();
  const fontKind = shortStrings ? SYSTEM_FONT_KIND : r.u32();
  const color = r.color();
  const pitchFamily = r.u8();
  // Conjunto de caracteres do Windows da fonte (lfCharSet); qualquer valor de 0 a 255 abre igual no original.
  const charSet = r.u8();
  const bold = flag(r, 'Negrito');
  const italic = flag(r, 'Itálico');
  zero(r, 'Trecho');
  const autoKern = flag(r, 'Auto kern');
  const positionAt = r.pos;
  // O registro curto do CS3 grava 0xff na posição do caractere do estilo vazio de um campo (lido como Normal); no registro de 0x0f isso continua variante não vista.
  const rawPosition = r.u8();
  const position = shortStrings && rawPosition === 0xff ? 0 : rawPosition;
  if (position > 2) throw new FlaReadError(`Posição ${position} do caractere desconhecida`, positionAt);
  const alignAt = r.pos;
  const align = r.u8();
  if (align > 3) throw new FlaReadError(`Alinhamento ${align} desconhecido`, alignAt);
  const [lineSpacing, indent, leftMargin, rightMargin, letterSpacing] = [r.i16(), r.i16(), r.i16(), r.i16(), r.i16()];
  const url = str();
  const vertical = flag(r, 'Vertical');
  const rightToLeft = flag(r, 'Da direita');
  const rotate = flag(r, 'Rotate');
  const bitmapText = flag(r, 'Bitmap text');
  const target = str();
  let [mode, thickness, sharpness, url2] = [0, 0, 0, ''];
  if (antiAlias) {
    r.expect(0x02);
    const modeAt = r.pos;
    mode = r.u8();
    if (mode > 2) throw new FlaReadError(`Modo de anti-alias ${mode} desconhecido`, modeAt);
    thickness = r.f32();
    sharpness = r.f32();
    url2 = str();
  }
  return {
    sizeTwips, face, postScript, fontKind, color, pitchFamily, charSet, bold, italic, autoKern,
    position: position as 0 | 1 | 2, align: align as 0 | 1 | 2 | 3, lineSpacing, indent, leftMargin, rightMargin, letterSpacing,
    url, vertical, rightToLeft, rotate, bitmapText, target, mode: mode as 0 | 1 | 2, thickness, sharpness, url2,
  };
}

/** O espelho de readTextRunAttributes. Valor que não cabe no campo do arquivo (Size acima de u16, espaçamento acima de int16) lança FlaWriteError. */
export function writeTextRunAttributes(w: ArchiveWriter, a: FlaTextAttributes): void {
  if (!Number.isInteger(a.sizeTwips) || a.sizeTwips < 0 || a.sizeTwips > 0xffff) throw new FlaWriteError(`Tamanho de fonte de ${a.sizeTwips} twips fora do que o arquivo guarda.`);
  w.u8(0x0f);
  w.u16(a.sizeTwips);
  w.cstring(a.face);
  w.cstring(a.postScript);
  w.u32(a.fontKind);
  w.color(a.color);
  w.u8(a.pitchFamily);
  w.u8(a.charSet);
  w.u8(a.bold ? 1 : 0);
  w.u8(a.italic ? 1 : 0);
  w.u8(0);
  w.u8(a.autoKern ? 1 : 0);
  w.u8(a.position);
  w.u8(a.align);
  for (const v of [a.lineSpacing, a.indent, a.leftMargin, a.rightMargin, a.letterSpacing]) w.i16(v);
  w.cstring(a.url);
  w.u8(a.vertical ? 1 : 0);
  w.u8(a.rightToLeft ? 1 : 0);
  w.u8(a.rotate ? 1 : 0);
  w.u8(a.bitmapText ? 1 : 0);
  w.cstring(a.target);
  w.u8(0x02);
  w.u8(a.mode);
  w.f32(a.thickness);
  w.f32(a.sharpness);
  w.cstring(a.url2);
}

function readUtf16(r: ArchiveReader, count: number): string {
  const bytes = r.bytes(count * 2);
  let out = '';
  for (let i = 0; i < count; i++) out += String.fromCharCode(bytes[i * 2]! | (bytes[i * 2 + 1]! << 8));
  return out;
}

/** O corpo do `CPicText` depois da base: do `0e` aos 2 bytes 0 do fim. */
export function readTextRecord(r: ArchiveReader): FlaText {
  const record = TEXT_RECORD[r.version('CPicText', Object.keys(TEXT_RECORD).map(Number))]!;
  const matrix = r.matrix();
  const area: [number, number, number, number] = [r.i32(), r.i32(), r.i32(), r.i32()];
  const autoExpand = flag(r, 'Largura que cresce');
  zero(r, 'Campo');
  const marksAt = r.pos;
  const marks = r.u16();
  if ((marks & 0x0002) !== 0 && (marks & 0x0001) === 0) throw new FlaReadError('Marca de só leitura sem a de campo de texto', marksAt);
  const marks2At = r.pos;
  const marks2 = r.u8();
  if ((marks2 & ~3) !== 0) throw new FlaReadError(`Marcas 2 com bits desconhecidos (${marks2})`, marks2At);
  zero(r, 'Campo');
  const maxChars = r.u16();
  const variable = r.cstring();
  const embeddedChars = (marks & 0x2000) !== 0 ? r.cstring() : null;
  if (record.zeroBeforeRuns) zero(r, 'Campo');
  let emptyStyle: FlaTextRun | null = null;
  const runs: FlaTextRun[] = [];
  if ((marks & 0x4000) !== 0) emptyStyle = { characters: '', ...readTextRunAttributes(r) };
  for (;;) {
    const count = r.u16();
    if (count === 0) break;
    const attributes = readTextRunAttributes(r);
    runs.push({ characters: readUtf16(r, count), ...attributes });
  }
  const name = r.cstring();
  const accessAt = r.pos;
  const hasAccess = r.u32();
  let accessibility: FlaText['accessibility'] = null;
  if (hasAccess === 2) {
    const silent = r.u32() === 1;
    const [accName, description, shortcut, tabIndex] = [r.cstring(), r.cstring(), r.cstring(), r.cstring()];
    if (r.cstring() !== '') throw new FlaReadError('CString do bloco de acessibilidade não vazia', r.pos);
    zero(r, 'Acessibilidade', 8);
    accessibility = { silent, name: accName, description, shortcut, tabIndex };
  } else if (hasAccess !== 0) throw new FlaReadError(`Bloco de acessibilidade ${hasAccess} desconhecido`, accessAt);
  const scrollAt = r.pos;
  const scroll = r.u32();
  if (scroll > 1) throw new FlaReadError(`Scrollable ${scroll} desconhecido`, scrollAt);
  if (r.cstring() !== '') throw new FlaReadError('CString depois do Scrollable não vazia', r.pos);
  const ranges = r.cstring();
  if (!record.filters) return { matrix, area, autoExpand, marks, marks2, maxChars, variable, embeddedChars, emptyStyle, runs, name, accessibility, scrollable: scroll === 1, ranges, filters: [] };
  const filters = readFilterList(r);
  // Os dois bytes do fim são 0 nos campos que o Flush e os arquivos de antes gravam; os arquivos de telas do original trazem 1 ou 2 no primeiro (campo com filtro: o
  // modo de mesclagem do campo, como o byte do Blending da instância). Não muda o desenho; fora de 0 a 14 continua sendo registro desconhecido.
  const endAt = r.pos;
  const end = r.u8();
  if (end > 14) throw new FlaReadError(`Fim do campo: byte ${end} desconhecido`, endAt);
  zero(r, 'Fim do campo');
  return { matrix, area, autoExpand, marks, marks2, maxChars, variable, embeddedChars, emptyStyle, runs, name, accessibility, scrollable: scroll === 1, ranges, filters };
}

/** O espelho de readTextRecord: `0e` ao fim. Os trechos saem como estão (quem grava os corta antes por splitFlaRuns); trecho de mais de 65535 unidades lança FlaWriteError. */
export function writeTextRecord(w: ArchiveWriter, t: FlaText): void {
  w.u8(0x0e);
  w.matrix(t.matrix);
  for (const v of t.area) w.i32(v);
  w.u8(t.autoExpand ? 1 : 0);
  w.u8(0);
  w.u16(t.marks);
  w.u8(t.marks2);
  w.u8(0);
  w.u16(t.maxChars);
  w.cstring(t.variable);
  if ((t.marks & 0x2000) !== 0) w.cstring(t.embeddedChars ?? '');
  w.u8(0);
  if ((t.marks & 0x4000) !== 0 && t.emptyStyle) writeTextRunAttributes(w, t.emptyStyle);
  for (const run of t.runs) {
    if (run.characters.length === 0 || run.characters.length > 0xffff) throw new FlaWriteError(`Trecho de ${run.characters.length} letras fora do que o arquivo guarda.`);
    w.u16(run.characters.length);
    writeTextRunAttributes(w, run);
    for (let i = 0; i < run.characters.length; i++) w.u16(run.characters.charCodeAt(i));
  }
  w.u16(0);
  w.cstring(t.name);
  if (t.accessibility) {
    w.u32(2);
    w.u32(t.accessibility.silent ? 1 : 0);
    for (const s of [t.accessibility.name, t.accessibility.description, t.accessibility.shortcut, t.accessibility.tabIndex, '']) w.cstring(s);
    w.fill(8);
  } else w.u32(0);
  w.u32(t.scrollable ? 1 : 0);
  w.cstring('');
  w.cstring(t.ranges);
  writeFilterList(w, t.filters);
  w.fill(2);
}

const isHighSurrogate = (code: number): boolean => code >= 0xd800 && code <= 0xdbff;
const isLowSurrogate = (code: number): boolean => code >= 0xdc00 && code <= 0xdfff;

/**
 * Corta cada trecho em pedaços de no máximo `max` unidades, com os mesmos atributos. Nunca separa um par UTF-16: se a unidade `max` é o começo de um par, o pedaço fica com
 * `max - 1`. Um trecho de até `max` unidades passa igual (o mesmo objeto).
 */
export function splitFlaRuns(runs: readonly FlaTextRun[], max = FLA_TEXT_RUN_MAX): readonly FlaTextRun[] {
  const out: FlaTextRun[] = [];
  for (const run of runs) {
    const text = run.characters;
    if (text.length <= max) {
      out.push(run);
      continue;
    }
    for (let at = 0; at < text.length; ) {
      let end = Math.min(text.length, at + max);
      if (end < text.length && end - at > 1 && isHighSurrogate(text.charCodeAt(end - 1)) && isLowSurrogate(text.charCodeAt(end))) end--;
      out.push({ ...run, characters: text.slice(at, end) });
      at = end;
    }
  }
  return out;
}

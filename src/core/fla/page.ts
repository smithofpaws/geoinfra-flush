// Página de uma cena (stream `P`): CPicPage → CPicLayer → CPicFrame.
import type { CustomEase, EaseCurve, FrameLabel, LayerHeight } from '../document';
import { ArchiveReader, FlaReadError, rawObjectTag, type ObjectTag } from './archive';
import { type FlaElement, type FlaTwips, readBase, readElement, readShapeData } from './elements';
import { BASE_VERSIONS, FRAME_RECORD, LAYER_RECORD, PAGE_RECORD, SHAPE_RECORD } from './recordVersions';

export type FlaTween = 'none' | 'classic' | 'shape' | 'other';

/** Os campos de tween do keyframe: marcas, Ease (já com o sinal desfeito), Rotate e vezes, Custom Ease. */
export interface FlaTweenFields {
  readonly ease: number; // -100..100
  readonly orient: boolean;
  readonly scale: boolean;
  readonly rotate: 'none' | 'auto' | 'cw' | 'ccw';
  readonly times: number;
  readonly sync: boolean;
  readonly snap: boolean;
  readonly customEase: CustomEase | null;
  /** Blend do Shape Tween: o byte 6 antes da CString que fecha os dados dele (0 Distributive, 1 Angular). */
  readonly blend: 'distributive' | 'angular';
}

/** O registro do som do keyframe como o arquivo guarda (códigos crus). */
export interface FlaFrameSound {
  /** 0 = sem som; n = stream `M n`/`Media n`. */
  readonly media: number;
  readonly points: readonly (readonly [at: number, left: number, right: number])[];
  readonly repeat: number; // u16
  readonly sync: number; // u8
  readonly in: number; // u32
  readonly out: number; // u32
  readonly tail: number; // u16
  /** O u32 dos bytes 4..7 do último bloco do keyframe. */
  readonly effect: number;
}

export interface FlaKeyframe {
  readonly start: number; // a partir de 0
  readonly duration: number; // >= 1
  readonly label: FrameLabel | null;
  readonly tween: FlaTween;
  readonly script: string; // '' = sem script
  readonly sound: boolean;
  /** O registro do som lido; ausente = o de fábrica, ou não lido (keyframe ressincronizado, XFL). */
  readonly soundRecord?: FlaFrameSound;
  /** De baixo para cima, a forma solta primeiro (só com arestas), como a lista do original; null = conteúdo não lido (ressincronizado). */
  readonly elements: readonly FlaElement[] | null;
  /** null = sem tween (ou tween de outro tipo). */
  readonly tweenFields: FlaTweenFields | null;
  /** Shape hints do Shape Tween (twips): ponto no keyframe de partida e no de chegada, na ordem das letras. */
  readonly hints: readonly { readonly start: FlaTwips; readonly end: FlaTwips }[];
}

export interface FlaLayer {
  readonly name: string;
  readonly typeCode: number; // 0 normal, 1 guia, 3 pasta, 4 máscara (outro valor vale normal)
  readonly parent: number | null; // índice de cima para baixo da mãe (pasta, máscara ou guia)
  readonly current: boolean;
  readonly visible: boolean;
  readonly locked: boolean;
  readonly outline: boolean;
  readonly color: string; // '#rrggbb'
  readonly height: LayerHeight;
  readonly keyframes: readonly FlaKeyframe[];
  /** Pasta fechada (só o XFL a põe); ausente = aberta, como no .fla. */
  readonly expanded?: false;
}

import type { Guide } from '../document';

export interface FlaPage {
  /** De cima para baixo (a ordem da Timeline e do original; o arquivo grava ao contrário). */
  readonly layers: readonly FlaLayer[];
  readonly currentFrame: number;
  readonly nextLayerNumber: number;
  readonly nextFolderNumber: number;
  /** Keyframes ressincronizados nesta página. */
  readonly resynced: number;
  /** As guias da timeline (cena ou símbolo), na ordem de criação, em px (o arquivo grava twips). */
  readonly guides: readonly Guide[];
}

// ---- Campos finais do keyframe ----

const TWEEN_CODES: Readonly<Record<number, FlaTween>> = { 0: 'none', 1: 'classic', 2: 'shape' };
const MORPH_CLASSES = new Set(['CPicMorphShape', 'CMorphSegment', 'CMorphCurve', 'CMorphHintItem', 'CObList']);

interface FrameTail {
  soundRecord?: FlaFrameSound;
  duration: number;
  tween: FlaTween;
  label: FrameLabel | null;
  script: string;
  sound: boolean;
  tweenFields: FlaTweenFields | null;
  hints: FlaKeyframe['hints'];
}

const ascii = (data: Uint8Array, from: number, n: number): string => {
  let s = '';
  for (let i = 0; i < n; i++) s += String.fromCharCode(data[from + i]!);
  return s;
};

/** Depois de um keyframe vem outro (marca de CPicFrame + base 05) ou o fim da lista dele (nulo, ponto x y indefinido, `0d` da camada). */
function validAfterFrame(r: ArchiveReader, q: number): boolean {
  const d = r.data;
  if (q + 3 > d.length) return false;
  const t = rawObjectTag(d, q);
  if (t?.kind === 'class' && r.className(t.classIndex) === 'CPicFrame' && BASE_VERSIONS.includes(d[q + t.size]!)) return true;
  if (t?.kind !== 'null' || q + 13 > d.length) return false;
  const tail = [0x00, 0x00, 0x00, 0x80, 0x00, 0x00, 0x00, 0x80];
  // Depois do ponto vem o `flags2` (u16) da base da camada, que a base 0x02 não traz: a versão da camada está 10 ou 12 bytes depois do nulo.
  return tail.every((b, i) => d[q + 2 + i] === b) && (d[q + 12]! in LAYER_RECORD || d[q + 10]! in LAYER_RECORD);
}

/**
 * Conta o que o trecho [from, to) registraria no contador da stream, olhando só as marcas. `loose`: as classes do Shape Tween (que não
 * começam por 05); senão marcas de classe nova e de classe conhecida seguida de 05, o começo de todo objeto de página.
 */
function countRegistered(r: ArchiveReader, from: number, to: number, loose: boolean): void {
  const d = r.data;
  for (let i = from; i + 2 <= to; ) {
    if (d[i] === 0xff && d[i + 1] === 0xff && i + 6 <= to && d[i + 2]! <= 1 && d[i + 3] === 0 && d[i + 5] === 0) {
      const n = d[i + 4]!;
      const name = i + 6 + n <= to ? ascii(d, i + 6, n) : '';
      if (n >= 5 && /^C[A-Za-z]+$/.test(name) && (loose ? MORPH_CLASSES.has(name) : BASE_VERSIONS.includes(d[i + 6 + n]!))) {
        r.registerClass(name);
        i += 6 + n;
        continue;
      }
    }
    const t = rawObjectTag(d, i);
    if (t?.kind === 'class') {
      const name = r.className(t.classIndex);
      if (name !== undefined && (loose ? MORPH_CLASSES.has(name) : BASE_VERSIONS.includes(d[i + t.size]!))) {
        r.countObject();
        i += t.size;
        continue;
      }
    }
    i++;
  }
}

function isMorphTag(r: ArchiveReader, s: number): boolean {
  const d = r.data;
  if (s + 2 > d.length) return false;
  const t = rawObjectTag(d, s);
  if (t?.kind === 'newClass') return s + 6 <= d.length && ascii(d, s + 6, d[s + 4]!) === 'CPicMorphShape';
  return t?.kind === 'class' && r.className(t.classIndex) === 'CPicMorphShape';
}

/**
 * Os dados do Shape Tween ficam entre o 2º bloco de 20 bytes e o resto dele (CPicMorphShape com segmentos, curvas e shape hints; layout
 * não decodificado): acha o fim pelo CString vazio seguido do último bloco e de um marco válido, e conta as marcas do trecho.
 * Deixa a leitura na CString que vem depois do objeto.
 */
const MAX_HINTS = 26;

/**
 * Os shape hints dentro dos dados do Shape Tween [from, to): uma CObList de CMorphHintItem (u16 contagem; cada item são 4 int32 em twips e
 * um int32 0, o primeiro depois do nome da classe ou da marca dela e os outros depois de uma marca de 2 bytes). Na primeira vez a lista e a
 * classe vêm pelo nome; nas seguintes pela marca de classe já vista (o registro do ArchiveReader).
 */
function readHints(r: ArchiveReader, from: number, to: number): FlaKeyframe['hints'] {
  const d = r.data;
  const view = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const named = 'CObList'.length;
  for (let i = from; i + 6 <= to; i++) {
    let p = -1;
    if (d[i] === 0xff && d[i + 1] === 0xff && d[i + 4] === named && ascii(d, i + 6, named) === 'CObList') p = i + 6 + named;
    else {
      const t = rawObjectTag(d, i);
      if (t?.kind === 'class' && r.className(t.classIndex) === 'CObList') p = i + t.size;
    }
    if (p < 0 || p + 2 > to) continue;
    const count = view.getUint16(p, true);
    if (count < 1) continue;
    let q = p + 2;
    // A marca ou o nome da classe do 1º item.
    const tq = rawObjectTag(d, q);
    const itemName = 'CMorphHintItem';
    if (tq?.kind === 'newClass' && d[q + 4] === itemName.length && ascii(d, q + 6, itemName.length) === itemName) q += 6 + itemName.length;
    else if (tq?.kind === 'class' && r.className(tq.classIndex) === itemName) q += tq.size;
    else continue;
    if (count > MAX_HINTS) throw new FlaReadError(`${count} shape hints (o máximo é ${MAX_HINTS})`, p);
    const out: { start: FlaTwips; end: FlaTwips }[] = [];
    for (let k = 0; k < count; k++) {
      if (k > 0) q += 2;
      if (q + 20 > to) throw new FlaReadError('Shape hint cortado', q);
      out.push({ start: [view.getInt32(q, true), view.getInt32(q + 4, true)], end: [view.getInt32(q + 8, true), view.getInt32(q + 12, true)] });
      q += 20;
    }
    return out;
  }
  return [];
}

function skipMorph(r: ArchiveReader, lastBlock: number): FlaKeyframe['hints'] {
  const d = r.data;
  let s = r.pos;
  // O objeto começa 9 a 12 bytes depois do byte do Comment (o tamanho varia entre as amostras).
  while (s < r.pos + 16 && !isMorphTag(r, s)) s++;
  if (!isMorphTag(r, s)) {
    // Shape Tween quebrado (sem keyframe de chegada): não há objeto, só o resto do bloco.
    r.skip(11);
    return [];
  }
  for (let p = s + 2; p + 4 <= d.length; p++) {
    if (d[p] !== 0xff || d[p + 1] !== 0xfe || d[p + 2] !== 0xff || d[p + 3] === 0xff) continue;
    const q = p + 4 + d[p + 3]! * 2 + lastBlock;
    if (q > d.length || !validAfterFrame(r, q)) continue;
    const hints = readHints(r, s, p);
    countRegistered(r, s, p, true);
    r.pos = p;
    return hints;
  }
  throw new FlaReadError('Fim dos dados do Shape Tween não achado', s);
}

const FACTORY_THIRD = 1 / 3;

const nearly = (a: number, b: number): boolean => Math.abs(a - b) < 1e-9;

/**
 * As curvas do Custom Ease: 6 registros (Position, Rotation, Scale, Color, Filters e a única "all"), cada um com u32 número de âncoras e,
 * por âncora, 6 doubles (alça de entrada, ponto e alça de saída). Os pontos da curva são P0, saída 0, entrada 1, P1, saída 1... Só entram as
 * curvas diferentes da de fábrica (os controles em 1/3 e 2/3), as de Position, Rotation e Scale (e Color, Filters) quando "single" é falso e
 * a "all" quando é verdadeiro (um y de fora de 0 a 1 o original já prendeu ao gravar).
 */
function readCustomEase(r: ArchiveReader, single: boolean): CustomEase {
  const names = ['position', 'rotation', 'scale', 'color', 'filters', 'all'] as const;
  const curves: Partial<Record<(typeof names)[number], EaseCurve>> = {};
  for (const name of names) {
    const at = r.pos;
    const n = r.u32();
    if (n < 2 || n > 64) throw new FlaReadError(`Curva com ${n} âncoras`, at);
    const anchors = Array.from({ length: n }, () => Array.from({ length: 6 }, () => r.f64()));
    const points: [number, number][] = [];
    anchors.forEach((p, i) => {
      if (i > 0) points.push([p[0]!, p[1]!]);
      points.push([p[2]!, p[3]!]);
      if (i < n - 1) points.push([p[4]!, p[5]!]);
    });
    const isFactory =
      points.length === 4 &&
      points[0]![0] === 0 && points[0]![1] === 0 && points[3]![0] === 1 && points[3]![1] === 1 &&
      nearly(points[1]![0], FACTORY_THIRD) && nearly(points[1]![1], FACTORY_THIRD) && nearly(points[2]![0], 2 * FACTORY_THIRD) && nearly(points[2]![1], 2 * FACTORY_THIRD);
    if (!isFactory && (name === 'all') === single) curves[name] = points;
  }
  return { single, curves };
}

interface TailRest {
  script: string;
  comment: boolean;
  anchor: boolean;
  direction: number;
  times: number;
  customEase: CustomEase | null;
  hints: FlaKeyframe['hints'];
  blend: 'distributive' | 'angular';
  /** O Effect do som: o u32 dos bytes 4..7 do último bloco. */
  effect: number;
}

/** Do 1º bloco (de 16 ou 20 bytes, FRAME_RECORD; logo depois do rótulo) até o fim do keyframe: script, marcas de Comment e Anchor, Rotate, o Shape Tween e o Custom Ease (o bloco final de 12 bytes não o traz). */
function readTailRest(r: ArchiveReader, code: number, { firstBlock, lastBlock }: { readonly firstBlock: number; readonly lastBlock: number }): TailRest {
  r.skip(firstBlock);
  const script = r.cstring();
  const direction = r.u32();
  const times = r.u32();
  const comment = r.u8() === 1;
  const hints = code === 2 ? skipMorph(r, lastBlock) : (r.skip(11), []);
  const blend = code === 2 && r.data[r.pos - 6] === 1 ? 'angular' : 'distributive';
  r.cstring();
  const block = r.bytes(lastBlock);
  const anchor = block[8] === 1;
  const effect = (block[4]! | (block[5]! << 8) | (block[6]! << 16) | (block[7]! << 24)) >>> 0;
  // Bytes 12 a 15: "Use one setting for all properties"; 16 a 19: o Custom Ease está ligado e as curvas vêm depois.
  const customEase = lastBlock >= 20 && block[16] === 1 && code === 1 ? readCustomEase(r, block[12] === 1) : null;
  skipExtra(r);
  return { script, comment, anchor, direction, times, customEase, hints, blend, effect };
}

/**
 * Dados que o Classic Tween com Custom Ease acrescenta depois do último bloco (pontos das curvas, em doubles; não decodificados): vão
 * até a próxima marca de keyframe ou o fim da lista. Sem nada a pular, não mexe.
 */
function skipExtra(r: ArchiveReader): void {
  if (validAfterFrame(r, r.pos)) return;
  for (let q = r.pos + 1; q + 3 <= r.length; q++) {
    if (validAfterFrame(r, q)) {
      r.pos = q;
      return;
    }
  }
  throw new FlaReadError('Fim do keyframe não achado', r.pos);
}

const ROTATE_DIRECTIONS = ['auto', 'cw', 'ccw'] as const;

/** Os campos de tween: byte de marcas (bit 0 Orient, 1 Scale, 2 Rotate diferente de None, 3 Sync, 4 Snap) e o Ease com o sinal trocado. */
function tweenFieldsOf(code: number, marks: number, rawEase: number, rest: TailRest): FlaTweenFields | null {
  if (code !== 1 && code !== 2) return null;
  return {
    ease: rawEase === 0 ? 0 : -rawEase,
    orient: (marks & 1) !== 0,
    scale: (marks & 2) !== 0,
    rotate: (marks & 4) !== 0 ? (ROTATE_DIRECTIONS[rest.direction] ?? 'auto') : 'none',
    times: rest.times,
    sync: (marks & 8) !== 0,
    snap: (marks & 16) !== 0,
    customEase: rest.customEase,
    blend: rest.blend,
  };
}

const makeLabel = (text: string, comment: boolean, anchor: boolean): FrameLabel | null =>
  text === '' ? null : { name: text, type: comment ? 'comment' : anchor ? 'anchor' : 'name' };

/**
 * O registro do som (id, repetições, envelope...) tem tamanho que varia com os ajustes do som (23 bytes com os de fábrica, 31 com Event e
 * repetições, y-snd): o rótulo é achado como a primeira CString seguida do bloco de assinatura do resto do keyframe.
 */
function skipSoundInfo(r: ArchiveReader): void {
  const d = r.data;
  for (let q = r.pos + 8; q <= r.pos + 80 && q + 4 <= d.length; q++) {
    if (d[q] !== 0xff || d[q + 1] !== 0xfe || d[q + 2] !== 0xff || d[q + 3] === 0xff) continue;
    if (matchesSignature(d, q + 4 + d[q + 3]! * 2)) {
      r.pos = q;
      return;
    }
  }
  throw new FlaReadError('Rótulo do keyframe com som não achado', r.pos);
}

/** O registro de um keyframe sem nada mudado (mídia 0, sem pontos, Repeat 1, Event, In 0, Out até o fim, 0xFFFF, Effect None). */
export const isFactorySoundRecord = (s: FlaFrameSound): boolean =>
  s.media === 0 && s.points.length === 0 && s.repeat === 1 && s.sync === 0 && s.in === 0 && s.out === 0x3fffffff && s.tail === 0xffff && s.effect === 0;

/**
 * O registro do som, depois dos 6 bytes de cabeça: pontos (u16 + 8 bytes cada), repetições u16, Sync u8, In u32, Out u32 e o u16 final.
 * Só vale se ali começa a CString do rótulo e depois dela a assinatura do resto do keyframe; senão null e a posição não muda.
 */
function readSoundRecord(r: ArchiveReader, media: number): Omit<FlaFrameSound, 'effect'> | null {
  const d = r.data;
  const from = r.pos;
  if (from + 2 > d.length) return null;
  const count = d[from]! | (d[from + 1]! << 8);
  const end = from + 2 + count * 8 + 13;
  if (end + 4 > d.length) return null;
  const q = end;
  if (d[q] !== 0xff || d[q + 1] !== 0xfe || d[q + 2] !== 0xff || d[q + 3] === 0xff || !matchesSignature(d, q + 4 + d[q + 3]! * 2)) return null;
  const saved = r.snapshot();
  const n = r.u16();
  const points = Array.from({ length: n }, () => [r.u32(), r.u16(), r.u16()] as const);
  const repeat = r.u16();
  const sync = r.u8();
  const inAt = r.u32();
  const outAt = r.u32();
  const tail = r.u16();
  if (r.pos !== end) {
    r.restore(saved);
    return null;
  }
  return { media, points, repeat, sync, in: inAt, out: outAt, tail };
}

/** Os campos que vêm depois de tudo no keyframe: 1d, duração, 21 bytes, rótulo e o resto (readTailRest). */
function readFrameTail(r: ArchiveReader): FrameTail {
  const record = FRAME_RECORD[r.version('CPicFrame', Object.keys(FRAME_RECORD).map(Number))]!;
  const duration = r.u16();
  const head = r.bytes(6);
  const code = head[0]!;
  // Som: o id da mídia vem no 5º byte; o registro (pontos, repetições, Sync...) vem logo depois e termina no rótulo.
  const media = head[4]! | (head[5]! << 8);
  const sound = media !== 0;
  const parsed = readSoundRecord(r, media);
  if (!parsed) {
    // O registro não fechou: a procura de antes (o rótulo é a primeira CString seguida da assinatura) e o som conta como não lido.
    if (sound) skipSoundInfo(r);
    else r.skip(15);
  }
  const labelText = r.cstring();
  const rest = readTailRest(r, code, record);
  const soundRec = parsed ? { ...parsed, effect: rest.effect } : null;
  const rawEase = (head[2]! | (head[3]! << 8)) << 16 >> 16;
  return {
    duration,
    tween: TWEEN_CODES[code] ?? 'other',
    label: makeLabel(labelText, rest.comment, rest.anchor),
    script: rest.script,
    sound,
    ...(soundRec && !isFactorySoundRecord(soundRec) ? { soundRecord: soundRec } : {}),
    tweenFields: tweenFieldsOf(code, head[1]!, rawEase, rest),
    hints: code === 2 ? rest.hints : [],
  };
}

// ---- Ressincronização ----

/** O menor que a assinatura ocupa (a do bloco de 16 bytes + a CString). */
const SIGNATURE_LENGTH = 19;
/** O primeiro bloco depois do rótulo de uma das versões de quadro: `lead 00 00 00 01 00 00 00`, zeros e a CString do script. */
const matchesSignature = (d: Uint8Array, p: number): boolean =>
  Object.values(FRAME_RECORD).some(({ firstBlock, lead }) => {
    if (p + firstBlock + 3 > d.length) return false;
    const fixed = [lead, 0, 0, 0, 0x01, 0, 0, 0];
    if (!fixed.every((b, i) => d[p + i] === b)) return false;
    for (let i = 10; i < firstBlock; i++) if (d[p + i] !== 0) return false;
    return d[p + firstBlock] === 0xff && d[p + firstBlock + 1] === 0xfe && d[p + firstBlock + 2] === 0xff;
  });

/**
 * Rede para o que o leitor não decodifica (gradiente e bitmap como preenchimento, outros filtros, Custom Ease, vídeo...): acha a assinatura do
 * bloco depois do rótulo, lê duração, tween e rótulo para trás dela e o resto do keyframe para a frente; os elementos ficam desconhecidos.
 * Devolve null quando nenhuma ocorrência fecha.
 */
function resync(r: ArchiveReader, from: number, start: number): FlaKeyframe | null {
  const d = r.data;
  for (let m = from; m + SIGNATURE_LENGTH <= d.length; m++) {
    if (!matchesSignature(d, m)) continue;
    let labelAt = -1;
    for (let len = 0; len <= 255 && m - 4 - 2 * len >= from; len++) {
      const q = m - 4 - 2 * len;
      if (d[q] === 0xff && d[q + 1] === 0xfe && d[q + 2] === 0xff && d[q + 3] === len && q >= 24 && d[q - 24]! in FRAME_RECORD) {
        labelAt = q;
        break;
      }
    }
    if (labelAt < 0) continue;
    const duration = d[labelAt - 23]! | (d[labelAt - 22]! << 8);
    if (duration < 1) continue;
    const code = d[labelAt - 21]!;
    const saved = r.snapshot();
    try {
      r.pos = labelAt;
      const labelText = r.cstring();
      const rest = readTailRest(r, code, FRAME_RECORD[d[labelAt - 24]!]!);
      // Antes do que não foi lido (elementos e o começo dos campos finais) ficam as marcas que o contador não viu.
      countRegistered(r, from, labelAt - 24, false);
      return {
        start,
        duration,
        label: makeLabel(labelText, rest.comment, rest.anchor),
        tween: TWEEN_CODES[code] ?? 'other',
        script: rest.script,
        sound: (d[labelAt - 21 + 4]! | (d[labelAt - 21 + 5]! << 8)) !== 0,
        elements: null,
        tweenFields: tweenFieldsOf(code, d[labelAt - 21 + 1]!, ((d[labelAt - 21 + 2]! | (d[labelAt - 21 + 3]! << 8)) << 16) >> 16, rest),
        hints: code === 2 ? rest.hints : [],
      };
    } catch (e) {
      if (!(e instanceof FlaReadError)) throw e;
      r.restore(saved);
    }
  }
  return null;
}

// ---- Camada ----

interface RawLayer {
  name: string;
  typeCode: number;
  mother: RawLayer | null;
  current: boolean;
  visible: boolean;
  locked: boolean;
  outline: boolean;
  color: string;
  height: LayerHeight;
  keyframes: FlaKeyframe[];
}

interface PageState {
  resynced: number;
  /** Depois de uma ressincronização o contador de objetos não é exato: referências só valem se caírem numa camada lida. */
  uncertain: boolean;
}

function readFrame(r: ArchiveReader, start: number, state: PageState): FlaKeyframe {
  const from = r.pos;
  const saved = r.snapshot();
  try {
    const elementTag = (tag: ObjectTag & { kind: 'new' | 'ref' }): FlaElement => {
      if (tag.kind === 'ref') throw new FlaReadError('Referência no lugar de um elemento', r.pos - 2);
      const el = readElement(r, tag.className);
      r.bind(tag.index, el);
      return el;
    };
    const base = readBase(r, elementTag);
    const shape = SHAPE_RECORD[r.version('CPicShape', Object.keys(SHAPE_RECORD).map(Number))]!;
    const matrix = r.matrix();
    const data = readShapeData(r, shape);
    const tail = readFrameTail(r);
    if (tail.duration < 1) throw new FlaReadError('Keyframe sem duração', r.pos);
    const elements: FlaElement[] = [];
    // A matriz da forma solta leva as arestas ao palco: quase sempre é a identidade, mas um arquivo real do acervo tem translações nas camadas
    // estáticas (-132,65 px, -143 px) e o original as aplica; a identidade não é gravada (o elemento fica como era).
    const identity = matrix.length === 6 && matrix[0] === 1 && matrix[1] === 0 && matrix[2] === 0 && matrix[3] === 1 && matrix[4] === 0 && matrix[5] === 0;
    if (data.edgeCount > 0) elements.push(identity ? { kind: 'shape', data } : { kind: 'shape', data, matrix });
    elements.push(...base.children);
    return { start, duration: tail.duration, label: tail.label, tween: tail.tween, script: tail.script, sound: tail.sound, ...(tail.soundRecord ? { soundRecord: tail.soundRecord } : {}), elements, tweenFields: tail.tweenFields, hints: tail.hints };
  } catch (e) {
    if (!(e instanceof FlaReadError)) throw e;
    r.restore(saved);
    const k = resync(r, from, start);
    if (!k) throw e;
    state.resynced++;
    state.uncertain = true;
    return k;
  }
}

function readLayerBody(r: ArchiveReader, state: PageState): RawLayer {
  const frames: FlaKeyframe[] = [];
  let start = 0;
  readBase(r, (tag) => {
    if (tag.kind !== 'new' || tag.className !== 'CPicFrame') throw new FlaReadError('Esperado um CPicFrame', r.pos - 2);
    const k = readFrame(r, start, state);
    start += k.duration;
    r.bind(tag.index, k);
    frames.push(k);
    return k;
  });
  const layerRecord = LAYER_RECORD[r.version('CPicLayer', Object.keys(LAYER_RECORD).map(Number))]!;
  const name = r.cstring();
  const current = r.u8() === 1;
  const hidden = r.u8() === 1;
  const locked = r.u8() === 1;
  r.skip(4);
  const color = r.color().slice(0, 7);
  const outline = r.u8() === 1;
  r.skip(3);
  const h = r.u32();
  const typeCode = r.u8();
  const mother = readLayerRef(r, state);
  r.skip(layerRecord.tail);
  return { name, typeCode, mother, current, visible: !hidden, locked, outline, color, height: h === 2 ? 200 : h === 3 ? 300 : 100, keyframes: frames };
}

function readLayerRef(r: ArchiveReader, state: PageState): RawLayer | null {
  const tag = r.objectTag();
  if (tag.kind === 'null') return null;
  if (tag.kind === 'ref') return asLayer(tag.target, r, state);
  if (tag.className !== 'CPicLayer') throw new FlaReadError('Esperado um CPicLayer', r.pos - 2);
  const layer = readLayerBody(r, state);
  r.bind(tag.index, layer);
  return layer;
}

function asLayer(target: unknown, r: ArchiveReader, _state: PageState): RawLayer {
  if (typeof target !== 'object' || target === null || !('keyframes' in target) || !('typeCode' in target)) {
    throw new FlaReadError('Referência que não é uma camada', r.pos - 2);
  }
  return target as RawLayer;
}

/** Lê uma stream `P`. Lança FlaReadError quando nem a leitura exata nem a ressincronização servem. */
export function readPage(bytes: Uint8Array): FlaPage {
  const r = new ArchiveReader(bytes);
  if (bytes[0] !== 0x01) throw new FlaReadError('A página não começa com 01', 0);
  r.pos = 1;
  let tag;
  try {
    tag = r.objectTag();
  } catch {
    throw new FlaReadError('A página não começa com CPicPage', 1);
  }
  if (tag.kind !== 'new' || tag.className !== 'CPicPage') throw new FlaReadError('A página não começa com CPicPage', 1);
  const record = PAGE_RECORD[r.version('CPicPage', Object.keys(PAGE_RECORD).map(Number))]!;
  r.expect(0x00);
  const state: PageState = { resynced: 0, uncertain: false };
  const list = r.list((t) => {
    if (t.kind === 'ref') return asLayer(t.target, r, state);
    if (t.className !== 'CPicLayer') throw new FlaReadError('Esperado um CPicLayer', r.pos - 2);
    const l = readLayerBody(r, state);
    r.bind(t.index, l);
    return l;
  });
  r.skip(8);
  if (record.flags2) r.u16();
  r.expect(record.field);
  const nextLayerNumber = r.u16();
  const nextFolderNumber = r.u16();
  const currentFrame = record.currentFrame === 4 ? r.u32() : 0;
  const guides = readGuides(r);
  if (r.remaining !== 0) throw new FlaReadError(`Sobram ${r.remaining} bytes depois da página`, r.pos);
  const topDown = [...list].reverse();
  const layers: FlaLayer[] = topDown.map((l) => {
    const parent = l.mother ? topDown.indexOf(l.mother) : null;
    return {
      name: l.name,
      typeCode: l.typeCode,
      parent: parent !== null && parent < 0 ? null : parent,
      current: l.current,
      visible: l.visible,
      locked: l.locked,
      outline: l.outline,
      color: l.color,
      height: l.height,
      keyframes: l.keyframes,
    };
  });
  if (state.uncertain && layers.some((l, i) => l.parent === null && list[list.length - 1 - i]!.mother)) {
    throw new FlaReadError('Mãe de camada que não está na página', r.pos);
  }
  return { layers, currentFrame, nextLayerNumber, nextFolderNumber, resynced: state.resynced, guides };
}

/** O fim da página: u32 com a contagem e, por guia, u32 de direção (0 horizontal, 1 vertical) e i32 de posição em twips. */
function readGuides(r: ArchiveReader): Guide[] {
  const count = r.u32();
  if (count > r.remaining / 8) throw new FlaReadError(`Contagem de guias ${count} não cabe na página`, r.pos - 4);
  const out: Guide[] = [];
  for (let i = 0; i < count; i++) {
    const direction = r.u32();
    if (direction > 1) throw new FlaReadError(`Direção de guia ${direction} desconhecida`, r.pos - 4);
    out.push({ direction: direction === 0 ? 'horizontal' : 'vertical', at: r.i32() / 20 });
  }
  return out;
}

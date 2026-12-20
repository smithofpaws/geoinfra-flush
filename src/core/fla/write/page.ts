// A stream `P`/`S` no sentido de gravar: o inverso de readPage. CPicPage → CPicLayer → CPicFrame.
import type { CustomEase, EaseCurve } from '../../document';
import type { FlaElement, FlaGeometry } from '../elements';
import type { FlaKeyframe, FlaLayer, FlaPage } from '../page';
import { type ArchiveWriter, FlaWriteError, ArchiveWriter as Writer } from './archiveWriter';
import { IDENTITY_FLA_MATRIX, writeBase, writeElement } from './elements';
import { flaGeometryOf, writeShapeData } from './shapeData';

/** O Shape Tween vai sem o `CPicMorphShape` (plano A do risco conhecido: o original refaz o morph?): trocar por false o grava como quadro comum e o aviso o lista. */
export const FLA_WRITES_SHAPE_TWEEN = true;
/** O Custom Ease do Classic Tween vai com as 6 curvas (plano A do risco 2); false o tira do arquivo e o aviso o lista (`customEase`). */
export const FLA_WRITES_CUSTOM_EASE = true;

const MAX_FRAMES = 0xffff;
const EMPTY_SHAPE: FlaGeometry = flaGeometryOf({ edges: [] });
const FACTORY_CURVE: EaseCurve = [[0, 0], [1 / 3, 1 / 3], [2 / 3, 2 / 3], [1, 1]];
const CURVE_NAMES = ['position', 'rotation', 'scale', 'color', 'filters', 'all'] as const;
/** Os 15 bytes que seguem o som no cabeçalho de um keyframe novo do original (iguais em todas as amostras sem tween especial e nos tweens). */
const FRAME_HEAD_REST = [0, 0, 1, 0, 0, 0, 0, 0, 0, 0xff, 0xff, 0xff, 0x3f, 0xff, 0xff];
/** `05 00 00 00 01 00 00 00`, o u16 sorteado do keyframe (0 serve) e 10 zeros: o bloco de 20 bytes que vem depois do rótulo. */
const FRAME_ID_BLOCK = [5, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

/**
 * Cada curva do Custom Ease: u32 número de âncoras e, por âncora, 6 doubles (alça de entrada, ponto, alça de saída). A curva ausente é a de fábrica (1/3 e 2/3).
 * `single` (Use one setting for all properties) vale a curva "all"; senão as cinco primeiras (readCustomEase).
 */
function writeCustomEase(w: ArchiveWriter, ease: CustomEase): void {
  for (const name of CURVE_NAMES) {
    const pts = ease.curves[name] ?? FACTORY_CURVE;
    if (pts.length < 4 || (pts.length - 1) % 3 !== 0) throw new FlaWriteError('Curva do Custom Ease com número de pontos que não é 3k + 1.');
    const anchors = (pts.length - 1) / 3 + 1;
    w.u32(anchors);
    for (let a = 0; a < anchors; a++) {
      const point = pts[3 * a]!;
      const inHandle = a > 0 ? pts[3 * a - 1]! : point;
      const outHandle = a < anchors - 1 ? pts[3 * a + 1]! : point;
      for (const v of [inHandle[0], inHandle[1], point[0], point[1], outHandle[0], outHandle[1]]) w.f64(v);
    }
  }
}

/** O Custom Ease cabe no que o arquivo grava (plano A do risco 2). */
const writesCustomEase = (k: FlaKeyframe): boolean => FLA_WRITES_CUSTOM_EASE && k.tween === 'classic' && k.tweenFields?.customEase != null;

/** Os campos finais do keyframe: de `1d` ao bloco de 20 bytes de Anchor e Custom Ease. */
function writeFrameTail(w: ArchiveWriter, k: FlaKeyframe): void {
  if (k.duration < 1 || k.duration > MAX_FRAMES || !Number.isInteger(k.duration)) throw new FlaWriteError(`Keyframe com duração ${k.duration} (o arquivo guarda de 1 a ${MAX_FRAMES}).`);
  const tween = k.tween === 'shape' && !FLA_WRITES_SHAPE_TWEEN ? 'none' : k.tween;
  const f = tween === 'classic' || tween === 'shape' ? k.tweenFields : null;
  const code = tween === 'classic' ? 1 : tween === 'shape' ? 2 : 0;
  // `26` sem tween, `40 | bits` no Classic Tween (Orient, Scale, Rotate diferente de None, Sync, Snap) e `46` no Shape Tween.
  const marks =
    code === 1 && f
      ? 0x40 | (f.orient ? 1 : 0) | (f.scale ? 2 : 0) | (f.rotate !== 'none' ? 4 : 0) | (f.sync ? 8 : 0) | (f.snap ? 16 : 0)
      : code === 1
        ? 0x5e
        : code === 2
          ? 0x46
          : 0x26;
  w.u8(0x1d);
  w.u16(k.duration);
  w.u8(code);
  w.u8(marks);
  w.i16(f && f.ease !== 0 ? -f.ease : 0);
  // O registro do som: a mídia e o que vem até o rótulo (o de fábrica quando o keyframe não o traz).
  const sound = k.soundRecord;
  w.u16(sound?.media ?? 0);
  if (sound) {
    w.u16(sound.points.length);
    for (const [at, left, right] of sound.points) {
      w.u32(at);
      w.u16(left);
      w.u16(right);
    }
    w.u16(sound.repeat);
    w.u8(sound.sync);
    w.u32(sound.in);
    w.u32(sound.out);
    w.u16(sound.tail);
  } else w.bytes(FRAME_HEAD_REST);
  w.cstring(k.label?.name ?? '');
  w.bytes(FRAME_ID_BLOCK);
  w.cstring(k.script);
  w.u32(f && f.rotate !== 'none' ? ['auto', 'cw', 'ccw'].indexOf(f.rotate) : 0);
  w.u32(f ? f.times : 0);
  w.u8(k.label?.type === 'comment' ? 1 : 0);
  // 11 bytes de zeros; no Shape Tween o 6º de trás para a frente (índice 5) é o Blend (1 Angular).
  const eleven = new Array<number>(11).fill(0);
  if (code === 2 && f?.blend === 'angular') eleven[5] = 1;
  w.bytes(eleven);
  w.cstring('');
  const custom = writesCustomEase(k) ? k.tweenFields!.customEase! : null;
  const block = new Array<number>(20).fill(0);
  block[0] = 1;
  // O Effect do som: o u32 dos bytes 4 a 7.
  const effect = k.soundRecord?.effect ?? 0;
  for (let i = 0; i < 4; i++) block[4 + i] = (effect >>> (8 * i)) & 0xff;
  block[8] = k.label?.type === 'anchor' ? 1 : 0;
  block[12] = custom ? (custom.single ? 1 : 0) : 1;
  block[16] = custom ? 1 : 0;
  w.bytes(block);
  if (custom) writeCustomEase(w, custom);
}

function writeKeyframe(w: ArchiveWriter, k: FlaKeyframe): void {
  if (k.elements === null) throw new FlaWriteError('Keyframe cujo conteúdo não foi lido não pode ser gravado.');
  const loose = k.elements.find((e): e is Extract<FlaElement, { kind: 'shape' }> => e.kind === 'shape');
  const children = k.elements.filter((e) => e.kind !== 'shape');
  w.newObject('CPicFrame');
  writeBase(w, 0, () => children.forEach((c) => writeElement(w, c)), null, 0);
  w.u8(0x06);
  w.matrix(loose?.matrix ?? IDENTITY_FLA_MATRIX);
  writeShapeData(w, loose?.data ?? EMPTY_SHAPE);
  writeFrameTail(w, k);
}

const DEFAULT_NAME = /^Layer \d+$/;

function writeLayerBody(w: ArchiveWriter, page: FlaPage, i: number, layerObject: (i: number) => void): void {
  const l: FlaLayer = page.layers[i]!;
  writeBase(w, 0, () => l.keyframes.forEach((k) => writeKeyframe(w, k)), null, 0);
  w.u8(0x0d);
  w.cstring(l.name);
  w.u8(l.current ? 1 : 0);
  w.u8(l.visible ? 0 : 1);
  w.u8(l.locked ? 1 : 0);
  w.bytes([0xff, 0xff, 0xff, 0xff]);
  w.color(l.color);
  w.u8(l.outline ? 1 : 0);
  w.bytes([0, 0, 0]);
  w.u32(l.height === 200 ? 2 : l.height === 300 ? 3 : 1);
  w.u8(l.typeCode);
  // A mãe (pasta, máscara ou guia) vai escrita inteira no lugar do campo na primeira vez que alguém a cita; depois é referência.
  if (l.parent === null) w.nullObject();
  else layerObject(l.parent);
  w.bytes(DEFAULT_NAME.test(l.name) ? [1, 1, 0] : [1, 0, 0]);
}

/**
 * O inverso de readPage: `01`, CPicPage, camadas de baixo para cima (a lista da página é a da Timeline ao contrário), keyframes com a forma solta e os elementos,
 * e o fim da página (próximo "Layer N", próximo "Folder N", quadro atual e guias em twips).
 */
export function writePage(page: FlaPage): Uint8Array {
  const w = new Writer();
  w.u8(0x01);
  w.newObject('CPicPage');
  const objects = new Map<number, number>();
  const open = new Set<number>();
  const layerObject = (i: number): void => {
    const seen = objects.get(i);
    if (seen !== undefined) {
      w.ref(seen);
      return;
    }
    if (open.has(i) || !page.layers[i]) throw new FlaWriteError('Camada que depende de si mesma ou de uma camada que não existe.');
    open.add(i);
    objects.set(i, w.newObject('CPicLayer'));
    writeLayerBody(w, page, i, layerObject);
    open.delete(i);
  };
  writeBase(w, 0, () => {
    for (let i = page.layers.length - 1; i >= 0; i--) layerObject(i);
  }, null, 0);
  w.u8(0x07);
  w.u16(page.nextLayerNumber);
  w.u16(page.nextFolderNumber);
  w.u32(page.currentFrame);
  w.u32(page.guides.length);
  for (const g of page.guides) {
    w.u32(g.direction === 'horizontal' ? 0 : 1);
    w.i32(Math.round(g.at * 20));
  }
  return w.finish();
}

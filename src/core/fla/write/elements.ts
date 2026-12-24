// Os elementos de um quadro no sentido de gravar: o inverso de readElement para grupo, Drawing Object e as instâncias de símbolo (CPicShape,
// CPicSymbol, CPicSprite, CPicButton). Os bytes que o leitor pula têm o valor de uma instância nova do original.
import type { FlaColorEffect, FlaElement, FlaMatrix, FlaTwips } from '../elements';
import { writeFilterList } from '../filterRecord';
import { PIC_VIDEO_CLASS } from '../recordVersions';
import { writeTextRecord } from '../textRecord';
import { type ArchiveWriter, FlaWriteError } from './archiveWriter';
import { writeShapeData } from './shapeData';

const NEVER = -0x80000000;
const fromHex = (hex: string): number[] => (hex.match(/../g) ?? []).map((h) => parseInt(h, 16));

/** Os 38 bytes finais de uma instância: zeros e dois `00 00 00 80` que são o ponto de transformação "nunca definido" da matriz 3D. */
const INSTANCE_TAIL = fromHex('0000000000000000000000000000000000000000000000000000008000000080000000000000');
/** O bloco de 20 bytes que abre o resto do Movie Clip e do Button: `05 00 00 00 01 00 00 00`, um u16 sorteado (0 serve) e 10 zeros. */
const INSTANCE_BLOCK = fromHex('0500000001000000000000000000000000000000');
/** O XML de componente que todo Movie Clip salvo traz (CString). */
const COMPONENT_XML = "<component metaDataFetched='true' schemaUrl='' schemaOperation='' sceneRootLabel='Scene 1' oldCopiedComponentPath='1'>\n</component>\n";
/** 22 bytes do Movie Clip depois do nome da instância; o byte 18 é 1 sem nome e 0 com nome (y-inst-mc, y-inst-loop). */
const spriteBlock = (named: boolean): number[] => [2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, named ? 0 : 1, 0, 0, 0];

/** O Color Effect de uma instância sem efeito: multiplicadores 256 (100%), somas 0, estilo None e a cor branca. */
export const NO_COLOR_EFFECT: FlaColorEffect = { style: 0, value: 0, tint: '#ffffff', mult: [256, 256, 256, 256], add: [0, 0, 0, 0] };

/** x, y da base: o ponto de transformação no palco em twips, ou "nunca definido". */
function writePoint(w: ArchiveWriter, point: FlaTwips | null): void {
  w.i32(point ? point[0] : NEVER);
  w.i32(point ? point[1] : NEVER);
}

/** O começo comum de todo objeto de página: versão, flags, filhos (terminados pelo nulo), ponto de transformação e flags2. */
export function writeBase(w: ArchiveWriter, flags: number, writeChildren: () => void, point: FlaTwips | null, flags2: number): void {
  w.u8(0x05);
  w.u8(flags);
  writeChildren();
  w.nullObject();
  writePoint(w, point);
  w.u16(flags2);
}

function writeColorEffect(w: ArchiveWriter, c: FlaColorEffect): void {
  const [ma, mr, mg, mb] = c.mult;
  const [aa, ar, ag, ab] = c.add;
  for (const v of [ma, aa, mr, ar, mg, ag, mb, ab]) w.i16(v);
  w.u8(c.style);
  w.u8(0);
  w.i16(c.value);
  w.color(c.tint);
}

type Instance = Extract<FlaElement, { kind: 'graphic' | 'movieClip' | 'button' }>;

/** Do `16` ao fim dos 38 bytes: o que as três classes de instância têm em comum. */
function writeSymbolPart(w: ArchiveWriter, el: Instance): void {
  w.u8(0x16);
  w.matrix(el.matrix);
  w.u16(el.loop.first);
  w.u16(el.loop.mode);
  w.u8(1);
  writeColorEffect(w, el.color);
  w.cstring('');
  w.u32(el.libraryItem);
  w.bytes([0, 0, 0]);
  writeFilterList(w, el.filters);
  w.u8(el.blend > 0 ? el.blend : 1);
  w.bytes([0, 0]);
  for (const f of [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]) w.f32(f); // matriz 3D identidade
  w.bytes(INSTANCE_TAIL);
}

const CLASS_OF = { graphic: 'CPicSymbol', movieClip: 'CPicSprite', button: 'CPicButton' } as const;

/** O objeto inteiro (marca de classe e corpo) de um elemento que mora na lista de filhos de um quadro ou de um grupo. */
export function writeElement(w: ArchiveWriter, el: FlaElement): void {
  switch (el.kind) {
    case 'group':
    case 'drawingObject': {
      w.newObject('CPicShape');
      writeBase(w, el.locked ? 4 : 0, () => el.children.forEach((c) => writeElement(w, c)), el.point, el.kind === 'drawingObject' ? 1 : 0);
      w.u8(0x06);
      w.matrix(el.matrix);
      writeShapeData(w, el.data);
      return;
    }
    case 'graphic':
    case 'movieClip':
    case 'button': {
      w.newObject(CLASS_OF[el.kind]);
      writeBase(w, el.locked ? 4 : 0, () => undefined, el.point, el.cacheAsBitmap ? 0x100 : 0);
      writeSymbolPart(w, el);
      if (el.kind === 'movieClip') {
        w.u8(0x08);
        w.bytes(INSTANCE_BLOCK);
        w.cstring('');
        w.cstring(el.name ?? '');
        w.bytes(spriteBlock(Boolean(el.name)));
        w.cstring(COMPONENT_XML);
      } else if (el.kind === 'button') {
        w.u8(0x0b);
        w.bytes(INSTANCE_BLOCK);
        w.cstring('');
        w.u8(el.tracking === 'menuItem' ? 1 : 0);
        w.cstring(el.name ?? '');
        w.bytes([0, 0, 0, 0]);
      }
      return;
    }
    case 'bitmap': {
      // CPicBitmap = a base (flags da trava, sem filhos, ponto, flags2 0), 02, a matriz absoluta, o `n` do bitmap e um 0.
      w.newObject('CPicBitmap');
      writeBase(w, el.locked ? 4 : 0, () => undefined, el.point, 0);
      w.u8(0x02);
      w.matrix(el.matrix);
      w.u16(el.media);
      w.u8(0);
      return;
    }
    case 'video': {
      // CPicVideoStream = a base, 04, a matriz absoluta, a caixa em twips (esquerda, direita, cima, baixo), um 0, uma CString vazia, o nome da instância, o u32 1 e o `n` da mídia.
      w.newObject(PIC_VIDEO_CLASS);
      writeBase(w, el.locked ? 4 : 0, () => undefined, el.point, 0);
      w.u8(0x04);
      w.matrix(el.matrix);
      for (const side of el.box) w.i32(side);
      w.u8(0);
      w.cstring('');
      w.cstring(el.name);
      w.u32(1);
      w.u16(el.media);
      return;
    }
    case 'text': {
      // CPicText = a base (flags da trava, sem filhos, ponto, flags2 0) e o registro do campo, com a matriz absoluta.
      w.newObject('CPicText');
      writeBase(w, el.locked ? 4 : 0, () => undefined, el.point, 0);
      writeTextRecord(w, el.record);
      return;
    }
    default:
      throw new FlaWriteError(`O elemento "${el.kind}" ainda não é gravado no .fla.`);
  }
}

/** A matriz identidade do quadro (a forma solta). */
export const IDENTITY_FLA_MATRIX: FlaMatrix = [1, 0, 0, 1, 0, 0];

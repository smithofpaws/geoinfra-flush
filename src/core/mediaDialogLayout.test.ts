import { describe, expect, it } from 'vitest';
import {
  BITMAP_PROPERTIES_LAYOUT,
  SOUND_PROPERTIES_LAYOUT,
  bitmapDialogParts,
  dialogOuterSize,
  mediaDialogProblems,
  soundDialogParts,
  type MeasuredMediaDialog,
  type MediaDialogLayout,
} from './mediaDialogLayout';

const inside = (layout: MediaDialogLayout<string>): string[] =>
  Object.entries(layout.parts).flatMap(([name, p]) => {
    const b = p.box;
    return b.x >= 0 && b.y >= 0 && b.x + b.w <= layout.client.w && b.y + b.h <= layout.client.h ? [] : [name];
  });

/** A janela medida igual à tabela, centrada numa vista de 1024 x 768, com as partes dadas. */
function measuredLike(layout: MediaDialogLayout<string>, names: readonly string[]): MeasuredMediaDialog {
  const size = dialogOuterSize(layout);
  const viewport = { w: 1024, h: 768 };
  const outer = { x: (viewport.w - size.w) / 2, y: (viewport.h - size.h) / 2, ...size };
  const client = { x: outer.x + layout.frame.side, y: outer.y + layout.frame.top, w: layout.client.w, h: layout.client.h };
  const parts = names.map((part) => {
    const b = (layout.parts as Record<string, { box: { x: number; y: number; w: number; h: number } }>)[part]!.box;
    return { part, box: { x: client.x + b.x, y: client.y + b.y, w: b.w, h: b.h }, overflowX: 0, overflowY: 0 };
  });
  return { viewport, outer, client, resizable: false, parts };
}

describe('tabela das janelas de mídia', () => {
  it('a Bitmap Properties inteira mede 570 x 324', () => {
    expect(dialogOuterSize(BITMAP_PROPERTIES_LAYOUT)).toEqual({ w: 570, h: 324 });
  });
  it('a Sound Properties inteira mede 455 x 371', () => {
    expect(dialogOuterSize(SOUND_PROPERTIES_LAYOUT)).toEqual({ w: 455, h: 371 });
  });
  it('nenhuma parte da Bitmap Properties sai da área cliente', () => {
    expect(inside(BITMAP_PROPERTIES_LAYOUT)).toEqual([]);
  });
  it('nenhuma parte da Sound Properties sai da área cliente', () => {
    expect(inside(SOUND_PROPERTIES_LAYOUT)).toEqual([]);
  });
  it('os seis botões da Bitmap Properties ficam em coluna, com a mesma largura e x', () => {
    const p = BITMAP_PROPERTIES_LAYOUT.parts;
    const boxes = [p.ok, p.cancel, p.update, p.import, p.test, p.advanced].map((b) => b.box);
    expect(new Set(boxes.map((b) => b.x)).size).toBe(1);
    expect(new Set(boxes.map((b) => b.w)).size).toBe(1);
    expect(boxes.map((b) => b.y)).toEqual([...boxes.map((b) => b.y)].sort((a, b) => a - b));
  });
  it('Lossless esconde o grupo Quality sem mover a linha de compressão', () => {
    const photo = bitmapDialogParts({ defaultLabel: '', qualityVisible: true, customEnabled: false, deblockingEnabled: false });
    const lossless = bitmapDialogParts({ defaultLabel: '', qualityVisible: false, customEnabled: false, deblockingEnabled: false });
    for (const p of ['qualityLabel', 'qualityDefault', 'qualityCustom', 'customQuality', 'customHint', 'deblocking'] as const) {
      expect(photo.has(p)).toBe(true);
      expect(lossless.has(p)).toBe(false);
    }
    expect(lossless.has('compression')).toBe(true);
    expect(lossless.has('line')).toBe(true);
  });
  it('cada compressão mostra os rótulos e as listas do lugar dela', () => {
    const none = { convert: 'hidden', sampleRate: false, adpcmBits: false, bitRate: false, mp3Quality: false, useImportedMp3: false } as const;
    const def = soundDialogParts(none);
    expect(def.has('sampleRate')).toBe(false);
    expect(def.has('convert')).toBe(false);
    const adpcm = soundDialogParts({ ...none, convert: 'enabled', sampleRate: true, adpcmBits: true });
    expect(adpcm.has('preprocessingLabel') && adpcm.has('convert') && adpcm.has('sampleRateLabel') && adpcm.has('adpcmBitsLabel') && adpcm.has('adpcmBits')).toBe(true);
    expect(adpcm.has('bitRate')).toBe(false);
    const mp3 = soundDialogParts({ ...none, convert: 'enabled', bitRate: true, mp3Quality: true, useImportedMp3: true });
    expect(mp3.has('bitRateLabel') && mp3.has('mp3QualityLabel') && mp3.has('useImportedMp3')).toBe(true);
    expect(mp3.has('sampleRate')).toBe(false);
  });
});

describe('conferência da janela medida', () => {
  const names = [...BITMAP_PROPERTIES_LAYOUT.always];
  it('aceita a janela medida igual à tabela', () => {
    expect(mediaDialogProblems(BITMAP_PROPERTIES_LAYOUT, measuredLike(BITMAP_PROPERTIES_LAYOUT, names))).toEqual([]);
    expect(mediaDialogProblems(SOUND_PROPERTIES_LAYOUT, measuredLike(SOUND_PROPERTIES_LAYOUT, [...SOUND_PROPERTIES_LAYOUT.always]))).toEqual([]);
  });
  it('aponta a parte fora da caixa da tabela', () => {
    const m = measuredLike(BITMAP_PROPERTIES_LAYOUT, names);
    const moved = { ...m, parts: m.parts.map((p) => (p.part === 'ok' ? { ...p, box: { ...p.box, x: p.box.x - 20 } } : p)) };
    expect(mediaDialogProblems(BITMAP_PROPERTIES_LAYOUT, moved).some((s) => s.includes('ok'))).toBe(true);
  });
  it('aponta o texto de botão cortado', () => {
    const m = measuredLike(BITMAP_PROPERTIES_LAYOUT, names);
    const cut = { ...m, parts: m.parts.map((p) => (p.part === 'import' ? { ...p, overflowX: 6 } : p)) };
    expect(mediaDialogProblems(BITMAP_PROPERTIES_LAYOUT, cut).some((s) => s.includes('import') && s.includes('transborda'))).toBe(true);
  });
  it('deixa o caminho de origem passar da caixa como no original', () => {
    const m = measuredLike(BITMAP_PROPERTIES_LAYOUT, names);
    const long = { ...m, parts: m.parts.map((p) => (p.part === 'source' ? { ...p, overflowY: 14 } : p)) };
    expect(mediaDialogProblems(BITMAP_PROPERTIES_LAYOUT, long)).toEqual([]);
  });
  it('aponta a janela que passa da vista', () => {
    const m = measuredLike(BITMAP_PROPERTIES_LAYOUT, names);
    const small = { ...m, viewport: { w: 500, h: 300 } };
    expect(mediaDialogProblems(BITMAP_PROPERTIES_LAYOUT, small).some((s) => s.includes('vista'))).toBe(true);
  });
  it('aponta a janela que se deixa redimensionar', () => {
    const m = measuredLike(BITMAP_PROPERTIES_LAYOUT, names);
    expect(mediaDialogProblems(BITMAP_PROPERTIES_LAYOUT, { ...m, resizable: true }).some((s) => s.includes('redimensionar'))).toBe(true);
  });
  it('aponta a parte de sempre que falta', () => {
    const m = measuredLike(BITMAP_PROPERTIES_LAYOUT, names);
    const missing = { ...m, parts: m.parts.filter((p) => p.part !== 'test') };
    expect(mediaDialogProblems(BITMAP_PROPERTIES_LAYOUT, missing).some((s) => s.includes('test'))).toBe(true);
  });
});

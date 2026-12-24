// O OK da Sound Properties, a compressão de fábrica e a troca da origem (Update e Import...).
import { describe, expect, it } from 'vitest';
import { createDocument, SOUND_OUT_END, type BitmapItem, type Doc, type SoundCompression, type SoundItem } from './document';
import { encodeSoundSteps } from './swfSound';
import { soundOutputOf } from './swfSoundPlan';
import { soundCompressionView } from './sound';
import { applySoundProperties, FACTORY_SOUND_COMPRESSION, soundCompressionOf, soundCompressionText, soundDialogControls, soundPropertiesForm, type SoundSource } from './soundProperties';

const wav = (over: Partial<SoundItem> = {}): SoundItem => ({ kind: 'sound', id: 'media-1', name: 'som.wav', rate: 3, bits: 16, stereo: true, sampleCount: 26450, samples: new Uint8Array(4), modified: 5, sourcePath: '.\\som.wav', ...over });
const mp3 = (id = 'media-3'): SoundItem => ({ ...wav({ name: 'musica.mp3', id }), mp3: new Uint8Array(16700) });
const bmp = (): BitmapItem => ({ kind: 'bitmap', id: 'media-2', name: 'a.png', width: 1, height: 1, compression: 'lossless', data: { format: 'lossless', hasAlpha: false, zlib: new Uint8Array(1) } });
const docWith = (...media: (SoundItem | BitmapItem)[]): Doc => ({ ...createDocument('d.nfl'), media });
const must = (r: ReturnType<typeof applySoundProperties>): Doc => {
  if (!('doc' in r)) throw new Error(JSON.stringify(r));
  return r.doc;
};
const soundOf = (d: Doc, id = 'media-1') => d.media!.find((m) => m.id === id) as SoundItem;
const adpcm: SoundCompression = { ...FACTORY_SOUND_COMPRESSION, kind: 'adpcm', rate: 1, adpcmBits: 3 };

describe('Sound Properties', () => {
  it('o MP3 importado abre com Use imported MP3 quality; o resto em Default', () => {
    expect(soundCompressionOf(wav())).toEqual(FACTORY_SOUND_COMPRESSION);
    expect(soundCompressionOf(wav()).kind).toBe('default');
    expect(soundCompressionOf(mp3())).toMatchObject({ kind: 'mp3', useImportedMp3: true });
    expect(soundDialogControls(mp3(), soundCompressionOf(mp3()))).toMatchObject({ convert: 'hidden', bitRate: false, mp3Quality: false, useImportedMp3: true });
    // Desmarcar o Use imported libera o Bit rate e a Quality (16 kbps: mono forçado).
    const off = { ...soundCompressionOf(mp3()), useImportedMp3: false };
    expect(soundDialogControls(mp3(), off)).toMatchObject({ convert: 'forced', bitRate: true, mp3Quality: true, useImportedMp3: true });
    expect(soundDialogControls(wav(), { ...off, kbps: 56 })).toMatchObject({ convert: 'enabled', useImportedMp3: false });
    // A linha do MP3 importado: 16 kbps, mono, o arquivo é o original (musica.mp3 do original: 2.1 kB, 12.5% de 16.7 kB).
    const slow = { ...mp3(), sampleCount: 46500, rate: 3 as const };
    expect(soundCompressionText(slow, soundCompressionOf(slow))).toMatch(/^16 kbps Mono: \d\.\d kB, \d+\.\d% of source$/);
    // O Default mostra o texto do documento.
    expect(soundCompressionText(wav(), FACTORY_SOUND_COMPRESSION)).toBe('Publish Settings apply: MP3, 16 kbps, Mono');
    expect(soundCompressionView(mp3())).toEqual({ compression: 'MP3', useImportedMp3: true });
  });

  it('applySoundProperties: nome pela regra da Library, compressão normalizada, Update/Import... mantêm nome e compressão', () => {
    const doc = docWith(wav(), mp3(), bmp());
    const form = soundPropertiesForm(soundOf(doc));
    // Nome: repetido (sem diferenciar caixa, também de bitmap), vazio; só outra caixa mantém.
    expect(applySoundProperties(doc, 'media-1', { ...form, name: 'MUSICA.mp3' })).toEqual({ refused: 'taken' });
    expect(applySoundProperties(doc, 'media-1', { ...form, name: 'a.png' })).toEqual({ refused: 'taken' });
    expect(applySoundProperties(doc, 'media-1', { ...form, name: '' })).toEqual({ refused: 'empty' });
    expect(soundOf(must(applySoundProperties(doc, 'media-1', { ...form, name: 'SOM.WAV', compression: adpcm }))).name).toBe('som.wav');
    // A compressão escolhida fica no item; a de fábrica do item tira a chave.
    const a = must(applySoundProperties(doc, 'media-1', { ...form, compression: adpcm }));
    expect(soundOf(a).compression).toEqual(adpcm);
    const back = soundOf(must(applySoundProperties(a, 'media-1', { ...soundPropertiesForm(soundOf(a)), compression: FACTORY_SOUND_COMPRESSION })));
    expect('compression' in back).toBe(false);
    // O MP3 importado na compressão que ele abre: nada de chave.
    const m = docWith(mp3('media-1'));
    expect(applySoundProperties(m, 'media-1', soundPropertiesForm(soundOf(m)))).toEqual({ doc: m });
    // Update/Import...: a origem nova entra (formato, onda, caminho e data), o nome e a compressão ficam.
    const source: SoundSource = { rate: 2, bits: 8, stereo: false, sampleCount: 100, samples: new Uint8Array(100), sourcePath: 'C:\\x\\novo.wav', modified: 99 };
    const u = soundOf(must(applySoundProperties(a, 'media-1', { ...soundPropertiesForm(soundOf(a)), source })));
    expect(u).toMatchObject({ name: 'som.wav', rate: 2, bits: 8, stereo: false, sampleCount: 100, sourcePath: 'C:\\x\\novo.wav', modified: 99, compression: adpcm });
    expect('mp3' in u).toBe(false);
    // Origem sem data: a de antes não fica.
    const { modified: _m, ...noDate } = source;
    expect('modified' in soundOf(must(applySoundProperties(a, 'media-1', { ...soundPropertiesForm(soundOf(a)), source: noDate })))).toBe(false);
  });

  it('applySoundProperties não muta e devolve o mesmo doc sem mudança', () => {
    const doc = docWith(wav(), bmp());
    const before = structuredClone(doc);
    const same = applySoundProperties(doc, 'media-1', soundPropertiesForm(soundOf(doc)));
    expect((same as { doc: Doc }).doc).toBe(doc);
    const changed = applySoundProperties(doc, 'media-1', { ...soundPropertiesForm(soundOf(doc)), compression: adpcm });
    expect(must(changed)).not.toBe(doc);
    expect(doc).toEqual(before);
  });
});

describe('a linha do MP3 contra o que o SWF leva', () => {
  it('a linha do MP3 fica até 8% abaixo do que o SWF leva quando o Bit rate cabe na taxa', () => {
    const item: SoundItem = { kind: 'sound', id: 'media-1', name: 'a.wav', rate: 3, bits: 16, stereo: true, sampleCount: 3 * 44100, samples: new Uint8Array(3 * 44100 * 4) };
    for (const kbps of [8, 16, 56, 128]) {
      const c: SoundCompression = { ...FACTORY_SOUND_COMPRESSION, kind: 'mp3', mono: false, kbps };
      const format = soundOutputOf(c, item)!.format;
      const steps = encodeSoundSteps({ item, from: 0, to: SOUND_OUT_END, format });
      let step = steps.next();
      while (!step.done) step = steps.next();
      // Sem os 2 bytes do SeekSamples.
      const written = step.value.body.reduce((n, p) => n + p.length, 0) - 2;
      const estimated = (kbps * 1000 * 3) / 8;
      expect(soundCompressionText(item, c)).toContain(`: ${(estimated / 1000).toFixed(1)} kB,`);
      expect(estimated, String(kbps)).toBeLessThanOrEqual(written);
      expect(estimated, String(kbps)).toBeGreaterThan(written * 0.92);
    }
  });
});

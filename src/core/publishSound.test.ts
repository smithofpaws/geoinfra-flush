import { describe, expect, it } from 'vitest';
import { FACTORY_PUBLISH_SOUND, flaSoundCodes, normalPublishSound, publishSoundFromFla, publishSoundText, readPublishSound, samePublishSound, type PublishSound, type PublishSoundUse } from './publishSound';
import { MP3_BIT_RATES } from './soundProperties';

const sound = (p: Partial<PublishSound>): PublishSound => ({ ...FACTORY_PUBLISH_SOUND, ...p });

describe('publishSound', () => {
  it('a forma normal é a que volta dos códigos', () => {
    const all: PublishSound[] = [sound({ kind: 'disable', mono: false, rate: 3 })];
    for (const mono of [true, false]) {
      for (const rate of [0, 1, 2, 3] as const) for (const kind of ['raw', 'speech', 'adpcm'] as const) all.push(sound({ kind, mono, rate, adpcmBits: 5, kbps: 64 }));
      for (const kbps of MP3_BIT_RATES) for (const mp3Quality of ['fast', 'medium', 'best'] as const) for (const use8k of [true, false]) all.push(sound({ kind: 'mp3', mono, kbps, mp3Quality, use8k, rate: 0 }));
    }
    for (const use of ['stream', 'event'] as PublishSoundUse[]) {
      for (const s of all) expect(publishSoundFromFla(use, flaSoundCodes(use, s)), `${use} ${JSON.stringify(s)}`).toEqual(normalPublishSound(use, s));
    }
  });

  it('a forma normal volta à fábrica o que a compressão não usa', () => {
    expect(samePublishSound(normalPublishSound('event', sound({ kind: 'mp3', use8k: true, rate: 3, adpcmBits: 2 })), FACTORY_PUBLISH_SOUND)).toBe(true);
    expect(normalPublishSound('stream', sound({ kind: 'mp3', kbps: 8, mono: false })).mono).toBe(true);
    expect(publishSoundText('stream', sound({ use8k: true }))).toBe('MP3, 16 kbps, 8kHz, Mono');
  });

  it('código fora da tabela volta à fábrica', () => {
    expect(publishSoundFromFla('event', { format: 99, compress: 3, use8k: false })).toEqual(FACTORY_PUBLISH_SOUND);
    expect(publishSoundFromFla('event', { format: 0, compress: 40, use8k: false })).toEqual(FACTORY_PUBLISH_SOUND);
  });

  it('valor inválido no arquivo diz o campo', () => {
    expect(readPublishSound('event', { kind: 'adpcm', rate: 9 })).toEqual({ error: expect.stringContaining('rate') });
    expect(readPublishSound('event', { kind: 'x' })).toEqual({ error: expect.stringContaining('kind') });
    expect(readPublishSound('event', {})).toEqual({ error: expect.stringContaining('kind') });
    expect(readPublishSound('event', 3)).toEqual({ error: expect.any(String) });
    expect(readPublishSound('event', { kind: 'raw', mono: false })).toEqual(sound({ kind: 'raw', mono: false }));
  });
});

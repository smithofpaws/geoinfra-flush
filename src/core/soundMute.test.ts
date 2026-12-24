import { describe, expect, it } from 'vitest';
import { createDocument } from './document';
import { keepSoundsMuted, setSoundsMuted } from './soundMute';

describe('Mute Sounds', () => {
  it('a chave some desligada e o mesmo documento volta sem mudança', () => {
    const doc = createDocument('a');
    expect(setSoundsMuted(doc, false)).toBe(doc);
    expect('soundsMuted' in setSoundsMuted(setSoundsMuted(doc, true), false)).toBe(false);
  });

  it('o Desfazer mantém o Mute de agora', () => {
    const doc = createDocument('a');
    expect(keepSoundsMuted(setSoundsMuted(doc, true), doc).soundsMuted).toBe(true);
    expect(keepSoundsMuted(doc, setSoundsMuted(doc, true)).soundsMuted).toBeUndefined();
  });
});

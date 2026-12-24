import { describe, expect, it } from 'vitest';
import { heardAt, SOUND_STALL_MS, startSoundClock, trackSoundClock } from './soundClock';

// Saída com 100 ms de atraso: o instante t do contexto se ouve em 1000 + t*1000 + 100.
const stamp = (t: number) => ({ contextTime: t, performanceTime: 1100 + t * 1000 });

describe('a imagem segue o som ouvido', () => {
  it('o instante ouvido vem da leitura de saída', () => {
    let c = startSoundClock(stamp(1), 2100);
    c = trackSoundClock(c, stamp(1.5), 2600);
    expect(heardAt(c, 1.5)).toBe(2600);
  });

  it('espera o primeiro som', () => {
    let c = startSoundClock({ contextTime: 0, performanceTime: 1000 }, 1000);
    c = trackSoundClock(c, { contextTime: 0, performanceTime: 1200 }, 1200);
    expect(1200 - heardAt(c, 0)).toBe(0);
    c = trackSoundClock(c, stamp(0.2), 1400);
    expect(heardAt(c, 0)).toBe(1100);
  });

  it('não anda para trás', () => {
    const c = startSoundClock(stamp(1), 2100);
    const later = trackSoundClock(c, { contextTime: 1.01, performanceTime: 2400 }, 2116);
    expect(2116 - later.offset).toBeGreaterThanOrEqual(2100 - c.offset);
  });

  it('a saída que parou não trava a imagem', () => {
    let c = startSoundClock(stamp(1), 2100);
    c = trackSoundClock(c, stamp(1), 2100 + SOUND_STALL_MS - 1);
    const held = 2100 + SOUND_STALL_MS - 1 - c.offset;
    expect(held).toBe(2100 - 1100);
    c = trackSoundClock(c, stamp(1), 2100 + SOUND_STALL_MS + 100);
    expect(2100 + SOUND_STALL_MS + 100 - c.offset).toBe(held + 101);
  });
});

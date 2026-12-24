import { describe, expect, it } from 'vitest';
import { FACTORY_FRAME_SOUND, SOUND_LOOP, type FrameSound, type SoundItem } from './document';
import {
  canZoomEnvelope,
  dragEnvelopeEdge,
  dragEnvelopePoint,
  envelopeContentEnd,
  envelopeEdit,
  envelopeScrollbar,
  envelopeTicks,
  envelopeWave,
  hitEnvelopeRuler,
  openEnvelope,
  pressEnvelopeLane,
  scrollEnvelope,
  scrollFromBar,
  wholeEnvelope,
  zoomEnvelope,
  type EnvelopeDraft,
} from './envelopeWindow';

const F = 32768;
/** 2 s mono a 22 kHz (88200 posições), metade positiva e metade negativa. */
const sound = (stereo = false): SoundItem => {
  const samples = new Int16Array(44100 * (stereo ? 2 : 1));
  samples.forEach((_, i) => (samples[i] = i < samples.length / 2 ? 16384 : -16384));
  return { kind: 'sound', id: 's', name: 's', rate: 2, bits: 16, stereo, sampleCount: 44100, samples: new Uint8Array(samples.buffer) };
};
const frameSound = (over: Partial<FrameSound> = {}): FrameSound => ({ ...FACTORY_FRAME_SOUND, mediaId: 's', envelope: [{ at: 0, left: F, right: F }], ...over });
const open = (over: Partial<FrameSound> = {}) => openEnvelope(frameSound(over), sound(), 'seconds');
const press = (d: EnvelopeDraft, x: number, y = 50) => pressEnvelopeLane(d, open().view, 'left', x, y);

describe('a janela do envelope', () => {
  it('abre com o Out preso ao som, no zoom gravado ou no de 1 s', () => {
    expect(open()).toEqual({ draft: { effect: 'none', points: [{ at: 0, left: F, right: F }], in: 0, out: 88200 }, view: { zoom: 2, scroll: 0, unit: 'seconds' } });
    expect(open({ tail: 5 }).view.zoom).toBe(5);
  });

  it('o nono ponto não entra', () => {
    let d = open().draft;
    for (let i = 1; i < 8; i++) d = press(d, i * 40).draft;
    expect(d.points).toHaveLength(8);
    expect(press(d, 400)).toEqual({ draft: d, index: null });
  });

  it('o ponto puxado para fora volta se o ponteiro volta antes de soltar', () => {
    const { draft: d, index } = press(open().draft, 100);
    const v = open().view;
    expect(dragEnvelopePoint(d, v, 'left', index!, 100, -21).points).toHaveLength(1);
    expect(dragEnvelopePoint(d, v, 'left', index!, 100, 131).points).toHaveLength(1);
    expect(dragEnvelopePoint(d, v, 'left', index!, 458, 50).points).toHaveLength(1);
    expect(dragEnvelopePoint(d, v, 'left', index!, -100, 50).points).toHaveLength(2);
    expect(dragEnvelopePoint(d, v, 'left', index!, 100, -20).points[1]!.left).toBe(F);
  });

  it('no fim da rolagem de um Loop o ponto não passa de 32 bits', () => {
    const { draft, view } = open();
    const long = { ...draft, in: 1000, out: 441000 };
    const limit = envelopeContentEnd(long, SOUND_LOOP, 441000);
    const end = scrollEnvelope(view, 1e12, limit);
    const made = pressEnvelopeLane(long, end, 'left', 438, 50);
    expect(made.draft.points[made.index!]!.at + long.in).toBe(0xffffffff);
    const dragged = dragEnvelopePoint(made.draft, end, 'left', made.index!, 438, 80);
    expect(dragged.points[made.index!]!.at + long.in).toBe(0xffffffff);
    // O In sobe depois e o duplo clique na régua soma os dois.
    const whole = wholeEnvelope({ ...dragged, in: 2000 }, 441000);
    expect(whole.points.at(-1)!.at).toBe(0xffffffff);
  });

  it('o único ponto não sai', () => {
    const d = open().draft;
    expect(dragEnvelopePoint(d, open().view, 'left', 0, 0, -60).points).toEqual([{ at: 0, left: F, right: F }]);
  });

  it('In e Out nunca se cruzam', () => {
    const { draft, view } = open();
    expect(dragEnvelopeEdge(draft, view, 'in', 5000, 88200).in).toBe(88200 - 4 * 100);
    expect(dragEnvelopeEdge(draft, view, 'out', -5000, 88200).out).toBe(500);
    expect(dragEnvelopeEdge(dragEnvelopeEdge(draft, view, 'out', -100, 88200), view, 'out', 1000, 88200).out).toBe(88200);
    expect(hitEnvelopeRuler(draft, view, 3)).toBe('in');
    expect(hitEnvelopeRuler(draft, view, 50)).toBeNull();
    expect(hitEnvelopeRuler({ ...draft, out: 0 }, view, 1)).toBe('out');
  });

  it('mover In não muda o Effect; mover um ponto muda para Custom', () => {
    const { draft, view } = open({ effect: 'left', envelope: [{ at: 0, left: F, right: 0 }] });
    expect(dragEnvelopeEdge(draft, view, 'in', 30, 88200).effect).toBe('left');
    expect(pressEnvelopeLane(draft, view, 'left', 0, 0)).toEqual({ draft, index: 0 });
    expect(dragEnvelopePoint(draft, view, 'left', 0, 0, 0)).toBe(draft);
    expect(dragEnvelopePoint(draft, view, 'left', 0, 10, 20).effect).toBe('custom');
  });

  it('o duplo clique devolve o som inteiro', () => {
    const { draft } = open({ effect: 'custom', in: 1000, out: 5000, envelope: [{ at: 20, left: 1, right: 2 }] });
    expect(wholeEnvelope(draft, 88200)).toEqual({ effect: 'custom', points: [{ at: 1020, left: 1, right: 2 }], in: 0, out: 88200 });
    expect(wholeEnvelope({ ...draft, effect: 'fadeIn' }, 88200).points.at(-1)!.at).toBe(22050);
  });

  it('o OK leva pontos, In, Out e o nível do zoom', () => {
    const { draft, view } = open();
    expect(envelopeEdit(draft, { ...view, zoom: 4 })).toEqual({ kind: 'envelope', points: draft.points, in: 0, out: 88200, zoom: 4 });
  });

  it('o zoom para nos extremos e mantém a borda esquerda', () => {
    const v = { zoom: 2, scroll: 300, unit: 'seconds' as const };
    expect(zoomEnvelope(v, -1, 1_000_000)).toEqual({ zoom: 3, scroll: Math.floor(30000 / 201), unit: 'seconds' });
    expect(zoomEnvelope(v, 1, 1_000_000).scroll).toBe(600);
    expect(canZoomEnvelope({ ...v, zoom: 0 }, 1)).toBe(false);
    expect(canZoomEnvelope({ ...v, zoom: 8 }, -1)).toBe(false);
  });

  it('rola até o fim das repetições, também num Loop enorme', () => {
    const { draft, view } = open();
    expect(envelopeContentEnd(draft, 3, 88200)).toBe(264600);
    const loop = envelopeContentEnd(draft, SOUND_LOOP, 88200);
    expect(scrollEnvelope(view, 1e12, 88200).scroll).toBe(882 - 438);
    const end = scrollEnvelope(view, 1e12, loop);
    const bar = envelopeScrollbar(end, loop);
    expect(bar.width).toBe(10_000_000);
    expect(bar.left).toBe(10_000_000 - 438);
    expect(scrollFromBar(end, bar.left, loop)).toBe(end.scroll);
  });

  it('a régua numera só as marcas maiores', () => {
    const ticks = envelopeTicks(open().view, 24);
    expect(ticks.filter((t) => t.label).map((t) => t.label)).toEqual(['0.5', '1.0']);
    expect(ticks).toHaveLength(10);
  });

  it('em Seconds, número a menos de 1 s um do outro leva sempre uma casa', () => {
    const labels = (zoom: number, unit: 'seconds' | 'frames') =>
      envelopeTicks({ zoom, scroll: 0, unit }, 24).flatMap((t) => (t.label ? [t.label] : []));
    // 0,25 sai '0.2', como no original.
    expect(labels(0, 'seconds')).toEqual(['0.2']);
    expect(labels(3, 'seconds')).toEqual(['0.5', '1.0', '1.5', '2.0']);
    // De 1 s em diante e em Frames, inteiro.
    expect(labels(4, 'seconds')).toEqual(['1', '2', '3', '4', '5']);
    expect(labels(2, 'frames')).toEqual(['5', '10', '15', '20']);
  });

  it('as repetições aparecem depois do Out', () => {
    const { draft, view } = open({ out: 22050 });
    const { lanes, seams } = envelopeWave(sound(), draft, 3, view);
    expect(lanes[0][0]).toMatchObject({ max: 0.5, repeated: false });
    expect(lanes[0][221]!.repeated).toBe(true);
    expect(seams).toEqual([220.5, 441].slice(0, seams.length));
    expect(seams).toHaveLength(1);
    expect(envelopeWave(sound(), draft, 1, view).lanes[0][221]).toBeNull();
  });

  it('som mono mostra duas ondas iguais', () => {
    const { draft, view } = open();
    const mono = envelopeWave(sound(), draft, 1, view);
    expect(mono.lanes[1]).toBe(mono.lanes[0]);
    const stereo = envelopeWave(sound(true), draft, 1, view);
    expect(stereo.lanes[1]).not.toBe(stereo.lanes[0]);
  });

  it('Loop de um trecho curto custa 438 colunas', () => {
    const { draft, view } = open({ out: 500 });
    const far = { ...view, zoom: 8 };
    const { lanes, seams } = envelopeWave(sound(), draft, SOUND_LOOP, far);
    expect(lanes[0]).toHaveLength(438);
    expect(lanes[0][400]).toEqual({ min: 0, max: 0.5, repeated: true });
    expect(seams.length).toBeLessThanOrEqual(438);
  });
});

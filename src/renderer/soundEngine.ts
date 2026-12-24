// O Web Audio da interface: um contexto só, e a saída mantida igual à lista de cues que o core dá. Aqui não se decide que som toca.
import { SOUND_RATE_HZ, soundCuePcm } from '../core/sound';
import type { OutputStamp } from '../core/soundClock';
import { cueSegments, cueUntil, type SoundCue } from '../core/soundPlay';

const CONTEXT_HZ = 44100;
/** Folga entre pedir um som e ele começar. */
export const SOUND_LEAD = 0.05;
/** Os nós são criados só para os próximos segundos. */
export const SOUND_AHEAD = 2;
/** Parado há este tanto, o contexto é suspenso. */
export const SOUND_IDLE_MS = 5000;
const PUMP_MS = 250;

export type SoundChannel = 'stage' | 'library' | 'envelope';

export interface SoundEngine {
  /** Garante o contexto andando; devolve o instante mais próximo em que um som novo pode começar, na amostra. */
  start(): number;
  /** Agora, no relógio do contexto. */
  now(): number;
  stamp(): OutputStamp | null;
  /** Deixa o Web Audio igual à lista do canal. Idempotente; compara por id. */
  apply(channel: SoundChannel, cues: readonly SoundCue[]): void;
  /** A soma que vai à saída (para gravá-la); o contexto deixa de ser suspenso. null sem saída de áudio. */
  tap(): { readonly context: AudioContext; readonly node: AudioNode } | null;
  dispose(): void;
}

interface Voice {
  readonly node: AudioBufferSourceNode;
  /** O fim do trecho, sem o corte. */
  readonly end: number;
}

interface Playing {
  cue: SoundCue;
  voices: Voice[];
  /** O começo do primeiro trecho que ainda não tem nó. */
  next: number;
}

const onGrid = (t: number): number => Math.round(t * CONTEXT_HZ) / CONTEXT_HZ;

export function createSoundEngine(open: () => AudioContext = () => new AudioContext({ sampleRate: CONTEXT_HZ })): SoundEngine {
  let context: AudioContext | null = null;
  let output: GainNode | null = null;
  let failed = false;
  let timer: ReturnType<typeof setInterval> | null = null;
  let idleSince = 0;
  let awake = false;
  const channels: Record<SoundChannel, Map<number, Playing>> = { stage: new Map(), library: new Map(), envelope: new Map() };

  const ensure = (): AudioContext | null => {
    if (!context && !failed) {
      try {
        context = open();
        output = context.createGain();
        output.connect(context.destination);
      } catch {
        // Sem saída de áudio: tudo vira nada, sem erro na tela.
        context = null;
        failed = true;
      }
    }
    return context;
  };

  const resume = (ctx: AudioContext): void => {
    idleSince = 0;
    if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
  };

  const stopVoice = (v: Voice, at: number): void => {
    try {
      v.node.stop(at);
    } catch {
      // Um nó já encerrado não se para de novo.
    }
  };

  /** Cria os nós dos trechos do cue que começam antes de `before`. */
  const feed = (ctx: AudioContext, p: Playing, before: number): void => {
    const { cue } = p;
    const rate = SOUND_RATE_HZ[cue.item.rate];
    const now = ctx.currentTime;
    const { cut: _cut, ...whole } = cue;
    for (const seg of cueSegments(whole, p.next, before)) {
      if (seg.at >= cueUntil(cue)) break;
      const end = seg.at + seg.count / rate;
      p.next = seg.at + seg.count / rate - 1e-6;
      if (end <= now) continue;
      try {
        // Uma amostra a mais no fim: a interpolação da emenda precisa da seguinte.
        const pcm = soundCuePcm(cue.item, cue.shape, seg.start, seg.count + 1);
        const buffer = ctx.createBuffer(pcm.length, seg.count + 1, rate);
        pcm.forEach((data, ch) => buffer.getChannelData(ch).set(data));
        const node = ctx.createBufferSource();
        node.buffer = buffer;
        node.connect(output!);
        const late = Math.max(0, now - seg.at);
        node.start(onGrid(Math.max(seg.at, now)), late);
        node.stop(onGrid(Math.min(end, cueUntil(cue))));
        node.onended = () => {
          node.disconnect();
          p.voices = p.voices.filter((v) => v.node !== node);
        };
        p.voices.push({ node, end });
      } catch {
        // Um trecho que a saída recusa fica mudo.
      }
    }
  };

  const pump = (): void => {
    const ctx = context;
    if (!ctx) return;
    const now = ctx.currentTime;
    let busy = false;
    for (const channel of Object.values(channels)) {
      for (const p of channel.values()) {
        if (cueUntil(p.cue) <= now) continue;
        busy = true;
        if (p.cue.at < now + SOUND_AHEAD) feed(ctx, p, now + SOUND_AHEAD);
      }
    }
    if (busy || awake) {
      idleSince = 0;
      return;
    }
    idleSince ||= Date.now();
    if (Date.now() - idleSince >= SOUND_IDLE_MS && ctx.state === 'running') {
      void ctx.suspend().catch(() => undefined);
      clearInterval(timer!);
      timer = null;
    }
  };

  const tick = (): void => {
    timer ??= setInterval(pump, PUMP_MS);
  };

  return {
    start() {
      const ctx = ensure();
      if (!ctx) return 0;
      resume(ctx);
      tick();
      return Math.ceil((ctx.currentTime + SOUND_LEAD) * CONTEXT_HZ) / CONTEXT_HZ;
    },
    now: () => context?.currentTime ?? 0,
    stamp() {
      if (!context) return null;
      const s = context.getOutputTimestamp();
      // Antes da primeira amostra ouvida a leitura vem zerada.
      return { contextTime: s.contextTime ?? 0, performanceTime: s.performanceTime || performance.now() };
    },
    apply(channel, cues) {
      const map = channels[channel];
      if (cues.length === 0 && map.size === 0) return;
      const ctx = ensure();
      if (!ctx) return;
      const keep = new Set(cues.map((c) => c.id));
      for (const [id, p] of map) {
        if (keep.has(id)) continue;
        for (const v of p.voices) stopVoice(v, ctx.currentTime);
        map.delete(id);
      }
      for (const cue of cues) {
        const p = map.get(cue.id);
        if (!p) map.set(cue.id, { cue, voices: [], next: -Infinity });
        else if (p.cue !== cue) {
          const moved = cueUntil(p.cue) !== cueUntil(cue);
          p.cue = cue;
          // O corte que um Stop marcou, ou que a parada desfez.
          if (moved) for (const v of p.voices) stopVoice(v, onGrid(Math.min(v.end, cueUntil(cue))));
        }
      }
      if (cues.length > 0) resume(ctx);
      tick();
      pump();
    },
    tap() {
      const ctx = ensure();
      if (!ctx) return null;
      awake = true;
      resume(ctx);
      return { context: ctx, node: output! };
    },
    dispose() {
      if (timer) clearInterval(timer);
      timer = null;
      for (const channel of Object.values(channels)) channel.clear();
      void context?.close().catch(() => undefined);
      context = null;
      output = null;
    },
  };
}

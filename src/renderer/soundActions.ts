// A fiação do som com o App: a reprodução, o arraste da régua, o Mute Sounds, o Esc, fechar o documento, os Buttons e o preview da Library
// chamam o core (core/soundPlay.ts) e o resultado vai ao motor. Nenhum som é decidido aqui.
import { createContext, useEffect, useRef, useState } from 'react';
import { buttonSymbolAt, type ButtonPassage, type ButtonTarget } from '../core/button';
import type { Doc, FrameSound, SoundItem, Timeline } from '../core/document';
import { heardAt, startSoundClock, trackSoundClock, type SoundClock } from '../core/soundClock';
import {
  buttonSounds,
  cueUntil,
  haltPlaybackSounds,
  envelopeSound,
  passKind,
  passSeconds,
  previewSound,
  resumePass,
  schedulePass,
  SCRUB_REPEAT_FRAMES,
  scrubPieces,
  settle,
  silence,
  SILENT,
  type Sounding,
  type SoundSource,
} from '../core/soundPlay';
import { soundSeconds } from '../core/sound';
import type { PanelId } from '../core/workspaceLayout';
import { createSoundEngine, SOUND_AHEAD, SOUND_LEAD, type SoundChannel, type SoundEngine } from './soundEngine';
import { installSoundProbe } from './soundProbe';

/** O relógio que o laço da reprodução lê: o instante (ms de performance.now) do quadro de partida, refeito a cada quadro. */
export interface PlaybackClock {
  startedAt(): number;
}

export interface SoundPreview {
  readonly playing: { readonly panel: PanelId; readonly itemId: string } | null;
  /** O ▶ e o ■: toca o item, ou o para se é ele que toca. */
  toggle(panel: PanelId, item: SoundItem): void;
  /** O item que o painel mostra agora: outro item para o que ele tocava. */
  shown(panel: PanelId, itemId: string | null): void;
}

export const SoundPreviewContext = createContext<SoundPreview>({ playing: null, toggle: () => {}, shown: () => {} });

export interface SoundActions {
  /** Enter: null = a passada não toca som ou está muda (a reprodução segue pelo performance.now). */
  begin(pass: { from: number; loop: boolean; fps: number; timelines: readonly Timeline[] }): PlaybackClock | null;
  /** A reprodução parou: cala os Streams. */
  halt(): void;
  /** Fim natural: o Stream do último quadro acaba sozinho. */
  end(): void;
  /** Esc: cala tudo, também a Library. */
  escape(): void;
  closeDocument(owner: number): void;
  setMuted(on: boolean): void;
  scrubEnter(frame: number): void;
  scrubHold(held: { frame: number; shift: boolean } | null): void;
  buttonPassage(target: ButtonTarget, passage: ButtonPassage): void;
  preview: SoundPreview;
  /** O Play e o Stop da janela do envelope; Play de novo recomeça. */
  playEnvelope(item: SoundItem, sound: Pick<FrameSound, 'in' | 'out' | 'envelope' | 'repeat'>): void;
  stopEnvelope(): void;
}

interface Args {
  /** O documento da frente. */
  owner: () => number;
  /** A vista que está na tela (a timeline 0 é a da cena ou a do símbolo editado) e o quadro do cursor. */
  view: () => { readonly doc: Doc; readonly frame: number };
  /** O documento real: a mídia, o fps e o Mute Sounds. */
  realDoc: () => Doc;
}

interface Pass {
  readonly src: SoundSource;
  readonly from: number;
  readonly loop: boolean;
  /** O performance.now do quadro de partida. */
  startedMs: number;
  /** O instante (s do contexto) da volta que ainda não foi marcada; null = sem Loop Playback ou sem som marcado. */
  next: number | null;
  clock: SoundClock | null;
}

const PUMP_MS = 250;

export function useSounds(args: Args): SoundActions {
  const latest = useRef(args);
  latest.current = args;
  const engineRef = useRef<SoundEngine | null>(null);
  const engine = (): SoundEngine => (engineRef.current ??= createSoundEngine());
  const sounding = useRef<Record<SoundChannel, Sounding>>({ stage: SILENT, library: SILENT, envelope: SILENT });
  const pass = useRef<Pass | null>(null);
  const loopTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const shiftTimer = useRef<{ frame: number; id: ReturnType<typeof setInterval> } | null>(null);
  const previewTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [playing, setPlaying] = useState<SoundPreview['playing']>(null);
  const playingRef = useRef<SoundPreview['playing']>(null);

  const put = (channel: SoundChannel, next: Sounding): void => {
    if (next === sounding.current[channel]) return;
    sounding.current[channel] = next;
    engine().apply(channel, next.cues);
  };
  const settled = (): Sounding => settle(sounding.current.stage, engine().now());
  const muted = (): boolean => !!latest.current.realDoc().soundsMuted;

  const stopLoopTimer = (): void => {
    if (loopTimer.current) clearInterval(loopTimer.current);
    loopTimer.current = null;
  };

  /** Marca as voltas do Loop Playback que começam dentro do alcance do motor. */
  const extendLoop = (): void => {
    const p = pass.current;
    if (!p || p.next === null || muted()) return;
    let next: Sounding = settled();
    while (p.next < engine().now() + SOUND_AHEAD) {
      next = schedulePass(next, p.src, { from: 0, origin: p.next });
      p.next += passSeconds(p.src, 0);
    }
    put('stage', next);
  };

  /** Marca a passada que está em `at` (s do contexto), com o quadro de partida ouvido em `origin`; `resume` = entrando no meio dela. */
  const schedule = (p: Pass, origin: number, at: number | null): void => {
    let from = p.from;
    let start = origin;
    if (at !== null && p.loop) {
      const first = passSeconds(p.src, p.from);
      const full = passSeconds(p.src, 0);
      const past = at - origin - first;
      if (past >= 0) {
        from = 0;
        start = origin + first + Math.floor(past / full) * full;
      }
    }
    const next = at === null ? schedulePass(settled(), p.src, { from, origin: start }) : resumePass(settled(), p.src, { from, origin: start }, at);
    put('stage', next);
    if (p.loop) {
      p.next = start + passSeconds(p.src, from);
      stopLoopTimer();
      loopTimer.current = setInterval(extendLoop, PUMP_MS);
      extendLoop();
    }
  };

  const begin: SoundActions['begin'] = ({ from, loop, fps, timelines }) => {
    stopLoopTimer();
    const real = latest.current.realDoc();
    const src: SoundSource = { timelines, media: real.media ?? [], fps, owner: latest.current.owner() };
    const p: Pass = { src, from, loop, startedMs: performance.now(), next: null, clock: null };
    pass.current = p;
    if (muted()) return null;
    const kind = passKind(settled(), src, from, loop);
    if (kind === 'none') return null;
    const origin = engine().start();
    if (!engine().stamp()) return null;
    if (kind === 'stops') {
      schedule(p, origin, null);
      return null;
    }
    const perf = performance.now();
    // Sem leitura de saída ainda: a leitura que vier corrige, e até lá a imagem espera.
    p.clock = startSoundClock({ contextTime: engine().now(), performanceTime: perf }, perf);
    p.startedMs = heardAt(p.clock, origin);
    schedule(p, origin, null);
    return {
      startedAt: () => {
        const stamp = engine().stamp();
        const now = engine().now();
        // Mudo, ou sem nada soando nem marcado: a imagem segue o performance.now de onde está.
        if (!p.clock || !stamp || !sounding.current.stage.cues.some((c) => cueUntil(c) > now)) {
          p.clock = null;
          return p.startedMs;
        }
        p.clock = trackSoundClock(p.clock, stamp, performance.now());
        p.startedMs = heardAt(p.clock, origin);
        return p.startedMs;
      },
    };
  };

  const forgetPass = (): void => {
    pass.current = null;
    stopLoopTimer();
  };

  const stopShift = (): void => {
    if (shiftTimer.current) clearInterval(shiftTimer.current.id);
    shiftTimer.current = null;
  };

  const showPlaying = (next: SoundPreview['playing']): void => {
    if (previewTimer.current) clearTimeout(previewTimer.current);
    previewTimer.current = null;
    playingRef.current = next;
    setPlaying(next);
  };
  const stopPreview = (): void => {
    put('library', silence(sounding.current.library));
    showPlaying(null);
  };

  const stopEnvelope = (): void => put('envelope', silence(sounding.current.envelope));

  const scrubEnter = (frame: number): void => {
    if (muted()) return;
    const real = latest.current.realDoc();
    const src: SoundSource = { timelines: [latest.current.view().doc.timelines[0]!], media: real.media ?? [], fps: real.frameRate, owner: latest.current.owner() };
    if (scrubPieces(SILENT, src, frame, 0) === SILENT) return;
    const at = engine().start();
    put('stage', scrubPieces(settled(), src, frame, at));
  };

  useEffect(() => {
    installSoundProbe(engine);
    return () => {
      stopLoopTimer();
      stopShift();
      if (previewTimer.current) clearTimeout(previewTimer.current);
      engineRef.current?.dispose();
      engineRef.current = null;
      sounding.current = { stage: SILENT, library: SILENT, envelope: SILENT };
    };
  }, []);

  return {
    begin,
    halt() {
      forgetPass();
      if (sounding.current.stage.cues.length) put('stage', haltPlaybackSounds(sounding.current.stage, engine().now()));
    },
    end: forgetPass,
    escape() {
      stopShift();
      put('stage', silence(sounding.current.stage));
      stopPreview();
      stopEnvelope();
    },
    closeDocument(owner) {
      if (pass.current?.src.owner === owner) forgetPass();
      put('stage', silence(sounding.current.stage, owner));
      put('envelope', silence(sounding.current.envelope, owner));
      if (playingRef.current && sounding.current.library.cues.some((c) => c.owner === owner)) stopPreview();
    },
    setMuted(on) {
      const p = pass.current;
      if (on) {
        stopLoopTimer();
        if (p) p.clock = null;
        stopShift();
        put('stage', silence(sounding.current.stage));
        return;
      }
      // Desligar tocando: o Stream volta no ponto do quadro e a reprodução segue no relógio em que estava.
      if (!p) return;
      const elapsed = (performance.now() - p.startedMs) / 1000;
      const at = engine().start();
      if (engine().stamp()) schedule(p, at - SOUND_LEAD - elapsed, at);
    },
    stopEnvelope,
    playEnvelope(item, sound) {
      const at = engine().start();
      put('envelope', envelopeSound(silence(sounding.current.envelope), latest.current.owner(), item, sound, at));
    },
    scrubEnter,
    scrubHold(held) {
      if (!held?.shift) return stopShift();
      if (shiftTimer.current?.frame === held.frame) return;
      stopShift();
      const fps = latest.current.realDoc().frameRate;
      shiftTimer.current = { frame: held.frame, id: setInterval(() => scrubEnter(held.frame), (SCRUB_REPEAT_FRAMES * 1000) / fps) };
    },
    buttonPassage(target, passage) {
      if (muted()) return;
      const real = latest.current.realDoc();
      const { doc, frame } = latest.current.view();
      const symbol = buttonSymbolAt(doc, frame, target);
      if (!symbol) return;
      const src = { media: real.media ?? [], fps: real.frameRate, owner: latest.current.owner() };
      // Um Stop só faz algo com o que já soa.
      if (!sounding.current.stage.cues.length && buttonSounds(SILENT, src, symbol, passage, 0) === SILENT) return;
      const at = engine().start();
      put('stage', buttonSounds(settled(), src, symbol, passage, at));
    },
    preview: {
      playing,
      toggle(panel, item) {
        const now = playingRef.current;
        if (now?.panel === panel && now.itemId === item.id) return stopPreview();
        const at = engine().start();
        put('library', previewSound(silence(sounding.current.library), latest.current.owner(), item, at));
        showPlaying({ panel, itemId: item.id });
        previewTimer.current = setTimeout(stopPreview, (soundSeconds(item) + at - engine().now()) * 1000);
      },
      shown(panel, itemId) {
        const now = playingRef.current;
        if (now?.panel === panel && now.itemId !== itemId) stopPreview();
      },
    },
  };
}

// A fiação da reprodução com o App: guarda a reprodução em andamento, roda o laço que põe no cursor o quadro que o relógio manda, traduz Enter,
// as teclas de navegação e os itens do Control em chamadas ao core (core/playback.ts) e guarda o aviso de desenhar. Nenhuma regra mora aqui: o que cada
// gesto faz está e é testado em core/playback.test.ts. Precedente: frameActions.ts (useFrameActions).
import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { FramesStageState } from '../core/frames';
import { applyMovieControl, beginMoviePlayback, playbackPosition, type MoviePosition } from '../core/scenePlay';
import {
  applyControl,
  beginPlayback,
  endPlayback,
  playbackFrameAt,
  type ControlCommand,
  type Playback,
  type PlaybackGesture,
} from '../core/playback';
import { ALIGN_MENU_COMMANDS } from '../core/align';
import { TRANSFORM_COMMANDS } from '../core/freeTransform';
import { REMOVE_TRANSFORM_LABEL } from '../core/groupTransform';
import { SCALE_AND_ROTATE_LABEL } from '../core/transformPanel';
import { EDIT_MENU_LABELS } from '../core/editInPlace';
import type { Timeline } from '../core/document';
import type { PlaybackClock, SoundActions } from './soundActions';
import type { LayerDialogState } from './components/LayerDialogs';
import { CLIPBOARD_MENU_COMMANDS, FRAME_MENU_COMMANDS, TWEEN_MENU_COMMANDS } from './frameActions';
import { ARRANGE_LABELS, COMBINE_LABELS, LOCK_LABELS } from './menus';

/** O texto do aviso, em palavras próprias com o sentido do do original: escolher uma camada antes de usar a ferramenta. */
const PLAYBACK_DRAW_TEXT = 'Pick a layer to draw on before using this tool.';

/** A família de gesto (PLAYBACK_EFFECTS) de um item de menu que muda o que a reprodução faz; null = o item não é do portão. */
export function menuGesture(label: string): PlaybackGesture | null {
  // Close All e Revert trocam os documentos como o Close e o Open: a reprodução para antes.
  if (label === 'New...' || label === 'Open...' || label === 'Close' || label === 'Close All' || label === 'Revert') return 'document';
  if (label === 'Undo' || label === 'Redo') return 'history';
  // Durante a reprodução o Import to Stage não faz nada (como o Paste) e o Import to Library abre a janela sem parar (a reprodução para quando ele termina).
  if (label === 'Import to Stage...') return 'stageCommand';
  if (label === 'Import to Library...') return 'chrome';
  if (label === 'Layer' || label === 'Layer Folder' || label === 'Layer Properties...' || label === 'Distribute to Layers' || label in FRAME_MENU_COMMANDS || label in CLIPBOARD_MENU_COMMANDS || label in TWEEN_MENU_COMMANDS || label === 'Select All Frames') return 'command';
  const stage = ['Select All', 'Deselect All', 'Clear', 'Cut', 'Copy', 'Paste in Center', 'Paste in Place', 'Paste Special...', 'Duplicate', 'Group', 'Ungroup', 'Break Apart', 'Convert to Symbol...', ...Object.values(EDIT_MENU_LABELS)];
  if (stage.includes(label) || label === REMOVE_TRANSFORM_LABEL || label === SCALE_AND_ROTATE_LABEL || TRANSFORM_COMMANDS.has(label) || label in ALIGN_MENU_COMMANDS || Object.values(ARRANGE_LABELS).includes(label) || (Object.values(LOCK_LABELS) as string[]).includes(label) || Object.values(COMBINE_LABELS).includes(label)) return 'stageCommand';
  return null;
}

interface Args {
  /** doc, selection, subselection, pen, scope, layers, parked, frame e cells do App. */
  state: FramesStageState;
  setState: (next: FramesStageState) => void;
  endNudge: () => void;
  /** O filme inteiro (playsAllScenes): os comprimentos (sceneLengths do documento real) e a cena atual; null = só a cena (símbolo, 1 cena, desligado). */
  movie: { readonly lengths: readonly number[]; readonly scene: number; readonly timelines: readonly Timeline[] } | null;
  /** O som da reprodução: começa, para e, quando há, dá o relógio da imagem. */
  sounds: SoundActions;
  /**
   * Põe a cena `to.scene` atual, saindo de `left` (a cena deixada lembra o estado dela), com enterPlaybackScene no quadro `to.frame`; sem passo, sem halt,
   * síncrono (flushSync). Devolve o estado de palco da cena nova (o laço continua a partir dele).
   */
  enterScene: (left: FramesStageState, to: MoviePosition) => FramesStageState;
}

export interface PlaybackActions {
  /** Tocando agora (para desenhar): o menu mostra Stop, a Timeline esconde as células, o palco passa por playbackStagePress, o Properties não mostra "Frame". */
  playing: boolean;
  /** Tocando agora, na hora (o ref, que muda antes do redesenho): o portão dos gestos lê este. */
  isPlaying: () => boolean;
  /** Enter e Control > Play/Stop: parado, beginPlayback; tocando, para no quadro da tela. */
  toggle: () => void;
  /** As teclas e os itens Step/Rewind/Go To End: tocando, para antes; então applyControl (null = nada). */
  control: (command: ControlCommand) => void;
  /** Para no quadro da tela, se tocando (Esc e todo gesto 'stopThenAct' antes de agir; também o checkpoint). Devolve se estava tocando. */
  halt: () => boolean;
  /** O aperto no palco com ferramenta de desenho durante a reprodução: abre o aviso; a reprodução continua. */
  onPlaybackDraw: () => void;
  dialog: LayerDialogState | null;
}

export function usePlayback(args: Args): PlaybackActions {
  const [playback, setPlayback] = useState<Playback | null>(null);
  const [dialog, setDialog] = useState<LayerDialogState | null>(null);
  // O laço e os gestos leem sempre o estado de agora; `put` o atualiza já, antes do redesenho (como useFrameActions).
  const latest = useRef(args);
  latest.current = args;
  /** A reprodução que vale na hora: o gesto que para a desliga já, e um tick agendado não escreve por cima dele. */
  const running = useRef<Playback | null>(null);
  /** O quadro que está na tela (o último que o laço escreveu); com o filme inteiro, o quadro do filme. */
  const shown = useRef(0);
  /** A cena que está na tela tocando: muda quando a reprodução entra noutra cena. */
  const playScene = useRef(0);
  /** O relógio do som desta reprodução; null = a imagem anda pelo performance.now. */
  const soundClock = useRef<PlaybackClock | null>(null);

  const put = (next: FramesStageState) => {
    latest.current = { ...latest.current, state: next };
    args.setState(next);
  };

  /** Entra na cena de `pos` se não é a que está na tela; o estado novo é o de agora. */
  const enterIfOther = (pos: MoviePosition): void => {
    if (pos.scene === playScene.current) return;
    const next = latest.current.enterScene(latest.current.state, pos);
    playScene.current = pos.scene;
    latest.current = { ...latest.current, state: next };
  };

  const halt = (): boolean => {
    const pb = running.current;
    if (!pb) return false;
    running.current = null;
    latest.current.sounds.halt();
    // Sincrono: o gesto que vem depois (Step, célula, comando) já enxerga o quadro em que parou.
    flushSync(() => {
      setPlayback(null);
      put(endPlayback(latest.current.state, playbackPosition(pb, shown.current, playScene.current).frame));
    });
    return true;
  };

  const toggle = () => {
    if (running.current) {
      halt();
      return;
    }
    const { movie } = latest.current;
    const begun = movie ? beginMoviePlayback(latest.current.state, movie.lengths, movie.scene, performance.now()) : beginPlayback(latest.current.state, performance.now());
    if (!begun) return;
    latest.current.endNudge();
    soundClock.current = latest.current.sounds.begin({
      from: begun.playback.from,
      loop: begun.playback.loop,
      fps: begun.playback.fps,
      timelines: movie ? movie.timelines : [latest.current.state.doc.timelines[0]!],
    });
    running.current = begun.playback;
    shown.current = begun.playback.from;
    playScene.current = movie?.scene ?? 0;
    setPlayback(begun.playback);
    put(begun.state);
    // O Enter no último quadro do filme começa no 1 da primeira cena (e o de uma cena do meio, na própria): a cena de partida pode não ser a atual.
    if (movie) enterIfOther(playbackPosition(begun.playback, begun.playback.from, movie.scene));
  };

  const control = (command: ControlCommand) => {
    halt();
    const { movie } = latest.current;
    if (movie) {
      // Com o filme inteiro os comandos atravessam as cenas: na mesma cena é o; noutra, a cena deixada lembra o estado dela.
      const out = applyMovieControl(latest.current.state, movie.lengths, movie.scene, command);
      if (!out) return;
      latest.current.endNudge();
      if (out.kind === 'here') put(out.state);
      else {
        const next = latest.current.enterScene(out.left, out.to);
        latest.current = { ...latest.current, state: next };
      }
      return;
    }
    const next = applyControl(latest.current.state, command);
    if (!next) return;
    latest.current.endNudge();
    put(next);
  };

  useEffect(() => {
    if (!playback) return;
    let raf = 0;
    const tick = () => {
      if (running.current !== playback) return;
      const clock = soundClock.current;
      const { frame, done } = playbackFrameAt(clock ? { ...playback, startedAt: clock.startedAt() } : playback, performance.now());
      // Com o filme inteiro o quadro é do filme: a cena e o quadro local vêm de playbackPosition (a reprodução entra na cena que o relógio manda).
      const pos = playbackPosition(playback, frame, playScene.current);
      if (done) {
        running.current = null;
        latest.current.sounds.end();
        setPlayback(null);
        shown.current = frame;
        enterIfOther(pos);
        put(endPlayback(latest.current.state, pos.frame));
        return;
      }
      if (frame !== shown.current) {
        shown.current = frame;
        enterIfOther(pos);
        put({ ...latest.current.state, frame: pos.frame });
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playback]);

  const onPlaybackDraw = () => {
    setDialog({ kind: 'notice', text: PLAYBACK_DRAW_TEXT, ok: () => setDialog(null) });
  };

  return { playing: playback !== null, isPlaying: () => running.current !== null, toggle, control, halt, onPlaybackDraw, dialog };
}

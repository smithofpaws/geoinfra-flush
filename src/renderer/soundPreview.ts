// A prévia do som na Library: o que toca, em que painel, e quando o botão volta a ▶. Fora do React para o teste usar o motor de verdade; que som
// toca continua vindo do core (core/soundPlay.ts).
import type { SoundItem } from '../core/document';
import { soundSeconds } from '../core/sound';
import { awaitSoundEnd, checkSoundEnd, type SoundEnd } from '../core/soundClock';
import { previewSound, silence, SILENT, type Sounding } from '../core/soundPlay';
import type { PanelId } from '../core/workspaceLayout';
import type { SoundEngine } from './soundEngine';

export interface PreviewPlaying {
  readonly panel: PanelId;
  readonly itemId: string;
}

export interface PreviewPlayer {
  /** O ▶ e o ■: toca o item, ou o para se é ele que toca naquele painel. */
  toggle(panel: PanelId, owner: number, item: SoundItem): void;
  /** O item que o painel mostra agora: outro item para o que ele tocava. */
  shown(panel: PanelId, itemId: string | null): void;
  /** Esc: cala na hora. */
  stop(): void;
  /** Cala se o que toca é do documento `owner`. */
  closeDocument(owner: number): void;
  /** Larga o temporizador e o estado sem avisar ninguém e sem tocar no motor; o mesmo objeto pode voltar a tocar. */
  dispose(): void;
}

export function createPreviewPlayer(engine: () => SoundEngine, onPlaying: (playing: PreviewPlaying | null) => void): PreviewPlayer {
  let sounding: Sounding = SILENT;
  let playing: PreviewPlaying | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const put = (next: Sounding): void => {
    if (next === sounding) return;
    sounding = next;
    engine().apply('library', next.cues);
  };
  const clearTimer = (): void => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  const show = (next: PreviewPlaying | null): void => {
    playing = next;
    onPlaying(next);
  };
  const stop = (): void => {
    clearTimer();
    put(silence(sounding));
    show(null);
  };

  /** O fim natural: o temporizador só encerra com o relógio da saída já no fim do som, senão cortaria as últimas amostras. */
  const wait = (end: SoundEnd): void => {
    timer = setTimeout(() => {
      // Sem saída de áudio o relógio não existe: o botão volta pela duração.
      const next = engine().stamp() ? checkSoundEnd(end, engine().now(), performance.now()) : null;
      if (next) wait(next);
      else stop();
    }, end.waitMs);
  };

  return {
    toggle(panel, owner, item) {
      if (playing?.panel === panel && playing.itemId === item.id) return stop();
      clearTimer();
      const at = engine().start();
      put(previewSound(silence(sounding), owner, item, at));
      show({ panel, itemId: item.id });
      wait(awaitSoundEnd(at + soundSeconds(item), engine().now(), performance.now()));
    },
    shown(panel, itemId) {
      if (playing?.panel === panel && playing.itemId !== itemId) stop();
    },
    stop,
    closeDocument(owner) {
      if (playing && sounding.cues.some((c) => c.owner === owner)) stop();
    },
    dispose() {
      clearTimer();
      playing = null;
      sounding = SILENT;
    },
  };
}

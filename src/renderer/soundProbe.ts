// Só com ?e2e: grava a soma que o motor manda à saída, com o número da amostra, e anota, cada vez que o quadro na tela muda, o quadro e o
// instante que se ouve. O roteiro compara a gravação com os sons esperados.
import { heardNow } from '../core/soundClock';
import type { SoundEngine } from './soundEngine';
import { recordSound, type RecordedSound, type SoundRecorder } from './soundRecorder';

export interface SoundRecording extends RecordedSound {
  /** A cada troca de quadro: o instante ouvido (s do contexto) e o quadro na tela (a partir de 1). */
  readonly shown: readonly (readonly [number, number])[];
}

declare global {
  interface Window {
    probeSound?: { start(): Promise<void>; stop(): Promise<SoundRecording> };
  }
}

export function installSoundProbe(engine: () => SoundEngine): void {
  if (!new URLSearchParams(window.location.search).has('e2e')) return;
  const shown: [number, number][] = [];
  let context: AudioContext | null = null;
  let recorder: SoundRecorder | null = null;
  let observer: MutationObserver | null = null;
  window.probeSound = {
    async start() {
      const out = engine().tap();
      if (!out) throw new Error('sem saída de áudio');
      context = out.context;
      shown.length = 0;
      recorder = await recordSound(context);
      out.node.connect(recorder.input);
      const watch = () => {
        const label = Number(document.querySelector('[data-layout="timeline.currentFrame"]')?.textContent);
        if (!label || shown.at(-1)?.[1] === label) return;
        const stamp = context!.getOutputTimestamp();
        // Sem leitura válida o quadro fica para a próxima troca da tela.
        const heard = heardNow({ contextTime: stamp.contextTime ?? 0, performanceTime: stamp.performanceTime ?? 0 }, performance.now());
        if (heard !== null) shown.push([heard, label]);
      };
      observer = new MutationObserver(watch);
      observer.observe(document.body, { subtree: true, childList: true, characterData: true });
    },
    async stop() {
      observer?.disconnect();
      if (!recorder) throw new Error('não há gravação');
      const made = await recorder.stop();
      engine().tap()?.node.disconnect(recorder.input);
      recorder = null;
      return { ...made, shown };
    },
  };
}

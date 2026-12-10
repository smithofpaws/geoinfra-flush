// A fiação do painel Align, de Modify > Align e dos atalhos com o App: guarda o To stage (estado do programa, fora do documento, do arquivo e
// do Desfazer, lembrado em userData/align.json) e entrega à seleção do palco o comando pronto de core/align.ts. Nenhuma regra mora aqui: o que cada
// comando faz está e é testado em core/align.test.ts. Precedente: stageClipboardActions.ts.
import { useEffect, useRef, useState } from 'react';
import type { Matrix } from '../core/affine';
import {
  FACTORY_ALIGN_PREFS,
  alignStageRect,
  alignStageSelection,
  parseAlignPrefs,
  serializeAlignPrefs,
  type AlignCommand,
} from '../core/align';
import type { Doc } from '../core/document';
import type { StageEdit } from '../core/multiLayer';
import { isMultiFrame, type PlacedSelection } from '../core/selection';

interface Args {
  /** A vista das ferramentas, a seleção, o quadro atual, se há nível de símbolo e a parte linear da vista (viewSplit(levels).linear). */
  state: { view: Doc; selection: PlacedSelection | null; frame: number; inSymbol: boolean; basis: Matrix | null };
  /** O App grava `checkpoint(alignStepAction(cmd))`, põe a vista e a seleção do resultado e segue a camada atual. */
  apply: (cmd: AlignCommand, edit: StageEdit) => void;
  endNudge: () => void;
}

export interface AlignActions {
  /** O botão To stage (Ctrl+Alt+8 e Modify > Align > To Stage). */
  toStage: boolean;
  /** Um dos 17 comandos: sem alvo, ou com um alvo sem To stage, não faz nada (nem encerra a soma das setas). */
  run: (cmd: AlignCommand) => void;
  /** Liga e desliga o To stage e grava a preferência; não é passo de Desfazer. */
  toggleStage: () => void;
}

export function useAlign(args: Args): AlignActions {
  const [toStage, setToStage] = useState(FACTORY_ALIGN_PREFS.toStage);
  const stage = useRef(toStage);
  // Alternado antes de o arquivo chegar: vale o clique, não a leitura antiga.
  const toggled = useRef(false);
  // O gesto que chega depois do evento que o criou lê sempre o estado de agora.
  const latest = useRef(args);
  latest.current = args;

  // O estado do programa vem do arquivo da pasta de dados (desligado sem ele).
  useEffect(() => {
    let alive = true;
    void window.host?.getAlignPrefs?.().then((text) => {
      if (!alive || toggled.current) return;
      stage.current = parseAlignPrefs(text).toStage;
      setToStage(stage.current);
    });
    return () => {
      alive = false;
    };
  }, []);

  const run = (cmd: AlignCommand): void => {
    const { state, apply, endNudge } = latest.current;
    const { view, selection, frame, inSymbol, basis } = state;
    // Com a seleção de vários quadros o Align fica desabilitado.
    if (!selection || selection.frame !== frame || isMultiFrame(selection)) return;
    const edit = alignStageSelection(view, selection, cmd, stage.current ? alignStageRect(view, inSymbol) : null, { library: view.library ?? [], basis });
    if (!edit) return;
    endNudge();
    apply(cmd, edit);
  };

  const toggleStage = (): void => {
    toggled.current = true;
    stage.current = !stage.current;
    setToStage(stage.current);
    window.host?.setAlignPrefs?.(serializeAlignPrefs({ toStage: stage.current }));
  };

  return { toStage, run, toggleStage };
}

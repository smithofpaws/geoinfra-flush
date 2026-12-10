// A fiação do painel Info com o App: guarda o modo do botão de registro (preferência do programa, fora do documento, do arquivo e do Desfazer,
// lembrada em userData/info-panel.json), a memória do que os campos mostram (chaveada pela identidade da seleção) e o aviso de valor fora da faixa, e
// entrega ao App o resultado pronto de core/infoPanel.ts para gravar o passo. Nenhuma regra mora aqui: o que cada campo faz está
// e é testado em core/infoPanel.test.ts. Precedente: alignActions.ts e transformPanelActions.ts.
import { useEffect, useRef, useState } from 'react';
import type { Doc } from '../core/document';
import type { StepAction } from '../core/historyPanel';
import {
  FACTORY_INFO_PREFS,
  INITIAL_INFO_MEMORY,
  commitInfoField,
  infoMemoryAfterEdit,
  infoSelectionView,
  nextInfoMemory,
  parseInfoPrefs,
  serializeInfoPrefs,
  type InfoField,
  type InfoMode,
  type InfoSelectionView,
  type InfoTexts,
  type InfoTextsMemory,
} from '../core/infoPanel';
import type { StageEdit } from '../core/multiLayer';
import { isMultiFrame, type PlacedSelection } from '../core/selection';

interface Args {
  /** A vista das ferramentas (o documento que o palco mostra), a seleção e o quadro atual. */
  state: { view: Doc; selection: PlacedSelection | null; frame: number };
  /** O App grava `checkpoint(action)` (com endNudge antes), põe a vista e a seleção do resultado e segue a camada atual. */
  apply: (action: StepAction, edit: StageEdit) => void;
  /** O portão da reprodução (gate('stageCommand')): false = o gesto não age. */
  gate: () => boolean;
}

export interface InfoPanelActions {
  /** O que a seleção tem (caixa e ponto de X/Y); null = nada selecionado (campos e botão desabilitados). */
  view: InfoSelectionView | null;
  mode: InfoMode;
  /** O botão afundado: o modo do ponto depois de um clique nesta sessão (some ao reabrir o programa, como no original). */
  pressedLook: boolean;
  /** O que os campos mostram (a memória: depois de aplicar, o texto aplicado). */
  texts: InfoTexts;
  /** Troca o modo e grava info-panel.json; não é passo de Desfazer e não muda o documento. */
  toggleMode: () => void;
  /** Enter, Tab ou perder o foco num campo: 'applied' gravou um passo; os outros não mudam nada (o campo volta ao texto mostrado). */
  commit: (field: InfoField, text: string) => 'applied' | 'none' | 'revert' | 'refused';
  /** O aviso de tamanho ou posição inválidos aberto (só OK); null = fechado. */
  notice: string | null;
  closeNotice: () => void;
}

export function useInfoPanel(args: Args): InfoPanelActions {
  const [mode, setMode] = useState<InfoMode>(FACTORY_INFO_PREFS.mode);
  const [pressedLook, setPressedLook] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [, redraw] = useState(0);
  const memoryRef = useRef<InfoTextsMemory>(INITIAL_INFO_MEMORY);
  // Alternado antes de o arquivo chegar: vale o clique, não a leitura antiga.
  const toggled = useRef(false);
  const latest = useRef(args);
  latest.current = args;

  // O modo vem do arquivo da pasta de dados (o do registro sem ele).
  useEffect(() => {
    let alive = true;
    void window.host?.getInfoPrefs?.().then((text) => {
      if (!alive || toggled.current) return;
      setMode(parseInfoPrefs(text).mode);
    });
    return () => {
      alive = false;
    };
  }, []);

  // O painel só age na seleção do quadro atual (a de vários quadros é: o painel fica como "nada selecionado").
  const { view: doc, selection, frame } = args.state;
  const sel = selection && selection.frame === frame && !isMultiFrame(selection) ? selection : null;
  const view = infoSelectionView(doc, sel, mode);
  memoryRef.current = nextInfoMemory(memoryRef.current, sel, mode, view);

  const toggleMode = (): void => {
    if (!view) return;
    toggled.current = true;
    const next: InfoMode = mode === 'registration' ? 'pivot' : 'registration';
    setMode(next);
    setPressedLook(true);
    window.host?.setInfoPrefs?.(serializeInfoPrefs({ mode: next }));
  };

  const commit = (field: InfoField, text: string): 'applied' | 'none' | 'revert' | 'refused' => {
    const { state, apply, gate } = latest.current;
    const current = state.selection && state.selection.frame === state.frame && !isMultiFrame(state.selection) ? state.selection : null;
    if (!current || !gate()) return 'none';
    const result = commitInfoField(state.view, current, mode, memoryRef.current.texts, field, text);
    if (result.kind === 'refused') {
      setNotice(result.message);
      return 'refused';
    }
    if (result.kind !== 'apply') return result.kind;
    memoryRef.current = infoMemoryAfterEdit(result.edit.selection, mode, result.applied);
    apply(result.action, result.edit);
    redraw((v) => v + 1);
    return 'applied';
  };

  return { view, mode, pressedLook, texts: memoryRef.current.texts, toggleMode, commit, notice, closeNotice: () => setNotice(null) };
}

// A fiação dos objetos do palco com o App: guarda a área de transferência do palco (estado do programa, fora do documento, do arquivo e do
// Desfazer), roda o plano de core/stageClipboard.ts (Cut, Copy, Paste in Center, Paste in Place, Clear e Duplicate), grava o passo antes de mudar o
// documento e abre a janela de conflito da Library e o aviso de ciclo. Nenhuma regra mora aqui: o que cada comando faz está
// e é testado em core/stageClipboard.test.ts. Precedente: frameActions.ts (useFrameActions).
import { useEffect, useRef, useState } from 'react';
import type { Point } from '../core/geometry';
import type { ReplayOp } from '../core/replayOp';
import type { Doc } from '../core/document';
import { IMPORT_UNKNOWN_ERROR } from '../core/importMedia';
import { classifyPastedImage, PASTED_PNG_NAME, pastedImageOrigin, planPasteImage } from '../core/pasteImage';
import type { ScreenClipboard, ScreenPasteMode } from '../core/screenClipboard';
import {
  afterFramesCopied,
  isScreenClipboard,
  isStepsClipboard,
  planLibraryClipboard,
  pasteTargetOk,
  planStageClipboard,
  type LibraryClipboardCommand,
  type AnyClipboard,
  type LibraryConflictChoice,
  type StageClipboardCommand,
  type StageClipboardPlan,
  type StageClipboardState,
} from '../core/stageClipboard';
import type { SymbolDialogState } from './components/SymbolDialogs';
import { decode, type Loaded } from './importActions';

/** O rótulo de cada item do Edit que age nos objetos do palco → o comando. */
export const STAGE_CLIPBOARD_MENU: Readonly<Record<string, StageClipboardCommand>> = {
  Cut: 'cut',
  Copy: 'copy',
  'Paste in Center': 'pasteInCenter',
  'Paste in Place': 'pasteInPlace',
  Clear: 'clear',
  Duplicate: 'duplicate',
};

/** O texto do aviso de ciclo (o mesmo do arrastar da Library e de colar quadros). */
const CYCLE_TEXT = "A symbol can't be placed inside itself.";

interface Args {
  /** O documento das ferramentas, a seleção, a camada e o quadro atuais do palco. */
  state: StageClipboardState;
  /** O App grava `checkpoint(plan.action)` (estado de antes), põe o documento, a seleção e a camada atual do plano. */
  apply: (plan: Extract<StageClipboardPlan, { kind: 'step' }>) => void;
  /** Qual documento aberto é este (sobe em New, Open e Close): a cópia vale em qualquer um, mas a Library muda de regra. */
  source: number;
  subselection: boolean;
  /** O símbolo editado (null na cena): colar uma instância dele dentro dele é ciclo. */
  host: string | null;
  /** StageApi.viewCenter: o centro da vista para o Paste in Center. */
  viewCenter: () => Point | null;
  showDialog: (dialog: SymbolDialogState | null) => void;
  endNudge: () => void;
  /** Ctrl+V com passos copiados (Copy Steps): o App grava a linha Paste e repete `steps` na seleção. */
  replaySteps: (steps: readonly ReplayOp[]) => void;
  /** Paste com uma tela copiada: cola no Screen Outline; com conflito ou ciclo nada muda e o aviso sai daqui. */
  pasteScreens: (clip: ScreenClipboard, mode: ScreenPasteMode, choice?: LibraryConflictChoice) => 'done' | 'conflict' | 'cycle';
  /** O aviso com OK (a imagem de fora que o Import também recusaria). */
  warn: (text: string) => void;
}

/** Onde um Cut, Copy ou Paste da Library age: o documento do painel, a seleção dele, o id de sessão e o que fazer com o resultado. */
export interface LibraryClipboardInput {
  doc: Doc;
  selected: readonly string[];
  /** O id de sessão do documento do painel (a Library externa não cola: o id é só da origem). */
  target: number;
  /** O estado do palco quando o painel mostra o documento da frente (o Paste do menu põe a instância); null: de trás. */
  stage: StageClipboardState | null;
  /** Ctrl+V na lista e Paste sem palco: o passo 'library.paste' antes de pôr `doc`. */
  applyItems: (doc: Doc) => void;
  /** Cut: apaga `ids` pelo caminho do Delete (a ação 'library.cut'). */
  cut: (ids: readonly string[]) => void;
}

export interface StageClipboardActions {
  /** Cut, Copy e Paste da Library (menu do botão direito e Ctrl+X, C e V na lista): a área de transferência é a mesma do palco. */
  library: (command: LibraryClipboardCommand, input: LibraryClipboardInput, choice?: LibraryConflictChoice) => void;
  /** O comando de menu ou de atalho ('key': com a Subselection o Ctrl+C ainda grava a cópia vazia). */
  run: (command: StageClipboardCommand, via: 'menu' | 'key', opts?: { choice?: LibraryConflictChoice; screens?: ScreenPasteMode }) => void;
  /** Cut e Copy de uma tela: ela passa a ser a área de transferência. */
  copyScreens: (clip: ScreenClipboard) => void;
  /** Quadros copiados: a tela copiada sai da área de transferência. */
  dropScreens: () => void;
  /** O que foi copiado (null = nada; os três Paste habilitam). */
  clipboard: AnyClipboard | null;
  /** Copy Steps do painel History: os passos passam a ser a área de transferência (a cópia de objetos sai) e o texto do sistema é limpo. */
  copySteps: (steps: readonly ReplayOp[]) => void;
  /** Ctrl+V / Paste in Center com imagem de fora. true = a área de transferência tinha imagem (colou, recusou com aviso ou não havia onde colar); false = siga para o texto e a área interna. */
  pasteExternal: (via: 'menu' | 'key') => Promise<boolean>;
  /** O sistema tem imagem (habilita os itens); renovado no foco da janela, ao abrir menu e depois de cada Copy/Cut/Copy Steps nossos (false). */
  systemImage: boolean;
  refreshSystemImage: () => void;
}

export function useStageClipboard(args: Args): StageClipboardActions {
  const [clipboard, setClipboard] = useState<AnyClipboard | null>(null);
  const clip = useRef<AnyClipboard | null>(null);
  // O OK da janela de conflito chega depois do evento que a abriu: lê sempre o estado de agora.
  const latest = useRef(args);
  latest.current = args;
  const [systemImage, setSystemImage] = useState(false);
  // Dois Ctrl+V seguidos durante um colar que ainda decodifica: o segundo é ignorado (como o `busy` do Import).
  const pasting = useRef(false);

  const refreshSystemImage = (): void => {
    const has = window.host?.hasClipboardImage;
    if (!has) return;
    void has().then(setSystemImage, () => setSystemImage(false));
  };
  // A cópia mais recente vence: outro programa pode ter copiado enquanto a janela estava em segundo plano.
  useEffect(() => {
    refreshSystemImage();
    window.addEventListener('focus', refreshSystemImage);
    return () => window.removeEventListener('focus', refreshSystemImage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const run = (command: StageClipboardCommand, via: 'menu' | 'key', opts: { choice?: LibraryConflictChoice; screens?: ScreenPasteMode } = {}): void => {
    const a = latest.current;
    const { choice } = opts;
    const plan = planStageClipboard(a.state, command, clip.current, {
      source: a.source,
      center: command === 'pasteInCenter' || command === 'pasteSpecial' ? a.viewCenter() : null,
      subselection: a.subselection,
      via,
      host: a.host,
      ...(choice ? { choice } : {}),
    });
    if (!plan) return;
    // Nada muda e nenhum passo é gravado até o OK; o Cancel não cola nada.
    const askConflict = (retry: (picked: LibraryConflictChoice) => void) =>
      a.showDialog({
        kind: 'conflict',
        ok: (picked) => {
          a.showDialog(null);
          retry(picked);
        },
        cancel: () => a.showDialog(null),
      });
    const warnCycle = () => a.showDialog({ kind: 'warning', text: CYCLE_TEXT, ok: () => a.showDialog(null) });
    if (plan.kind === 'pasteScreens') {
      const out = a.pasteScreens(plan.clip, opts.screens ?? 'sibling', choice);
      if (out === 'conflict') askConflict((picked) => run(command, via, { ...opts, choice: picked }));
      else if (out === 'cycle') warnCycle();
      return;
    }
    if (plan.kind === 'conflict') {
      askConflict((picked) => run(command, via, { ...opts, choice: picked }));
      return;
    }
    if (plan.kind === 'cycle') {
      warnCycle();
      return;
    }
    if (plan.kind === 'replaySteps') {
      a.replaySteps(plan.steps);
      return;
    }
    // Cada comando que grava uma linha encerra a soma das setas, como no original.
    a.endNudge();
    if (plan.clipboard) {
      clip.current = plan.clipboard;
      setClipboard(plan.clipboard);
      // A área de transferência é uma só: o Cut e o Copy de objetos limpam o texto do sistema, e o Ctrl+V (que cria campo se há texto) sabe quem é o mais novo.
      window.host?.writeClipboardText?.('');
      setSystemImage(false);
    }
    a.apply(plan);
  };

  const library = (command: LibraryClipboardCommand, input: LibraryClipboardInput, choice?: LibraryConflictChoice): void => {
    const a = latest.current;
    const plan = planLibraryClipboard(command, input.doc, input.selected, isStepsClipboard(clip.current) || isScreenClipboard(clip.current) ? null : clip.current, {
      target: input.target,
      host: a.host,
      stage: input.stage,
      center: input.stage ? a.viewCenter() : null,
      subselection: a.subselection,
      ...(choice ? { choice } : {}),
    });
    if (!plan) return;
    if (plan.kind === 'conflict') {
      // Nada muda e nenhum passo é gravado até o OK; o Cancel não cola nada.
      a.showDialog({
        kind: 'conflict',
        ok: (picked) => {
          a.showDialog(null);
          library(command, input, picked);
        },
        cancel: () => a.showDialog(null),
      });
      return;
    }
    if (plan.kind === 'cycle') {
      a.showDialog({ kind: 'warning', text: CYCLE_TEXT, ok: () => a.showDialog(null) });
      return;
    }
    // O Copy só guarda; o Cut guarda e apaga; os outros gravam uma linha (encerrando a soma das setas).
    if (plan.kind === 'clipboard' || plan.kind === 'cut') {
      clip.current = plan.clipboard;
      setClipboard(plan.clipboard);
      window.host?.writeClipboardText?.('');
      setSystemImage(false);
      if (plan.kind === 'cut') {
        a.endNudge();
        input.cut(plan.ids);
      }
      return;
    }
    a.endNudge();
    if (plan.kind === 'items') {
      input.applyItems(plan.doc);
      return;
    }
    if (plan.clipboard) {
      clip.current = plan.clipboard;
      setClipboard(plan.clipboard);
    }
    a.apply(plan);
  };

  const copySteps = (steps: readonly ReplayOp[]): void => {
    const next = { steps, source: latest.current.source };
    clip.current = next;
    setClipboard(next);
    window.host?.writeClipboardText?.('');
      setSystemImage(false);
  };

  const copyScreens = (next: ScreenClipboard): void => {
    clip.current = next;
    setClipboard(next);
    window.host?.writeClipboardText?.('');
    setSystemImage(false);
  };

  const dropScreens = (): void => {
    const next = afterFramesCopied(clip.current);
    clip.current = next;
    setClipboard(next);
  };

  const pasteExternal = async (_via: 'menu' | 'key'): Promise<boolean> => {
    if (pasting.current) return true;
    if (!window.host?.readClipboardImage) return false;
    pasting.current = true;
    try {
      const got = await window.host.readClipboardImage();
      if (!got) return false;
      const before = latest.current;
      // Camada que não recebe (travada, escondida, pasta, quadro além do fim) ou vários quadros: o Paste está desabilitado, nada acontece (sem aviso).
      if (!pasteTargetOk(before.state.view, before.state.layer, before.state.frame)) return true;
      const cls = classifyPastedImage(got.png);
      if (cls.kind === 'unreadable') {
        before.warn(IMPORT_UNKNOWN_ERROR);
        return true;
      }
      // Colar ≡ importar o PNG: o mesmo decode do File > Import (pixels e zlib).
      const file: Loaded = { name: PASTED_PNG_NAME, path: '', bytes: got.png, modified: 0, cls: { kind: 'image', format: 'png', width: cls.width, height: cls.height } };
      let decoded: Awaited<ReturnType<typeof decode>>;
      try {
        decoded = await decode(file, before.state.inScope, 'stage');
      } catch {
        latest.current.warn(IMPORT_UNKNOWN_ERROR);
        return true;
      }
      if (decoded === 'skipped' || decoded.kind !== 'image' || decoded.frames.length === 0) {
        latest.current.warn(IMPORT_UNKNOWN_ERROR);
        return true;
      }
      // Depois do await o documento pode ter mudado: o plano lê o estado de agora.
      const a = latest.current;
      const plan = planPasteImage(a.state, { origin: pastedImageOrigin(got.types), frame: decoded.frames[0]! }, { center: a.viewCenter() });
      if (!plan) return true;
      a.endNudge();
      a.apply(plan);
      return true;
    } catch {
      return false;
    } finally {
      pasting.current = false;
    }
  };

  return { run, library, clipboard, copyScreens, dropScreens, copySteps, pasteExternal, systemImage, refreshSystemImage };
}

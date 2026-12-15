// A fiação da edição de símbolo com o App: entrar e sair (isolado e no lugar), Ctrl+E, arrastar da Library para o palco, Insert > New Symbol e
// Swap. Nenhuma regra mora aqui: está em core/symbolEdit.ts e é testada em symbolEdit.test.ts. Precedente: symbolActions.ts.
import { useRef } from 'react';
import type { Doc, SymbolType } from '../core/document';
import { focusDocument, unfocusDocument } from '../core/editInPlace';
import { exitEditing, stageSpanCells, type FramesStageState } from '../core/frames';
import type { Point } from '../core/geometry';
import type { StepAction } from '../core/historyPanel';
import { checkLibraryName, libraryFoldersOf, suggestedDuplicateName } from '../core/library';
import { DUPLICATE_NAME_TAKEN_TEXT, nameTakenText, createEmptySymbol, libraryOf, suggestedSymbolName } from '../core/symbol';
import { placeForeignLibraryItem, type LibraryConflictChoice } from '../core/stageClipboard';
import {
  duplicateAndSwap,
  duplicateForSwap,
  editSymbolTarget,
  enterSymbolInPlace,
  enterSymbolIsolated,
  exitSymbolLevels,
  hostSymbol,
  placeLibraryItem,
  planSwapWithCopies,
  swapDialogItems,
  swapTarget,
  updateSymbolSession,
  type SymbolSession,
} from '../core/symbolEdit';
import { symbolTransition, type SymbolEditRoute, type SymbolTransition } from '../core/symbolTransition';
import type { CheckpointBefore } from './components/StageArea';
import type { SymbolActions } from './symbolActions';
import type { SwapDialogState, SymbolNameDialogState } from './components/SymbolDialogs';

interface Args {
  /** O editor em volta da edição: root, níveis, estado (o de framesState do App) e a memória por símbolo. */
  session: SymbolSession;
  /** Põe a sessão inteira no App (root, níveis, memória e o estado do palco). */
  applySession: (s: SymbolSession) => void;
  /** Põe só o estado do palco (o documento dele vai ao root pela lente). */
  setState: (next: FramesStageState) => void;
  checkpoint: (action: StepAction, before?: CheckpointBefore) => void;
  endNudge: () => void;
  /** Tocando, os comandos novos param a reprodução antes de agir (stopThenAct). */
  halt: () => void;
  symbols: SymbolActions;
  /** Começa a transição de entrar ou sair da edição no lugar (o palco copia a vista de agora e desenha o retângulo por cima); chamada antes de `applySession`. */
  transition: (t: SymbolTransition) => void;
}

export interface SymbolEditing {
  /** Ctrl+E e o item Edit Symbols / Edit Document: há o que fazer. */
  editSymbolsEnabled: boolean;
  /** Dentro de uma edição o item vira Edit Document. */
  inside: boolean;
  editSymbolsCommand: () => void;
  enterIsolated: (symbolId: string) => void;
  /** `route` diz de onde veio a entrada: o duplo clique ou o Edit in Place (os dois animam). */
  enterInPlace: (layer: number, index: number, route: Extract<SymbolEditRoute, 'doubleClick' | 'editInPlace'>) => void;
  /** Sai até sobrarem `depth` itens da barra inteira: primeiro os símbolos, depois os grupos de dentro. `route` diz de onde veio a saída (a transição só vale para algumas). */
  exitTo: (depth: number, route: SymbolEditRoute) => void;
  dropFromLibrary: (symbolId: string, viewPoint: Point) => void;
  /** Soltar no palco um símbolo de outra Library (documento de trás ou externa): leva o símbolo e o que ele usa; nome repetido abre a janela de conflito. */
  dropFromForeignLibrary: (source: Doc, sourceId: number, symbolId: string, viewPoint: Point) => void;
  openNewSymbol: () => void;
  openSwap: () => void;
  /** Modify > Symbol > Duplicate Symbol...: a janela, o OK cria a cópia e a instância selecionada passa a ela (um passo "Duplicate Library Item"). */
  openDuplicateSymbol: () => void;
  swapEnabled: boolean;
}

/** O Date Modified de um símbolo novo: segundos desde 1970 (o relógio só existe aqui, o core recebe `now`). */
const nowSeconds = (): number => Math.floor(Date.now() / 1000);

export function useSymbolEditing(args: Args): SymbolEditing {
  const latest = useRef(args);
  latest.current = args;
  // Um número por entrada na sessão: o Ctrl+Z só alcança passos gravados com as mesmas entradas (planSymbolHistoryStep).
  const entries = useRef(0);

  const { session } = args;
  const levelsOpen = session.levels.length > 0;
  /** O documento que as ferramentas veem (na edição de grupo, o do grupo editado). */
  const viewOf = (s: FramesStageState): Doc => (s.scope ? focusDocument(s.doc, s.scope) : s.doc);
  const target = swapTarget(viewOf(session.state), session.state.selection, session.state.frame);
  const alvo = !levelsOpen && editSymbolTarget(viewOf(session.state), session.state.selection, session.state.frame, args.symbols.librarySelected);

  const enterIsolated = (symbolId: string) => {
    const a = latest.current;
    a.halt();
    a.endNudge();
    const next = enterSymbolIsolated(a.session, symbolId, ++entries.current);
    if (next) a.applySession(next);
  };

  /** Troca a sessão pela de depois de entrar ou sair; a transição (se o caminho anima) pega o palco de antes e por isso vem antes de `applySession`. */
  const applyWithTransition = (before: SymbolSession, next: SymbolSession, route: SymbolEditRoute) => {
    const a = latest.current;
    const t = symbolTransition(before, next, route);
    if (t) a.transition(t);
    a.applySession(next);
  };

  const enterInPlace = (layer: number, index: number, route: Extract<SymbolEditRoute, 'doubleClick' | 'editInPlace'>) => {
    const a = latest.current;
    a.halt();
    a.endNudge();
    const next = enterSymbolInPlace(a.session, { layer, frame: a.session.state.frame }, index, ++entries.current);
    if (next) applyWithTransition(a.session, next, route);
  };

  const exitTo = (depth: number, route: SymbolEditRoute) => {
    const a = latest.current;
    const s = a.session;
    a.halt();
    a.endNudge();
    const symbolDepth = s.levels.length;
    // Só a saída de símbolo anima; a de grupo (o resto da barra) troca na hora.
    if (depth < symbolDepth) applyWithTransition(s, exitSymbolLevels(s, depth), route);
    else if (s.state.scope) a.setState(exitEditing(s.state, depth - symbolDepth));
  };

  const editSymbolsCommand = () => {
    const a = latest.current;
    const s = a.session;
    if (s.levels.length) return exitTo(0, 'editDocument');
    const id = editSymbolTarget(viewOf(s.state), s.state.selection, s.state.frame, a.symbols.librarySelected);
    if (id) enterIsolated(id);
  };

  const warnCycle = () => {
    const a = latest.current;
    a.symbols.showDialog({ kind: 'warning', text: "A symbol can't be placed inside itself.", ok: () => a.symbols.showDialog(null) });
  };

  const dropFromLibrary = (symbolId: string, point: Point) => {
    const a = latest.current;
    const s = a.session.state;
    a.halt();
    const view = viewOf(s);
    const layer = s.scope ? s.scope.layer : s.layers.current;
    const placed = placeLibraryItem(view, s.selection, { layer, frame: s.frame }, symbolId, point, hostSymbol(a.session.levels));
    if ('refused' in placed) {
      if (placed.refused === 'cycle') warnCycle();
      return;
    }
    a.endNudge();
    a.checkpoint('symbol.place');
    const doc = s.scope ? unfocusDocument(s.doc, s.scope, placed.doc) : placed.doc;
    a.setState({ ...s, doc, selection: placed.selection, subselection: null, pen: null, cells: s.scope ? s.cells : stageSpanCells(doc.timelines[0]!, layer, s.frame) });
    a.symbols.selectLibraryItems([symbolId]);
  };

  const dropFromForeignLibrary = (source: Doc, sourceId: number, symbolId: string, point: Point, choice?: LibraryConflictChoice): void => {
    const a = latest.current;
    const s = a.session.state;
    a.halt();
    const view = viewOf(s);
    const layer = s.scope ? s.scope.layer : s.layers.current;
    const placed = placeForeignLibraryItem(view, s.selection, { layer, frame: s.frame }, source, sourceId, symbolId, point, { host: hostSymbol(a.session.levels), ...(choice ? { choice } : {}) });
    if ('conflict' in placed) {
      // Nada muda e nenhum passo é gravado até o OK; o Cancel não solta nada.
      a.symbols.showDialog({
        kind: 'conflict',
        ok: (picked) => {
          a.symbols.showDialog(null);
          dropFromForeignLibrary(source, sourceId, symbolId, point, picked);
        },
        cancel: () => a.symbols.showDialog(null),
      });
      return;
    }
    if ('refused' in placed) {
      if (placed.refused === 'cycle') warnCycle();
      return;
    }
    a.endNudge();
    a.checkpoint('symbol.place');
    const doc = s.scope ? unfocusDocument(s.doc, s.scope, placed.doc) : placed.doc;
    a.setState({ ...s, doc, selection: placed.selection, subselection: null, pen: null, cells: s.scope ? s.cells : stageSpanCells(doc.timelines[0]!, layer, s.frame) });
  };

  const openNewSymbol = () => {
    const a = latest.current;
    a.halt();
    const view = viewOf(a.session.state);
    const form = {
      kind: 'newSymbol' as const,
      name: suggestedSymbolName(libraryOf(view), libraryFoldersOf(view)),
      type: a.symbols.rememberedType.get(),
      ok: (o: { name: string; type: SymbolType }) => {
        const now = latest.current;
        const s = now.session.state;
        const here = viewOf(s);
        const verdict = checkLibraryName(here, undefined, o.name);
        if (verdict === 'empty') return;
        if (verdict === 'taken') {
          const again = { ...form, name: o.name, type: o.type };
          return now.symbols.showDialog({ kind: 'nameTaken', text: nameTakenText(o.name), ok: () => now.symbols.showDialog(again), behind: again });
        }
        now.symbols.showDialog(null);
        now.symbols.rememberedType.set(o.type);
        now.endNudge();
        now.checkpoint('symbol.new');
        const made = createEmptySymbol(here, { name: o.name, type: o.type }, nowSeconds());
        const doc = s.scope ? unfocusDocument(s.doc, s.scope, made.doc) : made.doc;
        const written = updateSymbolSession(now.session, { ...s, doc });
        const entered = enterSymbolIsolated(written, made.symbolId, ++entries.current);
        if (entered) now.applySession(entered);
        now.symbols.selectLibraryItems([made.symbolId]);
      },
      // Cancel e Esc só fecham: sem passo e, ao contrário do F8, sem descartar o Refazer.
      cancel: () => latest.current.symbols.showDialog(null),
    };
    a.symbols.showDialog(form);
  };

  /** O documento do estado com o que a edição no lugar de um grupo exige: `d` é a visão (focada), o estado guarda o documento de fora. */
  const toState = (st: FramesStageState, d: Doc): Doc => (st.scope ? unfocusDocument(st.doc, st.scope, d) : d);

  /**
   * Modify > Symbol > Duplicate Symbol...: janela só com o nome (sugerido a partir do símbolo da instância). Vazio e repetido avisam e a janela fica; Esc e
   * Cancel não gravam nada. OK: a cópia na pasta do original e a instância selecionada passa a ela, um passo "Duplicate Library Item".
   */
  const openDuplicateSymbol = () => {
    const a = latest.current;
    const s = a.session.state;
    const view = viewOf(s);
    const t = swapTarget(view, s.selection, s.frame);
    if (!t) return;
    a.halt();
    const form: SymbolNameDialogState = {
      kind: 'symbolName',
      name: suggestedDuplicateName(view, t.symbolId),
      ok: (name) => {
        const now = latest.current;
        const st = now.session.state;
        const out = duplicateAndSwap(viewOf(st), st.frame, t, name, nowSeconds());
        if (!out) return now.symbols.showDialog(null);
        if ('refused' in out) {
          const again = { ...form, name };
          return now.symbols.showDialog({ kind: 'nameTaken', text: DUPLICATE_NAME_TAKEN_TEXT, ok: () => now.symbols.showDialog(again), behind: again });
        }
        now.symbols.showDialog(null);
        now.endNudge();
        now.checkpoint('library.duplicate');
        now.setState({ ...st, doc: toState(st, out.doc) });
      },
      cancel: () => latest.current.symbols.showDialog(null),
    };
    a.symbols.showDialog(form);
  };

  /**
   * Swap Symbol com o botão Duplicate Symbol.... As cópias feitas na janela ficam num documento pendente (`copies`, cada um a partir do anterior): a
   * lista da janela e o nome sugerido as contam, e nada vai para o documento antes do OK. OK: um "Duplicate Library Item" por cópia e depois o "Swap Symbol"
   * (planSwapWithCopies). Cancel e Esc descartam as cópias (diferença aceita 4 do original, que reserva o nome para a Swap seguinte).
   */
  const openSwap = () => {
    const a = latest.current;
    const s = a.session.state;
    const view = viewOf(s);
    const t = swapTarget(view, s.selection, s.frame);
    if (!t) return;
    a.halt();
    const copies: Doc[] = [];
    let highlight: string | undefined;
    const pending = (): Doc => copies.at(-1) ?? view;
    const show = (over?: SwapDialogState['over']) => {
      const doc = pending();
      latest.current.symbols.showDialog({
        kind: 'swap',
        doc,
        items: swapDialogItems(doc, t.symbolId),
        ...(highlight !== undefined ? { highlight } : {}),
        ...(over ? { over } : {}),
        cancel: () => latest.current.symbols.showDialog(null),
        duplicate: (source) => askName(source, suggestedDuplicateName(pending(), source)),
        ok: (id) => {
          const now = latest.current;
          const st = now.session.state;
          now.symbols.showDialog(null);
          const plan = planSwapWithCopies(view, copies, st.frame, t, id, hostSymbol(now.session.levels));
          if (!plan) return;
          if ('refused' in plan) return warnCycle();
          now.endNudge();
          for (const step of plan.steps) now.checkpoint(step.action, { doc: toState(st, step.before) });
          now.setState({ ...st, doc: toState(st, plan.doc) });
        },
      });
    };
    /** A janela de duplicar por cima da Swap: OK cria a cópia (realçada na lista) e volta à Swap; vazio e repetido avisam. */
    const askName = (source: string, name: string) => {
      const form: SymbolNameDialogState = {
        kind: 'symbolName',
        name,
        ok: (typed) => {
          const made = duplicateForSwap(pending(), source, typed, nowSeconds());
          if (!made) return show();
          if ('refused' in made) {
            const again = { ...form, name: typed };
            return show({ kind: 'nameTaken', text: DUPLICATE_NAME_TAKEN_TEXT, ok: () => show(again), behind: again });
          }
          copies.push(made.doc);
          highlight = made.id;
          show();
        },
        cancel: () => show(),
      };
      show(form);
    };
    show();
  };

  return { editSymbolsEnabled: levelsOpen || !!alvo, inside: levelsOpen, editSymbolsCommand, enterIsolated, enterInPlace, exitTo, dropFromLibrary, dropFromForeignLibrary, openNewSymbol, openSwap, openDuplicateSymbol, swapEnabled: target !== null };
}

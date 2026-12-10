// A fiação do Find and Replace com o App: guarda o estado do painel (do programa) e a sessão de busca (do documento), chama o core e devolve ao
// App o que pôr (navegar até o achado, trocar o documento, gravar um passo por troca, mostrar o aviso). Nenhuma regra mora aqui: está em
// core/findReplace.ts. Precedente: symbolEditActions.ts.
import { useRef, useState } from 'react';
import type { Doc } from '../core/document';
import type { FontEnvironment } from '../core/text/fonts';
import {
  EMPTY_FIND_SESSION,
  END_REACHED_TEXT,
  FACTORY_FIND_PANEL,
  NO_ITEMS_TEXT,
  findAllCommand,
  findNextCommand,
  findOptions,
  panelForDocument,
  replaceAllCommand,
  replaceCommand,
  sessionOnReopen,
  type FindPanelState,
  type FindResult,
  type FindSession,
  type FindStop,
  type ReplaceStep,
  type settleForSearch,
} from '../core/findReplace';

type Settled = ReturnType<typeof settleForSearch>;

export interface FindReplaceApi {
  panel: FindPanelState;
  session: FindSession;
  setPanel: (patch: Partial<FindPanelState>) => void;
  findNext: () => void;
  findAll: () => void;
  replace: () => void;
  replaceAll: () => void;
  /** Clicar numa linha só a pinta de azul (não navega: não como o original). */
  selectRow: (i: number) => void;
  /** O painel foi reaberto: a lista fica e a barra volta a Ready. */
  reopened: () => void;
  /** New, Open e Close: a lista começa vazia e os Names que não existem no documento novo voltam a nada escolhido. */
  reset: (doc?: Doc) => void;
}

interface Args {
  /** O documento real como o Save o grava (savedDocument): Find All procura nele sem mudar o estado. */
  doc: Doc;
  searchDoc: () => Doc;
  /** O índice real da cena atual. */
  scene: () => number;
  /** As fontes (páginas Text e Font). */
  env: () => FontEnvironment;
  /** A edição de símbolo e a no lugar fechadas e as seleções com edição fundidas (settleForSearch com o estado de agora). */
  settle: () => Settled;
  /** Vai ao achado: a cena, a edição do símbolo, a camada, o quadro e a seleção. */
  goTo: (settled: Settled, stop: FindStop) => void;
  /** Grava um passo por troca e põe o documento do último; com `stop` vai ao próximo achado, sem ele fica onde estava, sem seleção. */
  applyReplace: (settled: Settled, steps: readonly ReplaceStep[], stop: FindStop | null) => void;
  /** O aviso modal com OK. */
  alert: (text: string) => void;
  /** Tocando, o comando para a reprodução antes de agir. */
  halt: () => void;
}

export function useFindReplace(args: Args): FindReplaceApi {
  const latest = useRef(args);
  latest.current = args;
  // O painel é do programa (enquanto o app roda); a sessão é do documento.
  const [rawPanel, setRawPanel] = useState<FindPanelState>(FACTORY_FIND_PANEL);
  const [session, setSession] = useState<FindSession>(EMPTY_FIND_SESSION);
  // As refs deixam os comandos (chamados pelo teclado, de fora do render) ler o estado mais novo.
  const panelRef = useRef(rawPanel);
  const sessionRef = useRef(session);
  // Os Names que o documento não tem mais (item apagado da Library) voltam a nada escolhido.
  const panel = panelForDocument(rawPanel, args.doc);
  panelRef.current = panel;
  sessionRef.current = session;

  const put = (next: FindSession) => {
    sessionRef.current = next;
    setSession(next);
  };
  const options = () => findOptions(panelRef.current, latest.current.scene(), latest.current.env());
  /** Os avisos e a sessão que o resultado pede; devolve o efeito para quem precisa agir mais. */
  const settleResult = (result: FindResult): FindResult['effect'] => {
    put(result.session);
    const { effect } = result;
    if (effect.kind === 'noItems') latest.current.alert(NO_ITEMS_TEXT);
    else if (effect.kind === 'endReached') latest.current.alert(END_REACHED_TEXT);
    return effect;
  };

  return {
    panel,
    session,
    setPanel: (patch) => {
      setRawPanel((p) => ({ ...p, ...patch }));
    },
    findNext: () => {
      const a = latest.current;
      a.halt();
      // Parar num achado troca o estado do App: o achado e a seleção saem do mesmo documento em que o App vai pousar.
      const settled = a.settle();
      const effect = settleResult(findNextCommand(settled.real, options(), sessionRef.current));
      if (effect.kind === 'stop') a.goTo(settled, effect.stop);
    },
    findAll: () => {
      const a = latest.current;
      a.halt();
      settleResult(findAllCommand(a.searchDoc(), options(), sessionRef.current));
    },
    replace: () => {
      const a = latest.current;
      a.halt();
      const settled = a.settle();
      const effect = settleResult(replaceCommand(settled.real, options(), sessionRef.current));
      if (effect.kind === 'replaced') a.applyReplace(settled, effect.steps, effect.stop);
    },
    replaceAll: () => {
      const a = latest.current;
      a.halt();
      const settled = a.settle();
      const effect = settleResult(replaceAllCommand(settled.real, options(), sessionRef.current));
      if (effect.kind === 'replaced') a.applyReplace(settled, effect.steps, effect.stop);
    },
    selectRow: (i) => {
      if (i >= 0 && i < sessionRef.current.rows.length) put({ ...sessionRef.current, selectedRow: i });
    },
    reopened: () => put(sessionOnReopen(sessionRef.current)),
    reset: (doc) => {
      put(EMPTY_FIND_SESSION);
      if (doc) setRawPanel((p) => panelForDocument(p, doc));
    },
  };
}

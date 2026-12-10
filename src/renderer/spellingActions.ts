// A fiação do Check Spelling e da Spelling Setup com o App: carrega a Setup, os dicionários e o dicionário pessoal, chama o core, e devolve ao App o que
// pôr (navegar até o campo, gravar um passo por troca) e à interface as janelas. Nenhuma regra mora aqui: está em core/spell/.
// Precedente: findReplaceActions.ts.
import { useRef, useState } from 'react';
import type { settleForSearch } from '../core/findReplace';
import type { FontEnvironment } from '../core/text/fonts';
import { createSpellChecker, type SpellChecker } from '../core/spell/checker';
import { parseHunspell, type HunspellDictionary } from '../core/spell/hunspell';
import { addPersonalWord, personalFileText, personalWords } from '../core/spell/personal';
import type { SpellSelection } from '../core/spell/places';
import {
  SPELL_MESSAGES,
  answerSpellCheck,
  startSpellCheck,
  type SpellAnswer,
  type SpellChange,
  type SpellInput,
  type SpellOutcome,
  type SpellRun,
  type SpellStop,
} from '../core/spell/session';
import { confirmSpellingSetup, parseSpellingSetup, serializeSpellingSetup, type SpellingSetup } from '../core/spell/setup';

type Settled = ReturnType<typeof settleForSearch>;
type WordPrompt = Extract<SpellOutcome['prompt'], { kind: 'word' }>;

/** O que a janela Check Spelling (ou a pergunta, ou o aviso) mostra. */
export type SpellingUi =
  | { readonly kind: 'check'; readonly prompt: WordPrompt; readonly changeTo: string; readonly picked: number }
  | { readonly kind: 'ask'; readonly which: 'selectionDone' | 'endReached' }
  | { readonly kind: 'alert'; readonly text: string };

export interface SpellingSetupDialog {
  readonly draft: SpellingSetup;
  readonly available: readonly string[];
  readonly defaultPath: string;
  /** Aberta pelo botão Setup... da janela Check Spelling (o OK recomeça na palavra atual). */
  readonly fromCheck: boolean;
}

export interface SpellingDialogState {
  readonly ui: SpellingUi | null;
  readonly setup: SpellingSetupDialog | null;
  /** Edit Personal Dictionary, por cima da Setup. */
  readonly personal: { readonly path: string; readonly text: string } | null;
}

export type SpellingButton = 'ignore' | 'ignoreAll' | 'add' | 'change' | 'changeAll' | 'delete' | 'close' | 'yes' | 'no';

export interface SpellingApi {
  state: SpellingDialogState;
  /** Text > Check Spelling... */
  checkSpelling: () => void;
  /** Text > Spelling Setup... */
  openSetup: () => void;
  setChangeTo: (text: string) => void;
  pickSuggestion: (index: number) => void;
  press: (button: SpellingButton) => void;
  openSetupFromCheck: () => void;
  dismissAlert: () => void;
  setupChange: (draft: SpellingSetup) => void;
  setupOk: () => void;
  setupCancel: () => void;
  setupBrowse: () => void;
  setupEditPersonal: () => void;
  personalChange: (text: string) => void;
  personalOk: () => void;
  personalCancel: () => void;
  /** Novo documento, abrir e fechar: a verificação em andamento acaba. */
  reset: () => void;
}

interface Args {
  /** O índice real da cena atual. */
  scene: () => number;
  env: () => FontEnvironment;
  /** A edição de símbolo e a no lugar fechadas e as seleções com edição fundidas (settleForSearch com o estado de agora). */
  settle: () => Settled;
  /** O que está selecionado agora (a seleção do quadro, o campo em edição e os níveis abertos no lugar); null = nada que conte (ou edição isolada de símbolo). */
  selection: () => SpellSelection | null;
  /** Vai ao campo da palavra: a cena, a entrada no símbolo e no grupo, a camada, o quadro e o campo em edição com a palavra selecionada. */
  goTo: (settled: Settled, stop: SpellStop) => void;
  /** Grava um passo por troca; com `stop` vai ao campo da próxima palavra, sem ele fica onde estava. */
  applyChanges: (settled: Settled, changes: readonly SpellChange[], stop: SpellStop | null) => void;
  /** Tocando, o comando para a reprodução antes de agir. */
  halt: () => void;
}

const EMPTY: SpellingDialogState = { ui: null, setup: null, personal: null };

interface Loaded {
  available: readonly string[];
  setup: SpellingSetup;
  defaultPath: string;
}

export function useSpelling(args: Args): SpellingApi {
  const latest = useRef(args);
  latest.current = args;
  const [state, setStateRaw] = useState<SpellingDialogState>(EMPTY);
  const stateRef = useRef(state);
  stateRef.current = state;
  const setState = (next: SpellingDialogState) => {
    stateRef.current = next;
    setStateRaw(next);
  };
  const patch = (change: Partial<SpellingDialogState>) => setState({ ...stateRef.current, ...change });

  const loaded = useRef<Loaded | null>(null);
  const dictionaries = useRef(new Map<string, HunspellDictionary>());
  const personal = useRef<{ path: string; text: string }>({ path: '', text: '' });
  const run = useRef<SpellRun | null>(null);

  /** A Setup do programa, os ids que existem e o caminho padrão do pessoal: lidos uma vez. */
  const ensureLoaded = async (): Promise<Loaded> => {
    if (loaded.current) return loaded.current;
    const bridge = window.host;
    const available = (await bridge?.listDictionaries?.()) ?? [];
    const text = (await bridge?.getSpellingSetup?.()) ?? null;
    const defaultPath = (await bridge?.personalDictionaryDefaultPath?.()) ?? '';
    loaded.current = { available, setup: parseSpellingSetup(text, available), defaultPath };
    return loaded.current;
  };
  const ensureDictionaries = async (ids: readonly string[]) => {
    for (const id of ids) {
      if (dictionaries.current.has(id)) continue;
      const files = await window.host?.loadDictionary?.(id);
      if (files) dictionaries.current.set(id, parseHunspell(files.aff, files.dic));
    }
  };
  /** O arquivo do pessoal como está agora (pode ter sido mexido de fora); faltando, o main cria vazio. */
  const refreshPersonal = async (l: Loaded) => {
    const path = l.setup.personalPath ?? l.defaultPath;
    const text = path === '' ? '' : ((await window.host?.readPersonalDictionary?.(path)) ?? '');
    personal.current = { path, text };
  };
  const checkerOf = (setup: SpellingSetup): SpellChecker =>
    createSpellChecker(setup.dictionaries.flatMap((id) => dictionaries.current.get(id) ?? []), personalWords(personal.current.text));
  const inputOf = (settled: Settled, setup: SpellingSetup): SpellInput => ({
    doc: settled.real,
    setup,
    checker: checkerOf(setup),
    currentScene: latest.current.scene(),
    env: latest.current.env(),
  });

  /** Põe o resultado: a palavra do Add no arquivo, os passos de Desfazer, o palco e a janela que o `prompt` pede. */
  const present = (outcome: SpellOutcome, settled: Settled) => {
    const a = latest.current;
    if (outcome.addWord !== undefined) {
      const text = addPersonalWord(personal.current.text, outcome.addWord);
      personal.current = { ...personal.current, text };
      if (personal.current.path !== '') window.host?.writePersonalDictionary?.(personal.current.path, text);
    }
    run.current = outcome.run;
    const prompt = outcome.prompt;
    // Só o campo da palavra move o palco (Select text on stage, camada visível e destravada); o resto fica onde está.
    const stop = prompt.kind === 'word' && prompt.stop?.select ? prompt.stop : null;
    if (outcome.changes.length > 0) a.applyChanges(settled, outcome.changes, stop);
    else if (stop) a.goTo(settled, stop);
    switch (prompt.kind) {
      case 'word':
        patch({ ui: { kind: 'check', prompt, changeTo: prompt.changeTo, picked: prompt.suggestions.length > 0 ? 0 : -1 } });
        break;
      case 'selectionDone':
      case 'endReached':
        patch({ ui: { kind: 'ask', which: prompt.kind } });
        break;
      case 'completed':
      case 'nothing':
        patch({ ui: { kind: 'alert', text: SPELL_MESSAGES[prompt.kind] } });
        break;
      case 'closed':
        patch({ ui: null });
        break;
    }
  };

  const answer = async (answerNow: SpellAnswer) => {
    const a = latest.current;
    const current = run.current;
    const l = loaded.current;
    if (!current || !l) return;
    a.halt();
    const settled = a.settle();
    present(answerSpellCheck(inputOf(settled, l.setup), current, answerNow), settled);
  };

  const finishSetup = async (confirmed: SpellingSetup, fromCheck: boolean) => {
    const l = await ensureLoaded();
    loaded.current = { ...l, setup: confirmed };
    window.host?.setSpellingSetup?.(serializeSpellingSetup(confirmed));
    await ensureDictionaries(confirmed.dictionaries);
    await refreshPersonal(loaded.current);
    patch({ setup: null, personal: null });
    if (fromCheck) void answer({ kind: 'setup' });
  };

  const openSetupDialog = async (fromCheck: boolean) => {
    const l = await ensureLoaded();
    patch({ setup: { draft: l.setup, available: l.available, defaultPath: l.defaultPath, fromCheck } });
  };

  return {
    state,
    checkSpelling: () => {
      void (async () => {
        const a = latest.current;
        a.halt();
        const l = await ensureLoaded();
        await ensureDictionaries(l.setup.dictionaries);
        await refreshPersonal(l);
        const settled = latest.current.settle();
        present(startSpellCheck(inputOf(settled, l.setup), latest.current.selection()), settled);
      })();
    },
    openSetup: () => void openSetupDialog(false),
    setChangeTo: (text) => {
      const ui = stateRef.current.ui;
      if (ui?.kind === 'check') patch({ ui: { ...ui, changeTo: text } });
    },
    pickSuggestion: (index) => {
      const ui = stateRef.current.ui;
      if (ui?.kind !== 'check' || ui.prompt.duplicate) return;
      const suggestion = ui.prompt.suggestions[index];
      if (suggestion !== undefined) patch({ ui: { ...ui, picked: index, changeTo: suggestion } });
    },
    press: (button) => {
      const ui = stateRef.current.ui;
      if (ui?.kind === 'check') {
        const to = ui.changeTo;
        switch (button) {
          case 'ignore':
            return void answer({ kind: 'ignore' });
          case 'ignoreAll':
            return void answer({ kind: 'ignoreAll' });
          case 'add':
            return void answer({ kind: 'add' });
          case 'change':
            return void answer({ kind: 'change', to });
          case 'changeAll':
            return void answer({ kind: 'changeAll', to });
          case 'delete':
            return void answer({ kind: 'delete' });
          case 'close':
            return void answer({ kind: 'close' });
          default:
            return;
        }
      }
      if (ui?.kind === 'ask' && (button === 'yes' || button === 'no')) void answer({ kind: button });
    },
    openSetupFromCheck: () => void openSetupDialog(true),
    dismissAlert: () => patch({ ui: null }),
    setupChange: (draft) => {
      const s = stateRef.current.setup;
      if (s) patch({ setup: { ...s, draft } });
    },
    setupOk: () => {
      const s = stateRef.current.setup;
      if (s) void finishSetup(confirmSpellingSetup(s.draft), s.fromCheck);
    },
    setupCancel: () => patch({ setup: null, personal: null }),
    setupBrowse: () => {
      const s = stateRef.current.setup;
      if (!s) return;
      void window.host?.browsePersonalDictionary?.(s.draft.personalPath ?? s.defaultPath).then((path) => {
        const now = stateRef.current.setup;
        if (path && now) patch({ setup: { ...now, draft: { ...now.draft, personalPath: path === now.defaultPath ? null : path } } });
      });
    },
    setupEditPersonal: () => {
      const s = stateRef.current.setup;
      if (!s) return;
      const path = s.draft.personalPath ?? s.defaultPath;
      void (async () => {
        const text = path === '' ? '' : ((await window.host?.readPersonalDictionary?.(path)) ?? '');
        patch({ personal: { path, text } });
      })();
    },
    personalChange: (text) => {
      const p = stateRef.current.personal;
      if (p) patch({ personal: { ...p, text } });
    },
    personalOk: () => {
      const p = stateRef.current.personal;
      if (!p) return;
      const text = personalFileText(p.text);
      if (p.path !== '') window.host?.writePersonalDictionary?.(p.path, text);
      if (p.path === personal.current.path) personal.current = { path: p.path, text };
      patch({ personal: null });
    },
    personalCancel: () => patch({ personal: null }),
    reset: () => {
      run.current = null;
      setState(EMPTY);
    },
  };
}

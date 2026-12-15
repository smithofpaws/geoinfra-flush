// A fiação das Preferences (Edit > Preferences...) com o App: o estado do programa lido na partida e gravado a cada OK, e a janela. Nenhuma regra mora aqui:
// o que cada controle vale, a validação do Undo levels e o que o OK devolve estão em core/preferences.ts. O OK não grava passo de
// Desfazer nem marca o documento. Precedente: documentPropertiesActions.ts, timelineViewActions.ts.
import { useEffect, useRef, useState } from 'react';
import {
  FACTORY_PREFERENCES,
  confirmPrefsDialog,
  openPrefsDialog,
  parsePreferences,
  rememberToolOrientation,
  runOriginalInterface,
  serializePreferences,
  setExtraFolderDir,
  setOnLaunch as withOnLaunch,
  withThemePref,
  type Preferences,
  type PrefsDialog,
} from '../core/preferences';
import type { TextOrientation } from '../core/text/field';
import type { ThemePref } from '../core/uiTheme';
import type { OnLaunch } from '../core/welcome';
import { setTooltipsEnabled } from './tooltips';

/**
 * A caixa da área do palco da janela principal, em px de conteúdo (da faixa das abas para baixo): onde o Test Movie em aba (Open test movie in tabs) se põe, como no
 * O original. null se a área não existe.
 */
export function stageAreaBox(): { x: number; y: number; width: number; height: number } | null {
  const area = document.querySelector('.stage-area');
  const tabs = area?.querySelector('.document-tabs');
  if (!area || !tabs) return null;
  const a = area.getBoundingClientRect();
  const t = tabs.getBoundingClientRect();
  return { x: Math.round(a.left), y: Math.round(t.bottom), width: Math.round(a.width), height: Math.round(a.bottom - t.bottom) };
}

export interface PreferencesActions {
  /** As preferências de agora (a fábrica até o arquivo chegar). */
  prefs: Preferences;
  /** O arquivo do programa já foi lido (ou um gesto já gravou): só então o servidor MCP abre, senão a porta de fábrica abriria por um instante. */
  loaded: boolean;
  /** A janela aberta (null = fechada). */
  dialog: PrefsDialog | null;
  /** Ctrl+U e Edit > Preferences...: abre sempre em General. */
  open(): void;
  change(next: PrefsDialog): void;
  /** OK: o aviso (files.tell) e a janela continua, ou aplica, grava o arquivo e fecha. */
  ok(): Promise<void>;
  /** Cancel e Esc: descarta tudo. */
  cancel(): void;
  /** Trocar a orientação da ferramenta Text no Properties substitui a partida da próxima sessão (as caixas da página Text ficam como estão). */
  rememberTextOrientation(orientation: TextOrientation): void;
  /** O Don't show again da tela inicial grava o On launch fora da janela (sem passo de Desfazer, sem o `applied`: a tela continua como está). */
  setOnLaunch(onLaunch: OnLaunch): void;
  /** O seletor da barra: grava a escolha fora da janela (sem passo de Desfazer, sem o `applied`, como setOnLaunch); o tema muda pelo useUiTheme. */
  setTheme(theme: ThemePref): void;
  /** Browse... de uma linha da página Flush; relê a janela depois do await (pode ter fechado). */
  browseFolder(key: 'openFolder' | 'exportFolder'): Promise<void>;
}

interface Args {
  tell(message: string): Promise<void>;
  /** As preferências mudaram (o OK, ou o arquivo que chegou na partida): o App aplica o que mora nele (o limite do histórico). */
  applied(prev: Preferences, next: Preferences): void;
  /** Lote e e2e (LaunchInfo.originalInterface) partem com "Hide features unavailable", "Show theme switcher" e "Stroke hinting on by default" desmarcadas; o OK da janela vale como marcado. */
  originalInterface?: boolean;
}

export function usePreferences(args: Args): PreferencesActions {
  const [prefs, setPrefs] = useState<Preferences>(() => runOriginalInterface(FACTORY_PREFERENCES, args.originalInterface === true));
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const [dialog, setDialog] = useState<PrefsDialog | null>(null);
  const [loaded, setLoaded] = useState(false);
  const dialogRef = useRef<PrefsDialog | null>(null);
  dialogRef.current = dialog;
  // Mudado antes de o arquivo chegar: vale o gesto, não a leitura antiga.
  const touched = useRef(false);
  // O gesto que chega depois do evento que o criou lê sempre o estado de agora.
  const latest = useRef(args);
  latest.current = args;

  useEffect(() => {
    let alive = true;
    if (!window.host?.getPreferences) setLoaded(true);
    void window.host?.getPreferences?.().then((text) => {
      if (!alive) return;
      setLoaded(true);
      if (touched.current) return;
      const loaded = runOriginalInterface(parsePreferences(text), latest.current.originalInterface === true);
      const prev = prefsRef.current;
      prefsRef.current = loaded;
      setPrefs(loaded);
      latest.current.applied(prev, loaded);
    });
    return () => {
      alive = false;
    };
  }, []);

  // As dicas da interface seguem a caixa Show tooltips.
  useEffect(() => {
    setTooltipsEnabled(prefs.showTooltips);
  }, [prefs.showTooltips]);

  return {
    prefs,
    loaded,
    dialog,
    open: () => {
      if (dialogRef.current) return;
      const next = openPrefsDialog(prefsRef.current);
      dialogRef.current = next;
      setDialog(next);
    },
    change: (next) => {
      dialogRef.current = next;
      setDialog(next);
    },
    ok: async () => {
      const d = dialogRef.current;
      if (!d) return;
      const r = confirmPrefsDialog(d);
      if (!r.ok) {
        await latest.current.tell(r.alert);
        return;
      }
      const prev = prefsRef.current;
      touched.current = true;
      setLoaded(true);
      prefsRef.current = r.prefs;
      setPrefs(r.prefs);
      dialogRef.current = null;
      setDialog(null);
      window.host?.setPreferences?.(serializePreferences(r.prefs));
      latest.current.applied(prev, r.prefs);
    },
    cancel: () => {
      dialogRef.current = null;
      setDialog(null);
    },
    browseFolder: async (key) => {
      const d = dialogRef.current;
      if (!d) return;
      const picked = await window.host?.showFolderDialog?.(d.draft.extras.options[key].dir || null);
      const now = dialogRef.current;
      if (picked == null || !now) return;
      const next = setExtraFolderDir(now, key, picked);
      dialogRef.current = next;
      setDialog(next);
    },
    setOnLaunch: (onLaunch) => {
      const next = withOnLaunch(prefsRef.current, onLaunch);
      if (next === prefsRef.current) return;
      touched.current = true;
      setLoaded(true);
      prefsRef.current = next;
      setPrefs(next);
      window.host?.setPreferences?.(serializePreferences(next));
    },
    setTheme: (theme) => {
      const next = withThemePref(prefsRef.current, theme);
      if (next === prefsRef.current) return;
      touched.current = true;
      setLoaded(true);
      prefsRef.current = next;
      setPrefs(next);
      window.host?.setPreferences?.(serializePreferences(next));
    },
    rememberTextOrientation: (orientation) => {
      const next = rememberToolOrientation(prefsRef.current, orientation);
      if (next === prefsRef.current) return;
      touched.current = true;
      setLoaded(true);
      prefsRef.current = next;
      setPrefs(next);
      window.host?.setPreferences?.(serializePreferences(next));
    },
  };
}

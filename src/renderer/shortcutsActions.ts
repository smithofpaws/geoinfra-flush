// A fiação do Edit > Keyboard Shortcuts: lê e grava keyboard-shortcuts.json (preferência do programa; precedente toolsPanelActions.ts),
// guarda o conjunto de atalhos de agora e a janela aberta. Nenhuma regra mora aqui (core/shortcuts.ts, shortcutsDialog.ts). Nada disto é gesto do
// documento: sem checkpoint, sem asterisco, sem linha no History.
import { useEffect, useRef, useState } from 'react';
import {
  FACTORY_SHORTCUT_PREFS,
  activeShortcutSet,
  parseShortcutPrefs,
  serializeShortcutPrefs,
  shortcutSetHtml,
  type ShortcutPrefs,
  type ShortcutSet,
} from '../core/shortcuts';
import { confirmShortcutsDialog, openShortcutsDialog, type ShortcutsDialog } from '../core/shortcutsDialog';

export interface KeyboardShortcutsActions {
  /** O conjunto atual (o de fábrica até o arquivo chegar). */
  readonly set: ShortcutSet;
  /** A janela aberta (null = fechada). */
  readonly dialog: ShortcutsDialog | null;
  /** Edit > Keyboard Shortcuts...: abre com os conjuntos de agora; com a janela já aberta, nada. */
  open(hidden?: ReadonlySet<string>): void;
  change(next: ShortcutsDialog): void;
  /** OK: grava os conjuntos e o atual em keyboard-shortcuts.json (sempre) e fecha. */
  ok(): void;
  /** Cancel e Esc: descarta tudo desde a abertura. */
  cancel(): void;
  /** Export Set as HTML: o Save As do sistema e a página do conjunto como está na janela; o Cancel do Save As não faz nada. */
  exportHtml(): Promise<void>;
}

export function useKeyboardShortcuts(): KeyboardShortcutsActions {
  const [prefs, setPrefs] = useState<ShortcutPrefs>(FACTORY_SHORTCUT_PREFS);
  const prefsRef = useRef(prefs);
  const [dialog, setDialog] = useState<ShortcutsDialog | null>(null);
  const dialogRef = useRef<ShortcutsDialog | null>(null);
  // Se o usuário deu OK antes de o arquivo chegar, o que ela fez vale.
  const touched = useRef(false);

  const putPrefs = (next: ShortcutPrefs) => {
    prefsRef.current = next;
    setPrefs(next);
  };
  const putDialog = (next: ShortcutsDialog | null) => {
    dialogRef.current = next;
    setDialog(next);
  };

  useEffect(() => {
    let alive = true;
    void window.host?.getShortcuts?.().then((text) => {
      if (alive && !touched.current) putPrefs(parseShortcutPrefs(text));
    });
    return () => {
      alive = false;
    };
  }, []);

  return {
    set: activeShortcutSet(prefs),
    dialog,
    open: (hidden) => {
      if (!dialogRef.current) putDialog(openShortcutsDialog(prefsRef.current, hidden));
    },
    change: (next) => putDialog(next),
    ok: () => {
      const d = dialogRef.current;
      if (!d) return;
      touched.current = true;
      const next = confirmShortcutsDialog(d);
      putPrefs(next);
      // Grava no OK mesmo quando nada mudou (o original também grava o atual).
      window.host?.setShortcuts?.(serializeShortcutPrefs(next));
      putDialog(null);
    },
    cancel: () => putDialog(null),
    exportHtml: async () => {
      const d = dialogRef.current;
      const api = window.host;
      if (!d || !api) return;
      const set = d.sets.find((s) => s.name === d.current);
      if (!set) return;
      const path = await api.showExportDialog('Shortcuts.html', [{ name: 'HTML Files (*.htm, *.html)', extensions: ['htm', 'html'] }, { name: 'All Files (*.*)', extensions: ['*'] }], 'Export Set as HTML');
      if (!path) return;
      const wrote = await api.writeFile(path, shortcutSetHtml(set));
      if (!wrote.ok) console.log(`shortcuts: não gravou ${path}: ${wrote.message}`);
    },
  };
}

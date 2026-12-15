import { Fragment, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { BrandLogo, Icon } from '../icons';
import { recentMenuLabels } from '../../core/recent';
import type { WorkspaceMenuItem } from '../../core/workspaces';
import { MENUS, type MenuEntry } from '../menus';
import type { GoToCommand, goToMenu } from '../../core/scenes';
import type { DocumentMenuItem } from '../../core/openDocuments';
import type { PublishPreviewItem, PublishPreviewMenuItem } from '../../core/publishPreview';
import { TEXT_SIZE_ITEMS, type TextFontMenuItem } from '../../core/text/textMenu';
import { APP_NAME } from '../../core/packaging';
import { THEME_SWITCHER_LABELS, themeMenuStep, themeSwitcherMenu, type ThemeMenuKey } from '../../core/themeSwitcher';
import type { ThemePref } from '../../core/uiTheme';

interface AppBarProps {
  /** A barra de agora (sem documento: a curta ao abrir o programa ou a completa depois de fechar o último, noDocumentMenus); ausente = MENUS. */
  menus?: readonly { readonly label: string; readonly items: readonly MenuEntry[] }[];
  /** Sem documento: os itens dos submenus montados aqui (Go to, Publish Preview, Font e Size) ficam cinza; Open Recent e Workspace continuam. */
  noDocument?: boolean;
  /** O botão do workspace e a lista dele (a mesma do Window > Workspace); `onPick` nunca passa pelo onCommand(label). */
  workspace: { label: string; items: readonly WorkspaceMenuItem[]; onPick: (item: WorkspaceMenuItem) => void };
  /** O seletor de tema à esquerda do workspace (null = oculto: caixa desligada, caixa do Flush desmarcada, preferências ainda não lidas, ou lote/e2e na interface do original). */
  theme: { readonly pref: ThemePref; readonly onPick: (pref: ThemePref) => void } | null;
  onCommand: (label: string) => void;
  /** Os documentos abertos no fim do menu Window ("<n> <nome>", na ordem de abertura, marca no da frente); nunca passa pelo onCommand(label), como o Workspace. */
  documents: { items: readonly DocumentMenuItem[]; onPick: (id: number) => void };
  /** View > Go to: os quatro itens (cinza nas pontas e na edição de símbolo), a lista das cenas com a marca na atual; nunca passa pelo onCommand(label), como o Workspace. */
  goTo: ReturnType<typeof goToMenu> & { onCommand: (cmd: GoToCommand) => void; onPick: (index: number) => void };
  /** File > Publish Preview: os itens de publishPreviewMenu; nunca passa pelo onCommand(label), como o Go to. */
  publishPreview: { items: readonly PublishPreviewMenuItem[]; onPick: (item: PublishPreviewItem) => void };
  /** Text > Font: as famílias (dispositivo, japonesas, instaladas; a atual marcada) e o que escolher faz (família, ou família ▸ estilo); nunca passa pelo onCommand(label). */
  textFont: { items: readonly TextFontMenuItem[]; onPick: (family: string, style: string | null) => void };
  /** Caminhos completos do Open Recent; os rótulos saem de recentMenuLabels. */
  recentFiles: readonly string[];
  onOpenRecent: (path: string) => void;
  /** Enter no campo de busca da barra: abre a ajuda filtrada pelo texto (vazio = a página inteira). */
  onHelpSearch: (text: string) => void;
  /** Rótulos marcados: itens de submenu (Free Transform com a ferramenta ativa) e do primeiro nível (Loop Playback, Enable Live Preview). */
  checkedLabels: ReadonlySet<string>;
  /** Rótulos desabilitados pelo estado do documento: de submenu (Combine Objects sem seleção suficiente) e do primeiro nível (os cinco do Control com 1 quadro). */
  disabledLabels: ReadonlySet<string>;
  /** Itens que não aparecem (Remove Tween sem tween no trecho tocado). */
  hiddenLabels?: ReadonlySet<string>;
  /** Rótulo mostrado no lugar do item (Play → Stop durante a reprodução); onCommand continua recebendo o rótulo original. */
  labelOverrides?: ReadonlyMap<string, string>;
  /** O texto à direita de cada item, a 1ª tecla do comando no conjunto escolhido em Edit > Keyboard Shortcuts: [menu, item] ou [menu, submenu, item]; undefined = sem atalho. */
  shortcutText: (path: readonly string[]) => string | undefined;
  /** Um menu abriu ou fechou: o App não deixa o Esc parar a reprodução com um menu aberto (u-menu). */
  onOpenChange?: (open: boolean) => void;
}

/** Distância de um menu ao seguinte no original (px, do print; Control, Window e Help sem os dois menus removidos): a posição de cada título é a dele. */
const MENU_PITCH: Readonly<Record<string, number>> = { File: 34, Edit: 36, View: 43, Insert: 46, Modify: 53, Text: 39, Control: 58, Window: 62 };

/** Barra do aplicativo: marca, menus e seletor de workspace. A área vazia arrasta a janela. */
export function AppBar({ menus = MENUS, noDocument = false, workspace, theme, onCommand, documents, goTo, publishPreview, textFont, recentFiles, onOpenRecent, onHelpSearch, checkedLabels, disabledLabels, hiddenLabels, labelOverrides, onOpenChange, shortcutText }: AppBarProps) {
  const [open, setOpen] = useState<number | null>(null);
  /** Rótulo do item com submenu que está aberto (passar o mouse ou clicar abre, sem fechar o menu). */
  const [sub, setSub] = useState<string | null>(null);
  /** A família do Text > Font com o submenu de estilos aberto. */
  const [fontSub, setFontSub] = useState<string | null>(null);
  const recentLabels = recentMenuLabels(recentFiles);
  const barRef = useRef<HTMLDivElement>(null);
  const [wsOpen, setWsOpen] = useState(false);
  const wsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!wsOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!wsRef.current?.contains(e.target as Node)) setWsOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setWsOpen(false);
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [wsOpen]);
  const [themeOpen, setThemeOpen] = useState(false);
  const themeRef = useRef<HTMLDivElement>(null);
  const themeButtonRef = useRef<HTMLButtonElement>(null);
  const themeItems = useRef<(HTMLButtonElement | null)[]>([]);
  const themeMenu = theme ? themeSwitcherMenu(theme.pref) : [];
  useEffect(() => {
    if (!themeOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!themeRef.current?.contains(e.target as Node)) setThemeOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [themeOpen]);
  // O seletor some (caixa desmarcada pela janela de Preferences): a lista não fica aberta para quando ele voltar.
  useEffect(() => {
    if (!theme) setThemeOpen(false);
  }, [theme]);
  // Ao abrir (mouse ou teclado), o foco vai ao item da escolha de agora.
  useEffect(() => {
    if (!themeOpen) return;
    themeItems.current[themeMenu.findIndex((i) => i.checked)]?.focus();
    // só ao abrir: escolher outro tema fecha a lista
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [themeOpen]);
  const closeThemeMenu = (refocus: boolean) => {
    setThemeOpen(false);
    if (refocus) themeButtonRef.current?.focus();
  };
  /** Teclado do botão e da lista: o que se trata aqui não chega ao ouvinte do App (Enter = Control > Play, espaço = mão, setas = mover a seleção, Esc = soltar a seleção). */
  const onThemeKey = (e: ReactKeyboardEvent, inMenu: boolean) => {
    const key = e.key;
    if (key === 'ArrowDown' || key === 'ArrowUp' || key === 'Home' || key === 'End') {
      if (!inMenu && (key === 'Home' || key === 'End')) return;
      e.preventDefault();
      e.stopPropagation();
      if (!inMenu && !themeOpen) {
        setThemeOpen(true);
        return;
      }
      const at = themeItems.current.findIndex((b) => b !== null && b === document.activeElement);
      themeItems.current[themeMenuStep(at, key as ThemeMenuKey, themeMenu.length)]?.focus();
    } else if (key === 'Enter' || key === ' ') {
      // Abre (no botão) ou escolhe (no item) no keydown, sem esperar o clique nativo do button (que vem do keypress e do keyup): o teclado sintético do roteiro não os manda.
      // O preventDefault evita o clique em dobro; a tecla segurada não repete.
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) (e.target as HTMLElement).closest('button')?.click();
    } else if (inMenu && key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeThemeMenu(true);
    } else if (inMenu && key === 'Tab') {
      e.stopPropagation();
      setThemeOpen(false);
    }
  };

  /** A lista de workspaces (marca no atual); escolher fecha o menu. */
  const workspaceEntries = (close: () => void, withShortcuts = false) =>
    workspace.items.map((item, k) =>
      item.kind === 'separator' ? (
        <div key={k} className="menu-separator" />
      ) : (
        <button
          key={k}
          className={`menu-item${item.kind === 'workspace' && item.checked ? ' checked' : ''}`}
          onClick={() => {
            close();
            workspace.onPick(item);
          }}
        >
          <span>{item.kind === 'workspace' ? item.name : item.label}</span>
          {withShortcuts && <span className="menu-shortcut">{shortcutText(['Window', 'Workspace', item.kind === 'workspace' ? item.name : item.kind === 'new' ? 'New Workspace...' : item.kind === 'manage' ? 'Manage Workspaces...' : ''])}</span>}
        </button>
      ),
    );

  useEffect(() => {
    onOpenChange?.(open !== null);
  }, [open, onOpenChange]);

  useEffect(() => {
    if (open === null) return;
    const onDown = (e: MouseEvent) => {
      if (!barRef.current?.contains(e.target as Node)) setOpen(null);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(null);
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <header className="app-bar" data-layout="appbar">
      <div className="brand" title={APP_NAME} data-layout="appbar.logo"><BrandLogo size={21} /></div>
      <nav className="menu-bar" ref={barRef} data-layout="menubar">
        {menus.map((menu, i) => (
          <div key={menu.label} className="menu-root">
            <button
              className={`menu-title${open === i ? ' open' : ''}`}
              data-layout={`menu.${menu.label}`}
              style={{ minWidth: MENU_PITCH[menu.label] }}
              onMouseDown={() => {
                setSub(null);
                setOpen(open === i ? null : i);
              }}
              onMouseEnter={() => open !== null && setOpen(i)}
            >
              {menu.label}
            </button>
            {open === i && (
              <div className="menu-dropdown" role="menu">
                {menu.items.map((item, j) =>
                  item !== 'separator' && hiddenLabels?.has(item.command ?? item.label) ? null : item === 'separator' ? (
                    <div key={j} className="menu-separator" />
                  ) : item.submenu ? (
                    <div key={j} className="menu-item-wrap">
                      <button
                        className="menu-item"
                        disabled={(item.label === 'Open Recent' && recentFiles.length === 0) || (item.label === 'Go to' && goTo.scenes.length === 0) || disabledLabels.has(item.label)}
                        onMouseEnter={() => setSub(item.label)}
                        onClick={() => setSub(item.label)}
                      >
                        <span>{item.label}</span>
                        <span className="menu-shortcut">▸</span>
                      </button>
                      {sub === item.label && Array.isArray(item.submenu) && (
                        <div className="menu-dropdown menu-submenu" role="menu">
                          {item.submenu.map((entry, k) =>
                            entry === 'separator' ? (
                              <div key={k} className="menu-separator" />
                            ) : (
                              <button
                                key={k}
                                className={`menu-item${checkedLabels.has(entry.command ?? entry.label) ? (entry.radio ? ' checked radio' : ' checked') : ''}`}
                                disabled={entry.disabled || disabledLabels.has(entry.command ?? entry.label)}
                                onClick={() => {
                                  setOpen(null);
                                  setSub(null);
                                  onCommand(entry.command ?? entry.label);
                                }}
                              >
                                <span>{entry.label}</span>
                                <span className="menu-shortcut">{shortcutText([menu.label, item.label, entry.label])}</span>
                              </button>
                            ),
                          )}
                        </div>
                      )}
                      {sub === item.label && item.label === 'Go to' && (
                        <div className="menu-dropdown menu-submenu" role="menu">
                          {goTo.commands.map((c) => (
                            <button
                              key={c.cmd}
                              className="menu-item"
                              disabled={noDocument || !c.enabled}
                              onClick={() => {
                                setOpen(null);
                                setSub(null);
                                goTo.onCommand(c.cmd);
                              }}
                            >
                              <span>{c.label}</span>
                              <span className="menu-shortcut">{shortcutText([menu.label, item.label, c.label])}</span>
                            </button>
                          ))}
                          <div className="menu-separator" />
                          {goTo.scenes.map((sc, k) => (
                            <button
                              key={k}
                              className={`menu-item${sc.checked ? ' checked' : ''}`}
                              disabled={noDocument || sc.index === null}
                              onClick={() => {
                                setOpen(null);
                                setSub(null);
                                if (sc.index !== null) goTo.onPick(sc.index);
                              }}
                            >
                              <span>{sc.name}</span>
                            </button>
                          ))}
                        </div>
                      )}
                      {sub === item.label && item.label === 'Publish Preview' && (
                        <div className="menu-dropdown menu-submenu" role="menu">
                          {publishPreview.items.map((i) => (
                            <button
                              key={i.item}
                              className="menu-item"
                              disabled={noDocument || !i.enabled}
                              onClick={() => {
                                setOpen(null);
                                setSub(null);
                                publishPreview.onPick(i.item);
                              }}
                            >
                              <span>{i.label}</span>
                              <span className="menu-shortcut">{shortcutText([menu.label, item.label, i.item === 'default' ? 'Default - (HTML)' : i.label])}</span>
                            </button>
                          ))}
                        </div>
                      )}
                      {sub === item.label && menu.label === 'Text' && item.label === 'Size' && (
                        <div className="menu-dropdown menu-submenu" role="menu">
                          {TEXT_SIZE_ITEMS.map((n) => (
                            <button
                              key={n}
                              className={`menu-item${checkedLabels.has(`Text Size ${n}`) ? ' checked' : ''}`}
                              disabled={noDocument || disabledLabels.has(`Text Size ${n}`)}
                              onClick={() => {
                                setOpen(null);
                                setSub(null);
                                onCommand(`Text Size ${n}`);
                              }}
                            >
                              <span>{n}</span>
                            </button>
                          ))}
                        </div>
                      )}
                      {sub === item.label && menu.label === 'Text' && item.label === 'Font' && (
                        <div className="menu-dropdown menu-submenu text-font-menu" role="menu" onMouseLeave={() => setFontSub(null)}>
                          {textFont.items.map((f, k) => {
                            const pick = (style: string | null) => {
                              setOpen(null);
                              setSub(null);
                              setFontSub(null);
                              textFont.onPick(f.family, style);
                            };
                            const prev = textFont.items[k - 1];
                            return (
                              <Fragment key={f.family}>
                                {prev && (prev.group !== f.group || prev.script !== f.script) && <div className="menu-separator" />}
                                <div className="menu-item-wrap" onMouseEnter={() => setFontSub(f.styles.length > 1 ? f.family : null)}>
                                  <button className={`menu-item${f.checked ? ' checked' : ''}`} disabled={noDocument} onClick={() => (f.styles.length > 1 ? setFontSub(f.family) : pick(null))}>
                                    <span>{f.label}</span>
                                    {f.styles.length > 1 && <span className="menu-shortcut">▸</span>}
                                  </button>
                                  {fontSub === f.family && f.styles.length > 1 &&
                                    f.styles.map((style) => (
                                      <button key={style} className="menu-item text-font-style" disabled={noDocument} onClick={() => pick(style)}>
                                        <span>{style}</span>
                                      </button>
                                    ))}
                                </div>
                              </Fragment>
                            );
                          })}
                        </div>
                      )}
                      {sub === item.label && item.label === 'Workspace' && (
                        <div className="menu-dropdown menu-submenu" role="menu">
                          {workspaceEntries(() => {
                            setOpen(null);
                            setSub(null);
                          }, true)}
                        </div>
                      )}
                      {sub === item.label && item.label === 'Open Recent' && (
                        <div className="menu-dropdown menu-submenu" role="menu">
                          {recentFiles.map((path, k) => (
                            <button
                              key={path}
                              className="menu-item"
                              title={path}
                              onClick={() => {
                                setOpen(null);
                                setSub(null);
                                onOpenRecent(path);
                              }}
                            >
                              <span>{recentLabels[k]}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  ) : (
                    <button
                      key={j}
                      className={`menu-item${checkedLabels.has(item.command ?? item.label) ? ' checked' : ''}`}
                      disabled={item.disabled || disabledLabels.has(item.command ?? item.label)}
                      onMouseEnter={() => setSub(null)}
                      onClick={() => {
                        setOpen(null);
                        onCommand(item.command ?? item.label);
                      }}
                    >
                      <span>{labelOverrides?.get(item.label) ?? item.label}</span>
                      <span className="menu-shortcut">{shortcutText([menu.label, item.label])}</span>
                    </button>
                  ),
                )}
                {menu.label === 'Window' && documents.items.length > 0 && (
                  <>
                    <div className="menu-separator" />
                    {documents.items.map((doc) => (
                      <button
                        key={doc.id}
                        className={`menu-item${doc.checked ? ' checked' : ''}`}
                        data-document={doc.id}
                        onMouseEnter={() => setSub(null)}
                        onClick={() => {
                          setOpen(null);
                          documents.onPick(doc.id);
                        }}
                      >
                        <span>{doc.label}</span>
                      </button>
                    ))}
                  </>
                )}
              </div>
            )}
          </div>
        ))}
      </nav>
      <div className="app-sep after-menus" data-layout="appbar.sep1" />
      <div className="app-bar-drag">
        <div className="app-bar-switchers">
          {theme && (
            <>
              <div className="app-sep theme-sep" />
              <div className="theme-wrap" ref={themeRef}>
                <button
                  ref={themeButtonRef}
                  className="bar-switcher theme-switcher"
                  aria-haspopup="menu"
                  aria-expanded={themeOpen}
                  onClick={() => setThemeOpen((v) => !v)}
                  onKeyDown={(e) => onThemeKey(e, false)}
                >
                  <span className="theme-switcher-label">{THEME_SWITCHER_LABELS[theme.pref]}</span>
                  <span className="bar-switcher-arrow icon-box">{Icon.comboArrow}</span>
                </button>
                {themeOpen && (
                  <div className="menu-dropdown theme-menu" role="menu" onKeyDown={(e) => onThemeKey(e, true)}>
                    {themeMenu.map((item, k) => (
                      <button
                        key={item.pref}
                        ref={(el) => {
                          themeItems.current[k] = el;
                        }}
                        className={`menu-item${item.checked ? ' checked' : ''}`}
                        role="menuitemradio"
                        aria-checked={item.checked}
                        onClick={() => {
                          closeThemeMenu(true);
                          theme.onPick(item.pref);
                        }}
                      >
                        <span>{item.label}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
          <div className="app-sep" data-layout="appbar.sep2" />
          <div className="workspace-wrap" ref={wsRef}>
            <button className="bar-switcher workspace-switcher" data-layout="appbar.workspace" aria-haspopup="menu" onClick={() => setWsOpen((v) => !v)}>
              <span className="workspace-label" data-layout="appbar.workspace.label">{workspace.label}</span>
              <span className="bar-switcher-arrow workspace-arrow icon-box" data-layout="appbar.workspace.arrow">{Icon.comboArrow}</span>
            </button>
            {wsOpen && (
              <div className="menu-dropdown workspace-menu" role="menu">
                {workspaceEntries(() => setWsOpen(false))}
              </div>
            )}
          </div>
        </div>
      </div>
      <div className="app-sep" style={{ right: 261 }} data-layout="appbar.sep3" />
      <label className="help-search" data-layout="appbar.search">
        {Icon.search}
        <input
          type="search"
          data-layout="appbar.search.edit"
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            onHelpSearch(e.currentTarget.value);
          }}
        />
      </label>
    </header>
  );
}

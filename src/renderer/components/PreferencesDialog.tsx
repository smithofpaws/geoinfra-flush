import { useEffect, useRef, useState } from 'react';
import {
  FOLDER_MODE_LABELS,
  EXTRA_ENABLE_LABEL,
  HIDE_UNAVAILABLE_LABEL,
  STROKE_HINTING_LABEL,
  THEME_SWITCHER_LABEL,
  EXTRA_FOLDER_ROWS,
  folderPathEnabled,
  type FolderMode,
} from '../../core/extraOptions';
import { UPDATE_TEXTS } from '../../core/update';
import {
  EXTRA_CATEGORY,
  PREF_CATEGORIES,
  PREF_PAGES,
  prefCategoriesFor,
  prefControlEnabled,
  prefControlValue,
  prefListItems,
  selectPrefsPage,
  setExtrasEnabled,
  setHideUnavailable,
  setStrokeHintingDefault,
  setThemeSwitcher,
  setMcpEnabled,
  setMcpPortText,
  setAutoRecoveryEnabled,
  setUpdateCheck,
  setAutoRecoveryText,
  setExtraFolderMode,
  setExtraTheme,
  setExtraInterfaceScale,
  THEME_CAPTION,
  THEME_LABELS,
  setPrefControl,
  setPrefFontMappingDefault,
  setUndoText,
  type PrefControl,
  type PrefsDialog as PrefsDialogState,
} from '../../core/preferences';
import type { FontFaceInfo } from '../../core/text/sfnt';
import { THEME_PREFS, parseThemePref } from '../../core/uiTheme';
import { INTERFACE_SCALES, INTERFACE_SCALE_CAPTION, interfaceScaleLabel, parseInterfaceScale } from '../../core/interfaceScale';
import { MCP_LABELS, checkMcpPort, mcpConnectCommand, mcpStatusText, type McpServerStatus } from '../../core/mcp/settings';
import { AUTO_RECOVERY_LABELS } from '../../core/autoRecovery';
import { ColorPicker } from './ColorPicker';
import { RubySlider } from './RubySlider';

interface Props {
  dialog: PrefsDialogState;
  onChange: (next: PrefsDialogState) => void;
  onOk: () => void;
  onCancel: () => void;
  /** Browse... de uma linha da página Flush. */
  onBrowseFolder?: (key: 'openFolder' | 'exportFolder') => void;
  /** Um aviso (Undo levels inválido) está aberto por cima: o teclado é dele, a janela não reage a Esc nem a Enter. */
  suspended?: boolean;
  /** O catálogo de fontes (as listas da página Text: Font mapping default e Style). */
  catalog?: readonly FontFaceInfo[];
  /** O estado de agora do servidor MCP (a linha de estado da página Flush; não é o do rascunho). */
  mcpStatus?: McpServerStatus;
  /** Copy Command: põe o texto na área de transferência do sistema. */
  onCopyText?: (text: string) => void;
}

/** Os textos que ocupam a linha toda (a descrição do importador); os curtos ficam na coluna da esquerda. */
const isWide = (text: string): boolean => text.length > 26;

/**
 * A janela Preferences (o que o original mostra): a lista Category à esquerda, a página à direita, OK e Cancel
 * embaixo. O componente só percorre `PREF_PAGES` e repassa o que se muda: o que cada controle vale, a validação do Undo levels no OK e o que abre em General
 * são do core (`preferences.ts`). Controle fora do escopo é desenhado desabilitado com o valor de fábrica. Enter = OK, Esc = Cancel; modal dentro da janela.
 */
export function PreferencesDialog({ dialog, onChange, onOk, onCancel, onBrowseFolder, suspended = false, catalog = [], mcpStatus = { state: 'off' }, onCopyText }: Props) {
  const [picker, setPicker] = useState<{ id: string; anchor: DOMRect } | null>(null);
  const latest = useRef({ picker, onOk, onCancel, suspended });
  latest.current = { picker, onOk, onCancel, suspended };

  useEffect(() => {
    // A janela pode abrir durante o keydown que a pediu: só vale tecla posterior à abertura.
    const openedAt = performance.now();
    const onKey = (e: KeyboardEvent) => {
      if (e.timeStamp < openedAt) return;
      const now = latest.current;
      // Com o seletor de cor aberto o Esc e o Enter são dele (o Esc o fecha na fase de captura); com o aviso aberto, do aviso.
      if (now.picker || now.suspended) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        now.onCancel();
      } else if (e.key === 'Enter' && !e.repeat) {
        e.preventDefault();
        const target = e.target as HTMLElement | null;
        if (target instanceof HTMLButtonElement) target.click();
        else now.onOk();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const isExtras = dialog.page === 'extras';
  const category = isExtras ? EXTRA_CATEGORY : PREF_CATEGORIES.find((c) => c.id === dialog.page)!;
  const controls = dialog.page === 'extras' ? [] : PREF_PAGES[dialog.page];

  const value = (c: PrefControl) => prefControlValue(dialog.draft, c);

  const control = (c: PrefControl) => {
    const off = c.disabled === true;
    // A lista Style e o tamanho da prévia ficam cinza conforme outro controle, mas guardam o valor de verdade.
    const gray = !prefControlEnabled(c, dialog.draft);
    if (c.kind === 'check') {
      return (
        <label className={`prefs-check${gray ? ' disabled' : ''}`}>
          <input type="checkbox" data-field={c.id} disabled={gray} checked={value(c) === true} onChange={(e) => onChange(setPrefControl(dialog, c.id, e.target.checked))} />
          {c.label}
        </label>
      );
    }
    if (c.kind === 'button') {
      return (
        <button type="button" className="modal-button prefs-push" data-field={c.id} disabled={off}>
          {c.label}
        </button>
      );
    }
    if (c.kind === 'list') {
      const current = String(value(c) ?? '');
      const items = c.items ?? [];
      const dynamic = prefListItems(c, dialog.draft, catalog);
      return (
        <span className="prefs-line">
          <select
            className="prefs-select"
            data-field={c.id}
            aria-label={c.label || c.id}
            disabled={gray}
            value={off ? (c.factory as string) : current}
            onChange={(e) => onChange(c.id === 'text.fontMappingDefault' ? setPrefFontMappingDefault(dialog, e.target.value, catalog) : setPrefControl(dialog, c.id, e.target.value))}
          >
            {(off || dynamic) && items.length === 0 && !dynamic?.length ? <option value="">{''}</option> : null}
            {dynamic
              ? dynamic.map((item) => [
                  item.separatorBefore ? (
                    <option key={`sep-${item.value}`} disabled value={`sep-${item.value}`}>
                      {'──────────'}
                    </option>
                  ) : null,
                  <option key={`${item.value}-${item.label}`} value={item.value}>
                    {item.label}
                  </option>,
                ])
              : items.map((item, i) => (
                  <option key={item} value={off ? item : (c.values?.[i] ?? item)}>
                    {item}
                  </option>
                ))}
          </select>
          {c.suffix ? <span className="prefs-suffix">{c.suffix}</span> : null}
        </span>
      );
    }
    if (c.kind === 'field') {
      const undo = c.id === 'undoLevels';
      return (
        <span className="prefs-line">
          <input
            className="prefs-edit"
            data-field={c.id}
            aria-label={c.label || c.id}
            disabled={off}
            value={undo ? dialog.undoText : String(c.factory ?? '')}
            autoComplete="off"
            spellCheck={false}
            readOnly={!undo}
            onFocus={(e) => e.currentTarget.select()}
            onChange={undo ? (e) => onChange(setUndoText(dialog, e.target.value)) : undefined}
          />
          {c.suffix ? <span className="prefs-suffix">{c.suffix}</span> : null}
        </span>
      );
    }
    if (c.kind === 'slider') {
      return (
        <span className="prefs-line">
          <RubySlider className="prefs-slider" data-field={c.id} aria-label={c.label} disabled min={0} max={3} value={0} readOnly />
          {c.suffix ? <span className="prefs-suffix">{c.suffix}</span> : null}
        </span>
      );
    }
    if (c.kind === 'swatch') {
      const hex = String(value(c) ?? '#000000'); // doc-color: Highlight color de reserva
      return (
        <span className="prefs-line">
          <button
            type="button"
            className="dp-color prefs-swatch"
            data-field={c.id}
            aria-label={c.label}
            disabled={off}
            onClick={(e) => setPicker({ id: c.id, anchor: e.currentTarget.getBoundingClientRect() })}
          >
            <span className="dp-color-swatch" style={{ background: hex }} />
          </button>
          <span className={off ? 'prefs-suffix disabled' : 'prefs-suffix'}>{c.label}</span>
        </span>
      );
    }
    if (c.kind === 'grid') {
      return (
        <span className="prefs-grid" data-field={c.id} aria-label={c.label}>
          {Array.from({ length: 9 }, (_, i) => (
            <span key={i} className={i === 0 ? 'prefs-grid-cell on' : 'prefs-grid-cell'} />
          ))}
        </span>
      );
    }
    return null;
  };

  return (
    <div className="modal-backdrop">
      <div className="modal prefs-dialog" role="dialog" aria-modal="true" aria-label="Preferences" data-dialog="preferences">
        <p className="docprops-title">Preferences</p>
        <label className="prefs-enable">
          <input type="checkbox" data-field="extras.enabled" checked={dialog.draft.extras.enabled} onChange={(e) => onChange(setExtrasEnabled(dialog, e.target.checked))} />
          {EXTRA_ENABLE_LABEL}
        </label>
        <div className="prefs-client">
          <div className="prefs-categories-box">
            <p className="prefs-categories-title">Category</p>
            <ul className="prefs-categories" role="listbox" aria-label="Category">
              {prefCategoriesFor(dialog.draft).map((c) => (
                <li
                  key={c.id}
                  role="option"
                  aria-selected={c.id === dialog.page}
                  className={c.id === dialog.page ? 'selected' : ''}
                  data-category={c.id}
                  onClick={() => onChange(selectPrefsPage(dialog, c.id))}
                >
                  {c.label}
                </li>
              ))}
            </ul>
          </div>
          <div className="prefs-page" data-page={dialog.page}>
            <p className="prefs-page-title">{category.label}</p>
            <div className="prefs-controls">
              {isExtras && (
                <div className="prefs-theme-row" data-row="theme">
                  <span className="prefs-folder-label">{THEME_CAPTION}</span>
                  <select
                    className="prefs-select"
                    data-field="extras.theme"
                    aria-label="Theme"
                    data-value={dialog.draft.extras.options.theme}
                    value={dialog.draft.extras.options.theme}
                    onChange={(e) => {
                      const theme = parseThemePref(e.target.value);
                      if (theme !== null) onChange(setExtraTheme(dialog, theme));
                    }}
                  >
                    {THEME_PREFS.map((theme) => (
                      <option key={theme} value={theme}>
                        {THEME_LABELS[theme]}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {isExtras && (
                <div className="prefs-hide-row" data-row="themeSwitcher">
                  <label className="prefs-check">
                    <input
                      type="checkbox"
                      data-field="extras.themeSwitcher"
                      checked={dialog.draft.extras.options.themeSwitcher}
                      onChange={(e) => onChange(setThemeSwitcher(dialog, e.target.checked))}
                    />
                    {THEME_SWITCHER_LABEL}
                  </label>
                </div>
              )}
              {isExtras && (
                <div className="prefs-theme-row prefs-scale-row" data-row="interfaceScale">
                  <span className="prefs-folder-label">{INTERFACE_SCALE_CAPTION}</span>
                  <select
                    className="prefs-select"
                    data-field="extras.interfaceScale"
                    aria-label="Interface scale"
                    data-value={dialog.draft.extras.options.interfaceScale}
                    value={dialog.draft.extras.options.interfaceScale}
                    onChange={(e) => {
                      const scale = parseInterfaceScale(Number(e.target.value));
                      if (scale !== null) onChange(setExtraInterfaceScale(dialog, scale));
                    }}
                  >
                    {INTERFACE_SCALES.map((scale) => (
                      <option key={scale} value={scale}>
                        {interfaceScaleLabel(scale)}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {isExtras && (
                <div className="prefs-hide-row" data-row="hideUnavailable">
                  <label className="prefs-check">
                    <input
                      type="checkbox"
                      data-field="extras.hideUnavailable"
                      checked={dialog.draft.extras.options.hideUnavailable}
                      onChange={(e) => onChange(setHideUnavailable(dialog, e.target.checked))}
                    />
                    {HIDE_UNAVAILABLE_LABEL}
                  </label>
                </div>
              )}
              {isExtras && (
                <div className="prefs-hide-row" data-row="strokeHinting">
                  <label className="prefs-check">
                    <input
                      type="checkbox"
                      data-field="extras.strokeHinting"
                      checked={dialog.draft.extras.options.strokeHinting}
                      onChange={(e) => onChange(setStrokeHintingDefault(dialog, e.target.checked))}
                    />
                    {STROKE_HINTING_LABEL}
                  </label>
                </div>
              )}
              {isExtras &&
                EXTRA_FOLDER_ROWS.map((row) => {
                  const folder = dialog.draft.extras.options[row.key];
                  const pathOn = folderPathEnabled(folder);
                  return (
                    <div key={row.key} className="prefs-folder-row" data-folder={row.key}>
                      <span className="prefs-folder-label">{row.label}</span>
                      <div className="prefs-folder-body">
                        {(['last', 'fixed'] as FolderMode[]).map((mode) => (
                          <label key={mode} className="prefs-radio">
                            <input
                              type="radio"
                              name={`extras.${row.key}`}
                              data-field={`extras.${row.key}`}
                              value={mode}
                              checked={folder.mode === mode}
                              onChange={() => onChange(setExtraFolderMode(dialog, row.key, mode))}
                            />
                            {FOLDER_MODE_LABELS[mode]}
                          </label>
                        ))}
                        <span className="prefs-folder-path">
                          <input className="prefs-edit" data-field={`extras.${row.key}.dir`} aria-label={`${row.label} folder`} value={folder.dir} readOnly disabled={!pathOn} autoComplete="off" spellCheck={false} />
                          <button type="button" className="modal-button" data-field={`extras.${row.key}.browse`} disabled={!pathOn} onClick={() => onBrowseFolder?.(row.key)}>
                            Browse...
                          </button>
                        </span>
                      </div>
                    </div>
                  );
                })}
              {isExtras && (
                <div className="prefs-mcp-row prefs-recovery" data-section="auto-recovery">
                  <label className="prefs-check">
                    <input
                      type="checkbox"
                      data-field="extras.autoRecovery.enabled"
                      checked={dialog.draft.extras.options.autoRecovery.enabled}
                      onChange={(e) => onChange(setAutoRecoveryEnabled(dialog, e.target.checked))}
                    />
                    {AUTO_RECOVERY_LABELS.enable}
                  </label>
                  <input
                    className="prefs-edit"
                    data-field="extras.autoRecovery.minutes"
                    aria-label="Auto-Recovery minutes"
                    value={dialog.recoveryText}
                    disabled={!dialog.draft.extras.options.autoRecovery.enabled}
                    autoComplete="off"
                    spellCheck={false}
                    onFocus={(e) => e.currentTarget.select()}
                    onChange={(e) => onChange(setAutoRecoveryText(dialog, e.target.value))}
                  />
                  <span className={dialog.draft.extras.options.autoRecovery.enabled ? 'prefs-caption' : 'prefs-caption disabled'}>{AUTO_RECOVERY_LABELS.unit}</span>
                </div>
              )}
              {isExtras && (
                <div className="prefs-mcp-row prefs-updates" data-section="updates">
                  <label className="prefs-check">
                    <input type="checkbox" data-field="extras.updates.checkAutomatically" checked={dialog.draft.extras.options.updates.checkAutomatically} onChange={(e) => onChange(setUpdateCheck(dialog, e.target.checked))} />
                    {UPDATE_TEXTS.preference}
                  </label>
                </div>
              )}
              {isExtras && (
                <div className="prefs-mcp" data-section="mcp">
                  <p className="prefs-mcp-title">{MCP_LABELS.heading}</p>
                  <label className="prefs-check">
                    <input type="checkbox" data-field="extras.mcp.enabled" checked={dialog.draft.extras.options.mcp.enabled} onChange={(e) => onChange(setMcpEnabled(dialog, e.target.checked))} />
                    {MCP_LABELS.enable}
                  </label>
                  <div className="prefs-mcp-row">
                    <span className={dialog.draft.extras.options.mcp.enabled ? 'prefs-caption' : 'prefs-caption disabled'}>{MCP_LABELS.port}</span>
                    <input
                      className="prefs-edit"
                      data-field="extras.mcp.port"
                      aria-label="MCP port"
                      value={dialog.portText}
                      disabled={!dialog.draft.extras.options.mcp.enabled}
                      autoComplete="off"
                      spellCheck={false}
                      onFocus={(e) => e.currentTarget.select()}
                      onChange={(e) => onChange(setMcpPortText(dialog, e.target.value))}
                    />
                  </div>
                  <div className={`prefs-mcp-status ${mcpStatus.state}`} data-field="extras.mcp.status" data-status={mcpStatusText(mcpStatus)}>
                    {mcpStatusText(mcpStatus)}
                  </div>
                  <div className="prefs-mcp-row">
                    {(() => {
                      const port = checkMcpPort(dialog.portText);
                      return (
                        <button
                          type="button"
                          className="modal-button"
                          data-field="extras.mcp.copy"
                          disabled={!dialog.draft.extras.options.mcp.enabled || !port.ok}
                          onClick={() => port.ok && onCopyText?.(mcpConnectCommand(port.port))}
                        >
                          {MCP_LABELS.copy}
                        </button>
                      );
                    })()}
                  </div>
                </div>
              )}
              {controls.map((c) => {
                if (c.kind === 'label') {
                  return (
                    <div key={c.id} className={isWide(c.label) ? 'prefs-text wide' : 'prefs-row'}>
                      {isWide(c.label) ? c.label : <span className="prefs-caption">{c.label}</span>}
                    </div>
                  );
                }
                const caption = c.kind === 'check' || c.kind === 'button' || c.kind === 'swatch' ? c.group : c.label;
                return (
                  <div key={c.id} className="prefs-row">
                    <span className={c.disabled ? 'prefs-caption disabled' : 'prefs-caption'}>{caption ?? ''}</span>
                    <span className="prefs-cell">{control(c)}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
        <div className="prefs-buttons">
          {category.resetToDefaults ? (
            <button type="button" className="modal-button prefs-reset" data-answer="reset" disabled>
              Reset to Defaults
            </button>
          ) : null}
          <span className="prefs-spacer" />
          <button type="button" className="modal-button default" data-answer="ok" onClick={onOk}>
            OK
          </button>
          <button type="button" className="modal-button" data-answer="cancel" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </div>
      {picker && (
        <ColorPicker
          anchor={picker.anchor}
          current={String(prefControlValue(dialog.draft, PREF_PAGES.general.find((c) => c.id === picker.id)!) ?? '#000000')} // doc-color: Highlight color de reserva
          noColorEnabled={false}
          hideAlpha
          hideNoColor
          hideSystemPicker
          onPick={(hex) => {
            if (hex) onChange(setPrefControl(dialog, picker.id, hex));
            setPicker(null);
          }}
          onClose={() => setPicker(null)}
        />
      )}
    </div>
  );
}

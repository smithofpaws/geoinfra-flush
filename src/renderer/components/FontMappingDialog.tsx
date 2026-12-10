import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SYSTEM_DEFAULT_FONT, deleteFontMappingRow, fontMappingMessage, substituteFonts, substituteStyles, type FontMappingDialogPlan, type FontMappingRow, type FontStyleName } from '../../core/text/fonts';
import type { FontFaceInfo } from '../../core/text/sfnt';
import { LOAD_FONT_FILE_LABEL, applyLoadedFont, fontFileProblemText, loadFontButton, withLoadedFaces, type FontFilePick } from '../../core/text/userFonts';
import { APP_NAME } from '../../core/packaging';

interface Props {
  fileName: string;
  rows: readonly FontMappingRow[];
  catalog: readonly FontFaceInfo[];
  /** Ao abrir um arquivo OK e Cancel fazem o mesmo: o documento abre com as linhas como estão. */
  onClose: (rows: readonly FontMappingRow[], answer: 'ok' | 'cancel') => void;
  /** Edit > Font Mapping... (a frase, o Delete e o OK vêm do plano); ausente = a janela de abrir um arquivo. */
  plan?: FontMappingDialogPlan;
  /** Show font names in English (Preferences > Text). */
  english?: boolean;
  /** Load Font File... (a janela de abrir e a leitura são do main); ausente = a caixa do Flush está desmarcada (sem botão). null = Cancel. */
  onLoadFont?: () => Promise<FontFilePick | null>;
}

/**
 * A janela Font Mapping: a frase, a lista (fonte que falta, destino, estilo),
 * System Default, Substitute font e o estilo (desligados até escolher a linha; o estilo até escolher a fonte), OK e Cancel. Enter = OK, Esc = Cancel.
 * Toda a regra (linhas, lista de substitutas, estilos) é de core/text/fonts.ts; aqui só se escolhe e se mostra.
 */
export function FontMappingDialog({ fileName, rows: initial, catalog: systemCatalog, onClose, plan, english = false, onLoadFont }: Props) {
  const [rows, setRows] = useState<readonly FontMappingRow[]>(initial);
  const [selected, setSelected] = useState<number | null>(null);
  const [open, setOpen] = useState(false);
  // O que os Load Font File... desta janela trouxeram (o catálogo pendente), o Load em andamento e o aviso de arquivo inválido.
  const [picks, setPicks] = useState<readonly Extract<FontFilePick, { ok: true }>[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const problemRef = useRef<string | null>(null);
  problemRef.current = problem;
  const closeProblem = useCallback(() => setProblem(null), []);
  const catalog = useMemo(() => (picks.length === 0 ? systemCatalog : withLoadedFaces(systemCatalog, picks)), [systemCatalog, picks]);
  const latest = useRef({ rows, onClose, plan });
  latest.current = { rows, onClose, plan };

  useEffect(() => {
    // A janela pode abrir durante o keydown que a pediu: só vale tecla posterior à abertura.
    const openedAt = performance.now();
    const onKey = (e: KeyboardEvent) => {
      if (e.timeStamp < openedAt || problemRef.current !== null) return;
      if (e.key === 'Escape' || (e.key === 'Enter' && !e.repeat)) {
        e.preventDefault();
        if (e.key === 'Enter' && e.target instanceof HTMLButtonElement) e.target.click();
        else if (e.key === 'Enter' && latest.current.plan && !latest.current.plan.okEnabled) return;
        else latest.current.onClose(latest.current.rows, e.key === 'Enter' ? 'ok' : 'cancel');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const fonts = useMemo(() => substituteFonts(catalog, { english }), [catalog, english]);
  const row = selected === null ? null : rows[selected] ?? null;
  const isDefault = row?.mappedTo === SYSTEM_DEFAULT_FONT;
  /** Destino atual na caixa: "_sans" para System Default Font. */
  const comboText = row ? (isDefault ? '_sans' : row.mappedTo) : '_sans';
  const styles: readonly FontStyleName[] = row && !isDefault ? substituteStyles(row.mappedTo, catalog) : [];
  const change = (patch: Partial<FontMappingRow>) => {
    if (selected === null) return;
    // Escolher outra fonte, outro estilo ou System Default tira o que o Load trouxe da linha.
    setRows(rows.map((r, i) => {
      if (i !== selected) return r;
      const { loaded: _loaded, ...rest } = r;
      return { ...rest, ...patch };
    }));
  };
  const button = loadFontButton(onLoadFont !== undefined, row !== null, busy);
  const loadFont = async () => {
    if (!onLoadFont || selected === null || !button.enabled) return;
    const at = selected;
    setBusy(true);
    try {
      const picked = await onLoadFont();
      if (picked === null) return;
      if (!picked.ok) setProblem(fontFileProblemText(picked.name, picked.problem));
      else {
        setPicks((p) => [...p, picked]);
        setRows((r) => applyLoadedFont(r, at, picked));
      }
    } finally {
      setBusy(false);
    }
  };

  const group = (g: 'device' | 'japaneseDevice' | 'installed') => fonts.filter((f) => f.group === g);
  const item = (f: (typeof fonts)[number]) => (
    <button
      key={f.family}
      type="button"
      className={`fm-item${row && f.family === (isDefault ? '_sans' : row.mappedTo) ? ' current' : ''}`}
      onClick={() => {
        const first = substituteStyles(f.family, catalog)[0] ?? 'Regular';
        change({ mappedTo: f.family, style: substituteStyles(f.family, catalog).includes('Regular') ? 'Regular' : first });
        setOpen(false);
      }}
    >
      <span className="fm-check">{row && f.family === (isDefault ? '_sans' : row.mappedTo) && !isDefault ? '✓' : ''}</span>
      <span className={`fm-kind fm-kind-${f.kind}`}>{f.kind === 'opentype' ? 'O' : 'T'}</span>
      <span className="fm-name">{f.label}</span>
      <span className="fm-sample" style={{ fontFamily: f.group === 'installed' ? `"${f.family}"` : undefined }}>
        {f.group === 'japaneseDevice' ? '文字もじモジ' : 'Sample'}
      </span>
    </button>
  );

  return (
    <div className="modal-backdrop">
      <div className="modal fm-modal" role="dialog" aria-modal="true" aria-label="Font Mapping">
        <p className="modal-title">Font Mapping</p>
        <p className="modal-text">{plan?.message ?? fontMappingMessage(fileName)}</p>
        <div className="fm-list" role="grid">
          <div className="fm-head fm-line">
            <span>Missing Fonts</span>
            <span>Mapped To</span>
            <span>Style</span>
          </div>
          {rows.map((r, i) => (
            <div key={r.missing} className={`fm-line fm-row${selected === i ? ' selected' : ''}`} data-row={r.missing} onClick={() => setSelected(i)}>
              <span>{r.missing}</span>
              <span>{r.mappedTo}</span>
              <span>{r.loaded?.exact ? r.loaded.styleLabel : r.style}</span>
            </div>
          ))}
        </div>
        <div className="fm-controls">
          {plan?.showDelete && (
            <button
              type="button"
              className="modal-button"
              disabled={!row}
              data-answer="delete"
              onClick={() => {
                if (selected === null) return;
                setRows(deleteFontMappingRow(rows, selected));
                setSelected(null);
              }}
            >
              Delete
            </button>
          )}
          <button type="button" className="modal-button" disabled={!row} data-answer="system" onClick={() => change({ mappedTo: SYSTEM_DEFAULT_FONT, style: '' })}>
            System Default
          </button>
          <span className="fm-label">Substitute font:</span>
          <div className="fm-combo">
            <button type="button" className="fm-select" disabled={!row} data-control="font" onClick={() => setOpen(!open)}>
              {comboText}
            </button>
            {open && row && (
              <div className="fm-popup" role="listbox">
                {group('device').map(item)}
                <div className="fm-sep" />
                {group('japaneseDevice').map(item)}
                <div className="fm-sep" />
                {group('installed').map(item)}
              </div>
            )}
          </div>
          <select className="fm-style" disabled={!row || isDefault || row.loaded?.exact === true} data-control="style" value={row?.style ?? ''} onChange={(e) => change({ style: e.target.value as FontStyleName })}>
            {(row?.style === '' ? [''] : []).map((s) => (
              <option key="empty" value={s}>
                {row?.loaded?.exact ? row.loaded.styleLabel : ''}
              </option>
            ))}
            {styles.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>
        <div className="modal-buttons">
          {button.visible && (
            <button type="button" className="modal-button fm-load" disabled={!button.enabled} data-answer="loadFont" onClick={() => void loadFont()}>
              {LOAD_FONT_FILE_LABEL}
            </button>
          )}
          <button type="button" className="modal-button default" data-answer="ok" disabled={plan ? !plan.okEnabled : false} onClick={() => onClose(rows, 'ok')}>
            OK
          </button>
          <button type="button" className="modal-button" data-answer="cancel" onClick={() => onClose(rows, 'cancel')}>
            Cancel
          </button>
        </div>
      </div>
      {problem !== null && <FontFileProblem text={problem} onOk={closeProblem} />}
    </div>
  );
}

/** O aviso de arquivo que não é fonte (aninhado: Enter e Esc fecham só ele; o onKey da Font Mapping ignora as teclas enquanto ele está aberto). */
function FontFileProblem({ text, onOk }: { text: string; onOk: () => void }) {
  useEffect(() => {
    const openedAt = performance.now();
    const onKey = (e: KeyboardEvent) => {
      if (e.timeStamp < openedAt || (e.key !== 'Escape' && e.key !== 'Enter')) return;
      e.preventDefault();
      onOk();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onOk]);
  return (
    <div className="modal-backdrop">
      <div className="modal layer-alert" role="alertdialog" aria-modal="true" aria-label={APP_NAME} data-dialog="font-file-problem">
        <p className="modal-text">{text}</p>
        <div className="modal-buttons">
          <button type="button" className="modal-button default" data-answer="ok" autoFocus onClick={onOk}>
            OK
          </button>
        </div>
      </div>
    </div>
  );
}

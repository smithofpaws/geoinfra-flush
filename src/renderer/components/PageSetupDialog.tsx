import { useEffect, useRef, type CSSProperties } from 'react';
import {
  FRAMES_LIST,
  LAYOUT_LIST,
  PAPER_SIZES,
  pageSetupFieldsShown,
  type PageSetupDialog as Dialog,
  type PageSetupText,
} from '../../core/pageSetup';

interface Props {
  dialog: Dialog;
  onChange: (next: Dialog) => void;
  onOk: () => void;
  onCancel: () => void;
  /** Um aviso (margens, Scale, Frames across, Frame margin) está aberto por cima: o teclado é dele. */
  suspended?: boolean;
}

/** A caixa [esquerda, cima, direita, baixo] como o original como posição e tamanho. */
const box = (l: number, t: number, r: number, b: number): CSSProperties => ({ left: l, top: t, width: r - l, height: b - t });

/** O desenho da página de exemplo (da janela de página do sistema; este é próprio): o papel na orientação e o retângulo das margens. */
function SamplePage({ dialog }: { dialog: Dialog }) {
  const paper = PAPER_SIZES.find((p) => p.name === dialog.paper) ?? PAPER_SIZES[0]!;
  const [pw, ph] = dialog.orientation === 'landscape' ? [paper.height, paper.width] : [paper.width, paper.height];
  const area = { w: 69, h: 98 };
  const k = Math.min(area.w / pw, area.h / ph);
  const [w, h] = [pw * k, ph * k];
  const inch = (text: string): number => {
    const n = parseFloat(text);
    return Number.isFinite(n) && n > 0 ? Math.min(n * 72 * k, Math.min(w, h) / 2.2) : 0;
  };
  const [l, r, t, b] = [inch(dialog.text.left), inch(dialog.text.right), inch(dialog.text.top), inch(dialog.text.bottom)];
  const x0 = 26 + (area.w - w) / 2;
  const y0 = 39 + (area.h - h) / 2;
  return (
    <svg className="ps-sample" style={box(26, 39, 95, 137)} viewBox="0 0 69 98" aria-hidden="true" data-field="samplePage">
      <rect className="ps-sample-paper" x={x0 - 26} y={y0 - 39} width={w} height={h} />
      <rect className="ps-sample-margins" x={x0 - 26 + l} y={y0 - 39 + t} width={Math.max(0, w - l - r)} height={Math.max(0, h - t - b)} />
    </svg>
  );
}

/**
 * A janela Page Setup: janela própria (o Electron não tem a janela de página do sistema), 365 × 388 com cada controle na posição como o original
 *. Só repassa o que se digita e escolhe; as contas (campos de cada Layout, validação do OK) são do core (`pageSetup.ts`).
 * Enter num campo de uma linha = OK, Esc = Cancel; modal dentro da janela, como a Document Properties. Source fica visível e desabilitada (sem bandejas).
 */
export function PageSetupDialog({ dialog, onChange, onOk, onCancel, suspended = false }: Props) {
  const latest = useRef({ onOk, onCancel, suspended });
  latest.current = { onOk, onCancel, suspended };

  useEffect(() => {
    // A janela pode abrir durante o keydown que a pediu: só vale tecla posterior à abertura.
    const openedAt = performance.now();
    const onKey = (e: KeyboardEvent) => {
      if (e.timeStamp < openedAt) return;
      const now = latest.current;
      if (now.suspended) return;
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

  const shown = pageSetupFieldsShown(dialog.layout);
  const edit = (field: PageSetupText, b: CSSProperties, label: string, focus = false) => (
    <input
      className="ps-edit"
      style={b}
      data-field={field}
      aria-label={label}
      value={dialog.text[field]}
      autoComplete="off"
      spellCheck={false}
      ref={
        focus
          ? (el) => {
              // O foco abre no Left, com o texto selecionado.
              if (el && !el.dataset.focused) {
                el.dataset.focused = '1';
                el.focus();
                el.select();
              }
            }
          : undefined
      }
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => onChange({ ...dialog, text: { ...dialog.text, [field]: e.target.value } })}
    />
  );
  const label = (text: string, b: CSSProperties, disabled = false) => (
    <span className={`ps-label${disabled ? ' disabled' : ''}`} style={b}>
      {text}
    </span>
  );
  const group = (title: string, b: CSSProperties) => (
    <div className="ps-group" style={b}>
      <span className="ps-group-title">{title}</span>
    </div>
  );

  return (
    <div className="modal-backdrop">
      <div className="modal pagesetup-dialog" role="dialog" aria-modal="true" aria-label="Page Setup" data-dialog="page-setup">
        <p className="pagesetup-title">Page Setup</p>
        <SamplePage dialog={dialog} />

        {group('Margins (inches)', box(122, 37, 352, 141))}
        {label('Left:', box(134, 60, 176, 73))}
        {edit('left', box(182, 57, 224, 80), 'Left', true)}
        {label('Right:', box(248, 60, 290, 73))}
        {edit('right', box(296, 57, 338, 80), 'Right')}
        {label('Top:', box(134, 88, 176, 101))}
        {edit('top', box(182, 85, 224, 108), 'Top')}
        {label('Bottom:', box(248, 88, 290, 101))}
        {edit('bottom', box(296, 85, 338, 108), 'Bottom')}
        {label('Center:', box(135, 115, 176, 128))}
        <label className="ps-check" style={box(182, 114, 251, 130)}>
          <input type="checkbox" data-field="centerH" checked={dialog.centerH} onChange={(e) => onChange({ ...dialog, centerH: e.target.checked })} />
          Horizontal
        </label>
        <label className="ps-check" style={box(260, 114, 338, 130)}>
          <input type="checkbox" data-field="centerV" checked={dialog.centerV} onChange={(e) => onChange({ ...dialog, centerV: e.target.checked })} />
          Vertical
        </label>

        {group('Paper', box(14, 150, 242, 233))}
        {label('Size:', box(27, 176, 69, 189))}
        <select className="ps-select" style={box(77, 172, 235, 193)} data-field="paper" aria-label="Paper size" value={dialog.paper} onChange={(e) => onChange({ ...dialog, paper: e.target.value })}>
          {PAPER_SIZES.map((p) => (
            <option key={p.name} value={p.name}>
              {p.name}
            </option>
          ))}
        </select>
        {label('Source:', box(27, 202, 69, 215), true)}
        <select className="ps-select" style={box(77, 198, 235, 219)} data-field="source" aria-label="Paper source" disabled value="">
          <option value="" />
        </select>

        {group('Orientation', box(254, 150, 352, 233))}
        <label className="ps-check" style={box(266, 174, 344, 194)}>
          <input type="radio" name="orientation" data-field="orientation-portrait" checked={dialog.orientation === 'portrait'} onChange={() => onChange({ ...dialog, orientation: 'portrait' })} />
          Portrait
        </label>
        <label className="ps-check" style={box(266, 200, 344, 220)}>
          <input type="radio" name="orientation" data-field="orientation-landscape" checked={dialog.orientation === 'landscape'} onChange={() => onChange({ ...dialog, orientation: 'landscape' })} />
          Landscape
        </label>

        {group('Layout', box(14, 241, 352, 342))}
        {label('Frames:', box(30, 265, 69, 278))}
        <select className="ps-select" style={box(77, 262, 196, 283)} data-field="frames" aria-label="Frames" value={dialog.frames} onChange={(e) => onChange({ ...dialog, frames: e.target.value as Dialog['frames'] })}>
          {FRAMES_LIST.map((f) => (
            <option key={f.value} value={f.value}>
              {f.label}
            </option>
          ))}
        </select>
        {label('Layout:', box(29, 291, 70, 304))}
        <select className="ps-select" style={box(77, 288, 196, 309)} data-field="layout" aria-label="Layout" value={dialog.layout} onChange={(e) => onChange({ ...dialog, layout: e.target.value as Dialog['layout'] })}>
          {LAYOUT_LIST.map((l) => (
            <option key={l.value} value={l.value}>
              {l.label}
            </option>
          ))}
        </select>
        {shown.includes('scale') && (
          <>
            {label('Scale:', box(215, 265, 253, 278))}
            {edit('scale', box(260, 260, 298, 283), 'Scale')}
            {label('%', box(302, 265, 314, 278))}
          </>
        )}
        {shown.includes('framesAcross') && (
          <>
            {label('Frames across:', box(215, 265, 290, 278))}
            {edit('framesAcross', box(296, 260, 338, 283), 'Frames across')}
          </>
        )}
        {shown.includes('frameMargin') && (
          <>
            {label('Frame margin:', box(215, 291, 290, 304))}
            {edit('frameMargin', box(296, 288, 338, 311), 'Frame margin')}
          </>
        )}
        {shown.includes('labelFrames') && (
          <label className="ps-check" style={box(77, 317, 160, 333)}>
            <input type="checkbox" data-field="labelFrames" checked={dialog.labelFrames} onChange={(e) => onChange({ ...dialog, labelFrames: e.target.checked })} />
            Label frames
          </label>
        )}

        <button type="button" className="modal-button default ps-button" style={box(201, 351, 273, 374)} data-answer="ok" onClick={onOk}>
          OK
        </button>
        <button type="button" className="modal-button ps-button" style={box(279, 351, 351, 374)} data-answer="cancel" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}

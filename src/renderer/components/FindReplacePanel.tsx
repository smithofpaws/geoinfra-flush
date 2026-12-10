// O corpo do painel Find and Replace (Edit > Find and Replace, Ctrl+F): Search in, For, a página de cada tipo, Live edit, os quatro botões, a lista de
// resultados com colunas que se arrastam e a barra de estado. Só desenha e repassa gestos: a regra (o que é achado, a ordem, a troca, os avisos) é de
// core/findReplace.ts. A moldura (aba, menu Help/Close/Close Group, flutuante) é do DockArea.
import { useContext, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { UnavailableContext } from '../unavailableContext';
import { alphaOf, canonicalColor } from '../../core/color';
import type { Doc } from '../../core/document';
import { substituteFonts } from '../../core/text/fonts';
import type { FontFaceInfo } from '../../core/text/sfnt';
import type { FontStyleName } from '../../core/text/fonts';
import { FIND_FOR_ITEMS, SEARCH_IN_LABELS, findNameItems, statusText, type FindFor, type SearchIn } from '../../core/findReplace';
import type { FindReplaceApi } from '../findReplaceActions';
import { PanelBody } from './PanelBody';
import { ColorPicker } from './ColorPicker';
import { Swatch } from './SidePanels';

interface Props {
  api: FindReplaceApi;
  /** O documento real (as listas Name saem da Library dele). */
  doc: Doc;
  /** As fontes instaladas (a lista Font das páginas Font). */
  fonts: readonly FontFaceInfo[];
}

/** A menor largura de uma coluna da lista. */
const MIN_COLUMN = 40;
const COLUMN_TITLES = ['Location', 'Matched Items', 'Type'] as const;
/** Os estilos da lista Style do original. */
const FIND_FONT_STYLES: readonly FontStyleName[] = ['Regular', 'Italic', 'Bold', 'Bold Italic'];

export function FindReplacePanel({ api, doc, fonts }: Props) {
  const { panel, session } = api;
  const unavailable = useContext(UnavailableContext);
  const set = api.setPanel;
  const page = panel.page;
  const active = FIND_FOR_ITEMS.find((i) => i.id === page)!.active;
  const families = substituteFonts(fonts);
  // Nas páginas Text e Font a lista do original só mostra Location e Matched Items.
  const columns = page === 'text' || page === 'font' ? 2 : 3;
  const [picker, setPicker] = useState<{ anchor: DOMRect; which: 'color' | 'replaceColor' } | null>(null);
  const drag = useRef<{ col: number; x: number; width: number } | null>(null);

  const startResize = (e: PointerEvent<HTMLDivElement>, col: number) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { col, x: e.clientX, width: panel.columns[col]! };
  };
  const moveResize = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const next = [...panel.columns] as [number, number, number];
    next[d.col] = Math.max(MIN_COLUMN, Math.round(d.width + e.clientX - d.x));
    set({ columns: next });
  };

  const chip = (which: 'color' | 'replaceColor', label: string) => (
    <button
      type="button"
      className="find-chip"
      data-find={which === 'color' ? 'color' : 'replace-color'}
      title={label}
      onClick={(e) => setPicker({ anchor: e.currentTarget.getBoundingClientRect(), which })}
    >
      <Swatch color={panel[which]} />
      <span className="find-chip-arrow" aria-hidden="true" />
    </button>
  );
  /** Caixa de seleção sem efeito (Text, Font e o que o Flush não tem): visível, no estado do original, e o clique não muda nada. */
  const inertCheck = (label: string, checked: boolean, left: number, top: number) => (
    <label className="find-check inert" data-inert="true" style={{ left, top }}>
      <input type="checkbox" checked={checked} readOnly tabIndex={-1} onChange={() => undefined} />
      {label}
    </label>
  );

  /** Caixa de seleção viva das páginas Text e Font. */
  const liveCheck = (label: string, data: string, checked: boolean, onChange: (v: boolean) => void, left: number, top: number) => (
    <label className="find-check" style={{ left, top }}>
      <input type="checkbox" data-find={data} checked={checked} onChange={(e) => onChange(e.currentTarget.checked)} />
      {label}
    </label>
  );

  const nameList = (kind: 'symbol' | 'bitmap' | 'sound' | 'video', data: string, value: string | null, onPick: ((id: string | null) => void) | null) => {
    const items = findNameItems(doc, kind);
    return (
      <select
        className="find-select"
        data-find={data}
        // Sound e Video só exibem: o Video sem itens é a lista cinza e vazia.
        disabled={kind === 'video' || (kind === 'sound' && items.length === 0)}
        value={value ?? ''}
        onChange={(e) => onPick?.(e.currentTarget.value || null)}
      >
        <option value="" />
        {items.map((i) => (
          <option key={i.id} value={i.id}>{i.name}</option>
        ))}
      </select>
    );
  };

  const nameRow = (kind: 'symbol' | 'bitmap' | 'sound' | 'video'): ReactNode => {
    const inert = kind === 'sound' || kind === 'video';
    const find = kind === 'symbol' ? panel.symbol : kind === 'bitmap' ? panel.bitmap : null;
    const replace = kind === 'symbol' ? panel.replaceSymbol : kind === 'bitmap' ? panel.replaceBitmap : null;
    return (
      <>
        <span className="find-label" style={{ top: 63 }}>Name:</span>
        <div className="find-field" style={{ top: 60 }}>
          {nameList(kind, 'name', find, inert ? null : (id) => set(kind === 'symbol' ? { symbol: id } : { bitmap: id }))}
        </div>
        <span className="find-label find-label-left" style={{ top: 119 }}>Replace with:</span>
        <span className="find-label" style={{ top: 141 }}>Name:</span>
        <div className="find-field" style={{ top: 137 }}>
          {nameList(kind, 'replace-name', replace, inert ? null : (id) => set(kind === 'symbol' ? { replaceSymbol: id } : { replaceBitmap: id }))}
        </div>
      </>
    );
  };

  const body = (): ReactNode => {
    switch (page) {
      case 'color':
        return (
          <>
            <span className="find-label" style={{ top: 63 }}>Color:</span>
            <div className="find-chip-slot" style={{ top: 61 }}>{chip('color', 'Color')}</div>
            <span className="find-label find-label-left" style={{ top: 113 }}>Replace with:</span>
            <span className="find-label" style={{ top: 133 }}>Color:</span>
            <div className="find-chip-slot" style={{ top: 131 }}>{chip('replaceColor', 'Replace with Color')}</div>
            <label className="find-check" style={{ left: 11, top: 218 }}>
              <input type="checkbox" data-find="fills" checked={panel.fills} onChange={(e) => set({ fills: e.currentTarget.checked })} />
              Fills
            </label>
            <label className="find-check" style={{ left: 11, top: 239 }}>
              <input type="checkbox" data-find="strokes" checked={panel.strokes} onChange={(e) => set({ strokes: e.currentTarget.checked })} />
              Strokes
            </label>
            {/* O Flush não tem texto: a caixa Text fica marcada e inerte. */}
            {inertCheck('Text', true, 147, 218)}
          </>
        );
      case 'symbol':
      case 'bitmap':
      case 'sound':
      case 'video':
        return nameRow(page);
      case 'text':
        return (
          <>
            <span className="find-label" style={{ top: 63 }}>Text:</span>
            <textarea className="find-text live" data-find="text" value={panel.text} onChange={(e) => set({ text: e.currentTarget.value })} style={{ top: 60 }} />
            <span className="find-label find-label-left" style={{ top: 119 }}>Replace with:</span>
            <span className="find-label" style={{ top: 141 }}>Text:</span>
            <textarea className="find-text live" data-find="replace-text" value={panel.replaceText} onChange={(e) => set({ replaceText: e.currentTarget.value })} style={{ top: 138 }} />
            {liveCheck('Whole word', 'whole-word', panel.wholeWord, (v) => set({ wholeWord: v }), 11, 193)}
            {liveCheck('Match case', 'match-case', panel.matchCase, (v) => set({ matchCase: v }), 11, 209)}
            {liveCheck('Regular expressions', 'regex', panel.regex, (v) => set({ regex: v }), 11, 225)}
            {liveCheck('Text fields contents', 'text-fields', panel.textFields, (v) => set({ textFields: v }), 134, 193)}
            {liveCheck('Frames/Layers/Parameters', 'frames-layers', panel.framesLayers, (v) => set({ framesLayers: v }), 134, 209)}
            {/* Strings in ActionScript e ActionScript: marcáveis e sem efeito (o Flush não tem script); somem com a caixa "Hide features unavailable". */}
            {!unavailable.rows.has('find.stringsInAS') && liveCheck('Strings in ActionScript', 'strings-as', panel.stringsInAS, (v) => set({ stringsInAS: v }), 134, 225)}
            {!unavailable.rows.has('find.actionScript') && liveCheck('ActionScript', 'actionscript', panel.actionScript, (v) => set({ actionScript: v }), 134, 241)}
          </>
        );
      case 'font': {
        const fontList = (data: string, value: string, onPick: (v: string) => void) => (
          <div className="find-field" style={{ top: data === 'font-family' ? 60 : 172 }}>
            <select className="find-select" data-find={data} value={value} onChange={(e) => onPick(e.currentTarget.value)}>
              {!families.some((f) => f.family === value) && <option value={value}>{value}</option>}
              {families.map((f) => (
                <option key={f.family} value={f.family}>{f.family}</option>
              ))}
            </select>
          </div>
        );
        const number = (data: string, value: number, onChange: (v: number) => void, left: number, top: number) => (
          <input
            type="number"
            className="find-num"
            data-find={data}
            min={0}
            value={value}
            style={{ left, top }}
            onChange={(e) => {
              const n = Number(e.currentTarget.value);
              if (Number.isFinite(n) && n >= 0) onChange(n);
            }}
          />
        );
        return (
          <>
            {liveCheck('Font:', 'font-on', panel.fontOn, (v) => set({ fontOn: v }), 11, 62)}
            {panel.fontOn ? fontList('font-family', panel.fontFamily, (v) => set({ fontFamily: v })) : <span className="find-label find-label-left" style={{ top: 64, left: 113 }}>Any font</span>}
            {liveCheck('Style:', 'style-on', panel.styleOn, (v) => set({ styleOn: v }), 11, 92)}
            {panel.styleOn ? (
              <div className="find-field" style={{ top: 90 }}>
                <select className="find-select" data-find="font-style" value={panel.fontStyle} onChange={(e) => set({ fontStyle: e.currentTarget.value as FontStyleName })}>
                  {FIND_FONT_STYLES.map((st) => (
                    <option key={st} value={st}>{st}</option>
                  ))}
                </select>
              </div>
            ) : (
              <span className="find-label find-label-left" style={{ top: 94, left: 113 }}>Any style</span>
            )}
            {liveCheck('Size:', 'size-on', panel.sizeOn, (v) => set({ sizeOn: v }), 11, 122)}
            {panel.sizeOn ? (
              <>
                <span className="find-label find-label-left" style={{ top: 124, left: 113 }}>Min</span>
                {number('size-min', panel.sizeMin, (v) => set({ sizeMin: v }), 138, 121)}
                <span className="find-label find-label-left" style={{ top: 124, left: 222 }}>Max</span>
                {number('size-max', panel.sizeMax, (v) => set({ sizeMax: v }), 256, 121)}
              </>
            ) : (
              <span className="find-label find-label-left" style={{ top: 124, left: 113 }}>Any size</span>
            )}
            <span className="find-label find-label-left" style={{ top: 154, left: 22 }}>Replace with:</span>
            {liveCheck('Font:', 'replace-font-on', panel.replaceFontOn, (v) => set({ replaceFontOn: v }), 11, 175)}
            {panel.replaceFontOn ? fontList('replace-family', panel.replaceFamily, (v) => set({ replaceFamily: v })) : <span className="find-label find-label-left" style={{ top: 177, left: 113 }}>Keep same</span>}
            {/* Replace with Style fica em Keep same e a lista cinza (não como o original). */}
            <span className="find-label find-label-left" style={{ top: 207, left: 30 }}>Style:</span>
            <div className="find-field" style={{ top: 203 }}><select className="find-select" disabled><option /></select></div>
            {liveCheck('Size:', 'replace-size-on', panel.replaceSizeOn, (v) => set({ replaceSizeOn: v }), 11, 236)}
            {panel.replaceSizeOn ? number('replace-size', panel.replaceSize, (v) => set({ replaceSize: v }), 113, 233) : <span className="find-label find-label-left" style={{ top: 238, left: 113 }}>Keep same</span>}
          </>
        );
      }
    }
  };

  const pick = (hex: string | null) => {
    const c = hex ? canonicalColor(hex) : undefined;
    if (picker && c) set(picker.which === 'color' ? { color: c } : { replaceColor: c });
    setPicker(null);
  };

  return (
    <PanelBody panel="findReplace" bare>
      <div className="find-panel" data-find-panel="true">
        <span className="find-label" style={{ top: 13 }}>Search in:</span>
        <div className="find-field" style={{ top: 10 }}>
          <select className="find-select" data-find="search-in" value={panel.searchIn} onChange={(e) => set({ searchIn: e.currentTarget.value as SearchIn })}>
            {(Object.keys(SEARCH_IN_LABELS) as SearchIn[]).map((k) => (
              <option key={k} value={k}>{SEARCH_IN_LABELS[k]}</option>
            ))}
          </select>
        </div>
        <span className="find-label" style={{ top: 38 }}>For:</span>
        <div className="find-field" style={{ top: 35 }}>
          <select className="find-select" data-find="for" value={page} onChange={(e) => set({ page: e.currentTarget.value as FindFor })}>
            {FIND_FOR_ITEMS.map((i) => (
              <option key={i.id} value={i.id}>{i.label}</option>
            ))}
          </select>
        </div>
        <div className="find-rule" style={{ top: 101, left: 10, right: 90 }} />
        {body()}
        <div className="find-rule" style={{ top: 256, left: 10, right: 90 }} />
        <label className="find-check" style={{ left: 11, top: 263 }}>
          <input type="checkbox" data-find="live-edit" checked={panel.liveEdit} onChange={(e) => set({ liveEdit: e.currentTarget.checked })} />
          Live edit
        </label>

        <div className="find-buttons">
          <button type="button" className="find-button default" data-find="find-next" onClick={api.findNext}>Find Next</button>
          <button type="button" className="find-button" data-find="find-all" onClick={api.findAll}>Find All</button>
          <div className="find-rule find-rule-buttons" />
          <button type="button" className="find-button" data-find="replace" onClick={api.replace}>Replace</button>
          <button type="button" className="find-button" data-find="replace-all" onClick={api.replaceAll}>Replace All</button>
        </div>

        <div className="find-list" data-find="list" data-active={active ? 'true' : undefined}>
          <div className="find-list-head" role="row">
            {COLUMN_TITLES.slice(0, columns).map((title, col) => (
              <div key={title} className="find-col" style={{ width: panel.columns[col] }}>
                <span>{title}</span>
                <div className="find-col-grip" data-col={col} onPointerDown={(e) => startResize(e, col)} onPointerMove={moveResize} onPointerUp={() => (drag.current = null)} />
              </div>
            ))}
          </div>
          <div className="find-list-body">
            {session.rows.map((row, i) => (
              <div key={i} className={`find-row${session.selectedRow === i ? ' selected' : ''}`} role="row" onClick={() => api.selectRow(i)}>
                <div className="find-col" style={{ width: panel.columns[0] }} title={row.location}>{row.location}</div>
                <div className="find-col" style={{ width: panel.columns[1] }}>{row.matched}</div>
                {columns === 3 && <div className="find-col" style={{ width: panel.columns[2] }}>{row.type}</div>}
              </div>
            ))}
          </div>
        </div>
        <div className="find-status" data-find="status">{statusText(session.status)}</div>
      </div>
      {picker && (
        <ColorPicker
          anchor={picker.anchor}
          current={panel[picker.which]}
          noColorEnabled={false}
          hideNoColor
          alpha={alphaOf(panel[picker.which])}
          onPick={pick}
          onClose={() => setPicker(null)}
        />
      )}
    </PanelBody>
  );
}

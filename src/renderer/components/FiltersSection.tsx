// O corpo da seção FILTERS do Properties de uma instância: a lista Property/Value com um grupo por filtro, os campos de cada um (número
// clicável e arrastável, cadeado de Blur X/Y, listas, caixas, cores, gradiente), a linha desligada, a seleção da linha, o arrastar para reordenar
// e os seis botões com os menus Add filter, Presets e Clipboard. Só a interface: a regra (faixas, o que cada campo aceita, as edições da lista,
// o passo de cada gesto) vive em src/core/filters.ts e o App grava o passo e aplica.

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { alphaOf } from '../../core/color';
import {
  ADD_FILTER_MENU,
  FILTER_FIELDS,
  FILTER_LABELS,
  filterFieldText,
  isNumericFilterField,
  parseFilterField,
  scrubFilterField,
  type AddFilterItem,
  type Filter,
  type FilterField,
  type FilterListEdit,
  type NumericFilterField,
} from '../../core/filters';
import type { FilterPreset } from '../../core/filterPresets';
import { IDENTITY } from '../../core/affine';
import { setStopColor, type Gradient, type GradientStop } from '../../core/gradient';
import { Icon } from '../icons';
import { GradientEditor } from './GradientEditor';
import { ColorChip } from './SidePanels';

export interface FiltersSectionProps {
  /** null = listas diferentes: a lista aparece vazia. */
  list: readonly Filter[] | null;
  /** Já em presetMenuOrder. */
  presets: readonly FilterPreset[];
  canPaste: boolean;
  blurLocked: boolean;
  onToggleBlurLock: () => void;
  /** Um gesto da lista: o App grava filterEditStep(edit) antes. */
  onEdit: (edit: FilterListEdit) => void;
  /** Começo e fim do arraste de um número: uma linha só ao soltar. */
  onDrag: (phase: 'begin' | 'end') => void;
  /** Copy Selected e Copy All: sem linha no History. */
  onCopy: (filters: readonly Filter[]) => void;
  onPaste: (at: number) => void;
  onPreset: (command: 'saveAs' | 'rename' | 'delete' | { apply: string }) => void;
}

const ADD_LABELS: Readonly<Record<AddFilterItem, string>> = {
  removeAll: 'Remove All',
  enableAll: 'Enable All',
  disableAll: 'Disable All',
  ...FILTER_LABELS,
};

const QUALITY_LABELS = [['low', 'Low'], ['medium', 'Medium'], ['high', 'High']] as const;
const TYPE_LABELS = [['inner', 'Inner'], ['outer', 'Outer'], ['full', 'Full']] as const;

/** Um menu que abre embaixo do botão e fecha com o clique fora ou Esc. */
function ButtonMenu(props: { name: string; icon: ReactNode; title: string; open: boolean; onOpen: (open: boolean) => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const { open, onOpen } = props;
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onOpen(false);
    window.addEventListener('mousedown', away);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('mousedown', away);
      window.removeEventListener('keydown', esc);
    };
  }, [open, onOpen]);
  return (
    <div className="filter-menu-host" ref={ref}>
      <button type="button" className="filter-button" data-filter-button={props.name} title={props.title} aria-haspopup="menu" aria-expanded={open} onClick={() => onOpen(!open)}>
        {props.icon}
      </button>
      {open && <ul className="style-list-menu filter-menu" role="menu">{props.children}</ul>}
    </div>
  );
}

function MenuItem(props: { label: string; disabled?: boolean; onPick: () => void }) {
  return (
    <li
      role="menuitem" aria-disabled={props.disabled || undefined} data-filter-menu-item={props.label}
      className={`style-list-item${props.disabled ? ' disabled' : ''}`}
      onClick={() => !props.disabled && props.onPick()}
    >
      <span>{props.label}</span>
    </li>
  );
}
const MenuSeparator = () => <li role="separator" className="filter-menu-separator" />;

/**
 * O número de um campo: clicar sem mover abre o campo (Enter e perder o foco confirmam, também com o mesmo valor; Esc grava duas linhas vazias);
 * arrastar muda o valor ao vivo, 1 por pixel de tela, e vale uma linha só ao soltar.
 */
function NumberField(props: { id: string; field: NumericFilterField; value: number; onSet: (value: number) => void; onTouch: () => void; onDrag: (phase: 'begin' | 'end') => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const cancelled = useRef(false);
  const drag = useRef<{ x: number; start: number; moved: boolean } | null>(null);
  if (editing) {
    const commit = () => {
      if (cancelled.current) {
        cancelled.current = false;
        return;
      }
      const text = draft;
      setEditing(false);
      setDraft(null);
      props.onSet(text === null ? props.value : parseFilterField(props.field, text));
    };
    return (
      <input
        className="prop-edit filter-edit" data-filter-field={props.id} autoFocus
        value={draft ?? filterFieldText(props.value)}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commit();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            cancelled.current = true;
            setEditing(false);
            setDraft(null);
            props.onTouch();
          }
        }}
        onBlur={commit}
      />
    );
  }
  return (
    <span
      className="prop-value link filter-scrub" data-filter-field={props.id}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, start: props.value, moved: false };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const dx = e.clientX - d.x;
        if (!d.moved) {
          if (Math.abs(dx) < 1) return;
          d.moved = true;
          props.onDrag('begin');
        }
        props.onSet(scrubFilterField(props.field, d.start, dx));
      }}
      onPointerUp={() => {
        const d = drag.current;
        drag.current = null;
        if (!d) return;
        if (d.moved) props.onDrag('end');
        else setEditing(true);
      }}
      onLostPointerCapture={() => {
        if (drag.current?.moved) props.onDrag('end');
        drag.current = null;
      }}
    >
      {filterFieldText(props.value)}
    </span>
  );
}

const linearOf = (stops: readonly GradientStop[]): Gradient => ({ kind: 'linear', stops, overflow: 'extend', linearRGB: false, matrix: IDENTITY });
const barBackground = (stops: readonly GradientStop[]): string =>
  `linear-gradient(to right, ${stops.map((s) => `${cssColor(s.color)} ${(s.position * 100) / 255}%`).join(', ')})`;
function cssColor(c: string): string {
  const m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(c);
  if (!m) return c;
  return m[2] ? `rgba(${parseInt(m[1]!.slice(0, 2), 16)}, ${parseInt(m[1]!.slice(2, 4), 16)}, ${parseInt(m[1]!.slice(4, 6), 16)}, ${parseInt(m[2], 16) / 255})` : `#${m[1]}`; // doc-color: a cor do filtro
}

/** O gradiente do Gradient Glow e do Gradient Bevel: a barra abre o editor do Color com a caixa de cor do ponteiro selecionado. */
function GradientField(props: { id: string; stops: readonly GradientStop[]; onSet: (stops: readonly GradientStop[]) => void }) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      // O seletor de cor do ponteiro é uma janela por cima: o clique nele não fecha o editor.
      if (!ref.current?.contains(e.target as Node) && !(e.target as Element).closest?.('.color-picker')) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('mousedown', away);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('mousedown', away);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);
  const g = linearOf(props.stops);
  const at = Math.min(selected, props.stops.length - 1);
  return (
    <div className="filter-gradient" ref={ref}>
      <button type="button" className="filter-gradient-bar" data-filter-gradient={props.id} style={{ background: barBackground(props.stops) }} onClick={() => setOpen((o) => !o)} />
      {open && (
        <div className="filter-gradient-popup">
          <GradientEditor gradient={g} selected={at} onSelect={setSelected} onChange={(look, _gesture, index) => {
            setSelected(index);
            props.onSet(look.stops);
          }} />
          <div className="prop-row">
            <span className="prop-label">Color:</span>
            <ColorChip
              color={props.stops[at]!.color} title="Gradient stop color" target="fill" className="prop-chip" noColorEnabled={false}
              alpha={alphaOf(props.stops[at]!.color)}
              onPick={(hex) => hex && props.onSet(setStopColor(g, at, hex).stops)}
            />
          </div>
        </div>
      )}
    </div>
  );
}

export function FiltersSection(props: FiltersSectionProps) {
  const list = props.list ?? [];
  const [selected, setSelected] = useState<number | null>(null);
  const [collapsed, setCollapsed] = useState<ReadonlySet<number>>(new Set());
  const [menu, setMenu] = useState<'add' | 'presets' | 'clipboard' | null>(null);
  const [dropAt, setDropAt] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const reorder = useRef<{ from: number; y: number; moved: boolean } | null>(null);
  const grew = useRef(list.length);
  // Para onde vai a seleção quando a lista crescer: o filtro acrescentado (o último) ou o primeiro colado.
  const want = useRef<number | null>(null);
  const current = selected !== null && selected < list.length ? selected : null;

  // O filtro acrescentado fica selecionado e a lista rola até ele.
  useEffect(() => {
    if (list.length > grew.current && box.current) {
      const target = want.current;
      want.current = null;
      setSelected(target ?? list.length - 1);
      if (target === null) box.current.scrollTop = box.current.scrollHeight;
    }
    grew.current = list.length;
  }, [list.length]);

  const edit = (e: FilterListEdit) => props.onEdit(e);
  const insertionAt = (y: number): number => {
    const groups = Array.from(box.current?.querySelectorAll<HTMLElement>('[data-filter-group]') ?? []);
    for (let k = 0; k < groups.length; k++) {
      const r = groups[k]!.getBoundingClientRect();
      if (y < r.top + r.height / 2) return k;
    }
    return groups.length;
  };

  const fieldRow = (i: number, f: Filter, def: { field: FilterField; label: string; unit?: string }) => {
    const id = `${i}:${def.field}`;
    const rec = f as unknown as Record<string, unknown>;
    let control: ReactNode;
    if (isNumericFilterField(def.field)) {
      const field = def.field;
      control = (
        <NumberField
          id={id} field={field} value={rec[field] as number}
          onSet={(value) => edit({ kind: 'field', index: i, field, value, locked: props.blurLocked })}
          onTouch={() => edit({ kind: 'touch' })}
          onDrag={props.onDrag}
        />
      );
    } else if (def.field === 'quality' || def.field === 'type') {
      const options = def.field === 'quality' ? QUALITY_LABELS : TYPE_LABELS;
      control = (
        <select data-filter-select={id} value={rec[def.field] as string} onChange={(e) => edit({ kind: 'field', index: i, field: def.field, value: e.target.value })}>
          {options.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
        </select>
      );
    } else if (def.field === 'knockout' || def.field === 'inner' || def.field === 'hideObject') {
      control = <input type="checkbox" data-filter-check={id} checked={rec[def.field] as boolean} onChange={(e) => edit({ kind: 'field', index: i, field: def.field, value: e.target.checked })} />;
    } else if (def.field === 'stops') {
      control = <GradientField id={`${i}`} stops={(f as { stops: readonly GradientStop[] }).stops} onSet={(stops) => edit({ kind: 'field', index: i, field: 'stops', value: stops })} />;
    } else {
      const color = rec[def.field] as string;
      control = (
        <span data-filter-color={id}>
          <ColorChip
            color={color} title={def.label} target="fill" className="prop-chip" noColorEnabled={false} alpha={alphaOf(color)}
            onPick={(hex) => hex && edit({ kind: 'field', index: i, field: def.field, value: hex })}
          />
        </span>
      );
    }
    const lockHere = def.field === 'blurY' && f.name !== 'adjustColor';
    return (
      <div className="prop-row filter-field-row" key={def.field} data-filter-property={id}>
        <span className="prop-label filter-label">{def.label}:</span>
        {control}
        {def.unit && isNumericFilterField(def.field) && <span className="prop-unit">{def.unit}</span>}
        {lockHere && (
          <button type="button" className="filter-lock" data-filter-lock={i} aria-pressed={props.blurLocked} title="Link Blur X and Blur Y" onClick={props.onToggleBlurLock}>
            {props.blurLocked ? Icon.filterLockLinked : Icon.filterLockUnlinked}
          </button>
        )}
      </div>
    );
  };

  const pick = (item: AddFilterItem) => {
    setMenu(null);
    if (item === 'removeAll') edit({ kind: 'removeAll' });
    else if (item === 'enableAll' || item === 'disableAll') edit({ kind: 'enableAll', enabled: item === 'enableAll' });
    else edit({ kind: 'add', name: item });
  };
  const noPresets = props.presets.length === 0;
  const row = current === null ? null : list[current]!;

  return (
    <div className="filters-section">
      <div className="prop-row filters-head"><span className="prop-label wide">Property</span><span className="prop-label wide">Value</span></div>
      <div className="filters-list" ref={box} data-filters-list>
        {list.map((f, i) => {
          const folded = collapsed.has(i);
          return (
            <div className={`filter-group${dropAt === i ? ' drop-before' : ''}${dropAt === list.length && i === list.length - 1 ? ' drop-after' : ''}`} key={i} data-filter-group={i}>
              <div
                className={`prop-row filter-row${current === i ? ' selected' : ''}${f.enabled ? '' : ' off'}`} data-filter-row={i}
                onPointerDown={(e) => {
                  if (e.button !== 0 || (e.target as Element).closest('[data-filter-toggle]')) return;
                  e.currentTarget.setPointerCapture(e.pointerId);
                  reorder.current = { from: i, y: e.clientY, moved: false };
                  setSelected(i);
                }}
                onPointerMove={(e) => {
                  const d = reorder.current;
                  if (!d) return;
                  if (!d.moved && Math.abs(e.clientY - d.y) < 4) return;
                  d.moved = true;
                  setDropAt(insertionAt(e.clientY));
                }}
                onPointerUp={(e) => {
                  const d = reorder.current;
                  reorder.current = null;
                  setDropAt(null);
                  if (!d?.moved) return;
                  const p = insertionAt(e.clientY);
                  const to = p > d.from ? p - 1 : p;
                  if (to !== d.from) {
                    edit({ kind: 'move', from: d.from, to });
                    setSelected(to);
                  }
                }}
                onLostPointerCapture={() => {
                  reorder.current = null;
                  setDropAt(null);
                }}
              >
                <span
                  className="filter-toggle" data-filter-toggle={i}
                  onClick={() => setCollapsed((s) => {
                    const next = new Set(s);
                    if (!next.delete(i)) next.add(i);
                    return next;
                  })}
                >
                  {folded ? Icon.triangleRight : Icon.triangleDown}
                </span>
                <span className="filter-name">{FILTER_LABELS[f.name]}</span>
                {!f.enabled && <span className="filter-off-mark" aria-label="Disabled">{Icon.filterOffMark}</span>}
              </div>
              {f.enabled && !folded && FILTER_FIELDS[f.name].map((def) => fieldRow(i, f, def))}
            </div>
          );
        })}
      </div>
      <div className="filters-buttons">
        <ButtonMenu name="add" icon={Icon.filterAdd} title="Add filter" open={menu === 'add'} onOpen={(o) => setMenu(o ? 'add' : null)}>
          {ADD_FILTER_MENU.map((item, k) =>
            item === 'separator' ? (
              <MenuSeparator key={`s${k}`} />
            ) : (
              <MenuItem key={item} label={ADD_LABELS[item]} disabled={(item === 'removeAll' || item === 'enableAll' || item === 'disableAll') && list.length === 0} onPick={() => pick(item)} />
            ),
          )}
        </ButtonMenu>
        <ButtonMenu name="presets" icon={Icon.filterPresets} title="Presets" open={menu === 'presets'} onOpen={(o) => setMenu(o ? 'presets' : null)}>
          <MenuItem label="Save as..." onPick={() => { setMenu(null); props.onPreset('saveAs'); }} />
          <MenuItem label="Rename..." disabled={noPresets} onPick={() => { setMenu(null); props.onPreset('rename'); }} />
          <MenuItem label="Delete..." disabled={noPresets} onPick={() => { setMenu(null); props.onPreset('delete'); }} />
          {!noPresets && <MenuSeparator />}
          {props.presets.map((p) => <MenuItem key={p.name} label={p.name} onPick={() => { setMenu(null); props.onPreset({ apply: p.name }); }} />)}
        </ButtonMenu>
        <ButtonMenu name="clipboard" icon={Icon.filterClipboard} title="Clipboard" open={menu === 'clipboard'} onOpen={(o) => setMenu(o ? 'clipboard' : null)}>
          <MenuItem label="Copy Selected" disabled={row === null} onPick={() => { setMenu(null); if (row) props.onCopy([row]); }} />
          <MenuItem label="Copy All" disabled={list.length === 0} onPick={() => { setMenu(null); props.onCopy(list); }} />
          <MenuItem label="Paste" disabled={!props.canPaste} onPick={() => { setMenu(null); const at = current ?? 0; want.current = at; props.onPaste(at); setSelected(at); }} />
        </ButtonMenu>
        <button
          type="button" className="filter-button" data-filter-button="enable" title="Enable or disable filter" disabled={row === null}
          onClick={() => current !== null && edit({ kind: 'enable', index: current, enabled: !list[current]!.enabled })}
        >{Icon.filterEnable}</button>
        <button type="button" className="filter-button" data-filter-button="reset" title="Reset filter" disabled={row === null} onClick={() => current !== null && edit({ kind: 'reset', index: current })}>{Icon.filterReset}</button>
        <button
          type="button" className="filter-button" data-filter-button="delete" title="Delete filter" disabled={row === null}
          onClick={() => {
            if (current === null) return;
            edit({ kind: 'remove', index: current });
            setSelected(null);
          }}
        >{Icon.filterDelete}</button>
      </div>
    </div>
  );
}

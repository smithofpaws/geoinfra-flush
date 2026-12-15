import { FiltersSection, type FiltersSectionProps } from './FiltersSection';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { TextRenderingMode } from '../../core/text/field';
import { FONT_PREVIEW_SIZES, type FontFamilyEntry, type FontPreviewSize } from '../../core/text/fontMenus';
import type { Shown, TextPanelView } from '../../core/text/textPanel';
import type { TextChange } from '../../core/text/textProps';
import { Icon } from '../icons';
import { CharacterEmbeddingDialog, CustomAntiAliasDialog } from './TextDialogs';

const TYPE_LABELS = { static: 'Static Text', dynamic: 'Dynamic Text', input: 'Input Text' } as const;
const AA_LABELS: readonly [TextRenderingMode, string][] = [
  ['device', 'Use device fonts'],
  ['bitmap', 'Bitmap text [no anti-alias]'],
  ['standard', 'Anti-alias for animation'],
  ['advanced', 'Anti-alias for readability'],
  ['customThicknessSharpness', 'Custom anti-alias'],
];
const LINE_LABELS = { singleLine: 'Single line', multiline: 'Multiline', multilineNoWrap: 'Multiline no wrap', password: 'Password' } as const;
const ORIENTATION_LABELS = { horizontal: 'Horizontal', verticalLeftToRight: 'Vertical, left to right', verticalRightToLeft: 'Vertical, right to left' } as const;

/** Número clicável do painel: o clique abre o campo com o valor selecionado; Enter e perder o foco aplicam, Esc cancela. `text` é o que se mostra (uma casa, "-" se misturado). */
function NumberField(props: { id: string; text: string; editText: string; enabled?: boolean; unit?: string; onCommit: (v: number) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  const finished = useRef(false);
  if (props.enabled === false) return <span className="prop-value disabled" data-prop={props.id}>{props.text}</span>;
  if (typed === null) {
    return (
      <span
        className="prop-value link"
        data-prop={props.id}
        onClick={() => {
          finished.current = false;
          setTyped(props.editText);
        }}
      >
        {props.text}
        {props.unit ? ` ${props.unit}` : ''}
      </span>
    );
  }
  const finish = (apply: boolean) => {
    if (finished.current) return;
    finished.current = true;
    const n = Number(typed.trim());
    setTyped(null);
    // Texto que não é número: o campo volta ao valor de antes, sem aviso.
    if (apply && typed.trim() !== '' && Number.isFinite(n)) props.onCommit(n);
  };
  return (
    <input
      className="prop-edit"
      data-prop={props.id}
      ref={(el) => {
        if (el && document.activeElement !== el) {
          el.focus();
          el.select();
        }
      }}
      value={typed}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setTyped(e.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') finish(true);
        else if (e.key === 'Escape') finish(false);
      }}
    />
  );
}

/** Caixa de texto do painel (Link, Target, Variable, nome): Enter e perder o foco aplicam; o valor mostrado vem do modelo. */
function TextBox(props: { id: string; value: string | null; enabled?: boolean; placeholder?: string; onCommit: (v: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? props.value ?? '';
  const commit = () => {
    if (draft === null) return;
    const v = draft;
    setDraft(null);
    if (v !== (props.value ?? '')) props.onCommit(v);
  };
  return (
    <input
      className="prop-input"
      data-prop={props.id}
      disabled={props.enabled === false}
      placeholder={props.placeholder}
      value={shown}
      spellCheck={false}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
        else if (e.key === 'Escape') setDraft(null);
      }}
    />
  );
}

/** Um botão que liga e desliga (Selectable, HTML, borda, sub e sobrescrito, Rotate). Misturado = desligado. */
function Toggle(props: { id: string; title: string; icon: ReactNode; shown: Shown<boolean>; onChange: (on: boolean) => void }) {
  const on = props.shown.value === true;
  return (
    <button className={`icon-button${on ? ' toggled' : ''}`} data-prop={props.id} title={props.title} aria-label={props.title} aria-pressed={on} disabled={!props.shown.enabled} onClick={() => props.onChange(!on)}>
      {props.icon}
    </button>
  );
}

/** A lista Family: os itens (dispositivo, japonesas, símbolos de fonte "Nome*", instaladas), a coluna Sample (Show font preview) e o tamanho dela. */
export interface FontListProps {
  readonly entries: readonly FontFamilyEntry[];
  readonly preview: boolean;
  readonly size: FontPreviewSize;
}

/**
 * A lista aberta da Family: desenhada no `body` (portal, position: fixed) para não ficar atrás do corpo do painel,
 * com a marca da fonte atual, o tipo, o nome e, ligada a prévia, a coluna Sample na própria fonte com a altura da linha do tamanho escolhido.
 */
function FamilyList({ anchor, list, current, onPick, onClose }: { anchor: DOMRect; list: FontListProps; current: string; onPick: (e: FontFamilyEntry) => void; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const down = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('mousedown', down, true);
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('mousedown', down, true);
      window.removeEventListener('keydown', key, true);
    };
  }, [onClose]);
  const metrics = FONT_PREVIEW_SIZES[list.size];
  const width = Math.max(anchor.width, list.preview ? 300 : 220);
  const left = Math.max(0, Math.min(anchor.left, window.innerWidth - width - 4));
  const top = Math.min(anchor.bottom + 1, Math.max(0, window.innerHeight - 320));
  return createPortal(
    <div ref={ref} className="family-list" role="listbox" aria-label="Family" data-family-list style={{ left, top, width }}>
      {list.entries.map((e, i) => {
        const prev = list.entries[i - 1];
        return (
          <div key={`${e.group}-${e.label}-${e.key}`}>
            {prev && (prev.group !== e.group || prev.script !== e.script) && <div className="family-sep" />}
            <button
              type="button"
              role="option"
              aria-selected={e.key === current}
              className={`family-row${e.key === current ? ' current' : ''}`}
              data-family={e.key}
              style={list.preview ? { height: metrics.rowPx } : undefined}
              onClick={() => onPick(e)}
            >
              <span className="family-check">{e.key === current ? '✓' : ''}</span>
              <span className={`family-kind family-kind-${e.kind}`}>{e.kind === 'opentype' ? 'O' : e.kind === 'truetype' ? 'T' : ''}</span>
              <span className="family-name">{e.label}</span>
              {list.preview && (
                <span className="family-sample" style={{ fontSize: metrics.samplePx, fontFamily: e.group === 'installed' ? `"${e.key}"` : undefined }}>
                  {e.sample}
                </span>
              )}
            </button>
          </div>
        );
      })}
    </div>,
    document.body,
  );
}

export interface TextPropertiesProps {
  readonly view: TextPanelView;
  /** A lista Family. */
  readonly fontList: FontListProps;
  /**
   * Escolher um item da lista (`'list'`) ou digitar o começo do nome e confirmar com Enter (`'typed'`): o App monta a mudança (família, ou o símbolo de fonte). A digitada
   * grava a linha do History duas vezes, como o original.
   */
  readonly onFamily: (entry: FontFamilyEntry, how: 'list' | 'typed') => void;
  /** A cor de preenchimento da barra: o que a Text mostra no Color (o do campo vem do `view`). */
  readonly barColor: string;
  /** O Color do Properties: quem monta é o painel (ColorChip). */
  readonly renderColor: (color: string, onPick: (hex: string) => void) => ReactNode;
  /** POSITION AND SIZE: o painel o monta (X, Y, W, H com o cadeado) e o passa pronto. */
  readonly position?: ReactNode;
  readonly onChange: (c: TextChange) => void;
  /** FILTERS do campo (a mesma seção); ausente = sem a seção. */
  readonly filters?: FiltersSectionProps;
}

/**
 * O Properties de um campo de texto (escolhido ou em edição) e da Text sem nada escolhido: o cabeçalho (o "T" e a lista do
 * tipo, o nome da instância), POSITION AND SIZE, CHARACTER, PARAGRAPH, OPTIONS e FILTERS (a seção). Só mostra o `TextPanelView` e devolve
 * `TextChange`; a regra (habilitação, limites, o que a troca de tipo faz) é do core.
 */
export function TextProperties({ view, fontList, onFamily, barColor, renderColor, position, onChange, filters }: TextPropertiesProps) {
  const c = view.character;
  const p = view.paragraph;
  const [aaDialog, setAaDialog] = useState(false);
  const [embedDialog, setEmbedDialog] = useState(false);
  const [familyDraft, setFamilyDraft] = useState<string | null>(null);
  const [familyAnchor, setFamilyAnchor] = useState<DOMRect | null>(null);
  // O Enter tira o foco do campo e o onBlur chega antes de a renderização limpar o rascunho: sem a trava a família entraria duas vezes.
  const familyFinished = useRef(false);
  const tool = view.header === 'tool';
  const commitFamily = (how: 'list' | 'typed') => {
    if (familyFinished.current || familyDraft === null) return;
    familyFinished.current = true;
    const typed = familyDraft;
    setFamilyDraft(null);
    // Digitar completa pelo começo do nome, sem aviso; nome que nada completa volta ao de antes.
    const hit = typed === '' ? null : (fontList.entries.find((f) => f.label.toLowerCase().startsWith(typed.toLowerCase())) ?? null);
    if (hit && hit.key !== c.family.value) onFamily(hit, how);
  };
  return (
    <>
      <div className="prop-target instance-header" data-text-panel={tool ? 'tool' : 'field'}>
        <span className="prop-target-tool">{Icon.text}</span>
        {tool ? (
          <>
            <div className="prop-target-kind">Text Tool</div>
            <select className="prop-select" aria-label="Text type" data-prop="textType" value={view.textType ?? ''} onChange={(e) => onChange({ kind: 'textType', textType: e.target.value as 'static' | 'dynamic' | 'input' })}>
              {(Object.keys(TYPE_LABELS) as (keyof typeof TYPE_LABELS)[]).map((t) => <option key={t} value={t}>{TYPE_LABELS[t]}</option>)}
            </select>
          </>
        ) : (
          <select className="prop-select" aria-label="Text type" data-prop="textType" value={view.textType ?? ''} onChange={(e) => onChange({ kind: 'textType', textType: e.target.value as 'static' | 'dynamic' | 'input' })}>
            {view.textType === null && <option value="" />}
            {(Object.keys(TYPE_LABELS) as (keyof typeof TYPE_LABELS)[]).map((t) => <option key={t} value={t}>{TYPE_LABELS[t]}</option>)}
          </select>
        )}
      </div>
      {view.instanceName && (
        <div className="prop-row">
          <TextBox id="instanceName" value={view.instanceName.value} placeholder="<Instance Name>" onCommit={(name) => onChange({ kind: 'instanceName', name })} />
        </div>
      )}
      {view.position && position}

      <details open className="prop-section" data-section="character">
        <summary>CHARACTER</summary>
        <div className="prop-row">
          <span className="prop-label">Family:</span>
          <input
            className="prop-input"
            data-prop="family"
            value={familyDraft ?? c.familyLabel}
            spellCheck={false}
            onChange={(e) => {
              familyFinished.current = false;
              setFamilyDraft(e.target.value);
            }}
            onBlur={() => commitFamily('list')}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                commitFamily('typed');
                // O teclado volta ao documento (o Ctrl+Z seguinte desfaz a mudança): na edição o palco devolve o foco à caixa do texto.
                e.currentTarget.blur();
              } else if (e.key === 'Escape') setFamilyDraft(null);
            }}
          />
          <button type="button" className="icon-button family-drop" data-prop="familyList" aria-label="Family list" title="Family list" onClick={(e) => setFamilyAnchor(e.currentTarget.parentElement!.getBoundingClientRect())}>
            {'▾'}
          </button>
          {familyAnchor && (
            <FamilyList
              anchor={familyAnchor}
              list={fontList}
              current={c.family.value ?? ''}
              onPick={(entry) => {
                setFamilyAnchor(null);
                if (entry.key !== c.family.value) onFamily(entry, 'list');
              }}
              onClose={() => setFamilyAnchor(null)}
            />
          )}
        </div>
        <div className="prop-row">
          <span className="prop-label">Style:</span>
          <select className="prop-select" data-prop="style" value={c.style.value ?? ''} onChange={(e) => onChange({ kind: 'fontStyle', style: e.target.value, via: 'panel' })}>
            {c.style.value === null && <option value="" />}
            {c.styles.map((s) => <option key={s} value={s}>{s}</option>)}
            {c.style.value !== null && !c.styles.includes(c.style.value) && <option value={c.style.value}>{c.style.value}</option>}
          </select>
        </div>
        <div className="prop-row">
          <span className="prop-label">Size:</span>
          <NumberField id="size" text={c.sizeText} editText={c.size.value === null ? '' : String(c.size.value)} unit={c.size.value === null ? '' : 'pt'} onCommit={(v) => onChange({ kind: 'size', size: v })} />
          <span className="prop-gap" />
          <span className="prop-label wide">Letter spacing:</span>
          <NumberField id="letterSpacing" text={c.letterSpacingText} editText={c.letterSpacing.value === null ? '' : String(c.letterSpacing.value)} onCommit={(v) => onChange({ kind: 'letterSpacing', value: v })} />
        </div>
        <div className="prop-row">
          <span className="prop-label">Color:</span>
          {renderColor(tool ? barColor : (c.color.value ?? barColor), (hex) => onChange({ kind: 'fillColor', color: hex }))}
          <span className="prop-gap" />
          <label className="prop-check">
            <input type="checkbox" data-prop="autoKern" checked={c.autoKern.value === true} disabled={!c.autoKern.enabled} onChange={(e) => onChange({ kind: 'autoKern', on: e.target.checked })} />
            Auto kern
          </label>
        </div>
        <div className="prop-row">
          <span className="prop-label">Anti-alias:</span>
          <select
            className="prop-select"
            data-prop="renderingMode"
            value={c.renderingMode.value ?? ''}
            onChange={(e) => {
              const mode = e.target.value as TextRenderingMode;
              if (mode === 'customThicknessSharpness') setAaDialog(true);
              else onChange({ kind: 'renderingMode', mode });
            }}
          >
            {c.renderingMode.value === null && <option value="" />}
            {AA_LABELS.map(([mode, label]) => <option key={mode} value={mode}>{label}</option>)}
          </select>
          {c.renderingMode.value === 'customThicknessSharpness' && <button className="small-button" data-prop="customAa" onClick={() => setAaDialog(true)}>Custom...</button>}
        </div>
        <div className="prop-row text-buttons">
          <Toggle id="selectable" title="Selectable" icon={Icon.textSelectable} shown={c.selectable} onChange={(on) => onChange({ kind: 'selectable', on })} />
          <Toggle id="renderAsHTML" title="Render text as HTML" icon={Icon.textHtml} shown={c.renderAsHTML} onChange={(on) => onChange({ kind: 'renderAsHTML', on })} />
          <Toggle id="border" title="Show border around text" icon={Icon.textBorder} shown={c.border} onChange={(on) => onChange({ kind: 'border', on })} />
          <span className="prop-gap" />
          <Toggle id="superscript" title="Superscript" icon={Icon.textSuper} shown={c.superscript} onChange={() => onChange({ kind: 'toggleCharacterPosition', position: 'superscript' })} />
          <Toggle id="subscript" title="Subscript" icon={Icon.textSub} shown={c.subscript} onChange={() => onChange({ kind: 'toggleCharacterPosition', position: 'subscript' })} />
        </div>
        {c.embeddingButton && (
          <div className="prop-row">
            <button className="small-button" data-prop="embedding" onClick={() => setEmbedDialog(true)}>Character Embedding...</button>
          </div>
        )}
      </details>

      <details open className="prop-section" data-section="paragraph">
        <summary>PARAGRAPH</summary>
        <div className="prop-row">
          <span className="prop-label">Format:</span>
          {([['left', 'Align left', Icon.alignLeftText], ['center', 'Align center', Icon.alignCenterText], ['right', 'Align right', Icon.alignRightText], ['justify', 'Justify', Icon.alignJustify]] as const).map(([alignment, title, icon]) => (
            <button key={alignment} className={`icon-button${p.alignment.value === alignment ? ' toggled' : ''}`} data-prop={`align-${alignment}`} title={title} aria-label={title} aria-pressed={p.alignment.value === alignment} onClick={() => onChange({ kind: 'alignment', alignment })}>
              {icon}
            </button>
          ))}
        </div>
        <div className="prop-row">
          <span className="prop-label">Spacing:</span>
          <NumberField id="indent" text={fmt(p.indent)} editText={edit(p.indent)} unit="px" onCommit={(v) => onChange({ kind: 'indent', value: v })} />
          <span className="prop-gap" />
          <NumberField id="lineSpacing" text={fmt(p.lineSpacing)} editText={edit(p.lineSpacing)} unit="pt" onCommit={(v) => onChange({ kind: 'lineSpacing', value: v })} />
        </div>
        <div className="prop-row">
          <span className="prop-label">Margins:</span>
          <NumberField id="leftMargin" text={fmt(p.leftMargin)} editText={edit(p.leftMargin)} unit="px" onCommit={(v) => onChange({ kind: 'leftMargin', value: v })} />
          <span className="prop-gap" />
          <NumberField id="rightMargin" text={fmt(p.rightMargin)} editText={edit(p.rightMargin)} unit="px" onCommit={(v) => onChange({ kind: 'rightMargin', value: v })} />
        </div>
        <div className="prop-row">
          <span className="prop-label">Behavior:</span>
          <select className="prop-select" data-prop="lineType" disabled={!p.lineType.enabled} value={p.lineType.value ?? ''} onChange={(e) => onChange({ kind: 'lineType', lineType: e.target.value as keyof typeof LINE_LABELS })}>
            {p.lineType.value === null && <option value="" />}
            {p.lineTypes.map((t) => <option key={t} value={t}>{LINE_LABELS[t]}</option>)}
          </select>
        </div>
        <div className="prop-row">
          <span className="prop-label">Orientation:</span>
          <select className="prop-select" data-prop="orientation" disabled={!p.orientation.enabled} value={p.orientation.value ?? ''} onChange={(e) => onChange({ kind: 'orientation', orientation: e.target.value as keyof typeof ORIENTATION_LABELS })}>
            {p.orientation.value === null && <option value="" />}
            {(Object.keys(ORIENTATION_LABELS) as (keyof typeof ORIENTATION_LABELS)[]).map((o) => <option key={o} value={o}>{ORIENTATION_LABELS[o]}</option>)}
          </select>
          {p.rotate && <Toggle id="rotate" title="Rotate" icon={Icon.textRotate} shown={p.rotate} onChange={(on) => onChange({ kind: 'rotation', on })} />}
        </div>
      </details>

      {view.options && (
        <details open className="prop-section" data-section="options">
          <summary>OPTIONS</summary>
          {view.options.link && (
            <div className="prop-row">
              <span className="prop-label">Link:</span>
              <TextBox id="url" value={view.options.link.value} onCommit={(url) => onChange({ kind: 'url', url })} />
            </div>
          )}
          {view.options.target && (
            <div className="prop-row">
              <span className="prop-label">Target:</span>
              <TextBox id="target" value={view.options.target.value} enabled={view.options.target.enabled} onCommit={(target) => onChange({ kind: 'target', target })} />
            </div>
          )}
          {view.options.maxChars && (
            <div className="prop-row">
              <span className="prop-label">Max chars:</span>
              <NumberField id="maxChars" text={fmt(view.options.maxChars)} editText={edit(view.options.maxChars)} onCommit={(v) => onChange({ kind: 'maxCharacters', value: v })} />
            </div>
          )}
          {view.options.variable && (
            <div className="prop-row">
              <span className="prop-label">Variable:</span>
              <TextBox id="variable" value={view.options.variable.value} enabled={view.options.variable.enabled} onCommit={(name) => onChange({ kind: 'variableName', name })} />
            </div>
          )}
        </details>
      )}
      {view.filters && filters && (
        <details open className="prop-section" data-section="filters">
          <summary>FILTERS</summary>
          <FiltersSection {...filters} />
        </details>
      )}

      {aaDialog && (
        <CustomAntiAliasDialog
          thickness={view.dialogs.thickness}
          sharpness={view.dialogs.sharpness}
          onCancel={() => setAaDialog(false)}
          onOk={(thickness, sharpness) => {
            setAaDialog(false);
            onChange({ kind: 'renderingMode', mode: 'customThicknessSharpness', thickness, sharpness });
          }}
        />
      )}
      {embedDialog && (
        <CharacterEmbeddingDialog
          ranges={view.dialogs.embedRanges}
          characters={view.dialogs.embeddedCharacters}
          autoFill={view.dialogs.autoFill}
          onCancel={() => setEmbedDialog(false)}
          onOk={(ranges, characters) => {
            setEmbedDialog(false);
            onChange({ kind: 'embedding', ranges, characters });
          }}
        />
      )}
    </>
  );
}

const fmt = (s: Shown<number>): string => (s.value === null ? '-' : String(Math.round(s.value * 20) / 20));
const edit = (s: Shown<number>): string => (s.value === null ? '' : String(s.value));

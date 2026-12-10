import { useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import { parseTransformField, scrubDelta, transformEditText, transformPanelTexts, type TransformField } from '../../core/transformPanel';
import type { TransformPanelActions } from '../transformPanelActions';

// Painel Transform: o conteúdo do original. Posições em px dentro do palette de 278x215, tiradas; o texto é
// posto pela caixa dos glifos. Os cinco números abrem um campo ao clicar e andam ao arrastar (1 px = 1); o que cada um faz é do core (core/transformPanel.ts).
// O painel não toma o foco do palco (como o Align e o History): só o campo aberto. 3D Rotation e 3D Center point seguem visíveis e inertes (3D fora do escopo).

/** Texto posto pelo canto de cima à esquerda da caixa dos glifos (a linha de 13 px tem a letra maiúscula uns 2 px abaixo do topo). */
function Txt({ id, x, y, className, children }: { id: string; x: number; y: number; className?: string; children: ReactNode }) {
  return <span className={`lp-text${className ? ` ${className}` : ''}`} style={{ left: x, top: y - 2 } as CSSProperties} data-layout={id}>{children}</span>;
}

/** Ícone, botão ou rádio posto pela caixa dele (x, y, largura, altura); com `onPick` o clique age e o mouse não tira o foco do palco. */
function Spot({ id, x, y, w, h, button, className, children, onPick, disabled }: { id: string; x: number; y: number; w: number; h: number; button?: boolean; className?: string; children?: ReactNode; onPick?: () => void; disabled?: boolean }) {
  const style = { left: x, top: y, width: w, height: h } as CSSProperties;
  const cls = `lp-spot${className ? ` ${className}` : ''}${disabled ? ' off' : ''}`;
  const press = { onMouseDown: (e: MouseEvent) => e.preventDefault(), onClick: disabled ? undefined : onPick };
  return button ? (
    <button className={cls} style={style} data-layout={id} tabIndex={-1} disabled={disabled} {...press}>{children}</button>
  ) : (
    <span className={cls} style={style} data-layout={id} {...press}>{children}</span>
  );
}

const line = (w: number, h: number, d: string) => (
  <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
);

/**
 * Um dos cinco números: parado mostra o texto (azul, sublinhado pontilhado, quando vale); clicar abre o campo com o número sem zeros à direita, todo selecionado
 * (Enter, Tab e clique fora aplicam, Esc descarta); arrastar para os lados anda 1 por pixel depois da zona morta e grava um passo ao soltar.
 */
function Num(props: { id: string; x: number; y: number; field: TransformField; text: string; value: number; enabled: boolean; editing: boolean; actions: TransformPanelActions; onEdit: (f: TransformField | null) => void; onTab?: () => void }) {
  const { id, x, y, field, actions } = props;
  const drag = useRef<{ x: number; start: number; moved: boolean } | null>(null);
  const finished = useRef(false);
  const [draft, setDraft] = useState('');
  // Aberto por qualquer caminho (clique ou Tab do campo vizinho): o rascunho parte do valor mostrado e o campo volta a poder fechar.
  const [wasEditing, setWasEditing] = useState(false);
  if (props.editing !== wasEditing) {
    setWasEditing(props.editing);
    if (props.editing) {
      setDraft(transformEditText(props.value));
      finished.current = false;
    }
  }
  if (props.editing) {
    const finish = (apply: boolean, tab = false) => {
      if (finished.current) return;
      finished.current = true;
      props.onEdit(null);
      if (apply) actions.commitField(field, draft);
      if (tab) props.onTab?.();
    };
    return (
      <input
        className="lp-edit" style={{ left: x - 3, top: y - 3 } as CSSProperties} data-transform-field={field} data-layout={id}
        ref={(el) => {
          if (el && document.activeElement !== el) {
            el.focus();
            el.select();
          }
        }}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => finish(true)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') finish(true);
          else if (e.key === 'Escape') finish(false);
          else if (e.key === 'Tab') {
            e.preventDefault();
            finish(true, true);
          }
        }}
      />
    );
  }
  return (
    <span
      className={`lp-text ${props.enabled ? 'link' : 'off'}`} style={{ left: x, top: y - 2 } as CSSProperties} data-layout={id} data-transform-field={field}
      onPointerDown={props.enabled ? (e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, start: props.value, moved: false };
      } : undefined}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const dx = scrubDelta(e.clientX - d.x);
        if (!d.moved) {
          if (dx === 0) return;
          d.moved = true;
          actions.scrub(field, 'begin');
        }
        actions.scrub(field, 'move', parseTransformField(field, String(d.start + dx)));
      }}
      onPointerUp={() => {
        const d = drag.current;
        drag.current = null;
        if (!d) return;
        if (d.moved) actions.scrub(field, 'end');
        else {
          finished.current = false;
          setDraft(transformEditText(props.value));
          props.onEdit(field);
        }
      }}
      onLostPointerCapture={() => {
        if (drag.current?.moved) actions.scrub(field, 'end');
        drag.current = null;
      }}
    >
      {props.text}
    </span>
  );
}

export function TransformPanel({ actions }: { actions: TransformPanelActions }) {
  const [editing, setEditing] = useState<TransformField | null>(null);
  const { memory, buttons } = actions;
  const has = actions.view.kind !== 'none';
  const shown = memory.shown;
  const texts = transformPanelTexts(shown, memory.lastRotate);
  const rotateOn = has && memory.radio === 'rotate';
  const skewOn = has && memory.radio === 'skew';
  const num = (id: string, x: number, y: number, field: TransformField, text: string, value: number, enabled: boolean, onTab?: () => void) => (
    <Num id={id} x={x} y={y} field={field} text={text} value={value} enabled={enabled} editing={editing === field} actions={actions} onEdit={setEditing} onTab={onTab} />
  );
  const rotateValue = shown && texts.rotate !== '- °' ? shown.skewH : memory.lastRotate;
  return (
    <div className="transform-panel" data-transform-panel={has ? 'active' : 'none'}>
      <Spot id="transform.width.icon" x={9} y={9} w={14} h={5}>{line(14, 5, 'M1 2.5H13M3.5 .5L1 2.5L3.5 4.5M10.5 .5L13 2.5L10.5 4.5')}</Spot>
      {num('transform.width.value', 28, 7, 'width', texts.width, shown?.width ?? 100, has, () => setEditing('height'))}
      <Spot id="transform.height.icon" x={82} y={5} w={5} h={14}>{line(5, 14, 'M2.5 1V13M.5 3.5L2.5 1L4.5 3.5M.5 10.5L2.5 13L4.5 10.5')}</Spot>
      {num('transform.height.value', 96, 7, 'height', texts.height, shown?.height ?? 100, has)}
      <Spot id="transform.constrain" x={152} y={5} w={14} h={13} button className={actions.constrain ? 'toggled' : undefined} disabled={!buttons.constrain} onPick={actions.toggleConstrain}>{line(14, 13, 'M5 4H3.5A2.5 2.5 0 0 0 3.5 9H5M9 4H10.5A2.5 2.5 0 0 1 10.5 9H9M5 6.5H9')}</Spot>
      <Spot id="transform.reset" x={181} y={8} w={13} h={10} button disabled={!buttons.reset} onPick={actions.reset}>{line(13, 10, 'M2 5A4 4 0 1 1 4 8.5M2 5V1.5M2 5H5.5')}</Spot>
      <div className="lp-sep" style={{ top: 25 }} data-layout="transform.sep1" />
      <Spot id="transform.rotate.radio" x={12} y={33} w={11} h={11} className={`radio${memory.radio === 'rotate' ? ' on' : ''}`} disabled={!has} onPick={() => actions.setRadio('rotate')} />
      <Txt id="transform.rotate.label" x={27} y={34} className={has ? undefined : 'off'}>Rotate</Txt>
      <Spot id="transform.rotate.icon" x={39} y={51} w={10} h={8}>{line(10, 8, 'M1.5 4A3.5 3.5 0 1 1 3 6.8M1.5 4V1.5M1.5 4H4')}</Spot>
      {num('transform.rotate.value', 57, 51, 'rotate', texts.rotate, rotateValue, rotateOn)}
      <Spot id="transform.skew.radio" x={12} y={66} w={11} h={11} className={`radio${memory.radio === 'skew' ? ' on' : ''}`} disabled={!has} onPick={() => actions.setRadio('skew')} />
      <Txt id="transform.skew.label" x={27} y={66} className={has ? undefined : 'off'}>Skew</Txt>
      <Spot id="transform.skewH.icon" x={36} y={84} w={15} h={8}>{line(15, 8, 'M3 7H12L14 1H5Z')}</Spot>
      {num('transform.skewH.value', 57, 83, 'skewH', texts.skewH, shown?.skewH ?? 0, skewOn, () => setEditing('skewV'))}
      <Spot id="transform.skewV.icon" x={107} y={80} w={8} h={15}>{line(8, 15, 'M1 3L7 1V12L1 14Z')}</Spot>
      {num('transform.skewV.value', 121, 83, 'skewV', texts.skewV, shown?.skewV ?? 0, skewOn)}
      <div className="lp-sep" style={{ top: 101 }} data-layout="transform.sep2" />
      <Txt id="transform.rotation3d.label" x={11} y={111} className="off">3D Rotation</Txt>
      <Txt id="transform.rotation3d.X.label" x={13} y={131} className="off">X:</Txt>
      <Txt id="transform.rotation3d.X.value" x={32} y={131} className="off">0.0 °</Txt>
      <Txt id="transform.rotation3d.Y.label" x={80} y={131} className="off">Y:</Txt>
      <Txt id="transform.rotation3d.Y.value" x={99} y={131} className="off">0.0 °</Txt>
      <Txt id="transform.rotation3d.Z.label" x={147} y={131} className="off">Z:</Txt>
      <Txt id="transform.rotation3d.Z.value" x={166} y={131} className="off">0.0 °</Txt>
      <Txt id="transform.center3d.label" x={11} y={154} className="off">3D Center point</Txt>
      <Txt id="transform.center3d.X.label" x={13} y={174} className="off">X:</Txt>
      <Txt id="transform.center3d.X.value" x={32} y={174} className="off">0.0</Txt>
      <Txt id="transform.center3d.Y.label" x={80} y={174} className="off">Y:</Txt>
      <Txt id="transform.center3d.Y.value" x={99} y={174} className="off">0.0</Txt>
      <Txt id="transform.center3d.Z.label" x={147} y={174} className="off">Z:</Txt>
      <Txt id="transform.center3d.Z.value" x={166} y={174} className="off">0.0</Txt>
      <div className="lp-sep" style={{ top: 194 }} data-layout="transform.sep3" />
      <Spot id="transform.duplicate" x={237} y={200} w={15} h={12} button disabled={!buttons.duplicate} onPick={actions.duplicate}>{line(15, 12, 'M1.5 1.5H9V8H1.5ZM6 4H13.5V10.5H6Z')}</Spot>
      <Spot id="transform.removeTransform" x={261} y={200} w={10} h={10} button disabled={!buttons.remove} onPick={actions.remove}>{line(10, 10, 'M1 1L9 9M9 1L1 9')}</Spot>
    </div>
  );
}

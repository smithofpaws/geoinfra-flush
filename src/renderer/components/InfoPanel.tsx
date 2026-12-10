import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { INFO_FIELDS, type InfoField } from '../../core/infoPanel';
import { Icon } from '../icons';
import { watchInfo, useInfoPointer } from '../infoCursor';
import type { InfoPanelActions } from '../infoPanelActions';

// Painel Info: o conteúdo do original. Posições em px dentro da área de 208x114. W, H, X e Y mostram e
// editam a caixa da seleção (o botão escolhe o ponto de X e Y), R, G, B e A mostram a cor guardada sob o mouse e X, Y da direita o ponto do mouse; o que cada
// valor é está em core/infoPanel.ts. O painel não toma o foco do palco (como o Align e o Transform): só o campo aberto.

function Spot({ id, x, y, w, h, className, children }: { id: string; x: number; y: number; w: number; h: number; className?: string; children?: ReactNode }) {
  return <span className={`lp-spot info-box${className ? ` ${className}` : ''}`} style={{ left: x, top: y, width: w, height: h } as CSSProperties} data-layout={id}>{children}</span>;
}

const svg = (d: string) => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
);

/**
 * Um dos quatro campos: mostra o texto da memória do painel ("---" desabilitado sem seleção). Enter aplica e devolve o foco ao documento, Tab aplica e vai ao
 * campo seguinte (W → H → X → Y → W), Esc devolve o texto de antes, e perder o foco aplica. Texto que não é número ou valor fora da faixa volta ao texto
 * mostrado (o fora da faixa abre o aviso uma vez).
 */
function Field({ id, field, x, y, actions, shown }: { id: string; field: InfoField; x: number; y: number; actions: InfoPanelActions; shown: string }) {
  const enabled = actions.view !== null;
  const [draft, setDraft] = useState<string | null>(null);
  // A cópia síncrona do rascunho: Enter aplica e tira o foco no mesmo evento, e o onBlur seguinte não pode aplicar de novo.
  const draftRef = useRef<string | null>(null);
  const justFocused = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  // O Tab aplica o campo e foca o seguinte antes de o texto dele ser refeito (W 50 muda o H de "60.2" para "60.1"): com o texto novo, a seleção do texto se
  // perderia e o que se digita entraria no meio do número. Sem rascunho, o campo focado seleciona de novo o texto que chegou.
  useLayoutEffect(() => {
    const el = input.current;
    if (el && draftRef.current === null && document.activeElement === el) el.select();
  }, [shown]);
  const set = (value: string | null) => {
    draftRef.current = value;
    setDraft(value);
  };
  const finish = (apply: boolean) => {
    const text = draftRef.current;
    set(null);
    if (apply && text !== null) actions.commit(field, text);
  };
  return (
    <input
      ref={input}
      className="info-field"
      style={{ left: x, top: y } as CSSProperties}
      data-layout={id}
      data-info-field={field}
      value={enabled ? (draft ?? shown) : '---'}
      disabled={!enabled}
      spellCheck={false}
      onFocus={(e) => {
        justFocused.current = true;
        e.currentTarget.select();
      }}
      // O clique que dá o foco não pode soltar a seleção do texto (o mouseup põe o cursor no meio do número).
      onMouseUp={(e) => {
        if (!justFocused.current) return;
        justFocused.current = false;
        e.preventDefault();
      }}
      onChange={(e) => set(e.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          finish(true);
          e.currentTarget.blur();
        } else if (e.key === 'Escape') {
          finish(false);
          e.currentTarget.blur();
        } else if (e.key === 'Tab') {
          e.preventDefault();
          finish(true);
          const next = INFO_FIELDS[(INFO_FIELDS.indexOf(field) + 1) % INFO_FIELDS.length]!;
          (e.currentTarget.closest('.info-panel')?.querySelector(`[data-info-field="${next}"]`) as HTMLInputElement | null)?.focus();
        }
      }}
    />
  );
}

export function InfoPanel({ actions }: { actions: InfoPanelActions }) {
  // O Info montado avisa o palco que alguém ouve o mouse (sem ele o palco nem calcula a cor e o ponto a cada movimento).
  useEffect(() => watchInfo(), []);
  const pointer = useInfoPointer();
  // Durante um arraste no palco (o aperto congela o armazém) W, H, X e Y ficam como estavam antes do aperto e mudam ao soltar.
  const live = useRef(actions.texts);
  if (!pointer.frozen) live.current = actions.texts;
  const texts = pointer.frozen ? live.current : actions.texts;
  const has = actions.view !== null;
  const pivot = actions.mode === 'pivot';
  return (
    <div className="info-panel" data-layout="info.panel" data-info-panel={has ? 'active' : 'none'} data-info-mode={actions.mode}>
      <Spot id="info.sizeIcon" x={9} y={13} w={17} h={17}>{svg('M2.5 2.5H13.5V13.5H2.5ZM2.5 6H13.5')}</Spot>
      <Spot id="info.W.label" x={29} y={7} w={14} h={13} className="text">W:</Spot>
      <Field id="info.W" field="w" x={45} y={3} actions={actions} shown={texts.w} />
      <Spot id="info.H.label" x={30} y={28} w={12} h={13} className="text">H:</Spot>
      <Field id="info.H" field="h" x={45} y={24} actions={actions} shown={texts.h} />
      <button
        className={`lp-spot info-box registration${has ? '' : ' off'}${has && actions.pressedLook && pivot ? ' pressed' : ''}`}
        style={{ left: 117, top: 10, width: 20, height: 18 }}
        data-layout="info.registration"
        data-info-mode-button={actions.mode}
        title={pivot ? 'Transformation point' : 'Registration point'}
        tabIndex={-1}
        disabled={!has}
        // O botão não tira o foco do palco (Ctrl+Z e os atalhos seguem valendo), como o do Align.
        onMouseDown={(e) => e.preventDefault()}
        onClick={actions.toggleMode}
      >
        {pivot ? Icon.infoPivot : Icon.infoRegistration}
      </button>
      <Spot id="info.X.label" x={146} y={7} w={12} h={13} className="text">X:</Spot>
      <Field id="info.X" field="x" x={159} y={3} actions={actions} shown={texts.x} />
      <Spot id="info.Y.label" x={146} y={28} w={12} h={13} className="text">Y:</Spot>
      <Field id="info.Y" field="y" x={159} y={24} actions={actions} shown={texts.y} />
      <div className="lp-sep thick" style={{ top: 49, width: 209 }} data-layout="info.separator" />
      <Spot id="info.eyedropper" x={6} y={73} w={17} h={18}>{svg('M3 13L8 8M9 3L13 7M8 4L12 8L7 12L4 9Z')}</Spot>
      {(['R', 'G', 'B', 'A'] as const).map((c, i) => (
        <span key={c}>
          <Spot id={`info.${c}.label`} x={30} y={55 + 13 * i} w={12} h={13} className="text">{c}:</Spot>
          <Spot id={`info.${c}`} x={47} y={55 + 13 * i} w={45} h={13} className="text value">{pointer[c.toLowerCase() as 'r' | 'g' | 'b' | 'a']}</Spot>
        </span>
      ))}
      <Spot id="info.cursorIcon" x={126} y={68} w={17} h={18}>{svg('M8 2V14M2 8H14')}</Spot>
      <Spot id="info.cursorX.label" x={146} y={65} w={12} h={13} className="text">X:</Spot>
      <Spot id="info.cursorX" x={164} y={65} w={45} h={13} className="text value">{pointer.x}</Spot>
      <Spot id="info.cursorY.label" x={146} y={78} w={12} h={13} className="text">Y:</Spot>
      <Spot id="info.cursorY" x={164} y={78} w={45} h={13} className="text value">{pointer.y}</Spot>
    </div>
  );
}

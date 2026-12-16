import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import type { HistoryRow } from '../../core/history';
import { HISTORY_ROW_PX, positionAtOffset, stepLook } from '../../core/historyPanel';
import type { HistoryPick } from '../../core/historyReplay';
import { Icon, TOOL_ICONS } from '../icons';
import { PanelBody, type PanelMenu } from './PanelBody';

/** Uma linha com o texto que ela mostra e a dica (o modo do View). */
export type HistoryPanelRow = HistoryRow & { readonly label: string; readonly tip: string };

export interface HistoryPanelProps {
  rows: readonly HistoryPanelRow[];
  /** historyPosition(history): quantos passos estão feitos (0 = o slider acima da primeira linha). */
  position: number;
  /** As linhas azuis, por posição da lista. */
  pick: HistoryPick;
  /** Replay, copiar e salvar habilitados: pelo menos uma linha azul que dá para repetir. */
  canReplay: boolean;
  onReplay: () => void;
  onCopy: () => void;
  /** O menu do painel (Replay Steps, Copy Steps, View, Clear History...). */
  menu: PanelMenu;
  /** Trilho e slider: leva o documento até esse número de passos feitos. */
  onGoTo: (position: number) => void;
  /** Clique no nome de uma linha (posição) ou no vazio (null): só mexe nas linhas azuis. */
  onPickRow: (index: number | null, mods: { ctrl: boolean; shift: boolean }) => void;
  /** Arrastar sobre os nomes: a faixa do `from` ao `to`. */
  onPickRange: (from: number, to: number) => void;
}

/** O ícone da linha: o da ferramenta ou o documento de comando, com o × vermelho nos passos que o Replay não repete. */
function RowIcon({ name }: { name: string }) {
  const { icon, noReplay } = stepLook(name);
  return (
    <span className="history-icon">
      {icon === 'command' ? Icon.historyCommand : icon === 'smooth' || icon === 'straighten' || icon === 'screen' || icon === 'fillTransform' || icon === 'cut' || icon === 'copy' || icon === 'paste' || icon === 'fontSize' || icon === 'applyFont' || icon === 'removeItalic' ? Icon[icon] : TOOL_ICONS[icon]}
      {noReplay && <span className="history-noreplay">{Icon.noReplay9}</span>}
    </span>
  );
}

/**
 * O conteúdo do painel History (Window > Other Panels > History, Ctrl+F10): a lista dos passos de Desfazer. A moldura, o lugar, mover e
 * fechar são do flutuante genérico (DockArea). Só desenha e repassa cliques; nenhuma regra: o trilho e o slider levam o
 * documento até um passo (onGoTo), o nome só escolhe a linha (clique, Ctrl, Shift ou arrastar). Replay e copiar passos agem; salvar
 * como comando fica visível e inerte (o menu Commands foi removido).
 */
export function HistoryPanel(props: HistoryPanelProps) {
  const { rows, position, pick } = props;
  const listRef = useRef<HTMLDivElement>(null);
  const rowsRef = useRef<HTMLDivElement>(null);
  /** O arraste do slider: a posição (passos feitos) em que ele está sob o mouse; o documento só muda ao soltar. */
  const [sliding, setSliding] = useState<number | null>(null);

  // A lista rola sozinha para mostrar a linha do slider quando entra um passo ou o slider anda.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const top = Math.max(0, position - 1) * HISTORY_ROW_PX;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (top + HISTORY_ROW_PX > list.scrollTop + list.clientHeight) list.scrollTop = top + HISTORY_ROW_PX - list.clientHeight;
  }, [rows.length, position]);

  /** Onde o mouse está dentro da lista de linhas, em px a partir do topo da primeira (a rolagem já conta). */
  const offsetOf = (e: PointerEvent) => e.clientY - (rowsRef.current?.getBoundingClientRect().top ?? 0);
  const sliderDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setSliding(position);
  };
  const sliderMove = (e: PointerEvent<HTMLDivElement>) => {
    if (sliding !== null) setSliding(positionAtOffset(offsetOf(e), rows.length));
  };
  const sliderUp = (e: PointerEvent<HTMLDivElement>) => {
    if (sliding === null) return;
    const dropped = positionAtOffset(offsetOf(e), rows.length);
    setSliding(null);
    if (dropped !== position) props.onGoTo(dropped);
  };

  const at = sliding ?? position;
  /** O arraste sobre os nomes: a linha em que apertou (a faixa vai dela até onde o mouse está). */
  const dragFrom = useRef<number | null>(null);
  useEffect(() => {
    const stop = () => {
      dragFrom.current = null;
    };
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
    return () => {
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
    };
  }, []);
  const rowAt = (e: PointerEvent) => Math.max(0, Math.min(rows.length - 1, Math.floor(offsetOf(e) / HISTORY_ROW_PX)));
  const nameDown = (e: PointerEvent<HTMLDivElement>, index: number) => {
    if (e.button !== 0) return;
    dragFrom.current = index;
    props.onPickRow(index, { ctrl: e.ctrlKey, shift: e.shiftKey });
  };
  const namesMove = (e: PointerEvent<HTMLDivElement>) => {
    const from = dragFrom.current;
    if (from === null) return;
    const to = rowAt(e);
    if (to !== from) props.onPickRange(from, to);
  };

  return (
    <PanelBody panel="history" bare menu={props.menu}>
      <div className="history-panel" onMouseDown={(e) => e.preventDefault()}>
        <div className="history-list" ref={listRef}>
          <div className="history-rows" ref={rowsRef} style={{ height: rows.length * HISTORY_ROW_PX }} onPointerMove={namesMove}>
            {rows.length > 0 && <div className="history-trail" />}
            {rows.map((row, i) => (
              <div
                key={row.id}
                data-index={i}
                className={`history-row${row.undone ? ' undone' : ''}${pick.rows.includes(i) ? ' selected' : ''}`}
              >
                <div className="history-rail" onClick={() => props.onGoTo(i + 1)} />
                <div className="history-name" title={row.tip} onPointerDown={(e) => nameDown(e, i)}>
                  <RowIcon name={row.name} />
                  <span>{row.label}</span>
                </div>
              </div>
            ))}
            {rows.length > 0 && (
              <>
                <div
                  className={`history-slider${at === 0 ? ' at-start' : ''}`}
                  style={{ top: Math.max(0, at - 1) * HISTORY_ROW_PX }}
                  onPointerDown={sliderDown}
                  onPointerMove={sliderMove}
                  onPointerUp={sliderUp}
                  onPointerCancel={() => setSliding(null)}
                />
                <div className="history-end" />
              </>
            )}
          </div>
          <div className="history-empty" onClick={() => props.onPickRow(null, { ctrl: false, shift: false })} />
        </div>
        <div className="history-footer">
          <button className="history-replay" disabled={!props.canReplay} tabIndex={-1} onClick={props.onReplay}>Replay</button>
          <button className="history-footer-icon" title="Copy selected steps to the clipboard" disabled={!props.canReplay} tabIndex={-1} onClick={props.onCopy}>{Icon.copySteps}</button>
          <button className="history-footer-icon" title="Save selected steps as a command" disabled={!props.canReplay} tabIndex={-1}>{Icon.saveCommand}</button>
        </div>
      </div>
    </PanelBody>
  );
}

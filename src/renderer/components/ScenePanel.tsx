import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { sceneDropGap } from '../../core/scenes';
import { Icon } from '../icons';
import { PanelBody } from './PanelBody';

export interface ScenePanelProps {
  /** Os nomes das cenas na ordem do documento. */
  names: readonly string[];
  /** A cena atual; null na edição de símbolo (nenhuma linha marcada e os três botões cinza). */
  current: number | null;
  /** O aperto de uma linha troca de cena (um clique; o arraste e o duplo clique começam por ele). */
  onPick: (index: number) => void;
  onAdd: () => void;
  onDuplicate: () => void;
  /** `bypass`: o Ctrl+clique pula o aviso. */
  onDelete: (bypass: boolean) => void;
  /** Duplo clique no nome: o campo de texto; Enter ou clicar fora grava, Esc desiste. */
  onRename: (index: number, name: string) => void;
  /** O vão onde o arraste soltou (0 = antes da primeira … names.length = depois da última, que não muda nada). */
  onMove: (from: number, gap: number) => void;
  /** Documento de telas: a cena é uma só, a da raiz; Add, Duplicate e Delete ficam cinza e o renomear fica inerte. */
  screens?: boolean;
}

const ROW = 19;
/** O deslocamento do mouse que transforma o aperto num arraste. */
const DRAG_START = 3;

/**
 * O conteúdo do painel Scene (Window > Other Panels > Scene, Shift+F2): a lista das cenas com a atual em destaque e os botões Add, Duplicate e Delete no pé.
 * Só desenha e repassa gestos; a regra (nome, lugar, atual, vão do arraste) é de core/scenes.ts. A moldura (aba, menu, flutuante) é do DockArea.
 */
export function ScenePanel(props: ScenePanelProps) {
  const { names, current } = props;
  const listRef = useRef<HTMLDivElement>(null);
  /** O arraste: a linha apertada, onde começou e se já passou do limite. */
  const drag = useRef<{ from: number; startY: number; moved: boolean } | null>(null);
  const [gap, setGap] = useState<number | null>(null);
  const [editing, setEditing] = useState<{ index: number; text: string } | null>(null);
  const symbolEdit = current === null;

  const gapAt = (e: PointerEvent): number | null => {
    const list = listRef.current;
    if (!list) return null;
    return sceneDropGap(e.clientY - list.getBoundingClientRect().top + list.scrollTop, ROW, names.length);
  };

  useEffect(() => {
    if (editing && names[editing.index] === undefined) setEditing(null);
  }, [names, editing]);

  const commitRename = () => {
    if (!editing) return;
    props.onRename(editing.index, editing.text);
    setEditing(null);
  };

  return (
    <PanelBody panel="scene" bare>
      <div className="scene-panel" data-layout="scene.palette">
        <div
          className="scene-list"
          ref={listRef}
          data-layout="scene.list"
          onPointerMove={(e) => {
            const d = drag.current;
            if (!d) return;
            if (!d.moved && Math.abs(e.clientY - d.startY) < DRAG_START) return;
            // O mouse só fica preso à lista quando o arraste começa: preso desde o aperto, o clique e o duplo clique da linha mudariam de alvo.
            if (!d.moved) e.currentTarget.setPointerCapture(e.pointerId);
            d.moved = true;
            setGap(gapAt(e));
          }}
          onPointerUp={(e) => {
            const d = drag.current;
            drag.current = null;
            if (!d?.moved) return;
            const dropped = gapAt(e);
            setGap(null);
            if (dropped !== null) props.onMove(d.from, dropped);
          }}
        >
          {names.map((name, i) => (
            <div
              key={i}
              className={`scene-row${i === current ? ' current' : ''}`}
              data-layout={i === 0 ? 'scene.firstRow' : undefined}
              data-scene={i}
              onPointerDown={(e) => {
                if (e.button !== 0 || editing) return;
                props.onPick(i);
                drag.current = { from: i, startY: e.clientY, moved: false };
              }}
              onDoubleClick={() => !props.screens && setEditing({ index: i, text: name })}
            >
              <span className="scene-row-icon" data-layout={i === 0 ? 'scene.rowIcon' : undefined}>{Icon.scene14}</span>
              {editing?.index === i ? (
                <input
                  autoFocus
                  value={editing.text}
                  onFocus={(e) => e.currentTarget.select()}
                  onChange={(e) => setEditing({ index: i, text: e.target.value })}
                  onBlur={commitRename}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === 'Enter') commitRename();
                    else if (e.key === 'Escape') setEditing(null);
                  }}
                  onPointerDown={(e) => e.stopPropagation()}
                />
              ) : (
                <span className="scene-row-name">{name}</span>
              )}
            </div>
          ))}
          {gap !== null && <div className="scene-drop" style={{ top: gap * ROW - 1 }} />}
        </div>
        <div className="scene-footer" data-layout="scene.footer">
          <button data-layout="scene.addScene" title="Add Scene" disabled={symbolEdit || props.screens} onClick={props.onAdd}>{Icon.addScene10}</button>
          <button data-layout="scene.duplicateScene" title="Duplicate Scene" disabled={symbolEdit || props.screens} onClick={props.onDuplicate}>{Icon.duplicateScene10}</button>
          <button data-layout="scene.deleteScene" title="Delete Scene" disabled={symbolEdit || props.screens} onClick={(e) => props.onDelete(e.ctrlKey)}>{Icon.deleteScene10}</button>
          <div className="scene-footer-scroll" data-layout="scene.horizontalScrollbar" />
        </div>
      </div>
    </PanelBody>
  );
}

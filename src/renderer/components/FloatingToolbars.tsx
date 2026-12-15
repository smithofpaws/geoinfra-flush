// As barras Main e Controller do Window > Toolbars: janelas flutuantes presas à janela do Flush, com título, × e arraste pela barra de
// título. Só desenha: a regra (lugar, ordem, habilitado, afundado, o que cada botão faz) vem de core/toolbars.ts e o App liga os cliques.
import { useRef, useState } from 'react';
import {
  CONTROLLER_BUTTONS,
  MAIN_TOOLBAR_BUTTONS,
  fitToolbarPlace,
  toolbarBox,
  type ControllerButtonId,
  type FloatingToolbarId,
  type MainButtonId,
  type Size,
  type ToolbarButtonState,
  type ToolbarsState,
} from '../../core/toolbars';
import { Icon, TOOLBAR_ICONS } from '../icons';

export interface FloatingToolbarsProps {
  state: ToolbarsState;
  area: Size;
  main: Readonly<Record<MainButtonId, ToolbarButtonState>>;
  controller: Readonly<Record<ControllerButtonId, ToolbarButtonState>>;
  onMain(id: MainButtonId): void;
  onController(id: ControllerButtonId): void;
  onClose(id: FloatingToolbarId): void;
  onRaise(id: FloatingToolbarId): void;
  onMove(id: FloatingToolbarId, x: number, y: number): void;
}

const TITLES: Record<FloatingToolbarId, string> = { main: 'Main', controller: 'Controller' };

export function FloatingToolbars(props: FloatingToolbarsProps) {
  // Arraste em andamento: o canto ao vivo; só ao soltar vira estado (e arquivo).
  const [live, setLive] = useState<{ id: FloatingToolbarId; x: number; y: number } | null>(null);
  const drag = useRef<{ id: FloatingToolbarId; dx: number; dy: number } | null>(null);

  // A ordem no DOM é fixa; quem fica por cima só muda no zIndex. Reordenar os nós no aperto do botão perdia o clique (o 1º clique num botão de barra que estava por baixo).
  const shown = (['main', 'controller'] as const).filter((id) => props.state[id].shown);
  return (
    <>
      {shown.map((id) => {
        const z = props.state.order.indexOf(id);
        const place = live?.id === id ? live : props.state[id];
        const box = toolbarBox(id);
        return (
          <div
            key={id}
            className="floating-toolbar"
            data-toolbar={id}
            style={{ left: place.x, top: place.y, width: box.w, height: box.h, zIndex: 700 + z }}
            onPointerDown={() => props.onRaise(id)}
          >
            <div
              className="floating-toolbar-title"
              onPointerDown={(e) => {
                if ((e.target as HTMLElement).closest('.floating-toolbar-close')) return;
                e.currentTarget.setPointerCapture(e.pointerId);
                drag.current = { id, dx: e.clientX - props.state[id].x, dy: e.clientY - props.state[id].y };
              }}
              onPointerMove={(e) => {
                const d = drag.current;
                if (!d || d.id !== id) return;
                setLive({ id, ...fitToolbarPlace({ x: e.clientX - d.dx, y: e.clientY - d.dy }, box, props.area) });
              }}
              onPointerUp={() => {
                const d = drag.current;
                drag.current = null;
                if (d && live && live.id === d.id) props.onMove(d.id, live.x, live.y);
                setLive(null);
              }}
            >
              <span className="floating-toolbar-name">{TITLES[id]}</span>
              <button className="floating-toolbar-close" title="Close" aria-label={`Close ${TITLES[id]}`} onClick={() => props.onClose(id)}>{Icon.close}</button>
            </div>
            <div className="floating-toolbar-buttons">
              {id === 'main'
                ? MAIN_TOOLBAR_BUTTONS.map((b) => (
                    <button
                      key={b.id}
                      className={`floating-toolbar-button${b.groupEnd ? ' group-end' : ''}`}
                      data-button={b.id}
                      title={b.tip}
                      disabled={!props.main[b.id].enabled}
                      aria-pressed={props.main[b.id].pressed}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => props.onMain(b.id)}
                    >
                      {TOOLBAR_ICONS[b.id]}
                    </button>
                  ))
                : CONTROLLER_BUTTONS.map((b) => (
                    <button
                      key={b.id}
                      className="floating-toolbar-button"
                      data-button={b.id}
                      title={b.tip}
                      disabled={!props.controller[b.id].enabled}
                      aria-pressed={props.controller[b.id].pressed}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => props.onController(b.id)}
                    >
                      {TOOLBAR_ICONS[b.id]}
                    </button>
                  ))}
            </div>
          </div>
        );
      })}
    </>
  );
}

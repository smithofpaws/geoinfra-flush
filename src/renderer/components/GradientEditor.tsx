import { useEffect, useRef, useState } from 'react';
import {
  addStop,
  barPosition,
  draggedStopPosition,
  GRADIENT_BAR_PX,
  gradientLookKey,
  gradientRamp,
  moveStop,
  releaseStop,
  stopAtBar,
  stopX,
  STOP_REMOVE_PX,
  type Gradient,
} from '../../core/gradient';
import type { GradientGesture } from '../../core/repaint';

interface Props {
  /** A aparência mostrada. */
  gradient: Gradient;
  /** O ponteiro selecionado. */
  selected: number;
  onSelect: (index: number) => void;
  /** Uma vez por gesto: no clique que só acrescenta, ou ao soltar o arraste. */
  onChange: (look: Gradient, gesture: GradientGesture, selected: number) => void;
}

/**
 * O arraste: o gradiente de partida (já com o ponteiro acrescentado, se foi o caso), o ponteiro, o x do aperto e o do mouse (a posição sai de
 * draggedStopPosition: o ponteiro agarrado anda o mesmo que o mouse) e a distância vertical à faixa.
 */
interface Drag {
  base: Gradient;
  index: number;
  added: boolean;
  pressX: number;
  x: number;
  away: number;
}

/** A posição em que o mouse deixa o ponteiro arrastado. */
const draggedPosition = (d: Drag, x: number): number => draggedStopPosition(d.base.stops[d.index]!.position, d.pressX, x, d.added);

const BAR_HEIGHT = 14;

/**
 * A barra do gradiente do Color: a rampa sobre a grade de alfa e, embaixo, a faixa dos ponteiros. Um aperto num ponteiro o seleciona e
 * começa o arraste; fora de ponteiro acrescenta um (a cor interpolada); soltar longe da faixa tira. Durante o arraste só o rascunho
 * local muda; o App recebe um `onChange` ao soltar (um passo de Desfazer). A conta é toda de core/gradient.ts.
 */
export function GradientEditor({ gradient, selected, onSelect, onChange }: Props) {
  const strip = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const shown = drag ? moveStop(drag.base, drag.index, draggedPosition(drag, drag.x)).gradient : gradient;
  const shownSelected = drag ? moveStop(drag.base, drag.index, draggedPosition(drag, drag.x)).index : selected;
  const hidden = drag !== null && drag.away > STOP_REMOVE_PX && shown.stops.length > 2;

  useEffect(() => {
    const c = canvas.current?.getContext('2d');
    if (!c) return;
    const ramp = gradientRamp(shown);
    for (let x = 0; x < GRADIENT_BAR_PX; x++) {
      const k = ramp[Math.min(255, Math.floor((x * 255) / GRADIENT_BAR_PX))]!;
      c.clearRect(x, 0, 1, BAR_HEIGHT);
      c.fillStyle = `rgba(${k.r},${k.g},${k.b},${k.a / 255})`; // doc-color: a rampa do gradiente
      c.fillRect(x, 0, 1, BAR_HEIGHT);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gradientLookKey(shown)]);

  const at = (e: React.PointerEvent) => {
    const rect = strip.current!.getBoundingClientRect();
    return { x: e.clientX - rect.left, away: Math.abs(e.clientY - (rect.top + rect.height / 2)) };
  };

  const press = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const { x, away } = at(e);
    const hit = stopAtBar(gradient, x);
    e.currentTarget.setPointerCapture(e.pointerId);
    if (hit !== null) {
      onSelect(hit);
      setDrag({ base: gradient, index: hit, added: false, pressX: x, x, away });
      return;
    }
    const added = addStop(gradient, barPosition(x));
    if (added) setDrag({ base: added.gradient, index: added.index, added: true, pressX: x, x, away });
  };

  const move = (e: React.PointerEvent) => {
    if (!drag) return;
    const { x, away } = at(e);
    setDrag({ ...drag, x, away });
  };

  const release = (e: React.PointerEvent) => {
    if (!drag) return;
    const { x, away } = at(e);
    setDrag(null);
    const done = releaseStop(drag.base, drag.index, draggedPosition(drag, x), away);
    if (drag.added) {
      onChange(done.gradient, 'addStop', done.index);
      return;
    }
    // Clique sem mover só seleciona (sem passo); arrastado muda a posição ou tira o ponteiro.
    if (gradientLookKey(done.gradient) === gradientLookKey(drag.base)) {
      onSelect(done.index);
      return;
    }
    onChange(done.gradient, done.gradient.stops.length < drag.base.stops.length ? 'removeStop' : 'dragStop', done.index);
  };

  return (
    <div
      className="gradient-editor"
      style={{ width: GRADIENT_BAR_PX }}
      onPointerDown={press}
      onPointerMove={move}
      onPointerUp={release}
      onPointerCancel={() => setDrag(null)}
    >
      <div className="gradient-bar" style={{ width: GRADIENT_BAR_PX, height: BAR_HEIGHT }}>
        <canvas ref={canvas} width={GRADIENT_BAR_PX} height={BAR_HEIGHT} />
      </div>
      <div ref={strip} className="gradient-strip" style={{ width: GRADIENT_BAR_PX }}>
        {shown.stops.map((s, i) =>
          hidden && i === shownSelected ? null : (
            <span
              key={i}
              className={`gradient-stop${i === shownSelected ? ' selected' : ''}`}
              data-index={i}
              style={{ left: stopX(s.position) - 4 }}
            >
              <span className="gradient-stop-color" style={{ background: s.color }} />
            </span>
          ),
        )}
      </div>
    </div>
  );
}

import { useEffect, useRef, useState } from 'react';
import type { CustomEase, EaseCurve, EaseProperty } from '../../core/document';
import {
  addEasePoint,
  DEFAULT_EASE_CURVE,
  easeAxisFrames,
  easeCurveHit,
  easeReadout,
  moveEaseHandle,
  moveEasePoint,
  removeEasePoint,
} from '../../core/ease';
import { TOOLBAR_ICONS } from '../icons';

type CurveKey = 'all' | EaseProperty;

const PROPERTIES: readonly { key: EaseProperty; text: string }[] = [
  { key: 'position', text: 'Position' },
  { key: 'rotation', text: 'Rotation' },
  { key: 'scale', text: 'Scale' },
  { key: 'color', text: 'Color' },
  { key: 'filters', text: 'Filters' },
];

/** O gráfico em pixels do SVG: a caixa do plano (x e y de 0 a 1) com as margens dos rótulos. */
const VIEW = { w: 400, h: 300 };
const PLOT = { left: 46, top: 14, width: 336, height: 244 };
/** Raio (px) de acerto de um ponto, de uma alça e da curva. */
const HIT = 7;

const toPx = (p: readonly [number, number]): [number, number] => [PLOT.left + p[0] * PLOT.width, PLOT.top + (1 - p[1]) * PLOT.height];
const fromPx = (x: number, y: number): [number, number] => [(x - PLOT.left) / PLOT.width, 1 - (y - PLOT.top) / PLOT.height];

/** A curva como caminho SVG: uma cúbica por segmento. */
function pathOf(curve: EaseCurve): string {
  const px = curve.map(toPx);
  let d = `M ${px[0]![0]} ${px[0]![1]}`;
  for (let i = 1; i + 2 < px.length; i += 3) d += ` C ${px[i]![0]} ${px[i]![1]}, ${px[i + 1]![0]} ${px[i + 1]![1]}, ${px[i + 2]![0]} ${px[i + 2]![1]}`;
  return d;
}

interface Props {
  /** A duração do trecho (os rótulos do eixo x) e o Custom Ease que já vale (ausente = o de fábrica). */
  duration: number;
  initial?: CustomEase;
  onOk: (ease: CustomEase) => void;
  onCancel: () => void;
}

/**
 * A janela "Custom Ease In / Ease Out" do Classic Tween: o gráfico da curva (Frames no x, Tween 0% a 100% no y), a lista Property, "Use one
 * setting for all properties", OK, Cancel e Reset. Clique na curva acrescenta um ponto (com as alças), arrastar leva o ponto e as alças ou só uma
 * alça, Delete tira o ponto selecionado. A curva fica em rascunho aqui e só vai ao documento no OK; Cancel, Esc e o X não mudam nada. Toda regra
 * vive em core/ease.ts. Modal dentro da janela, como as outras (segue o tema e aparece nas capturas).
 */
export function CustomEaseDialog({ duration, initial, onOk, onCancel }: Props) {
  const [single, setSingle] = useState(initial?.single ?? true);
  const [curves, setCurves] = useState<Partial<Record<CurveKey, EaseCurve>>>({ ...(initial?.curves ?? {}) });
  const [prop, setProp] = useState<EaseProperty>('position');
  const [selected, setSelected] = useState<number | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<{ kind: 'point' | 'handle'; index: number } | null>(null);

  const shown: CurveKey = single ? 'all' : prop;
  const curve = curves[shown] ?? DEFAULT_EASE_CURVE;
  const setCurve = (next: EaseCurve) => setCurves((c) => ({ ...c, [shown]: next }));

  const ok = () => onOk({ single, curves });
  const latest = useRef({ ok, remove: () => undefined as void });
  latest.current = {
    ok,
    remove: () => {
      if (selected === null) return;
      setCurve(removeEasePoint(curve, selected));
      setSelected(null);
    },
  };
  useEffect(() => {
    // A janela pode abrir durante o evento que a pediu: só vale tecla posterior à abertura.
    const openedAt = performance.now();
    const onKey = (e: KeyboardEvent) => {
      if (e.timeStamp < openedAt) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        onCancel();
      } else if (e.key === 'Enter' && !e.repeat && !(e.target instanceof HTMLSelectElement)) {
        e.preventDefault();
        latest.current.ok();
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && !(e.target instanceof HTMLInputElement)) {
        e.preventDefault();
        latest.current.remove();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** A posição do mouse em pixels do SVG (o SVG pode estar escalado na tela). */
  const local = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = svg.current!.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * VIEW.w, ((e.clientY - r.top) / r.height) * VIEW.h];
  };

  const press = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    const [x, y] = local(e);
    // Os pontos e as alças do ponto selecionado têm prioridade sobre a curva.
    const near = (i: number): boolean => {
      const [px, py] = toPx(curve[i]!);
      return Math.hypot(px - x, py - y) <= HIT;
    };
    const handles = selected === null ? [] : [selected - 1, selected + 1];
    const handle = handles.find((i) => i >= 0 && i < curve.length && near(i));
    if (handle !== undefined) {
      drag.current = { kind: 'handle', index: handle };
    } else {
      let hitPoint = -1;
      for (let i = 0; i < curve.length; i += 3) if (near(i)) hitPoint = i;
      if (hitPoint >= 0) {
        setSelected(hitPoint);
        drag.current = hitPoint > 0 && hitPoint < curve.length - 1 ? { kind: 'point', index: hitPoint } : null;
      } else if (!e.ctrlKey) {
        const p = fromPx(x, y);
        const seg = easeCurveHit(curve, p, HIT / PLOT.width);
        if (seg === null) setSelected(null);
        else {
          const added = addEasePoint(curve, seg, p[0]);
          setCurve(added.curve);
          setSelected(added.point);
          drag.current = { kind: 'point', index: added.point };
        }
      }
    }
    if (drag.current) svg.current!.setPointerCapture(e.pointerId);
  };
  const move = (e: React.PointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    if (!d) return;
    const [x, y] = local(e);
    const p = fromPx(x, y);
    setCurve(d.kind === 'point' ? moveEasePoint(curve, d.index, p) : moveEaseHandle(curve, d.index, p));
  };
  const release = () => {
    drag.current = null;
  };

  const px = curve.map(toPx);
  const hasSelection = selected !== null;
  const readout = hasSelection ? easeReadout(curve[selected]!, duration) : '';
  const lastIndex = curve.length - 1;

  return (
    <div className="modal-backdrop" role="presentation">
      <div className="modal custom-ease-dialog" role="dialog" aria-label="Custom Ease In / Ease Out">
        <div className="custom-ease-title">Custom Ease In / Ease Out</div>
        <div className="custom-ease-body">
          <div className="custom-ease-plot">
            <svg
              ref={svg}
              className="ease-graph"
              viewBox={`0 0 ${VIEW.w} ${VIEW.h}`}
              width={VIEW.w}
              height={VIEW.h}
              onPointerDown={press}
              onPointerMove={move}
              onPointerUp={release}
              onPointerCancel={release}
            >
              <rect className="ease-plot-bg" x={PLOT.left} y={PLOT.top} width={PLOT.width} height={PLOT.height} />
              {Array.from({ length: 11 }, (_, i) => {
                const y = PLOT.top + (1 - i / 10) * PLOT.height;
                return (
                  <g key={`y${i}`}>
                    <line className="ease-grid" x1={PLOT.left} x2={PLOT.left + PLOT.width} y1={y} y2={y} />
                    <text className="ease-label" x={PLOT.left - 5} y={y + 3} textAnchor="end">{`${i * 10}%`}</text>
                  </g>
                );
              })}
              {easeAxisFrames(duration).map((f) => {
                const x = PLOT.left + ((f - 1) / duration) * PLOT.width;
                return (
                  <g key={`x${f}`}>
                    <line className="ease-grid" x1={x} x2={x} y1={PLOT.top} y2={PLOT.top + PLOT.height} />
                    <text className="ease-label" x={x} y={PLOT.top + PLOT.height + 12} textAnchor="middle">{f}</text>
                  </g>
                );
              })}
              <text className="ease-label" x={PLOT.left} y={VIEW.h - 4}>Frames</text>
              <text className="ease-label" x={4} y={10}>Tween</text>
              <path className="ease-curve" d={pathOf(curve)} />
              {hasSelection &&
                [selected - 1, selected + 1].map((i) =>
                  i >= 0 && i < curve.length ? (
                    <g key={`h${i}`}>
                      <line className="ease-handle-line" x1={px[selected]![0]} y1={px[selected]![1]} x2={px[i]![0]} y2={px[i]![1]} />
                      <circle className="ease-handle" cx={px[i]![0]} cy={px[i]![1]} r={3.5} />
                    </g>
                  ) : null,
                )}
              {curve.map((_, i) =>
                i % 3 === 0 ? (
                  <rect
                    key={`p${i}`}
                    className={`ease-point${selected === i ? ' selected' : ''}${i === 0 || i === lastIndex ? ' end' : ''}`}
                    x={px[i]![0] - 3.5}
                    y={px[i]![1] - 3.5}
                    width={7}
                    height={7}
                  />
                ) : null,
              )}
            </svg>
            <div className="custom-ease-footer">
              <button type="button" className="custom-ease-play" disabled aria-label="Stop">{TOOLBAR_ICONS.stop}</button>
              <button type="button" className="custom-ease-play" disabled aria-label="Play">▶</button>
              <span className="custom-ease-readout" data-ease-readout>{readout}</span>
            </div>
          </div>
          <div className="custom-ease-side">
            <label className="custom-ease-field">
              Property:
              <select aria-label="Custom ease property" value={prop} disabled={single} onChange={(e) => { setProp(e.target.value as EaseProperty); setSelected(null); }}>
                {PROPERTIES.map((p) => (
                  <option key={p.key} value={p.key}>{p.text}</option>
                ))}
              </select>
            </label>
            <label className="prop-check">
              <input type="checkbox" checked={single} onChange={(e) => { setSingle(e.target.checked); setSelected(null); }} />
              Use one setting for all properties
            </label>
            <div className="custom-ease-buttons">
              <button type="button" className="modal-button default" onClick={ok}>OK</button>
              <button type="button" className="modal-button" onClick={onCancel}>Cancel</button>
              <button type="button" className="modal-button" onClick={() => { setCurves((c) => { const { [shown]: _gone, ...rest } = c; return rest; }); setSelected(null); }}>Reset</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// O quadrado de cores e a barra de brilho do painel Color. A regra (posições, área, alça, desenho, marca) é de
// src/core/colorSpectrum.ts; aqui só se traduz o ponteiro em pixels do miolo e se desenha.
import { useEffect, useRef } from 'react';
import {
  BRIGHTNESS_BAR_WIDTH,
  SPECTRUM_SIZE,
  barAt,
  barPress,
  brightnessPaint,
  brightnessPointerRow,
  onBrightnessBar,
  onSpectrum,
  spectrumAt,
  spectrumMarker,
  spectrumPaint,
  type BarGesture,
  type SpectrumPositions,
} from '../../core/colorSpectrum';

export interface SpectrumLive {
  kind: 'spectrum' | 'bar';
  positions: SpectrumPositions;
}

export function ColorSpectrum(props: {
  /** As posições paradas (a marca e o ponteiro fora de um gesto). */
  positions: SpectrumPositions;
  /** Durante um gesto: as posições ao vivo (para a barra e o ponteiro) e o tipo; null fora. */
  live: SpectrumLive | null;
  onLive: (live: SpectrumLive) => void;
  /** Soltar (pointerup ou lostpointercapture): as posições finais. */
  onCommit: (final: SpectrumPositions) => void;
}) {
  const squareRef = useRef<HTMLCanvasElement>(null);
  const barRef = useRef<HTMLCanvasElement>(null);
  const latest = useRef(props);
  latest.current = props;
  // O gesto em andamento: de onde partiu e a última posição (o que o soltar entrega).
  const gesture = useRef<
    { kind: 'spectrum'; base: SpectrumPositions; last: SpectrumPositions } | { kind: 'bar'; bar: BarGesture; last: SpectrumPositions } | null
  >(null);

  // O quadrado não depende da cor atual: desenhado uma vez.
  useEffect(() => {
    const ctx = squareRef.current?.getContext('2d');
    if (!ctx) return;
    const img = ctx.createImageData(SPECTRUM_SIZE, SPECTRUM_SIZE);
    for (let y = 0; y < SPECTRUM_SIZE; y++)
      for (let x = 0; x < SPECTRUM_SIZE; x++) {
        const c = spectrumPaint(x, y);
        const i = (y * SPECTRUM_SIZE + x) * 4;
        img.data[i] = c.r;
        img.data[i + 1] = c.g;
        img.data[i + 2] = c.b;
        img.data[i + 3] = 255;
      }
    ctx.putImageData(img, 0, 0);
  }, []);

  // A barra leva a matiz e a saturação de agora (as ao vivo, no arraste do espectro).
  const shown = props.live?.kind === 'spectrum' ? props.live.positions : props.positions;
  useEffect(() => {
    const ctx = barRef.current?.getContext('2d');
    if (!ctx) return;
    const img = ctx.createImageData(BRIGHTNESS_BAR_WIDTH, SPECTRUM_SIZE);
    for (let y = 0; y < SPECTRUM_SIZE; y++) {
      const c = brightnessPaint(shown, y);
      for (let x = 0; x < BRIGHTNESS_BAR_WIDTH; x++) {
        const i = (y * BRIGHTNESS_BAR_WIDTH + x) * 4;
        img.data[i] = c.r;
        img.data[i + 1] = c.g;
        img.data[i + 2] = c.b;
        img.data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }, [shown.mx, shown.my]);

  /** O ponteiro em pixels do miolo do canvas. */
  const local = (canvas: HTMLCanvasElement | null, e: { clientX: number; clientY: number }): [number, number] => {
    const r = canvas!.getBoundingClientRect();
    return [Math.floor(e.clientX - r.left), Math.floor(e.clientY - r.top)];
  };
  const finish = () => {
    const g = gesture.current;
    if (!g) return;
    gesture.current = null;
    latest.current.onCommit(g.last);
  };
  const emit = (kind: 'spectrum' | 'bar', positions: SpectrumPositions) => {
    if (gesture.current) gesture.current.last = positions;
    latest.current.onLive({ kind, positions });
  };

  const pressSquare = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const [x, y] = local(squareRef.current, e);
    if (!onSpectrum(x, y)) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const base = latest.current.positions;
    gesture.current = { kind: 'spectrum', base, last: base };
    emit('spectrum', spectrumAt(base, x, y));
  };
  const moveSquare = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    if (!g || g.kind !== 'spectrum') return;
    const [x, y] = local(squareRef.current, e);
    emit('spectrum', spectrumAt(g.base, x, y));
  };
  const pressBar = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const [x, y] = local(barRef.current, e);
    if (!onBrightnessBar(x, y)) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const bar = barPress(latest.current.positions, y);
    gesture.current = { kind: 'bar', bar, last: bar.start };
    emit('bar', barAt(bar, y));
  };
  const moveBar = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    if (!g || g.kind !== 'bar') return;
    emit('bar', barAt(g.bar, local(barRef.current, e)[1]));
  };

  const pointerLy = props.live?.kind === 'bar' ? props.live.positions.ly : props.positions.ly;
  return (
    <>
      <div
        className={`mixer-spectrum${props.live?.kind === 'spectrum' ? ' dragging' : ''}`}
        data-layout="color.spectrum"
        onPointerDown={pressSquare}
        onPointerMove={moveSquare}
        onPointerUp={finish}
        onLostPointerCapture={finish}
      >
        <canvas ref={squareRef} width={SPECTRUM_SIZE} height={SPECTRUM_SIZE} />
        <div className="spectrum-marker">
          {spectrumMarker(props.positions).map((r, i) => (
            <span key={i} className={`marker-${r.tone}`} style={{ left: r.x, top: r.y, width: r.w, height: r.h }} />
          ))}
        </div>
      </div>
      {/* A faixa de aperto vai da borda esquerda da barra até o fim do triângulo do ponteiro (alça). */}
      <div className="mixer-bar-hit" onPointerDown={pressBar} onPointerMove={moveBar} onPointerUp={finish} onLostPointerCapture={finish}>
        <div className="mixer-brightness" data-layout="color.brightness">
          <canvas ref={barRef} width={BRIGHTNESS_BAR_WIDTH} height={SPECTRUM_SIZE} />
        </div>
        <span className="mixer-pointer" data-layout="color.brightness.pointer" style={{ top: 1 + brightnessPointerRow(pointerLy) - 4 }} />
      </div>
    </>
  );
}

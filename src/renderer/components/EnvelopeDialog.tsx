// A janela Edit Envelope: os pontos de volume de cada canal sobre a onda, o In e o Out na régua, a rolagem, o zoom, Seconds ou Frames, Play e
// Stop. A regra (rascunho, acerto do ponteiro, gestos, régua, colunas da onda) é do core (envelopeWindow.ts); aqui só se desenha e se lê o
// ponteiro e o teclado. Nada muda no documento até o OK.
import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import type { FrameSound, SoundEffect, SoundItem } from '../../core/document';
import {
  canZoomEnvelope,
  dragEnvelopeEdge,
  dragEnvelopePoint,
  ENVELOPE_LANE,
  envelopeContentEnd,
  envelopeEdit,
  envelopeLevelY,
  envelopeScrollbar,
  envelopeTicks,
  envelopeWave,
  hitEnvelopeRuler,
  openEnvelope,
  pickEnvelopeEffect,
  pressEnvelopeLane,
  samplesPerPixel,
  scrollEnvelope,
  scrollFromBar,
  wholeEnvelope,
  zoomEnvelope,
  type EnvelopeChannel,
  type EnvelopeDraft,
  type EnvelopeEdge,
  type EnvelopeUnit,
  type EnvelopeView,
  type EnvelopeWaveColumn,
} from '../../core/envelopeWindow';
import type { SoundEdit } from '../../core/frameSound';
import { EDIT_ENVELOPE_LAYOUT } from '../../core/mediaDialogLayout';
import { soundEnvelopeEnd } from '../../core/soundEnvelope';
import { Icon, TOOLBAR_ICONS } from '../icons';
import { MediaFrame, partProps, useMediaDialog } from './MediaDialogs';

/** A lista Effect da janela, com os nomes dela (os do Properties são outros). */
const EFFECTS: readonly { readonly effect: SoundEffect; readonly label: string }[] = [
  { effect: 'none', label: 'None' },
  { effect: 'left', label: 'Left Channel' },
  { effect: 'right', label: 'Right Channel' },
  { effect: 'fadeRight', label: 'Fade Left to Right' },
  { effect: 'fadeLeft', label: 'Fade Right to Left' },
  { effect: 'fadeIn', label: 'Fade In' },
  { effect: 'fadeOut', label: 'Fade Out' },
  { effect: 'custom', label: 'Custom' },
];

/** A posição 0 e a linha de 100% dentro da caixa de cada faixa. */
const INSET = 6;
const L = EDIT_ENVELOPE_LAYOUT;
const BOX_W = L.parts.left.box.w;
const BOX_H = L.parts.left.box.h;
const RULER_H = L.parts.ruler.box.h;
const POINT = 9;

interface Props {
  item: SoundItem;
  /** O som do keyframe no momento de abrir. */
  sound: FrameSound;
  /** O nome com que abre (escolhido no Properties). */
  effect?: SoundEffect;
  fps: number;
  unit: EnvelopeUnit;
  onUnit: (unit: EnvelopeUnit) => void;
  onPlay: (sound: Pick<FrameSound, 'in' | 'out' | 'envelope' | 'repeat'>) => void;
  onStop: () => void;
  onOk: (edit: SoundEdit) => void;
  onCancel: () => void;
}

type Gesture =
  | { kind: 'point'; channel: EnvelopeChannel; index: number; pressed: EnvelopeDraft; before: EnvelopeDraft; x: number; y: number; moved: boolean }
  | { kind: 'edge'; edge: EnvelopeEdge; pressed: EnvelopeDraft; x: number };

/** As colunas de um tom como um caminho: de cada x, do máximo ao mínimo em torno do meio da faixa. */
function wavePath(columns: readonly (EnvelopeWaveColumn | null)[], repeated: boolean): string {
  const middle = ENVELOPE_LANE.height / 2;
  let d = '';
  columns.forEach((c, x) => {
    if (!c || c.repeated !== repeated) return;
    const top = Math.round(middle - c.max * middle);
    const bottom = Math.round(middle - c.min * middle);
    d += `M${x} ${top}h1v${Math.max(1, bottom - top)}h-1z`;
  });
  return d;
}

export function EnvelopeDialog({ item, sound, effect, fps, unit, onUnit, onPlay, onStop, onOk, onCancel }: Props) {
  const [{ draft, view }, setState] = useState(() => openEnvelope(sound, item, unit, effect));
  /** O rascunho durante o arraste de uma alça: só a régua o mostra até soltar. */
  const [edgePreview, setEdgePreview] = useState<EnvelopeDraft | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const list = useRef<HTMLSelectElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const latest = useRef({ draft, view });
  latest.current = { draft, view };
  const setDraft = (next: EnvelopeDraft): void => setState((s) => ({ ...s, draft: next }));
  const setView = (next: EnvelopeView): void => setState((s) => ({ ...s, view: next }));
  const ok = (): void => onOk(envelopeEdit(latest.current.draft, latest.current.view));
  useMediaDialog(ok, onCancel);
  useEffect(() => {
    list.current?.focus();
  }, []);

  const end = soundEnvelopeEnd(item);
  const limit = envelopeContentEnd(draft, sound.repeat, end);
  const spp = samplesPerPixel(view.zoom);
  const xOf = (position: number): number => position / spp - view.scroll;
  const wave = useMemo(() => envelopeWave(item, draft, sound.repeat, view), [item, draft.in, draft.out, sound.repeat, view.zoom, view.scroll]);
  const scrollbar = envelopeScrollbar(view, limit);
  useEffect(() => {
    if (bar.current) bar.current.scrollLeft = scrollbar.left;
  }, [scrollbar.left, scrollbar.width]);

  /** O ponteiro em px da faixa: x da posição mais à esquerda, y da linha de 100%. */
  const at = (e: PointerEvent<SVGSVGElement>): { x: number; y: number } => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: Math.round(e.clientX - r.left - INSET), y: Math.round(e.clientY - r.top - INSET) };
  };
  const capture = (e: PointerEvent<SVGSVGElement>): void => e.currentTarget.setPointerCapture(e.pointerId);

  const pressLane = (channel: EnvelopeChannel) => (e: PointerEvent<SVGSVGElement>): void => {
    if (e.button !== 0) return;
    const { x, y } = at(e);
    const pressed = pressEnvelopeLane(draft, view, channel, x, y);
    if (pressed.index === null) return;
    capture(e);
    gesture.current = { kind: 'point', channel, index: pressed.index, pressed: pressed.draft, before: draft, x, y, moved: false };
    setDraft(pressed.draft);
  };
  const moveLane = (e: PointerEvent<SVGSVGElement>): void => {
    const g = gesture.current;
    if (g?.kind !== 'point') return;
    const { x, y } = at(e);
    // Apertar e soltar num ponto que existe não o muda.
    if (!g.moved && x === g.x && y === g.y) return;
    g.moved = true;
    setDraft(dragEnvelopePoint(g.pressed, view, g.channel, g.index, x, y));
  };

  const pressRuler = (e: PointerEvent<SVGSVGElement>): void => {
    if (e.button !== 0) return;
    const { x } = at(e);
    const edge = hitEnvelopeRuler(draft, view, x);
    if (!edge) return;
    capture(e);
    gesture.current = { kind: 'edge', edge, pressed: draft, x };
  };
  const edgeAt = (e: PointerEvent<SVGSVGElement>): EnvelopeDraft | null => {
    const g = gesture.current;
    return g?.kind === 'edge' ? dragEnvelopeEdge(g.pressed, view, g.edge, at(e).x - g.x, end) : null;
  };
  const moveRuler = (e: PointerEvent<SVGSVGElement>): void => {
    const next = edgeAt(e);
    if (next) setEdgePreview(next);
  };
  const release = (e: PointerEvent<SVGSVGElement>): void => {
    const next = edgeAt(e);
    gesture.current = null;
    setEdgePreview(null);
    if (next) setDraft(next);
  };
  /** O gesto interrompido (pointercancel, captura perdida) não vale. */
  const abort = (): void => {
    const g = gesture.current;
    if (!g) return;
    gesture.current = null;
    setEdgePreview(null);
    if (g.kind === 'point') setDraft(g.before);
  };

  const inX = xOf(draft.in);
  const outX = xOf(draft.out);
  const cutRects = (height: number, from: number, to: number) => (
    <>
      <rect className="envelope-cut" x={-INSET} y={-INSET} width={BOX_W} height={height} />
      <rect className="envelope-lane-fill" x={from} y={-INSET} width={Math.max(0, to - from)} height={height} />
    </>
  );

  const lane = (channel: EnvelopeChannel, columns: readonly (EnvelopeWaveColumn | null)[]) => {
    const points = draft.points.map((p) => ({ x: xOf(draft.in + p.at), y: envelopeLevelY(p[channel]) }));
    const line = [{ x: 0, y: points[0]!.y }, ...points, { x: Math.max(ENVELOPE_LANE.width, points.at(-1)!.x), y: points.at(-1)!.y }];
    return (
      <div {...partProps(L, channel)}>
        <svg
          width={BOX_W}
          height={BOX_H}
          data-envelope-lane={channel}
          onPointerDown={pressLane(channel)}
          onPointerMove={moveLane}
          onPointerUp={release}
          onPointerCancel={abort}
          onLostPointerCapture={abort}
        >
          <g transform={`translate(${INSET} ${INSET})`}>
            {cutRects(BOX_H, inX, outX)}
            <path className="envelope-wave" d={wavePath(columns, false)} />
            <path className="envelope-wave repeat" d={wavePath(columns, true)} />
            {[inX, outX, ...wave.seams].map((x, i) => (
              <line key={i} className="envelope-edge" x1={Math.round(x) + 0.5} x2={Math.round(x) + 0.5} y1={-INSET} y2={BOX_H} />
            ))}
            <polyline className="envelope-line" points={line.map((p) => `${p.x},${p.y}`).join(' ')} />
            {points.map((p, i) => (
              <rect key={i} className="envelope-point" data-envelope-point={i} x={Math.round(p.x) - (POINT - 1) / 2 + 0.5} y={Math.round(p.y) - (POINT - 1) / 2 + 0.5} width={POINT - 1} height={POINT - 1} />
            ))}
          </g>
        </svg>
      </div>
    );
  };

  const shown = edgePreview ?? draft;
  const zoom = (by: 1 | -1): void => setView(zoomEnvelope(view, by, limit));
  const pickUnit = (next: EnvelopeUnit): void => {
    setView({ ...view, unit: next });
    onUnit(next);
  };

  return (
    <div className="modal-backdrop">
      <MediaFrame layout={L} name="editEnvelope">
        <span {...partProps(L, 'effectLabel')}>Effect:</span>
        <select
          {...partProps(L, 'effect')}
          ref={list}
          aria-label="Effect"
          data-field="effect"
          value={draft.effect}
          onChange={(e) => setDraft(pickEnvelopeEffect(draft, e.target.value as SoundEffect))}
        >
          {EFFECTS.map((x) => (
            <option key={x.effect} value={x.effect}>{x.label}</option>
          ))}
        </select>
        <div {...partProps(L, 'board')} />
        {lane('left', wave.lanes[0])}
        <div {...partProps(L, 'ruler')}>
          <svg
            width={BOX_W}
            height={RULER_H}
            data-envelope-ruler=""
            onPointerDown={pressRuler}
            onPointerMove={moveRuler}
            onPointerUp={release}
            onPointerCancel={abort}
            onLostPointerCapture={abort}
            onDoubleClick={() => setDraft(wholeEnvelope(latest.current.draft, end))}
          >
            <g transform={`translate(${INSET} 0)`}>
              <rect className="envelope-cut" x={-INSET} y={0} width={BOX_W} height={RULER_H} />
              <rect className="envelope-lane-fill" x={xOf(shown.in)} y={0} width={Math.max(0, xOf(shown.out) - xOf(shown.in))} height={RULER_H} />
              {envelopeTicks(view, fps).map((t, i) =>
                t.label === undefined ? (
                  <rect key={i} className="envelope-tick" x={Math.round(t.x) - 1} y={8} width={2} height={2} />
                ) : (
                  <text key={i} className="envelope-number" x={t.x} y={13} textAnchor="middle">{t.label}</text>
                ),
              )}
              {(['in', 'out'] as const).map((edge) => (
                <rect key={edge} className="envelope-handle" data-envelope-handle={edge} x={Math.round(xOf(shown[edge])) - 2.5} y={0.5} width={5} height={RULER_H - 1} />
              ))}
            </g>
          </svg>
        </div>
        {lane('right', wave.lanes[1])}
        <div
          {...partProps(L, 'scroll', 'envelope-scroll')}
          ref={bar}
          data-field="scroll"
          onScroll={(e) => {
            const left = e.currentTarget.scrollLeft;
            // A posição que o próprio desenho pôs não vira rolagem.
            if (Math.abs(left - envelopeScrollbar(latest.current.view, limit).left) >= 1) setView(scrollEnvelope(view, scrollFromBar(view, left, limit), limit));
          }}
        >
          <div style={{ width: BOX_W + scrollbar.width - ENVELOPE_LANE.width, height: 1 }} />
        </div>
        <button {...partProps(L, 'ok', 'modal-button default')} data-answer="ok" onClick={ok}>OK</button>
        <button {...partProps(L, 'cancel', 'modal-button')} data-answer="cancel" onClick={onCancel}>Cancel</button>
        <button {...partProps(L, 'stop', 'modal-button')} title="Stop" aria-label="Stop" data-action="stop" onClick={onStop}>{TOOLBAR_ICONS.stop}</button>
        <button {...partProps(L, 'play', 'modal-button')} title="Play" aria-label="Play" data-action="play" onClick={() => onPlay({ in: draft.in, out: draft.out, envelope: draft.points, repeat: sound.repeat })}>{TOOLBAR_ICONS.play}</button>
        <button {...partProps(L, 'zoomIn', 'modal-button')} title="Zoom In" aria-label="Zoom In" data-action="zoomIn" disabled={!canZoomEnvelope(view, 1)} onClick={() => zoom(1)}>{Icon.envelopeZoomIn}</button>
        <button {...partProps(L, 'zoomOut', 'modal-button')} title="Zoom Out" aria-label="Zoom Out" data-action="zoomOut" disabled={!canZoomEnvelope(view, -1)} onClick={() => zoom(-1)}>{Icon.envelopeZoomOut}</button>
        <button {...partProps(L, 'seconds', 'modal-button')} title="Seconds" aria-label="Seconds" data-action="seconds" aria-pressed={view.unit === 'seconds'} onClick={() => pickUnit('seconds')}>{Icon.envelopeSeconds}</button>
        <button {...partProps(L, 'frames', 'modal-button')} title="Frames" aria-label="Frames" data-action="frames" aria-pressed={view.unit === 'frames'} onClick={() => pickUnit('frames')}>{Icon.envelopeFrames}</button>
      </MediaFrame>
    </div>
  );
}

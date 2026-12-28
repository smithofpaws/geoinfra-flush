import { useEffect, useRef, useState } from 'react';
import {
  checkAnimation,
  checkQuality,
  checkResolution,
  checkSlideSeconds,
  chooseInclude,
  COLORS_LABELS,
  FILTER_LABELS,
  GIF_COLORS_LIST,
  INCLUDE_LABELS,
  matchScreen,
  openExportFields,
  SLIDE_SECONDS_LABEL,
  typeHeight,
  typeResolution,
  typeWidth,
  type ExportFields,
  type GifColors,
  type PngColors,
  type PngFilter,
} from '../../core/exportDialog';
import type { ExportArea } from '../../core/exportImage';
import type { ExportOptionsRequest } from '../exportActions';

/**
 * As janelas Export PNG, Export JPEG e Export GIF: Dimensions (Width x Height pixels), Resolution (dpi) com Match Screen, Include (escondido no GIF: sempre Full Document Size), e o resto de cada formato.
 * Os campos andam juntos pelo core (exportDialog.ts); o componente só repassa o que se digita e o que se escolhe. Enter = OK e Esc = Cancel, menos com um
 * aviso aberto (a janela fica atrás dele). Modal dentro da janela, como a Stroke Style.
 */
export function ExportImageDialog({ request }: { request: ExportOptionsRequest }) {
  const isPng = request.format === 'png';
  const isGif = request.format === 'gif';
  const start = isGif ? { resolution: request.gif.resolution, include: 'full' as const } : isPng ? request.png : request.jpeg;
  const [fields, setFields] = useState<ExportFields>(() => openExportFields(request.areas, start.resolution, start.include));
  const [colors, setColors] = useState<PngColors>(request.png.colors);
  const [filter, setFilter] = useState<PngFilter>(request.png.filter);
  const [interlaced, setInterlaced] = useState(request.png.interlaced);
  const [smooth, setSmooth] = useState(request.png.smooth);
  const [dither, setDither] = useState(request.png.dither);
  const [quality, setQuality] = useState(String(request.jpeg.quality));
  const [progressive, setProgressive] = useState(request.jpeg.progressive);
  const [gifColors, setGifColors] = useState<GifColors>(request.gif.colors);
  const [gifInterlace, setGifInterlace] = useState(request.gif.interlace);
  const [gifTransparent, setGifTransparent] = useState(request.gif.transparent);
  const [gifSmooth, setGifSmooth] = useState(request.gif.smooth);
  const [gifDither, setGifDither] = useState(request.gif.dither);
  const [animation, setAnimation] = useState(String(request.gif.animation));
  const [seconds, setSeconds] = useState(String(request.slides?.seconds ?? ''));
  const alertOpen = useRef(false);
  const closed = useRef(false);

  const state = { fields, colors, filter, interlaced, smooth, dither, quality, progressive, gifColors, gifInterlace, gifTransparent, gifSmooth, gifDither, animation, seconds };
  const latest = useRef(state);
  latest.current = state;

  const cancel = () => {
    if (closed.current) return;
    closed.current = true;
    request.answer(null);
  };
  const ok = async () => {
    if (closed.current || alertOpen.current) return;
    const s = latest.current;
    const warn = async (text: string) => {
      alertOpen.current = true;
      await request.tell(text);
      alertOpen.current = false;
    };
    const res = checkResolution(s.fields);
    if (!res.ok) return void (await warn(res.alert));
    if (isGif) {
      // A Resolution confere primeiro, depois o Animation (decisão 11).
      const loops = checkAnimation(s.animation);
      if (!loops.ok) return void (await warn(loops.alert));
      const perSlide = request.slides ? checkSlideSeconds(s.seconds, request.slides.fps) : null;
      if (perSlide && !perSlide.ok) return void (await warn(perSlide.alert));
      closed.current = true;
      request.answer({
        gif: { resolution: res.resolution, colors: s.gifColors, interlace: s.gifInterlace, transparent: s.gifTransparent, smooth: s.gifSmooth, dither: s.gifDither, animation: loops.animation },
        ...(perSlide ? { slideSeconds: perSlide.seconds } : {}),
      });
      return;
    }
    if (isPng) {
      closed.current = true;
      request.answer({ png: { resolution: res.resolution, include: s.fields.include, colors: s.colors, filter: s.filter, interlaced: s.interlaced, smooth: s.smooth, dither: s.dither } });
      return;
    }
    const q = checkQuality(s.quality);
    if (!q.ok) return void (await warn(q.alert));
    closed.current = true;
    request.answer({ jpeg: { resolution: res.resolution, include: s.fields.include, quality: q.quality, progressive: s.progressive } });
  };

  useEffect(() => {
    // A janela pode abrir durante o keydown que a pediu: só vale tecla posterior à abertura.
    const openedAt = performance.now();
    const onKey = (e: KeyboardEvent) => {
      if (e.timeStamp < openedAt || alertOpen.current) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        cancel();
      } else if (e.key === 'Enter' && !e.repeat) {
        e.preventDefault();
        const target = e.target as HTMLElement | null;
        if (target instanceof HTMLButtonElement) target.click();
        else void ok();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const text = (name: string, value: string, onChange: (v: string) => void) => (
    <input
      type="text"
      className="exp-field"
      data-field={name}
      value={value}
      autoComplete="off"
      spellCheck={false}
      onChange={(e) => onChange(e.target.value)}
      onFocus={(e) => e.currentTarget.select()}
    />
  );
  const check = (name: string, label: string, value: boolean, set: (v: boolean) => void) => (
    <label className="exp-check">
      <input type="checkbox" data-field={name} checked={value} onChange={(e) => set(e.target.checked)} />
      {label}
    </label>
  );

  return (
    <div className="modal-backdrop">
      <div className="modal exp-dialog" role="dialog" aria-modal="true" data-dialog={isGif ? 'export-gif' : isPng ? 'export-png' : 'export-jpeg'}>
        <p className="modal-title">{isGif ? 'Export GIF' : isPng ? 'Export PNG' : 'Export JPEG'}</p>
        <div className="exp-grid">
          <span className="exp-label">Dimensions:</span>
          <div className="exp-row">
            <label className="exp-inline">Width: {text('width', fields.widthText, (v) => setFields((f) => typeWidth(f, v, request.areas)))}</label>
            <span>pixels</span>
          </div>
          <span />
          <div className="exp-row">
            <label className="exp-inline">Height: {text('height', fields.heightText, (v) => setFields((f) => typeHeight(f, v, request.areas)))}</label>
            <span>pixels</span>
          </div>
          <span className="exp-label">Resolution:</span>
          <div className="exp-row">
            {text('resolution', fields.resolutionText, (v) => setFields((f) => typeResolution(f, v, request.areas)))}
            <span>dpi</span>
            <button type="button" className="modal-button" data-answer="matchScreen" onClick={() => setFields((f) => matchScreen(f, request.areas))}>
              Match Screen
            </button>
          </div>
          {!isGif && (
            <>
              <span className="exp-label">Include:</span>
              <select className="exp-select" data-field="include" value={fields.include} onChange={(e) => setFields((f) => chooseInclude(f, e.target.value as ExportArea, request.areas))}>
                {(Object.keys(INCLUDE_LABELS) as ExportArea[]).map((k) => (
                  <option key={k} value={k}>{INCLUDE_LABELS[k]}</option>
                ))}
              </select>
            </>
          )}
          {isGif ? (
            <>
              <span className="exp-label">Colors:</span>
              <select className="exp-select" data-field="colors" value={String(gifColors)} onChange={(e) => setGifColors(GIF_COLORS_LIST.find((i) => String(i.value) === e.target.value)!.value)}>
                {GIF_COLORS_LIST.map((i) => (
                  <option key={String(i.value)} value={String(i.value)}>{i.label}</option>
                ))}
              </select>
              {request.slides && (
                <>
                  <span className="exp-label">{SLIDE_SECONDS_LABEL}</span>
                  <div className="exp-row">{text('secondsPerSlide', seconds, setSeconds)}</div>
                </>
              )}
              <span />
              <div className="exp-checks exp-checks-gif">
                {check('interlace', 'Interlace', gifInterlace, setGifInterlace)}
                {check('transparent', 'Transparent', gifTransparent, setGifTransparent)}
                {check('smooth', 'Smooth', gifSmooth, setGifSmooth)}
                {check('dither', 'Dither solid colors', gifDither, setGifDither)}
              </div>
              <span className="exp-label">Animation:</span>
              <div className="exp-row">
                {text('animation', animation, setAnimation)}
                <span>repetitions</span>
              </div>
              <span />
              <span className="exp-note">(0 = loop forever)</span>
            </>
          ) : isPng ? (
            <>
              <span className="exp-label">Colors:</span>
              <select className="exp-select" data-field="colors" value={colors} onChange={(e) => setColors(e.target.value as PngColors)}>
                {(Object.keys(COLORS_LABELS) as PngColors[]).map((k) => (
                  <option key={k} value={k}>{COLORS_LABELS[k]}</option>
                ))}
              </select>
              <span className="exp-label">Filter:</span>
              <select className="exp-select" data-field="filter" value={filter} onChange={(e) => setFilter(e.target.value as PngFilter)}>
                {(Object.keys(FILTER_LABELS) as PngFilter[]).map((k) => (
                  <option key={k} value={k}>{FILTER_LABELS[k]}</option>
                ))}
              </select>
              <span />
              <div className="exp-checks">
                {check('interlaced', 'Interlaced', interlaced, setInterlaced)}
                {check('smooth', 'Smooth', smooth, setSmooth)}
                {check('dither', 'Dither solid colors', dither, setDither)}
              </div>
            </>
          ) : (
            <>
              <span className="exp-label">Quality:</span>
              {text('quality', quality, setQuality)}
              <span />
              <div className="exp-checks">{check('progressive', 'Progressive display', progressive, setProgressive)}</div>
            </>
          )}
        </div>
        <div className="modal-buttons exp-buttons">
          <button type="button" className="modal-button default" data-answer="ok" onClick={() => void ok()}>OK</button>
          <button type="button" className="modal-button" data-answer="cancel" onClick={cancel}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

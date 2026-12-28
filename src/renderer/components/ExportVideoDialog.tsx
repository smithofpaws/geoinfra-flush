import { useEffect, useRef, useState } from 'react';
import { checkSlideSeconds, checkVideoFields, openVideoFields, SLIDE_SECONDS_LABEL, setMaintainAspect, typeVideoHeight, typeVideoQuality, typeVideoWidth, type VideoFields } from '../../core/exportDialog';
import { exportProgressKey } from '../../core/exportJob';
import { VIDEO_CANCEL_QUESTION, VIDEO_TITLES } from '../../core/videoExport';
import { VIDEO_SOUND_LABEL, VIDEO_SOUND_LIST, type VideoSound } from '../../core/videoSound';
import type { ExportProgress } from '../exportProgress';
import type { ExportVideoRequest } from '../publishActions';

/**
 * A janela Export MP4 Video / Export WebM Video, no estilo da Export Windows AVI do original: Dimensions (Width X Height pixels, rótulos em cima), Maintain aspect ratio
 * e Quality, e por último o Sound format; OK e Cancel empilhados à direita. Os campos andam juntos pelo core (exportDialog.ts); o componente só repassa o que se digita. Enter = OK e Esc = Cancel, menos
 * com um aviso aberto (a janela fica atrás dele).
 */
export function ExportVideoDialog({ request }: { request: ExportVideoRequest }) {
  const [fields, setFields] = useState<VideoFields>(() => openVideoFields(request.options, request.doc));
  const [sound, setSound] = useState<VideoSound>(request.sound);
  const [seconds, setSeconds] = useState(String(request.slides?.seconds ?? ''));
  const secondsNow = useRef(seconds);
  secondsNow.current = seconds;
  const soundNow = useRef(sound);
  soundNow.current = sound;
  const alertOpen = useRef(false);
  const closed = useRef(false);
  const latest = useRef(fields);
  latest.current = fields;

  const cancel = () => {
    if (closed.current) return;
    closed.current = true;
    request.answer(null);
  };
  const ok = async () => {
    if (closed.current || alertOpen.current) return;
    const checked = checkVideoFields(latest.current, request.format);
    if (!checked.ok) {
      alertOpen.current = true;
      await request.tell(checked.alert);
      alertOpen.current = false;
      return;
    }
    const perSlide = request.slides ? checkSlideSeconds(secondsNow.current, request.slides.fps) : null;
    if (perSlide && !perSlide.ok) {
      alertOpen.current = true;
      await request.tell(perSlide.alert);
      alertOpen.current = false;
      return;
    }
    closed.current = true;
    request.answer({ size: checked.size, quality: checked.quality, sound: soundNow.current, ...(perSlide ? { slideSeconds: perSlide.seconds } : {}) });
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
    <input type="text" className="exp-field" data-field={name} value={value} autoComplete="off" spellCheck={false} onChange={(e) => onChange(e.target.value)} onFocus={(e) => e.currentTarget.select()} />
  );

  return (
    <div className="modal-backdrop">
      <div className="modal exp-dialog exp-video" role="dialog" aria-modal="true" data-dialog="export-video">
        <p className="modal-title">{VIDEO_TITLES[request.format].dialog}</p>
        <div className="exp-video-body">
          <div className="exp-video-main">
            <div className="exp-video-dims">
              <span className="exp-label">Dimensions:</span>
              <label className="exp-video-col">
                Width
                {text('width', fields.widthText, (v) => setFields((f) => typeVideoWidth(f, v, request.doc)))}
              </label>
              <span className="exp-video-x">X</span>
              <label className="exp-video-col">
                Height
                {text('height', fields.heightText, (v) => setFields((f) => typeVideoHeight(f, v, request.doc)))}
              </label>
              <span className="exp-video-unit">pixels</span>
            </div>
            <label className="exp-check exp-video-maintain">
              <input type="checkbox" data-field="maintain" checked={fields.maintain} onChange={(e) => setFields((f) => setMaintainAspect(f, e.target.checked, request.doc))} />
              Maintain aspect ratio
            </label>
            <div className="exp-video-quality">
              <span className="exp-label">Quality:</span>
              {text('quality', fields.qualityText, (v) => setFields((f) => typeVideoQuality(f, v)))}
            </div>
            {request.slides && (
              <label className="exp-video-quality">
                <span className="exp-label">{SLIDE_SECONDS_LABEL}</span>
                {text('secondsPerSlide', seconds, setSeconds)}
              </label>
            )}
            <label className="exp-video-sound">
              <span className="exp-label">{VIDEO_SOUND_LABEL}</span>
              <select className="exp-select" data-field="sound" value={sound} onChange={(e) => setSound(e.target.value as VideoSound)}>
                {VIDEO_SOUND_LIST.map((i) => (
                  <option key={i.value} value={i.value}>{i.label}</option>
                ))}
              </select>
            </label>
          </div>
          <div className="exp-video-buttons">
            <button type="button" className="modal-button default" data-answer="ok" onClick={() => void ok()}>OK</button>
            <button type="button" className="modal-button" data-answer="cancel" onClick={cancel}>Cancel</button>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * A janela de progresso "Exporting MP4 Movie" / "Exporting WebM Movie" e "Exporting Animated GIF": a barra e o botão Cancel, sem texto. Esc = Cancel. O Cancel abre a pergunta Yes/No por cima
 * (Enter = Yes, Esc não a fecha); enquanto ela está aberta a exportação fica parada.
 */
export function ExportProgressDialog({ progress }: { progress: ExportProgress }) {
  const latest = useRef(progress);
  latest.current = progress;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const p = latest.current;
      // O Enter segurado (repeat) não responde de novo; Esc e Enter não chegam à interface por baixo da janela.
      if ((e.key !== 'Escape' && e.key !== 'Enter') || (e.key === 'Enter' && e.repeat)) return;
      e.preventDefault();
      const event = exportProgressKey(p.asking, e.key);
      if (event?.kind === 'cancel') p.cancel();
      else if (event?.kind === 'answer') p.answer(event.yes);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const percent = progress.total > 0 ? (100 * progress.done) / progress.total : 0;
  return (
    <>
      <div className="modal-backdrop">
        <div className="modal exp-dialog exp-progress" role="dialog" aria-modal="true" data-dialog="export-progress">
          <p className="modal-title">{progress.title}</p>
          <div className="exp-progress-row">
            <div className="exp-progress-track" data-done={progress.done} data-total={progress.total}>
              <div className="exp-progress-fill" style={{ width: `${percent}%` }} />
            </div>
            <button type="button" className="modal-button" data-answer="cancel" onClick={() => progress.cancel()}>Cancel</button>
          </div>
        </div>
      </div>
      {progress.asking && (
        <div className="modal-backdrop">
          <div className="modal layer-alert" role="alertdialog" aria-modal="true" data-dialog="export-cancel">
            <p className="modal-text">{VIDEO_CANCEL_QUESTION}</p>
            <div className="modal-buttons">
              <button type="button" className="modal-button default" data-answer="yes" onClick={() => progress.answer(true)}>Yes</button>
              <button type="button" className="modal-button" data-answer="no" onClick={() => progress.answer(false)}>No</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

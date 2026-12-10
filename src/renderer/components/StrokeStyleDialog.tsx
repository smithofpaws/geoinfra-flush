import { useEffect, useRef, useState } from 'react';
import type { PaintChange } from '../../core/repaint';
import { ROUGH_LISTS, type RoughKind } from '../../core/roughParams';
import type { Stroke } from '../../core/shape';
import {
  STROKE_DIALOG_TYPES,
  STROKE_PREVIEW_PATH,
  confirmStrokeDialog,
  strokeDialogPreview,
  type StrokeDialogFields,
  type StrokeDialogOpen,
} from '../../core/strokeStyle';
import { drawStrokes } from '../drawShape';
import { APP_NAME } from '../../core/packaging';

/** O tamanho da caixa de prévia (o caminho fixo de STROKE_PREVIEW_PATH está nestas coordenadas). */
const PREVIEW = { w: 150, h: 64 };

/**
 * A janela Stroke Style: Type, Thickness, Dash ou Dot spacing, Sharp corners e Zoom 4x, com a prévia de um caminho fixo que muda
 * ao digitar. OK grava tudo em todos os traços selecionados e na barra; Cancel e Esc não mudam nada. Texto inválido abre um aviso modal
 * só com OK e a janela continua aberta. Modal dentro da janela, como as outras (segue o tema e aparece nas capturas).
 */
export function StrokeStyleDialog(props: { open: StrokeDialogOpen; onOk: (change: Extract<PaintChange, { kind: 'strokeDialog' }>) => void; onCancel: () => void }) {
  const { open } = props;
  const [fields, setFields] = useState<StrokeDialogFields>(open.fields);
  const [alert, setAlert] = useState<string | null>(null);
  const last = useRef<Stroke>(open.base);
  const canvas = useRef<HTMLCanvasElement>(null);
  const set = (change: Partial<StrokeDialogFields>) => setFields((f) => ({ ...f, ...change }));
  // Uma lista de Ragged, Stipple ou Hatched; a janela guarda as três enquanto se troca o Type.
  const setRough = (kind: RoughKind, field: string, id: string) => setFields((f) => ({ ...f, [kind]: { ...f[kind], [field]: id } }));
  // A prévia fica no último traço válido enquanto o texto está errado.
  const preview = strokeDialogPreview(fields, open, last.current);
  last.current = preview;

  useEffect(() => {
    const c = canvas.current;
    const ctx = c?.getContext('2d');
    if (!c || !ctx) return;
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.save();
    const zoom = fields.zoom4x ? 4 : 1;
    ctx.translate(PREVIEW.w / 2, PREVIEW.h / 2);
    ctx.scale(zoom, zoom);
    ctx.translate(-PREVIEW.w / 2, -PREVIEW.h / 2);
    const shape = { edges: STROKE_PREVIEW_PATH.edges.map((e) => ({ ...e, stroke: preview })) };
    drawStrokes(ctx, shape, 1 / zoom);
    ctx.restore();
  }, [preview, fields.zoom4x]);

  const ok = () => {
    const result = confirmStrokeDialog(fields, open);
    if ('alert' in result) setAlert(result.alert);
    else props.onOk(result);
  };
  // O tratador do teclado é registrado uma vez e lê sempre o estado de agora.
  const latest = useRef({ ok, alert });
  latest.current = { ok, alert };
  useEffect(() => {
    // O dialog pode abrir durante o keydown do clique ou da tecla que o pediu: só vale tecla posterior à abertura.
    const openedAt = performance.now();
    const onKey = (e: KeyboardEvent) => {
      if (e.timeStamp < openedAt) return;
      const now = latest.current;
      if (e.key === 'Escape') {
        e.preventDefault();
        // O aviso só se resolve com OK, como no original: o Esc não o fecha; sem ele, o Esc é o Cancel.
        if (!now.alert) props.onCancel();
      } else if (e.key === 'Enter' && !e.repeat) {
        e.preventDefault();
        if (now.alert) setAlert(null);
        else now.ok();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const type = fields.type;
  return (
    <div className="modal-backdrop" data-dialog="stroke-style">
      <div className="modal stroke-dialog" role="dialog" aria-modal="true" aria-label="Stroke Style">
        <div className="symbol-dialog-title">Stroke Style</div>
        <div className="stroke-dialog-body">
          <div className="stroke-dialog-fields">
            <label className="stroke-field">
              <span>Zoom 4x</span>
              <input type="checkbox" data-field="zoom4x" checked={fields.zoom4x} onChange={(e) => set({ zoom4x: e.target.checked })} />
            </label>
            <label className="stroke-field">
              <span>Thickness:</span>
              <input type="text" data-field="thickness" value={fields.thickness} onChange={(e) => set({ thickness: e.target.value })} onFocus={(e) => e.currentTarget.select()} />
              <span className="stroke-unit">pts</span>
            </label>
            <label className="stroke-field">
              <span>Sharp corners</span>
              <input type="checkbox" data-field="sharp" checked={fields.sharpCorners} onChange={(e) => set({ sharpCorners: e.target.checked })} />
            </label>
            <label className="stroke-field">
              <span>Type:</span>
              <select data-field="type" value={type} onChange={(e) => set({ type: e.target.value as StrokeDialogFields['type'] })}>
                {STROKE_DIALOG_TYPES.map((t) => <option key={t.type} value={t.type} disabled={!t.enabled}>{t.label}</option>)}
              </select>
            </label>
            {type === 'dashed' && (
              <div className="stroke-field">
                <span>Dash:</span>
                <input type="text" data-field="dash" value={fields.dash} onChange={(e) => set({ dash: e.target.value })} onFocus={(e) => e.currentTarget.select()} />
                <input type="text" data-field="gap" value={fields.gap} onChange={(e) => set({ gap: e.target.value })} onFocus={(e) => e.currentTarget.select()} />
                <span className="stroke-unit">pts</span>
              </div>
            )}
            {type === 'dotted' && (
              <div className="stroke-field">
                <span>Dot spacing:</span>
                <input type="text" data-field="dot" value={fields.dotSpace} onChange={(e) => set({ dotSpace: e.target.value })} onFocus={(e) => e.currentTarget.select()} />
                <span className="stroke-unit">pts</span>
              </div>
            )}
            {(type === 'ragged' || type === 'stipple' || type === 'hatched') &&
              ROUGH_LISTS[type].map((list) => (
                <label className="stroke-field" key={list.field}>
                  <span>{list.label}:</span>
                  <select data-field={`${type}-${list.field}`} value={(fields[type] as unknown as Record<string, string>)[list.field]} onChange={(e) => setRough(type, list.field, e.target.value)}>
                    {list.items.map((i) => <option key={i.id} value={i.id}>{i.label}</option>)}
                  </select>
                </label>
              ))}
          </div>
          <div className="stroke-dialog-side">
            <canvas ref={canvas} className="stroke-preview" width={PREVIEW.w} height={PREVIEW.h} />
            <div className="modal-buttons stroke-dialog-buttons">
              <button className="modal-button default" data-field="ok" onClick={ok}>OK</button>
              <button className="modal-button" data-field="cancel" onClick={props.onCancel}>Cancel</button>
            </div>
          </div>
        </div>
      </div>
      {alert !== null && (
        <div className="modal-backdrop" data-dialog="stroke-style-alert">
          <div className="modal layer-alert" role="alertdialog" aria-modal="true">
            <div className="symbol-dialog-title">{APP_NAME}</div>
            <p className="modal-text">{alert}</p>
            <div className="modal-buttons">
              <button className="modal-button default" data-answer="ok" onClick={() => setAlert(null)}>OK</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// A miniatura de um bitmap da Library: os pixels guardados do item, alisados, numa tela. 'cell' (a lista do Color) cabe o bitmap em 26 por 26 com a proporção, centrado (bitmapThumbBox);
// 'fill' (as caixas de cor) estica o bitmap na caixa inteira. Repinta quando a decodificação termina e quando o ponteiro de pixels do item muda.
import { useContext, useEffect, useRef } from 'react';
import { bitmapThumbBox, BITMAP_THUMB_PX } from '../../core/colorPanel';
import { BitmapLookupContext } from '../bitmapLookup';
import { activeBitmap, bitmapStoredImage, useBitmapTick } from '../bitmapCache';

export function BitmapThumb({ mediaId, mode, className }: { mediaId: string; mode: 'cell' | 'fill'; className?: string }) {
  const item = useContext(BitmapLookupContext)(mediaId);
  const ref = useRef<HTMLCanvasElement>(null);
  const tick = useBitmapTick();
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || !item) return;
    const dpr = window.devicePixelRatio || 1;
    const w = mode === 'cell' ? BITMAP_THUMB_PX : canvas.clientWidth || BITMAP_THUMB_PX;
    const h = mode === 'cell' ? BITMAP_THUMB_PX : canvas.clientHeight || BITMAP_THUMB_PX;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const image = bitmapStoredImage(activeBitmap(item.id) ?? item);
    if (!image) return;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    if (mode === 'cell') {
      const box = bitmapThumbBox(item.width, item.height);
      ctx.drawImage(image, box.x, box.y, box.w, box.h);
    } else ctx.drawImage(image, 0, 0, w, h);
  }, [item, mode, tick]);
  return <canvas ref={ref} className={className ?? 'bitmap-thumb'} data-bitmap={mediaId} style={mode === 'cell' ? { width: BITMAP_THUMB_PX, height: BITMAP_THUMB_PX } : { width: '100%', height: '100%' }} />;
}

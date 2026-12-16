// A miniatura de uma hachura: o ladrilho repetido numa tela. 'cell' (a lista do Color) é a célula de 26 por 26; 'fill' (as caixas de cor) estica na caixa inteira.
// O símbolo Hatch é achado na Library do documento da frente (HatchLibraryContext); a miniatura se repinta quando a hachura ou a Library mudam.
import { useContext, useEffect, useRef } from 'react';
import { BITMAP_THUMB_PX } from '../../core/colorPanel';
import type { Fill } from '../../core/shape';
import { drawHatchThumb } from '../contentDraw';
import { HatchLibraryContext } from '../hatchLibraryContext';
import { withHatchLibrary } from '../hatchStore';

export function HatchThumb({ fill, mode, className }: { fill: Fill; mode: 'cell' | 'fill'; className?: string }) {
  const library = useContext(HatchLibraryContext);
  const ref = useRef<HTMLCanvasElement>(null);
  // O preenchimento da célula é refeito a cada renderização: a chave por conteúdo evita repintar a tela sem mudança.
  const key = JSON.stringify(fill.hatch);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const w = mode === 'cell' ? BITMAP_THUMB_PX : canvas.clientWidth || BITMAP_THUMB_PX;
    const h = mode === 'cell' ? BITMAP_THUMB_PX : canvas.clientHeight || BITMAP_THUMB_PX;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    withHatchLibrary(library, () => drawHatchThumb(ctx, fill, w, h));
  }, [key, library, mode]); // eslint-disable-line react-hooks/exhaustive-deps
  return <canvas ref={ref} className={className ?? 'hatch-thumb'} style={mode === 'cell' ? { width: BITMAP_THUMB_PX, height: BITMAP_THUMB_PX } : { width: '100%', height: '100%' }} />;
}

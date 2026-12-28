import { memo, useLayoutEffect, useRef } from 'react';
import type { MediaItem, SymbolItem, Timeline } from '../../core/document';
import { drawPreviewWithVideo, useVideoViewer } from '../videoCache';
import { exportShownLayer, layerFrameContentBox } from '../../core/exportImage';
import { thumbnailPlacement } from '../../core/timelineView';
import { drawShown } from '../drawShape';
import { useDevicePixelRatio } from '../stagePaintProbe';

interface Props {
  timeline: Timeline;
  /** A linha em timeline.layers e o quadro do keyframe (a miniatura é o conteúdo nele; trocar de quadro não a muda). */
  index: number;
  frame: number;
  library: readonly SymbolItem[];
  /** Os vídeos embutidos do documento (ausente sem vídeo). */
  media?: readonly MediaItem[];
  mode: 'preview' | 'previewInContext';
  stage: { readonly width: number; readonly height: number };
  /** A cor de fundo do documento: o fundo da miniatura. */
  background: string;
  /** Tamanho da célula em px: largura do quadro (40) e altura da linha menos o separador (39). */
  width: number;
  height: number;
  left: number;
  /** O keyframe está dentro da seleção de células: a miniatura fica um pouco apagada para o azul aparecer. */
  selected: boolean;
}

/**
 * A miniatura do Preview e do Preview in Context: a primeira célula de um keyframe com conteúdo mostra o conteúdo da camada nele escalado para a
 * célula (a conta é do core, thumbnailPlacement). Camada escondida ou travada também mostra; máscara e guia desenham o próprio conteúdo, sem corte.
 */
export const TimelineThumbnail = memo(function TimelineThumbnail({ timeline, index, frame, library, media, mode, stage, background, width, height, left, selected }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  // O zoom da página (Interface scale) muda o devicePixelRatio sem mudar o tamanho em CSS: a miniatura se repinta para ficar nítida.
  const dprNow = useDevicePixelRatio();
  const video = useVideoViewer('preview');
  useLayoutEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, width, height);
    const place = thumbnailPlacement(mode, layerFrameContentBox(timeline, index, frame, library), stage, { width, height });
    const shown = exportShownLayer(timeline, index, frame, library);
    if (!place || !shown) return video.viewer.clear();
    ctx.save();
    if (place.clip) {
      // Preview in Context: o desenho é cortado na borda do palco.
      ctx.beginPath();
      ctx.rect(place.tx + place.clip.minX * place.scale, place.ty + place.clip.minY * place.scale, (place.clip.maxX - place.clip.minX) * place.scale, (place.clip.maxY - place.clip.minY) * place.scale);
      ctx.clip();
    }
    ctx.translate(place.tx, place.ty);
    ctx.scale(place.scale, place.scale);
    drawPreviewWithVideo(video.viewer, media, () => drawShown(ctx, shown, 1 / place.scale));
    ctx.restore();
  }, [timeline, index, frame, library, mode, stage.width, stage.height, background, width, height, dprNow, media, video.tick]);
  return <canvas ref={ref} className={`frame-thumbnail${selected ? ' selected' : ''}`} style={{ left, width, height }} />;
});

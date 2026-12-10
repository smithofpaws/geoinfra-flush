// As réguas da vista do palco: a de cima, a da esquerda e o canto, desenhadas em canvas pelas marcas que core/rulers.ts devolve. Nenhuma regra
// mora aqui (passo, alturas, rótulos e origem são de rulerTicks e rulerOrigin); o StageArea mede onde o zero cai na tela e passa as linhas da seleção arrastada.
import { useContext, useLayoutEffect, useRef, type PointerEvent } from 'react';
import type { Guide, RulerUnit } from '../../core/document';
import type { Point } from '../../core/geometry';
import { RULER_PX, rulerTicks } from '../../core/rulers';
import { uiColor } from '../uiColor';
import { UiThemeContext } from '../themeActions';
import { useDevicePixelRatio } from '../stagePaintProbe';

export interface RulersProps {
  unit: RulerUnit;
  /** Px de tela por px do documento (screenScale com a escala da unidade). */
  scale: number;
  /** Onde o zero fica, em px de tela a partir do canto de cima à esquerda da vista; null antes de medir. */
  origin: Point | null;
  /** A vista inteira com o lugar das barras de rolagem (a régua de cima passa por cima da barra vertical). */
  size: { w: number; h: number };
  /** As bordas da caixa arrastada (mover): colunas na de cima, linhas na da esquerda, em px de tela a partir do canto da vista. */
  lines: { x: readonly [number, number]; y: readonly [number, number] } | null;
  /** O aperto numa régua começa uma guia nova (de cima: horizontal; da esquerda: vertical). */
  onGuidePress: (direction: Guide['direction'], e: PointerEvent<HTMLElement>) => void;
}

/** O que as linhas da seleção arrastada deixam livres: sem a primeira e a última linha da régua (14 px). */
const LINE_FROM = 1;
const LINE_LENGTH = RULER_PX - 2;

/** Uma régua inteira: o fundo, a linha clara da borda de fora, as marcas presas à borda de dentro, os números e as linhas da seleção. */
function drawRuler(canvas: HTMLCanvasElement, vertical: boolean, props: RulersProps, length: number): void {
  const dpr = window.devicePixelRatio || 1;
  const w = vertical ? RULER_PX : length;
  const h = vertical ? length : RULER_PX;
  canvas.width = Math.max(1, Math.round(w * dpr));
  canvas.height = Math.max(1, Math.round(h * dpr));
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  // As cores das réguas são tokens do :root, lidos a cada desenho (o tema claro as troca ao vivo); um getComputedStyle por régua.
  const style = getComputedStyle(document.documentElement);
  ctx.fillStyle = uiColor('--ruler-bg', style);
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  // A linha clara da borda de fora: a primeira linha da régua de cima e a primeira coluna da da esquerda.
  ctx.fillStyle = uiColor('--ruler-edge', style);
  if (vertical) ctx.fillRect(0, 0, dpr, canvas.height);
  else ctx.fillRect(0, 0, canvas.width, dpr);
  const origin = props.origin;
  if (!origin) return;
  ctx.fillStyle = uiColor('--ruler-tick', style);
  ctx.font = `${Math.round(9 * dpr)}px Tahoma, "Segoe UI", sans-serif`;
  ctx.textBaseline = 'alphabetic';
  for (const t of rulerTicks(props.unit, props.scale, vertical ? origin[1] : origin[0], length)) {
    // A marca fica presa à borda de dentro: a base da régua de cima e a borda direita da da esquerda.
    if (vertical) ctx.fillRect((RULER_PX - t.height) * dpr, t.at * dpr, t.height * dpr, dpr);
    else ctx.fillRect(t.at * dpr, (RULER_PX - t.height) * dpr, dpr, t.height * dpr);
    if (t.label === null) continue;
    if (vertical) {
      // Girado, logo abaixo da marca.
      ctx.save();
      ctx.translate(4 * dpr, (t.at + 2) * dpr);
      ctx.rotate(Math.PI / 2);
      ctx.fillText(t.label, 0, 0);
      ctx.restore();
    } else ctx.fillText(t.label, (t.at + 2) * dpr, 10 * dpr);
  }
  // As bordas da caixa arrastada, na cor invertida do que está embaixo.
  const lines = props.lines ? (vertical ? props.lines.y : props.lines.x) : null;
  if (lines) {
    ctx.globalCompositeOperation = 'difference';
    ctx.fillStyle = '#ffffff'; // doc-color: o branco que a camada difference inverte; igual em qualquer tema
    for (const at of lines) {
      const c = Math.round(at);
      if (vertical) ctx.fillRect(LINE_FROM * dpr, c * dpr, LINE_LENGTH * dpr, dpr);
      else ctx.fillRect(c * dpr, LINE_FROM * dpr, dpr, LINE_LENGTH * dpr);
    }
    ctx.globalCompositeOperation = 'source-over';
  }
}

export function Rulers(props: RulersProps) {
  const top = useRef<HTMLCanvasElement>(null);
  const left = useRef<HTMLCanvasElement>(null);
  const corner = useRef<HTMLDivElement>(null);
  // O canvas não herda variável de CSS: ler o tema do contexto faz a régua renderizar de novo quando ele muda, e o efeito abaixo (sem lista de dependências) repinta lendo os tokens na hora.
  useContext(UiThemeContext);
  // A régua de cima tem a largura da vista inteira; a da esquerda, a altura da vista menos o canto.
  const topLength = props.size.w;
  const leftLength = Math.max(0, props.size.h);
  // O zoom da página (Interface scale) muda o devicePixelRatio sem mudar o tamanho em CSS: o hook refaz o render e as réguas se repintam nítidas.
  useDevicePixelRatio();
  useLayoutEffect(() => {
    if (top.current) drawRuler(top.current, false, props, topLength);
    if (left.current) drawRuler(left.current, true, props, leftLength);
  });
  return (
    <>
      <div ref={corner} className="ruler-corner" data-layout="rulers.corner" />
      <canvas
        ref={top}
        className="ruler ruler-top"
        data-layout="rulers.top"
        style={{ width: topLength, height: RULER_PX }}
        onPointerDown={(e) => e.button === 0 && props.onGuidePress('horizontal', e)}
      />
      <canvas
        ref={left}
        className="ruler ruler-left"
        data-layout="rulers.left"
        style={{ width: RULER_PX, height: leftLength }}
        onPointerDown={(e) => e.button === 0 && props.onGuidePress('vertical', e)}
      />
    </>
  );
}


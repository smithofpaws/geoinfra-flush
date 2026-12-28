import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { BrushOptions } from '../../core/brush';
import { ERASER_MODES, ERASER_TIPS, type EraserMode, type EraserOptions } from '../../core/eraser';
import { BRUSH_SIZES, type PencilMode } from '../../core/freehand';
import type { PaintChange } from '../../core/repaint';
import type { AdjustMode } from '../../core/smoothStraighten';
import {
  BRUSH_MODES,
  BRUSH_SHAPES,
  GAP_SIZES,
  OPTION_MENUS,
  PENCIL_MODES,
  flyoutShift,
  menuChoice,
  optionEnabled,
  optionPressed,
  toolOptions,
  type BrushMode,
  type GapSize,
  type OptionMenuId,
  type ToolOptionId,
  type ToolOptionInfo,
  type ToolOptionValues,
  type ActiveTransformMode,
} from '../../core/toolOptions';
import { FILL_ONLY_TOOLS, STROKE_ONLY_TOOLS, type ToolId, type ToolInfo } from '../../core/tools';
import { slotShows, toolInfo, toolsPanelRows, type ToolsPanelState } from '../../core/toolSlots';
import { Icon, TOOL_ICONS, brushShapeIcon } from '../icons';
import { pickerGradientChange } from '../../core/colorPanel';
import type { Gradient } from '../../core/gradient';
import type { Fill } from '../../core/shape';
import { ColorChip } from './SidePanels';
import { toolsColumnsFor } from '../../core/dockGeometry';

interface Props {
  /** A largura da coluna do Tools (28 de partida); com mais largura as seções fluem em colunas (toolsColumnsFor). */
  width?: number;
  /** Numa doca de cima ou de baixo as seções ficam lado a lado numa fileira só (Animator, Developer). */
  orientation?: 'vertical' | 'horizontal';
  activeTool: ToolId;
  /** `slot` = o lugar de onde veio o clique (botão ou item do menu dele); a tecla não passa por aqui. */
  onSelectTool: (id: ToolId, slot?: number) => void;
  /** Duplo clique no botão de uma ferramenta (o 1º clique já chamou onSelectTool). O App consulta TOOL_BUTTON_DOUBLE_CLICK. */
  onToolDoubleClick: (id: ToolId) => void;
  /** A tecla da ferramenta no conjunto escolhido em Edit > Keyboard Shortcuts (a dica "Nome (Tecla)" e o menu do lugar); undefined = sem tecla. */
  toolKey: (id: ToolId) => string | undefined;
  /** Os lugares, o que cada um mostra e o afundado (core/toolSlots.ts). */
  panel: ToolsPanelState;
  /** `null` = No color. */
  strokeColor: string | null;
  fillColor: string | null;
  /** O gradiente de cada caixa (a amostra com gradiente e a fileira do seletor). */
  strokeGradient?: Gradient;
  fillGradient?: Gradient;
  /** O id do bitmap da Library que preenche a barra: a caixa de preenchimento mostra a miniatura dele. */
  fillBitmap?: string;
  /** O traço da caixa é este bitmap (id do item). */
  strokeBitmap?: string;
  /** A hachura que preenche a barra: a caixa de preenchimento mostra o ladrilho. */
  fillHatch?: Fill;
  /** O alfa guardado na barra (0–255), que a faixa do seletor mostra mesmo com "sem cor". */
  strokeAlpha: number;
  fillAlpha: number;
  /** Escolher uma cor (ou "No color") numa das caixas: repinta a seleção e muda a barra (o `applyPaint` do App). */
  onPaint: (change: PaintChange) => void;
  onSwapColors: () => void;
  onBlackWhite: () => void;
  /** Estado de todos os botões e menus da área Options (os que ainda não funcionam vêm de INITIAL_TOOL_OPTION_VALUES). */
  optionValues: ToolOptionValues;
  /** Forma solta ou Drawing Object selecionado (selectionHasShape): habilita Smooth, Straighten, Distort e Envelope. */
  shapeSelected: boolean;
  /** O Distort e o Envelope das Options têm habilitação própria (distortEnvelopeEnabled). */
  distortEnabled: boolean;
  /** Há alguma seleção no palco: sem ela os quatro modos da Free Transform ficam desabilitados. */
  anySelected: boolean;
  /** Rotate and Skew, Scale e Distort: liga o modo, ou solta se já é o ligado (nextFreeTransformMode); guardado no App. */
  onFreeTransformMode: (mode: ActiveTransformMode) => void;
  /** Smooth e Straighten: um ajuste por clique na seleção (o `adjustSelection` do App). */
  onAdjustSelection: (mode: AdjustMode) => void;
  onPencilMode: (mode: PencilMode) => void;
  /** Brush Mode, Brush Size e Brush Shape escolhidos (guardados no App com o Smoothing do Properties). */
  onBrushOptions: (change: Partial<BrushOptions>) => void;
  onEraserOptions: (change: Partial<EraserOptions>) => void;
  /** Polygon Mode do Lasso (guardado no App: vale de novo ao voltar à ferramenta). */
  onLassoPolygon: (on: boolean) => void;
  /** Gap Size do Paint Bucket (guardado no App: vale de novo ao voltar à ferramenta). */
  onGapSize: (size: GapSize) => void;
  onZoomReduce: (reduce: boolean) => void;
  /** Modo Object Drawing (J): um estado só para todas as ferramentas que têm o botão; guardado no App. */
  onObjectDrawing: (on: boolean) => void;
  /** Lock Fill: liga e desliga; um estado só do programa para o Brush e o Paint Bucket, guardado no App. */
  onLockFill: () => void;
  /** Snap to Objects (o ímã): um estado só para todas as ferramentas que têm o botão, o mesmo de View > Snapping; guardado no App. */
  onSnapToObjects: (on: boolean) => void;
}

const PENCIL_MODE_ICONS: Record<PencilMode, ReactNode> = {
  straighten: Icon.straighten,
  smooth: Icon.smooth,
  ink: Icon.ink,
};

const BRUSH_MODE_ICONS: Record<BrushMode, ReactNode> = {
  normal: Icon.paintNormal,
  fills: Icon.paintFills,
  behind: Icon.paintBehind,
  selection: Icon.paintSelection,
  inside: Icon.paintInside,
};

const GAP_SIZE_ICONS: Record<GapSize, ReactNode> = {
  none: Icon.gapNone,
  small: Icon.gapSmall,
  medium: Icon.gapMedium,
  large: Icon.gapLarge,
};

const ERASER_MODE_ICONS: Record<EraserMode, ReactNode> = {
  normal: Icon.eraserNormal,
  fills: Icon.eraserFills,
  lines: Icon.eraserLines,
  selectedFills: Icon.eraserSelected,
  inside: Icon.eraserInside,
};

/** Desenho dos botões que não são de menu (o de menu mostra o desenho da escolha atual: `menuDrawing`). */
const BUTTON_ICONS: Record<Exclude<ToolOptionId, OptionMenuId>, ReactNode> = {
  snapToObjects: Icon.snap,
  smooth: Icon.smooth,
  straighten: Icon.straighten,
  rotateSkew: Icon.rotateSkew,
  scale: Icon.scale,
  distort: Icon.distort,
  envelope: Icon.envelope,
  globalTransform: Icon.globalTransform,
  magicWand: Icon.magicWand,
  magicWandSettings: Icon.magicWandSettings,
  polygonMode: Icon.polygonMode,
  objectDrawing: Icon.objectDrawing,
  lockFill: Icon.lockFill,
  faucet: Icon.faucet,
  enlarge: Icon.enlarge,
  reduce: Icon.reduce,
};

/** Maior lado da ponta desenhada no botão de menu (a lista mostra o tamanho todo). */
const BUTTON_TIP_LIMIT = 16;

/** Folga entre o fundo da lista de opções e a borda da janela quando ela precisa subir. */
const FLYOUT_MARGIN = 3;

/** A ponta desenhada do tamanho dela em pixels de tela (redonda ou quadrada); `limit` corta o lado (o botão é pequeno). */
const tipCell = (kind: 'round' | 'square', size: number, limit?: number) => {
  const side = limit === undefined ? size : Math.min(size, limit);
  return (
    <span className="brush-size-cell">
      <span className={kind === 'round' ? 'brush-size-dot' : 'eraser-tip-square'} style={{ width: side, height: side }} />
    </span>
  );
};

/** O desenho do item `index` de um menu (sem o texto). No botão (`limit`), a ponta é cortada em BUTTON_TIP_LIMIT. */
function menuDrawing(menu: OptionMenuId, index: number, limit?: number): ReactNode {
  switch (menu) {
    case 'pencilMode': return PENCIL_MODE_ICONS[PENCIL_MODES[index]!.mode];
    case 'brushMode': return BRUSH_MODE_ICONS[BRUSH_MODES[index]!.mode];
    case 'brushSize': return tipCell('round', BRUSH_SIZES[index]!, limit);
    case 'brushShape': return brushShapeIcon(BRUSH_SHAPES[index]!);
    case 'gapSize': return GAP_SIZE_ICONS[GAP_SIZES[index]!.size];
    case 'eraserMode': return ERASER_MODE_ICONS[ERASER_MODES[index]!.mode];
    case 'eraserShape': {
      const tip = ERASER_TIPS[index]!;
      return tipCell(tip.kind, tip.size, limit);
    }
  }
}

const HOLD_MS = 350;

function tooltip(tool: ToolInfo, key: string | undefined) {
  const base = key ? `${tool.label} (${key})` : tool.label;
  return tool.inScope ? base : `${base} — fora do escopo do MVP`;
}

/** Painel Tools: uma coluna de botões, cores e as opções da ferramenta ativa (a tabela de toolOptions.ts). */
export function ToolsPanel(props: Props) {
  const [flyout, setFlyout] = useState<number | null>(null);
  /** Onde o menu do lugar aberto fica na janela: ele é desenhado no body (o `overflow: hidden` do Tools o cortaria no dock estreito). */
  const [flyoutAt, setFlyoutAt] = useState<{ right: number; top: number } | null>(null);
  const holdTimer = useRef<number | undefined>(undefined);
  /** Lista aberta na área de opções e o `.tool-slot` dela (o que um aperto fora dele fecha). */
  const [optionMenu, setOptionMenu] = useState<OptionMenuId | null>(null);
  const menuSlot = useRef<HTMLDivElement>(null);
  const menuList = useRef<HTMLDivElement>(null);
  const columns = toolsColumnsFor(props.width ?? 28);
  const v = props.optionValues;

  // A lista abre com o 1º item na altura do botão (como no original); se o fundo passa da janela (Brush Shape e Eraser Shape, nos
  // botões de baixo), sobe o mínimo para caber. Mede antes de pintar, então nunca aparece fora do lugar.
  useLayoutEffect(() => {
    const list = menuList.current;
    if (optionMenu === null || !list) return;
    const { top, height } = list.getBoundingClientRect();
    const shift = flyoutShift(top, height, window.innerHeight, FLYOUT_MARGIN);
    if (shift > 0) list.style.top = `${-shift}px`;
  }, [optionMenu]);

  // O aperto fora do botão e da lista fecha (o segundo clique no botão fecha pelo próprio onClick, que alterna).
  useEffect(() => {
    if (optionMenu === null) return;
    const close = (e: MouseEvent) => {
      if (!menuSlot.current?.contains(e.target as Node)) setOptionMenu(null);
    };
    window.addEventListener('mousedown', close, true);
    return () => window.removeEventListener('mousedown', close, true);
  }, [optionMenu]);
  // Trocar de ferramenta fecha a lista (como o original: o Eraser Mode aberto e a tecla B).
  useEffect(() => setOptionMenu(null), [props.activeTool]);

  useEffect(() => {
    if (flyout === null) return;
    const close = () => setFlyout(null);
    window.addEventListener('mouseup', close);
    return () => window.removeEventListener('mouseup', close);
  }, [flyout]);

  // Só a ligação: o que já funciona. Botão sem entrada em `click` e item de menu sem entrada em `choose` são os inertes (o
  // funcionamento vem nos de cada ferramenta).
  const click: Partial<Record<ToolOptionId, () => void>> = {
    snapToObjects: () => props.onSnapToObjects(!v.snapToObjects),
    objectDrawing: () => props.onObjectDrawing(!v.objectDrawing),
    lockFill: () => props.onLockFill(),
    polygonMode: () => props.onLassoPolygon(!v.polygonMode),
    faucet: () => props.onEraserOptions({ faucet: !v.faucet }),
    enlarge: () => props.onZoomReduce(false),
    reduce: () => props.onZoomReduce(true),
    smooth: () => props.onAdjustSelection('smooth'),
    straighten: () => props.onAdjustSelection('straighten'),
    rotateSkew: () => props.onFreeTransformMode('rotateSkew'),
    scale: () => props.onFreeTransformMode('scale'),
    distort: () => props.onFreeTransformMode('distort'),
    envelope: () => props.onFreeTransformMode('envelope'),
  };
  const choose: Partial<Record<OptionMenuId, (index: number) => void>> = {
    pencilMode: (i) => props.onPencilMode(PENCIL_MODES[i]!.mode),
    brushMode: (i) => props.onBrushOptions({ mode: BRUSH_MODES[i]!.mode }),
    brushSize: (i) => props.onBrushOptions({ size: BRUSH_SIZES[i]! }),
    brushShape: (i) => props.onBrushOptions({ shape: BRUSH_SHAPES[i]! }),
    gapSize: (i) => props.onGapSize(GAP_SIZES[i]!.size),
    eraserMode: (i) => props.onEraserOptions({ mode: ERASER_MODES[i]!.mode }),
    eraserShape: (i) => props.onEraserOptions({ tip: ERASER_TIPS[i]! }),
  };

  const optionMenuView = (info: ToolOptionInfo, menu: OptionMenuId) => {
    const open = optionMenu === menu;
    const current = menuChoice(menu, v);
    const items = OPTION_MENUS[menu];
    return (
      <div key={info.id} className="tool-slot" ref={open ? menuSlot : undefined}>
        <button
          className="tool-button"
          data-option={info.id}
          title={info.tooltip}
          onClick={() => setOptionMenu((m) => (m === menu ? null : menu))}
        >
          {current >= 0 && menuDrawing(menu, current, BUTTON_TIP_LIMIT)}
          <span className="group-marker">{Icon.groupMarker}</span>
        </button>
        {open && (
          <div ref={menuList} className={`tool-flyout${items.every((item) => item.label === null) ? ' compact' : ''}`}>
            {items.map((item, i) => (
              <button
                key={item.key}
                className="tool-flyout-item"
                data-item={item.key}
                onMouseUp={() => {
                  choose[menu]?.(i);
                  setOptionMenu(null);
                }}
              >
                <span className="flyout-check">{i === current ? Icon.flyoutMark : null}</span>
                {menuDrawing(menu, i)}
                {item.label !== null && <span>{item.label}</span>}
              </button>
            ))}
          </div>
        )}
      </div>
    );
  };

  return (
    <aside className={`panel tools-panel${props.orientation === 'horizontal' ? ' tools-horizontal' : ''}`} data-layout="tools.group">
      {columns > 1 ? <div className="tools-tab" data-layout="tools.tabstrip">TOOLS</div> : <div className="panel-grip" data-layout="tools.tabstrip" />}
      <div className={`tools-palette${columns > 1 ? ' multi' : ''}`} style={columns > 1 ? { width: (props.width ?? 28) - 4 } : undefined} data-layout="tools.palette">
      {toolsPanelRows(props.panel.slots).map((row) => {
        if (row.kind === 'separator') return <div key={`sep${row.n}`} className="tools-separator" data-layout={`tools.sep${row.n}`} />;
        const i = row.slot;
        const group = row.tools;
        const first = group[0]!;
        const shown = toolInfo(slotShows(props.panel, i));
        const active = props.panel.active === i;
        return (
          <div key={`slot${i}`} className="tool-slot" data-slot={i}>
            <button
              className={`tool-button${active ? ' active' : ''}${shown.inScope ? '' : ' out-of-scope'}`}
              data-layout={`tools.${first === 'rotate3d' ? 'rotation3d' : first}`}
              data-tool={shown.id}
              aria-pressed={active}
              title={tooltip(shown, props.toolKey(shown.id))}
              onMouseDown={(e) => {
                if (group.length === 1) return;
                const box = e.currentTarget.getBoundingClientRect();
                holdTimer.current = window.setTimeout(() => {
                  setFlyoutAt({ right: window.innerWidth - box.left + 2, top: box.top });
                  setFlyout(i);
                }, HOLD_MS);
              }}
              onMouseUp={() => {
                window.clearTimeout(holdTimer.current);
                if (flyout === null) props.onSelectTool(shown.id, i);
              }}
              onMouseLeave={() => window.clearTimeout(holdTimer.current)}
              onDoubleClick={() => props.onToolDoubleClick(shown.id)}
            >
              {TOOL_ICONS[shown.id]}
              {group.length > 1 && <span className="group-marker">{Icon.groupMarker}</span>}
            </button>
            {flyout === i && flyoutAt && createPortal(
              <div className="tool-flyout slot-flyout" style={{ right: flyoutAt.right, top: flyoutAt.top }}>
                {group.map((id) => {
                  const tool = toolInfo(id);
                  return (
                    <button
                      key={id}
                      className={`tool-flyout-item${id === shown.id ? ' current' : ''}`}
                      onMouseUp={() => props.onSelectTool(id, i)}
                    >
                      <span className="flyout-check">{id === shown.id ? Icon.flyoutMark : null}</span>
                      {TOOL_ICONS[id]}
                      <span>{tool.label}</span>
                      <span className="menu-shortcut">{props.toolKey(id) ? `(${props.toolKey(id)})` : ''}</span>
                    </button>
                  );
                })}
              </div>,
              document.body,
            )}
          </div>
        );
      })}

      <div className="tools-separator wide" data-layout="tools.sep4" />
      <ColorChip
        layoutIcon="tools.strokeIcon" layoutSwatch="tools.strokeColor"
        className="color-well" target="stroke" title="Stroke color" color={props.strokeColor} alpha={props.strokeAlpha} noColorEnabled={!STROKE_ONLY_TOOLS.has(props.activeTool)}
        gradient={props.strokeGradient} bitmap={props.strokeBitmap} onPickGradient={(g) => props.onPaint(pickerGradientChange('stroke', g))}
        onPick={(hex) => props.onPaint(hex === null ? { kind: 'noStroke' } : { kind: 'strokeColor', color: hex })}
      >
        {Icon.strokeColor12}
      </ColorChip>
      <ColorChip
        layoutIcon="tools.fillIcon" layoutSwatch="tools.fillColor"
        className="color-well" target="fill" title="Fill color" color={props.fillColor} alpha={props.fillAlpha} noColorEnabled={!FILL_ONLY_TOOLS.has(props.activeTool)}
        gradient={props.fillGradient} bitmap={props.fillBitmap} hatch={props.fillHatch} onPickGradient={(g) => props.onPaint(pickerGradientChange('fill', g))}
        onPick={(hex) => props.onPaint(hex === null ? { kind: 'noFill' } : { kind: 'fillColor', color: hex })}
      >
        {Icon.fillColor12}
      </ColorChip>
      <button className="mini-button" data-layout="tools.blackWhite" title="Black and white" onClick={props.onBlackWhite}>{Icon.blackWhite12}</button>
      <button className="mini-button" data-layout="tools.swapColors" title="Swap colors" onClick={props.onSwapColors}>{Icon.swap12}</button>

      <div className="tools-separator wide" data-layout="tools.sep5" />
      <div className="tool-options">
        {toolOptions(props.activeTool).map((info) => {
          if (info.menu) return optionMenuView(info, info.menu);
          return (
            <button
              key={info.id}
              className={`tool-button${optionPressed(info.id, v) ? ' toggled' : ''}`}
              data-option={info.id}
              data-layout={`tools.${info.id === 'snapToObjects' ? 'snap' : info.id}`}
              title={info.tooltip}
              disabled={!optionEnabled(info.id, props.shapeSelected, props.anySelected, props.distortEnabled)}
              onClick={click[info.id]}
            >
              {BUTTON_ICONS[info.id as Exclude<ToolOptionId, OptionMenuId>]}
            </button>
          );
        })}
      </div>
      </div>
    </aside>
  );
}

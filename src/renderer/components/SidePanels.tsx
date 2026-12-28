import { Fragment, createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { DEFAULT_BRUSH_OPTIONS, parseSmoothing } from '../../core/brush';
import { OVAL_OPTIONS_TOOLS, type OvalOptions } from '../../core/ovalOptions';
import { RECTANGLE_OPTIONS_TOOLS, type RectangleOptions } from '../../core/rectangleOptions';
import { OvalOptionsSection } from './OvalOptionsSection';
import { RectangleOptionsSection } from './RectangleOptionsSection';
import { ALPHA_RANGE_MESSAGE, acceptsAlphaText, alphaFieldText, alphaFromField, alphaOf, opaqueColor, parseColor, parseHex, toHex, withAlpha, withChannel } from '../../core/color';
import { rulerUnitOf, type Doc, type FrameLabelType, type RulerUnit, type SymbolType } from '../../core/document';
import { videoInfoText } from '../../core/embeddedVideo';
import { formatPropertiesFps, formatRulerValue, formatSizeLine, parseRulerValue } from '../../core/documentProperties';
import type { PropertiesSection } from '../../core/documentPrefs';
import { FrameRateHotText } from './FrameRateHotText';
import type { LabelEdit, LabelField } from '../../core/frameClipboard';
import type { SoundEdit, SoundField } from '../../core/frameSound';
import { SoundSection } from './SoundSection';
import type { SoundEffect } from '../../core/document';
import type { TweenEdit, TweenField } from '../../core/tweenFrames';
import { TweenSection } from './TweenSection';
import type { ScreenPropertiesView } from '../../core/screens';
import { ScreenNameInput } from './ScreenNameInput';
import { propertiesPanel, type PaintSummary, type PropertiesTarget, type StrokeSummary } from '../../core/drawingObject';
import type { Box, Point } from '../../core/geometry';
import { formatPropertyValue, parsePropertyValue, propertyEditText } from '../../core/group';
import type { SizeAxis } from '../../core/groupTransform';
import { DEFAULT_PENCIL_OPTIONS, pencilSmoothingEnabled, type PencilOptions } from '../../core/pencil';
import { ROUGH_DEFAULTS } from '../../core/roughParams';
import { DEFAULT_STROKE_SETTINGS, STROKE_THICKNESS_LIMITS, clampThickness, colorChangeFor, miterFieldText, shownThickness, styleListChange, toolbarStrokeSummary, toolbarStyle, type MiterFieldGesture, type PaintChange, type PaintTarget, type ToolbarPaint } from '../../core/repaint';
import { STROKE_SCALE_LIST, STROKE_STYLE_LIST, strokeStyleControls } from '../../core/strokeStyle';
import { HAIRLINE_THICKNESS, lineShape, type StrokeScale, type StrokeStyleItem } from '../../core/shape';
import { drawStrokes } from '../drawShape';
import { COLOR_MENU_COMMANDS, colorMenuMarks, gradientEditChange, hatchCellFill, hatchListShown, hatchTypeOption, mixerColorOf, mixerFieldsShown, paintTypeOf, pickerGradientChange, typeChange, type BitmapChoice, type ColorMode, type HatchChoice, type PaintType } from '../../core/colorPanel';
import { sameHatchSource } from '../../core/shape';
import { hatchSourceKey } from '../../core/hatch';
import { BitmapThumb } from './BitmapThumb';
import { HatchThumb } from './HatchThumb';
import { colorFieldChange, colorFieldValue, liveHsbNumbers, type ColorField } from '../../core/colorSlider';
import { acceptsHsbText, hsbFieldCommit, hsbFieldText, syncHsbPanel, type HsbChannel, type HsbPanel } from '../../core/hsb';
import { ColorFieldSlider } from './ColorFieldSlider';
import { setStopColor, withLinearRGB, withOverflow, type Gradient, type GradientOverflow } from '../../core/gradient';
import type { CapType, Fill, JoinType } from '../../core/shape';
import type { SwatchRef } from '../../core/swatches';
import { swatchesPanes } from '../../core/swatchesLayout';
import { CURSOR_EYEDROPPER, CURSOR_SCISSORS } from '../cursors';
import type { SwatchesActions } from '../swatchesActions';
import { gradientCss } from '../gradientCss';
import { GradientEditor } from './GradientEditor';
import { ALL_TOOLS, FILL_ONLY_TOOLS, STROKE_ONLY_TOOLS, type ToolId } from '../../core/tools';
import { TOOL_ICONS } from '../icons';
import { BrandLogo, Icon } from '../icons';
import type { AlignCommand } from '../../core/align';
import { ColorEffectSection } from './ColorEffectSection';
import { DisplaySection } from './DisplaySection';
import { FiltersSection, type FiltersSectionProps } from './FiltersSection';
import type { BlendMode } from '../../core/blend';
import type { DisplayView, Filter } from '../../core/filters';
import type { ColorEffectChange, ColorEffectView } from '../../core/colorEffect';
import { INSTANCE_SECTIONS, instancesSections, SYMBOL_TYPES, SYMBOL_TYPE_LABELS, type InstanceSection } from '../../core/symbol';
import { parseFirstFrame, type InstanceChange, type LoopingView } from '../../core/instanceProps';
import { LOOP_OPTIONS } from '../../core/looping';
import type { ButtonTracking, LoopMode } from '../../core/document';
import { PANEL_MENUS, type MenuEntry } from '../menus';
import { PanelBody } from './PanelBody';
import { TextProperties, type FontListProps } from './TextProperties';
import type { FontFamilyEntry } from '../../core/text/fontMenus';
import type { TextPanelView } from '../../core/text/textPanel';
import type { TextChange } from '../../core/text/textProps';
import { ColorPicker } from './ColorPicker';
import { ColorSpectrum, type SpectrumLive } from './ColorSpectrum';
import { positionsFromColor, spectrumColor, spectrumGestureColor, spectrumPanelKey, syncSpectrumPanel, type SpectrumPanel } from '../../core/colorSpectrum';
import { SYMBOL_ICONS } from './LibraryPanel';
import { TransformPanel } from './TransformPanel';
import type { TransformPanelActions } from '../transformPanelActions';
import { InfoPanel } from './InfoPanel';
import type { InfoPanelActions } from '../infoPanelActions';
import { PUBLISH_BODY_HEIGHT, playerLabel, type PublishRow, publishSectionLayout, publishSettingsOf, scriptLabel } from '../../core/publish';
import { UnavailableContext } from '../unavailableContext';
import { UiThemeContext } from '../themeActions';
import { RubySlider } from './RubySlider';

export type ColorTarget = PaintTarget;

/** A lista do menu do painel: Esc, clique fora ou escolher um item a fecham. */
export function PanelMenu(props: {
  entries: readonly MenuEntry[];
  checked?: ReadonlySet<string>;
  /** Marca a linha pela posição em `entries` (lista com rótulos que podem repetir, como a de documentos da Library). */
  checkedIndex?: number;
  /** `index` é a posição em `entries`: distingue duas linhas com o mesmo rótulo. */
  onPick: (label: string, index: number) => void;
  onClose: () => void;
  at?: { x: number; y: number };
  /** O menu sai do grupo e vai para o body (o grupo corta o que passa da altura dele e o .panel-host fica por cima); `at` é então o canto de cima à direita do menu. */
  portal?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // O onClose chega novo a cada render e os ouvintes ficam registrados uma vez só: o Esc também chega ao App, que muda o estado e faz o React
  // re-renderizar entre um ouvinte e outro; se o efeito dependesse do onClose, o ouvinte do menu seria trocado no meio do evento e perderia o Esc.
  const onCloseRef = useRef(props.onClose);
  onCloseRef.current = props.onClose;
  useEffect(() => {
    const onClose = () => onCloseRef.current();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      onClose();
    };
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node) && !(e.target as HTMLElement).closest('.panel-menu')) onClose();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onDown);
    };
  }, []);
  // Menu no ponto do clique: se não couber na janela, recua para dentro dela (direita e embaixo).
  const [pos, setPos] = useState(props.at);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!props.at || !el) return;
    const r = el.getBoundingClientRect();
    const left = props.portal ? props.at.x - r.width : props.at.x;
    const x = Math.max(0, Math.min(left, window.innerWidth - r.width - 2));
    const y = Math.max(0, Math.min(props.at.y, window.innerHeight - r.height - 2));
    setPos({ x, y });
  }, [props.at, props.portal]);
  // Um item com `submenu` (o View do History) abre a lista ao lado, com o mouse em cima ou com o clique; os itens dela são escolhidos como os de cima.
  const [openSub, setOpenSub] = useState<number | null>(null);
  const item = (entry: Exclude<MenuEntry, 'separator'>, i: number, onPick: (label: string, index: number) => void) => (
    <button role="menuitem" className={props.checked?.has(entry.label) || props.checkedIndex === i ? 'checked' : undefined} disabled={entry.disabled} onClick={() => onPick(entry.label, i)}>
      {entry.label}
    </button>
  );
  const menu = (
    <div ref={ref} className="library-menu" role="menu" style={pos ? { position: 'fixed', left: pos.x, top: pos.y } : { right: 0, top: 22 }}>
      {props.entries.map((entry, i) => {
        if (entry === 'separator') return <hr key={i} />;
        if (!Array.isArray(entry.submenu)) return <Fragment key={i}>{item(entry, i, props.onPick)}</Fragment>;
        const sub = entry.submenu;
        return (
          <div key={i} className="library-menu-sub" onMouseEnter={() => setOpenSub(i)} onMouseLeave={() => setOpenSub((o) => (o === i ? null : o))}>
            <button role="menuitem" aria-haspopup="menu" className="has-sub" disabled={entry.disabled} onClick={() => setOpenSub(i)}>
              {entry.label}
            </button>
            {openSub === i && (
              <div className="library-menu" role="menu">
                {sub.map((subEntry, k) => (subEntry === 'separator' ? <hr key={k} /> : <Fragment key={k}>{item(subEntry, -1, props.onPick)}</Fragment>))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
  return props.portal ? createPortal(menu, document.body) : menu;
}

/** Amostra de cor; `null` é "No color" e `mixed` ("---") é mais de uma cor na seleção. */
export function Swatch({ color, mixed, gradient, bitmap, hatch, layout }: { color: string | null; mixed?: boolean; gradient?: Gradient; bitmap?: string; hatch?: Fill; layout?: string }) {
  if (mixed) return <span className="chip mixed" data-layout={layout}>---</span>;
  // A hachura: o ladrilho repetido, sobre a grade de alfa (o fundo entre as linhas é transparente).
  if (hatch) return <span className="chip hatch" data-layout={layout}><HatchThumb fill={hatch} mode="fill" /></span>;
  // O bitmap: a miniatura dele estica na caixa, sobre o fundo de alfa.
  if (bitmap) return <span className="chip bitmap" data-layout={layout}><BitmapThumb mediaId={bitmap} mode="fill" /></span>;
  // O gradiente vai em --chip-paint (CSS), por cima da grade de alfa.
  if (gradient) return <span className="chip gradient" data-layout={layout} style={{ '--chip-paint': gradientCss(gradient) } as CSSProperties} />;
  // A cor (com alfa) vai em --chip-color e aparece por cima da grade (styles.css); alfa 0 deixa só a grade, que não é o "sem cor" riscado.
  return <span className={`chip${color === null ? ' no-color' : ''}`} data-layout={layout} style={color === null ? undefined : ({ '--chip-color': color } as CSSProperties)} />;
}

/** Começa e termina um gesto contínuo (o arraste do slider, a digitação num campo): o gesto todo vale um passo de Desfazer só. */
export type PaintGesture = (phase: 'begin' | 'end') => void;

/**
 * Caixa de cor que abre o seletor (ColorPicker): as do Properties e as do Tools. `color`: null = "No color", 'mixed' = "---". `inert`: a
 * seleção não tem esse atributo, e a caixa só mostra a dica (o original não abre o seletor nem cria o traço ou o preenchimento).
 */
export function ColorChip(props: {
  color: string | null | 'mixed';
  title: string;
  target: ColorTarget;
  className: string;
  inert?: boolean;
  /** O botão "No color" do seletor; false quando a ferramenta ativa pinta com esta cor. */
  noColorEnabled?: boolean;
  /** O alfa que a faixa de cima do seletor mostra (0–255): o da cor da caixa, ou o guardado na barra com "sem cor"; 255 com "---". */
  alpha: number;
  onPick: (hex: string | null) => void;
  /** A caixa está em gradiente (a amostra e o seletor sem o número Alpha). */
  gradient?: Gradient;
  /** A caixa está em bitmap: o id do item da Library, que a amostra mostra. */
  bitmap?: string;
  /** A caixa está em hachura: a pintura, que a amostra mostra ladrilhada. */
  hatch?: Fill;
  /** O clique numa amostra da fileira de gradientes do seletor; ausente = o seletor sem a fileira. */
  onPickGradient?: (gradient: Gradient) => void;
  /** O ícone que vem antes da amostra (as caixas do Tools têm o ícone dentro). */
  children?: ReactNode;
  /** Ids de `data-layout` do ícone e da amostra (as caixas do Tools). */
  layoutIcon?: string;
  layoutSwatch?: string;
}) {
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  // O clique na própria caixa com o seletor aberto o fecha: o aperto já o fechou "fora", e o clique logo depois não o reabre.
  const closedAt = useRef(0);
  // A janela de cores do sistema responde depois que o seletor fechou: o onPick chamado é sempre o mais novo (não o do clique).
  const pickRef = useRef(props.onPick);
  pickRef.current = props.onPick;
  const swatch = <Swatch color={props.color === 'mixed' ? null : props.color} mixed={props.color === 'mixed'} gradient={props.gradient} bitmap={props.bitmap} hatch={props.hatch} layout={props.layoutSwatch} />;
  const icon = props.children && <span className="chip-icon" data-layout={props.layoutIcon}>{props.children}</span>;
  if (props.inert) {
    return (
      <span className={`${props.className} inert`} data-target={props.target} title={props.title}>
        {icon}
        {swatch}
      </span>
    );
  }
  return (
    <>
      <button
        ref={button}
        className={props.className}
        data-target={props.target}
        title={props.title}
        onClick={() => {
          if (performance.now() - closedAt.current < 250) return;
          setAnchor(button.current!.getBoundingClientRect());
        }}
      >
        {icon}
        {swatch}
      </button>
      {anchor && (
        <ColorPicker
          anchor={anchor}
          current={props.color === 'mixed' ? null : props.color}
          noColorEnabled={props.noColorEnabled ?? true}
          alpha={props.alpha}
          gradient={props.gradient}
          onPickGradient={
            props.onPickGradient &&
            ((g) => {
              setAnchor(null);
              props.onPickGradient!(g);
            })
          }
          onPick={(hex) => {
            setAnchor(null);
            pickRef.current(hex);
          }}
          onClose={() => {
            closedAt.current = performance.now();
            setAnchor(null);
          }}
        />
      )}
    </>
  );
}

interface ColorProps {
  /** A pintura que o Color mostra em cada caixa (cor ou gradiente; null = "sem cor"). */
  strokePaint: Fill | null;
  fillPaint: Fill | null;
  /** A barra: a cor sólida guardada do preenchimento e o último gradiente (a lista Type do Color). */
  toolbar: ToolbarPaint;
  target: ColorTarget;
  onTargetChange: (t: ColorTarget) => void;
  /** Toda mudança de cor passa por aqui (a barra e a seleção, como no Properties e no Tools). */
  onPaint: (change: PaintChange) => void;
  /** O fim de um gesto do espectro ou da barra (a cor no alvo do Color); o App grava a linha mesmo sem mudança (spectrumRecordsUnchanged). */
  onSpectrumCommit: (change: PaintChange) => void;
  onPaintGesture: PaintGesture;
  onSwapColors: () => void;
  onBlackWhite: () => void;
  /** Desabilitado quando a ferramenta ativa pinta com a cor escolhida no painel. */
  noColorEnabled: boolean;
  /** "No color" do seletor de cada caixa do Color (a ferramenta ativa pode recusá-lo). */
  noColorStroke: boolean;
  noColorFill: boolean;
  /** Um campo do Color recusou o texto (Alpha, H, S ou B): o App abre o aviso com `message`. */
  onFieldInvalid: (message: string) => void;
  /** O modo do painel (RGB ou HSB, preferência do programa) e a troca pelo menu. */
  colorMode: ColorMode;
  onColorMode: (mode: ColorMode) => void;
  /** A lista do Swatches, a selecionada, a divisória e o menu do painel. */
  swatches: SwatchesActions;
  /** Os bitmaps da Library na ordem da lista do Type Bitmap (colorBitmapList). */
  bitmaps: readonly BitmapChoice[];
  /** A célula marcada da lista (markedBitmapCell); undefined = nenhuma. */
  bitmapCell?: string;
  /** Type > Bitmap: o App escolhe o bitmap (o lembrado ou o primeiro) ou, com a Library sem bitmaps, abre o Import. */
  onBitmapType: () => void;
  /** Um clique numa célula da lista: o preenchimento com aquele bitmap. */
  onBitmapCell: (bitmap: BitmapChoice) => void;
  /** O botão Import...: o Import to Library; o primeiro importado fica escolhido. */
  onImportBitmap: () => void;
  /** As hachuras da lista do Type Hatch (colorHatchList): as prontas e os símbolos Hatch da Library. */
  hatches: readonly HatchChoice[];
  /** As opções do Flush estão ligadas: sem elas o Hatch não é escolha (a lista Type o mostra só como valor, e a lista de hachuras some). */
  hatchOn: boolean;
  /** Type > Hatch: o App escolhe a última hachura (ou Diagonal) para o preenchimento. */
  onHatchType: () => void;
  /** Um clique numa célula da lista de hachuras: o preenchimento com aquela hachura. */
  onHatchCell: (hatch: HatchChoice) => void;
}

function ColorMixer(p: ColorProps) {
  const paint = p.target === 'stroke' ? p.strokePaint : p.fillPaint;
  const gradient = paint?.gradient;
  // Com Bitmap o painel troca os campos de cor, o seletor e a prévia pelo botão Import... e pela lista de bitmaps da Library.
  const bitmap = paint?.bitmap?.mediaId;
  // Com Hatch a lista de hachuras fica no pé do painel; os campos de cor só valem para a pronta (as linhas dela), não para a hachura de símbolo.
  const hatchList = hatchListShown(paint, p.hatchOn);
  const hatchOption = hatchTypeOption(p.target, p.hatchOn, paint);
  const fieldsShown = mixerFieldsShown(paint);
  // O ponteiro selecionado: 0 ao entrar num gradiente, preso ao número de ponteiros quando o mostrado muda.
  const [stopIndex, setStopIndex] = useState(0);
  // Entrar num gradiente (o mostrado era cor sólida ou "sem cor") volta ao ponteiro 0, como o replay dos roteiros grad-* (estado derivado do React).
  const [showedGradient, setShowedGradient] = useState(!!gradient);
  if (showedGradient !== !!gradient) {
    setShowedGradient(!!gradient);
    if (gradient) setStopIndex(0);
  }
  const stop = gradient ? Math.min(stopIndex, gradient.stops.length - 1) : 0;
  // Com gradiente, R, G, B, Alpha e hex mostram e editam o ponteiro selecionado.
  const current = gradient ? gradient.stops[stop]!.color : mixerColorOf(paint);
  const paintColor = (color: string): PaintChange => (gradient ? gradientEditChange(p.target, setStopColor(gradient, stop, color), 'stopColor') : colorChangeFor(p.target, color));
  // As posições do espectro são estado do painel, derivado da cor mostrada (cor de fora, troca de caixa ou de ponteiro as refaz).
  const [panel, setPanel] = useState<SpectrumPanel | null>(null);
  const spectrum = syncSpectrumPanel(panel, spectrumPanelKey(p.target, gradient ? stop : null, current ?? '#ffffff'), current ?? '#ffffff'); // doc-color: cor de reserva do Color
  if (spectrum !== panel) setPanel(spectrum);
  // O gesto ao vivo: campos, hex, caixa do Color e prévia mostram a cor nova; a barra, o Tools e a seleção só mudam ao soltar.
  const [live, setLive] = useState<SpectrumLive | null>(null);
  // H, S e B do modo HSB são estado do painel, derivado da cor mostrada como o espectro (cor de fora os refaz; o número digitado fica).
  const [hsbPanel, setHsbPanel] = useState<HsbPanel | null>(null);
  const panelKey = (color: string) => spectrumPanelKey(p.target, gradient ? stop : null, color);
  const hsb = syncHsbPanel(hsbPanel, panelKey(current ?? '#ffffff'), current ?? '#ffffff'); // doc-color: cor de reserva do Color
  if (hsb !== hsbPanel) setHsbPanel(hsb);
  // A seta aberta (o campo e o valor ao vivo): como o espectro, só o painel muda até soltar.
  const [slider, setSlider] = useState<{ field: ColorField; value: number } | null>(null);
  const spectrumLiveColor = live && current !== null ? spectrumGestureColor(live.positions, current) : null;
  const gestureColor = current !== null && slider ? colorFieldChange(slider.field, slider.value, current, hsb.numbers).color : spectrumLiveColor;
  const shownHsb = liveHsbNumbers(hsb.numbers, slider, spectrumLiveColor);
  const liveGradient = gradient && gestureColor ? setStopColor(gradient, stop, gestureColor) : gradient;
  const hex = gestureColor ?? current ?? '#ffffff'; // doc-color: cor de reserva do Color
  const rgb = parseColor(hex)!;
  const [hexDraft, setHexDraft] = useState<string | null>(null);
  // Enter aplica na hora e depois tira o foco, que dispara o blur com o mesmo rascunho: só o primeiro aplica (como o `finish` do PositionValue);
  // digitar de novo libera.
  const hexApplied = useRef(false);
  const applyHex = () => {
    if (hexApplied.current) return;
    hexApplied.current = true;
    const parsed = hexDraft === null ? undefined : parseHex(hexDraft);
    setHexDraft(null);
    // O hex digitado não tem alfa: leva a cor a 100%.
    if (parsed && current !== null) p.onPaint(paintColor(toHex(parsed)));
  };
  // O campo Alpha: o texto digitado até o Enter (ou o blur); só entram algarismos, "-" e "%". Fora de 0–100 abre o aviso e volta ao valor de antes.
  const [alphaDraft, setAlphaDraft] = useState<string | null>(null);
  const alphaApplied = useRef(false);
  const applyAlpha = () => {
    if (alphaApplied.current) return;
    alphaApplied.current = true;
    const text = alphaDraft;
    setAlphaDraft(null);
    if (text === null || current === null) return;
    const byte = alphaFromField(text);
    if (byte === null) p.onFieldInvalid(ALPHA_RANGE_MESSAGE);
    else p.onPaint(paintColor(withAlpha(current, byte)));
  };
  // Os campos H, S e B: o texto digitado até o Enter (ou o blur); o que entra e o que vale está em core/hsb.ts. Cada Enter é um passo, como o Alpha.
  const [hsbDraft, setHsbDraft] = useState<{ channel: HsbChannel; text: string } | null>(null);
  const hsbApplied = useRef(false);
  const applyHsb = (channel: HsbChannel) => {
    if (hsbApplied.current) return;
    hsbApplied.current = true;
    const draft = hsbDraft && hsbDraft.channel === channel ? hsbDraft.text : null;
    setHsbDraft(null);
    if (current === null) return;
    const r = hsbFieldCommit(hsb.numbers, channel, draft, current);
    if (r.kind === 'invalid') p.onFieldInvalid(r.message);
    else if (r.kind === 'color') {
      // Os números digitados ficam nos campos: a chave nova da cor vai antes da repintura.
      setHsbPanel({ key: panelKey(r.color), numbers: r.numbers });
      p.onPaint(paintColor(r.color));
    }
  };
  /** A seta de um campo: ao vivo só o painel; ao soltar uma repintura só (uma linha por gesto que mudou). */
  const arrow = (field: ColorField, layout: string) => (
    <ColorFieldSlider
      field={field}
      value={colorFieldValue(field, current ?? '#ffffff', hsb.numbers)} // doc-color: cor de reserva do Color
      layout={layout}
      onLive={(value) => setSlider({ field, value })}
      onCommit={(value) => {
        setSlider(null);
        if (current === null) return;
        const r = colorFieldChange(field, value, current, hsb.numbers);
        if (r.hsb) setHsbPanel({ key: panelKey(r.color), numbers: r.hsb });
        p.onPaint(paintColor(r.color));
      }}
    />
  );
  const open = (field: ColorField) => (slider?.field === field ? ' slider-open' : '');
  const commitSpectrumGesture = (final: SpectrumPanel['positions']) => {
    setLive(null);
    if (current === null) return;
    setPanel({ key: spectrumPanelKey(p.target, gradient ? stop : null, spectrumColor(final)), positions: final });
    p.onSpectrumCommit(paintColor(spectrumGestureColor(final, current)));
  };
  const channel = (c: 'r' | 'g' | 'b', label: string) => (
    <label className={`mixer-channel${open(c)}`}>
      <span data-layout={`color.${label}.label`}>{label}:</span>
      <input
        data-layout={`color.${label}`}
        type="number" min={0} max={255} value={rgb[c]}
        onFocus={() => p.onPaintGesture('begin')}
        onBlur={() => p.onPaintGesture('end')}
        onChange={(e) => p.onPaint(paintColor(withChannel(hex, c, Number(e.target.value))))}
      />
      {arrow(c, `color.${label}.spin`)}
    </label>
  );
  // O modo HSB: os mesmos lugares e data-layout de R, G e B (o rótulo vira H:, S:, B:).
  const hsbField = (ch: HsbChannel, label: string, layout: string) => (
    <label className={`mixer-channel${open(ch)}`}>
      <span data-layout={`color.${layout}.label`}>{label}:</span>
      <input
        data-layout={`color.${layout}`}
        type="text"
        value={hsbDraft?.channel === ch ? hsbDraft.text : hsbFieldText(ch, shownHsb[ch])}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => {
          // Outra tecla não muda o texto.
          if (!acceptsHsbText(e.target.value)) return;
          hsbApplied.current = false;
          setHsbDraft({ channel: ch, text: e.target.value });
        }}
        onBlur={() => applyHsb(ch)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            applyHsb(ch);
            e.currentTarget.blur();
          } else if (e.key === 'Escape') {
            // Esc devolve o valor de antes.
            hsbApplied.current = true;
            setHsbDraft(null);
            e.currentTarget.blur();
          }
        }}
      />
      {arrow(ch, `color.${layout}.spin`)}
    </label>
  );
  return (
    <div className={`color-mixer${gradient ? ' has-gradient' : ''}${hatchList ? (fieldsShown ? ' has-hatches' : ' has-hatches hatch-only') : ''}`} data-color-mode={p.colorMode} data-shown-color={gestureColor ?? current ?? ''}>
      <div className="mixer-wells">
        <div className="mixer-well-column">
          {(['stroke', 'fill'] as const).map((t) => {
            const well = t === 'stroke' ? p.strokePaint : p.fillPaint;
            // A hachura mostra a cor das linhas da pronta (a pintura guarda uma amostra transparente): o seletor abre nela.
            const wellColor = well?.hatch ? mixerColorOf(well) : (well?.color ?? null);
            return (
            <div
              key={t}
              className={`mixer-well${p.target === t ? ' active' : ''}`}
              data-layout={`color.${t}Color`}
              title={t === 'stroke' ? 'Stroke color' : 'Fill color'}
              onClick={() => p.onTargetChange(t)}
            >
              <span className="mixer-well-icon">{t === 'stroke' ? Icon.strokeColor : Icon.fillColor}</span>
              <ColorChip
                className="mixer-well-chip"
                target={t}
                title={t === 'stroke' ? 'Stroke color' : 'Fill color'}
                color={t === p.target && gestureColor ? gestureColor : wellColor}
                gradient={t === p.target ? liveGradient : (t === 'stroke' ? p.strokePaint : p.fillPaint)?.gradient}
                bitmap={(t === 'stroke' ? p.strokePaint : p.fillPaint)?.bitmap?.mediaId}
                hatch={t === 'fill' && well?.hatch ? well : undefined}
                alpha={chipAlpha(wellColor)}
                noColorEnabled={t === 'stroke' ? p.noColorStroke : p.noColorFill}
                onPickGradient={(g) => p.onPaint(pickerGradientChange(t, g))}
                onPick={(hex) => p.onPaint(colorChangeFor(t, hex))}
              />
            </div>
            );
          })}
          <div className="color-actions">
            <button className="mini-button" data-layout="color.blackWhite" title="Black and white" onClick={p.onBlackWhite}>{Icon.blackWhite12}</button>
            <button className="mini-button" data-layout="color.noColor" title="No color" disabled={!p.noColorEnabled} onClick={() => p.onPaint(colorChangeFor(p.target, null))}>{Icon.noColor12}</button>
            <button className="mini-button" data-layout="color.swap" title="Swap colors" onClick={p.onSwapColors}>{Icon.swap12}</button>
          </div>
        </div>
        <label className="mixer-type">
          <span className="mixer-type-label" data-layout="color.type.label">Type:</span>
          <select
            data-layout="color.type"
            data-prop="paint-type"
            value={paintTypeOf(paint)}
            onChange={(e) => {
              // O Bitmap escolhe na lista da Library (ou abre o Import com ela vazia); os outros tipos vêm do typeChange.
              if (e.target.value === 'bitmap') {
                p.onBitmapType();
                return;
              }
              if (e.target.value === 'hatch') {
                p.onHatchType();
                return;
              }
              const change = typeChange(p.target, e.target.value as PaintType, paint, p.toolbar);
              if (change) p.onPaint(change);
            }}
          >
            <option value="none" disabled={!p.noColorEnabled}>None</option>
            <option value="solid">Solid</option>
            <option value="linear">Linear</option>
            <option value="radial">Radial</option>
            <option value="bitmap">Bitmap</option>
            {hatchOption !== 'absent' && <option value="hatch" disabled={hatchOption === 'disabled'}>Hatch</option>}
          </select>
        </label>
      </div>
      {bitmap && (
        <>
          <button className="mixer-import" data-layout="color.import" onClick={p.onImportBitmap}>Import...</button>
          <div className="mixer-bitmaps" data-layout="color.bitmaps" data-bitmap-list>
            {p.bitmaps.map((b) => (
              <button key={b.mediaId} className={`bitmap-cell${b.mediaId === p.bitmapCell ? ' selected' : ''}`} title={b.name} data-bitmap-cell={b.name} onClick={() => p.onBitmapCell(b)}>
                <BitmapThumb mediaId={b.mediaId} mode="cell" />
              </button>
            ))}
          </div>
        </>
      )}
      {hatchList && (
        <div className="mixer-hatches" data-hatch-list>
          {p.hatches.map((h) => (
            <button
              key={hatchSourceKey(h.source)}
              className={`hatch-cell${paint?.hatch && sameHatchSource(paint.hatch.source, h.source) ? ' selected' : ''}`}
              title={h.name}
              data-hatch-cell={h.name}
              onClick={() => p.onHatchCell(h)}
            >
              <HatchThumb fill={hatchCellFill(h, paint, p.toolbar)} mode="cell" />
            </button>
          ))}
        </div>
      )}
      {gradient && (
        <div className="mixer-gradient">
          <div className="mixer-gradient-options">
            <label>
              Overflow:
              <select
                data-prop="overflow"
                value={gradient.overflow}
                onChange={(e) => p.onPaint(gradientEditChange(p.target, withOverflow(gradient, e.target.value as GradientOverflow), 'overflow'))}
              >
                <option value="extend">Extend</option>
                <option value="reflect">Reflect</option>
                <option value="repeat">Repeat</option>
              </select>
            </label>
            <label className="mixer-linear-rgb">
              <input
                type="checkbox"
                data-prop="linear-rgb"
                checked={gradient.linearRGB}
                onChange={(e) => p.onPaint(gradientEditChange(p.target, withLinearRGB(gradient, e.target.checked), 'linearRGB'))}
              />
              Linear RGB
            </label>
          </div>
          <GradientEditor
            gradient={liveGradient!}
            selected={stop}
            onSelect={setStopIndex}
            onChange={(look, gesture, selected) => {
              setStopIndex(selected);
              p.onPaint(gradientEditChange(p.target, look, gesture));
            }}
          />
        </div>
      )}
      {current !== null && !bitmap && fieldsShown && (
        <div className="mixer-body">
          <div className="mixer-fields">
            {p.colorMode === 'hsb' ? hsbField('h', 'H', 'R') : channel('r', 'R')}
            {p.colorMode === 'hsb' ? hsbField('s', 'S', 'G') : channel('g', 'G')}
            {p.colorMode === 'hsb' ? hsbField('v', 'B', 'B') : channel('b', 'B')}
            <label className={`mixer-channel${open('alpha')}`}>
              <span data-layout="color.Alpha.label">Alpha:</span>
              <input
                data-layout="color.Alpha"
                type="text"
                value={alphaDraft ?? alphaFieldText(alphaOf(gestureColor ?? current))}
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => {
                  // Outra tecla não muda o texto.
                  if (!acceptsAlphaText(e.target.value)) return;
                  alphaApplied.current = false;
                  setAlphaDraft(e.target.value);
                }}
                onBlur={applyAlpha}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    applyAlpha();
                    e.currentTarget.blur();
                  } else if (e.key === 'Escape') {
                    // Esc devolve o valor de antes.
                    alphaApplied.current = true;
                    setAlphaDraft(null);
                    e.currentTarget.blur();
                  }
                }}
              />
              {arrow('alpha', 'color.Alpha.spin')}
            </label>
          </div>
          <div className="mixer-pickers" data-layout="color.picker">
            <ColorSpectrum positions={slider && gestureColor ? positionsFromColor(gestureColor) : spectrum.positions} live={live} onLive={setLive} onCommit={commitSpectrumGesture} />
            <input
              data-layout="color.hex"
              className="mixer-hex"
              value={hexDraft ?? opaqueColor(hex).toUpperCase()}
              onChange={(e) => {
                hexApplied.current = false;
                setHexDraft(e.target.value);
              }}
              onBlur={(e) => {
                // Escondido com o grupo: o texto não é aplicado e continua no campo; ao mostrar, Enter ou perder o foco visível o aplica.
                if (!e.currentTarget.checkVisibility()) return;
                applyHex();
              }}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return;
                applyHex();
                e.currentTarget.blur();
              }}
            />
          </div>
        </div>
      )}
      {gradient ? (
        <div className="mixer-preview gradient" data-layout="color.preview" style={{ '--chip-paint': gradientCss(liveGradient!) } as CSSProperties} />
      ) : (
        current !== null && !bitmap && fieldsShown && (
          <div
            className={`mixer-preview${gestureColor ? ' split' : ''}`}
            data-layout="color.preview"
            style={{ '--chip-color': gestureColor ?? current, ...(gestureColor ? { '--chip-old': current } : {}) } as CSSProperties}
          />
        )
      )}
    </div>
  );
}

/**
 * A aba Swatches: a lista do documento (cores em linhas de 21, passo de 12 px; gradientes em fileiras de 7), a selecionada com moldura branca, os gestos
 * (swatchesGesture) e a divisória arrastável entre as duas áreas. Um clique numa amostra a aplica ao Color (swatchesActions); o vazio acrescenta a pintura da caixa.
 */
function SwatchesPanel({ actions }: { actions: SwatchesActions }) {
  const { list, selected, gradientInner } = actions;
  const panelRef = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  // O alto do palette (muda com o painel redimensionado); escondido por trás de outra aba ele mede 0 e vale o último.
  useLayoutEffect(() => {
    const el = panelRef.current;
    if (!el) return;
    const measure = () => el.clientHeight > 0 && setHeight(el.clientHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const panes = height > 0 ? swatchesPanes(height, gradientInner) : null;

  // O cursor: o conta-gotas sobre uma amostra, a tesoura com Ctrl; no vazio a seta. Ctrl pode mudar com o mouse parado.
  const [over, setOver] = useState(false);
  const [ctrl, setCtrl] = useState(false);
  useEffect(() => {
    if (!over) return;
    const onKey = (e: KeyboardEvent) => setCtrl(e.ctrlKey);
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKey);
    };
  }, [over]);
  const cellCursor = ctrl ? CURSOR_SCISSORS : CURSOR_EYEDROPPER;

  const hitOf = (target: EventTarget): SwatchRef | 'empty' => {
    const cell = (target as HTMLElement).closest<HTMLElement>('[data-swatch-index]');
    if (!cell) return 'empty';
    return { part: cell.dataset.swatchPart === 'gradients' ? 'gradients' : 'colors', index: Number(cell.dataset.swatchIndex) };
  };
  /** O clique na barra de rolagem de 17 px não é clique na área. */
  const onScrollbar = (e: ReactMouseEvent<HTMLElement>) => {
    const el = e.currentTarget;
    return e.clientX - el.getBoundingClientRect().left - el.clientLeft >= el.clientWidth;
  };
  const areaHandlers = {
    onClick: (e: ReactMouseEvent<HTMLElement>) => {
      if (e.button !== 0 || onScrollbar(e)) return;
      actions.click(hitOf(e.target), { ctrl: e.ctrlKey, button: 'left' });
    },
    // O botão direito não faz nada: sem menu e sem mudança.
    onContextMenu: (e: ReactMouseEvent<HTMLElement>) => e.preventDefault(),
    onMouseMove: (e: ReactMouseEvent<HTMLElement>) => {
      setOver(true);
      setCtrl(e.ctrlKey);
    },
    onMouseLeave: () => {
      setOver(false);
      setCtrl(false);
    },
  };

  // Arrastar a faixa: o topo pedido é o do mouse menos onde a faixa foi pega (o core arredonda para linhas inteiras e aplica os limites).
  const grab = useRef(0);
  const onSplitterDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    grab.current = e.clientY - e.currentTarget.getBoundingClientRect().top;
  };
  const onSplitterMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId) || !panelRef.current) return;
    actions.dragDivider(panelRef.current.clientHeight, e.clientY - panelRef.current.getBoundingClientRect().top - grab.current);
  };

  const colorRows = Math.max(1, Math.ceil(list.colors.length / 21));
  const gradientRows = Math.max(1, Math.ceil(list.gradients.length / 7));
  const place = (top: number, h: number): CSSProperties => ({ top, height: h, bottom: 'auto' });
  return (
    <div className="swatches-panel" ref={panelRef}>
      {/* a área das cores (rolagem de 17 px sempre visível), a divisória e a área dos gradientes, com a posição e o passo do original. */}
      <div className="swatches-solid" data-layout="swatches.solid" data-layout-vscroll="swatches.solid.scroll" style={panes ? place(panes.solidTop, panes.solidHeight) : undefined} {...areaHandlers}>
        <div className="swatch-grid" data-layout="swatches.grid" style={{ height: colorRows * 12 + 1 }}>
          {list.colors.map((hex, i) => (
            <div
              key={i}
              className={`swatch-cell${selected?.part === 'colors' && selected.index === i ? ' selected' : ''}`}
              data-layout={`swatches.cell.${i % 21}.${Math.floor(i / 21)}`}
              data-swatch={hex}
              data-swatch-part="colors"
              data-swatch-index={i}
              style={{ background: hex, cursor: cellCursor }}
              title={hex}
            />
          ))}
        </div>
      </div>
      <div
        className="swatches-splitter"
        data-layout="swatches.splitter"
        style={panes ? { top: panes.bandTop, bottom: 'auto' } : undefined}
        onPointerDown={onSplitterDown}
        onPointerMove={onSplitterMove}
      >
        {Icon.splitterGrip}
      </div>
      {/* os gradientes do documento, sempre no preenchimento; fileiras de 7. */}
      <div className="swatches-gradients" data-layout="swatches.gradients" data-layout-vscroll="swatches.gradients.scroll" style={panes ? place(panes.gradientsTop, panes.gradientsHeight) : undefined} {...areaHandlers}>
        <div className="swatch-gradient-row" data-layout="swatches.gradientRow" style={{ height: gradientRows * 27 }}>
          {list.gradients.map((g, i) => (
            <div
              key={i}
              className={`swatch-cell swatch-gradient${selected?.part === 'gradients' && selected.index === i ? ' selected' : ''}`}
              data-layout={`swatches.gradient.${i}`}
              data-gradient-swatch={i}
              data-swatch-part="gradients"
              data-swatch-index={i}
              style={{ '--chip-paint': gradientCss(g), cursor: cellCursor } as CSSProperties}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

export function ColorPanel(props: ColorProps) {
  const paint = props.target === 'stroke' ? props.strokePaint : props.fillPaint;
  const latest = useRef({ props, paint });
  latest.current = { props, paint };
  // O menu do Color (marca no modo atual, cinza com "sem cor"). O PanelBody regrava o menu quando a identidade muda: só o modo e o "sem cor"
  // entram nas dependências (a pintura muda a cada gesto).
  const none = paint === null;
  const menu = useMemo(() => {
    const marks = colorMenuMarks(props.colorMode, none ? null : { color: '#000000' }); // doc-color: cor de reserva do menu do painel
    return {
      entries: PANEL_MENUS.color.map((e) => (e !== 'separator' && marks.disabled.has(e.label) ? { ...e, disabled: true as const } : e)),
      checked: marks.checked,
      onPick: (label: string) => {
        const command = COLOR_MENU_COMMANDS[label];
        const now = latest.current;
        if (command === 'rgb' || command === 'hsb') now.props.onColorMode(command);
        else if (command === 'addSwatch') now.props.swatches.addFromColor(now.paint);
      },
    };
  }, [props.colorMode, none]);
  return (
    <>
      <PanelBody panel="color" menu={menu}>
        <ColorMixer {...props} />
      </PanelBody>
      <PanelBody panel="swatches" menu={props.swatches.menu}>
        <SwatchesPanel actions={props.swatches} />
      </PanelBody>
    </>
  );
}

/** O comando de cada botão do Align, pelo nome do print; o To stage é o estado, não um comando. */
const ALIGN_BUTTON_COMMANDS: Readonly<Record<string, AlignCommand | 'toStage'>> = {
  'Align left edge': 'al-left', 'Align horizontal center': 'al-hcenter', 'Align right edge': 'al-right',
  'Align top edge': 'al-top', 'Align vertical center': 'al-vcenter', 'Align bottom edge': 'al-bottom',
  'Distribute top edge': 'di-top', 'Distribute vertical center': 'di-vcenter', 'Distribute bottom edge': 'di-bottom',
  'Distribute left edge': 'di-left', 'Distribute horizontal center': 'di-hcenter', 'Distribute right edge': 'di-right',
  'Align/Distribute to stage': 'toStage',
  'Match width': 'ma-w', 'Match height': 'ma-h', 'Match width and height': 'ma-wh',
  'Space evenly vertically': 'sp-v', 'Space evenly horizontally': 'sp-h',
};

/** Botões do Align: nome (o id do print), desenho e posição no palette de 278x114 (24x19 cada). */
const ALIGN_BUTTONS: readonly (readonly [string, ReactNode, number, number])[] = [
  ['Align left edge', Icon.alignLeft, 6, 21], ['Align horizontal center', Icon.alignHCenter, 30, 21], ['Align right edge', Icon.alignRight, 54, 21],
  ['Align top edge', Icon.alignTop, 90, 21], ['Align vertical center', Icon.alignVCenter, 114, 21], ['Align bottom edge', Icon.alignBottom, 138, 21],
  ['Distribute top edge', Icon.distributeTop, 6, 57], ['Distribute vertical center', Icon.distributeVCenter, 30, 57], ['Distribute bottom edge', Icon.distributeBottom, 54, 57],
  ['Distribute left edge', Icon.distributeLeft, 90, 57], ['Distribute horizontal center', Icon.distributeHCenter, 114, 57], ['Distribute right edge', Icon.distributeRight, 138, 57],
  ['Align/Distribute to stage', Icon.toStage, 174, 57],
  ['Match width', Icon.matchWidth, 6, 93], ['Match height', Icon.matchHeight, 30, 93], ['Match width and height', Icon.matchBoth, 54, 93],
  ['Space evenly vertically', Icon.spaceV, 90, 93], ['Space evenly horizontally', Icon.spaceH, 114, 93],
];

/**
 * Os 17 botões chamam o comando e o To stage fica apertado quando ligado. O painel não toma o foco (o clique no botão não tira o teclado do palco:
 * Ctrl+Z e os atalhos seguem valendo), como o do History.
 */
export function AlignPanel({ transform, info, toStage, onAlign, onToStage }: { transform: TransformPanelActions; info: InfoPanelActions; toStage: boolean; onAlign: (cmd: AlignCommand) => void; onToStage: () => void }) {
  return (
    <>
      <PanelBody panel="transform">
        <TransformPanel actions={transform} />
      </PanelBody>
      <PanelBody panel="info">
        <InfoPanel actions={info} />
      </PanelBody>
      <PanelBody panel="align">
          <div className="align-panel" onMouseDown={(e) => e.preventDefault()}>
            <span className="align-label" style={{ left: 6, top: 6, width: 78 }} data-layout="align.label.Align">Align:</span>
            <span className="align-label" style={{ left: 6, top: 42, width: 78 }} data-layout="align.label.Distribute">Distribute:</span>
            <span className="align-label to-stage" style={{ left: 174, top: 29, width: 42 }} data-layout="align.label.To stage">To<br />stage:</span>
            <span className="align-label" style={{ left: 6, top: 78, width: 78 }} data-layout="align.label.Match size">Match size:</span>
            <span className="align-label" style={{ left: 90, top: 78, width: 41 }} data-layout="align.label.Space">Space:</span>
            {ALIGN_BUTTONS.map(([name, icon, x, y]) => (
              <button
                key={name}
                className={`align-button${ALIGN_BUTTON_COMMANDS[name] === 'toStage' && toStage ? ' toggled' : ''}`}
                style={{ left: x, top: y }}
                data-layout={`align.${name}`}
                title={name}
                tabIndex={-1}
                {...(ALIGN_BUTTON_COMMANDS[name] === 'toStage' ? { 'aria-pressed': toStage } : {})}
                onClick={() => {
                  const cmd = ALIGN_BUTTON_COMMANDS[name]!;
                  if (cmd === 'toStage') onToStage();
                  else onAlign(cmd);
                }}
              >
                {icon}
              </button>
            ))}
            <span className="align-separator" data-layout="align.separator" />
          </div>
      </PanelBody>
    </>
  );
}

/** A amostra de um item da lista Style: uma reta desenhada pelas mesmas rotinas do palco (drawStrokes), com os parâmetros de fábrica (espessura 2, o Hatched 8 para os tracinhos aparecerem). */
function StyleSample({ item }: { item: StrokeStyleItem }) {
  const ref = useRef<HTMLCanvasElement>(null);
  // A cor do traço é a do texto do canvas (um token), então a amostra se repinta quando o tema muda.
  const theme = useContext(UiThemeContext);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const color = getComputedStyle(canvas).color;
    const stroke =
      item === 'hairline' ? { color, thickness: HAIRLINE_THICKNESS }
      : item === 'solid' ? { color, thickness: 2 }
      : item === 'dashed' ? { color, thickness: 2, pattern: { kind: 'dashed' as const, dash: 6, gap: 6 } }
      : item === 'dotted' ? { color, thickness: 2, pattern: { kind: 'dotted' as const, space: 3 } }
      : item === 'ragged' ? { color, thickness: 2, pattern: { kind: 'ragged' as const, ...ROUGH_DEFAULTS.ragged } }
      : item === 'stippled' ? { color, thickness: 2, pattern: { kind: 'stipple' as const, ...ROUGH_DEFAULTS.stipple } }
      : { color, thickness: 8, pattern: { kind: 'hatched' as const, ...ROUGH_DEFAULTS.hatched } };
    drawStrokes(ctx, lineShape([2, 6.5], [62, 6.5], stroke), 1);
  }, [item, theme]);
  return <canvas ref={ref} className="style-sample" width={64} height={13} />;
}

/** A lista Style do Properties: os sete itens do original com a amostra. */
function StyleList(props: { style: StrokeStyleItem; onPick: (item: StrokeStyleItem) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('mousedown', away);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('mousedown', away);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);
  const current = STROKE_STYLE_LIST.find((i) => i.item === props.style)!;
  return (
    <div className="style-list" ref={ref}>
      <button type="button" className="style-list-button" data-prop="style" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <StyleSample item={current.item} />
        <span>{current.label}</span>
      </button>
      {open && (
        <ul className="style-list-menu" role="listbox">
          {STROKE_STYLE_LIST.map((i) => (
            <li
              key={i.item} role="option" aria-selected={i.item === props.style} aria-disabled={!i.enabled} data-style-item={i.item}
              className={`style-list-item${i.item === props.style ? ' current' : ''}${i.enabled ? '' : ' disabled'}`}
              onClick={() => {
                if (!i.enabled) return;
                props.onPick(i.item as StrokeStyleItem);
                setOpen(false);
              }}
            >
              <StyleSample item={i.item} />
              <span>{i.label}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const CAPS: [CapType, string][] = [['none', 'None'], ['round', 'Round'], ['square', 'Square']];
const JOINS: [JoinType, string][] = [['miter', 'Miter'], ['round', 'Round'], ['bevel', 'Bevel']];

interface PropertiesProps {
  doc: Doc;
  /** A tela escolhida no Screen Outline (nada clicado no palco): o painel "Screen". */
  screen?: ScreenPropertiesView | null;
  /** O nome novo da tela atual, digitado no campo do Properties; false = recusado (o aviso já foi mostrado). */
  onScreenRename?: (name: string) => boolean;
  /** O Rectangle Options (raio de cada canto, cadeado) da ferramenta Rectangle e a troca deles (preferência do programa). */
  rectangleOptions?: RectangleOptions;
  onRectangleOptions?: (o: RectangleOptions) => void;
  ovalOptions?: OvalOptions;
  onOvalOptions?: (o: OvalOptions) => void;
  /** O botão Edit... do Profile (Properties do documento) abre a janela Publish Settings. */
  onOpenPublishSettings?: () => void;
  /** As seções PUBLISH e PROPERTIES do Properties do documento (true = aberta; preferência do programa), o clique no cabeçalho, o Edit... do Size (abre o Document Properties), o FPS (Enter e arraste) e a amostra Stage. */
  sections?: Readonly<Record<PropertiesSection, boolean>>;
  onToggleSection?: (section: PropertiesSection) => void;
  onEditSize?: () => void;
  onFrameRate?: (fps: number) => void;
  onScrubFrameRate?: (phase: 'begin' | 'move' | 'end', fps: number) => void;
  onStageColor?: (hex: string) => void;
  /** Nome do arquivo aberto (Untitled-N ou o nome do .nfl). */
  docName: string;
  /** Sem documento (noDocumentPanel 'blank'): o painel do documento em branco e inerte, qualquer que seja a ferramenta. */
  noDocument?: boolean;
  activeTool: ToolId;
  /** A barra de ferramentas: o que a ferramenta ativa pinta, com a seção Fill and Stroke da ferramenta (sem seleção). */
  toolbar: ToolbarPaint;
  /** Toda mudança de cor ou de traço (a barra e a seleção): o `applyPaint` do App. */
  onPaint: (change: PaintChange) => void;
  onPaintGesture: PaintGesture;
  /** O campo Miter: abrir, confirmar e cancelar, com o passo do original (miterFieldStep). */
  onMiterField?: (g: MiterFieldGesture) => void;
  /** O botão Custom do Style abre a janela Stroke Style (o App sabe o que a janela mostra). */
  onOpenStrokeDialog?: () => void;
  /** O que a seleção é (propertiesTarget): uma forma, um Drawing Object ou um grupo, com a caixa sem traço; null = outra coisa. */
  target?: PropertiesTarget | null;
  /** Properties X/Y do grupo ou Drawing Object: o que for undefined não muda. */
  onSetPosition?: (x?: number, y?: number) => void;
  /** Properties W/H do grupo ou Drawing Object: o valor novo e se o cadeado de proporção está fechado. */
  onSetSize?: (axis: SizeAxis, value: number, keepRatio: boolean) => void;
  /** O cadeado do W/H é o Constrain do painel Transform: um estado só do programa, vindo do App. */
  constrain: boolean;
  onToggleConstrain: () => void;
  /** Quadros selecionados pela Timeline (framePanelShown): o painel é o "Frame", acima da seleção do palco e da ferramenta. */
  frame?: boolean;
  /** A seção LABEL do quadro: o que o campo mostra e a edição (Name e Type, um passo "Frame Property"). `frameLabelKey` muda com a seleção de células. */
  frameLabel?: LabelField | null;
  frameLabelKey?: string;
  onFrameLabel?: (edit: LabelEdit) => void;
  /** A seção TWEENING (Ease e Blend) de um trecho com Shape Tween; null = sem a seção. Um passo "Frame Property" por mudança; o arraste do Ease grava ao soltar. */
  frameTween?: TweenField | null;
  onFrameTween?: (edit: TweenEdit) => void;
  onFrameTweenLive?: (edit: TweenEdit) => void;
  onFrameTweenDrag?: (phase: 'begin' | 'end') => void;
  /** A seção SOUND do quadro (Name, Effect, Sync, Repeat/Loop); um passo "Frame Property" por troca, o arraste do número grava ao soltar. */
  frameSound?: SoundField | null;
  onFrameSound?: (edit: SoundEdit) => void;
  onFrameSoundLive?: (edit: SoundEdit) => void;
  onFrameSoundDrag?: (phase: 'begin' | 'end') => void;
  onFrameSoundEnvelope?: (effect?: SoundEffect) => void;
  /** O corpo do painel Library principal (LibraryPanelHost; o App o monta, o PanelBody dele se põe sozinho pela caixa). */
  library?: ReactNode;
  /** A seção COLOR EFFECT de uma ou mais instâncias: cada gesto (o App grava o passo) e o começo e o fim de um arraste (o passo vai ao soltar). */
  onColorEffect?: (change: ColorEffectChange) => void;
  onColorEffectDrag?: (phase: 'begin' | 'end') => void;
  /** Tipo da instância, Options e First do Looping e Tracking do Button (o App grava o passo "Instance Property"). */
  onInstanceChange?: (change: InstanceChange) => void;
  /** As seções DISPLAY e FILTERS das instâncias Movie Clip e Button: o Blending, a lista de filtros e os gestos (o App grava o passo). */
  filtersPanel?: FiltersPanelProps;
  /** Swap... do Properties de uma instância (a janela do Swap) e se ele habilita. */
  onSwap?: () => void;
  swapEnabled?: boolean;
  /** O Properties do texto (campo escolhido, em edição ou a Text sem nada): o que mostrar, a caixa para X e Y e a mudança (o App aplica e grava o passo). null = sem painel de texto. */
  text?: { view: TextPanelView; fontList: FontListProps; onFamily: (entry: FontFamilyEntry, how: 'list' | 'typed') => void; box: Box | null; position: Point | null; onChange: (change: TextChange) => void; filterList: readonly Filter[] | null } | null;
  /** Smoothing do Brush (0 a 100) e a mudança dele: o campo da seção SMOOTHING do Properties do Brush. */
  brushSmoothing?: number;
  onBrushSmoothing?: (smoothing: number) => void;
  /** Pencil Mode e Smoothing: a seção SMOOTHING do Properties do Pencil; o número só fica habilitado no Smooth. */
  pencilOptions?: PencilOptions;
  onPencilSmoothing?: (smoothing: number) => void;
}

/** O que W/H e o cadeado precisam, de PropertiesPanel até PositionAndSize. */
interface SizeProps {
  onSetSize?: (axis: SizeAxis, value: number, keepRatio: boolean) => void;
  /** Cadeado de proporção fechado: W e H mudam juntos. */
  locked: boolean;
  onToggleLock: () => void;
}

/**
 * Valor X, Y, W, H ou Smoothing editável: clicar abre um campo com o número sem as casas; Enter ou perder o foco aplica, Esc cancela.
 * `format` e `parse` trocam o texto mostrado e a leitura do que se digitou (o Smoothing é inteiro de 0 a 100: `parseSmoothing`).
 */
/** A unidade das réguas do documento (Modify > Document...): X, Y, W e H do Properties passam para ela, com 2 casas (Pixels fica como sempre). */
const RulerUnitContext = createContext<RulerUnit>('pixels');

/** Como X, Y, W e H se mostram, se editam e se leem na unidade do documento; em Pixels, as funções de sempre. */
function useRulerFormat(): { format: (v: number) => string; editText: (v: number) => string; parse: (text: string) => number | null } {
  const unit = useContext(RulerUnitContext);
  if (unit === 'pixels') return { format: formatPropertyValue, editText: propertyEditText, parse: parsePropertyValue };
  return { format: (v) => formatRulerValue(v, unit), editText: (v) => formatRulerValue(v, unit), parse: (text) => parseRulerValue(text, unit) };
}

function PositionValue(props: {
  axis: 'x' | 'y' | 'w' | 'h' | 'smoothing';
  value: number;
  onCommit: (v: number) => void;
  format?: (v: number) => string;
  parse?: (text: string) => number | null;
  /** Desabilitado: o número fica cinza e o clique não abre campo (o Smoothing do Pencil fora do Smooth). */
  disabled?: boolean;
}) {
  const [text, setText] = useState<string | null>(null);
  const finished = useRef(false);
  const ruler = useRulerFormat();
  // Só X, Y, W e H seguem a unidade das réguas; o Smoothing e afins trazem o próprio formato.
  const unitAware = props.axis !== 'smoothing' && !props.format;
  const format = props.format ?? ruler.format;
  const parse = props.parse ?? ruler.parse;
  if (props.disabled) {
    return (
      <span className="prop-value disabled" data-prop={props.axis}>
        {format(props.value)}
      </span>
    );
  }
  if (text === null) {
    return (
      <span
        className="prop-value link"
        data-prop={props.axis}
        onClick={() => {
          finished.current = false;
          setText(unitAware ? ruler.editText(props.value) : props.format ? props.format(props.value) : propertyEditText(props.value));
        }}
      >
        {format(props.value)}
      </span>
    );
  }
  const finish = (apply: boolean) => {
    if (finished.current) return;
    finished.current = true;
    const v = apply ? parse(text) : null;
    setText(null);
    if (v !== null) props.onCommit(v);
  };
  return (
    <input
      className="prop-edit"
      data-prop={props.axis}
      // Foco e seleção na montagem (o onFocus não dispara de forma confiável com autoFocus): digitar substitui o número.
      ref={(el) => {
        if (el && document.activeElement !== el) {
          el.focus();
          el.select();
        }
      }}
      value={text}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') finish(true);
        else if (e.key === 'Escape') finish(false);
      }}
    />
  );
}

/**
 * O número Miter do Properties (como no original): só habilita com Join Miter. Clicar abre o campo com o valor selecionado e grava um passo
 * vazio; digitar não aplica nada; Enter, Tab ou perder o foco confirmam (grava outro passo, mesmo com o valor igual) e Esc descarta. O que
 * cada gesto grava e muda é do core (`miterFieldStep`, via `onGesture`). O campo mostra o inteiro mais próximo; o valor guardado pode ter decimais.
 */
function MiterValue(props: { value: number | 'mixed' | undefined; enabled: boolean; onGesture: (g: MiterFieldGesture) => void }) {
  const [text, setText] = useState<string | null>(null);
  const typed = useRef(false);
  const finished = useRef(false);
  const shown = miterFieldText(props.value ?? DEFAULT_STROKE_SETTINGS.miterLimit);
  if (!props.enabled) {
    return (
      <span className="prop-value disabled" data-prop="miter">
        {shown}
      </span>
    );
  }
  if (text === null) {
    return (
      <span
        className="prop-value link"
        data-prop="miter"
        onClick={() => {
          finished.current = false;
          typed.current = false;
          setText(shown);
          props.onGesture({ kind: 'open' });
        }}
      >
        {shown}
      </span>
    );
  }
  const finish = (apply: boolean) => {
    if (finished.current) return;
    finished.current = true;
    const digitado = typed.current;
    setText(null);
    props.onGesture(apply ? { kind: 'confirm', text: digitado ? text : null } : { kind: 'cancel' });
  };
  return (
    <input
      className="prop-edit"
      data-prop="miter"
      // Foco e seleção na montagem: digitar substitui o número (e o Ctrl+A também seleciona tudo).
      ref={(el) => {
        if (el && document.activeElement !== el) {
          el.focus();
          el.select();
        }
      }}
      value={text}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => {
        typed.current = true;
        setText(e.target.value);
      }}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') finish(true);
        else if (e.key === 'Escape') finish(false);
      }}
    />
  );
}

/**
 * POSITION AND SIZE de um grupo ou Drawing Object: X, Y, W e H editáveis. O cadeado fica ao lado de W e começa aberto: W e H
 * mudam um de cada vez; fechado, os dois juntos. O original mostra a caixa alinhada aos eixos (a de um grupo girado também).
 */
function PositionAndSize(props: { box: Box; /** X e Y de uma instância são o ponto de registro, não o canto da caixa. */ position?: Point; onSetPosition?: (x?: number, y?: number) => void } & SizeProps) {
  const b = props.box;
  const { format } = useRulerFormat();
  const [x, y] = props.position ?? [b.minX, b.minY];
  return (
    <details open className="prop-section">
      <summary>POSITION AND SIZE</summary>
      <div className="prop-row">
        <span className="prop-label">X:</span>
        <PositionValue axis="x" value={x} onCommit={(v) => props.onSetPosition?.(v, undefined)} />
        <span className="prop-gap" />
        <span className="prop-label">Y:</span>
        <PositionValue axis="y" value={y} onCommit={(v) => props.onSetPosition?.(undefined, v)} />
      </div>
      <div className="prop-row">
        <span className="prop-label">W:</span>
        {props.onSetSize ? (
          <PositionValue axis="w" value={b.maxX - b.minX} onCommit={(v) => props.onSetSize?.('w', v, props.locked)} />
        ) : (
          <span className="prop-value">{format(b.maxX - b.minX)}</span>
        )}
        <button
          className={`icon-button${props.locked ? ' toggled' : ''}`}
          title="Lock width and height"
          aria-pressed={props.locked}
          disabled={!props.onSetSize}
          onClick={props.onToggleLock}
        >
          {props.locked ? Icon.lock : Icon.lockOpen}
        </button>
        <span className="prop-label">H:</span>
        {props.onSetSize ? (
          <PositionValue axis="h" value={b.maxY - b.minY} onCommit={(v) => props.onSetSize?.('h', v, props.locked)} />
        ) : (
          <span className="prop-value">{format(b.maxY - b.minY)}</span>
        )}
      </div>
    </details>
  );
}

/** Properties de um grupo selecionado: ícone, nome e POSITION AND SIZE. */
function GroupProperties(props: { box: Box; onSetPosition?: (x?: number, y?: number) => void } & SizeProps) {
  return (
    <>
      <div className="prop-target">
        <span className="prop-target-tool">{Icon.group}</span>
        <div className="prop-target-kind">Group</div>
      </div>
      <PositionAndSize box={props.box} onSetPosition={props.onSetPosition} onSetSize={props.onSetSize} locked={props.locked} onToggleLock={props.onToggleLock} />
    </>
  );
}

interface FillStrokeProps {
  /** Cor do traço e do preenchimento: null = No color; 'mixed' = mais de uma na seleção ("---"). */
  strokeColor: string | null | 'mixed';
  fillColor: string | null | 'mixed';
  /** O gradiente de cada caixa (a amostra com gradiente e o seletor sem o Alpha). */
  strokeGradient?: Gradient;
  fillGradient?: Gradient;
  /** O id do bitmap da Library que preenche (a amostra mostra a miniatura dele). */
  fillBitmap?: string;
  strokeBitmap?: string;
  /** A hachura que preenche (a amostra mostra o ladrilho). */
  fillHatch?: Fill;
  /** O traço atributo por atributo; null = nenhum traço (controles desabilitados, campo 0.10, Cap e Join "—"). */
  stroke: StrokeSummary | null;
  onPaint: (change: PaintChange) => void;
  onPaintGesture: PaintGesture;
  onMiterField?: (g: MiterFieldGesture) => void;
  /** A seleção não tem o atributo: a caixa fica inerte (só a dica), como no original. */
  strokeInert?: boolean;
  fillInert?: boolean;
  /** O alfa da faixa de cima do seletor de cada caixa; ausente = o da cor, ou 255 com "---". */
  strokeAlpha?: number;
  fillAlpha?: number;
  /** "No color" disponível no seletor de cada caixa (a ferramenta ativa pode recusá-lo). */
  noColorStroke: boolean;
  noColorFill: boolean;
  /** Os controles de traço desabilitados: ferramenta que só pinta com preenchimento. */
  disabled: boolean;
  /** A barra (a lista Style aplica os últimos parâmetros de cada estilo, que moram nela) e a janela Custom (Stroke Style). */
  toolbar: ToolbarPaint;
  onOpenStrokeDialog?: () => void;
  /** A seção mostra a seleção (não a barra): a lista Style aplica os parâmetros de fábrica de Ragged, Stippled e Hatched. */
  selection?: boolean;
  /** O Brush: o traço da barra não vale para ele, e o original deixa o Scale em branco e Cap e Join em "—". */
  strokeUnused?: boolean;
}

/** O alfa da faixa do seletor de uma caixa: o da cor; 255 sem cor ou com "---". */
const chipAlpha = (color: string | null | 'mixed'): number => (color === null || color === 'mixed' ? 255 : alphaOf(color));

/** O texto de um número do traço no campo: duas casas; misturado, vazio; sem traço, o mínimo (cinza, como no original). */
const strokeNumber = (v: number | 'mixed' | undefined) => (v === undefined ? STROKE_THICKNESS_LIMITS.min.toFixed(2) : v === 'mixed' ? '' : v.toFixed(2));

/** A seção FILL AND STROKE: as cores, a espessura, o estilo, as pontas e os cantos. */
function FillStrokeSection(p: FillStrokeProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const setThickness = (v: number) => {
    if (Number.isFinite(v)) p.onPaint({ kind: 'thickness', thickness: clampThickness(v) });
  };
  const stroke = p.stroke;
  // Com Dashed ou Dotted, Scale, Hinting, Cap e Join ficam desabilitados (Cap e Join mostram "—"); o Miter continua com o valor.
  const controls = strokeStyleControls(stroke ? stroke.style : 'solid');
  const capValue = stroke && !p.strokeUnused && controls.capJoin && stroke.cap !== 'mixed' ? stroke.cap : '';
  const joinValue = stroke && !p.strokeUnused && controls.capJoin && stroke.join !== 'mixed' ? stroke.join : '';
  const scaleValue = stroke && !p.strokeUnused && controls.scale && stroke.scale !== 'mixed' ? stroke.scale : '';
  return (
    <details open className="prop-section">
      <summary>FILL AND STROKE</summary>
      <div className="prop-row">
        <ColorChip
          className="prop-chip" target="stroke" title="Stroke color" color={p.strokeColor} alpha={p.strokeAlpha ?? chipAlpha(p.strokeColor)} inert={p.strokeInert} noColorEnabled={p.noColorStroke}
          gradient={p.strokeGradient} bitmap={p.strokeBitmap} onPickGradient={(g) => p.onPaint(pickerGradientChange('stroke', g))}
          onPick={(hex) => p.onPaint(colorChangeFor('stroke', hex))}
        >
          {Icon.strokeColor}
        </ColorChip>
        <span className="prop-gap" />
        <ColorChip
          className="prop-chip" target="fill" title="Fill color" color={p.fillColor} alpha={p.fillAlpha ?? chipAlpha(p.fillColor)} inert={p.fillInert} noColorEnabled={p.noColorFill}
          gradient={p.fillGradient} bitmap={p.fillBitmap} hatch={p.fillHatch} onPickGradient={(g) => p.onPaint(pickerGradientChange('fill', g))}
          onPick={(hex) => p.onPaint(colorChangeFor('fill', hex))}
        >
          {Icon.fillColor}
        </ColorChip>
      </div>
      <fieldset className="prop-fields" disabled={p.disabled || !stroke}>
        <div className="prop-row">
          <span className="prop-label">Stroke:</span>
          <RubySlider
            className="prop-slider" data-prop="stroke-slider" min={STROKE_THICKNESS_LIMITS.min} max={STROKE_THICKNESS_LIMITS.max} step={0.05}
            value={stroke && stroke.thickness !== 'mixed' ? shownThickness(stroke.thickness) : STROKE_THICKNESS_LIMITS.min}
            // O arraste atualiza ao vivo e vale um passo só (o original grava ao soltar; aqui o passo é gravado na primeira mudança).
            onPointerDown={() => p.onPaintGesture('begin')}
            // Solta e larga o foco: com o slider focado os atalhos (Ctrl+Z) não chegariam ao App.
            onPointerUp={(e) => {
              p.onPaintGesture('end');
              e.currentTarget.blur();
            }}
            onLostPointerCapture={() => p.onPaintGesture('end')}
            onChange={(e) => setThickness(Number(e.target.value))}
          />
          <input
            className="prop-number" value={draft ?? strokeNumber(stroke ? (stroke.thickness === 'mixed' ? 'mixed' : shownThickness(stroke.thickness)) : undefined)}
            onFocus={() => p.onPaintGesture('begin')}
            onChange={(e) => {
              // Vale já enquanto digita; ao sair do campo, o texto volta ao formato do original (1.00) e o gesto termina.
              setDraft(e.target.value);
              const v = Number(e.target.value.replace(',', '.'));
              if (v > 0) setThickness(v);
            }}
            onBlur={() => {
              setDraft(null);
              p.onPaintGesture('end');
            }}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          />
        </div>
        <div className="prop-row">
          <span className="prop-label">Style:</span>
          <StyleList style={stroke ? stroke.style : 'solid'} onPick={(item) => p.onPaint(styleListChange(p.toolbar, item, !!p.selection))} />
          <button className="icon-button" data-prop="stroke-custom" title="Custom..." disabled={p.strokeUnused} onClick={() => p.onOpenStrokeDialog?.()}>{Icon.strokeCustom}</button>
        </div>
        <div className="prop-row">
          <span className="prop-label">Scale:</span>
          <select
            data-prop="scale" value={scaleValue} disabled={!controls.scale || !!p.strokeUnused}
            onChange={(e) => {
              p.onPaint({ kind: 'strokeScale', scale: e.target.value as StrokeScale });
              e.target.blur();
            }}
          >
            <option value="" disabled />
            {STROKE_SCALE_LIST.map((s) => <option key={s.scale} value={s.scale}>{s.label}</option>)}
          </select>
          <label className="prop-check">
            <input
              type="checkbox" data-prop="hinting" disabled={!controls.hinting || !!p.strokeUnused}
              checked={!!stroke && !p.strokeUnused && stroke.hinting === true}
              ref={(el) => {
                if (el) el.indeterminate = !!stroke && !p.strokeUnused && controls.hinting && stroke.hinting === 'mixed';
              }}
              onChange={(e) => p.onPaint({ kind: 'strokeHinting', hinting: e.target.checked })}
            />
            Hinting
          </label>
        </div>
        <div className="prop-row">
          <span className="prop-label">Cap:</span>
          <select data-prop="cap" value={capValue} disabled={!controls.capJoin} onChange={(e) => {
            p.onPaint({ kind: 'cap', cap: e.target.value as CapType });
            e.target.blur();
          }}>
            <option value="" disabled>—</option>
            {CAPS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
          </select>
        </div>
        <div className="prop-row">
          <span className="prop-label">Join:</span>
          <select data-prop="join" value={joinValue} disabled={!controls.capJoin} onChange={(e) => {
            p.onPaint({ kind: 'join', join: e.target.value as JoinType });
            e.target.blur();
          }}>
            <option value="" disabled>—</option>
            {JOINS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
          </select>
          <span className="prop-label">Miter:</span>
          <MiterValue
            value={stroke ? stroke.miterLimit : undefined}
            enabled={!!stroke && controls.capJoin && stroke.join === 'miter'}
            onGesture={(g) => p.onMiterField?.(g)}
          />
        </div>
      </fieldset>
    </details>
  );
}

/** Fill and Stroke de uma ferramenta de desenho, como no original (o Brush e o Paint Bucket não usam traço). */
function ToolProperties(p: PropertiesProps) {
  const tool = ALL_TOOLS.find((t) => t.id === p.activeTool)!;
  const style = toolbarStyle(p.toolbar, p.activeTool);
  // O Brush não usa traço: no original a caixa de traço do Properties mostra "sem cor" (mesmo com o traço da barra preto), o Scale fica em branco e
  // Cap e Join mostram "—". O Paint Bucket não tem referência desse painel e segue com o traço da barra.
  const strokeUnused = p.activeTool === 'brush';
  return (
    <>
      <div className="prop-target">
        <span className="prop-target-tool">{TOOL_ICONS[p.activeTool]}</span>
        <div className="prop-target-kind">{tool.label}</div>
      </div>
      <FillStrokeSection
        strokeColor={style.stroke && !strokeUnused ? style.stroke.color : null}
        strokeGradient={style.stroke && !strokeUnused ? style.stroke.gradient : undefined}
        strokeBitmap={style.stroke && !strokeUnused ? style.stroke.bitmap?.mediaId : undefined}
        strokeUnused={strokeUnused}
        fillColor={style.fill ? style.fill.color : null}
        fillGradient={style.fill?.gradient}
        fillBitmap={style.fill?.bitmap?.mediaId}
        fillHatch={style.fill?.hatch ? style.fill : undefined}
        strokeAlpha={alphaOf(p.toolbar.strokeColor)}
        fillAlpha={alphaOf(p.toolbar.fillColor)}
        stroke={toolbarStrokeSummary(p.toolbar)}
        toolbar={p.toolbar}
        onOpenStrokeDialog={p.onOpenStrokeDialog}
        onPaint={p.onPaint}
        onPaintGesture={p.onPaintGesture}
        onMiterField={p.onMiterField}
        noColorStroke={!STROKE_ONLY_TOOLS.has(p.activeTool)}
        noColorFill={!FILL_ONLY_TOOLS.has(p.activeTool)}
        disabled={FILL_ONLY_TOOLS.has(p.activeTool)}
      />
      {RECTANGLE_OPTIONS_TOOLS.has(p.activeTool) && p.rectangleOptions && p.onRectangleOptions && (
        <RectangleOptionsSection options={p.rectangleOptions} onChange={p.onRectangleOptions} />
      )}
      {OVAL_OPTIONS_TOOLS.has(p.activeTool) && p.ovalOptions && p.onOvalOptions && <OvalOptionsSection options={p.ovalOptions} onChange={p.onOvalOptions} />}
      {p.activeTool === 'brush' && (
        <details open className="prop-section">
          <summary>SMOOTHING</summary>
          <div className="prop-row">
            <span className="prop-label wide">Smoothing:</span>
            <PositionValue
              axis="smoothing"
              value={p.brushSmoothing ?? DEFAULT_BRUSH_OPTIONS.smoothing}
              format={String}
              parse={parseSmoothing}
              onCommit={(v) => p.onBrushSmoothing?.(v)}
            />
          </div>
        </details>
      )}
      {p.activeTool === 'pencil' && (
        <details open className="prop-section">
          <summary>SMOOTHING</summary>
          <div className="prop-row">
            <span className="prop-label wide">Smoothing:</span>
            <PositionValue
              axis="smoothing"
              value={(p.pencilOptions ?? DEFAULT_PENCIL_OPTIONS).smoothing}
              format={String}
              parse={parseSmoothing}
              disabled={!pencilSmoothingEnabled((p.pencilOptions ?? DEFAULT_PENCIL_OPTIONS).mode)}
              onCommit={(v) => p.onPencilSmoothing?.(v)}
            />
          </div>
        </details>
      )}
    </>
  );
}

/** A seção FILL AND STROKE de uma seleção: o que ela tem (paintSummary) e o que o original deixa inerte quando falta o atributo. */
function SelectionFillStroke(props: { paint: PaintSummary; toolbar: ToolbarPaint; onOpenStrokeDialog?: () => void; onPaint: (change: PaintChange) => void; onPaintGesture: PaintGesture; onMiterField?: (g: MiterFieldGesture) => void }) {
  const { fill, stroke } = props.paint;
  return (
    <FillStrokeSection
      selection
      strokeColor={stroke ? stroke.color : null}
      strokeGradient={stroke?.gradient}
      strokeBitmap={stroke?.bitmap === 'mixed' ? undefined : stroke?.bitmap}
      fillColor={fill === 'mixed' ? 'mixed' : fill ? fill.color : null}
      fillGradient={fill && fill !== 'mixed' ? fill.gradient : undefined}
      fillBitmap={fill && fill !== 'mixed' ? fill.bitmap?.mediaId : undefined}
      fillHatch={fill && fill !== 'mixed' && fill.hatch ? fill : undefined}
      stroke={stroke}
      toolbar={props.toolbar}
      onOpenStrokeDialog={props.onOpenStrokeDialog}
      onPaint={props.onPaint}
      onPaintGesture={props.onPaintGesture}
      onMiterField={props.onMiterField}
      strokeInert={stroke === null}
      fillInert={fill === null}
      noColorStroke
      noColorFill
      disabled={false}
    />
  );
}

/**
 * Properties de uma forma solta selecionada, com ou sem grupos e Drawing Objects junto: o ícone próprio, "Shape" (como o original escreve),
 * POSITION AND SIZE (a caixa da seleção sem a meia espessura do traço; W e H editam) e FILL AND STROKE com o que a
 * parte solta e os Drawing Objects selecionados têm.
 */
function ShapeProperties(props: { target: Extract<PropertiesTarget, { kind: 'shape' }>; toolbar: ToolbarPaint; onOpenStrokeDialog?: () => void; onSetPosition?: (x?: number, y?: number) => void; onPaint: (change: PaintChange) => void; onPaintGesture: PaintGesture; onMiterField?: (g: MiterFieldGesture) => void } & SizeProps) {
  return (
    <>
      <div className="prop-target">
        <span className="prop-target-tool">{Icon.shape}</span>
        <div className="prop-target-kind">Shape</div>
      </div>
      <PositionAndSize box={props.target.box} onSetPosition={props.onSetPosition} onSetSize={props.onSetSize} locked={props.locked} onToggleLock={props.onToggleLock} />
      <SelectionFillStroke paint={props.target.paint} toolbar={props.toolbar} onOpenStrokeDialog={props.onOpenStrokeDialog} onPaint={props.onPaint} onPaintGesture={props.onPaintGesture} onMiterField={props.onMiterField} />
    </>
  );
}

/**
 * Properties de um Drawing Object selecionado: o ícone próprio, "Drawing object" (como o original escreve), POSITION AND SIZE e FILL AND STROKE
 * com o que os objetos têm (preenchimento misto "---"); mudar uma cor ou o traço vale para o objeto inteiro.
 */
function DrawingObjectProperties(props: { target: Extract<PropertiesTarget, { kind: 'drawingObject' }>; toolbar: ToolbarPaint; onOpenStrokeDialog?: () => void; onSetPosition?: (x?: number, y?: number) => void; onPaint: (change: PaintChange) => void; onPaintGesture: PaintGesture; onMiterField?: (g: MiterFieldGesture) => void } & SizeProps) {
  return (
    <>
      <div className="prop-target">
        <span className="prop-target-tool">{Icon.drawingObject}</span>
        <div className="prop-target-kind">Drawing object</div>
      </div>
      <PositionAndSize box={props.target.box} onSetPosition={props.onSetPosition} onSetSize={props.onSetSize} locked={props.locked} onToggleLock={props.onToggleLock} />
      <SelectionFillStroke paint={props.target.paint} toolbar={props.toolbar} onOpenStrokeDialog={props.onOpenStrokeDialog} onPaint={props.onPaint} onPaintGesture={props.onPaintGesture} onMiterField={props.onMiterField} />
    </>
  );
}

const SECTION_TITLES: Record<Exclude<InstanceSection, 'position'>, string> = {
  '3d': '3D POSITION AND VIEW',
  colorEffect: 'COLOR EFFECT',
  display: 'DISPLAY',
  looping: 'LOOPING',
  tracking: 'TRACKING',
  filters: 'FILTERS',
};

/** O que a seção COLOR EFFECT precisa: o que mostrar e os gestos. */
interface ColorEffectProps {
  view: ColorEffectView;
  onChange?: (change: ColorEffectChange) => void;
  onDrag?: (phase: 'begin' | 'end') => void;
}

/** O conteúdo das seções de uma instância: só a aparência, sem função ainda (Filters, Display, Looping, Tracking e 3D); o Color Effect é. */
/** O que as seções LOOPING e TRACKING mostram e o gesto de cada campo. */
interface InstanceFieldsProps {
  looping: LoopingView | null;
  tracking: ButtonTracking | null;
  onChange?: (change: InstanceChange) => void;
}

/** O campo First: o rascunho é do painel; Enter e perder o foco depois de digitar confirmam, Esc descarta. */
function FirstField({ first, onCommit }: { first: number; onCommit: (text: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  // Esc descarta: o blur disparado em seguida enxerga o rascunho antigo no closure, então o cancelamento vai numa ref.
  const cancelled = useRef(false);
  const commit = () => {
    if (cancelled.current) {
      cancelled.current = false;
      return;
    }
    if (draft === null) return;
    const text = draft;
    setDraft(null);
    onCommit(text);
  };
  return (
    <input
      className="prop-edit first-field"
      aria-label="First"
      data-prop="first-frame"
      value={draft ?? String(first)}
      onChange={(e) => setDraft(e.target.value)}
      onFocus={(e) => e.currentTarget.select()}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commit();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          cancelled.current = true;
          setDraft(null);
          e.currentTarget.blur();
          cancelled.current = false;
        }
      }}
      onBlur={commit}
    />
  );
}

const TRACKING_OPTIONS: readonly { value: ButtonTracking; label: string }[] = [
  { value: 'button', label: 'Track as Button' },
  { value: 'menuItem', label: 'Track as Menu Item' },
];

/** O que a seção FILTERS do campo de texto leva do painel (sem Blending nem Cache, que o texto não tem). */
const filtersSectionProps = ({ onBlend: _onBlend, onCache: _onCache, ...rest }: FiltersPanelProps): Omit<FiltersSectionProps, 'list' | 'blurLocked' | 'onToggleBlurLock'> => rest;

/** O que as seções DISPLAY e FILTERS precisam do App. */
export interface FiltersPanelProps extends Omit<FiltersSectionProps, 'list' | 'blurLocked' | 'onToggleBlurLock'> {
  onBlend: (mode: BlendMode) => void;
  /** Cache as bitmap (o valor já vem do clique, cacheAsBitmapClick). */
  onCache: (on: boolean) => void;
}
interface DisplayProps {
  view: DisplayView | null;
  panel?: FiltersPanelProps;
  blurLocked: boolean;
  onToggleBlurLock: () => void;
}

function InstanceSectionBody({ section, colorEffect, fields, display }: { section: Exclude<InstanceSection, 'position'>; colorEffect: ColorEffectProps; fields: InstanceFieldsProps; display: DisplayProps }) {
  switch (section) {
    case '3d':
      return (
        <>
          <div className="prop-row"><span className="prop-label">X:</span><span className="prop-value">0.00</span><span className="prop-label">Y:</span><span className="prop-value">0.00</span></div>
          <div className="prop-row"><span className="prop-label">Z:</span><span className="prop-value">0.00</span></div>
          <div className="prop-row"><span className="prop-label">W:</span><span className="prop-value">0.00</span><span className="prop-label">H:</span><span className="prop-value">0.00</span></div>
          <div className="prop-row"><span className="prop-label wide">Perspective angle:</span><span className="prop-value">55.0</span></div>
          <div className="prop-row"><span className="prop-label wide">Vanishing point:</span><span className="prop-value">275.0 x 200.0</span><button className="small-button" disabled>Reset</button></div>
        </>
      );
    case 'colorEffect':
      return <ColorEffectSection view={colorEffect.view} onChange={(c) => colorEffect.onChange?.(c)} onDrag={(p) => colorEffect.onDrag?.(p)} />;
    case 'display':
      return <DisplaySection blend={display.view ? display.view.blend : 'normal'} onBlend={(mode) => display.panel?.onBlend(mode)} cache={display.view ? display.view.cache : false} onCache={(on) => display.panel?.onCache(on)} />;
    case 'looping':
      return (
        <>
          <div className="prop-row">
            <span className="prop-label">Options:</span>
            <select aria-label="Looping options" data-prop="loop-options" disabled={!fields.looping} value={fields.looping?.mode ?? 'loop'} onChange={(e) => fields.onChange?.({ kind: 'loop', mode: e.target.value as LoopMode })}>
              {LOOP_OPTIONS.map((o) => (
                <option key={o.mode} value={o.mode}>{o.label}</option>
              ))}
            </select>
          </div>
          <div className="prop-row">
            <span className="prop-label">First:</span>
            <FirstField key={fields.looping?.first ?? 1} first={fields.looping?.first ?? 1} onCommit={(text) => fields.onChange?.({ kind: 'firstFrame', first: parseFirstFrame(text) })} />
          </div>
        </>
      );
    case 'tracking':
      return (
        <div className="prop-row">
          <span className="prop-label">Options:</span>
          <select aria-label="Tracking options" data-prop="tracking" disabled={!fields.tracking} value={fields.tracking ?? 'button'} onChange={(e) => fields.onChange?.({ kind: 'tracking', tracking: e.target.value as ButtonTracking })}>
            {TRACKING_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
        </div>
      );
    case 'filters': {
      const { onBlend: _onBlend, onCache: _onCache, ...rest } = display.panel ?? ({} as Partial<FiltersPanelProps>);
      if (!display.panel) {
        return (
          <>
            <div className="prop-row"><span className="prop-label wide">Property</span><span className="prop-label wide">Value</span></div>
            <div className="prop-row prop-note">No filters</div>
          </>
        );
      }
      return <FiltersSection {...(rest as Omit<FiltersPanelProps, 'onBlend' | 'onCache'>)} list={display.view ? display.view.filters : []} blurLocked={display.blurLocked} onToggleBlurLock={display.onToggleBlurLock} />;
    }
  }
}

/**
 * Properties de uma instância de símbolo selecionada: o ícone do tipo, o nome da instância (Movie Clip e Button,
 * inerte), a lista do tipo (mostra e fica inerte), "Instance of: <nome>" com Swap..., POSITION AND SIZE (X/Y = registro, W/H = caixa) e as seções do
 * tipo, fechadas e inertes (Filters aberta, sem linhas). Duas instâncias: ícone misto, tipo vazio, "Instance of: ---", Swap desabilitado e só Color Effect.
 */
function InstanceProperties(
  props: {
    target: Extract<PropertiesTarget, { kind: 'instance' | 'instances' }>;
    onSetPosition?: (x?: number, y?: number) => void;
    onSwap?: () => void;
    onColorEffect?: (change: ColorEffectChange) => void;
    onColorEffectDrag?: (phase: 'begin' | 'end') => void;
    onInstanceChange?: (change: InstanceChange) => void;
    filtersPanel?: FiltersPanelProps;
    blurLocked: boolean;
    onToggleBlurLock: () => void;
    /** As seções abertas: estado do painel (abrir Color Effect numa instância continua aberto ao selecionar outra). */
    openSections: ReadonlySet<InstanceSection>;
    onToggleSection: (section: InstanceSection, open: boolean) => void;
  } & SizeProps,
) {
  const t = props.target;
  const single = t.kind === 'instance';
  const type: SymbolType | 'mixed' = single ? t.type : 'mixed';
  // Várias instâncias só Movie Clip ou Button mostram também DISPLAY e FILTERS.
  const all = single ? INSTANCE_SECTIONS[type as SymbolType] : instancesSections(t.display ? ['movieClip'] : ['graphic']);
  const sections = all.filter((s): s is Exclude<InstanceSection, 'position'> => s !== 'position');
  return (
    <>
      <div className="prop-target instance-header">
        <span className="prop-target-tool">{single ? SYMBOL_ICONS[t.type] : Icon.symbolMixed}</span>
        {single && t.type !== 'graphic' ? <input className="prop-name" aria-label="Instance name" placeholder="<Instance Name>" readOnly /> : null}
      </div>
      <div className="prop-row">
        <select
          aria-label="Instance type"
          data-prop="instance-type"
          disabled={!single}
          value={single ? t.type : ''}
          onChange={(e) => single && props.onInstanceChange?.({ kind: 'type', type: e.target.value as SymbolType })}
        >
          {!single && <option value="" />}
          {SYMBOL_TYPES.map((s) => (
            <option key={s} value={s}>
              {SYMBOL_TYPE_LABELS[s]}
            </option>
          ))}
        </select>
      </div>
      <div className="prop-row instance-instance-of">
        <span>Instance of: {single ? t.symbolName : '---'}</span>
        <button className="small-button" disabled={!single} onClick={props.onSwap}>Swap...</button>
      </div>
      <PositionAndSize box={t.box} position={single ? t.position : undefined} onSetPosition={props.onSetPosition} onSetSize={props.onSetSize} locked={props.locked} onToggleLock={props.onToggleLock} />
      {sections.map((section) => (
        <details
          key={section} className="prop-section" open={props.openSections.has(section)}
          onToggle={(e) => e.currentTarget.open !== props.openSections.has(section) && props.onToggleSection(section, e.currentTarget.open)}
        >
          <summary>{SECTION_TITLES[section]}</summary>
          <InstanceSectionBody
            section={section}
            colorEffect={{ view: t.colorEffect, onChange: props.onColorEffect, onDrag: props.onColorEffectDrag }}
            fields={{ looping: single ? t.looping : null, tracking: single ? t.tracking : null, onChange: props.onInstanceChange }}
            display={{ view: t.display, panel: props.filtersPanel, blurLocked: props.blurLocked, onToggleBlurLock: props.onToggleBlurLock }}
          />
        </details>
      ))}
    </>
  );
}

/**
 * Properties de um bitmap selecionado: o ícone, "Bitmap", o botão Edit desabilitado (a edição de bitmap está fora do
 * escopo), "Instance of: <nome>" com Swap... (abre a janela Swap Bitmap; desabilitado com dois ou mais bitmaps) e POSITION AND SIZE (X/Y = o registro, W/H = a caixa); sem Color Effect nem Display.
 */
function BitmapProperties(props: { target: Extract<PropertiesTarget, { kind: 'bitmap' }>; onSetPosition?: (x?: number, y?: number) => void; onSwap?: () => void } & SizeProps) {
  const t = props.target;
  return (
    <>
      <div className="prop-target instance-header">
        <span className="prop-target-tool">{Icon.bitmap}</span>
        <div className="prop-target-kind">Bitmap</div>
        <button className="small-button" disabled aria-label="Edit bitmap">Edit...</button>
      </div>
      <div className="prop-row instance-instance-of">
        <span>Instance of: {t.itemName}</span>
        <button className="small-button" disabled={!t.single} onClick={props.onSwap}>Swap...</button>
      </div>
      <PositionAndSize box={t.box} position={t.position} onSetPosition={props.onSetPosition} onSetSize={props.onSetSize} locked={props.locked} onToggleLock={props.onToggleLock} />
    </>
  );
}

/**
 * Properties de um vídeo embutido selecionado: o ícone, "Embedded Video", o nome da instância (só leitura), "Instance of: <item>" com Swap... desabilitado,
 * "Source: <item> (embedded)", a linha do tamanho e da duração do vídeo e POSITION AND SIZE (X/Y = o registro, W/H = a caixa).
 */
function VideoProperties(props: { target: Extract<PropertiesTarget, { kind: 'video' }>; onSetPosition?: (x?: number, y?: number) => void } & SizeProps) {
  const t = props.target;
  return (
    <>
      <div className="prop-target instance-header">
        <span className="prop-target-tool">{Icon.video}</span>
        <div className="prop-target-kind">Embedded Video</div>
        <input className="prop-name" aria-label="Instance name" placeholder="<Instance Name>" value={t.single ? t.name : ''} readOnly />
      </div>
      <div className="prop-row instance-instance-of">
        <span>Instance of: {t.itemName}</span>
        <button className="small-button" disabled>Swap...</button>
      </div>
      <div className="prop-row"><span className="prop-label">Source: {t.itemName} (embedded)</span></div>
      {t.info ? <div className="prop-row"><span className="prop-label">{videoInfoText(t.info)}</span></div> : null}
      <PositionAndSize box={t.box} position={t.position} onSetPosition={props.onSetPosition} onSetSize={props.onSetSize} locked={props.locked} onToggleLock={props.onToggleLock} />
    </>
  );
}

const LABEL_TYPES: readonly { type: FrameLabelType; text: string }[] = [
  { type: 'name', text: 'Name' },
  { type: 'comment', text: 'Comment' },
  { type: 'anchor', text: 'Anchor' },
];

/**
 * Properties de um quadro selecionado na Timeline: a seção LABEL com Name e Type de verdade
 * (Enter, perder o foco e cada troca de Type gravam um passo "Frame Property"; Esc descarta) e a SOUND, ainda sem função.
 * O rascunho do Name é do painel; o texto de antes do foco é o do modelo (`label.text`, com "//" num Comment).
 */
/**
 * O Properties de uma tela: "Screen", o nome da instância e SCREEN OPTIONS (Class, Registration, Autosnap).
 * O nome da instância renomeia a tela (como o duplo clique no painel); o ponto de registro e os parâmetros de componente ficam como dado (ActionScript, fora do escopo).
 */
function ScreenProperties({ view, onRename }: { view: ScreenPropertiesView; onRename?: (name: string) => boolean }) {
  const unavailable = useContext(UnavailableContext);
  return (
    <>
      <div className="prop-target">
        <span className="prop-target-tool">{Icon.screen}</span>
        <div>
          <div className="prop-target-kind">Screen</div>
        </div>
      </div>
      <div className="prop-row">
        {view.many ? (
          <input className="prop-edit wide" aria-label="Screen instance name" placeholder="<Instance Name>" value="" readOnly />
        ) : (
          <ScreenNameInput className="prop-edit wide" label="Screen instance name" value={view.instanceName} onCommit={(name) => onRename?.(name) ?? true} />
        )}
      </div>
      <div className="prop-row"><span className="prop-label">{view.name}</span></div>
      <details open className="prop-section">
        <summary>SCREEN OPTIONS</summary>
        {!unavailable.rows.has('screen.class') && <div className="prop-row"><span className="prop-label">Class:</span><input className="prop-edit wide" aria-label="Screen class" value={view.className} readOnly /></div>}
        <div className="prop-row">
          <span className="prop-label">Registration:</span>
          <span className="prop-registration" aria-label="Registration">
            {Array.from({ length: 9 }, (_, i) => (
              <span key={i} className="prop-registration-dot" />
            ))}
          </span>
        </div>
        <div className="prop-row"><label><input type="checkbox" checked={view.autoSnap} readOnly disabled />Autosnap</label></div>
      </details>
    </>
  );
}

function FrameProperties({ label, labelKey, onLabel, tween, onTween, onTweenLive, onTweenDrag, sound, onSound, onSoundLive, onSoundDrag, onSoundEnvelope }: { label?: LabelField | null; labelKey?: string; onLabel?: (edit: LabelEdit) => void; tween?: TweenField | null; onTween?: (edit: TweenEdit) => void; onTweenLive?: (edit: TweenEdit) => void; onTweenDrag?: (phase: 'begin' | 'end') => void; sound?: SoundField | null; onSound?: (edit: SoundEdit) => void; onSoundLive?: (edit: SoundEdit) => void; onSoundDrag?: (phase: 'begin' | 'end') => void; onSoundEnvelope?: (effect?: SoundEffect) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  // O Name só grava no keyframe para o qual foi digitado: se o aperto noutra célula já mudou a seleção, perder o foco descarta.
  const focusKey = useRef<string | undefined>(undefined);
  const currentKey = useRef(labelKey);
  currentKey.current = labelKey;
  const shown = draft ?? label?.text ?? '';
  const commit = () => {
    if (draft === null) return;
    setDraft(null);
    onLabel?.({ kind: 'text', text: draft });
  };
  return (
    <>
      <div className="prop-target">
        <span className="prop-target-tool">{Icon.frameStrip}</span>
        <div>
          <div className="prop-target-kind">Frame</div>
        </div>
      </div>
      <details open className="prop-section">
        <summary>LABEL</summary>
        <div className="prop-row"><span className="prop-label">Name:</span><input
            className="prop-edit wide"
            aria-label="Frame label"
            value={shown}
            disabled={!label || label.keyframes === 0}
            onFocus={() => {
              focusKey.current = currentKey.current;
            }}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                commit();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                setDraft(null);
                e.currentTarget.blur();
              }
            }}
            onBlur={() => (focusKey.current === currentKey.current ? commit() : setDraft(null))}
          />
        </div>
        <div className="prop-row">
          <span className="prop-label">Type:</span>
          <select aria-label="Label type" disabled={!label?.typeEnabled} value={label?.type ?? 'name'} onChange={(e) => onLabel?.({ kind: 'type', type: e.target.value as FrameLabelType })}>
            {LABEL_TYPES.map((t) => (
              <option key={t.type} value={t.type}>{t.text}</option>
            ))}
          </select>
        </div>
      </details>
      {tween && <TweenSection field={tween} onChange={onTween} onLive={onTweenLive} onDrag={onTweenDrag} />}
      {sound && <SoundSection field={sound} onChange={onSound} onLive={onSoundLive} onDrag={onSoundDrag} onEditEnvelope={onSoundEnvelope} />}
    </>
  );
}

/** Texto do Properties do documento, posto pelo canto de cima da caixa dos glifos; `right` ancora a borda direita (rótulos alinhados à direita). */
function DocText(p: { id: string; x: number; y: number; right?: number; className?: string; children: ReactNode }) {
  const style: CSSProperties = p.right === undefined ? { left: p.x, top: p.y - 2 } : { left: p.right - 80, width: 80, textAlign: 'right', top: p.y - 2 };
  return <span className={`doc-text${p.className ? ` ${p.className}` : ''}`} style={style} data-layout={p.id}>{p.children}</span>;
}

/** A amostra Stage: abre o seletor com a grade, o hex e o System color picker (sem "No color" nem Alpha); a cor muda na hora. */
function StageColorButton({ color, onPick, top, blank = false }: { color: string; onPick?: (hex: string) => void; top: number; blank?: boolean }) {
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  // O clique na própria amostra com o seletor aberto o fecha: o aperto já o fechou "fora" e o clique logo depois não o reabre.
  const closedAt = useRef(0);
  const pickRef = useRef(onPick);
  pickRef.current = onPick;
  return (
    <>
      <button
        ref={button}
        type="button"
        className="chip stage-chip"
        style={{ background: blank ? 'var(--panel-border)' : color, top }}
        disabled={blank}
        data-layout="props.stage.color"
        title="Stage color"
        aria-label="Stage color"
        onClick={() => {
          if (performance.now() - closedAt.current < 250) return;
          setAnchor(button.current!.getBoundingClientRect());
        }}
      />
      {anchor && (
        <ColorPicker
          anchor={anchor}
          current={color}
          noColorEnabled={false}
          hideAlpha
          hideNoColor
          onPick={(hex) => {
            setAnchor(null);
            if (hex) pickRef.current?.(hex);
          }}
          onClose={() => {
            closedAt.current = performance.now();
            setAnchor(null);
          }}
        />
      )}
    </>
  );
}

/** Properties do documento: o que aparece sem seleção e sem ferramenta de desenho (Publish e Properties), nas posições do original (palette de 278x545). */
function DocumentProperties(props: {
  doc: Doc;
  docName: string;
  sections?: Readonly<Record<PropertiesSection, boolean>>;
  onToggleSection?: (section: PropertiesSection) => void;
  onEditProfile?: () => void;
  onEditSize?: () => void;
  onFrameRate?: (fps: number) => void;
  onScrubFrameRate?: (phase: 'begin' | 'move' | 'end', fps: number) => void;
  onStageColor?: (hex: string) => void;
  /** Sem documento: o painel "Document" em branco (FPS "-", Size "--- x ---", Edit... e Stage sem ação). */
  blank?: boolean;
}) {
  const { doc, blank = false } = props;
  const unavailable = useContext(UnavailableContext);
  const open = props.sections ?? { publish: true, properties: true };
  const sep = (id: string, top: number) => <div className="doc-sep" style={{ top }} data-layout={id} />;
  // A seção PUBLISH sem as linhas escondidas (Script, Class, AIR): as posições vêm do core; sem nada escondido são as de hoje.
  const layout = publishSectionLayout(unavailable.rows);
  const dyOf = (row: PublishRow): number | null => layout.rows.find((r) => r.row === row)?.dy ?? null;
  const sepTop = (id: string): number | null => layout.seps.find((s) => s.id === id)?.top ?? null;
  const section = (id: PropertiesSection, top: number, label: string) => (
    <div className="doc-section clickable" style={{ top }} data-layout={`props.${id}.header`} data-open={open[id]} onClick={() => props.onToggleSection?.(id)}>
      <span className={`doc-triangle icon-box${open[id] ? '' : ' collapsed'}`} data-layout={`props.${id}.triangle`}>{open[id] ? Icon.sectionOpen : Icon.sectionClosed}</span>
      <span className="doc-section-label" data-layout={`props.${id}.label`}>{label}</span>
    </div>
  );
  // PUBLISH recolhida: a seção PROPERTIES sobe, com o que tem dentro (as posições abaixo são as da PUBLISH aberta).
  const up = open.publish ? layout.bodyHeight - PUBLISH_BODY_HEIGHT : -PUBLISH_BODY_HEIGHT;
  const at = (top: number) => top + up;
  return (
    <>
      <div className="prop-target">
        <span className="prop-target-icon" data-layout="props.doc.icon"><BrandLogo size={36} /></span>
        <DocText id="props.doc.type" x={73} y={12}>Document</DocText>
        <DocText id="props.doc.name" x={73} y={40} className="dim">{props.docName}</DocText>
      </div>
      {sep('props.sep0', 62)}
      {section('publish', 63, 'PUBLISH')}
      {open.publish && (
        <>
          {dyOf('player') !== null && (
            <>
              <DocText id="props.player.label" x={0} y={91 + dyOf('player')!} right={68} className="dim">Player:</DocText>
              <DocText id="props.player.value" x={73} y={91 + dyOf('player')!}>{playerLabel(publishSettingsOf(doc))}</DocText>
            </>
          )}
          {dyOf('script') !== null && (
            <>
              <DocText id="props.script.label" x={0} y={118 + dyOf('script')!} right={67} className="dim">Script:</DocText>
              <DocText id="props.script.value" x={73} y={118 + dyOf('script')!}>{scriptLabel(publishSettingsOf(doc))}</DocText>
            </>
          )}
          {sepTop('props.sep1') !== null && sep('props.sep1', sepTop('props.sep1')!)}
          {dyOf('class') !== null && (
            <>
              <DocText id="props.class.label" x={0} y={146 + dyOf('class')!} right={68} className="dim">Class:</DocText>
              <span className="doc-field doc-field-class" style={{ left: 73, top: 143 + dyOf('class')! }} data-layout="props.class.field">
                <input className="doc-class-edit" data-layout="props.class.edit" disabled aria-label="Document class" />
              </span>
              <button className="doc-class-button" style={dyOf('class')! === 0 ? undefined : { top: 146 + dyOf('class')! }} data-layout="props.class.button" disabled aria-label="Edit class definition" />
            </>
          )}
          {sepTop('props.sep2') !== null && sep('props.sep2', sepTop('props.sep2')!)}
          {dyOf('profile') !== null && (
            <>
              <DocText id="props.profile.label" x={0} y={176 + dyOf('profile')!} right={67} className="dim">Profile:</DocText>
              <DocText id="props.profile.value" x={73} y={176 + dyOf('profile')!}>Default</DocText>
              <button className="doc-edit" style={{ top: 173 + dyOf('profile')! }} data-layout="props.profile.edit" disabled={blank} onClick={props.onEditProfile}>Edit...</button>
            </>
          )}
          {sepTop('props.sep3') !== null && sep('props.sep3', sepTop('props.sep3')!)}
          {dyOf('air') !== null && (
            <>
              <DocText id="props.air.label" x={49} y={207 + dyOf('air')!} className="dim">AIR Settings</DocText>
              <button className="doc-edit" style={{ top: 203 + dyOf('air')! }} data-layout="props.air.edit" disabled>Edit...</button>
            </>
          )}
        </>
      )}
      {section('properties', at(228), 'PROPERTIES')}
      {open.properties && (
        <>
          <DocText id="props.fps.label" x={0} y={at(257)} right={68} className="dim">FPS:</DocText>
          {blank ? (
            <DocText id="props.fps.value" x={75} y={at(257)}>-</DocText>
          ) : (
            <FrameRateHotText
              value={doc.frameRate}
              format={formatPropertiesFps}
              layout="props.fps.value"
              className="doc-text link"
              style={{ left: 75, top: at(257) - 2 }}
              onCommit={(fps) => props.onFrameRate?.(fps)}
              onScrub={(phase, fps) => props.onScrubFrameRate?.(phase, fps)}
            />
          )}
          {sep('props.sep4', at(276))}
          <DocText id="props.size.label" x={0} y={at(286)} right={67} className="dim">Size:</DocText>
          <DocText id="props.size.value" x={73} y={at(286)}>{blank ? '--- x ---' : formatSizeLine(doc)}</DocText>
          <button className="doc-edit" style={{ top: at(281) }} data-layout="props.size.edit" disabled={blank} onClick={props.onEditSize}>Edit...</button>
          {sep('props.sep5', at(302))}
          <DocText id="props.stage.label" x={0} y={at(314)} right={68} className="dim">Stage:</DocText>
          <StageColorButton color={doc.backgroundColor} onPick={props.onStageColor} top={at(311)} blank={blank} />
        </>
      )}
    </>
  );
}

/**
 * Properties | Library. O painel de Properties é o que `propertiesPanel` (core) escolhe: a seleção vence a ferramenta ativa (Group, Shape ou
 * Drawing object, mesmo com a Rectangle ativa); sem seleção, o painel da ferramenta de desenho (Fill and Stroke) ou o do documento.
 */
export function PropertiesPanel(props: PropertiesProps) {
  const { doc } = props;
  // Cadeado de proporção do W/H: aberto por padrão (como o original). É o Constrain do painel Transform, um estado só do programa que vem do App.
  // As seções abertas do Properties de uma instância: de começo só Filters (as outras fechadas, como no original do usuário); estado do painel.
  const [blurLocked, setBlurLocked] = useState(true);
  const [openSections, setOpenSections] = useState<ReadonlySet<InstanceSection>>(() => new Set<InstanceSection>(['filters']));
  const toggleSection = (section: InstanceSection, open: boolean) =>
    setOpenSections((s) => {
      const next = new Set(s);
      if (open) next.add(section);
      else next.delete(section);
      return next;
    });
  const size: SizeProps = { onSetSize: props.onSetSize, locked: props.constrain, onToggleLock: props.onToggleConstrain };
  const properties = () => {
    if (props.noDocument) return <DocumentProperties doc={doc} docName="" blank sections={props.sections} onToggleSection={props.onToggleSection} />;
    const target = props.target ?? null;
    // Com um campo de texto escolhido ou em edição, ou a Text sem nada escolhido, o painel é o do texto (a Timeline com quadros escolhidos o vence).
    if (props.text && !props.frame) {
      const t = props.text;
      return (
        <TextProperties
          view={t.view}
          fontList={t.fontList}
          onFamily={t.onFamily}
          barColor={props.toolbar.fillColor}
          renderColor={(color, onPick) => (
            <ColorChip color={color} title="Text color" target="fill" className="chip" noColorEnabled={false} alpha={alphaOf(color)} onPick={(hex) => hex && onPick(hex)} />
          )}
          position={t.box ? <PositionAndSize box={t.box} position={t.position ?? undefined} onSetPosition={props.onSetPosition} {...size} /> : undefined}
          onChange={t.onChange}
          filters={props.filtersPanel ? { ...filtersSectionProps(props.filtersPanel), list: t.filterList, blurLocked, onToggleBlurLock: () => setBlurLocked((v) => !v) } : undefined}
        />
      );
    }
    // O tipo do alvo vem do próprio `kind` que propertiesPanel devolve para a seleção.
    switch (propertiesPanel(target, props.activeTool, props.frame, !!props.screen)) {
      case 'screen':
        return <ScreenProperties view={props.screen!} onRename={props.onScreenRename} />;
      case 'frame':
        return <FrameProperties label={props.frameLabel} labelKey={props.frameLabelKey} onLabel={props.onFrameLabel} tween={props.frameTween} onTween={props.onFrameTween} onTweenLive={props.onFrameTweenLive} onTweenDrag={props.onFrameTweenDrag} sound={props.frameSound} onSound={props.onFrameSound} onSoundLive={props.onFrameSoundLive} onSoundDrag={props.onFrameSoundDrag} onSoundEnvelope={props.onFrameSoundEnvelope} />;
      case 'shape':
        return <ShapeProperties target={target as Extract<PropertiesTarget, { kind: 'shape' }>} toolbar={props.toolbar} onOpenStrokeDialog={props.onOpenStrokeDialog} onSetPosition={props.onSetPosition} onPaint={props.onPaint} onPaintGesture={props.onPaintGesture} onMiterField={props.onMiterField} {...size} />;
      case 'drawingObject':
        return <DrawingObjectProperties target={target as Extract<PropertiesTarget, { kind: 'drawingObject' }>} toolbar={props.toolbar} onOpenStrokeDialog={props.onOpenStrokeDialog} onSetPosition={props.onSetPosition} onPaint={props.onPaint} onPaintGesture={props.onPaintGesture} onMiterField={props.onMiterField} {...size} />;
      case 'group':
        return <GroupProperties box={target!.box} onSetPosition={props.onSetPosition} {...size} />;
      case 'instance':
      case 'instances':
        return <InstanceProperties target={target as Extract<PropertiesTarget, { kind: 'instance' | 'instances' }>} onSetPosition={props.onSetPosition} onSwap={props.onSwap} onColorEffect={props.onColorEffect} onColorEffectDrag={props.onColorEffectDrag} onInstanceChange={props.onInstanceChange} filtersPanel={props.filtersPanel} blurLocked={blurLocked} onToggleBlurLock={() => setBlurLocked((v) => !v)} openSections={openSections} onToggleSection={toggleSection} {...size} />;
      case 'bitmap':
        return <BitmapProperties target={target as Extract<PropertiesTarget, { kind: 'bitmap' }>} onSetPosition={props.onSetPosition} onSwap={props.onSwap} {...size} />;
      case 'video':
        return <VideoProperties target={target as Extract<PropertiesTarget, { kind: 'video' }>} onSetPosition={props.onSetPosition} {...size} />;
      case 'text':
      case 'textTool':
        // O painel do texto vem de `props.text` (acima); sem ele não há o que mostrar.
        return null;
      case 'tool':
        return <ToolProperties {...props} />;
      case 'document':
        return <DocumentProperties doc={doc} docName={props.docName} sections={props.sections} onToggleSection={props.onToggleSection} onEditProfile={props.onOpenPublishSettings} onEditSize={props.onEditSize} onFrameRate={props.onFrameRate} onScrubFrameRate={props.onScrubFrameRate} onStageColor={props.onStageColor} />;
    }
  };
  return (
    <>
      <PanelBody panel="properties"><RulerUnitContext.Provider value={rulerUnitOf(doc)}>{properties()}</RulerUnitContext.Provider></PanelBody>
      {props.library}
    </>
  );
}

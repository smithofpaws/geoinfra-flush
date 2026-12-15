// O Hinting padrão do traço novo: a opção das Preferences decide o Hinting da barra e as ferramentas de traço desenham com ele.
import { describe, expect, it } from 'vitest';
import { shapeFromDrag } from './drawingTools';
import { inkBottle } from './paint';
import { penSegmentShape } from './pen';
import { pencilShape } from './pencil';
import { FACTORY_PREFERENCES, strokeHintingAfterPrefs, withThemePref, type Preferences } from './preferences';
import { DEFAULT_TOOLBAR, repaintFrameSelection, toolbarAfter, toolbarStrokeSummary, toolbarStyle, toolbarWithHinting, type ToolbarPaint } from './repaint';
import { lift, partsAt } from './selection';
import { rectangleShape, type Shape, type Stroke } from './shape';
import type { Point } from './geometry';

/** Congela fundo: nada da entrada pode ser tocado. */
function deepFreeze<T>(o: T): T {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v);
  }
  return o;
}

const withOption = (strokeHinting: boolean, enabled = true): Preferences => ({ ...FACTORY_PREFERENCES, extras: { ...FACTORY_PREFERENCES.extras, enabled, options: { ...FACTORY_PREFERENCES.extras.options, strokeHinting } } });

/** O que o App faz no `applied` das Preferences: troca o Hinting da barra só quando a regra pede. */
function barAfterPrefs(bar: ToolbarPaint, prev: Preferences, next: Preferences, startup = false): ToolbarPaint {
  const hinting = strokeHintingAfterPrefs(prev, next, startup);
  return hinting === null ? bar : toolbarWithHinting(bar, hinting);
}

/** A barra de quando o programa abre com as preferências `p` (a barra nasce como DEFAULT_TOOLBAR). */
const startBar = (p: Preferences = FACTORY_PREFERENCES): ToolbarPaint => barAfterPrefs(DEFAULT_TOOLBAR, p, p, true);

const strokesOf = (s: Shape | null): Stroke[] => {
  expect(s).not.toBeNull();
  return s!.edges.flatMap((e) => (e.stroke ? [e.stroke] : []));
};
const hinted = (s: Shape | null): boolean => {
  const strokes = strokesOf(s);
  return strokes.length > 0 && strokes.every((t) => t.hinting === true);
};
const plain = (s: Shape | null): boolean => {
  const strokes = strokesOf(s);
  return strokes.length > 0 && strokes.every((t) => !('hinting' in t));
};

const R = { left: 10, top: 10, right: 210, bottom: 110 };
const PENCIL_PATH: Point[] = Array.from({ length: 41 }, (_, i): Point => [10 + i * 5, 50]);
const SEGMENT: [Point, Point, Point, Point] = [[10, 10], [10, 10], [110, 10], [110, 10]];

/** Cada ferramenta de traço desenha com a barra dada. */
const drawAll = (bar: ToolbarPaint): Record<string, Shape | null> => ({
  line: shapeFromDrag('line', [10, 10], [200, 10], false, toolbarStyle(bar, 'line')),
  rectangle: shapeFromDrag('rectangle', [10, 10], [200, 100], false, toolbarStyle(bar, 'rectangle')),
  oval: shapeFromDrag('oval', [10, 10], [200, 100], false, toolbarStyle(bar, 'oval')),
  pencil: pencilShape(PENCIL_PATH, 'straighten', toolbarStyle(bar, 'pencil').stroke!),
  pen: penSegmentShape(SEGMENT, toolbarStyle(bar, 'pen').stroke!, null),
  inkBottle: inkBottle(rectangleShape(R, { color: '#ff0000' }, null), [100, 60], toolbarStyle(bar, 'inkBottle').stroke!, 2),
});

describe('Hinting padrão do traço: a barra', () => {
  it('toolbarWithHinting: só o Hinting muda; o mesmo objeto quando já é o valor', () => {
    const base = [{ kind: 'strokeColor', color: '#ff0000' }, { kind: 'thickness', thickness: 4 }, { kind: 'strokePattern', pattern: { kind: 'dashed', dash: 8, gap: 3 }, thickness: 4 }] as const;
    const bar = deepFreeze(base.reduce((t, change) => toolbarAfter(t, change), DEFAULT_TOOLBAR));
    expect(bar.stroke.hinting).toBe(false);
    const on = toolbarWithHinting(bar, true);
    expect(on).not.toBe(bar);
    expect(on.stroke.hinting).toBe(true);
    // só o Hinting mudou: o resto da barra e do traço é igual (e o mesmo objeto, onde não se mexe)
    expect({ ...on, stroke: { ...on.stroke, hinting: false } }).toEqual(bar);
    expect(on.stroke.dash).toBe(bar.stroke.dash);
    expect(toolbarWithHinting(on, true)).toBe(on);
    expect(toolbarWithHinting(bar, false)).toBe(bar);
    expect(toolbarWithHinting(on, false)).toEqual(bar);
    // o traço padrão do original não muda
    expect(DEFAULT_TOOLBAR.stroke.hinting).toBe(false);
  });

  it('o traço da barra que o Properties mostra com a ferramenta ativa leva o Hinting de partida', () => {
    expect(toolbarStrokeSummary(startBar()).hinting).toBe(true);
    expect(toolbarStrokeSummary(startBar(withOption(false))).hinting).toBe(false);
    expect(toolbarStrokeSummary(startBar(withOption(true, false))).hinting).toBe(false);
    expect(toolbarStrokeSummary(DEFAULT_TOOLBAR).hinting).toBe(false);
  });
});

describe('Hinting padrão do traço: as ferramentas', () => {
  it('Line, Rectangle, Oval, Pencil, Pen e Ink Bottle desenham com o Hinting da barra de partida', () => {
    const shapes = drawAll(startBar());
    expect(Object.keys(shapes)).toEqual(['line', 'rectangle', 'oval', 'pencil', 'pen', 'inkBottle']);
    for (const [tool, shape] of Object.entries(shapes)) expect(hinted(shape), tool).toBe(true);
  });

  it('com a opção desmarcada as ferramentas desenham sem Hinting, como o original', () => {
    for (const [tool, shape] of Object.entries(drawAll(startBar(withOption(false))))) expect(plain(shape), tool).toBe(true);
  });

  it('com Enable Flush specific options desmarcada as ferramentas desenham sem Hinting, como o original', () => {
    const prefs = withOption(true, false);
    expect(prefs.extras.options.strokeHinting).toBe(true);
    for (const [tool, shape] of Object.entries(drawAll(startBar(prefs)))) expect(plain(shape), tool).toBe(true);
    // a barra de documento novo sem preferências também é a do original
    for (const [tool, shape] of Object.entries(drawAll(DEFAULT_TOOLBAR))) expect(plain(shape), tool).toBe(true);
  });

  it('o Hinting da barra chega a todo estilo de traço', () => {
    const styles = [
      { kind: 'strokePattern', pattern: { kind: 'dashed', dash: 6, gap: 6 }, thickness: 1 },
      { kind: 'strokePattern', pattern: { kind: 'dotted', space: 3 }, thickness: 1 },
      { kind: 'hairline' },
    ] as const;
    for (const change of styles) {
      const bar = toolbarAfter(startBar(), change);
      expect(hinted(shapeFromDrag('line', [10, 10], [200, 10], false, toolbarStyle(bar, 'line'))), change.kind).toBe(true);
    }
  });
});

describe('Hinting padrão do traço: mudar a opção e o Properties', () => {
  it('mudar a opção com a ferramenta ativa vale para o próximo traço; sem mudança efetiva a escolha do Properties fica', () => {
    const line = (bar: ToolbarPaint) => shapeFromDrag('line', [10, 10], [200, 10], false, toolbarStyle(bar, 'line'));
    const on = withOption(true);
    const off = withOption(false);
    let bar = startBar(on);
    expect(hinted(line(bar))).toBe(true);
    // Hinting desmarcado no Properties (a barra acompanha): o traço seguinte nasce sem
    bar = toolbarAfter(bar, { kind: 'strokeHinting', hinting: false });
    expect(plain(line(bar))).toBe(true);
    // um OK das Preferences que não muda o valor efetivo (outro campo) deixa a escolha do Properties
    expect(barAfterPrefs(bar, on, withThemePref(on, 'light'))).toBe(bar);
    expect(barAfterPrefs(bar, on, on)).toBe(bar);
    // desmarcar a opção: o efetivo muda; o próximo traço nasce sem Hinting
    bar = barAfterPrefs(bar, on, off);
    expect(plain(line(bar))).toBe(true);
    // marcar de novo: o próximo traço nasce com Hinting
    bar = barAfterPrefs(bar, off, on);
    expect(hinted(line(bar))).toBe(true);
    // Properties de novo mandando na barra enquanto o efetivo não muda
    bar = toolbarAfter(bar, { kind: 'strokeHinting', hinting: false });
    expect(barAfterPrefs(bar, on, on)).toBe(bar);
    expect(plain(line(bar))).toBe(true);
    // Enable Flush specific options desmarcada: o efetivo muda para false
    bar = barAfterPrefs(toolbarAfter(bar, { kind: 'strokeHinting', hinting: true }), on, withOption(true, false));
    expect(plain(line(bar))).toBe(true);
    // e marcada de novo: volta ao padrão
    bar = barAfterPrefs(bar, withOption(true, false), on);
    expect(hinted(line(bar))).toBe(true);
  });

  it('desmarcar o Hinting de um traço selecionado vale para ele; a barra acompanha', () => {
    const bar = startBar();
    const drawn = shapeFromDrag('line', [10, 10], [200, 10], false, toolbarStyle(bar, 'line'))!;
    expect(hinted(drawn)).toBe(true);
    const content = { shape: drawn, elements: [] };
    const sel = { lifted: lift(drawn, partsAt(drawn, [100, 10], 2, true)!), groups: [] };
    const change = { kind: 'strokeHinting', hinting: false } as const;
    const edit = repaintFrameSelection(content, sel, change)!;
    expect(edit).not.toBeNull();
    expect(plain(edit.selection!.lifted.floating)).toBe(true);
    // a barra acompanha (regra de hoje do Properties) e o próximo traço nasce sem Hinting até a opção mudar de efetivo
    const next = toolbarAfter(bar, change);
    expect(plain(shapeFromDrag('line', [10, 40], [200, 40], false, toolbarStyle(next, 'line')))).toBe(true);
    // o que já existe não muda: a forma desenhada continua com Hinting
    expect(hinted(drawn)).toBe(true);
  });
});

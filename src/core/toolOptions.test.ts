import { describe, expect, it } from 'vitest';
import type { FrameContent, GroupElement } from './document';
import { DEFAULT_BRUSH_OPTIONS } from './brush';
import { DEFAULT_ERASER_OPTIONS, ERASER_MODES, ERASER_TIPS } from './eraser';
import { BRUSH_SIZES } from './freehand';
import { DEFAULT_PENCIL_OPTIONS } from './pencil';
import { groupsOnly, type FrameSelection } from './group';
import { lift, noParts, selectAll } from './selection';
import { emptyShape, lineShape, rectangleShape, type Shape } from './shape';
import {
  BRUSH_MODES,
  BRUSH_SHAPES,
  GAP_SIZES,
  INITIAL_TOOL_OPTION_VALUES,
  OPTION_MENUS,
  PENCIL_MODES,
  TOOL_OPTION_INFO,
  TOOL_OPTIONS,
  TRANSFORM_MODE_ITEMS,
  checkedTransformItem,
  flyoutShift,
  menuChoice,
  nextFreeTransformMode,
  optionEnabled,
  optionPressed,
  selectionHasShape,
  toolOptions,
  type FreeTransformMode,
  type ToolOptionId,
  type ToolOptionValues,
} from './toolOptions';
import { ALL_TOOLS, OBJECT_DRAWING_TOOLS } from './tools';

const RED = { color: '#ff0000' };
const BLACK = { color: '#000000', thickness: 1 };
const rect = (): Shape => rectangleShape({ left: 0, top: 0, right: 40, bottom: 30 }, RED, BLACK);
const group = (shape: Shape): GroupElement => ({ kind: 'group', shape, elements: [] });
const object = (shape: Shape): GroupElement => ({ kind: 'group', shape, elements: [], drawingObject: true });
const looseSelection = (shape: Shape, groups: readonly number[] = []): FrameSelection => ({ lifted: selectAll(shape), groups });

const ANCHOR_TOOLS = ['pen', 'addAnchor', 'deleteAnchor', 'convertAnchor'] as const;
const ALL_IDS = Object.keys(TOOL_OPTION_INFO) as ToolOptionId[];

describe('a tabela da área Options', () => {
  it('toolOptions cobre todas as ferramentas de ALL_TOOLS, sem repetir botão e com no máximo cinco', () => {
    expect(Object.keys(TOOL_OPTIONS).sort()).toEqual(ALL_TOOLS.map((t) => t.id).sort());
    for (const tool of ALL_TOOLS) {
      const ids = TOOL_OPTIONS[tool.id];
      expect(ids.length, `${tool.id}: no máximo cinco`).toBeLessThanOrEqual(5);
      expect(new Set(ids).size, `${tool.id}: sem repetir`).toBe(ids.length);
      expect(toolOptions(tool.id).map((o) => o.id), `${tool.id}: resolvido`).toEqual(ids);
    }
    // Só Brush e Free Transform chegam a cinco; as sem opções deixam a área vazia.
    expect(ALL_TOOLS.filter((t) => TOOL_OPTIONS[t.id].length === 5).map((t) => t.id)).toEqual(['freeTransform', 'brush']);
    for (const id of ['subselection', 'text', 'sprayBrush', 'deco', 'inkBottle', 'eyedropper', 'hand'] as const) expect(toolOptions(id), id).toEqual([]);
  });

  it('todo botão da tabela é de alguma ferramenta; tipo e grupo/menu combinam; o id da tabela é o do botão', () => {
    const used = new Set(ALL_TOOLS.flatMap((t) => TOOL_OPTIONS[t.id]));
    expect([...used].sort()).toEqual([...ALL_IDS].sort());
    for (const id of ALL_IDS) {
      const o = TOOL_OPTION_INFO[id];
      expect(o.id).toBe(id);
      if (o.kind === 'menu') expect(o.menu, `${id}: menu`).toBeDefined();
      else expect(o.menu, `${id}: só menu leva menu`).toBeUndefined();
      if (o.kind === 'exclusive' || o.kind === 'radio') expect(o.group, `${id}: grupo`).toBeDefined();
      else expect(o.group, `${id}: só exclusive e radio levam grupo`).toBeUndefined();
    }
  });

  it('OBJECT_DRAWING_TOOLS e as ferramentas de ponto têm o Object Drawing como primeiro botão', () => {
    const first = new Set([...OBJECT_DRAWING_TOOLS, ...ANCHOR_TOOLS]);
    for (const tool of ALL_TOOLS) {
      expect(toolOptions(tool.id)[0]?.id === 'objectDrawing', tool.id).toBe(first.has(tool.id));
    }
    // O conjunto de quem desenha um Drawing Object não ganhou as de ponto (elas não desenham).
    for (const id of ANCHOR_TOOLS) expect(OBJECT_DRAWING_TOOLS.has(id), id).toBe(id === 'pen');
  });

  it('optionPressed: no máximo um modo da Free Transform, sempre um de Enlarge e Reduce, ação e menu nunca afundam', () => {
    const modes: FreeTransformMode[] = ['rotateSkew', 'scale', 'distort', 'envelope'];
    for (const chosen of [null, ...modes]) {
      const v: ToolOptionValues = { ...INITIAL_TOOL_OPTION_VALUES, freeTransformMode: chosen };
      const pressed = modes.filter((m) => optionPressed(m, v));
      expect(pressed, `modo ${chosen}`).toEqual(chosen ? [chosen] : []);
    }
    for (const zoomReduce of [false, true]) {
      const v: ToolOptionValues = { ...INITIAL_TOOL_OPTION_VALUES, zoomReduce };
      expect([optionPressed('enlarge', v), optionPressed('reduce', v)], `zoomReduce ${zoomReduce}`).toEqual([!zoomReduce, zoomReduce]);
    }
    // Tudo ligado ao máximo: ação e menu continuam soltos.
    const all: ToolOptionValues = {
      ...INITIAL_TOOL_OPTION_VALUES,
      snapToObjects: true, objectDrawing: true, lockFill: true, globalTransform: true, magicWand: true, polygonMode: true, faucet: true,
    };
    for (const id of ALL_IDS) {
      const kind = TOOL_OPTION_INFO[id].kind;
      if (kind === 'push' || kind === 'menu') expect(optionPressed(id, all), id).toBe(false);
    }
    for (const id of ['snapToObjects', 'objectDrawing', 'lockFill', 'globalTransform', 'magicWand', 'polygonMode', 'faucet'] as const) {
      expect(optionPressed(id, all), `${id} ligado`).toBe(true);
      expect(optionPressed(id, { ...all, [id]: false }), `${id} desligado`).toBe(false);
    }
  });

  it('optionEnabled: needsShape segue a seleção e outOfScope nunca habilita', () => {
    for (const id of ALL_IDS) {
      const o = TOOL_OPTION_INFO[id];
      for (const shapeSelected of [false, true]) {
        const expected = o.outOfScope ? false : o.needsShape ? shapeSelected : true;
        expect(optionEnabled(id, shapeSelected), `${id} com forma=${shapeSelected}`).toBe(expected);
      }
    }
    expect(ALL_IDS.filter((id) => TOOL_OPTION_INFO[id].needsShape).sort()).toEqual(['distort', 'envelope', 'smooth', 'straighten']);
    expect(ALL_IDS.filter((id) => TOOL_OPTION_INFO[id].outOfScope).sort()).toEqual(['globalTransform', 'magicWand', 'magicWandSettings']);
  });
});

describe('selectionHasShape', () => {
  it('selectionHasShape: preenchimento solto, traço solto e Drawing Object sim; nada e grupo comum não', () => {
    const shape = rect();
    const fillOnly: Shape = rectangleShape({ left: 0, top: 0, right: 40, bottom: 30 }, RED, null);
    const strokeOnly: Shape = lineShape([0, 0], [40, 30], BLACK);

    expect(selectionHasShape({ shape, elements: [] }, looseSelection(shape))).toBe(true);
    expect(selectionHasShape({ shape: fillOnly, elements: [] }, looseSelection(fillOnly))).toBe(true);
    expect(selectionHasShape({ shape: strokeOnly, elements: [] }, looseSelection(strokeOnly))).toBe(true);
    // Um traço levantado sozinho, sem nenhum preenchimento: o retângulo com só o traço selecionado.
    const onlyStroke: FrameSelection = { lifted: lift(shape, { fills: new Set(), strokes: new Set(shape.edges.map((_, i) => i)) }), groups: [] };
    expect(selectionHasShape({ shape, elements: [] }, onlyStroke)).toBe(true);

    // Drawing Object sozinho, ou com um grupo comum ao lado.
    const content: FrameContent = { shape: emptyShape(), elements: [group(rect()), object(rect())] };
    expect(selectionHasShape(content, groupsOnly(emptyShape(), [1]))).toBe(true);
    expect(selectionHasShape(content, groupsOnly(emptyShape(), [0, 1]))).toBe(true);

    // Nada selecionado e grupo comum: não.
    expect(selectionHasShape({ shape, elements: [] }, { lifted: lift(shape, noParts()), groups: [] })).toBe(false);
    expect(selectionHasShape(content, groupsOnly(emptyShape(), [0]))).toBe(false);
    // Grupo comum com forma solta selecionada junto (seleção mista): há forma solta, habilita (diferença aceita 4).
    expect(selectionHasShape({ shape, elements: [group(rect())] }, looseSelection(shape, [0]))).toBe(true);
  });
});

describe('os menus e a escolha marcada', () => {
  it('menuChoice acha a escolha atual: Pencil Mode Smooth, Brush Size 16, Eraser Shape square 10', () => {
    const v: ToolOptionValues = {
      ...INITIAL_TOOL_OPTION_VALUES,
      pencilMode: 'smooth',
      brushSize: 16,
      eraserTip: { kind: 'square', size: 10 },
      brushMode: 'behind',
      brushShape: 'diagonal45',
      gapSize: 'large',
      eraserMode: 'inside',
    };
    expect(menuChoice('pencilMode', v)).toBe(1);
    expect(menuChoice('brushSize', v)).toBe(7);
    expect(menuChoice('eraserShape', v)).toBe(ERASER_TIPS.findIndex((t) => t.kind === 'square' && t.size === 10));
    expect(menuChoice('eraserShape', v)).toBe(6);
    expect(menuChoice('brushMode', v)).toBe(2);
    expect(menuChoice('brushShape', v)).toBe(7);
    expect(menuChoice('gapSize', v)).toBe(3);
    expect(menuChoice('eraserMode', v)).toBe(4);
    // Valor que nenhum item tem: nenhum marcado.
    expect(menuChoice('brushSize', { ...v, brushSize: 3 })).toBe(-1);
    expect(menuChoice('eraserShape', { ...v, eraserTip: { kind: 'round', size: 99 } })).toBe(-1);
  });

  it('as listas dos menus vêm das fontes que já existem e as chaves não se repetem', () => {
    expect(PENCIL_MODES.map((m) => m.mode)).toEqual(['straighten', 'smooth', 'ink']);
    expect(BRUSH_MODES.map((m) => m.mode)).toEqual(['normal', 'fills', 'behind', 'selection', 'inside']);
    expect(BRUSH_SHAPES).toHaveLength(9);
    expect(GAP_SIZES.map((g) => g.size)).toEqual(['none', 'small', 'medium', 'large']);
    expect(OPTION_MENUS.eraserMode.map((i) => i.key)).toEqual(ERASER_MODES.map((m) => m.mode));
    expect(OPTION_MENUS.brushSize.map((i) => i.key)).toEqual(BRUSH_SIZES.map(String));
    for (const items of Object.values(OPTION_MENUS)) expect(new Set(items.map((i) => i.key)).size).toBe(items.length);
  });
});

describe('valores iniciais', () => {
  it('INITIAL_TOOL_OPTION_VALUES usa os padrões das ferramentas que já funcionam: Straighten, DEFAULT_BRUSH_OPTIONS e DEFAULT_ERASER_OPTIONS', () => {
    const v = INITIAL_TOOL_OPTION_VALUES;
    expect(v.pencilMode).toBe(DEFAULT_PENCIL_OPTIONS.mode);
    expect(v.pencilMode).toBe('straighten');
    expect(v.brushSize).toBe(BRUSH_SIZES[1]);
    expect([v.brushMode, v.brushShape, v.brushSize]).toEqual([DEFAULT_BRUSH_OPTIONS.mode, DEFAULT_BRUSH_OPTIONS.shape, DEFAULT_BRUSH_OPTIONS.size]);
    expect(v.eraserMode).toBe(DEFAULT_ERASER_OPTIONS.mode);
    expect(v.eraserTip).toBe(DEFAULT_ERASER_OPTIONS.tip);
    expect(v.faucet).toBe(DEFAULT_ERASER_OPTIONS.faucet);
    // O resto do estado do original.
    expect(v).toMatchObject({
      snapToObjects: true, globalTransform: true, objectDrawing: false, lockFill: false, magicWand: false, polygonMode: false,
      freeTransformMode: null, zoomReduce: false, brushMode: 'normal', brushShape: 'round', gapSize: 'none',
    });
  });
});

describe('lista de opções dentro da janela (flyoutShift)', () => {
  it('lista que cabe não sobe: o 1º item fica na altura do botão', () => {
    expect(flyoutShift(100, 200, 900, 3)).toBe(0);
    // Encostada na folga, ainda cabe.
    expect(flyoutShift(700, 197, 900, 3)).toBe(0);
  });

  it('lista que passa do fundo sobe o mínimo para caber, com a folga', () => {
    // Brush Shape no 1440x900: topo em ~747, 9 itens (~213 px) até ~960.
    expect(flyoutShift(747, 213, 900, 3)).toBe(747 + 213 - (900 - 3));
    expect(flyoutShift(747, 213, 900, 3) > 0).toBe(true);
    // Um px a mais passa a subir um px a mais.
    expect(flyoutShift(701, 197, 900, 3)).toBe(1);
  });

  it('lista mais alta que a janela não sobe além do topo (com a folga)', () => {
    expect(flyoutShift(50, 2000, 900, 3)).toBe(47);
    expect(flyoutShift(2, 2000, 900, 3)).toBe(0);
  });
});

describe('modos da Free Transform', () => {
  const MODES = ['rotateSkew', 'scale', 'distort'] as const;

  it('documentSwitch zera o modo', () => {
    for (const mode of [...MODES, 'envelope' as const]) expect(nextFreeTransformMode(mode, { kind: 'documentSwitch' }), mode).toBeNull();
    expect(nextFreeTransformMode(null, { kind: 'documentSwitch' })).toBeNull();
  });

  it('nextFreeTransformMode: botões em grupo, clicar no ligado solta', () => {
    expect(nextFreeTransformMode(null, { kind: 'button', mode: 'scale' })).toBe('scale');
    // No máximo um: outro botão troca o modo.
    expect(nextFreeTransformMode('scale', { kind: 'button', mode: 'distort' })).toBe('distort');
    expect(nextFreeTransformMode('distort', { kind: 'button', mode: 'rotateSkew' })).toBe('rotateSkew');
    // Clicar no ligado solta.
    for (const mode of MODES) expect(nextFreeTransformMode(mode, { kind: 'button', mode }), mode).toBeNull();
  });

  it('nextFreeTransformMode: menu escolhe o modo, Free Transform = nenhum, não alterna', () => {
    expect(nextFreeTransformMode(null, { kind: 'menu', mode: 'scale' })).toBe('scale');
    // Escolher o item do modo ligado mantém (o botão alterna, o menu não).
    expect(nextFreeTransformMode('scale', { kind: 'menu', mode: 'scale' })).toBe('scale');
    expect(nextFreeTransformMode('distort', { kind: 'menu', mode: 'rotateSkew' })).toBe('rotateSkew');
    expect(nextFreeTransformMode('distort', { kind: 'menu', mode: null })).toBeNull();
  });

  it('nextFreeTransformMode: troca de ferramenta, seleção vazia, Ctrl+Z/Ctrl+Y e Distort desabilitado zeram; seta e outro objeto mantêm', () => {
    for (const mode of MODES) {
      expect(nextFreeTransformMode(mode, { kind: 'toolChange' }), `${mode} troca de ferramenta`).toBeNull();
      expect(nextFreeTransformMode(mode, { kind: 'history' }), `${mode} History`).toBeNull();
      expect(nextFreeTransformMode(mode, { kind: 'selection', any: false, distortEnabled: false }), `${mode} seleção vazia`).toBeNull();
      // Seta e clique noutro objeto: a seleção continua e o Distort continua habilitado.
      expect(nextFreeTransformMode(mode, { kind: 'selection', any: true, distortEnabled: true }), `${mode} segue`).toBe(mode);
    }
    // A seleção virou só um grupo: o Distort desliga, os outros não; voltar a habilitar não religa.
    expect(nextFreeTransformMode('distort', { kind: 'selection', any: true, distortEnabled: false })).toBeNull();
    expect(nextFreeTransformMode('scale', { kind: 'selection', any: true, distortEnabled: false })).toBe('scale');
    expect(nextFreeTransformMode(null, { kind: 'selection', any: true, distortEnabled: true })).toBeNull();
  });

  it('optionEnabled: sem seleção os quatro modos desabilitados', () => {
    for (const id of ['rotateSkew', 'scale', 'distort', 'envelope'] as const) {
      expect(TOOL_OPTION_INFO[id].needsSelection, id).toBe(true);
      expect(optionEnabled(id, false, false), `${id} sem seleção`).toBe(false);
      expect(optionEnabled(id, true, false), `${id} sem seleção, com forma`).toBe(false);
    }
    // Com seleção: Rotate and Skew e Scale sempre; Distort e Envelope só com forma. O padrão de `anySelected` é true.
    expect(optionEnabled('rotateSkew', false, true)).toBe(true);
    expect(optionEnabled('scale', false, true)).toBe(true);
    expect(optionEnabled('distort', false, true)).toBe(false);
    expect(optionEnabled('distort', true, true)).toBe(true);
    expect(optionEnabled('distort', true)).toBe(true);
    // Os outros botões não dependem da seleção.
    expect(optionEnabled('snapToObjects', false, false)).toBe(true);
    expect(optionEnabled('smooth', true, false)).toBe(true);
  });

  it('checkedTransformItem: um item marcado com a Free Transform, nenhum com outra', () => {
    expect(checkedTransformItem('freeTransform', null)).toBe('Free Transform');
    expect(checkedTransformItem('freeTransform', 'distort')).toBe('Distort');
    expect(checkedTransformItem('freeTransform', 'scale')).toBe('Scale');
    expect(checkedTransformItem('freeTransform', 'rotateSkew')).toBe('Rotate and Skew');
    expect(checkedTransformItem('selection', 'scale')).toBeNull();
    expect(checkedTransformItem('selection', null)).toBeNull();
  });

  it('nextFreeTransformMode: Envelope no grupo dos quatro, clicar no ligado solta, menu escolhe Envelope', () => {
    expect(nextFreeTransformMode(null, { kind: 'button', mode: 'envelope' })).toBe('envelope');
    expect(nextFreeTransformMode('distort', { kind: 'button', mode: 'envelope' })).toBe('envelope');
    expect(nextFreeTransformMode('envelope', { kind: 'button', mode: 'distort' })).toBe('distort');
    expect(nextFreeTransformMode('envelope', { kind: 'button', mode: 'envelope' })).toBeNull();
    expect(nextFreeTransformMode('rotateSkew', { kind: 'button', mode: 'envelope' })).toBe('envelope');
    expect(nextFreeTransformMode(null, { kind: 'menu', mode: 'envelope' })).toBe('envelope');
    expect(nextFreeTransformMode('envelope', { kind: 'menu', mode: 'envelope' })).toBe('envelope');
    expect(nextFreeTransformMode('envelope', { kind: 'toolChange' })).toBeNull();
    expect(nextFreeTransformMode('envelope', { kind: 'history' })).toBeNull();
    expect(nextFreeTransformMode('envelope', { kind: 'selection', any: false, distortEnabled: false })).toBeNull();
  });

  it('seleção que vira só grupo solta o Envelope e não religa; elegível → elegível mantém', () => {
    expect(nextFreeTransformMode('envelope', { kind: 'selection', any: true, distortEnabled: false })).toBeNull();
    expect(nextFreeTransformMode(null, { kind: 'selection', any: true, distortEnabled: true })).toBeNull();
    expect(nextFreeTransformMode('envelope', { kind: 'selection', any: true, distortEnabled: true })).toBe('envelope');
  });

  it('TRANSFORM_MODE_ITEMS na ordem do menu com Envelope e checkedTransformItem marca Envelope', () => {
    expect(TRANSFORM_MODE_ITEMS.map((i) => i.label)).toEqual(['Free Transform', 'Distort', 'Envelope', 'Scale', 'Rotate and Skew']);
    expect(checkedTransformItem('freeTransform', 'envelope')).toBe('Envelope');
    expect(checkedTransformItem('selection', 'envelope')).toBeNull();
  });
});

describe('Distort e Envelope com vários keyframes', () => {
  it('Distort e Envelope têm habilitação própria, Smooth e Straighten seguem a forma', () => {
    for (const id of ['distort', 'envelope'] as const) {
      expect(optionEnabled(id, true, true, false)).toBe(false);
      expect(optionEnabled(id, false, true, true)).toBe(true);
    }
    for (const id of ['smooth', 'straighten'] as const) {
      expect(optionEnabled(id, true, true, false)).toBe(true);
      expect(optionEnabled(id, false, true, true)).toBe(false);
    }
  });
});

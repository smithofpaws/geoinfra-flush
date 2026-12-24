import { describe, expect, it } from 'vitest';
import {
  ALL_TOOLS,
  HIDES_SELECTION_TOOLS,
  KEEPS_SELECTION_FROM_ANY,
  KEEPS_SELECTION_TOOLS,
  TOOL_BUTTON_DOUBLE_CLICK,
  OBJECT_DRAWING_KEY,
  OBJECT_DRAWING_TOOLS,
  PLAIN_SELECTION_TOOLS,
  PROPERTIES_TOOLS,
  SELECTION_TOOLS,
  SHOWS_PATHS_TOOLS,
  STROKE_ONLY_TOOLS,
  TOOL_GROUPS,
  type ToolInfo,
  keepsSelectionOnSwitch,
  objectDrawingKey,
  toolByShortcut,
} from './tools';

describe('catálogo de ferramentas', () => {
  it('não repete ids; a tecla só se repete entre ferramentas da mesma casa do Tools (R, O e B, como o original)', () => {
    const ids = ALL_TOOLS.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    const houseOf = new Map(TOOL_GROUPS.flatMap((g, i) => (g ?? []).map((t) => [t.id, i] as const)));
    const byKey = new Map<string, ToolInfo[]>();
    for (const t of ALL_TOOLS) if (t.shortcut) byKey.set(t.shortcut, [...(byKey.get(t.shortcut) ?? []), t]);
    for (const [key, tools] of byKey) expect(new Set(tools.map((t) => houseOf.get(t.id))).size, key).toBe(1);
    expect([...byKey].filter(([, tools]) => tools.length > 1).map(([key]) => key).sort()).toEqual(['B', 'O', 'R']);
  });

  it('encontra ferramentas pelo atalho, sem diferenciar maiúsculas', () => {
    expect(toolByShortcut('v')?.id).toBe('selection');
    expect(toolByShortcut('O')?.id).toBe('oval');
    expect(toolByShortcut('-')?.id).toBe('deleteAnchor');
    expect(toolByShortcut('J')).toBeUndefined();
  });
});

describe('SELECTION_TOOLS', () => {
  it('só a Selection e a Free Transform mantêm a seleção ao trocar entre si', () => {
    expect([...SELECTION_TOOLS].sort()).toEqual(['freeTransform', 'selection']);
    expect(toolByShortcut('Q')?.id).toBe('freeTransform');
    expect(SELECTION_TOOLS.has('brush')).toBe(false);
  });
});

describe('KEEPS_SELECTION_TOOLS', () => {
  it('KEEPS_SELECTION_TOOLS com a Subselection; HIDES_SELECTION_TOOLS só ela', () => {
    expect([...KEEPS_SELECTION_TOOLS].sort()).toEqual(['brush', 'eraser', 'eyedropper', 'freeTransform', 'inkBottle', 'lasso', 'paintBucket', 'selection', 'subselection']);
    // O Paint Selection do Brush pinta dentro do que a Selection selecionou: trocar para o Brush mantém a seleção.
    expect(KEEPS_SELECTION_TOOLS.has('brush')).toBe(true);
    expect([...HIDES_SELECTION_TOOLS]).toEqual(['subselection']);
    expect(toolByShortcut('A')?.id).toBe('subselection');
  });
});

describe('SHOWS_PATHS_TOOLS', () => {
  it('a Subselection e o grupo da Pen mostram caminhos; só entre elas os caminhos sobrevivem à troca', () => {
    expect([...SHOWS_PATHS_TOOLS].sort()).toEqual(['addAnchor', 'convertAnchor', 'deleteAnchor', 'pen', 'subselection']);
    expect(SHOWS_PATHS_TOOLS.has('selection')).toBe(false);
    expect(SHOWS_PATHS_TOOLS.has('lasso')).toBe(false);
    // As teclas do grupo da Pen existem no catálogo (=, - e C), sem colidir com outra ferramenta.
    expect(toolByShortcut('=')?.id).toBe('addAnchor');
    expect(toolByShortcut('C')?.id).toBe('convertAnchor');
  });
});

describe('STROKE_ONLY_TOOLS', () => {
  it('a Pen só pinta com traço (STROKE_ONLY_TOOLS): recusa No color no traço, como a Line', () => {
    expect(STROKE_ONLY_TOOLS.has('pen')).toBe(true);
    expect([...STROKE_ONLY_TOOLS].sort()).toEqual(['inkBottle', 'line', 'pen', 'pencil']);
    expect(toolByShortcut('P')?.id).toBe('pen');
  });
});

describe('OBJECT_DRAWING_TOOLS', () => {
  it('OBJECT_DRAWING_TOOLS: Line, Pencil, Brush, Rectangle, Oval e Pen, não Selection, Paint Bucket nem Eraser; OBJECT_DRAWING_KEY J não é atalho de ferramenta', () => {
    expect([...OBJECT_DRAWING_TOOLS].sort()).toEqual(['brush', 'line', 'oval', 'pen', 'pencil', 'rectangle']);
    for (const id of ['selection', 'paintBucket', 'eraser', 'inkBottle', 'subselection', 'lasso'] as const) expect(OBJECT_DRAWING_TOOLS.has(id), id).toBe(false);
    expect(OBJECT_DRAWING_KEY).toBe('J');
    expect(toolByShortcut(OBJECT_DRAWING_KEY)).toBeUndefined();
    expect(ALL_TOOLS.some((tool) => tool.shortcut === OBJECT_DRAWING_KEY)).toBe(false);
  });
});

describe('a tecla J', () => {
  it('objectDrawingKey: o J alterna e termina o caminho da Pen', () => {
    expect(objectDrawingKey(false, false)).toEqual({ objectDrawing: true, endsPenPath: true });
    expect(objectDrawingKey(true, false)).toEqual({ objectDrawing: false, endsPenPath: true });
  });

  it('objectDrawingKey: keydown de repetição do teclado não alterna nem termina o caminho', () => {
    expect(objectDrawingKey(false, true)).toEqual({ objectDrawing: false, endsPenPath: false });
    expect(objectDrawingKey(true, true)).toEqual({ objectDrawing: true, endsPenPath: false });
  });
});

describe('keepsSelectionOnSwitch', () => {
  it('keepsSelectionOnSwitch: para a Selection mantém de qualquer ferramenta; entre KEEPS_SELECTION_TOOLS mantém; para Oval, Rectangle ou Pen solta; mesma ferramenta mantém', () => {
    // Para a Selection (V ou o botão do Tools): o Drawing Object recém-desenhado, uma forma solta e um grupo continuam selecionados.
    for (const from of ALL_TOOLS.map((t) => t.id)) expect(keepsSelectionOnSwitch(from, 'selection'), `${from} → selection`).toBe(true);
    // Entre as que guardam a seleção.
    for (const from of KEEPS_SELECTION_TOOLS) for (const to of KEEPS_SELECTION_TOOLS) expect(keepsSelectionOnSwitch(from, to), `${from} → ${to}`).toBe(true);
    // Para outra ferramenta de desenho solta (dobj-ui-v-other).
    expect(keepsSelectionOnSwitch('rectangle', 'oval')).toBe(false);
    expect(keepsSelectionOnSwitch('selection', 'rectangle')).toBe(false);
    expect(keepsSelectionOnSwitch('selection', 'oval')).toBe(false);
    expect(keepsSelectionOnSwitch('selection', 'pen')).toBe(false);
    // O Brush guarda a seleção (V, clique no oval, B): Selection e Eraser ↔ Brush mantêm; Brush → Rectangle solta.
    expect(keepsSelectionOnSwitch('selection', 'brush')).toBe(true);
    expect(keepsSelectionOnSwitch('eraser', 'brush')).toBe(true);
    expect(keepsSelectionOnSwitch('brush', 'eraser')).toBe(true);
    expect(keepsSelectionOnSwitch('brush', 'rectangle')).toBe(false);
    expect(keepsSelectionOnSwitch('brush', 'oval')).toBe(false);
    // A mesma ferramenta não solta nada.
    expect(keepsSelectionOnSwitch('rectangle', 'rectangle')).toBe(true);
    expect(keepsSelectionOnSwitch('pen', 'pen')).toBe(true);
  });

  it('keepsSelectionOnSwitch: para Free Transform, Eraser e Lasso mantém de qualquer ferramenta; delas para Rectangle, Oval ou Pen solta', () => {
    for (const from of ALL_TOOLS.map((t) => t.id)) {
      for (const to of ['freeTransform', 'eraser', 'lasso'] as const) expect(keepsSelectionOnSwitch(from, to), `${from} → ${to}`).toBe(true);
    }
    expect([...KEEPS_SELECTION_FROM_ANY].sort()).toEqual(['eraser', 'freeTransform', 'lasso', 'selection']);
    for (const from of ['freeTransform', 'eraser', 'lasso'] as const) {
      expect(keepsSelectionOnSwitch(from, 'rectangle'), `${from} → rectangle`).toBe(false);
      expect(keepsSelectionOnSwitch(from, 'oval'), `${from} → oval`).toBe(false);
      expect(keepsSelectionOnSwitch(from, 'pen'), `${from} → pen`).toBe(false);
    }
  });
});

describe('Eyedropper com seleção', () => {
  it('o Eyedropper, o Paint Bucket e o Ink Bottle mantêm a seleção; do Eyedropper para a Text também', () => {
    for (const to of ['eyedropper', 'paintBucket', 'inkBottle'] as const) {
      expect(keepsSelectionOnSwitch('selection', to), to).toBe(true);
      expect(keepsSelectionOnSwitch('subselection', to), to).toBe(true);
    }
    expect(keepsSelectionOnSwitch('eyedropper', 'paintBucket')).toBe(true);
    expect(keepsSelectionOnSwitch('eyedropper', 'inkBottle')).toBe(true);
    expect(keepsSelectionOnSwitch('eyedropper', 'text')).toBe(true);
    expect(keepsSelectionOnSwitch('selection', 'text')).toBe(false);
    expect(keepsSelectionOnSwitch('eyedropper', 'rectangle')).toBe(false);
  });
});

describe('PROPERTIES_TOOLS', () => {
  it('PROPERTIES_TOOLS: as ferramentas com painel próprio no Properties (as que pintam)', () => {
    expect([...PROPERTIES_TOOLS].sort()).toEqual(['brush', 'inkBottle', 'line', 'oval', 'paintBucket', 'pen', 'pencil', 'rectangle']);
    expect(PROPERTIES_TOOLS.has('selection')).toBe(false);
  });
});

describe('TOOL_BUTTON_DOUBLE_CLICK', () => {
  it('TOOL_BUTTON_DOUBLE_CLICK: Eraser apaga tudo, Hand Show Frame, Zoom 100%', () => {
    expect(TOOL_BUTTON_DOUBLE_CLICK).toEqual({ eraser: 'eraseAll', hand: 'showFrame', zoom: 'zoom100' });
    expect(TOOL_BUTTON_DOUBLE_CLICK.selection).toBeUndefined();
  });
});

describe('PLAIN_SELECTION_TOOLS', () => {
  it('PLAIN_SELECTION_TOOLS: Subselection e Gradient Transform', () => {
    expect([...PLAIN_SELECTION_TOOLS].sort()).toEqual(['gradientTransform', 'subselection']);
    expect(PLAIN_SELECTION_TOOLS.has('selection')).toBe(false);
  });
});

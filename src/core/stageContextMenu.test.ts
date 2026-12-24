import { describe, expect, it } from 'vitest';
import { createDocument, frameContentAt, setFrameContent, type BitmapItem, type Doc } from './document';
import { groupsOnly, isInstance, placeFrameSelection } from './group';
import { emptyShape } from './shape';
import { sampleField, textElement } from './text/fixtures';
import type { StepAction } from './historyPanel';
import { currentKeys } from './multiFrame';
import { commitStageSelection, selectAllOnLayers, stageSelectionBox } from './multiLayer';
import { buildFrameScene } from './frameScenario';
import { placeStageSelection, type PlacedSelection } from './selection';
import {
  STAGE_CONTEXT_MENUS,
  STAGE_MENU_OUT_OF_SCOPE,
  STAGE_MENU_ROUTES,
  stageBreakApartAction,
  stageSelectionBreakApartAction,
  stageContextMenu,
  stageContextMode,
  stageContextPick,
  stageMenuChecked,
  stageMenuEnabled,
  stageMenuTarget,
  textEditMenuTarget,
  type StageMenuEntry,
  type StageMenuItem,
  type StageMenuOwnState,
  type StageMenuTarget,
} from './stageContextMenu';
import { buildSymbolScene } from './symbolScenario';
import type { ToolId } from './tools';

/** A cena (o roteiro de ações): forma com traço, reta, grupo, Drawing Object, G1, M1, B1 e o bitmap. */
const SCENE: unknown[][] = [
  ['rect', [30, 30, 130, 110], '#ff0000', '#000000'], ['line', [[30, 150], [130, 150]], null, '#000000'],
  ['rect', [170, 30, 250, 90], '#00cc00', '#000000'], ['selectrect', [165, 25, 255, 95]], ['group'], ['deselect'],
  ['on'], ['oval', [290, 30, 370, 90], '#0000ff', '#000000'], ['off'],
  ['rect', [30, 200, 90, 250], '#ffcc00', '#000000'], ['selectrect', [25, 195, 95, 255]], ['symbol', 'graphic', 'G1', 'center'], ['deselect'],
  ['rect', [130, 200, 190, 250], '#ff00ff', '#000000'], ['selectrect', [125, 195, 195, 255]], ['symbol', 'movie clip', 'M1', 'center'], ['deselect'],
  ['rect', [230, 200, 290, 250], '#00ffff', '#000000'], ['selectrect', [225, 195, 295, 255]], ['symbol', 'button', 'B1', 'center'], ['deselect'],
  ['import', 'opaco.png', 360, 225],
];
const BITMAP: BitmapItem = { kind: 'bitmap', id: 'x', name: 'opaco.png', width: 32, height: 24, compression: 'lossless', data: { format: 'lossless', hasAlpha: false, zlib: new Uint8Array(0) } } as BitmapItem;

const TOLERANCE = 3;
const FILL: [number, number] = [80, 70];
const STROKE: [number, number] = [30, 70];
const GROUP: [number, number] = [210, 60];
const DOBJ: [number, number] = [330, 60];
const GRAPHIC: [number, number] = [60, 225];
const BITMAP_AT: [number, number] = [360, 225];
const VOID: [number, number] = [480, 360];

interface Sim {
  doc: Doc;
  selection: PlacedSelection | null;
  layer: number;
}
const start = (extra: unknown[][] = []): Sim => {
  const s = buildSymbolScene([...SCENE, ['deselect'], ...extra], undefined, { bitmap: () => BITMAP });
  return { doc: s.doc, selection: s.selection, layer: s.layers.current };
};
/** O botão direito em `p` aplicado como o StageArea faz: 'keep' nada, 'relift' troca a seleção, 'select' solta e põe, 'none' solta tudo. */
const rightClick = (sim: Sim, p: [number, number]): { sim: Sim; kind: string } => {
  const keys = currentKeys(sim.doc.timelines[0]!, 0);
  const pick = stageContextPick({ doc: sim.doc, shown: sim.doc, selection: sim.selection, frame: 0, p, tolerance: TOLERANCE, pixel: 1, keys });
  if (pick.kind === 'keep') return { sim, kind: 'keep' };
  if (pick.kind === 'relift') return { sim: { ...sim, selection: pick.selection }, kind: 'relift' };
  const doc = commitStageSelection(sim.doc, sim.selection);
  if (pick.kind === 'select') return { sim: { doc, selection: pick.selection, layer: pick.layer }, kind: 'select' };
  return { sim: { ...sim, doc, selection: null }, kind: 'none' };
};
const rectOf = (sim: Sim): number[] | null => {
  const box = sim.selection && stageSelectionBox(sim.doc, sim.selection);
  return box ? [box.minX, box.minY, box.maxX, box.maxY].map((n) => Math.round(n * 100) / 100) : null;
};
const targetOf = (sim: Sim): StageMenuTarget => stageMenuTarget(sim.doc, sim.selection);

describe('stageMenuTarget', () => {
  it('stageMenuTarget: vazio, forma, grupo, Drawing Object, instância, bitmap e mista (Ctrl+A, forma + grupo, duas camadas)', () => {
    const at = (p: [number, number]) => targetOf(rightClick(start(), p).sim);
    expect(targetOf(start())).toBe('empty');
    expect(at(VOID)).toBe('empty');
    expect(at(FILL)).toBe('shape');
    expect(at(STROKE)).toBe('shape');
    expect(at(GROUP)).toBe('group');
    expect(at(DOBJ)).toBe('drawingObject');
    expect(at(GRAPHIC)).toBe('instance');
    expect(at([160, 225])).toBe('instance');
    expect(at([260, 225])).toBe('instance');
    expect(at(BITMAP_AT)).toBe('bitmap');
    // Ctrl+A e forma + grupo: seleção mista (a lista do Drawing Object).
    expect(targetOf(start([['selectall']]))).toBe('mixed');
    expect(targetOf(start([['click', FILL], ['click', GROUP, true]]))).toBe('mixed');
    // Duas camadas só com formas soltas: 'shape'; com elemento: 'mixed'.
    const two = buildSymbolScene([['rect', [30, 30, 80, 80], '#ff0000', null], ['layer'], ['rect', [200, 30, 250, 80], '#00ff00', null], ['selectall']]);
    expect(stageMenuTarget(two.doc, two.selection)).toBe('shape');
    const twoGroup = buildSymbolScene([['rect', [30, 30, 80, 80], '#ff0000', null], ['selectall'], ['group'], ['layer'], ['rect', [200, 30, 250, 80], '#00ff00', null], ['selectall']]);
    expect(stageMenuTarget(twoGroup.doc, twoGroup.selection)).toBe('mixed');
  });

  it('Remove Tween no lugar de Create Motion Tween só com tweenStart', () => {
    for (const target of Object.keys(STAGE_CONTEXT_MENUS) as StageMenuTarget[]) {
      expect(stageContextMenu(target, false)).toBe(STAGE_CONTEXT_MENUS[target]);
      const swapped = stageContextMenu(target, true);
      expect(swapped.length).toBe(STAGE_CONTEXT_MENUS[target].length);
      if (target === 'empty' || target === 'textEdit') {
        expect(swapped).toEqual(STAGE_CONTEXT_MENUS[target]);
        continue;
      }
      expect(swapped[0]).toBe('Remove Tween');
      expect(swapped.slice(1)).toEqual(STAGE_CONTEXT_MENUS[target].slice(1));
    }
  });

  it('o tamanho das listas é o do original: 15, 25, 26, 24, 24, 37, 28 e, do texto, 29, 21 e 9', () => {
    expect(Object.fromEntries(Object.entries(STAGE_CONTEXT_MENUS).map(([k, v]) => [k, v.length]))).toEqual({ empty: 15, shape: 25, group: 26, drawingObject: 24, mixed: 24, instance: 37, bitmap: 28, video: 28, staticText: 29, dynamicText: 21, textEdit: 9 });
  });
});

describe('stageContextPick', () => {
  it('stageContextPick: keep no selecionado, relift na outra parte do corte e no traço do preenchimento selecionado, select noutro alvo sem somar com Shift, none no vazio e no travado', () => {
    // Sem seleção: seleciona o alvo e a camada dele; vazio e área cinza = none.
    const fill = rightClick(start(), FILL);
    expect(fill.kind).toBe('select');
    expect(rectOf(fill.sim)).toEqual([30, 30, 130, 110]);
    expect(rightClick(start(), VOID).kind).toBe('none');
    expect(rightClick(start(), [-60, 200]).kind).toBe('none');
    // No já selecionado: mantém a seleção (o mesmo objeto).
    const again = rightClick(fill.sim, [50, 50]);
    expect(again.kind).toBe('keep');
    expect(again.sim).toBe(fill.sim);
    // No traço do preenchimento selecionado: passa a ser só o traço, sem soltar (b-fillsel-stroke).
    const stroke = rightClick(fill.sim, STROKE);
    expect(stroke.kind).toBe('relift');
    expect(rectOf(stroke.sim)).toEqual([30, 30, 30, 110]);
    expect(stroke.sim.selection!.lifted.original).toBe(fill.sim.selection!.lifted.original);
    // Noutro alvo: solta e seleciona só ele (Shift não é parâmetro: não soma, g-group-shiftdobj).
    const group = rightClick(fill.sim, GROUP);
    expect(group.kind).toBe('select');
    expect(rectOf(group.sim)).toEqual([170, 30, 250, 90]);
    const dobj = rightClick(group.sim, DOBJ);
    expect(dobj.kind).toBe('select');
    expect(rectOf(dobj.sim)).toEqual([290, 30, 370, 90]);
    // No vazio: solta tudo (também com Ctrl+A, f-all-empty).
    expect(rightClick(fill.sim, VOID).kind).toBe('none');
    expect(rightClick(start([['selectall']]), VOID).kind).toBe('none');
    // Ctrl+A e botão direito num elemento: mantém tudo (e-all-group).
    const all = start([['selectall']]);
    expect(rightClick(all, GROUP).kind).toBe('keep');
    // Parte da forma cortada pelo retângulo (a cena do roteiro corta em 1 twip a mais que o do mouse do original: 80,05 contra 79,95): na parte selecionada mantém, na outra seleciona só ela e o corte continua (h-part-in, i-part-out).
    const part = start([['selectrect', [20, 20, 80, 120]]]);
    expect(rectOf(part)).toEqual([30, 30, 80.05, 110]);
    expect(rightClick(part, [50, 70]).kind).toBe('keep');
    const other = rightClick(part, [110, 70]);
    expect(other.kind).toBe('relift');
    expect(rectOf(other.sim)).toEqual([80.05, 30, 130, 110]);
    expect(other.sim.selection!.lifted.original).toBe(part.selection!.lifted.original);
    // Elemento travado: não existe para a Selection (k-locked-group).
    const locked = start();
    const content = frameContentAt(locked.doc, 0, 0)!;
    const gi = content.elements.findIndex((e) => !isInstance(e) && !e.drawingObject && !e.bitmap);
    const lockedDoc: Doc = { ...locked.doc, timelines: [{ ...locked.doc.timelines[0]!, layers: [{ ...locked.doc.timelines[0]!.layers[0]!, keyframes: [{ ...locked.doc.timelines[0]!.layers[0]!.keyframes[0]!, elements: content.elements.map((e, i) => (i === gi ? { ...e, locked: true } : e)) }] }] }] };
    expect(rightClick({ ...locked, doc: lockedDoc }, GROUP).kind).toBe('none');
    // A seleção movida (não parada) não é refeita: seleciona de novo depois de soltar.
    const moved = start([['click', FILL], ['move', 100, 0]]);
    expect(rightClick(moved, STROKE).kind).toBe('select');
  });

  it('camada: o elemento de outra camada visível e destravada é selecionado e a camada dele vira a atual; travada e escondida não pegam', () => {
    const scene = (extra: unknown[][] = []) => {
      const s = buildSymbolScene([['rect', [30, 30, 80, 80], '#ff0000', null], ['layer'], ['rect', [200, 30, 250, 80], '#00ff00', null], ['deselect'], ...extra]);
      return { doc: s.doc, selection: s.selection, layer: s.layers.current };
    };
    // A camada de cima é a atual (a nova); o que está na de baixo é selecionado e vira a atual.
    const low = rightClick(scene(), [50, 50]);
    expect(low.kind).toBe('select');
    expect(low.sim.layer).toBe(1);
    expect(rightClick(scene(), [220, 50]).sim.layer).toBe(0);
    // Camada de baixo travada: onde está o conteúdo dela é vazio.
    expect(rightClick(scene([['lock', 1]]), [50, 50]).kind).toBe('none');
    // Escondida: idem.
    const hidden = scene();
    const t = hidden.doc.timelines[0]!;
    const hiddenDoc: Doc = { ...hidden.doc, timelines: [{ ...t, layers: t.layers.map((l, i) => (i === 1 ? { ...l, visible: false } : l)) }] };
    expect(rightClick({ ...hidden, doc: hiddenDoc }, [50, 50]).kind).toBe('none');
  });

  it('stageContextPick não muda a entrada nem o documento', () => {
    const sim = start([['click', FILL]]);
    const before = JSON.stringify(sim.doc);
    const keys = currentKeys(sim.doc.timelines[0]!, 0);
    const input = Object.freeze({ doc: sim.doc, shown: sim.doc, selection: sim.selection, frame: 0, p: STROKE, tolerance: TOLERANCE, pixel: 1, keys });
    stageContextPick(input);
    expect(JSON.stringify(sim.doc)).toBe(before);
  });
});

describe('stageContextMode', () => {
  it('stageContextMode: Pen e Subselection empty, as outras select, tocando empty', () => {
    expect(stageContextMode('pen', false)).toBe('empty');
    expect(stageContextMode('subselection', false)).toBe('empty');
    for (const tool of ['selection', 'freeTransform', 'lasso', 'brush', 'rectangle', 'zoom', 'hand', 'pencil', 'eraser'] as ToolId[]) expect(stageContextMode(tool, false), tool).toBe('select');
    for (const tool of ['selection', 'pen', 'hand', 'zoom', 'brush'] as ToolId[]) expect(stageContextMode(tool, true), tool).toBe('empty');
  });
});

describe('rotas e habilitação', () => {
  const ALL: StageMenuItem[] = ['Remove Tween', ...new Set(Object.values(STAGE_CONTEXT_MENUS).flatMap((l) => l.flatMap((e): StageMenuItem[] => (e === 'separator' ? [] : typeof e === 'string' ? [e] : e.items.filter((i): i is StageMenuItem => i !== 'separator')))))];
  const own = (over: Partial<StageMenuOwnState> = {}): StageMenuOwnState => ({ editSymbol: false, libraryItem: false, swapBitmap: false, transformPoint: false, ...over });
  const everyEntry = Object.values(STAGE_CONTEXT_MENUS).flat() as StageMenuEntry[];

  it('toda StageMenuItem tem rota; fora do escopo sempre desabilitado; command segue mainDisabled; own segue o estado; inert sempre habilitado; Edit do bitmap desabilitado', () => {
    for (const item of ALL) expect(STAGE_MENU_ROUTES[item], item).toBeDefined();
    expect(Object.keys(STAGE_MENU_ROUTES).sort()).toEqual([...ALL].sort());
    for (const item of STAGE_MENU_OUT_OF_SCOPE) expect(STAGE_MENU_ROUTES[item], item).toEqual({ outOfScope: true });
    expect([...STAGE_MENU_OUT_OF_SCOPE].sort()).toEqual(
      Object.entries(STAGE_MENU_ROUTES).filter(([, r]) => 'outOfScope' in r).map(([k]) => k).sort(),
    );

    const instance = STAGE_CONTEXT_MENUS.instance;
    const none = stageMenuEnabled(instance, 'instance', new Set(), own());
    // Fora do escopo: nunca, nem com tudo ligado.
    const allOn = stageMenuEnabled(instance, 'instance', new Set(), own({ editSymbol: true, libraryItem: true, swapBitmap: true, transformPoint: true }));
    for (const item of STAGE_MENU_OUT_OF_SCOPE) expect(allOn.has(item), item).toBe(false);
    // command: o item do menu principal. Paste vai para o Paste in Center; Document Properties para Document....
    expect(none.has('Cut')).toBe(true);
    expect(stageMenuEnabled(instance, 'instance', new Set(['Cut', 'Paste in Center']), own()).has('Cut')).toBe(false);
    expect(stageMenuEnabled(instance, 'instance', new Set(['Cut', 'Paste in Center']), own()).has('Paste')).toBe(false);
    expect(stageMenuEnabled(instance, 'instance', new Set(['Paste']), own()).has('Paste')).toBe(true);
    expect(stageMenuEnabled(STAGE_CONTEXT_MENUS.empty, 'empty', new Set(['Document...']), own()).has('Document Properties...')).toBe(false);
    expect(stageMenuEnabled(instance, 'instance', new Set(['Shape Tween']), own()).has('Create Shape Tween')).toBe(false);
    // own: pelo estado.
    expect(none.has('Edit')).toBe(false);
    expect(none.has('Show in Library')).toBe(false);
    expect(none.has('Set Transformation Point')).toBe(false);
    expect(allOn.has('Edit')).toBe(true);
    expect(allOn.has('Show in Library')).toBe(true);
    expect(allOn.has('Set Transformation Point')).toBe(true);
    expect(allOn.has('Reset Transformation Point')).toBe(true);
    // inert: sempre (o clique é que não faz nada). Show Grid e Edit Grid... deixaram de ser inertes e seguem o menu principal.
    expect(none.has('Edit in New Window')).toBe(true);
    expect(stageMenuEnabled(STAGE_CONTEXT_MENUS.empty, 'empty', new Set(), own()).has('Show Grid')).toBe(true);
    expect(stageMenuEnabled(STAGE_CONTEXT_MENUS.empty, 'empty', new Set(), own()).has('Edit Grid...')).toBe(true);
    // O Edit do bitmap fica sempre desabilitado (o original o mostra cinza); o Swap Bitmap segue o estado.
    const bitmap = stageMenuEnabled(STAGE_CONTEXT_MENUS.bitmap, 'bitmap', new Set(), own({ editSymbol: true, libraryItem: true, swapBitmap: true }));
    expect(bitmap.has('Edit')).toBe(false);
    expect(bitmap.has('Swap Bitmap...')).toBe(true);
    expect(bitmap.has('Show in Library')).toBe(true);
    // Todas as listas montam sem erro e só habilitam itens que estão nelas.
    for (const entries of everyEntry.length ? Object.values(STAGE_CONTEXT_MENUS) : []) {
      for (const item of stageMenuEnabled(entries, 'shape', new Set(), own())) expect(ALL.includes(item)).toBe(true);
    }
  });

  it('stageMenuChecked: a marca é a do item do menu principal', () => {
    const checked = stageMenuChecked(STAGE_CONTEXT_MENUS.empty, new Set(['Show Guides', 'Snap Align', 'Snap to Objects', 'Document...', 'Nada']));
    expect([...checked].sort()).toEqual(['Document Properties...', 'Show Guides', 'Snap Align', 'Snap to Objects']);
    expect(stageMenuChecked(STAGE_CONTEXT_MENUS.empty, new Set()).size).toBe(0);
  });
});

describe('stageBreakApartAction', () => {
  it('stageBreakApartAction: Ungroup só com grupos comuns', () => {
    const sim = start();
    const content = frameContentAt(sim.doc, 0, 0)!;
    const action = (at: [number, number]): StepAction => {
      const picked = rightClick(sim, at).sim.selection!;
      return stageBreakApartAction(content, { lifted: picked.lifted, groups: picked.groups ?? [] });
    };
    expect(action(GROUP)).toBe('modify.ungroup');
    expect(action(DOBJ)).toBe('modify.breakApart');
    expect(action(GRAPHIC)).toBe('modify.breakApart');
    expect(action(BITMAP_AT)).toBe('modify.breakApart');
    // Forma solta junto: o menu principal.
    const mixed = start([['click', FILL], ['click', GROUP, true]]);
    expect(stageBreakApartAction(content, { lifted: mixed.selection!.lifted, groups: mixed.selection!.groups ?? [] })).toBe('modify.breakApart');
    // Grupo e Drawing Object juntos: o menu principal.
    const both = start([['selectall']]);
    expect(stageBreakApartAction(content, { lifted: both.selection!.lifted, groups: both.selection!.groups ?? [] })).toBe('modify.breakApart');
  });
});

describe('stageSelectionBreakApartAction', () => {
  it('stageSelectionBreakApartAction: Ungroup só se toda parte é de grupos comuns; uma parte dá o mesmo que stageBreakApartAction', () => {
    const { doc } = buildFrameScene([
      ['oval', [330, 40, 430, 120], '#0000ff', '#000000'], ['selectall'], ['group'], ['deselect'],
      ['layer'],
      ['oval', [40, 280, 140, 360], '#ffcc00', '#000000'], ['selectall'], ['group'], ['deselect'],
      ['rect', [200, 150, 400, 300], '#00ff00', '#000000'],
    ]);
    const all = selectAllOnLayers(doc, 0).selection!;
    // O desenho solto da camada de cima vem junto: o menu principal.
    expect(stageSelectionBreakApartAction(doc, all)).toBe('modify.breakApart');
    const groups = placeStageSelection(0, [0, 1].map((layer) => ({ layer, selection: groupsOnly(frameContentAt(doc, layer, 0)!.shape, [0]) })), 0)!;
    expect(stageSelectionBreakApartAction(doc, groups)).toBe('modify.ungroup');
    const one = placeStageSelection(0, [{ layer: 1, selection: groupsOnly(frameContentAt(doc, 1, 0)!.shape, [0]) }], 1)!;
    expect(stageSelectionBreakApartAction(doc, one)).toBe(stageBreakApartAction(frameContentAt(doc, 1, 0)!, groupsOnly(frameContentAt(doc, 1, 0)!.shape, [0])));
  });
});

// ---- o menu de contexto do texto ----
describe('menu de contexto do campo de texto', () => {
  const withText = (type: 'static' | 'dynamic' | 'input') => {
    const el = textElement(sampleField({ textType: type }));
    const doc = setFrameContent(createDocument('t.fla'), 0, 0, { shape: emptyShape(), elements: [el] });
    return { doc, selection: placeFrameSelection({ layer: 0, frame: 0 }, groupsOnly(emptyShape(), [0])) };
  };
  it('stageMenuTarget: Static, Dynamic, Input', () => {
    const s = withText('static');
    expect(stageMenuTarget(s.doc, s.selection)).toBe('staticText');
    const d = withText('dynamic');
    expect(stageMenuTarget(d.doc, d.selection)).toBe('dynamicText');
    const i = withText('input');
    expect(stageMenuTarget(i.doc, i.selection)).toBe('dynamicText');
    expect(textEditMenuTarget()).toBe('textEdit');
  });
  it('as três listas: itens, ordem e separadores', () => {
    const flat = (t: StageMenuTarget) => STAGE_CONTEXT_MENUS[t].map((e) => (typeof e === 'string' ? e : e.submenu));
    expect(flat('staticText')).toContain('Check Spelling...');
    expect(flat('staticText').indexOf('Edit')).toBeGreaterThan(flat('staticText').indexOf('Distribute to Layers'));
    expect(flat('dynamicText').filter((e) => e === 'Scrollable' || e === 'Check Spelling...')).toEqual(['Scrollable', 'Check Spelling...']);
    expect(flat('textEdit')).toEqual(['Cut', 'Copy', 'Paste', 'separator', 'Select All', 'separator', 'Edit', 'separator', 'Check Spelling...']);
  });
  it('Edit desabilitado nos alvos de texto; Scrollable roteado ao Text Scrollable; Check Spelling roteado ao comando', () => {
    const own = { editSymbol: true, libraryItem: false, swapBitmap: false, transformPoint: false };
    for (const target of ['staticText', 'textEdit'] as const) {
      expect(stageMenuEnabled(STAGE_CONTEXT_MENUS[target], target, new Set(), own).has('Edit')).toBe(false);
    }
    // O Check Spelling deixou de ser inerte.
    expect(STAGE_MENU_ROUTES['Check Spelling...']).toEqual({ command: 'Check Spelling...' });
    expect(STAGE_MENU_ROUTES.Scrollable).toEqual({ command: 'Text Scrollable' });
  });
  it('stageBreakApartAction com campo de texto é modify.breakApart', () => {
    const { doc } = withText('static');
    const content = frameContentAt(doc, 0, 0)!;
    expect(stageBreakApartAction(content, groupsOnly(content.shape, [0]))).toBe('modify.breakApart');
  });
});

import { UNAVAILABLE as UNAVAILABLE_0214 } from './unavailable';

describe('Ocultar o que o Flush não tem no menu do palco', () => {
  const flat = (l: readonly StageMenuEntry[]): string[] => l.flatMap((e) => (typeof e === 'string' ? [e] : [`>${e.submenu}`, ...e.items]));
  const clean = (l: readonly StageMenuEntry[]): boolean => {
    const ok = (xs: readonly string[]) => xs.length === 0 || (xs[0] !== 'separator' && xs.at(-1) !== 'separator' && xs.every((x, i) => x !== 'separator' || xs[i - 1] !== 'separator'));
    return ok(l.map((e) => (typeof e === 'string' ? e : e.submenu))) && l.every((e) => typeof e === 'string' || (e.items.length > 0 && ok(e.items)));
  };
  it('cada alvo sem Motion Tween, Motion Path e Actions, sem separador sobrando; tweenStart mantém Remove Tween', () => {
    const hidden = UNAVAILABLE_0214.stageMenuItems;
    for (const target of Object.keys(STAGE_CONTEXT_MENUS) as StageMenuTarget[]) {
      for (const tweenStart of [false, true]) {
        const out = stageContextMenu(target, tweenStart, hidden);
        const names = flat(out);
        for (const h of hidden) expect(names, `${target} ${h}`).not.toContain(h);
        expect(names).not.toContain('>Motion Path');
        expect(clean(out), target).toBe(true);
        if (tweenStart && target !== 'empty' && target !== 'textEdit') expect(names[0]).toBe('Remove Tween');
      }
    }
    expect(flat(stageContextMenu('instance', false, hidden))).toContain('Edit in Place');
    expect(stageContextMenu('empty', false, hidden)).toBe(STAGE_CONTEXT_MENUS.empty);
  });
  it('sem hidden (ou vazio): a lista de hoje, mesma identidade', () => {
    for (const target of Object.keys(STAGE_CONTEXT_MENUS) as StageMenuTarget[]) {
      expect(stageContextMenu(target, false, new Set())).toBe(STAGE_CONTEXT_MENUS[target]);
      expect(stageContextMenu(target, false, undefined)).toBe(STAGE_CONTEXT_MENUS[target]);
    }
  });
});

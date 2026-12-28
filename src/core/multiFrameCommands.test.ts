// Os comandos do palco com a seleção em vários keyframes (Edit Multiple Frames): o que cada um muda e onde.
import { describe, expect, it } from 'vitest';
import { keyContent, multiFrameScene, onlyKeys } from './multiFrameScenario';
import { alignStageSelection } from './align';
import { groupBounds } from './group';
import {
  adjustStageSelection,
  beginStageGesture,
  breakApartStageSelection,
  commitStageSelection,
  distortEnvelopeEnabled,
  groupStageSelection,
  optimizeStageSelection,
  removeTransformStage,
  stageGestureAt,
  stageSelectionBox,
  stageTransformView,
  stepStageGesture,
  transformStageCommand,
  ungroupStageSelection,
} from './multiLayer';
import { multiFrameCurrent } from './group';
import { isMultiFrame, stagePartFrame, stageParts } from './selection';
import { shapeBounds } from './shape';

// Camada 0 (de cima): retângulo solto no keyframe 1-2 e grupo no 3. Camada 1: solto no 1, grupo no 2, Drawing Object no 3, instância no 4.
const MIXED: unknown[][] = [
  ['rect', [40, 40, 120, 100], '#ff0000', '#000000'],
  ['keyframe', 2],
  ['rect', [140, 40, 220, 120], '#0000ff', '#000000'],
  ['selectall'],
  ['group'],
  ['deselect'],
  ['keyframe', 3],
  ['on'],
  ['rect', [240, 40, 320, 100], '#00ffff', '#000000'],
  ['off'],
  ['keyframe', 4],
  ['rect', [340, 40, 400, 100], '#ff00ff', null],
  ['selectall'],
  ['symbol', 'graphic', 'S', 'top left'],
  ['deselect'],
  ['frame', 1],
  ['layer'],
  ['rect', [60, 200, 160, 280], '#00aa00', '#000000'],
  ['keyframe', 3],
  ['rect', [260, 200, 360, 260], '#ff8800', '#000000'],
  ['selectall'],
  ['group'],
  ['deselect'],
  ['frame', 1],
];
const mixed = () => multiFrameScene(MIXED, 2);
const TOP = 0;
const BOTTOM = 1;

describe('Group, Ungroup e Break Apart em vários keyframes', () => {
  it('Group cria um grupo em cada keyframe e a atual vai para a camada de cima', () => {
    const { doc, sel } = mixed();
    const edit = groupStageSelection(doc, sel)!;
    expect(edit.current).toBe(TOP);
    for (const [layer, at] of [[TOP, 0], [TOP, 2], [BOTTOM, 0], [BOTTOM, 1], [BOTTOM, 2], [BOTTOM, 3]] as const) {
      const content = keyContent(edit.doc, layer, at, edit.selection);
      expect(content.elements, `camada ${layer} quadro ${at}`).toHaveLength(1);
      expect(content.shape.edges).toHaveLength(0);
    }
    expect(stageParts(edit.selection!)).toHaveLength(6);
  });

  it('Break Apart com instância e sem forma solta leva a atual para a camada da instância', () => {
    const { doc, sel } = mixed();
    const edit = breakApartStageSelection(doc, onlyKeys(sel, [[BOTTOM, 3], [TOP, 2]]))!;
    expect(edit.current).toBe(BOTTOM);
  });

  it('uma parte sozinha noutro keyframe continua nele depois de agrupar, desagrupar e separar', () => {
    const { doc, sel, frame } = mixed();
    const lone = onlyKeys(sel, [[BOTTOM, 0]]);
    const grouped = groupStageSelection(doc, lone)!;
    const ungrouped = ungroupStageSelection(grouped.doc, grouped.selection!)!;
    const broken = breakApartStageSelection(grouped.doc, grouped.selection!)!;
    for (const edit of [grouped, ungrouped, broken]) {
      if (!edit.selection) continue;
      expect(edit.selection.frame).toBe(frame);
      expect(stagePartFrame(edit.selection, stageParts(edit.selection)[0]!)).toBe(0);
    }
    expect(keyContent(ungrouped.doc, BOTTOM, 0, ungrouped.selection).shape.edges).toHaveLength(4);
  });
});

// Um quadrado solto em cada um de dois keyframes e um Drawing Object em cada um de outros dois.
const OBJECTS: unknown[][] = [
  ['rect', [100, 100, 180, 180], '#ff0000', null],
  ['keyframe', 2],
  ['on'],
  ['rect', [140, 100, 220, 180], '#00ff00', null],
  ['off'],
  ['keyframe', 3],
  ['on'],
  ['rect', [180, 100, 260, 180], '#0000ff', null],
  ['off'],
  ['frame', 1],
];

describe('Distort e Envelope com vários keyframes', () => {
  it('Distort e Envelope com vários keyframes: alguma forma e no máximo um Drawing Object', () => {
    const { doc, sel } = multiFrameScene(OBJECTS);
    expect(distortEnvelopeEnabled(doc, sel)).toBe(false);
    expect(distortEnvelopeEnabled(doc, onlyKeys(sel, [[0, 0], [0, 1]]))).toBe(true);
    const groups = mixed();
    expect(distortEnvelopeEnabled(groups.doc, onlyKeys(groups.sel, [[TOP, 2], [BOTTOM, 1]]))).toBe(false);
  });

  it('Envelope com forma solta e um Drawing Object muda só a forma solta', () => {
    const { doc, sel } = multiFrameScene(OBJECTS);
    const two = onlyKeys(sel, [[0, 0], [0, 1]]);
    const g = beginStageGesture(doc, two, [220, 180], 1, 'envelope', { shift: false, alt: false })!;
    const edit = stageGestureAt(stepStageGesture(g, [200, 150], { shift: false, alt: false }), [200, 150], { shift: false, alt: false });
    const object = keyContent(edit.doc, 0, 1, edit.selection).elements[0]!;
    expect(groupBounds(object)).toEqual(groupBounds(keyContent(doc, 0, 1).elements[0]!));
    expect(keyContent(edit.doc, 0, 0, edit.selection).shape).not.toEqual(keyContent(doc, 0, 0).shape);
  });
});

describe('transformações em volta de tudo', () => {
  const SQUARES: unknown[][] = [['rect', [100, 100, 180, 180], '#ff0000', null], ['keyframe', 2], ['rect', [260, 100, 340, 180], '#00ff00', null], ['frame', 1]];
  /** Um quadrado em cada um de dois keyframes (o segundo nasce vazio). */
  const two = () => multiFrameScene([['rect', [100, 100, 180, 180], '#ff0000', null], ['keyframe', 2], ['selectall'], ['delete'], ['rect', [260, 100, 340, 180], '#00ff00', null], ['frame', 1]]);

  it('Flip e Rotate usam o centro da caixa de todos os keyframes, não o ponto movido', () => {
    const { doc, sel } = two();
    const box = stageSelectionBox(doc, sel)!;
    const edit = transformStageCommand(doc, { ...sel, pivot: [0, 0] }, 'Flip Horizontal')!;
    const first = shapeBounds(keyContent(edit.doc, 0, 0, edit.selection).shape)!;
    expect(first.maxX).toBeCloseTo(box.maxX, 5);
    expect(first.minX).toBeCloseTo(box.maxX - 80, 5);
  });

  it('a caixa da Free Transform é uma só em volta de todos os keyframes', () => {
    const { doc, sel } = two();
    expect(stageTransformView(doc, sel)!.box).toEqual([[100, 100], [340, 100], [340, 180], [100, 180]]);
  });

  it('soltar o arraste escolhe a camada mais de baixo com forma solta', () => {
    const { sel } = mixed();
    expect(multiFrameCurrent(sel)).toBe(BOTTOM);
    expect(multiFrameCurrent(onlyKeys(sel, [[TOP, 0], [BOTTOM, 1]]))).toBe(TOP);
    expect(multiFrameCurrent(onlyKeys(sel, [[TOP, 2], [BOTTOM, 1]]))).toBeNull();
  });

  it('o keyframe fora da seleção mantém a mesma forma e os mesmos elementos depois de cada comando', () => {
    const { doc, sel } = multiFrameScene(SQUARES.concat([['keyframe', 3], ['rect', [400, 100, 440, 140], '#0000ff', null], ['frame', 1]]));
    const some = onlyKeys(sel, [[0, 0], [0, 1]]);
    expect(isMultiFrame(some)).toBe(true);
    const kept = keyContent(doc, 0, 2);
    const edits = [
      groupStageSelection(doc, some),
      transformStageCommand(doc, some, 'Rotate 90° CW'),
      alignStageSelection(doc, some, 'al-right', null, { library: [] }),
      removeTransformStage(doc, some),
      optimizeStageSelection(doc, some, 50)?.edit,
    ];
    for (const edit of edits) if (edit) expect(keyContent(edit.doc, 0, 2)).toEqual(kept);
    const smooth = adjustStageSelection(doc, some, 'smooth', 1);
    if (smooth) expect(keyContent(smooth.doc, 0, 2)).toEqual(kept);
    expect(commitStageSelection(doc, some).timelines[0]!.layers[0]!.keyframes[2]).toBe(doc.timelines[0]!.layers[0]!.keyframes[2]);
  });
});

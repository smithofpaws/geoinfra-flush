// Um documento de telas montado à mão, no formato do scr-gen: raiz > slide1, slide2 > slide2a > slide2a1, slide2b e tela_ação. Só testes usam este módulo.
import { createDocument, drawOnLayer, type Doc, type Screen, type ScreenParam, type Timeline } from './document';
import { rectangleShape } from './shape';

const SLIDE_PARAMS: readonly ScreenParam[] = [
  { name: 'autoKeyNav', valueType: 'List', value: ['true', 'false', 'inherit'], listIndex: 2 },
  { name: 'autoLoad', valueType: 'Boolean', value: 'true' },
  { name: 'contentPath', valueType: 'String', value: '' },
  { name: 'overlayChildren', valueType: 'Boolean', value: 'false' },
  { name: 'playHidden', valueType: 'Boolean', value: 'true' },
];

/** Uma timeline de uma camada com um retângulo de `fill` em `box` (ou vazia). */
export function screenTimeline(name: string, box: readonly [number, number, number, number] | null, fill = '#ff0000'): Timeline {
  const base = createDocument(name);
  if (!box) return { ...base.timelines[0]!, name };
  const doc = drawOnLayer(base, 0, 0, rectangleShape({ left: box[0], top: box[1], right: box[2], bottom: box[3] }, { color: fill }, null));
  return { ...doc.timelines[0]!, name };
}

const slide = (id: number, name: string, parent: number | null, x: number, y: number, timeline?: Timeline): Screen => ({
  id: `screen-${id}`,
  name,
  parent: parent === null ? null : `screen-${parent}`,
  screenType: 'Slide',
  className: 'mx.screens.Slide',
  matrix: { a: 1, b: 0, c: 0, d: 1, tx: x, ty: y },
  params: SLIDE_PARAMS,
  ...(timeline ? { timeline } : {}),
});

/**
 * screen-1 presentation (275, 180; atual), screen-2 slide1 (-25, 40), screen-3 slide2 (-50, -15), screen-4 slide2a em slide2 (-10, 0),
 * screen-5 slide2a1 em slide2a (-40, 10), screen-6 slide2b em slide2 (-225, -165), screen-7 tela_ação (0, 20). Cada tela com um retângulo de
 * cor própria. `current` = o número da tela atual (a timeline dela fica em timelines[0]).
 */
export function screensDocument(current = 1): Doc {
  const base = createDocument('scr-gen.fla');
  const boxes: readonly [string, number | null, readonly [number, number, number, number] | null, string][] = [
    ['presentation', null, [-275, -180, 275, -140], '#ff0000'],
    ['slide1', 1, [-50, -50, 50, 50], '#00ff00'],
    ['slide2', 1, [-60, -40, 60, 40], '#0000ff'],
    ['slide2a', 3, [-20, -20, 20, 20], '#ffff00'],
    ['slide2a1', 4, [-10, -10, 10, 10], '#00ffff'],
    ['slide2b', 3, null, '#ff00ff'],
    ['tela_ação', 1, [-30, -30, 30, 30], '#888888'],
  ];
  const offsets: readonly [number, number][] = [[275, 180], [-25, 40], [-50, -15], [-10, 0], [-40, 10], [-225, -165], [0, 20]];
  const timelines = boxes.map(([name, , box, fill]) => screenTimeline(name, box, fill));
  const screens = boxes.map(([name, parent], i): Screen => slide(i + 1, name, parent, offsets[i]![0], offsets[i]![1], i + 1 === current ? undefined : timelines[i]!));
  return { ...base, timelines: [timelines[current - 1]!], screens: { sceneName: 'Scene 1', screens } };
}

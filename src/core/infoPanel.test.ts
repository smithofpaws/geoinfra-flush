// Testes do painel Info: o que W, H, X e Y mostram e editam, a memória dos textos, a leitura dos campos, a cor guardada sob o mouse e o ponto do
// cursor. aqui estão as regras com cenas montadas por buildSymbolScene.
import { describe, expect, it } from 'vitest';
import { IDENTITY, rotateAbout, scaleAbout } from './affine';
import { createDocument, frameContentAt, setFrameContent } from './document';
import { focusDocument, enterGroup } from './editInPlace';
import { transformSelection } from './freeTransform';
import { placeFrameSelection, selectAllContent, stageSelectionBox } from './group';
import { setElementPivot } from './groupTransform';
import { stepRecord } from './historyPanel';
import { toggleMask } from './mask';
import { moveStageSelection } from './multiLayer';
import { gradientFill, rectangleShape, type Fill } from './shape';
import { commitSelection, isMultiFrame, moveSelection, type PlacedSelection } from './selection';
import { buildSymbolScene, type SymbolScene } from './symbolScenario';
import { DEFAULT_TOOLBAR, toolbarStyle, withBarSolid, type PaintChange } from './repaint';
import { fittedSideFills } from './gradientPlace';
import { applyStageDelta, transformPanelEdit } from './transformPanel';
import { stagePropertiesTarget } from './drawingObject';
import {
  FACTORY_INFO_PREFS,
  INFO_CURSOR_AT_START,
  INFO_LIMIT_PX,
  INFO_MIN_SIZE_TWIPS,
  INFO_RANGE_MESSAGE,
  INITIAL_INFO_MEMORY,
  commitInfoField,
  fillShownColor,
  formatInfoCursor,
  formatInfoValue,
  infoColorAt,
  infoColorTexts,
  infoCursorPoint,
  infoEdit,
  infoMemoryAfterEdit,
  infoSelectionView,
  infoTexts,
  infoTwips,
  isolatedOrigin,
  nextInfoMemory,
  parseInfoPrefs,
  readInfoField,
  serializeInfoPrefs,
  type InfoMode,
  type InfoTexts,
} from './infoPanel';
import type { SymbolLevel } from './symbolEdit';
import { multiFrameScene } from './multiFrameScenario';

/** Congela um objeto em profundidade: qualquer escrita lança. */
function deepFreeze<T>(o: T): T {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o as object)) deepFreeze(v);
  }
  return o;
}

const SHAPE_STEPS: unknown[] = [['rect', [50, 50, 250, 150], '#ff0000', '#000000', 4], ['selectall']];
const GROUP_STEPS: unknown[] = [['rect', [300, 50, 400, 100], '#0000ff', '#000000'], ['selectall'], ['group'], ['transform', 1, 1, 30]];
const view = (s: SymbolScene, mode: InfoMode = 'registration') => infoSelectionView(s.doc, s.selection, mode);
const texts = (s: SymbolScene, mode: InfoMode = 'registration') => infoTexts(view(s, mode));

/** Forma solta (retângulo de traço 4) selecionada. */
const looseShape = () => buildSymbolScene(SHAPE_STEPS);
/** Grupo de 100 × 50 girado 30°, selecionado. */
const rotatedGroup = () => buildSymbolScene(GROUP_STEPS);
/** Instância de 100 × 60 com o registro no ponto dado, selecionada. */
const instance = (registration: string, ...extra: unknown[]) => buildSymbolScene([['rect', [300, 250, 400, 310], '#ffff00', '#000000'], ['selectall'], ['symbol', 'graphic', 'S', registration], ...extra]);

describe('o que W, H, X e Y mostram', () => {
  it('formatInfoValue: 28.35 → 28.4, 228.35 → 228.3, 10.25 → 10.3, 111.6 e 93.3, -0.02 → 0.0', () => {
    expect(formatInfoValue(28.35)).toBe('28.4');
    expect(formatInfoValue(228.35)).toBe('228.3');
    expect(formatInfoValue(10.25)).toBe('10.3');
    expect(formatInfoValue(111.6)).toBe('111.6');
    expect(formatInfoValue(93.3)).toBe('93.3');
    // Sub-twip: arredonda ao twip e depois a uma casa; o zero negativo vira "0.0".
    expect(formatInfoValue(-0.02)).toBe('0.0');
    expect(formatInfoValue(0)).toBe('0.0');
  });

  it("infoSelectionView: sem seleção e vários quadros → null e os quatro '---'", () => {
    const s = looseShape();
    expect(infoSelectionView(s.doc, null, 'registration')).toBeNull();
    expect(infoTexts(null)).toEqual({ w: '---', h: '---', x: '---', y: '---' });
    const multi: PlacedSelection = { ...s.selection!, keyFrame: 3 };
    expect(isMultiFrame(multi)).toBe(true);
    expect(infoSelectionView(s.doc, multi, 'registration')).toBeNull();
  });

  it('forma de traço 4 → 200 × 100 no canto (caixa sem traço), só o preenchimento → a mesma', () => {
    expect(texts(looseShape())).toEqual({ w: '200.0', h: '100.0', x: '50.0', y: '50.0' });
    const fillOnly = buildSymbolScene([['rect', [50, 50, 250, 150], '#ff0000', null], ['selectall']]);
    expect(texts(fillOnly)).toEqual({ w: '200.0', h: '100.0', x: '50.0', y: '50.0' });
  });

  it('grupo girado 30° → 111,6 × 93,3 em 294,2 / 28,4; forma girada pela Free Transform → a caixa alinhada', () => {
    expect(texts(rotatedGroup())).toEqual({ w: '111.6', h: '93.3', x: '294.2', y: '28.4' });
    const s = looseShape();
    const lifted = transformSelection(s.selection!.lifted, rotateAbout([150, 100], 30));
    const turned: PlacedSelection = { ...s.selection!, lifted };
    const t = infoTexts(infoSelectionView(s.doc, turned, 'registration'));
    expect(Number(t.w)).toBeGreaterThan(200);
    expect(t.w).toBe(formatInfoValue(stageSelectionBox(s.doc, turned)!.maxX - stageSelectionBox(s.doc, turned)!.minX));
  });

  it('instância com registro no centro → caixa do símbolo e X/Y no registro (modo do registro), bitmap → X/Y na translação', () => {
    const c = instance('center');
    expect(texts(c)).toEqual({ w: '100.0', h: '60.0', x: '350.0', y: '280.0' });
    expect(view(c)!.anchor).toBe('registration');
    // Instância girada com o registro no canto: X/Y são a translação da matriz e não o canto da caixa.
    const g = instance('top left', ['transform', 1, 1, 30]);
    const v = view(g)!;
    expect(v.anchor).toBe('registration');
    const m = frameContentAt(g.doc, 0, 0)!.elements[0]!.matrix!;
    expect(v.point).toEqual([m.tx, m.ty]);
    expect(v.point[0]).not.toBe(v.box.minX);
  });

  it('Graphic em Loop → W/H da união dos quadros (a caixa do Properties)', () => {
    const s = instance('top left');
    expect(view(s)!.box).toEqual(stagePropertiesTarget(s.doc, s.selection!)!.box);
  });

  it('grupo + instância, forma + grupo e duas camadas → o canto nos dois modos', () => {
    const both = buildSymbolScene([['rect', [300, 50, 400, 100], '#0000ff', '#000000'], ['selectall'], ['group'], ['deselect'], ['rect', [300, 250, 400, 310], '#ffff00', '#000000'], ['selectrect', [290, 240, 410, 320]], ['symbol', 'graphic', 'S', 'center'], ['selectall']]);
    for (const mode of ['registration', 'pivot'] as const) {
      const v = view(both, mode)!;
      expect(v.anchor).toBe('corner');
      expect(v.point).toEqual([v.box.minX, v.box.minY]);
    }
    const mixed = buildSymbolScene([['rect', [50, 50, 250, 150], '#ff0000', '#000000', 4], ['rect', [300, 50, 400, 100], '#0000ff', '#000000'], ['selectrect', [290, 40, 410, 110]], ['group'], ['deselect'], ['selectall']]);
    expect(view(mixed, 'pivot')!.anchor).toBe('corner');
    const layers = buildSymbolScene([['rect', [50, 50, 150, 110], '#ff0000', '#000000'], ['layer'], ['rect', [200, 50, 300, 110], '#0000ff', '#000000'], ['selectall']]);
    expect(layers.selection!.others?.length).toBe(1);
    for (const mode of ['registration', 'pivot'] as const) expect(view(layers, mode)!.anchor).toBe('corner');
  });

  it('setas: moveStageSelection 1 e 10 px muda X/Y na nova seleção (nextInfoMemory relê)', () => {
    const s = rotatedGroup();
    const mem = nextInfoMemory(INITIAL_INFO_MEMORY, s.selection, 'registration', view(s));
    const moved = moveStageSelection(s.doc, s.selection!, 10, 0);
    const next = nextInfoMemory(mem, moved.selection, 'registration', infoSelectionView(moved.doc, moved.selection, 'registration'));
    expect(next.texts).toEqual({ w: '111.6', h: '93.3', x: '304.2', y: '28.4' });
    const once = moveStageSelection(moved.doc, moved.selection!, 0, 1);
    expect(infoTexts(infoSelectionView(once.doc, once.selection, 'registration')).y).toBe('29.4');
  });

  it('edição no lugar de grupo (focusDocument) e de símbolo: a caixa nas coordenadas da vista', () => {
    // Grupo em edição no lugar: o conteúdo tem a matriz incorporada e a seleção de dentro lê a caixa na cena.
    const g = buildSymbolScene([['rect', [300, 50, 400, 100], '#0000ff', '#000000'], ['selectall'], ['group'], ['deselect']]);
    const entered = enterGroup(frameContentAt(g.doc, 0, 0)!, [], 0, null)!;
    const inside = focusDocument(setFrameContent(g.doc, 0, 0, entered.root), { layer: 0, frame: 0, levels: entered.levels });
    const selected = placeFrameSelection({ layer: 0, frame: 0 }, selectAllContent(frameContentAt(inside, 0, 0)!)!);
    expect(infoTexts(infoSelectionView(inside, selected, 'registration'))).toEqual({ w: '100.0', h: '50.0', x: '300.0', y: '50.0' });
    // Edição no lugar do grupo girado: a matriz foi incorporada, a caixa é a da cena.
    const turned = rotatedGroup();
    const inTurned = enterGroup(frameContentAt(turned.doc, 0, 0)!, [], 0, null)!;
    const focusedTurned = focusDocument(setFrameContent(turned.doc, 0, 0, inTurned.root), { layer: 0, frame: 0, levels: inTurned.levels });
    const selectedTurned = placeFrameSelection({ layer: 0, frame: 0 }, selectAllContent(frameContentAt(focusedTurned, 0, 0)!)!);
    expect(infoTexts(infoSelectionView(focusedTurned, selectedTurned, 'registration'))).toEqual({ w: '111.6', h: '93.3', x: '294.2', y: '28.4' });
  });
});

describe('o botão de registro', () => {
  it('modo do ponto: forma → centro da caixa e o ponto movido pela Free Transform; grupo e instância → o ponto deles, também movido; depois de escalar o grupo, o ponto escalado', () => {
    const shape = looseShape();
    expect(view(shape, 'pivot')!.point).toEqual([150, 100]);
    expect(texts(shape, 'pivot')).toEqual({ w: '200.0', h: '100.0', x: '150.0', y: '100.0' });
    const moved: PlacedSelection = { ...shape.selection!, lifted: transformSelection(shape.selection!.lifted, IDENTITY) };
    expect(infoSelectionView(shape.doc, moved, 'pivot')!.point).toBeDefined();
    // Grupo com o ponto movido (Free Transform): o painel mostra o ponto do elemento.
    const g = buildSymbolScene([['rect', [300, 50, 400, 100], '#0000ff', '#000000'], ['selectall'], ['group']]);
    expect(view(g, 'pivot')!.point).toEqual([350, 75]);
    const c = frameContentAt(g.doc, 0, 0)!;
    const withPivot = setFrameContent(g.doc, 0, 0, { shape: c.shape, elements: [setElementPivot(c.elements[0]!, [310, 60])] });
    expect(infoSelectionView(withPivot, g.selection, 'pivot')!.point).toEqual([310, 60]);
    // Escalado junto: 300..430 com ponto no meio vira 365.
    const wide = buildSymbolScene([['rect', [300, 50, 430, 100], '#0000ff', '#000000'], ['selectall'], ['group']]);
    expect(view(wide, 'pivot')!.point[0]).toBe(365);
  });

  it('modo do registro: canto; instância girada com registro no canto → translação, não o canto da caixa', () => {
    expect(view(looseShape(), 'registration')!.point).toEqual([50, 50]);
    expect(view(rotatedGroup(), 'registration')!.anchor).toBe('corner');
    const g = instance('top left', ['transform', 1, 1, 30]);
    const m = frameContentAt(g.doc, 0, 0)!.elements[0]!.matrix!;
    expect(view(g, 'registration')!.point).toEqual([m.tx, m.ty]);
  });

  it('vários elementos e várias camadas → canto nos dois modos', () => {
    const two = buildSymbolScene([['rect', [300, 50, 400, 100], '#0000ff', '#000000'], ['selectall'], ['group'], ['deselect'], ['rect', [450, 50, 500, 100], '#00ff00', '#000000'], ['selectrect', [440, 40, 510, 110]], ['group'], ['selectall']]);
    for (const mode of ['registration', 'pivot'] as const) {
      expect(view(two, mode)!.anchor).toBe('corner');
      expect(texts(two, mode).x).toBe('300.0');
    }
  });

  it('nextInfoMemory: trocar o modo relê os textos; mesma seleção e modo mantêm a memória', () => {
    const s = looseShape();
    const reg = nextInfoMemory(INITIAL_INFO_MEMORY, s.selection, 'registration', view(s, 'registration'));
    expect(reg.texts.x).toBe('50.0');
    expect(nextInfoMemory(reg, s.selection, 'registration', view(s, 'registration'))).toBe(reg);
    const piv = nextInfoMemory(reg, s.selection, 'pivot', view(s, 'pivot'));
    expect(piv).not.toBe(reg);
    expect(piv.texts).toEqual({ w: '200.0', h: '100.0', x: '150.0', y: '100.0' });
    const none = nextInfoMemory(piv, null, 'pivot', null);
    expect(none.texts).toEqual({ w: '---', h: '---', x: '---', y: '---' });
  });

  it('parseInfoPrefs: null, estragado, versão 2 e modo desconhecido → registration; serializeInfoPrefs ida e volta', () => {
    expect(parseInfoPrefs(null)).toEqual(FACTORY_INFO_PREFS);
    expect(parseInfoPrefs('{nao é json')).toEqual(FACTORY_INFO_PREFS);
    expect(parseInfoPrefs('{"version":2,"mode":"pivot"}')).toEqual(FACTORY_INFO_PREFS);
    expect(parseInfoPrefs('{"version":1,"mode":"centro"}')).toEqual(FACTORY_INFO_PREFS);
    expect(parseInfoPrefs('null')).toEqual(FACTORY_INFO_PREFS);
    expect(parseInfoPrefs(serializeInfoPrefs({ mode: 'pivot' }))).toEqual({ mode: 'pivot' });
    expect(FACTORY_INFO_PREFS.mode).toBe('registration');
  });
});

describe('editar W, H, X e Y', () => {
  const all = (s: SymbolScene, mode: InfoMode = 'registration'): InfoTexts => texts(s, mode);
  const apply = (s: SymbolScene, mode: InfoMode, field: 'w' | 'h' | 'x' | 'y', text: string) => {
    const c = commitInfoField(s.doc, s.selection, mode, all(s, mode), field, text);
    if (c.kind !== 'apply') throw new Error(`não aplicou: ${c.kind}`);
    return c;
  };
  const boxAfter = (_s: SymbolScene, c: ReturnType<typeof apply>) => stageSelectionBox(c.edit.doc, c.edit.selection!)!;

  it('infoTwips: 12,345 → 246, 12,37 → 247, 10,06 → 201, 10,04 → 200, 4,35 → 87, -10,06 → -201', () => {
    expect([12.345, 12.37, 10.06, 10.04, 4.35, -10.06].map(infoTwips)).toEqual([246, 247, 201, 200, 87, -201]);
  });

  it("readInfoField: W/H 0, 0,04, 0,05, 0,5 → 20 twips; 5760 aceito, 5761 e -1 recusados; X/Y ±5760 aceitos, ±5761 recusados; 'abc' e '' → revert", () => {
    for (const t of ['0', '0.04', '0.05', '0.5']) expect(readInfoField('w', t), t).toEqual({ kind: 'value', twips: INFO_MIN_SIZE_TWIPS });
    expect(readInfoField('h', '5760')).toEqual({ kind: 'value', twips: INFO_LIMIT_PX * 20 });
    expect(readInfoField('w', '5761').kind).toBe('refused');
    expect(readInfoField('h', '-1').kind).toBe('refused');
    expect(readInfoField('x', '5760')).toEqual({ kind: 'value', twips: 115200 });
    expect(readInfoField('y', '-5760')).toEqual({ kind: 'value', twips: -115200 });
    expect(readInfoField('x', '5761').kind).toBe('refused');
    expect(readInfoField('y', '-5761').kind).toBe('refused');
    expect(readInfoField('x', 'abc').kind).toBe('revert');
    expect(readInfoField('w', '').kind).toBe('revert');
    expect(readInfoField('w', '1,5').kind).toBe('revert');
    expect(readInfoField('x', '10.06')).toEqual({ kind: 'value', twips: 201 });
  });

  it('infoEdit forma: W 100 no canto (50..250 → 50..150), no ponto (→ 100..200); X 10 no ponto (→ −90..110); forma levantada, traço 4 continua', () => {
    const s = looseShape();
    const w = apply(s, 'registration', 'w', '100');
    const b = boxAfter(s, w);
    expect([b.minX, b.maxX]).toEqual([50, 150]);
    expect(w.action).toBe('info.size');
    // A forma continua levantada (só funde ao soltar) e o traço não escala.
    expect(frameContentAt(w.edit.doc, 0, 0)!.shape).toBe(frameContentAt(s.doc, 0, 0)!.shape);
    expect(w.edit.selection!.lifted.floating.edges.every((e) => !e.stroke || e.stroke.thickness === 4)).toBe(true);
    const tp = apply(s, 'pivot', 'w', '100');
    expect([boxAfter(s, tp).minX, boxAfter(s, tp).maxX]).toEqual([100, 200]);
    const x = apply(s, 'pivot', 'x', '10');
    const bx = boxAfter(s, x);
    expect([bx.minX, bx.maxX]).toEqual([-90, 110]);
    expect(x.action).toBe('info.position');
    expect(w.edit.current).toBeNull();
  });

  it('instância no modo do registro: W 50 e H 30 com o registro parado (300..400 → 350..400; 250..310 → 280..310), X leva o registro', () => {
    const s = instance('bottom right');
    expect(texts(s)).toEqual({ w: '100.0', h: '60.0', x: '400.0', y: '310.0' });
    const w = apply(s, 'registration', 'w', '50');
    expect([boxAfter(s, w).minX, boxAfter(s, w).maxX]).toEqual([350, 400]);
    const h = apply(s, 'registration', 'h', '30');
    expect([boxAfter(s, h).minY, boxAfter(s, h).maxY]).toEqual([280, 310]);
    const x = apply(s, 'registration', 'x', '500');
    expect(boxAfter(s, x).maxX).toBe(500);
    const centre = instance('center');
    const cw = apply(centre, 'pivot', 'w', '50');
    expect([boxAfter(centre, cw).minX, boxAfter(centre, cw).maxX]).toEqual([325, 375]);
  });

  it('os quatro campos juntos: 100,35 × 60,15 com W 50 → H 60,1; grupo 99,65 × 59,85 com X 10 → Y 250,2, W 99,7, H 59,9; no modo do ponto o ponto vai ao texto', () => {
    const odd = buildSymbolScene([['rect', [50, 50, 150.35, 110.15], '#ff0000', null], ['selectall']]);
    // O texto é o toFixed(1) do número: 100,35 → "100.3" e 60,15 → "60.1".
    expect(texts(odd)).toEqual({ w: '100.3', h: '60.1', x: '50.0', y: '50.0' });
    const w = apply(odd, 'registration', 'w', '50');
    const b = boxAfter(odd, w);
    // O H do texto (60.1 = 1202 twips) é aplicado junto: a altura sai do texto e não da caixa de 60,15.
    expect(Math.round((b.maxY - b.minY) * 20)).toBe(1202);
    expect(w.applied).toEqual({ w: 1000, h: 1202, x: 1000, y: 1000 });
    const grp = buildSymbolScene([['rect', [100.35, 250.15, 200, 310], '#ff0000', null], ['selectall'], ['group']]);
    const x = apply(grp, 'registration', 'x', '10');
    expect(x.applied.x).toBe(200);
    expect(x.applied.w).toBe(Math.round(infoTwips(Number(texts(grp).w))));
    // Modo do ponto: o ponto de transformação vai ao texto digitado.
    const pivot = apply(odd, 'pivot', 'x', '10');
    expect(pivot.applied.x).toBe(200);
  });

  it('o cadeado do Properties não conta (nenhum parâmetro de proporção)', () => {
    const s = looseShape();
    const w = apply(s, 'registration', 'w', '100');
    const b = boxAfter(s, w);
    expect(b.maxY - b.minY).toBe(100);
    const h = apply(s, 'registration', 'h', '40');
    expect(boxAfter(s, h).maxX - boxAfter(s, h).minX).toBe(200);
    expect(infoEdit.length).toBe(4);
  });

  it('commitInfoField: mesmo número → none; texto → revert; fora da faixa → refused com INFO_RANGE_MESSAGE e nada muda; aplicado → action info.size (W, H) ou info.position (X, Y)', () => {
    const s = looseShape();
    const shown = texts(s);
    expect(commitInfoField(s.doc, s.selection, 'registration', shown, 'w', '200')).toEqual({ kind: 'none' });
    expect(commitInfoField(s.doc, s.selection, 'registration', shown, 'w', '200.0')).toEqual({ kind: 'none' });
    expect(commitInfoField(s.doc, s.selection, 'registration', shown, 'w', 'abc')).toEqual({ kind: 'revert' });
    expect(commitInfoField(s.doc, s.selection, 'registration', shown, 'w', '6000')).toEqual({ kind: 'refused', message: INFO_RANGE_MESSAGE });
    expect(commitInfoField(s.doc, s.selection, 'registration', shown, 'h', '-50').kind).toBe('refused');
    expect(commitInfoField(s.doc, s.selection, 'registration', shown, 'x', '9000').kind).toBe('refused');
    expect(commitInfoField(s.doc, null, 'registration', shown, 'w', '100')).toEqual({ kind: 'none' });
    expect(apply(s, 'registration', 'h', '40').action).toBe('info.size');
    expect(apply(s, 'registration', 'y', '20').action).toBe('info.position');
  });

  it("infoMemoryAfterEdit: depois de W 12,37 o campo mostra '12.4' e o X seguinte aplica 12,4", () => {
    const s = looseShape();
    const c = apply(s, 'registration', 'w', '12.37');
    expect(c.applied.w).toBe(247);
    const mem = infoMemoryAfterEdit(c.edit.selection, 'registration', c.applied);
    expect(mem.texts.w).toBe('12.4');
    expect(mem.selection).toBe(c.edit.selection);
    const next = commitInfoField(c.edit.doc, c.edit.selection, 'registration', mem.texts, 'x', '60');
    expect(next.kind).toBe('apply');
    if (next.kind === 'apply') expect(next.applied.w).toBe(248);
  });

  it('várias camadas: um StageEdit muda todas, current null, sel.pivot não é criado', () => {
    const s = buildSymbolScene([['rect', [50, 50, 150, 110], '#ff0000', '#000000'], ['layer'], ['rect', [200, 50, 300, 110], '#0000ff', '#000000'], ['selectall']]);
    expect(texts(s)).toEqual({ w: '250.0', h: '60.0', x: '50.0', y: '50.0' });
    const c = apply(s, 'registration', 'w', '500');
    expect(c.edit.current).toBeNull();
    expect(c.edit.selection!.pivot).toBeUndefined();
    const b = boxAfter(s, c);
    expect([b.minX, b.maxX]).toEqual([50, 550]);
    expect(c.edit.selection!.others?.length).toBe(1);
  });

  it('a seleção de antes é o que o Ctrl+Z devolve (o resultado não reaproveita objetos mutados)', () => {
    const s = deepFreeze(looseShape());
    const c = commitInfoField(s.doc, s.selection, 'registration', texts(s), 'w', '100');
    expect(c.kind).toBe('apply');
    if (c.kind === 'apply') {
      expect(c.edit.selection).not.toBe(s.selection);
      expect(c.edit.doc).toBeDefined();
    }
    expect(s.selection!.lifted.dx).toBe(0);
  });
});

describe('a cor sob o mouse', () => {
  const ctxOf = (s: SymbolScene, extra: Partial<Parameters<typeof infoColorAt>[2]> = {}) => ({ frame: s.frame, selection: s.selection, pixel: 1, ...extra });
  const colorAt = (s: SymbolScene, p: [number, number], extra: Partial<Parameters<typeof infoColorAt>[2]> = {}) => infoColorAt(s.doc, p, ctxOf(s, extra));
  const stack = (): SymbolScene => buildSymbolScene([['rect', [30, 30, 180, 130], '#ff0000', null], ['layer'], ['rect', [130, 80, 280, 180], '#00ff0080', null], ['deselect']]);

  it('infoColorAt: preenchimento sólido; verde 50% numa camada de cima sobre vermelho → 0 255 0 128 (não a mistura); traço de 10 a 3 px da borda → o traço; fundo e fora do palco → null', () => {
    const s = stack();
    expect(colorAt(s, [80, 60])).toEqual({ r: 255, g: 0, b: 0, a: 255 });
    expect(colorAt(s, [155, 105])).toEqual({ r: 0, g: 255, b: 0, a: 128 });
    expect(colorAt(s, [500, 380])).toBeNull();
    expect(colorAt(s, [-20, -20])).toBeNull();
    const stroked = buildSymbolScene([['rect', [300, 220, 400, 300], '#ffff00', '#000000', 10], ['deselect']]);
    expect(colorAt(stroked, [303, 260])).toEqual({ r: 0, g: 0, b: 0, a: 255 });
    expect(colorAt(stroked, [350, 260])).toEqual({ r: 255, g: 255, b: 0, a: 255 });
    expect(colorAt(stroked, [310, 260])).toEqual({ r: 255, g: 255, b: 0, a: 255 });
  });

  it('grupo e instância (com Tint) → null e tapam a camada de baixo; Drawing Object girado → a forma dele', () => {
    const covered = buildSymbolScene([['rect', [30, 30, 180, 130], '#ff0000', null], ['layer'], ['rect', [30, 30, 100, 100], '#0000ff', null], ['selectall'], ['group'], ['deselect']]);
    expect(colorAt(covered, [50, 50])).toBeNull();
    expect(colorAt(covered, [150, 110])).toEqual({ r: 255, g: 0, b: 0, a: 255 });
    const tinted = buildSymbolScene([['rect', [320, 30, 420, 110], '#0000ff', null], ['selectall'], ['symbol', 'graphic', 'T', 'top left'], ['cfx', 'tint', '#ff0000', 50], ['deselect']]);
    expect(colorAt(tinted, [370, 70])).toBeNull();
    const drawing = buildSymbolScene([['on'], ['rect', [50, 250, 150, 300], '#00ff00', '#000000'], ['off'], ['deselect']]);
    expect(colorAt(drawing, [100, 275])).toEqual({ r: 0, g: 255, b: 0, a: 255 });
    const turned = buildSymbolScene([['on'], ['rect', [50, 250, 150, 300], '#00ff00', '#000000'], ['off'], ['transform', 1, 1, 30]]);
    expect(colorAt(turned, [100, 275])).toEqual({ r: 0, g: 255, b: 0, a: 255 });
  });

  it('camada escondida não conta; em contorno só o traço; Mask ativa não conta; onlyLayer (edição no lugar) → as outras camadas null', () => {
    const hidden = buildSymbolScene([['rect', [30, 320, 130, 390], '#ff00ff', null], ['hide', 0], ['deselect']]);
    expect(colorAt(hidden, [80, 355])).toBeNull();
    const outline = buildSymbolScene([['rect', [160, 320, 260, 390], '#808080', '#000000'], ['outline', 0], ['deselect']]);
    expect(colorAt(outline, [210, 355])).toBeNull();
    expect(colorAt(outline, [160, 355])).toEqual({ r: 0, g: 0, b: 0, a: 255 });
    const two = buildSymbolScene([['rect', [30, 30, 180, 130], '#ff0000', null], ['layer'], ['rect', [30, 30, 100, 100], '#0000ff', null], ['deselect']]);
    expect(colorAt(two, [50, 50], { onlyLayer: 1 })).toEqual({ r: 255, g: 0, b: 0, a: 255 });
    expect(colorAt(two, [150, 110], { onlyLayer: 0 })).toBeNull();
    expect(colorAt(two, [150, 110], { onlyLayer: 1 })).toEqual({ r: 255, g: 0, b: 0, a: 255 });
    // Mask ativa (máscara e mascarada travadas): o conteúdo da máscara some; a mascarada conta inteira, sem o corte.
    const base = buildSymbolScene([['rect', [30, 30, 180, 130], '#ff0000', null], ['layer'], ['rect', [30, 30, 100, 100], '#0000ff', null], ['deselect']]);
    const masked = { ...base.doc, timelines: [toggleMask(base.doc.timelines[0]!, 0)!] };
    expect(masked.timelines[0]!.layers.map((l) => [l.layerType, l.locked])).toEqual([['mask', true], ['masked', true]]);
    expect(colorAt({ ...base, doc: masked }, [50, 50])).toEqual({ r: 255, g: 0, b: 0, a: 255 });
    expect(colorAt({ ...base, doc: masked }, [150, 110])).toEqual({ r: 255, g: 0, b: 0, a: 255 });
    expect(colorAt(base, [50, 50])).toEqual({ r: 0, g: 0, b: 255, a: 255 });
  });

  it('quadro do meio de Shape Tween → a camada não conta', () => {
    const t = buildSymbolScene([
      ['poly', [[50, 50], [150, 50], [150, 150], [50, 150]], '#ff0000', null],
      ['insertKeyframe', 10],
      ['poly', [[250, 50], [350, 50], [350, 150], [250, 150]], '#0000ff', null],
      ['tween', 1],
      ['frame', 5],
    ]);
    expect(colorAt(t, [100, 100])).toBeNull();
    expect(infoColorAt(t.doc, [100, 100], { frame: 0, selection: null, pixel: 1 })).toEqual({ r: 255, g: 0, b: 0, a: 255 });
  });

  it('seleção movida e não solta: a cor no lugar novo, o lugar velho vazio; repintada: a cor nova; colada: por cima dos elementos', () => {
    const s = buildSymbolScene([['rect', [30, 30, 130, 130], '#ff0000', null], ['selectall']]);
    const frozen = deepFreeze(s);
    expect(colorAt(frozen, [50, 50])).toEqual({ r: 255, g: 0, b: 0, a: 255 });
    const moved: PlacedSelection = { ...s.selection!, lifted: moveSelection(s.selection!.lifted, 200, 0) };
    expect(infoColorAt(s.doc, [50, 50], { frame: 0, selection: moved, pixel: 1 })).toBeNull();
    expect(infoColorAt(s.doc, [250, 50], { frame: 0, selection: moved, pixel: 1 })).toEqual({ r: 255, g: 0, b: 0, a: 255 });
    // Colada: a cópia fica por cima dos elementos, mesmo sobre um grupo.
    const pastedOver = buildSymbolScene([['rect', [30, 30, 130, 130], '#ff0000', null], ['selectall'], ['group'], ['deselect']]);
    expect(colorAt(pastedOver, [50, 50])).toBeNull();
    const withPaste: PlacedSelection = { layer: 0, frame: 0, lifted: { ...moved.lifted, original: { edges: [] }, rest: { edges: [] }, floating: rectangleShape({ left: 30, top: 30, right: 130, bottom: 130 }, { color: '#00ff00' }, null), dx: 0, dy: 0, pasted: true } };
    expect(infoColorAt(pastedOver.doc, [50, 50], { frame: 0, selection: withPaste, pixel: 1 })).toEqual({ r: 0, g: 255, b: 0, a: 255 });
  });

  it('bitmap: o pixel do PixelSource no ponto local (girado e escalado), fora → o que está embaixo; sem PixelSource → null', () => {
    const item = { kind: 'bitmap' as const, id: 'x', name: 'opaco.png', width: 40, height: 20, compression: 'lossless' as const, data: { kind: 'lossless' as const, bytes: new Uint8Array(0) } } as never;
    const s = buildSymbolScene([['import', 'opaco.png', 100, 100], ['deselect']], undefined, { bitmap: () => item });
    const calls: [string, number, number][] = [];
    const pixelOf = (id: string, x: number, y: number) => {
      calls.push([id, x, y]);
      return [x, 0, 0, 255] as const;
    };
    // O bitmap ocupa 80..120 × 90..110: o ponto (85.5, 100.2) é o pixel local (5, 10).
    expect(colorAt(s, [85.5, 100.2], { pixelOf })).toEqual({ r: 5, g: 0, b: 0, a: 255 });
    expect(calls.at(-1)).toEqual(['media-1', 5, 10]);
    expect(colorAt(s, [85.5, 100.2])).toBeNull();
    expect(colorAt(s, [10, 10], { pixelOf })).toBeNull();
  });

  it('gradiente: fillShownColor = solid; sem solid → null', () => {
    const g = { kind: 'linear' as const, stops: [{ color: '#ff0000', position: 0 }, { color: '#0000ff', position: 255 }], overflow: 'extend' as const, linearRGB: false, matrix: { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 } };
    expect(fillShownColor(gradientFill(g, '#7b7b7b'))).toEqual({ r: 123, g: 123, b: 123, a: 255 });
    expect(fillShownColor(gradientFill(g))).toBeNull();
    expect(fillShownColor({ color: '#ff000080' })).toEqual({ r: 255, g: 0, b: 0, a: 128 });
  });

  it("infoColorTexts: 128 → '50%', 131 → '51%', 7 → '3%', null → '-'", () => {
    expect(infoColorTexts({ r: 0, g: 255, b: 0, a: 128 })).toEqual({ r: '0', g: '255', b: '0', a: '50%' });
    expect(infoColorTexts({ r: 1, g: 2, b: 3, a: 131 }).a).toBe('51%');
    expect(infoColorTexts({ r: 1, g: 2, b: 3, a: 7 }).a).toBe('3%');
    expect(infoColorTexts(null)).toEqual({ r: '-', g: '-', b: '-', a: '-' });
  });

  it('toolbarStyle põe solid = fillColor; withBarSolid; fittedSideFills com solid e keep', () => {
    const g = { kind: 'linear' as const, stops: [{ color: '#ff0000', position: 0 }, { color: '#0000ff', position: 255 }], overflow: 'extend' as const, linearRGB: false, matrix: { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 } };
    const bar = { ...DEFAULT_TOOLBAR, fillColor: '#ffaa00', fillGradient: g };
    expect(toolbarStyle(bar, 'rectangle').fill?.solid).toBe('#ffaa00');
    expect(toolbarStyle(DEFAULT_TOOLBAR, 'rectangle').fill).toEqual({ color: '#7b7b7b' });
    const change: PaintChange = { kind: 'fillGradient', gradient: g, fit: 'refit', gesture: 'swatch' as never };
    expect(withBarSolid(change, bar)).toEqual({ ...change, solid: '#ffaa00' });
    const given = { ...change, solid: '#112233' };
    expect(withBarSolid(given, bar)).toBe(given);
    const solidChange: PaintChange = { kind: 'fillColor', color: '#00ff00' };
    expect(withBarSolid(solidChange, bar)).toBe(solidChange);
    const shape = rectangleShape({ left: 0, top: 0, right: 100, bottom: 50 }, { color: '#ff0000' }, null);
    const fills = [...fittedSideFills(shape, 'all', g, false, '#ffaa00').values()];
    expect(fills.length).toBeGreaterThan(0);
    expect(fills.every((f) => f.solid === '#ffaa00')).toBe(true);
    // keep: o lado que já tinha gradiente guarda o solid dele; sem solid cai no da mudança.
    const painted = rectangleShape({ left: 0, top: 0, right: 100, bottom: 50 }, gradientFill(g, '#010203'), null);
    const kept = [...fittedSideFills(painted, 'all', g, true, '#ffaa00').values()].filter((f): f is Fill => !!f);
    expect(kept.every((f) => f.solid === '#010203')).toBe(true);
    const noSolid = rectangleShape({ left: 0, top: 0, right: 100, bottom: 50 }, gradientFill(g), null);
    expect([...fittedSideFills(noSolid, 'all', g, true, '#ffaa00').values()].every((f) => f.solid === '#ffaa00')).toBe(true);
    expect([...fittedSideFills(noSolid, 'all', g, true).values()].every((f) => !('solid' in f))).toBe(true);
  });
});

describe('o cursor', () => {
  it("formatInfoCursor: 0 → '0.0', 0.125 → '0.1', 10.25 → '10.3', 20.375 → '20.4', 50.625 → '50.6', -0.04 → '0.0'", () => {
    expect([0, 0.125, 10.25, 20.375, 50.625, -0.04, -20].map(formatInfoCursor)).toEqual(['0.0', '0.1', '10.3', '20.4', '50.6', '0.0', '-20.0']);
  });

  it('infoCursorPoint: sem edição o próprio; no lugar volta à cena (+ offset); isolada fica no símbolo; no lugar dentro de isolada fica no símbolo isolado', () => {
    expect(infoCursorPoint([10, 20], null)).toEqual([10, 20]);
    expect(infoCursorPoint([10, 20], { offset: [100, 50], isolated: null })).toEqual([110, 70]);
    // Isolada: o ponto do palco (275, 200) menos o deslocamento = coordenadas do símbolo (registro em 0, 0).
    expect(infoCursorPoint([275, 200], { offset: [0, 0], isolated: [275, 200] })).toEqual([0, 0]);
    expect(infoCursorPoint([5, 5], { offset: [270, 195], isolated: [275, 200] })).toEqual([0, 0]);
  });

  it('isolatedOrigin: null sem nível isolado; a translação do isolado mais de dentro', () => {
    const level = (mode: 'isolated' | 'inPlace', tx: number, ty: number) => ({ symbolId: 's', mode, entry: 1, view: { ...IDENTITY, tx, ty }, outer: undefined as never }) as SymbolLevel;
    expect(isolatedOrigin([])).toBeNull();
    expect(isolatedOrigin([level('inPlace', 5, 6)])).toBeNull();
    expect(isolatedOrigin([level('isolated', 275, 200), level('inPlace', 300, 220)])).toEqual([275, 200]);
    expect(isolatedOrigin([level('isolated', 1, 2), level('isolated', 3, 4)])).toEqual([3, 4]);
  });

  it("INFO_CURSOR_AT_START = '100' / '100'", () => {
    expect(INFO_CURSOR_AT_START).toEqual({ x: '100', y: '100' });
  });
});

describe('a regra vive no core', () => {
  it('infoEdit usa applyStageDelta (o mesmo resultado que a Free Transform com a mesma afim; matriz a–d múltiplos de 1/65536, tx/ty de 1/20)', () => {
    const s = rotatedGroup();
    const target = { w: 2000, h: 1500, x: 6000, y: 700 };
    const edit = infoEdit(s.doc, s.selection!, 'registration', target)!;
    const e = frameContentAt(edit.doc, 0, 0)!.elements[0]!;
    for (const k of ['a', 'b', 'c', 'd'] as const) expect(Math.abs(e.matrix![k] * 65536 - Math.round(e.matrix![k] * 65536))).toBeLessThan(1e-6);
    for (const k of ['tx', 'ty'] as const) expect(Math.abs(e.matrix![k] * 20 - Math.round(e.matrix![k] * 20))).toBeLessThan(1e-6);
    const v = view(s)!;
    const fx = 2000 / 20 / (v.box.maxX - v.box.minX);
    const fy = 1500 / 20 / (v.box.maxY - v.box.minY);
    const by = applyStageDelta(s.doc, s.selection!, { a: fx, b: 0, c: 0, d: fy, tx: 300 - v.point[0] * fx + 0, ty: 35 - v.point[1] * fy }, null);
    const direct = stageSelectionBox(by.doc, by.selection!)!;
    const info = stageSelectionBox(edit.doc, edit.selection!)!;
    expect(info.maxX - info.minX).toBeCloseTo(direct.maxX - direct.minX, 1);
    expect(info.maxX - info.minX).toBeCloseTo(100, 0);
  });

  it('applyStageDelta com o ponto dá o mesmo que antes (transformPanelEdit inalterado) e com null não cria sel.pivot', () => {
    const s = buildSymbolScene([['rect', [50, 50, 150, 110], '#ff0000', '#000000'], ['layer'], ['rect', [200, 50, 300, 110], '#0000ff', '#000000'], ['selectall']]);
    const scale = scaleAbout([50, 50], 2, 2);
    expect(applyStageDelta(s.doc, s.selection!, scale, [50, 50]).selection!.pivot).toEqual([50, 50]);
    expect(applyStageDelta(s.doc, s.selection!, scale, null).selection!.pivot).toBeUndefined();
    // Com o ponto que já existia, null o leva pela afim (no twip).
    const withPivot = { ...s.selection!, pivot: [100, 100] as const };
    expect(applyStageDelta(s.doc, withPivot, scale, null).selection!.pivot).toEqual([150, 150]);
    expect(transformPanelEdit(s.doc, s.selection!, { width: 200, height: 200, skewH: 0, skewV: 0 })!.selection!.pivot).toBeDefined();
  });

  it('não muta as entradas (doc, seleção e formas congelados)', () => {
    const s = deepFreeze(looseShape());
    const g = deepFreeze(rotatedGroup());
    for (const scene of [s, g]) {
      expect(() => infoSelectionView(scene.doc, scene.selection, 'pivot')).not.toThrow();
      expect(() => infoEdit(scene.doc, scene.selection!, 'registration', { w: 1000, h: 1000, x: 0, y: 0 })).not.toThrow();
      expect(() => infoColorAt(scene.doc, [60, 60], { frame: 0, selection: scene.selection, pixel: 1 })).not.toThrow();
    }
    expect(() => commitSelection(s.selection!.lifted)).not.toThrow();
    expect(createDocument()).toBeDefined();
  });

  it('stepRecord: info.size = Scale, info.position = Move', () => {
    expect(stepRecord('info.size').name).toBe('Scale');
    expect(stepRecord('info.position').name).toBe('Move');
    expect(stepRecord('info.size').merge).toBeUndefined();
    expect(stepRecord('info.position').merge).toBeUndefined();
  });
});

describe('Info com vários keyframes', () => {
  it('vários quadros: a caixa de tudo e o canto nos dois modos', () => {
    const { doc, sel } = multiFrameScene([['rect', [100, 100, 140, 140], '#ff0000', null], ['keyframe', 2], ['selectall'], ['delete'], ['rect', [200, 160, 260, 220], '#00ff00', null], ['frame', 1]]);
    for (const mode of ['registration', 'pivot'] as const) {
      const shown = infoTexts(infoSelectionView(doc, sel, mode));
      expect([shown.w, shown.h]).toEqual(['160.0', '120.0']);
    }
    expect(infoTexts(infoSelectionView(doc, sel, 'registration')).x).toBe('100.0');
    expect(infoTexts(infoSelectionView(doc, sel, 'pivot')).x).toBe('100.0');
  });
});

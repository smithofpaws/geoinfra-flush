// Camadas Mask e mascaradas: os comandos Mask e Show Masking, o papel de cada linha no palco (maskRoles), a silhueta que a máscara dá no quadro
// (maskClipAt) e o ponto coberto (maskCovers). as.
import { currentFrameOnlyRows } from './mask';
import { describe, expect, it } from 'vitest';
import { blankKeyframe, createLayer, type Layer, type Timeline } from './document';
import type { GroupElement } from './document';
import { checkLayerTree } from './layers';
import { contentClip, maskClipAt, maskCovers, maskRoles, showMasking, shownClip, toggleMask } from './mask';
import { emptyShape, lineShape, ovalShape, rectangleShape, type Shape } from './shape';
import { sampleField } from './text/fixtures';

const RED = { color: '#ff0000' };
const BLACK = { color: '#000000', thickness: 10 };
const rect = (left: number, top: number, right: number, bottom: number, fill: typeof RED | null = RED, stroke: typeof BLACK | null = null): Shape =>
  rectangleShape({ left, top, right, bottom }, fill, stroke);

/** Uma linha de teste: o id é o nome; `shape` e `elements` ficam no keyframe do quadro 1 (que ocupa 3 quadros). */
const row = (name: string, o: Partial<Layer> = {}, shape?: Shape, elements: GroupElement[] = []): Layer => {
  const base = { ...createLayer(1), id: name, name, ...o };
  return shape || elements.length ? { ...base, keyframes: [{ ...blankKeyframe(0, 3), ...(shape ? { shape } : {}), elements }] } : base;
};
const tl = (...layers: Layer[]): Timeline => ({ name: 'Scene 1', layers });
const group = (shape: Shape, o: Partial<GroupElement> = {}): GroupElement => ({ kind: 'group', shape, elements: [], ...o });
/** "Nome" + "*" máscara, "~" mascarada, "!" travada: a lista como a Timeline a mostra. */
const show = (t: Timeline) => t.layers.map((l) => `${l.name}${l.layerType === 'mask' ? '*' : l.layerType === 'masked' ? '~' : ''}${l.parentId ? `<${l.parentId}` : ''}${l.locked ? '!' : ''}`);

describe('toggleMask: o botão direito > Mask', () => {
  it('comum com comum abaixo: máscara e mascarada, as duas travadas; só a máscara e a de baixo mudam', () => {
    const t = tl(row('A'), row('B'), row('C'));
    const r = toggleMask(t, 0)!;
    expect(show(r)).toEqual(['A*!', 'B~<A!', 'C']);
    expect(r.layers[2]).toBe(t.layers[2]);
    expect(checkLayerTree(r.layers)).toBeNull();
    // A que já estava travada continua; a de baixo é travada de qualquer jeito.
    expect(show(toggleMask(tl(row('A', { locked: true }), row('B')), 0)!)).toEqual(['A*!', 'B~<A!']);
  });

  it('sozinha: fim da lista, outra máscara, pasta ou nível diferente embaixo viram só máscara, sem travar', () => {
    expect(show(toggleMask(tl(row('A'), row('B')), 1)!)).toEqual(['A', 'B*']);
    expect(show(toggleMask(tl(row('A'), row('M', { layerType: 'mask' })), 0)!)).toEqual(['A*', 'M*']);
    const folder = row('F', { layerType: 'folder', keyframes: [] });
    expect(show(toggleMask(tl(row('A'), folder, row('X', { parentId: 'F' })), 0)!)).toEqual(['A*', 'F', 'X<F']);
    // Em pasta: a filha com uma comum logo abaixo, no mesmo nível, prende; a última da pasta com uma de fora embaixo, não.
    const inFolder = tl(folder, row('M', { parentId: 'F' }), row('X', { parentId: 'F' }), row('Out'));
    expect(show(toggleMask(inFolder, 1)!)).toEqual(['F', 'M*<F!', 'X~<M!', 'Out']);
    expect(show(toggleMask(inFolder, 2)!)).toEqual(['F', 'M<F', 'X*<F', 'Out']);
  });

  it('de novo (a máscara marcada) devolve a máscara e todas as mascaradas a comuns, cadeados como estavam', () => {
    const t = tl(row('A', { layerType: 'mask', locked: true }), row('B', { layerType: 'masked', parentId: 'A', locked: true }), row('C', { layerType: 'masked', parentId: 'A' }), row('D'));
    const r = toggleMask(t, 0)!;
    expect(show(r)).toEqual(['A!', 'B!', 'C', 'D']);
    expect(r.layers.map((l) => l.layerType)).toEqual(['normal', 'normal', 'normal', 'normal']);
    // Dentro de pasta, as soltas ficam no nível da máscara.
    const folder = row('F', { layerType: 'folder', keyframes: [] });
    const nested = tl(folder, row('M', { layerType: 'mask', parentId: 'F' }), row('X', { layerType: 'masked', parentId: 'M' }));
    expect(show(toggleMask(nested, 1)!)).toEqual(['F', 'M<F', 'X<F']);
  });

  it('na mascarada, na pasta e fora da lista: null (o item está desabilitado)', () => {
    const t = tl(row('A', { layerType: 'mask' }), row('B', { layerType: 'masked', parentId: 'A' }), row('F', { layerType: 'folder', keyframes: [] }));
    expect(toggleMask(t, 1)).toBeNull();
    expect(toggleMask(t, 2)).toBeNull();
    expect(toggleMask(t, 9)).toBeNull();
  });
});

describe('showMasking: trava a máscara e todas as mascaradas', () => {
  const t = tl(row('Top'), row('M', { layerType: 'mask', locked: true }), row('A', { layerType: 'masked', parentId: 'M' }), row('B', { layerType: 'masked', parentId: 'M', locked: true }), row('Bottom'));

  it('de qualquer estado de cadeados, pela máscara ou por uma mascarada', () => {
    expect(show(showMasking(t, 1)!)).toEqual(['Top', 'M*!', 'A~<M!', 'B~<M!', 'Bottom']);
    expect(show(showMasking(t, 2)!)).toEqual(['Top', 'M*!', 'A~<M!', 'B~<M!', 'Bottom']);
    expect(showMasking(t, 1)!.layers[0]).toBe(t.layers[0]);
  });

  it('null com tudo travado (não alterna), na comum e fora da lista', () => {
    const all = showMasking(t, 1)!;
    expect(showMasking(all, 1)).toBeNull();
    expect(showMasking(all, 3)).toBeNull();
    expect(showMasking(t, 0)).toBeNull();
    expect(showMasking(t, 7)).toBeNull();
  });
});

describe('maskRoles: cadeados, olho e contorno', () => {
  const group3 = (locks: [boolean, boolean, boolean], o: { maskVisible?: boolean } = {}) =>
    tl(row('M', { layerType: 'mask', locked: locks[0], visible: o.maskVisible ?? true }), row('A', { layerType: 'masked', parentId: 'M', locked: locks[1] }), row('B', { layerType: 'masked', parentId: 'M', locked: locks[2] }));
  const kinds = (t: Timeline) => maskRoles(t).map((r) => r.kind);

  it('sem máscara, tudo comum', () => {
    expect(kinds(tl(row('A'), row('B', { locked: true })))).toEqual(['plain', 'plain']);
  });

  it('a mascarada é cortada com ela e a máscara travadas; a máscara some com todas as mascaradas travadas', () => {
    expect(kinds(group3([false, false, false]))).toEqual(['plain', 'plain', 'plain']);
    expect(kinds(group3([true, false, false]))).toEqual(['plain', 'plain', 'plain']);
    expect(kinds(group3([true, true, false]))).toEqual(['plain', 'clipped', 'plain']);
    expect(kinds(group3([true, false, true]))).toEqual(['plain', 'plain', 'clipped']);
    expect(kinds(group3([true, true, true]))).toEqual(['hidden', 'clipped', 'clipped']);
    expect(kinds(group3([false, true, true]))).toEqual(['plain', 'plain', 'plain']);
    expect(maskRoles(group3([true, true, false]))[1]).toEqual({ kind: 'clipped', mask: 0 });
  });

  it('máscara escondida: sem corte; a máscara em contorno não muda nada; a mascarada em contorno continua cortada', () => {
    expect(kinds(group3([true, true, true], { maskVisible: false }))).toEqual(['hidden', 'plain', 'plain']);
    const outlined = group3([true, true, true]);
    const asOutline = { ...outlined, layers: outlined.layers.map((l, i) => (i === 0 || i === 1 ? { ...l, outline: true } : l)) };
    expect(kinds(asOutline)).toEqual(['hidden', 'clipped', 'clipped']);
  });

  it('a máscara sem mascaradas nunca some (nada trava, nada some)', () => {
    expect(kinds(tl(row('M', { layerType: 'mask', locked: true })))).toEqual(['plain']);
  });

  it('dentro de pasta e com duas máscaras: cada uma com as suas', () => {
    const t = tl(
      row('M1', { layerType: 'mask', locked: true }),
      row('A', { layerType: 'masked', parentId: 'M1', locked: true }),
      row('M2', { layerType: 'mask', locked: true }),
      row('B', { layerType: 'masked', parentId: 'M2' }),
    );
    expect(kinds(t)).toEqual(['hidden', 'clipped', 'plain', 'plain']);
  });

  it('maskRoles com hiddenMaskClips: a máscara escondida corta, a mascarada escondida fica clipped e o conteúdo da máscara some; sem a opção a máscara escondida não corta (palco)', () => {
    const hiddenMask = group3([true, true, true], { maskVisible: false });
    const exp = (t: Timeline) => maskRoles(t, { hiddenMaskClips: true }).map((r) => r.kind);
    expect(exp(hiddenMask)).toEqual(['hidden', 'clipped', 'clipped']);
    expect(kinds(hiddenMask)).toEqual(['hidden', 'plain', 'plain']);
    expect(maskRoles(hiddenMask, { hiddenMaskClips: true })[1]).toEqual({ kind: 'clipped', mask: 0 });
    // Mascarada escondida: o papel é o mesmo, quem desenha a pula pelo olho.
    const maskedHidden = tl(row('M', { layerType: 'mask', locked: true }), row('A', { layerType: 'masked', parentId: 'M', locked: true, visible: false }));
    expect(exp(maskedHidden)).toEqual(['hidden', 'clipped']);
    // Memo por modo: a mesma Timeline dá o mesmo array em cada um, e os dois modos não se misturam.
    expect(maskRoles(hiddenMask, { hiddenMaskClips: true })).toBe(maskRoles(hiddenMask, { hiddenMaskClips: true }));
    expect(maskRoles(hiddenMask)).toBe(maskRoles(hiddenMask));
    expect(maskRoles(hiddenMask)).not.toBe(maskRoles(hiddenMask, { hiddenMaskClips: true }));
  });

  it('é um valor por Timeline (memo) e não muta a lista', () => {
    const t = group3([true, true, true]);
    expect(maskRoles(t)).toBe(maskRoles(t));
    expect(t.layers[0]!.locked).toBe(true);
  });
});

describe('maskClipAt e maskCovers', () => {
  const clipOf = (...mask: Parameters<typeof row>) => {
    const t = tl(row(mask[0], { layerType: 'mask' }, mask[2], mask[3]));
    return maskClipAt(t, 0, 0);
  };

  it('forma solta: só os preenchimentos cortam (o traço, não); cor, alfa e gradiente não contam', () => {
    const oval = clipOf('M', {}, ovalShape({ left: 0, top: 0, right: 100, bottom: 100 }, { color: '#00ff0000' }, null));
    expect(maskCovers(oval, [50, 50])).toBe(true);
    expect(maskCovers(oval, [3, 3])).toBe(false);
    // Só traço: a mascarada some inteira.
    const stroked = clipOf('M', {}, rect(0, 0, 100, 100, null, BLACK));
    expect(stroked!.parts).toHaveLength(1);
    expect(maskCovers(stroked, [50, 50])).toBe(false);
    expect(maskCovers(clipOf('M', {}, lineShape([0, 0], [100, 0], BLACK)), [50, 0])).toBe(false);
    // O oval com traço grosso corta pela borda do preenchimento.
    const both = clipOf('M', {}, rect(10, 10, 90, 90, RED, BLACK));
    expect(maskCovers(both, [50, 50])).toBe(true);
    expect(maskCovers(both, [5, 5])).toBe(false);
  });

  it('keyframe vazio, sem keyframe no quadro e camada inexistente: sem corte (null cobre tudo)', () => {
    const t = tl(row('M', { layerType: 'mask' }));
    expect(maskClipAt(t, 0, 0)).toBeNull();
    expect(maskClipAt(t, 0, 99)).toBeNull();
    expect(maskClipAt(t, 5, 0)).toBeNull();
    expect(maskCovers(null, [1, 1])).toBe(true);
  });

  it('só o elemento de baixo da pilha corta; a forma solta, se tem arestas, é sempre a de baixo', () => {
    const [low, high] = [group(rect(0, 0, 40, 40)), group(rect(100, 100, 140, 140))];
    const two = clipOf('M', {}, undefined, [low, high]);
    expect(maskCovers(two, [20, 20])).toBe(true);
    expect(maskCovers(two, [120, 120])).toBe(false);
    // Forma solta + grupo: só a forma.
    const mixed = clipOf('M', {}, rect(200, 0, 240, 40), [low]);
    expect(maskCovers(mixed, [220, 20])).toBe(true);
    expect(maskCovers(mixed, [20, 20])).toBe(false);
    // O Drawing Object corta como o grupo; um grupo com outro dentro corta com os dois.
    const drawing = clipOf('M', {}, undefined, [group(rect(0, 0, 40, 40), { drawingObject: true })]);
    expect(maskCovers(drawing, [20, 20])).toBe(true);
    const nested = clipOf('M', {}, undefined, [group(rect(0, 0, 40, 40), { elements: [group(rect(100, 0, 140, 40))] })]);
    expect(maskCovers(nested, [120, 20])).toBe(true);
    expect(maskCovers(nested, [20, 20])).toBe(true);
    expect(maskCovers(nested, [70, 20])).toBe(false);
  });

  it('a matriz do elemento é aplicada: o corte fica na posição do palco', () => {
    const moved = clipOf('M', {}, undefined, [group(rect(0, 0, 40, 40), { matrix: { a: 2, b: 0, c: 0, d: 2, tx: 100, ty: 0 } })]);
    expect(maskCovers(moved, [160, 40])).toBe(true);
    expect(maskCovers(moved, [20, 20])).toBe(false);
  });

  it('o corte é do quadro mostrado: a máscara com dois keyframes corta pelo do quadro', () => {
    const layer = row('M', { layerType: 'mask' });
    const t = tl({
      ...layer,
      keyframes: [
        { ...blankKeyframe(0, 2), shape: rect(0, 0, 50, 50) },
        { ...blankKeyframe(2, 2), shape: rect(100, 0, 150, 50) },
      ],
    });
    expect(maskCovers(maskClipAt(t, 0, 1), [25, 25])).toBe(true);
    expect(maskCovers(maskClipAt(t, 0, 2), [25, 25])).toBe(false);
    expect(maskCovers(maskClipAt(t, 0, 3), [125, 25])).toBe(true);
  });
});

describe('contentClip', () => {
  const content = (shape: Shape, elements: GroupElement[] = []) => ({ shape, elements });

  it('contentClip: a regra do maskClipAt sobre um conteúdo; maskClipAt igual', () => {
    // A forma solta, se tem arestas, é o corte; senão o elemento de baixo da pilha (com a matriz aplicada); o de cima, o texto de baixo e o conteúdo vazio não cortam.
    const loose = contentClip(content(rect(0, 0, 40, 40), [group(rect(100, 0, 140, 40))]));
    expect(maskCovers(loose, [20, 20])).toBe(true);
    expect(maskCovers(loose, [120, 20])).toBe(false);
    const stack = contentClip(content(emptyShape(), [group(rect(0, 0, 40, 40), { matrix: { a: 2, b: 0, c: 0, d: 2, tx: 100, ty: 0 } }), group(rect(300, 0, 340, 40))]));
    expect(maskCovers(stack, [160, 40])).toBe(true);
    expect(maskCovers(stack, [320, 20])).toBe(false);
    expect(contentClip(content(emptyShape()))).toBeNull();
    expect(contentClip(content(emptyShape(), [{ ...group(emptyShape()), text: sampleField() }]))).toBeNull();
    // Só traço: corta nada (a mascarada some), o que é diferente de sem corte.
    const stroked = contentClip(content(rect(0, 0, 100, 100, null, BLACK)));
    expect(stroked!.parts).toHaveLength(1);
    expect(maskCovers(stroked, [50, 50])).toBe(false);
    // O maskClipAt de uma camada Mask dá o mesmo que o contentClip do keyframe dela.
    const shape = rect(10, 10, 60, 60);
    const t = tl(row('M', { layerType: 'mask' }, shape, [group(rect(200, 0, 240, 40))]));
    expect(maskClipAt(t, 0, 0)).toEqual(contentClip(content(shape, [group(rect(200, 0, 240, 40))])));
    expect(maskClipAt(t, 0, 0)).toEqual({ parts: [shape] });
  });
});

describe('campo de texto na máscara', () => {
  it('campo de baixo na máscara: sem corte (Static, device, Dynamic, dois campos)', () => {
    for (const over of [{}, { textType: 'dynamic' as const }, { renderingMode: 'device' as const }]) {
      const t = tl(row('M', { layerType: 'mask' }, undefined, [group(emptyShape(), { text: sampleField(over) })]));
      expect(maskClipAt(t, 0, 0)).toBeNull();
    }
    const two = tl(row('M', { layerType: 'mask' }, undefined, [group(emptyShape(), { text: sampleField() }), group(emptyShape(), { text: sampleField({ textType: 'dynamic' }) })]));
    expect(maskClipAt(two, 0, 0)).toBeNull();
    // Um campo por cima de uma forma não muda o corte: só o de baixo conta.
    const over = tl(row('M', { layerType: 'mask' }, rect(0, 0, 10, 10), [group(emptyShape(), { text: sampleField() })]));
    expect(maskClipAt(over, 0, 0)!.parts).toHaveLength(1);
  });
});

describe('shownClip: o fim do maskClipAt', () => {
  it('shownClip: conteúdo mostrado dá o mesmo corte do maskClipAt; null e quadro de tween sem nada não cortam', () => {
    const shape = rect(10, 10, 60, 60);
    const t = tl(row('M', { layerType: 'mask' }, shape, [group(rect(200, 0, 240, 40))]));
    expect(shownClip({ shape, elements: [group(rect(200, 0, 240, 40))] })).toEqual(maskClipAt(t, 0, 0));
    expect(shownClip(null)).toBeNull();
    expect(shownClip({ kind: 'tween', fills: [], strokes: emptyShape() })).toBeNull();
    const full = { kind: 'tween' as const, fills: [{ fill: RED, loops: [[]] }], strokes: emptyShape() };
    expect(shownClip(full)).toEqual({ parts: [full] });
  });
});

describe('currentFrameOnlyRows', () => {
  it('currentFrameOnlyRows: a travada e toda camada acima de uma máscara travada com todas as mascaradas travadas; uma mascarada destravada, a camada de baixo e o olho não mudam', () => {
    const scene = (mask: Partial<Layer>, masked: Partial<Layer>) =>
      tl(row('Top'), row('M', { id: 'M', layerType: 'mask', locked: true, ...mask }), row('A', { layerType: 'masked', parentId: 'M', locked: true, ...masked }), row('Bottom'));
    expect(currentFrameOnlyRows(scene({}, {}))).toEqual([true, true, true, false]);
    expect(currentFrameOnlyRows(scene({ visible: false }, {}))).toEqual([true, true, true, false]);
    expect(currentFrameOnlyRows(scene({}, { locked: false }))).toEqual([false, true, false, false]);
    expect(currentFrameOnlyRows(scene({ locked: false }, {}))).toEqual([false, false, true, false]);
    // Sem mascarada nenhuma o cadeado já esconde o conteúdo.
    expect(currentFrameOnlyRows(tl(row('Top'), row('M', { id: 'M', layerType: 'mask', locked: true }), row('Bottom')))).toEqual([true, true, false]);
  });
});

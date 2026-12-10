// Os lugares do Tools e a janela Customize Tools Panel (casos de borda e invariantes; a comparação com o original está em
//
import { describe, expect, it } from 'vitest';
import {
  FACTORY_TOOL_SLOTS,
  addTool,
  availableTools,
  chooseTool,
  confirmCustomizeTools,
  currentTools,
  normalizeToolSlots,
  openCustomizeTools,
  parseToolSlots,
  pickAvailable,
  pickCurrent,
  pickSlot,
  removeTool,
  replaceToolSlots,
  restoreDefaultSlots,
  sameToolSlots,
  serializeToolSlots,
  slotList,
  slotPicture,
  slotShows,
  toolListText,
  toolsPanelRows,
  toolsPanelState,
  type ToolSlots,
} from './toolSlots';
import { toolByShortcut } from './tools';

describe('janela: pickSlot, pickAvailable, pickCurrent', () => {
  it('janela: pickSlot esvazia Current e mantém Available; fora da faixa devolve o mesmo objeto', () => {
    let d = openCustomizeTools(FACTORY_TOOL_SLOTS);
    d = pickAvailable(d, 'oval');
    d = pickSlot(d, 2);
    d = pickCurrent(d, 'gradientTransform');
    expect(d.current).toBe('gradientTransform');
    const moved = pickSlot(d, 8);
    expect(moved.slot).toBe(8);
    expect(moved.current).toBeNull();
    expect(moved.available).toBe('oval');
    expect(pickSlot(moved, -1)).toBe(moved);
    expect(pickSlot(moved, 18)).toBe(moved);
    expect(pickSlot(moved, 1.5)).toBe(moved);
  });

  it('janela: addTool/removeTool sem escolha, sem lugar ou repetido devolvem o mesmo objeto; pickCurrent recusa ferramenta de fora do lugar', () => {
    const d = openCustomizeTools(FACTORY_TOOL_SLOTS);
    expect(addTool(d)).toBe(d);
    expect(removeTool(d)).toBe(d);
    expect(pickCurrent(d, 'oval')).toBe(d);
    const withSub = pickAvailable(d, 'subselection');
    expect(addTool(withSub)).toBe(withSub);
    const empty = openCustomizeTools([]);
    const noSlot = pickAvailable(empty, 'oval');
    expect(addTool(noSlot)).toBe(noSlot);
    const added = addTool(pickAvailable(d, 'oval'));
    expect(currentTools(added)).toEqual(['subselection', 'oval']);
    expect(addTool(added)).toBe(added);
    const removed = removeTool(pickCurrent(added, 'oval'));
    expect(currentTools(removed)).toEqual(['subselection']);
    expect(removed.current).toBeNull();
    expect(removeTool(removed)).toBe(removed);
  });

  it('janela: openCustomizeTools com um lugar escolhe o 0; sem lugar, slot null e Current vazia', () => {
    const one = openCustomizeTools([['hand']]);
    expect(one.slot).toBe(0);
    expect(currentTools(one)).toEqual(['hand']);
    const none = openCustomizeTools([]);
    expect(none.slot).toBeNull();
    expect(currentTools(none)).toEqual([]);
    expect(openCustomizeTools(FACTORY_TOOL_SLOTS).slot).toBe(1);
  });

  it('Add não muta os lugares guardados nem o de fábrica', () => {
    const d = pickAvailable(openCustomizeTools(FACTORY_TOOL_SLOTS), 'oval');
    const added = addTool(d);
    expect(added.slots).not.toBe(FACTORY_TOOL_SLOTS);
    expect(slotList(FACTORY_TOOL_SLOTS)[1]).toEqual(['subselection']);
    expect(Object.isFrozen(slotList(FACTORY_TOOL_SLOTS)[1])).toBe(true);
  });
});

describe('desenho dos lugares', () => {
  it('desenho: lugar vazio é célula com tool null; seção que termina na coluna da esquerda divide a linha com a seguinte e o vão vem depois dela', () => {
    // 3 lugares na 1ª seção (termina na coluna 0 da linha 1) e 2 na 2ª: o lugar 3 divide a linha 1 com o 2.
    const slots: ToolSlots = [['selection'], ['subselection'], [], null, ['pen'], ['text']];
    const cells = slotPicture(slots);
    expect(cells.map((c) => c.slot)).toEqual([0, 1, 2, 3, 4]);
    expect(cells[2]!.tool).toBeNull();
    expect(cells[0]!.tool).toBe('selection');
    expect(cells[2]!.y).toBe(cells[3]!.y);
    expect(cells[2]!.x).not.toBe(cells[3]!.x);
    // o vão (4 px) depois da linha 1 vale para a linha 2
    expect(cells[4]!.y - cells[3]!.y).toBe(27 + 4);
  });

  it('desenho: duas seções que terminam na mesma linha dão um vão só', () => {
    const slots: ToolSlots = [['selection'], null, ['pen'], null, ['hand']];
    const cells = slotPicture(slots);
    // 0 e 1 na linha 0 (seção 1 termina no 0, seção 2 no 1); 2 na linha 1
    expect(cells[2]!.y - cells[0]!.y).toBe(27 + 4);
  });
});

describe('normalizeToolSlots', () => {
  it('normalizeToolSlots tira lugar vazio, repetida no lugar e separador no começo, no fim ou repetido (seção esvaziada some); idempotente e o mesmo objeto sem mudança', () => {
    expect(normalizeToolSlots(FACTORY_TOOL_SLOTS)).toBe(FACTORY_TOOL_SLOTS);
    const slots: ToolSlots = [[], null, ['pen', 'pen', 'text'], null, [], null, ['hand'], null];
    const n = normalizeToolSlots(slots);
    expect(n).toEqual([['pen', 'text'], null, ['hand']]);
    expect(normalizeToolSlots(n)).toBe(n);
    expect(normalizeToolSlots([null, null])).toEqual([]);
    expect(normalizeToolSlots([['hand'], null, null, ['zoom']])).toEqual([['hand'], null, ['zoom']]);
  });
});

describe('Tools', () => {
  it('toolsPanelRows: fábrica dá 18 lugares e os separadores 1, 2, 3 na ordem de TOOL_GROUPS; lugar vazio não vira linha', () => {
    const rows = toolsPanelRows(FACTORY_TOOL_SLOTS);
    expect(rows.filter((r) => r.kind === 'slot')).toHaveLength(18);
    expect(rows.filter((r) => r.kind === 'separator').map((r) => (r as { n: number }).n)).toEqual([1, 2, 3]);
    expect(rows[5]).toEqual({ kind: 'separator', n: 1 });
    expect(toolsPanelRows([['hand'], [], ['zoom']]).map((r) => (r.kind === 'slot' ? r.slot : -1))).toEqual([0, 2]);
  });

  it('toolsPanelState/replaceToolSlots: a ativa afunda no 1º lugar que a tem e é a mostrada; lugares iguais devolvem o mesmo estado; lugares novos voltam a mostrar a 1ª, menos o da ativa', () => {
    const s = toolsPanelState(FACTORY_TOOL_SLOTS, 'oval');
    expect(s.active).toBe(8);
    expect(slotShows(s, 8)).toBe('oval');
    expect(slotShows(s, 9)).toBe('pencil');
    expect(replaceToolSlots(s, FACTORY_TOOL_SLOTS, 'oval')).toBe(s);
    const moved: ToolSlots = [...FACTORY_TOOL_SLOTS.slice(0, 9), ['rectangle', 'oval'], ...FACTORY_TOOL_SLOTS.slice(10)];
    const n = replaceToolSlots(s, normalizeToolSlots(moved), 'oval');
    expect(n).not.toBe(s);
    expect(n.active).toBe(8);
    expect(slotShows(n, 8)).toBe('oval');
    expect(toolsPanelState(FACTORY_TOOL_SLOTS, 'selection').active).toBe(0);
    expect(toolsPanelState([['hand']], 'oval').active).toBeNull();
  });

  it('chooseTool com `from`: o lugar clicado mostra e afunda; `from` que não tem a ferramenta cai no 1º lugar', () => {
    const slots: ToolSlots = [['paintBucket', 'inkBottle', 'eraser'], ['eyedropper'], ['eraser']];
    const s = toolsPanelState(slots, 'selection');
    const fromSecond = chooseTool(s, 'eraser', 2);
    expect(fromSecond.active).toBe(2);
    expect(slotShows(fromSecond, 2)).toBe('eraser');
    expect(slotShows(fromSecond, 0)).toBe('paintBucket');
    const wrongFrom = chooseTool(s, 'eraser', 1);
    expect(wrongFrom.active).toBe(0);
    expect(slotShows(wrongFrom, 0)).toBe('eraser');
    expect(chooseTool(wrongFrom, 'eraser', 0)).toBe(wrongFrom);
  });

  it('chooseTool sem `from` com a ferramenta em dois lugares escolhe o 1º; fora do Tools não mexe em `shown`', () => {
    const slots: ToolSlots = [['paintBucket', 'eraser'], ['eyedropper'], ['eraser']];
    const s = chooseTool(toolsPanelState(slots, 'selection'), 'eraser');
    expect(s.active).toBe(0);
    expect(slotShows(s, 0)).toBe('eraser');
    const out = chooseTool(s, 'pencil');
    expect(out.active).toBeNull();
    expect(out.shown).toBe(s.shown);
    expect(slotShows(out, 0)).toBe('eraser');
    expect(chooseTool(out, 'pencil')).toBe(out);
  });
});

describe('janela: Restore Default, OK e lista Available', () => {
  it('restoreDefaultSlots devolve FACTORY_TOOL_SLOTS (sameToolSlots) com o lugar escolhido mantido e Current vazia', () => {
    let d = pickAvailable(openCustomizeTools(FACTORY_TOOL_SLOTS), 'oval');
    d = addTool(pickSlot(d, 9));
    d = pickCurrent(d, 'oval');
    const r = restoreDefaultSlots(d);
    expect(sameToolSlots(r.slots, FACTORY_TOOL_SLOTS)).toBe(true);
    expect(r.slot).toBe(9);
    expect(r.current).toBeNull();
    expect(r.available).toBe('oval');
    const clean = openCustomizeTools(FACTORY_TOOL_SLOTS);
    expect(restoreDefaultSlots(clean)).toBe(clean);
    expect(restoreDefaultSlots(openCustomizeTools([['hand']])).slot).toBe(0);
  });

  it('confirmCustomizeTools normaliza (lugar esvaziado some)', () => {
    let d = openCustomizeTools(FACTORY_TOOL_SLOTS);
    d = removeTool(pickCurrent(d, 'subselection'));
    expect(slotList(d.slots)).toHaveLength(18);
    expect(slotList(confirmCustomizeTools(d))).toHaveLength(17);
  });

  it('Available tem as 29 sem repetir, e o texto leva a tecla', () => {
    const all = availableTools();
    expect(all).toHaveLength(29);
    expect(new Set(all).size).toBe(29);
    expect(toolListText('selection')).toBe('Selection Tool (V)');
  });
});

describe('arquivo', () => {
  it('arquivo: serializeToolSlots → parseToolSlots devolve os mesmos lugares (fábrica e mudados)', () => {
    expect(sameToolSlots(parseToolSlots(serializeToolSlots(FACTORY_TOOL_SLOTS)), FACTORY_TOOL_SLOTS)).toBe(true);
    const changed: ToolSlots = [['hand', 'zoom'], null, ['oval']];
    expect(parseToolSlots(serializeToolSlots(changed))).toEqual(changed);
  });

  it('arquivo: null, JSON inválido, versão 0 ou 2, slots que não é lista, entrada número, id desconhecido → FACTORY_TOOL_SLOTS; lugar vazio e separador sobrando no arquivo são limpos', () => {
    const bad = [
      null,
      '{nope',
      '{"version":0,"slots":[["hand"]]}',
      '{"version":2,"slots":[["hand"]]}',
      '{"version":1,"slots":"x"}',
      '{"version":1,"slots":[3]}',
      '{"version":1,"slots":[["nope"]]}',
      '{"version":1,"slots":[[1]]}',
      '[]',
    ];
    for (const text of bad) expect(parseToolSlots(text)).toBe(FACTORY_TOOL_SLOTS);
    expect(parseToolSlots('{"version":1,"slots":[null,[],["hand"],null,null,[],null]}')).toEqual([['hand']]);
  });
});

describe('teclas', () => {
  it('a tecla de uma ferramenta tirada do Tools ainda a acha (toolByShortcut não olha os lugares)', () => {
    expect(toolByShortcut('Y')?.id).toBe('pencil');
  });
});

import {
  keepHiddenTools as keepHidden0214,
  toolAfterHiding as toolAfterHiding0214,
  visibleToolSlots as visibleToolSlots0214,
  availableTools as availableTools0214,
  openCustomizeTools as openCustomize0214,
  restoreDefaultSlots as restoreDefault0214,
  confirmCustomizeTools as confirmCustomize0214,
  addTool as addTool0214,
  pickSlot as pickSlot0214,
  pickAvailable as pickAvailable0214,
  FACTORY_TOOL_SLOTS as FACTORY0214,
  slotList as slotList0214,
  type ToolSlots as ToolSlots0214,
} from './toolSlots';
import { UNAVAILABLE as UNAVAILABLE0214 } from './unavailable';

describe('Ocultar ferramentas indisponíveis', () => {
  const H = UNAVAILABLE0214.tools;
  const flatIds = (s: ToolSlots0214) => s.flatMap((e) => e ?? []);

  it('visibleToolSlots: fábrica sem 3D, Deco e Bone, sem lugar vazio nem separador sobrando; hidden vazio = mesmo objeto', () => {
    const v = visibleToolSlots0214(FACTORY0214, H);
    for (const id of H) expect(flatIds(v)).not.toContain(id);
    expect(flatIds(v).length).toBe(flatIds(FACTORY0214).length - [...H].filter((id) => flatIds(FACTORY0214).includes(id)).length);
    expect(v[0]).toEqual(['selection', 'subselection'].slice(0, 1).concat(FACTORY0214[0]!.slice(1)));
    expect(v.every((e) => e === null || e.length > 0)).toBe(true);
    expect(v[0]).not.toBeNull();
    expect(v.at(-1)).not.toBeNull();
    expect(v.every((e, i) => e !== null || v[i - 1] !== null)).toBe(true);
    // O objeto de entrada não muda.
    expect(flatIds(FACTORY0214)).toContain('deco');
    expect(visibleToolSlots0214(FACTORY0214, new Set())).toBe(FACTORY0214);
    // Um lugar que só tem escondidas some inteiro.
    const only: ToolSlots0214 = [['selection'], null, ['bone', 'bind'], null, ['hand']];
    expect(visibleToolSlots0214(only, H)).toEqual([['selection'], null, ['hand']]);
  });

  it('Customize: openCustomizeTools/availableTools/restoreDefaultSlots sem as cinco; keepHiddenTools (nada mudado → gravado; fábrica visível → FACTORY_TOOL_SLOTS; outra mudança → confirmados)', () => {
    const avail = availableTools0214(H);
    for (const id of H) expect(avail).not.toContain(id);
    expect(avail.length).toBe(availableTools0214().length - H.size);
    expect(availableTools0214(new Set())).toEqual(availableTools0214());

    const d = openCustomize0214(FACTORY0214, H);
    expect(d.hidden).toBe(H);
    expect(d.slots).toEqual(visibleToolSlots0214(FACTORY0214, H));
    const plain = openCustomize0214(FACTORY0214);
    expect(plain.hidden).toBeUndefined();
    expect(plain.slots).toBe(FACTORY0214);

    // Restore Default traz a fábrica visível, não a inteira.
    const added = addTool0214(pickAvailable0214(pickSlot0214(d, 0), 'hand'));
    const restored = restoreDefault0214(added);
    expect(restored.slots).toEqual(visibleToolSlots0214(FACTORY0214, H));
    expect(restoreDefault0214(restored)).toBe(restored);

    // O OK: nada mudado → o gravado; fábrica visível → a fábrica inteira; outra mudança → o que a janela mostra.
    const saved: ToolSlots0214 = FACTORY0214;
    expect(keepHidden0214(confirmCustomize0214(d), saved, H)).toBe(saved);
    const custom: ToolSlots0214 = [['selection'], ['hand']];
    expect(keepHidden0214(confirmCustomize0214(openCustomize0214(custom, H)), custom, H)).toBe(custom);
    expect(keepHidden0214(confirmCustomize0214(restored), custom, H)).toBe(FACTORY0214);
    const changed = confirmCustomize0214(added);
    expect(keepHidden0214(changed, saved, H)).toBe(changed);
    expect(flatIds(changed)).not.toContain('deco');
    // Sem escondidas: os confirmados.
    expect(keepHidden0214(changed, saved, new Set())).toBe(changed);
    expect(slotList0214(changed).length).toBeGreaterThan(0);
  });

  it('toolAfterHiding: escondida ativa → selection', () => {
    expect(toolAfterHiding0214('deco', H)).toBe('selection');
    expect(toolAfterHiding0214('rotate3d', H)).toBe('selection');
    expect(toolAfterHiding0214('pen', H)).toBe('pen');
    expect(toolAfterHiding0214('deco', new Set())).toBe('deco');
  });
});

// Arquivos soltos na janela: o que cada caminho é, em que ordem vira tarefa, para onde vai (palco ou Library) e o cursor de cada área.
// Código puro: sem DOM, sem ler arquivo. Como o original.
import { describe, expect, it } from 'vitest';
import { blankKeyframe, createDocument, type Doc } from './document';
import { allowedDropEffect, DROP_DOCUMENT_EXTENSIONS, dropEffectOf, dropKindOf, dropLayerBlocked, planDrop, type DropCursorState } from './fileDrop';

const withLayer = (over: Record<string, unknown>): Doc => {
  const base = createDocument();
  return { ...base, timelines: [{ ...base.timelines[0]!, layers: [{ ...base.timelines[0]!.layers[0]!, ...over }] }] };
};

describe('dropKindOf', () => {
  it('.FLA e .Nfl pela extensão sem maiúsculas; a lista é .fla, .nfl e .flu', () => {
    expect(DROP_DOCUMENT_EXTENSIONS).toEqual(['fla', 'nfl', 'flu']);
    expect(dropKindOf('C:\\docs\\Aula.FLA')).toBe('document');
    expect(dropKindOf('/data/x/aula.Nfl')).toBe('document');
    expect(dropKindOf('C:\\docs\\aula.fla')).toBe('document');
  });
  it('imagens, sons e .svg são mídia (a lista All Formats do Import), pela extensão sem maiúsculas', () => {
    for (const name of ['a.png', 'a.JPG', 'a.jpeg', 'a.gif', 'a.bmp', 'a.dib', 'a.svg', 'a.wav', 'a.MP3']) expect(dropKindOf(`C:\\x\\${name}`), name).toBe('media');
  });
  it('o .dxf solto é mídia do Import: palco no palco, Library na Library', () => {
    expect(dropKindOf('C:\\x\\planta.dxf')).toBe('media');
    expect(dropKindOf('C:\\x\\PLANTA.DXF')).toBe('media');
    expect(planDrop(['C:\\x\\planta.dxf'], 'stage', true)).toEqual([{ kind: 'import', path: 'C:\\x\\planta.dxf', target: 'stage' }]);
    expect(planDrop(['C:\\x\\planta.dxf'], 'library', true)).toEqual([{ kind: 'import', path: 'C:\\x\\planta.dxf', target: 'library' }]);
    expect(planDrop(['C:\\x\\planta.dxf'], 'panel', false)).toEqual([{ kind: 'import', path: 'C:\\x\\planta.dxf', target: 'stage' }]);
  });
  it('o resto é outro: .txt, .xfl, .clr, .act, sem extensão, ponto no nome da pasta', () => {
    for (const p of ['C:\\x\\nota.txt', 'C:\\x\\aula.xfl', 'C:\\x\\cores.clr', 'C:\\x\\cores.act', 'C:\\x\\LEIAME', 'C:\\a.fla\\sem-extensao', '/x/a.png/lista']) expect(dropKindOf(p), p).toBe('other');
  });
});

describe('planDrop', () => {
  const list = ['C:\\d\\a.fla', 'C:\\d\\foto.jpg', 'C:\\d\\nota.txt', 'C:\\d\\b.nfl', 'C:\\d\\som.wav'];

  it('.fla e .nfl abrem em qualquer área fora da Library, na ordem da lista', () => {
    for (const area of ['stage', 'panel'] as const) {
      expect(planDrop(['C:\\d\\b.fla', 'C:\\d\\a.nfl'], area, true), area).toEqual([
        { kind: 'open', path: 'C:\\d\\b.fla' },
        { kind: 'open', path: 'C:\\d\\a.nfl' },
      ]);
    }
  });

  it('mídia no palco, no cinza e nos painéis vira import "stage", um por arquivo, sem ordenar', () => {
    const paths = ['C:\\d\\z.png', 'C:\\d\\a.jpg', 'C:\\d\\m.wav'];
    for (const area of ['stage', 'panel'] as const) {
      expect(planDrop(paths, area, true), area).toEqual(paths.map((path) => ({ kind: 'import', path, target: 'stage' })));
    }
  });

  it('formato não aceito some no palco; misturado, só os aceitos, na ordem', () => {
    expect(planDrop(['C:\\d\\nota.txt'], 'stage', true)).toEqual([]);
    expect(planDrop(list, 'stage', true)).toEqual([
      { kind: 'open', path: 'C:\\d\\a.fla' },
      { kind: 'import', path: 'C:\\d\\foto.jpg', target: 'stage' },
      { kind: 'open', path: 'C:\\d\\b.nfl' },
      { kind: 'import', path: 'C:\\d\\som.wav', target: 'stage' },
    ]);
  });

  it('na Library todo arquivo vira import (o .fla e o .txt dão o aviso do Import)', () => {
    expect(planDrop(list, 'library', true)).toEqual(list.map((path) => ({ kind: 'import', path, target: 'library' })));
  });

  it('sem documento a área não conta: documento abre, mídia importa no palco, outro some', () => {
    for (const area of ['stage', 'library', 'panel'] as const) {
      expect(planDrop(list, area, false), area).toEqual([
        { kind: 'open', path: 'C:\\d\\a.fla' },
        { kind: 'import', path: 'C:\\d\\foto.jpg', target: 'stage' },
        { kind: 'open', path: 'C:\\d\\b.nfl' },
        { kind: 'import', path: 'C:\\d\\som.wav', target: 'stage' },
      ]);
    }
  });

  it('lista vazia, nada; a lista de entrada não é mudada', () => {
    expect(planDrop([], 'stage', true)).toEqual([]);
    const copy = [...list];
    planDrop(list, 'stage', true);
    expect(list).toEqual(copy);
  });
});

describe('dropEffectOf', () => {
  const free: DropCursorState = { hasDocument: true, layerBlocked: false, blocked: false };

  it('move no palco; copy na Library, nos painéis, camada travada/escondida e sem documento; none só com modal', () => {
    expect(dropEffectOf('stage', free)).toBe('move');
    expect(dropEffectOf('library', free)).toBe('copy');
    expect(dropEffectOf('panel', free)).toBe('copy');
    expect(dropEffectOf('stage', { ...free, layerBlocked: true })).toBe('copy');
    expect(dropEffectOf('panel', { ...free, layerBlocked: true })).toBe('copy');
    expect(dropEffectOf('stage', { ...free, hasDocument: false })).toBe('copy');
    expect(dropEffectOf('panel', { ...free, hasDocument: false })).toBe('copy');
    for (const area of ['stage', 'library', 'panel'] as const) expect(dropEffectOf(area, { ...free, blocked: true }), area).toBe('none');
  });
});

describe('allowedDropEffect', () => {
  it('o preferido, quando a origem permite', () => {
    for (const allowed of ['all', 'uninitialized', 'copyMove']) {
      expect(allowedDropEffect('move', allowed), allowed).toBe('move');
      expect(allowedDropEffect('copy', allowed), allowed).toBe('copy');
    }
    expect(allowedDropEffect('move', 'move')).toBe('move');
    expect(allowedDropEffect('copy', 'copyLink')).toBe('copy');
  });
  it('origem que só permite copiar continua soltando; só mover também; nenhuma, none', () => {
    expect(allowedDropEffect('move', 'copy')).toBe('copy');
    expect(allowedDropEffect('move', 'copyLink')).toBe('copy');
    expect(allowedDropEffect('copy', 'move')).toBe('move');
    expect(allowedDropEffect('copy', 'linkMove')).toBe('move');
    expect(allowedDropEffect('move', 'link')).toBe('none');
    expect(allowedDropEffect('copy', 'none')).toBe('none');
  });
  it('o none do preferido vale sempre (o soltar não faz nada)', () => {
    for (const allowed of ['all', 'copy', 'move', 'copyMove', 'uninitialized']) expect(allowedDropEffect('none', allowed), allowed).toBe('none');
  });
});

describe('dropLayerBlocked', () => {
  it('camada travada ou escondida bloqueia; comum, pasta e camada que não existe não', () => {
    expect(dropLayerBlocked(createDocument(), 0)).toBe(false);
    expect(dropLayerBlocked(withLayer({ locked: true }), 0)).toBe(true);
    expect(dropLayerBlocked(withLayer({ visible: false }), 0)).toBe(true);
    expect(dropLayerBlocked(withLayer({ layerType: 'folder' }), 0)).toBe(false);
    expect(dropLayerBlocked(createDocument(), 5)).toBe(false);
    expect(dropLayerBlocked(withLayer({ keyframes: [blankKeyframe(0, 10)] }), 0)).toBe(false);
  });
});

describe('.flu', () => {
  it('.flu e .FLU soltos abrem como documento', () => {
    expect(planDrop(['C:\\d\\a.flu', 'C:\\d\\b.FLU'], 'stage', true)).toEqual([
      { kind: 'open', path: 'C:\\d\\a.flu' },
      { kind: 'open', path: 'C:\\d\\b.FLU' },
    ]);
  });
});

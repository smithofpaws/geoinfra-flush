import { describe, expect, it } from 'vitest';
import { closeAllDocuments, fileMenuDisabled, REVERT_PROMPT, revertEnabled, saveAllDocuments, type SaveOutcome } from './fileCommands';
import { closeDocument, type CloseAnswer, type CloseIo, type OpenDocuments } from './openDocuments';
import { importedFile, markSaved, openedFile, saveFormatOf, untitledFile } from './session';

const docs = (ids: number[], current: number): OpenDocuments => ({ tabs: ids, opened: ids, used: ids, current });

function closeBench(start: OpenDocuments, dirty: number[], answers: CloseAnswer[], saveWorks = true) {
  let now: OpenDocuments | null = start;
  const dirtySet = new Set(dirty);
  const queue = [...answers];
  const log = { asked: [] as number[], saved: [] as number[], closed: [] as number[] };
  const io: CloseIo = {
    isDirty: (id) => dirtySet.has(id),
    ask: async (id) => (log.asked.push(id), queue.shift() ?? 'cancel'),
    save: async (id) => (saveWorks ? (log.saved.push(id), dirtySet.delete(id), true) : false),
    close: (id) => (log.closed.push(id), (now = closeDocument(now!, id))),
  };
  return { io, log, now: () => now };
}

describe('closeAllDocuments', () => {
  it('nenhum alterado fecha todos sem pergunta, os de trás antes e o da frente por último', async () => {
    const b = closeBench(docs([1, 2, 3], 2), [], []);
    expect(await closeAllDocuments(docs([1, 2, 3], 2), b.io)).toBe(true);
    expect(b.log.asked).toEqual([]);
    expect(b.log.closed).toEqual([1, 3, 2]);
    expect(b.now()).toBeNull();
  });

  it('nada fecha enquanto pergunta e o Cancel deixa todos abertos', async () => {
    const start = docs([1, 2, 3], 2);
    const b = closeBench(start, [1, 3], ['dontSave', 'cancel']);
    expect(await closeAllDocuments(start, b.io)).toBe(false);
    expect(b.log.asked).toEqual([1, 3]);
    expect(b.log.closed).toEqual([]);
  });

  it('closeAllDocuments: save que não grava (erro) para tudo e nada fecha', async () => {
    const start = docs([1, 2], 1);
    const b = closeBench(start, [1, 2], ['save', 'save'], false);
    expect(await closeAllDocuments(start, b.io)).toBe(false);
    expect(b.log.asked).toEqual([1]);
    expect(b.log.closed).toEqual([]);
  });

  it('pergunta na ordem de abertura, não na das abas', async () => {
    const start: OpenDocuments = { tabs: [3, 1, 2], opened: [1, 2, 3], used: [3, 2, 1], current: 1 };
    const b = closeBench(start, [1, 2, 3], ['dontSave', 'dontSave', 'dontSave']);
    expect(await closeAllDocuments(start, b.io)).toBe(true);
    expect(b.log.asked).toEqual([1, 2, 3]);
    expect(b.log.closed).toEqual([2, 3, 1]);
  });
});

function saveBench(dirty: number[], outcomes: Record<number, SaveOutcome>, sameName: Record<number, boolean> = {}) {
  const dirtySet = new Set(dirty);
  const log = { saved: [] as number[], same: [] as number[] };
  return {
    log,
    io: {
      isDirty: (id: number) => dirtySet.has(id),
      save: async (id: number) => (log.saved.push(id), outcomes[id] ?? 'saved'),
      saveAsSameName: async (id: number) => (log.same.push(id), sameName[id] ?? false),
    },
  };
}

describe('saveAllDocuments', () => {
  it('nenhum alterado não grava nada', async () => {
    const b = saveBench([], {});
    expect(await saveAllDocuments(docs([1, 2], 1), b.io)).toEqual([]);
    expect(b.log.saved).toEqual([]);
  });

  it('erro ao gravar pula só aquele e segue', async () => {
    const b = saveBench([1, 2, 3], { 2: 'failed' });
    expect(await saveAllDocuments(docs([1, 2, 3], 1), b.io)).toEqual([1, 3]);
    expect(b.log.saved).toEqual([1, 2, 3]);
  });

  it('só leitura vira Save As com o mesmo nome', async () => {
    const b = saveBench([1, 2], { 1: 'readOnly' }, { 1: true });
    expect(await saveAllDocuments(docs([1, 2], 2), b.io)).toEqual([1, 2]);
    expect(b.log.same).toEqual([1]);
    const c = saveBench([1, 2], { 1: 'readOnly' }, { 1: false });
    expect(await saveAllDocuments(docs([1, 2], 2), c.io)).toEqual([2]);
  });

  it('.fla aberto alterado vai ao Save As como um Untitled', async () => {
    // quem decide é o save do App (sem caminho abre o Save As): aqui o Cancel dele pula só esse
    const b = saveBench([1, 2], { 1: 'failed' });
    expect(await saveAllDocuments(docs([1, 2], 1), b.io)).toEqual([2]);
    expect(importedFile('C:\\x.fla').path).toBeNull();
  });

  it('Save All de um documento gravado em .fla grava sem Save As; .fla aberto pede o Save As', async () => {
    // a regra mora em session.ts: quem tem caminho grava direto (no formato do caminho); .fla/XFL aberto não tem caminho
    const saved = markSaved(importedFile('C:\\a\\Aula.fla'), 'C:\\a\\copia.fla');
    expect(saved.path).toBe('C:\\a\\copia.fla');
    expect(saveFormatOf(saved.path as string)).toBe('fla');
    const files: Record<number, { path: string | null }> = { 1: saved, 2: importedFile('C:\\a\\Aula.fla') };
    const asked: number[] = [];
    const b = saveBench([1, 2], {});
    const io = { ...b.io, save: async (id: number): Promise<SaveOutcome> => (files[id]!.path === null ? (asked.push(id), 'failed') : (b.log.saved.push(id), 'saved')) };
    expect(await saveAllDocuments(docs([1, 2], 1), io)).toEqual([1]);
    expect(b.log.saved).toEqual([1]);
    expect(asked).toEqual([2]);
  });

  it('segue a ordem de abertura', async () => {
    const start: OpenDocuments = { tabs: [3, 1, 2], opened: [1, 2, 3], used: [1], current: 1 };
    const b = saveBench([1, 2, 3], {});
    await saveAllDocuments(start, b.io);
    expect(b.log.saved).toEqual([1, 2, 3]);
  });
});

describe('Revert', () => {
  it('revertEnabled: só com caminho e asterisco; Untitled e .fla aberto nunca', () => {
    expect(revertEnabled({ ...openedFile('C:\\a.nfl'), dirty: true })).toBe(true);
    expect(revertEnabled(openedFile('C:\\a.nfl'))).toBe(false);
    expect(revertEnabled({ ...untitledFile(1), dirty: true })).toBe(false);
    expect(revertEnabled({ ...importedFile('C:\\a.fla'), dirty: true })).toBe(false);
  });

  it('fileMenuDisabled: Close All e Save All nunca, Revert por revertEnabled', () => {
    expect(fileMenuDisabled(untitledFile(1))).toEqual(['Revert']);
    expect(fileMenuDisabled({ ...openedFile('C:\\a.nfl'), dirty: true })).toEqual([]);
  });

  it('a janela do Revert', () => {
    expect(REVERT_PROMPT.title).toBe('Revert?');
    expect(REVERT_PROMPT.text).toBe('Discard the changes and reopen the saved file? Revert cannot be undone.');
  });
});

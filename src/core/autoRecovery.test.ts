import { describe, expect, it } from 'vitest';
import { createDocument, setLayerShape, type BitmapItem, type Doc } from './document';
import { duplicateView, documentTabs, openDocumentView, startViewStore } from './documentViews';
import { rectangleShape } from './shape';
import { moveSelection, selectAll } from './selection';
import { singleLayer } from './layers';
import { NFL_FORMAT, parseDocument, serializeDocument } from './nfl';
import { activateDocument, closeDocument, openDocument, savedDocumentOf, singleDocument, type DocumentEditorState } from './openDocuments';
import type { StageViewState } from './symbolEdit';
import type { PlacedSelection } from './selection';
import {
  AUTO_RECOVERY_ALERT,
  AUTO_RECOVERY_LABELS,
  EMPTY_RECOVERY_SCHEDULE,
  RECOVERY_TEXT,
  afterRecoveryCopy,
  checkRecoveryMinutes,
  isRecoveryKey,
  keyOfSession,
  parseRecoveryMeta,
  planRecovery,
  recoveryDialogStep,
  recoveryDigest,
  recoveryDocs,
  recoveryFileOf,
  recoveryKey,
  recoveryNeedsWrite,
  recoveryRows,
  recoverySessionId,
  recoveryTimeText,
  restoreEnabled,
  restorePlan,
  seedRestored,
  serializeRecoveryMeta,
  type RecoveryDoc,
  type RecoveryListing,
  type RecoveryMeta,
  type RecoverySchedule,
} from './autoRecovery';
import { FACTORY_AUTO_RECOVERY, type AutoRecoveryOptions } from './extraOptions';

const RED = { color: '#ff0000' };
const BLACK = { color: '#000000', thickness: 1 };
const MIN = 60_000;
const opts = (minutes = 1, enabled = true): AutoRecoveryOptions => ({ enabled, minutes });
const dirty = (...ids: number[]): RecoveryDoc[] => ids.map((id) => ({ id, dirty: true }));

describe('Auto-Recovery: o intervalo', () => {
  it('checkRecoveryMinutes: inteiro de 1 a 120 (espaços nas pontas); vazio, texto, decimal, 0 e 121 dão o aviso', () => {
    expect(checkRecoveryMinutes('1')).toEqual({ ok: true, minutes: 1 });
    expect(checkRecoveryMinutes(' 120 ')).toEqual({ ok: true, minutes: 120 });
    expect(checkRecoveryMinutes('15')).toEqual({ ok: true, minutes: 15 });
    for (const bad of ['', '  ', 'abc', '1.5', '1,5', '0', '121', '-3', '1e2', '12 3']) {
      expect(checkRecoveryMinutes(bad)).toEqual({ ok: false, alert: AUTO_RECOVERY_ALERT });
    }
    expect(AUTO_RECOVERY_ALERT).toBe('Please enter a number of minutes between 1 and 120.');
    expect(AUTO_RECOVERY_LABELS).toEqual({ enable: 'Auto-Recovery:', unit: 'minutes' });
    expect(FACTORY_AUTO_RECOVERY).toEqual({ enabled: true, minutes: 1 });
  });
});

describe('Auto-Recovery: quando gravar e apagar', () => {
  it('a primeira cópia vence N minutos depois da primeira alteração vista, não antes (relógio injetado)', () => {
    const t0 = 1_000_000;
    const first = planRecovery(EMPTY_RECOVERY_SCHEDULE, dirty(1), t0, opts(2));
    expect(first.copy).toEqual([]);
    expect(first.schedule.get(1)).toEqual({ since: t0, written: false, digest: null });
    const before = planRecovery(first.schedule, dirty(1), t0 + 2 * MIN - 1, opts(2));
    expect(before.copy).toEqual([]);
    expect(before.schedule).toBe(first.schedule);
    const due = planRecovery(first.schedule, dirty(1), t0 + 2 * MIN, opts(2));
    expect(due.copy).toEqual([1]);
    expect(due.remove).toEqual([]);
  });

  it('o documento alterado fechado sem salvar perde a cópia (remove) e os outros ficam', () => {
    const t0 = 1_000_000;
    let s: RecoverySchedule = planRecovery(EMPTY_RECOVERY_SCHEDULE, dirty(1, 2), t0, opts(1)).schedule;
    s = afterRecoveryCopy(s, 1, t0 + MIN, { kind: 'written', digest: 'a' });
    s = afterRecoveryCopy(s, 2, t0 + MIN, { kind: 'written', digest: 'b' });
    const closed = planRecovery(s, dirty(2), t0 + MIN + 1, opts(1));
    expect(closed.remove).toEqual([1]);
    expect(closed.schedule.has(1)).toBe(false);
    expect(closed.schedule.has(2)).toBe(true);
  });

  it('continuando a mudar, a cópia é refeita a cada N minutos', () => {
    const t0 = 5_000;
    let s: RecoverySchedule = planRecovery(EMPTY_RECOVERY_SCHEDULE, dirty(1), t0, opts()).schedule;
    s = afterRecoveryCopy(planRecovery(s, dirty(1), t0 + MIN, opts()).schedule, 1, t0 + MIN, { kind: 'written', digest: 'a' });
    expect(s.get(1)).toEqual({ since: t0 + MIN, written: true, digest: 'a' });
    expect(planRecovery(s, dirty(1), t0 + 2 * MIN - 1, opts()).copy).toEqual([]);
    expect(planRecovery(s, dirty(1), t0 + 2 * MIN, opts()).copy).toEqual([1]);
  });

  it('sem mudança desde a última cópia (mesmo digest) não regrava; o próximo intervalo conta desde a tentativa', () => {
    const digest = recoveryDigest('texto');
    const slot = { since: 0, written: true, digest } as const;
    expect(recoveryNeedsWrite(slot, digest)).toBe(false);
    expect(recoveryNeedsWrite(slot, recoveryDigest('texto2'))).toBe(true);
    expect(recoveryNeedsWrite({ since: 0, written: false, digest: null }, digest)).toBe(true);
    const s: RecoverySchedule = new Map([[1, slot]]);
    const after = afterRecoveryCopy(s, 1, 10 * MIN, { kind: 'unchanged' });
    expect(after.get(1)).toEqual({ since: 10 * MIN, written: true, digest });
    expect(planRecovery(after, dirty(1), 10 * MIN + MIN - 1, opts()).copy).toEqual([]);
    expect(planRecovery(after, dirty(1), 11 * MIN, opts()).copy).toEqual([1]);
    // o digest muda com uma letra e com o comprimento
    expect(recoveryDigest('a')).not.toBe(recoveryDigest('b'));
    expect(recoveryDigest('ab')).toMatch(/^[0-9a-f]{8}-2$/);
  });

  it('desligar a opção apaga as cópias gravadas desta sessão e esvazia o agendamento; religar recomeça a conta', () => {
    const s: RecoverySchedule = new Map([
      [1, { since: 0, written: true, digest: 'a' }],
      [2, { since: 0, written: false, digest: null }],
      [3, { since: 0, written: true, digest: 'c' }],
    ]);
    const off = planRecovery(s, dirty(1, 2, 3), 99 * MIN, opts(1, false));
    expect(off.remove).toEqual([1, 3]);
    expect(off.copy).toEqual([]);
    expect(off.schedule.size).toBe(0);
    // já vazio: o mesmo objeto, nada a remover
    const again = planRecovery(off.schedule, dirty(1), 100 * MIN, opts(1, false));
    expect(again.schedule).toBe(off.schedule);
    expect(again.remove).toEqual([]);
    const on = planRecovery(off.schedule, dirty(1), 101 * MIN, opts());
    expect(on.copy).toEqual([]);
    expect(on.schedule.get(1)).toEqual({ since: 101 * MIN, written: false, digest: null });
  });

  it('o intervalo novo vale na próxima conta; gravação que falhou tenta de novo no próximo intervalo, sem aviso', () => {
    const s: RecoverySchedule = new Map([[1, { since: 0, written: false, digest: null }]]);
    expect(planRecovery(s, dirty(1), 3 * MIN, opts(5)).copy).toEqual([]);
    expect(planRecovery(s, dirty(1), 3 * MIN, opts(2)).copy).toEqual([1]);
    const failed = afterRecoveryCopy(s, 1, 3 * MIN, { kind: 'failed' });
    expect(failed.get(1)).toEqual({ since: 3 * MIN, written: false, digest: null });
    expect(planRecovery(failed, dirty(1), 3 * MIN + MIN - 1, opts()).copy).toEqual([]);
    expect(planRecovery(failed, dirty(1), 4 * MIN, opts()).copy).toEqual([1]);
    // fechou no meio da gravação: o schedule fica igual
    expect(afterRecoveryCopy(s, 7, 1, { kind: 'written', digest: 'x' })).toBe(s);
  });

  it('force vence todo documento com asterisco; seedRestored vence no próximo plano e guarda a chave antiga', () => {
    const p = planRecovery(EMPTY_RECOVERY_SCHEDULE, [...dirty(1, 2), { id: 3, dirty: false }], 7, opts(), true);
    expect(p.copy).toEqual([1, 2]);
    const seeded = seedRestored(EMPTY_RECOVERY_SCHEDULE, 4, 10 * MIN, opts(3), 'k-old');
    expect(seeded.get(4)).toEqual({ since: 7 * MIN, written: false, digest: null, replaces: 'k-old' });
    expect(planRecovery(seeded, dirty(4), 10 * MIN, opts(3)).copy).toEqual([4]);
    // gravada a primeira cópia nova, o replaces some
    expect(afterRecoveryCopy(seeded, 4, 11 * MIN, { kind: 'written', digest: 'd' }).get(4)).not.toHaveProperty('replaces');
    // falha ou "sem mudança" antes da primeira gravação mantém o replaces
    expect(afterRecoveryCopy(seeded, 4, 11 * MIN, { kind: 'failed' }).get(4)?.replaces).toBe('k-old');
  });

  it('documento que ficou sem asterisco (Save, Save As, Save All) ou saiu da lista (Close, Don\'t Save, Revert troca o id) tem a cópia apagada na hora', () => {
    const s: RecoverySchedule = new Map([
      [1, { since: 0, written: true, digest: 'a' }],
      [2, { since: 0, written: true, digest: 'b' }],
      [3, { since: 0, written: false, digest: null }],
    ]);
    // Save no 1: sem asterisco
    const saved = planRecovery(s, [{ id: 1, dirty: false }, ...dirty(2, 3)], 1, opts());
    expect(saved.remove).toEqual([1]);
    expect(saved.schedule.has(1)).toBe(false);
    expect(saved.schedule.has(2)).toBe(true);
    // Close no 2 e Revert do 3 (o documento novo tem outro id): somem da lista
    const closed = planRecovery(saved.schedule, dirty(3), 2, opts());
    expect(closed.remove).toEqual([2]);
    const reverted = planRecovery(closed.schedule, [{ id: 9, dirty: false }], 3, opts());
    expect(reverted.remove).toEqual([]); // o 3 nunca foi gravado: sem arquivo a apagar
    expect(reverted.schedule.size).toBe(0);
  });

  it('cada documento tem a sua cópia e fechar um apaga só a dele', () => {
    let docs = openDocument(openDocument(singleDocument(1), 2), 3);
    const files = new Map([[1, true], [2, true], [3, false]]);
    const fileOf = (id: number) => ({ path: null, name: `d${id}`, dirty: files.get(id) ?? false });
    const a = planRecovery(EMPTY_RECOVERY_SCHEDULE, recoveryDocs(docs, fileOf), 0, opts(), true);
    expect(a.copy).toEqual([1, 2]);
    const s: RecoverySchedule = new Map([[1, { since: 0, written: true, digest: 'a' }], [2, { since: 0, written: true, digest: 'b' }]]);
    docs = closeDocument(docs, 1)!;
    const b = planRecovery(s, recoveryDocs(docs, fileOf), 1, opts());
    expect(b.remove).toEqual([1]);
    expect([...b.schedule.keys()]).toEqual([2]);
  });

  it('Duplicate Window: recoveryDocs(documentTabs(duplicateView(...))) dá uma entrada por documento', () => {
    type S = { n: number };
    type V = { zoom: number };
    let store = startViewStore<S, V>(1);
    store = openDocumentView(store, { n: 1 }, { zoom: 1 }, 2);
    store = duplicateView(store, { zoom: 2 }, 3); // vista 3 = outra janela do documento 2 (na frente)
    expect(store.docs.tabs).toHaveLength(3);
    const entries = recoveryDocs(documentTabs(store), () => ({ path: null, name: 'x', dirty: true }));
    expect(entries.map((e) => e.id).sort()).toEqual([1, 2]);
    expect(planRecovery(EMPTY_RECOVERY_SCHEDULE, entries, 0, opts(), true).copy).toHaveLength(2);
  });

  it('documento de trás com asterisco (alteração do MCP) ganha cópia: só o asterisco conta, na frente ou não', () => {
    const docs = activateDocument(openDocument(singleDocument(1), 2), 2); // 1 está atrás
    const fileOf = (id: number) => ({ path: null, name: `d${id}`, dirty: id === 1 });
    const entries = recoveryDocs(docs, fileOf);
    expect(entries).toEqual([{ id: 1, dirty: true }, { id: 2, dirty: false }]);
    const p = planRecovery(EMPTY_RECOVERY_SCHEDULE, entries, 0, opts(), true);
    expect(p.copy).toEqual([1]);
  });
});

describe('Auto-Recovery: o que a cópia é', () => {
  const shape = rectangleShape({ left: 50, top: 50, right: 150, bottom: 120 }, RED, BLACK);
  const bitmap: BitmapItem = {
    kind: 'bitmap',
    id: 'media-1',
    name: 'foto',
    width: 1,
    height: 1,
    compression: 'lossless',
    data: { format: 'lossless', hasAlpha: false, zlib: new Uint8Array([120, 156, 99, 96, 96, 248, 15, 0, 1, 1, 1, 0]) },
  };
  const real: Doc = { ...setLayerShape(createDocument('x'), 0, 0, shape), media: [bitmap] };
  const base = { real, scenes: { ids: [0], current: 0 }, sceneMemory: new Map(), symbolLevels: [], symbolMemory: new Map() };
  const clean: StageViewState = { selection: null, subselection: null, pen: null, scope: null, layers: singleLayer(0), parked: [], frame: 0, cells: null };

  it('o texto da cópia (serializeDocument de savedDocumentOf, com seleção levantada e bitmap) abre por parseDocument igual ao documento salvo; Untitled também', () => {
    const selection: PlacedSelection = { layer: 0, frame: 0, lifted: moveSelection(selectAll(shape), 30, 20) };
    const editor: DocumentEditorState = { ...base, stage: { ...clean, selection } };
    const saved = savedDocumentOf(editor);
    expect(saved).not.toBe(real);
    const text = serializeDocument(saved);
    const back = parseDocument(text, 'Untitled-1');
    expect(back.ok).toBe(true);
    // abre igual ao .nfl salvo: o mesmo texto depois de um ciclo
    expect(back.ok && serializeDocument(back.doc)).toBe(text);
    expect(back.ok && back.doc.media?.[0]).toMatchObject({ kind: 'bitmap', name: 'foto', width: 1 });
    // a seleção levantada entrou fundida, na posição nova
    expect(text).not.toBe(serializeDocument(real));
    // o editor não foi tocado
    expect(real.timelines[0]!.layers[0]!.keyframes[0]!.shape).toBe(shape);
    const untitled = parseDocument(serializeDocument(savedDocumentOf({ ...base, stage: clean })), 'Untitled-2');
    expect(untitled.ok).toBe(true);
  });

  it('serializeRecoveryMeta e parseRecoveryMeta: caminho, nome da aba, copiedAt e originalMtime; estragado → damaged, versão nova → newer', () => {
    const meta: RecoveryMeta = { originalPath: 'C:\\aulas\\Aula 02.nfl', name: 'Aula 02.nfl', copiedAt: 1_700_000_000_123, originalMtime: 1_699_999_000_000 };
    const text = serializeRecoveryMeta(meta);
    expect(text.endsWith('\n')).toBe(true);
    expect(JSON.parse(text)).toEqual({ format: 'flush-recovery', version: 1, ...meta });
    expect(parseRecoveryMeta(text)).toEqual({ ok: true, meta });
    const untitled: RecoveryMeta = { originalPath: null, name: 'Untitled-3', copiedAt: 5, originalMtime: null };
    expect(parseRecoveryMeta(serializeRecoveryMeta(untitled))).toEqual({ ok: true, meta: untitled });
    const damaged = { ok: false, problem: 'damaged' };
    expect(parseRecoveryMeta('{nao json')).toEqual(damaged);
    expect(parseRecoveryMeta('[]')).toEqual(damaged);
    expect(parseRecoveryMeta(JSON.stringify({ ...JSON.parse(text), format: 'outro' }))).toEqual(damaged);
    expect(parseRecoveryMeta(JSON.stringify({ ...JSON.parse(text), name: 3 }))).toEqual(damaged);
    expect(parseRecoveryMeta(JSON.stringify({ ...JSON.parse(text), copiedAt: 'x' }))).toEqual(damaged);
    expect(parseRecoveryMeta(JSON.stringify({ ...JSON.parse(text), originalPath: 4 }))).toEqual(damaged);
    expect(parseRecoveryMeta(JSON.stringify({ ...JSON.parse(text), version: 0 }))).toEqual(damaged);
    expect(parseRecoveryMeta(JSON.stringify({ ...JSON.parse(text), version: 999 }))).toEqual({ ok: false, problem: 'newer' });
  });

  it('recoverySessionId, recoveryKey e recoveryFileOf: ordenam por partida e id; nome fora do padrão é ignorado', () => {
    const a = recoverySessionId(1_700_000_000_000, 0.5);
    const b = recoverySessionId(1_700_000_100_000, 0);
    expect(a).toMatch(/^[0-9a-z]{9}[0-9a-f]{4}$/);
    expect(a < b).toBe(true);
    expect(recoverySessionId(5, 0.999999999)).toMatch(/ffff$/);
    const key = recoveryKey(a, 7);
    expect(key).toBe(`${a}-000007`);
    expect(recoveryKey(a, 7) < recoveryKey(a, 12)).toBe(true);
    expect(isRecoveryKey(key)).toBe(true);
    expect(recoveryFileOf(`${key}.nfl`)).toEqual({ key, kind: 'nfl' });
    expect(recoveryFileOf(`${key}.json`)).toEqual({ key, kind: 'json' });
    for (const bad of ['Aula 02.nfl', `${key}.txt`, `${key}.nfl.tmp`, `.${key}.nfl.ab12.tmp`, '../x-000001.nfl', 'abc-000001.nfl', `${key}`, '']) {
      expect(recoveryFileOf(bad)).toBeNull();
    }
    expect(isRecoveryKey('../../etc')).toBe(false);
    expect(keyOfSession(key, a)).toBe(true);
    expect(keyOfSession(key, b)).toBe(false);
  });
});

describe('Auto-Recovery: a janela e o Restore', () => {
  const nfl = (name = 'x') => serializeDocument(createDocument(name));
  const meta = (m: Partial<RecoveryMeta> = {}): string => serializeRecoveryMeta({ originalPath: null, name: 'Untitled-3', copiedAt: new Date(2026, 10, 13, 9, 5).getTime(), originalMtime: null, ...m });
  const listing = (key: string, over: Partial<RecoveryListing> = {}): RecoveryListing => ({ key, metaText: meta(), nflText: nfl(), nflMtime: 1000, originalMtimeNow: null, ...over });
  const K1 = 'aaaaaaaaa0000-000001';
  const K2 = 'aaaaaaaaa0000-000002';
  const K3 = 'aaaaaaaab0000-000001';

  it('recoveryTimeText é AAAA-MM-DD HH:MM na hora local', () => {
    expect(recoveryTimeText(new Date(2026, 10, 13, 9, 5).getTime())).toBe('2026-11-13 09:05');
    expect(recoveryTimeText(new Date(2026, 0, 2, 23, 59, 59).getTime())).toBe('2026-01-02 23:59');
  });

  it('recoveryRows: ordem pela chave, Untitled, data e hora, .nfl sem .json, estragada e versão nova sem Restore', () => {
    const rows = recoveryRows([
      listing(K3, { metaText: meta({ name: 'c.nfl', originalPath: 'C:\\a\\c.nfl', originalMtime: 7 }) }),
      listing(K2, { metaText: null, nflMtime: new Date(2026, 5, 1, 12, 30).getTime() }),
      listing(K1),
      listing('aaaaaaaaa0000-000004', { metaText: '{quebrado' }),
      listing('aaaaaaaaa0000-000005', { nflText: '{"format":"flush-document","version":999}' }),
      listing('aaaaaaaaa0000-000006', { nflText: null }),
      listing('aaaaaaaaa0000-000007', { nflText: '{nao e json' }),
      listing('aaaaaaaaa0000-000008', { metaText: JSON.stringify({ ...JSON.parse(meta()), version: 999 }) }),
    ]);
    expect(rows.map((r) => r.key)).toEqual([K1, K2, 'aaaaaaaaa0000-000004', 'aaaaaaaaa0000-000005', 'aaaaaaaaa0000-000006', 'aaaaaaaaa0000-000007', 'aaaaaaaaa0000-000008', K3]);
    const [r1, r2, r4, r5, r6, r7, r8, r3] = rows as [typeof rows[0], typeof rows[0], typeof rows[0], typeof rows[0], typeof rows[0], typeof rows[0], typeof rows[0], typeof rows[0]];
    expect(r1).toMatchObject({ name: 'Untitled-3', location: 'Untitled', time: '2026-11-13 09:05', problem: null });
    expect(r1.doc).not.toBeNull();
    expect(r2).toMatchObject({ name: 'Untitled', location: 'Untitled', time: '2026-06-01 12:30', problem: null, meta: null });
    expect(r3).toMatchObject({ name: 'c.nfl', location: 'C:\\a\\c.nfl', problem: null });
    expect(r4).toMatchObject({ problem: 'damaged', location: RECOVERY_TEXT.damaged, doc: null });
    expect(r5).toMatchObject({ problem: 'newer', location: RECOVERY_TEXT.newer, doc: null });
    expect(r6).toMatchObject({ problem: 'damaged' });
    expect(r7).toMatchObject({ problem: 'damaged' });
    expect(r8).toMatchObject({ problem: 'newer' });
    expect(RECOVERY_TEXT.damaged).toBe('Cannot be restored: the copy is damaged.');
    expect(RECOVERY_TEXT.newer).toBe('Cannot be restored: made by a newer version of Flush.');
    expect(RECOVERY_TEXT.title).toBe('Flush closed unexpectedly');
  });

  it('cópia de recuperação cortada ou com número fora da grade vira linha damaged; com laço aberto (o que o Envelope deixa) ainda restaura', () => {
    const rect = serializeDocument(setLayerShape(createDocument('r'), 0, 0, rectangleShape({ left: 10, top: 10, right: 90, bottom: 70 }, RED, BLACK)));
    const offGrid = JSON.parse(rect);
    offGrid.timelines[0].layers[0].keyframes[0].edges[0].a = [10.0123, 10];
    const open = JSON.parse(rect);
    open.timelines[0].layers[0].keyframes[0].edges.pop();
    const rows = recoveryRows([
      listing(K1, { nflText: rect }),
      listing(K2, { nflText: rect.slice(0, Math.floor(rect.length / 2)) }),
      listing(K3, { nflText: JSON.stringify(offGrid) }),
      listing('aaaaaaaac0000-000001', { nflText: JSON.stringify(open) }),
    ]);
    expect(rows.map((r) => r.problem)).toEqual([null, 'damaged', 'damaged', null]);
    expect(rows[1]).toMatchObject({ location: RECOVERY_TEXT.damaged, doc: null });
    expect(rows[2]).toMatchObject({ location: RECOVERY_TEXT.damaged, doc: null });
    expect(rows[3]!.doc).not.toBeNull();
  });

  it('recoveryDialogStep: Restore só das restauráveis, Discard pergunta (No e Esc voltam, Yes apaga todas), Later e Esc guardam', () => {
    const rows = recoveryRows([listing(K1), listing(K2, { nflText: null })]);
    const state = { rows, confirming: false };
    expect(restoreEnabled(state)).toBe(true);
    const restore = recoveryDialogStep(state, 'restore');
    expect(restore.kind === 'restore' && restore.rows.map((r) => r.key)).toEqual([K1]);
    const ask = recoveryDialogStep(state, 'discard');
    expect(ask).toEqual({ kind: 'dialog', state: { rows, confirming: true } });
    const confirming = { rows, confirming: true };
    expect(recoveryDialogStep(confirming, 'yes')).toEqual({ kind: 'discard', keys: [K1, K2] });
    expect(recoveryDialogStep(confirming, 'no')).toEqual({ kind: 'dialog', state });
    expect(recoveryDialogStep(confirming, 'escape')).toEqual({ kind: 'dialog', state });
    // enquanto pergunta, Restore e Later não fazem nada
    expect(recoveryDialogStep(confirming, 'restore')).toEqual({ kind: 'dialog', state: confirming });
    expect(recoveryDialogStep(confirming, 'later')).toEqual({ kind: 'dialog', state: confirming });
    expect(recoveryDialogStep(state, 'later')).toEqual({ kind: 'later' });
    expect(recoveryDialogStep(state, 'escape')).toEqual({ kind: 'later' });
    // yes e no sem pergunta: nada
    expect(recoveryDialogStep(state, 'yes')).toEqual({ kind: 'dialog', state });
    // só linhas com problema: Restore desabilitado e a janela continua
    const onlyBad: typeof state = { rows: recoveryRows([listing(K2, { nflText: null })]), confirming: false };
    expect(restoreEnabled(onlyBad)).toBe(false);
    expect(recoveryDialogStep(onlyBad, 'restore')).toEqual({ kind: 'dialog', state: onlyBad });
    expect(recoveryDialogStep(onlyBad, 'discard')).toMatchObject({ kind: 'dialog', state: { confirming: true } });
  });

  it('restorePlan: ligado com o original igual ou sumido; Untitled com o nome quando mudou depois da cópia; mesmo caminho duas vezes; .fla importado; contador do Untitled', () => {
    const rows = recoveryRows([
      listing('aaaaaaaaa0000-000001', { metaText: meta({ name: 'ligado.nfl', originalPath: 'C:\\a\\ligado.nfl', originalMtime: 100 }), originalMtimeNow: 100 }),
      listing('aaaaaaaaa0000-000002', { metaText: meta({ name: 'mudado.nfl', originalPath: 'C:\\a\\mudado.nfl', originalMtime: 100 }), originalMtimeNow: 160 }),
      listing('aaaaaaaaa0000-000003', { metaText: meta({ name: 'sumiu.nfl', originalPath: 'C:\\a\\sumiu.nfl', originalMtime: 100 }), originalMtimeNow: null }),
      listing('aaaaaaaaa0000-000004', { metaText: meta({ name: 'ligado.nfl', originalPath: 'c:/A/Ligado.nfl', originalMtime: 100 }), originalMtimeNow: 100 }),
      listing('aaaaaaaaa0000-000005', { metaText: meta({ name: 'x.fla', originalPath: null }) }),
      listing('aaaaaaaaa0000-000006', { metaText: meta({ name: 'Untitled-7' }) }),
      listing('aaaaaaaaa0000-000007', { metaText: null }),
      listing('aaaaaaaaa0000-000008', { nflText: null }),
    ]);
    const plan = restorePlan(rows, 2, true);
    expect(plan.files.map((f) => f.file)).toEqual([
      { path: 'C:\\a\\ligado.nfl', name: 'ligado.nfl', dirty: true },
      { path: null, name: 'mudado.nfl', dirty: true },
      { path: 'C:\\a\\sumiu.nfl', name: 'sumiu.nfl', dirty: true },
      { path: null, name: 'ligado.nfl', dirty: true }, // mesmo caminho (Windows ignora maiúsculas e a barra)
      { path: null, name: 'x.fla', dirty: true },
      { path: null, name: 'Untitled-7', dirty: true },
      { path: null, name: 'Untitled-8', dirty: true }, // sem .json: Untitled-(++contador), o contador já estava em 7
    ]);
    expect(plan.files.map((f) => f.key)).toEqual(rows.filter((r) => r.problem === null).map((r) => r.key));
    expect(plan.untitledCounter).toBe(8);
    // sem ignorar maiúsculas (Linux), os caminhos diferem
    const linux = restorePlan(rows, 2, false);
    expect(linux.files[3]!.file.path).toBe('c:/A/Ligado.nfl');
    // original que não existia na cópia e agora existe: mudou
    const born = recoveryRows([listing(K1, { metaText: meta({ name: 'n.nfl', originalPath: 'C:\\n.nfl', originalMtime: null }), originalMtimeNow: 5 })]);
    expect(restorePlan(born, 0, true).files[0]!.file).toEqual({ path: null, name: 'n.nfl', dirty: true });
    // contador: o maior entre o de agora e o restaurado
    expect(restorePlan(recoveryRows([listing(K1, { metaText: meta({ name: 'Untitled-2' }) })]), 5, true).untitledCounter).toBe(5);
  });
});

describe('marcas da recuperação', () => {
  const metaOf: RecoveryMeta = { originalPath: null, name: 'Untitled-3', copiedAt: 1_700_000_000_123, originalMtime: null };
  const nflText = (mark: string): string => serializeDocument(createDocument('Untitled-3')).replace(`"format": "${NFL_FORMAT}"`, `"format": "${mark}"`);

  it('parseRecoveryMeta só aceita flush-recovery; .nfl com outra marca vira linha damaged', () => {
    const written = serializeRecoveryMeta(metaOf);
    expect(JSON.parse(written).format).toBe('flush-recovery');
    expect(parseRecoveryMeta(written)).toEqual({ ok: true, meta: metaOf });
    for (const format of ['outro-recovery', 'flush-document', '', 1]) expect(parseRecoveryMeta(JSON.stringify({ ...JSON.parse(written), format })), String(format)).toEqual({ ok: false, problem: 'damaged' });
    const key = 'aaaaaaaaa0000-000003';
    const other = recoveryRows([{ key, metaText: written, nflText: nflText('outro-document'), nflMtime: 1000, originalMtimeNow: null }]);
    expect(other).toHaveLength(1);
    expect(other[0]).toMatchObject({ key, problem: 'damaged', doc: null });
    const now = recoveryRows([{ key, metaText: written, nflText: nflText(NFL_FORMAT), nflMtime: 1000, originalMtimeNow: null }]);
    expect(now[0]).toMatchObject({ key, name: 'Untitled-3', problem: null });
    expect(now[0]!.doc).not.toBeNull();
  });
});

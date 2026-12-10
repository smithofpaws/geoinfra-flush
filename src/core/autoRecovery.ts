// Auto-Recovery: a cópia de recuperação de cada documento alterado, gravada a cada N minutos em userData/recovery, e a janela
// "Flush closed unexpectedly" da abertura seguinte a uma queda. O original não tem isso (entrou no CS5.5): é regra própria do Flush.
// Puro (sem DOM nem Node): o relógio entra por parâmetro, o disco é do main (src/main/recoveryStore.ts).
import { parseDocument } from './nfl';
import type { Doc } from './document';
import { samePath } from './launchFiles';
import type { AutoRecoveryOptions } from './extraOptions';
import type { OpenDocuments } from './openDocuments';
import { fileNameOf, untitledName, type DocumentFile } from './session';
import { APP_NAME } from './packaging';

// ---- O intervalo ----

export const AUTO_RECOVERY_MINUTES = { min: 1, max: 120 } as const;
export const AUTO_RECOVERY_ALERT = 'Please enter a number of minutes between 1 and 120.';
export const AUTO_RECOVERY_LABELS = { enable: 'Auto-Recovery:', unit: 'minutes' } as const;

/** O campo do intervalo: inteiro na faixa → ok; vazio, texto, decimal ou fora → o aviso. Espaços nas pontas são ignorados. */
export function checkRecoveryMinutes(text: string): { ok: true; minutes: number } | { ok: false; alert: string } {
  const t = text.trim();
  if (!/^\d+$/.test(t)) return { ok: false, alert: AUTO_RECOVERY_ALERT };
  const n = Number(t);
  return n >= AUTO_RECOVERY_MINUTES.min && n <= AUTO_RECOVERY_MINUTES.max ? { ok: true, minutes: n } : { ok: false, alert: AUTO_RECOVERY_ALERT };
}

// ---- Quando gravar e apagar ----

/** Um documento aberto como o agendamento o vê: o id de documento (documentTabs, nunca de vista) e o asterisco. */
export interface RecoveryDoc {
  readonly id: number;
  readonly dirty: boolean;
}

/** As abas como documentos (uma entrada por documento, na ordem de abertura) e o asterisco de cada um. */
export function recoveryDocs(docs: OpenDocuments, fileOf: (id: number) => DocumentFile): RecoveryDoc[] {
  return docs.opened.map((id) => ({ id, dirty: fileOf(id).dirty }));
}

export interface RecoverySlot {
  /** ms: a primeira alteração vista, ou a última tentativa de cópia. A próxima vem em since + minutes × 60 000. */
  readonly since: number;
  /** Esta sessão tem cópia gravada deste documento. */
  readonly written: boolean;
  /** recoveryDigest do texto da última cópia gravada (null = nenhuma). */
  readonly digest: string | null;
  /** Restore: a chave da cópia antiga (de outra sessão) que a primeira cópia gravada substitui. */
  readonly replaces?: string;
}
export type RecoverySchedule = ReadonlyMap<number, RecoverySlot>;
export const EMPTY_RECOVERY_SCHEDULE: RecoverySchedule = new Map();

export interface RecoveryPlan {
  readonly schedule: RecoverySchedule;
  /** Documentos cuja cópia vence agora (na ordem de `docs`). */
  readonly copy: readonly number[];
  /** Documentos desta sessão cuja cópia gravada tem de ser apagada. */
  readonly remove: readonly number[];
}

const MINUTE_MS = 60_000;

/**
 * Opção desligada: remove = todos os `written`, schedule vazio, nada a copiar. Ligada: documento ausente de `docs` ou sem asterisco perde o
 * slot (e entra em `remove` se `written`); com asterisco e sem slot ganha { since: now, written: false, digest: null }; com slot vence quando
 * now − since ≥ minutes × 60 000 (o intervalo de agora, não o de quando o slot nasceu). `force` (só a ação e2e) vence todos os que têm
 * asterisco. Imutável: devolve o mesmo schedule se nada muda.
 */
export function planRecovery(schedule: RecoverySchedule, docs: readonly RecoveryDoc[], now: number, options: AutoRecoveryOptions, force = false): RecoveryPlan {
  if (!options.enabled) {
    const remove = [...schedule].filter(([, s]) => s.written).map(([id]) => id);
    return { schedule: schedule.size === 0 ? schedule : EMPTY_RECOVERY_SCHEDULE, copy: [], remove };
  }
  const dirtyIds = new Set(docs.filter((d) => d.dirty).map((d) => d.id));
  const next = new Map(schedule);
  let changed = false;
  const remove: number[] = [];
  for (const [id, slot] of schedule) {
    if (dirtyIds.has(id)) continue;
    next.delete(id);
    changed = true;
    if (slot.written) remove.push(id);
  }
  const copy: number[] = [];
  const interval = options.minutes * MINUTE_MS;
  for (const d of docs) {
    if (!d.dirty) continue;
    let slot = next.get(d.id);
    if (!slot) {
      slot = { since: now, written: false, digest: null };
      next.set(d.id, slot);
      changed = true;
    }
    if (force || now - slot.since >= interval) copy.push(d.id);
  }
  return { schedule: changed ? next : schedule, copy, remove };
}

/** FNV-1a de 32 bits do texto + o comprimento ("<hex8>-<len>"): basta para saber se o texto mudou. */
export function recoveryDigest(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `${h.toString(16).padStart(8, '0')}-${text.length}`;
}

/** O slot pede gravação (digest diferente do da última cópia gravada). */
export const recoveryNeedsWrite = (slot: RecoverySlot, digest: string): boolean => slot.digest !== digest;

export type RecoveryAttempt = { readonly kind: 'written'; readonly digest: string } | { readonly kind: 'unchanged' } | { readonly kind: 'failed' };

/**
 * written → { since: now, written: true, digest } sem `replaces`; unchanged e failed → só since = now (failed tenta de novo no próximo
 * intervalo, sem aviso). Id sem slot (fechou no meio) → schedule igual.
 */
export function afterRecoveryCopy(schedule: RecoverySchedule, id: number, now: number, attempt: RecoveryAttempt): RecoverySchedule {
  const slot = schedule.get(id);
  if (!slot) return schedule;
  const next = new Map(schedule);
  if (attempt.kind === 'written') next.set(id, { since: now, written: true, digest: attempt.digest });
  else next.set(id, { ...slot, since: now });
  return next;
}

/** Documento restaurado: slot { since: now − minutes × 60 000, written: false, digest: null, replaces: key }: vence no próximo plano. */
export function seedRestored(schedule: RecoverySchedule, id: number, now: number, options: AutoRecoveryOptions, key: string): RecoverySchedule {
  const next = new Map(schedule);
  next.set(id, { since: now - options.minutes * MINUTE_MS, written: false, digest: null, replaces: key });
  return next;
}

// ---- O que a cópia é ----

export const RECOVERY_FORMAT = 'flush-recovery';
export const RECOVERY_VERSION = 1;

export type RecoveryProblem = 'damaged' | 'newer';

export interface RecoveryMeta {
  /** file.path do documento; null no Untitled e no .fla importado (que nunca é gravado por cima). */
  readonly originalPath: string | null;
  /** file.name (o nome da aba, sem sufixo de vista nem asterisco). */
  readonly name: string;
  /** ms da gravação da cópia. */
  readonly copiedAt: number;
  /** mtime (ms inteiros, Math.trunc) do original no momento da cópia; null = Untitled ou o original não existia. */
  readonly originalMtime: number | null;
}

export function serializeRecoveryMeta(meta: RecoveryMeta): string {
  return (
    JSON.stringify(
      { format: RECOVERY_FORMAT, version: RECOVERY_VERSION, originalPath: meta.originalPath, name: meta.name, copiedAt: meta.copiedAt, originalMtime: meta.originalMtime },
      null,
      2,
    ) + '\n'
  );
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Formato errado, campo faltando ou de tipo errado → damaged; version > RECOVERY_VERSION → newer. Nunca lança. */
export function parseRecoveryMeta(text: string): { ok: true; meta: RecoveryMeta } | { ok: false; problem: RecoveryProblem } {
  let root: unknown;
  try {
    root = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  } catch {
    return { ok: false, problem: 'damaged' };
  }
  if (!isObject(root) || root.format !== RECOVERY_FORMAT) return { ok: false, problem: 'damaged' };
  const v = root.version;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) return { ok: false, problem: 'damaged' };
  if (v > RECOVERY_VERSION) return { ok: false, problem: 'newer' };
  const { originalPath, name, copiedAt, originalMtime } = root;
  if ((originalPath !== null && typeof originalPath !== 'string') || typeof name !== 'string' || !isFiniteNumber(copiedAt)) return { ok: false, problem: 'damaged' };
  if (originalMtime !== null && !isFiniteNumber(originalMtime)) return { ok: false, problem: 'damaged' };
  return { ok: true, meta: { originalPath, name, copiedAt, originalMtime } };
}

/** Id da sessão: o instante da partida em base 36 com 9 dígitos + 4 hex aleatórios (`random` em [0, 1)): ordena por partida. */
export function recoverySessionId(nowMs: number, random: number): string {
  const rnd = Math.min(0xffff, Math.max(0, Math.floor(random * 0x10000)));
  return nowMs.toString(36).padStart(9, '0') + rnd.toString(16).padStart(4, '0');
}

/** `<session>-<docId com 6 dígitos>`; os arquivos são `<key>.nfl` e `<key>.json`. */
export const recoveryKey = (session: string, docId: number): string => `${session}-${String(docId).padStart(6, '0')}`;

const KEY_RE = /^[0-9a-z]{9}[0-9a-f]{4}-\d{6,}$/;
export const isRecoveryKey = (key: string): boolean => KEY_RE.test(key);
export const keyOfSession = (key: string, session: string): boolean => isRecoveryKey(key) && key.startsWith(session + '-');

/** O arquivo da pasta recovery: `<key>.nfl` ou `<key>.json` com a chave no padrão; senão null (qualquer outro nome é ignorado). */
export function recoveryFileOf(fileName: string): { readonly key: string; readonly kind: 'nfl' | 'json' } | null {
  const m = /^(.+)\.(nfl|json)$/.exec(fileName);
  if (!m || !isRecoveryKey(m[1]!)) return null;
  return { key: m[1]!, kind: m[2] as 'nfl' | 'json' };
}

/** O pedido do renderer ao main (IPC recovery:write). */
export interface RecoveryWriteRequest {
  readonly docId: number;
  /** O texto do Save (documentText(savedDocumentOf(editor))). */
  readonly text: string;
  readonly originalPath: string | null;
  readonly name: string;
  readonly replaces?: string;
}
export type RecoveryWriteResult = { readonly ok: true; readonly key: string } | { readonly ok: false; readonly message: string };

/** Uma cópia de outra sessão como o main a encontra (IPC recovery:list). */
export interface RecoveryListing {
  readonly key: string;
  readonly metaText: string | null;
  readonly nflText: string | null;
  /** mtime do .nfl (vale como data da cópia quando falta o .json). */
  readonly nflMtime: number | null;
  /** mtime de agora do originalPath do .json (Math.trunc); null = sem caminho ou não existe. */
  readonly originalMtimeNow: number | null;
}

/** O resultado da ação e2e autoRecoveryNow. */
export interface RecoveryNowResult {
  readonly copies: readonly { id: number; name: string; ms: number; wrote: boolean }[];
}

// ---- A janela ----

export const RECOVERY_TEXT = {
  title: `${APP_NAME} closed unexpectedly`,
  intro: 'The following documents have recovery copies:',
  untitled: 'Untitled',
  damaged: 'Cannot be restored: the copy is damaged.',
  newer: `Cannot be restored: made by a newer version of ${APP_NAME}.`,
  confirm: 'Discard all recovery copies? They cannot be restored afterward.',
  columns: ['Name', 'Location', 'Saved'],
} as const;

export interface RecoveryRow {
  readonly key: string;
  /** meta.name; 'Untitled' sem .json. */
  readonly name: string;
  /** originalPath, 'Untitled' ou o texto do problema. */
  readonly location: string;
  readonly copiedAt: number;
  /** recoveryTimeText(copiedAt). */
  readonly time: string;
  readonly problem: RecoveryProblem | null;
  readonly meta: RecoveryMeta | null;
  /** parseDocument(nflText); null com problema. */
  readonly doc: Doc | null;
  readonly originalMtimeNow: number | null;
}

/** 'AAAA-MM-DD HH:MM' na hora local (getters de Date). */
export function recoveryTimeText(ms: number): string {
  const d = new Date(ms);
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${p(d.getFullYear(), 4)}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

const problemRow = (l: RecoveryListing, problem: RecoveryProblem, name: string): RecoveryRow => {
  const copiedAt = l.nflMtime ?? 0;
  return { key: l.key, name, location: problem === 'newer' ? RECOVERY_TEXT.newer : RECOVERY_TEXT.damaged, copiedAt, time: recoveryTimeText(copiedAt), problem, meta: null, doc: null, originalMtimeNow: l.originalMtimeNow };
};

/**
 * Ordenadas pela chave (partida, depois id de abertura). .json estragado → damaged; .json de versão nova → newer; .nfl que falta → damaged;
 * .nfl que parseDocument recusa → damaged, ou newer com 'newer-version'; .nfl sem .json → restaurável, name 'Untitled', copiedAt = nflMtime.
 */
export function recoveryRows(listings: readonly RecoveryListing[]): RecoveryRow[] {
  return [...listings]
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    .map((l): RecoveryRow => {
      let meta: RecoveryMeta | null = null;
      if (l.metaText !== null) {
        const m = parseRecoveryMeta(l.metaText);
        if (!m.ok) return problemRow(l, m.problem, RECOVERY_TEXT.untitled);
        meta = m.meta;
      }
      const name = meta?.name ?? RECOVERY_TEXT.untitled;
      if (l.nflText === null) return problemRow(l, 'damaged', name);
      const parsed = parseDocument(l.nflText, name);
      if (!parsed.ok) return problemRow(l, parsed.error.code === 'newer-version' ? 'newer' : 'damaged', name);
      const copiedAt = meta?.copiedAt ?? l.nflMtime ?? 0;
      return {
        key: l.key,
        name,
        location: meta?.originalPath ?? RECOVERY_TEXT.untitled,
        copiedAt,
        time: recoveryTimeText(copiedAt),
        problem: null,
        meta,
        doc: parsed.doc,
        originalMtimeNow: l.originalMtimeNow,
      };
    });
}

export interface RecoveryDialogState {
  readonly rows: readonly RecoveryRow[];
  readonly confirming: boolean;
}
export type RecoveryAnswer = 'restore' | 'discard' | 'later' | 'yes' | 'no' | 'escape';
export type RecoveryStep =
  | { readonly kind: 'dialog'; readonly state: RecoveryDialogState }
  | { readonly kind: 'restore'; readonly rows: readonly RecoveryRow[] }
  | { readonly kind: 'discard'; readonly keys: readonly string[] }
  | { readonly kind: 'later' };

export const restoreEnabled = (state: RecoveryDialogState): boolean => state.rows.some((r) => r.problem === null);

/** restore sem linha restaurável = a mesma janela; discard → confirming; yes → discard; no/escape confirmando → a lista; escape na lista = later. */
export function recoveryDialogStep(state: RecoveryDialogState, answer: RecoveryAnswer): RecoveryStep {
  const same: RecoveryStep = { kind: 'dialog', state };
  if (state.confirming) {
    if (answer === 'yes') return { kind: 'discard', keys: state.rows.map((r) => r.key) };
    if (answer === 'no' || answer === 'escape') return { kind: 'dialog', state: { ...state, confirming: false } };
    return same;
  }
  switch (answer) {
    case 'restore': {
      const rows = state.rows.filter((r) => r.problem === null);
      return rows.length === 0 ? same : { kind: 'restore', rows };
    }
    case 'discard':
      return { kind: 'dialog', state: { ...state, confirming: true } };
    case 'later':
    case 'escape':
      return { kind: 'later' };
    default:
      return same;
  }
}

export interface RestoredFile {
  readonly key: string;
  readonly doc: Doc;
  readonly file: DocumentFile;
}

/**
 * Na ordem das linhas. Com originalPath: LIGADO ({ path, name: fileNameOf(path), dirty: true }) quando originalMtimeNow é null (o original
 * sumiu: o Save o cria de novo) ou igual a meta.originalMtime; senão UNTITLED COM O NOME ({ path: null, name: meta.name, dirty: true }). Um
 * segundo restaurado ligado ao mesmo caminho (samePath) vira Untitled com o nome. Sem originalPath: { path: null, name: meta.name, dirty:
 * true }; sem meta, untitledName(++contador). O contador volta como max(contador, N de cada "Untitled-N" restaurado).
 */
export function restorePlan(rows: readonly RecoveryRow[], untitledCounter: number, ignoreCase: boolean): { readonly files: readonly RestoredFile[]; readonly untitledCounter: number } {
  const files: RestoredFile[] = [];
  const linked: string[] = [];
  let counter = untitledCounter;
  for (const row of rows) {
    if (row.problem !== null || row.doc === null) continue;
    const meta = row.meta;
    let file: DocumentFile;
    if (!meta) {
      file = { path: null, name: untitledName(++counter), dirty: true };
    } else if (meta.originalPath !== null) {
      const path = meta.originalPath;
      const unchanged = row.originalMtimeNow === null || row.originalMtimeNow === meta.originalMtime;
      const taken = linked.some((p) => samePath(p, path, ignoreCase));
      if (unchanged && !taken) {
        linked.push(path);
        file = { path, name: fileNameOf(path), dirty: true };
      } else file = { path: null, name: meta.name, dirty: true };
    } else file = { path: null, name: meta.name, dirty: true };
    if (file.path === null) {
      const n = /^Untitled-(\d+)$/.exec(file.name);
      if (n) counter = Math.max(counter, Number(n[1]));
    }
    files.push({ key: row.key, doc: row.doc, file });
  }
  return { files, untitledCounter: counter };
}

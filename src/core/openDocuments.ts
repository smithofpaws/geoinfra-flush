// Vários documentos abertos em abas. Regras como o original.
// e nas caixas onde a aba nova entra, quem vem para a frente ao
// fechar, Ctrl+Tab, a ordem das perguntas do Exit e do X da janela, a faixa com o botão >>, o arraste, o menu Window e o do >>.
// Puro e imutável: o depósito dos documentos e vistas de trás (ViewStore, core/documentViews.ts) e só aplica o que sai daqui.

import type { ScreenSession } from './screens';
import { documentPathOf, type DocumentFile } from './session';
import { samePath } from './launchFiles';
import { APP_NAME } from './packaging';
import { commitRememberedScenes, sceneView, unSceneView, type SceneMemories, type SceneTrack } from './scenes';
import { documentForSaveInSymbol, symbolView, type StageViewState, type SymbolLevel, type SymbolMemories } from './symbolEdit';
import { SHOWS_PATHS_TOOLS, type ToolId } from './tools';
import type { Doc } from './document';

// ---------- A barra de abas ----------

/** A barra de abas. Cada documento é o id de sessão do App (único na execução, nunca reaproveitado). Imutável. */
export interface OpenDocuments {
  /** Ordem das abas, da esquerda para a direita (o arraste muda). */
  readonly tabs: readonly number[];
  /** Ordem de abertura: o menu Window (o arraste não muda). */
  readonly opened: readonly number[];
  /** Ordem de uso, a mais antiga primeiro; o da frente é o último. Quem vem para a frente ao fechar o da frente (close-goes-to-previously-used). */
  readonly used: readonly number[];
  readonly current: number;
}

export const singleDocument = (id: number): OpenDocuments => ({ tabs: [id], opened: [id], used: [id], current: id });

/** New, Open, Open Recent, argumento: a aba entra no fim (qualquer que seja a da frente) e vira a da frente (new-at-end). */
export function openDocument(docs: OpenDocuments, id: number): OpenDocuments {
  return { tabs: [...docs.tabs, id], opened: [...docs.opened, id], used: [...docs.used, id], current: id };
}

/** Clique, menus, Ctrl+Tab, já aberto: vira o da frente (o mesmo objeto se já é). Id que não está aberto não muda nada. */
export function activateDocument(docs: OpenDocuments, id: number): OpenDocuments {
  if (id === docs.current || !docs.tabs.includes(id)) return docs;
  return { ...docs, used: [...docs.used.filter((u) => u !== id), id], current: id };
}

/** Ctrl+Tab (1) e Ctrl+Shift+Tab (-1): a aba vizinha na ordem das abas, circular (ctrl-tab-order); com uma aba, a própria. */
export function cycleTarget(docs: OpenDocuments, direction: 1 | -1): number {
  const n = docs.tabs.length;
  const at = docs.tabs.indexOf(docs.current);
  if (n === 0 || at < 0) return docs.current;
  return docs.tabs[(at + direction + n) % n]!;
}

/** Tira `id` (sem perguntar). Da frente: vem o usado antes dele. De trás: a da frente fica. null = era o último. */
export function closeDocument(docs: OpenDocuments, id: number): OpenDocuments | null {
  if (!docs.tabs.includes(id)) return docs;
  const tabs = docs.tabs.filter((t) => t !== id);
  if (tabs.length === 0) return null;
  const used = docs.used.filter((u) => u !== id);
  const opened = docs.opened.filter((o) => o !== id);
  const current = id === docs.current ? used.at(-1)! : docs.current;
  return { tabs, opened, used, current };
}

/** Arraste: `id` passa para `toIndex` na ordem das abas; abertura, uso e a da frente não mudam (drag-reorders). */
export function moveTab(docs: OpenDocuments, id: number, toIndex: number): OpenDocuments {
  const from = docs.tabs.indexOf(id);
  if (from < 0) return docs;
  const to = Math.max(0, Math.min(docs.tabs.length - 1, toIndex));
  if (to === from) return docs;
  const rest = docs.tabs.filter((t) => t !== id);
  return { ...docs, tabs: [...rest.slice(0, to), id, ...rest.slice(to)] };
}

/** Limiar do arraste de aba (px de tela): abaixo disso é clique. O mesmo das abas de painel. */
export const TAB_DRAG_START_PX = 3;

/** Onde a aba arrastada `from` entra: quantas outras abas têm o meio à esquerda de `x` (coordenadas da faixa, com a rolagem). */
export function tabDropIndex(lefts: readonly number[], widths: readonly number[], from: number, x: number): number {
  let index = 0;
  for (let i = 0; i < lefts.length; i++) {
    if (i !== from && lefts[i]! + widths[i]! / 2 < x) index++;
  }
  return index;
}

// ---------- A faixa de abas e o botão >> ----------

/** A faixa de abas como o original (px de tela). */
export interface TabStripGeometry {
  /** Divisor entre abas (1). */
  readonly divider: number;
  /** O botão >> (38) e o vão antes dele (1). */
  readonly moreWidth: number;
  readonly moreGap: number;
}
export const TAB_STRIP_ORIG: TabStripGeometry = { divider: 1, moreWidth: 38, moreGap: 1 };

export interface TabStripLayout {
  /** As abas não cabem em `width`: o >> aparece e a faixa rola. */
  readonly overflow: boolean;
  /** Rolagem da faixa (px); 0 sem overflow. */
  readonly scroll: number;
  /** Largura visível das abas (sem o >> e o vão). */
  readonly visible: number;
  /** Começo de cada aba na faixa, sem a rolagem. */
  readonly lefts: readonly number[];
}

/**
 * A faixa com as larguras medidas das abas, a largura da barra e a rolagem de antes, pondo a aba `show` (índice) à vista: visível não rola; escondida
 * (ou cortada) à esquerda vira a primeira visível; à direita encosta no >>; a rolagem fica presa em [0, total − visível] (overflow: 15 abas de 89 rolam 88).
 */
export function tabStripLayout(widths: readonly number[], width: number, scroll: number, show: number, geometry: TabStripGeometry = TAB_STRIP_ORIG): TabStripLayout {
  const lefts: number[] = [];
  let x = 0;
  for (const w of widths) {
    lefts.push(x);
    x += w + geometry.divider;
  }
  const total = widths.length === 0 ? 0 : lefts.at(-1)! + widths.at(-1)!;
  if (total <= width) return { overflow: false, scroll: 0, visible: width, lefts };
  const visible = width - geometry.moreWidth - geometry.moreGap;
  const max = total - visible;
  let at = scroll;
  if (show >= 0 && show < widths.length) {
    const left = lefts[show]!;
    const end = left + widths[show]!;
    // Primeiro a direita, depois a esquerda: numa faixa mais estreita que a aba ela fica como a primeira visível, e a conta é idempotente (a mesma rolagem de volta).
    if (end > at + visible) at = end - visible;
    if (left < at) at = left;
  }
  return { overflow: true, scroll: Math.max(0, Math.min(max, at)), visible, lefts };
}

// ---------- Menus ----------

export interface DocumentMenuItem {
  readonly id: number;
  readonly label: string;
  readonly checked: boolean;
}

/** Menu Window: "<n> <nome>" (n de 1, nome com o asterisco) na ordem de abertura, marca no da frente. */
export const windowMenuItems = (docs: OpenDocuments, nameOf: (id: number) => string): DocumentMenuItem[] =>
  docs.opened.map((id, i) => ({ id, label: `${i + 1} ${nameOf(id)}`, checked: id === docs.current }));

/** Menu do >>: os nomes (com asterisco) na ordem das abas, marca no da frente. */
export const overflowMenuItems = (docs: OpenDocuments, nameOf: (id: number) => string): DocumentMenuItem[] =>
  docs.tabs.map((id) => ({ id, label: nameOf(id), checked: id === docs.current }));

// ---------- Abrir arquivo já aberto e Save As por cima de outro ----------

interface OpenFile {
  readonly id: number;
  readonly file: DocumentFile;
}

export type OpenVia = 'open' | 'openRecent' | 'argument';
export type OpenPlan = { readonly kind: 'load' } | { readonly kind: 'alreadyOpen'; readonly id: number; readonly notice: string | null };

export const alreadyOpenText = (name: string): string => `${name} is already open in ${APP_NAME}.`;

const baseName = (path: string): string => path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);

/**
 * O arquivo já está aberto (documentPathOf + samePath)? Pelo Open o original avisa (só OK) e depois traz a aba dele; pelo Open Recent e o argumento vai
 * direto, sem aviso. Já aberto não recarrega nem mexe no Open Recent (open-at-end-and-already-open).
 */
export function planOpen(open: readonly OpenFile[], path: string, via: OpenVia, ignoreCase: boolean): OpenPlan {
  const found = open.find((d) => samePath(path, documentPathOf(d.file), ignoreCase));
  if (!found) return { kind: 'load' };
  return { kind: 'alreadyOpen', id: found.id, notice: via === 'open' ? alreadyOpenText(baseName(path)) : null };
}

/** Save As de `self` para `path` que é de outro documento aberto: o texto da recusa (só OK); senão null (o próprio caminho vale). */
export function saveAsBlocked(open: readonly OpenFile[], path: string, self: number, ignoreCase: boolean): string | null {
  const other = open.find((d) => d.id !== self && samePath(path, documentPathOf(d.file), ignoreCase));
  if (!other) return null;
  return `${path} could not be saved: the file is read-only or in use by another program. Save it under another name, or close the document that has it open and save again.`;
}

// ---------- A troca: Pen e Subselection ----------

/** Como a troca chegou: só o atalho do Ctrl termina o caminho da Pen. */
export type SwitchVia = 'tab' | 'menu' | 'open' | 'ctrlTab';

/** O palco do documento que sai da frente: pelo Ctrl+Tab a Pen termina (os segmentos já estão no desenho); senão igual. */
export function stageOnLeave(stage: StageViewState, via: SwitchVia): StageViewState {
  return via === 'ctrlTab' && stage.pen !== null ? { ...stage, pen: null } : stage;
}

/**
 * O palco do documento que volta, com a ferramenta de agora: o caminho da Pen só continua com a Pen escolhida e os da Subselection só com uma
 * ferramenta de SHOWS_PATHS_TOOLS; a seleção (levantada ou não), a camada e o quadro ficam como estavam.
 */
export function stageOnReturn(stage: StageViewState, tool: ToolId): StageViewState {
  const pen = tool === 'pen' ? stage.pen : null;
  const subselection = SHOWS_PATHS_TOOLS.has(tool) ? stage.subselection : null;
  return pen === stage.pen && subselection === stage.subselection ? stage : { ...stage, pen, subselection };
}

// ---------- O documento a gravar ----------

/** O editor de um documento como o App o guarda (o que o Save precisa). */
export interface DocumentEditorState {
  readonly real: Doc;
  readonly scenes: SceneTrack;
  readonly sceneMemory: SceneMemories;
  readonly symbolLevels: readonly SymbolLevel[];
  readonly symbolMemory: SymbolMemories;
  readonly stage: StageViewState;
  /** O que a aba lembra das telas (painel, divisória, linhas recolhidas, quadro de cada tela). Ausente = initialScreenSession(). Sessão: fora do documento e do Desfazer. */
  readonly screens?: ScreenSession;
}

/**
 * O documento que o Save grava (da frente ou de trás): a seleção levantada fundida, as edições de grupo e de símbolo desfeitas, as cenas na ordem real.
 * É o savedDocument() do App de antes, puro.
 */
export function savedDocumentOf(s: DocumentEditorState): Doc {
  const root = sceneView(s.real, s.scenes.current);
  const doc = symbolView(root, s.symbolLevels);
  const session = { root, levels: s.symbolLevels, state: { ...s.stage, doc }, memory: s.symbolMemory };
  return commitRememberedScenes(unSceneView(documentForSaveInSymbol(session), s.scenes.current), s.scenes, s.sceneMemory);
}

// ---------- Fechar, Exit e o X da janela ----------

export type CloseAnswer = 'save' | 'dontSave' | 'cancel';
export interface CloseIo {
  isDirty(id: number): boolean;
  /** A pergunta de alterações nomeando `id` (a aba da frente não muda). */
  ask(id: number): Promise<CloseAnswer>;
  /** Save (Save As num Untitled ou .fla importado); false = não gravou (Cancel do Save As ou erro): conta como Cancel. */
  save(id: number): Promise<boolean>;
  /** Tira o documento sem perguntar (closeDocument + o estado guardado). */
  close(id: number): void;
}

/** A pergunta de um documento alterado: true = pode seguir (gravou ou descartou). */
async function resolveDirty(id: number, io: Pick<CloseIo, 'ask' | 'save'>): Promise<'saved' | 'discarded' | 'cancel'> {
  const answer = await io.ask(id);
  if (answer === 'cancel') return 'cancel';
  if (answer === 'dontSave') return 'discarded';
  return (await io.save(id)) ? 'saved' : 'cancel';
}

/** Ctrl+W, File > Close e o × de uma aba: pergunta só se alterado; true = fechou. */
export async function closeOne(id: number, io: CloseIo): Promise<boolean> {
  if (io.isDirty(id) && (await resolveDirty(id, io)) === 'cancel') return false;
  io.close(id);
  return true;
}

/**
 * File > Exit: pergunta pelos alterados na ordem de ABERTURA (não a das abas: exit-follows-open-order), sem fechar nada e sem mudar a da frente; o
 * Save grava na hora (exit-yes-saves-at-once) e o No só segue; true = pode sair (nenhum Cancel). Cancel deixa todos abertos, os já gravados continuam gravados.
 */
export async function exitDocuments(docs: OpenDocuments, io: Omit<CloseIo, 'close'>): Promise<boolean> {
  for (const id of docs.opened) {
    if (io.isDirty(id) && (await resolveDirty(id, io)) === 'cancel') return false;
  }
  return true;
}

/** X da janela: a ordem fixada no começo (o da frente, à esquerda do mais perto ao primeiro, à direita do mais perto ao último). */
export function windowCloseOrder(docs: OpenDocuments): number[] {
  const at = docs.tabs.indexOf(docs.current);
  return [docs.current, ...docs.tabs.slice(0, at).reverse(), ...docs.tabs.slice(at + 1)];
}

/**
 * X da janela: fecha um por vez nessa ordem; o intocado fecha sem pergunta, o Save grava e fecha, o Don't Save fecha na hora; Cancel (ou save false)
 * para e os já fechados continuam fechados. true = fechou todos (a janela fecha).
 */
export async function closeWindowDocuments(docs: OpenDocuments, io: CloseIo): Promise<boolean> {
  for (const id of windowCloseOrder(docs)) {
    if (!(await closeOne(id, io))) return false;
  }
  return true;
}

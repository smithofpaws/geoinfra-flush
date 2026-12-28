// File > Page Setup, File > Print e File > File Info. Nenhum é passo de Desfazer: nada de `checkpoint` aqui. O OK do Page Setup e do File Info e o
// imprimir só marcam o asterisco (pelas dependências do App); a regra de cada janela e o que sai em cada folha são do core.

import { useRef, useState } from 'react';
import { printVideoPictures } from './printVideo';
import type { Doc } from '../core/document';
import { confirmFileInfo, fileInfoOf, openFileInfoDialog, type FileInfo, type FileInfoDialog } from '../core/fileInfo';
import { confirmPageSetup, openPageSetupDialog, pageSetupOf, paperOf, type PageSetup, type PageSetupDialog } from '../core/pageSetup';
import { printHtml, printPlan } from '../core/printLayout';

export interface PrintActionsDeps {
  /** O documento como o Save o grava (savedDocument()): as cenas, também com símbolo em edição. */
  doc(): Doc;
  /** O nome do documento (título da File Info e da impressão). */
  docName(): string;
  /** OK do Page Setup: setDoc(setPageSetup) + setFile(markChanged) só se mudou; nunca checkpoint. */
  applyPageSetup(s: PageSetup): void;
  /** OK da File Info: setDoc(setFileInfo) + setFile(markChanged) só se mudou; nunca checkpoint. */
  applyFileInfo(info: FileInfo): void;
  /** Imprimiu: setFile(markChanged). */
  printed(): void;
  tell(text: string): Promise<void>;
}

export interface PrintActions {
  pageSetup: PageSetupDialog | null;
  openPageSetup(): void;
  onPageSetupChange(d: PageSetupDialog): void;
  /** confirmPageSetup; aviso → tell e a janela fica com o texto como está. */
  pageSetupOk(): Promise<void>;
  pageSetupCancel(): void;
  /** printPlan + printHtml → window.host.print; imprimiu → deps.printed(); erro que não é Cancel → tell. */
  print(): Promise<void>;
  fileInfo: FileInfoDialog | null;
  /** O menu e o botão das Publish Settings (a mesma janela). */
  openFileInfo(): void;
  onFileInfoChange(d: FileInfoDialog): void;
  fileInfoOk(): void;
  fileInfoCancel(): void;
}

export function usePrintActions(deps: PrintActionsDeps): PrintActions {
  const [pageSetup, setPageSetupState] = useState<PageSetupDialog | null>(null);
  const [fileInfo, setFileInfoState] = useState<FileInfoDialog | null>(null);
  const latest = useRef(deps);
  latest.current = deps;
  // As janelas fecham por eventos de teclado que leem o estado de agora, não o da renderização que os registrou.
  const pageRef = useRef<PageSetupDialog | null>(null);
  const infoRef = useRef<FileInfoDialog | null>(null);
  const busy = useRef(false);

  const setPage = (d: PageSetupDialog | null) => {
    pageRef.current = d;
    setPageSetupState(d);
  };
  const setInfo = (d: FileInfoDialog | null) => {
    infoRef.current = d;
    setFileInfoState(d);
  };

  async function pageSetupOk(): Promise<void> {
    const d = pageRef.current;
    if (!d || busy.current) return;
    const r = confirmPageSetup(d, pageSetupOf(latest.current.doc()));
    if (!r.ok) {
      setPage(r.dialog);
      busy.current = true;
      try {
        await latest.current.tell(r.alert);
      } finally {
        busy.current = false;
      }
      return;
    }
    latest.current.applyPageSetup(r.setup);
    setPage(null);
  }

  async function print(): Promise<void> {
    if (busy.current) return;
    const api = window.host;
    if (!api) return;
    busy.current = true;
    try {
      const doc = latest.current.doc();
      const setup = pageSetupOf(doc);
      const pages = printPlan(doc, setup);
      const title = latest.current.docName();
      const video = await printVideoPictures(doc, pages);
      const result = await api.print({ html: printHtml(doc, pages, title, video), paper: paperOf(setup), pageCount: pages.length, title });
      if (result.printed) latest.current.printed();
      else if (result.message) await latest.current.tell(result.message);
    } finally {
      busy.current = false;
    }
  }

  return {
    pageSetup,
    openPageSetup: () => setPage(openPageSetupDialog(pageSetupOf(latest.current.doc()))),
    onPageSetupChange: setPage,
    pageSetupOk,
    pageSetupCancel: () => setPage(null),
    print,
    fileInfo,
    openFileInfo: () => setInfo(openFileInfoDialog(fileInfoOf(latest.current.doc()))),
    onFileInfoChange: setInfo,
    fileInfoOk: () => {
      const d = infoRef.current;
      if (!d) return;
      latest.current.applyFileInfo(confirmFileInfo(d));
      setInfo(null);
    },
    fileInfoCancel: () => setInfo(null),
  };
}

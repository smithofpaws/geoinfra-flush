// O corpo de um painel Library: o do principal, o de cada New library panel e o de cada Library externa. Era o fim do PropertiesPanel:
// a caixa do painel (PanelBody), os três menus (do painel, do item e do vazio da lista), o campo do nome que o Rename e o New Folder pedem, a lista de
// documentos do cabeçalho e o LibraryPanel. Nenhuma regra mora aqui: quem pode o quê vem de libraryCommands (core/library.ts) e o que cada comando faz
// é do App (symbolActions.ts, stageClipboardActions.ts e libraryPanelsActions.ts).
import { useContext, useEffect, useState } from 'react';
import { SoundPreviewContext } from '../soundActions';
import { pruneMenuEntries } from '../../core/menuPrune';
import { UnavailableContext } from '../unavailableContext';
import type { Doc } from '../../core/document';
import { libraryCommands, type LibraryColumn, type LibrarySort } from '../../core/library';
import type { DocumentMenuItem } from '../../core/openDocuments';
import type { PanelId } from '../../core/workspaceLayout';
import { LIBRARY_ALWAYS_ON, LIBRARY_EMPTY_MENU, LIBRARY_ITEM_MENU, LIBRARY_MENU_COMMANDS, LIBRARY_PANEL_MENU, libraryMenuPlaying, type MenuEntry } from '../menus';
import { LibraryPanel } from './LibraryPanel';
import { PanelBody } from './PanelBody';
import { PanelMenu } from './SidePanels';

export interface LibraryHostProps {
  panel: PanelId;
  /** A vista do documento que o painel mostra (a Library externa: o documento lido do arquivo). */
  doc: Doc;
  selected: readonly string[];
  sort: LibrarySort;
  search: string;
  /** Library externa: menus cinza (só abrir e fechar pastas), botões de baixo cinza, Delete nada, soltar nela nada. */
  readOnly?: boolean;
  /** O cabeçalho: o nome do mostrado, a lista dos documentos, o Pin e o New library panel; null na Library externa. */
  head: { name: string; list: readonly DocumentMenuItem[]; pinned: boolean; onPick: (id: number) => void; onTogglePin: () => void; onNewPanel: () => void } | null;
  onSelect: (ids: readonly string[]) => void;
  onSort: (column: LibraryColumn) => void;
  onSearch: (text: string) => void;
  onRename: (id: string, name: string) => void;
  onDelete: (ids: readonly string[]) => void;
  /** New Folder: devolve o id da pasta nova, para abrir o campo do nome dela. */
  onNewFolder: () => string | null;
  onProperties: (ids: readonly string[]) => void;
  onDuplicate: (id: string) => void;
  onMoveTo: (ids: readonly string[]) => void;
  onToggleFolder: (id: string) => void;
  onSetFoldersExpanded: (ids: readonly string[] | 'all', expanded: boolean) => void;
  onMove: (ids: readonly string[], target: string | null) => void;
  onEdit: (id: string) => void;
  onNewSymbol: () => void;
  /** New Font...: a janela Font Symbol Properties. */
  onNewFont: () => void;
  /** Cut, Copy e Paste: 'paste' é o do menu (com instância no palco), 'pasteItems' o Ctrl+V na lista. */
  onClipboard: (command: 'cut' | 'copy' | 'paste' | 'pasteItems') => void;
  onSelectUnused: () => void;
  onDropOnPanel: (ids: readonly string[], targetPanel: string, folder: string | null) => void;
  /** Soltar sobre a vista do palco: os ids do arraste, o item agarrado e o ponto da janela. */
  onDropOnStage: (ids: readonly string[], grabbed: string, clientX: number, clientY: number) => void;
}

export function LibraryPanelHost(props: LibraryHostProps) {
  const { doc, selected } = props;
  // O item Rename do menu e a pasta recém-criada pedem ao painel que abra o campo do nome (o duplo clique no nome faz o mesmo).
  const [renameRequest, setRenameRequest] = useState({ id: '', seq: 0 });
  // Os menus do botão direito (item e vazio) e a lista dos documentos: onde abrem.
  const [itemMenu, setItemMenu] = useState<{ x: number; y: number } | null>(null);
  const [emptyMenu, setEmptyMenu] = useState<{ x: number; y: number } | null>(null);
  const [docMenu, setDocMenu] = useState<{ x: number; y: number } | null>(null);
  const unavailable = useContext(UnavailableContext);
  const commands = libraryCommands(doc, selected, { readOnly: props.readOnly });
  // O preview toca o item que o painel mostra (o último selecionado); outro item no lugar dele para o som.
  const sounds = useContext(SoundPreviewContext);
  const shownId = selected.at(-1) ?? null;
  const shownSound = doc.media?.find((m) => m.id === shownId && m.kind === 'sound');
  const soundPlaying = sounds.playing?.panel === props.panel && sounds.playing.itemId === shownId;
  const toggleSound = () => {
    if (shownSound?.kind === 'sound') sounds.toggle(props.panel, shownSound);
  };
  useEffect(() => sounds.shown(props.panel, shownSound?.id ?? null), [shownSound?.id]);
  useEffect(() => () => sounds.shown(props.panel, null), []);
  /**
   * O menu com cada item que age numa seleção habilitado só quando libraryCommands o habilita. Na Library externa tudo o que não é expandir, recolher, Help,
   * Close e Close Group fica cinza (external-item, external-panel-menu).
   */
  const withEnabled = (entries: readonly MenuEntry[]): MenuEntry[] =>
    // Sem os itens que a interface esconde (Component Definition..., Convert to Compiled Clip, Export SWC File...).
    libraryMenuPlaying(pruneMenuEntries(entries, unavailable.menuItems), soundPlaying).map((e) => {
      if (e === 'separator') return e;
      const command = LIBRARY_MENU_COMMANDS[e.label];
      if (props.readOnly) return command && commands.has(command) ? e : LIBRARY_ALWAYS_ON.includes(e.label) ? e : { ...e, disabled: true as const };
      return command && !commands.has(command) ? { ...e, disabled: true as const } : e;
    });
  /** Os itens dos menus da Library: agem nos selecionados; sem nenhum selecionado os que agem nele não fazem nada. */
  const pick = (label: string) => {
    const last = selected.at(-1);
    if (label === 'New Symbol...') return props.onNewSymbol();
    if (label === 'New Font...') return props.onNewFont();
    switch (LIBRARY_MENU_COMMANDS[label]) {
      case 'newFolder': {
        const id = props.onNewFolder();
        if (id) setRenameRequest((r) => ({ id, seq: r.seq + 1 }));
        break;
      }
      case 'rename':
        if (last) setRenameRequest((r) => ({ id: last, seq: r.seq + 1 }));
        break;
      case 'delete':
        if (selected.length) props.onDelete(selected);
        break;
      case 'duplicate':
        if (last && selected.length === 1) props.onDuplicate(last);
        break;
      case 'moveTo':
        if (selected.length) props.onMoveTo(selected);
        break;
      case 'properties':
        if (selected.length) props.onProperties(selected);
        break;
      case 'expandFolder':
        props.onSetFoldersExpanded(selected, true);
        break;
      case 'collapseFolder':
        props.onSetFoldersExpanded(selected, false);
        break;
      case 'expandAll':
        props.onSetFoldersExpanded('all', true);
        break;
      case 'collapseAll':
        props.onSetFoldersExpanded('all', false);
        break;
      // Edit: a edição isolada do símbolo (a mesma do duplo clique no ícone).
      case 'edit':
        if (last) props.onEdit(last);
        break;
      case 'cut':
        props.onClipboard('cut');
        break;
      case 'copy':
        props.onClipboard('copy');
        break;
      case 'paste':
        props.onClipboard('paste');
        break;
      case 'selectUnused':
        props.onSelectUnused();
        break;
      case 'play':
        toggleSound();
        break;
    }
  };
  const menu = { entries: withEnabled(LIBRARY_PANEL_MENU), onPick: pick };
  const head = props.head;
  return (
    <PanelBody panel={props.panel} menu={menu}>
      <LibraryPanel
        panel={props.panel}
        head={
          head && {
            name: head.name,
            pinned: head.pinned,
            onOpenList: setDocMenu,
            onTogglePin: head.onTogglePin,
            onNewPanel: head.onNewPanel,
          }
        }
        readOnly={props.readOnly}
        docName={head?.name ?? ''}
        doc={doc}
        selected={selected}
        sort={props.sort}
        search={props.search}
        onSelect={props.onSelect}
        onSort={props.onSort}
        onSearch={props.onSearch}
        onRename={props.onRename}
        onDelete={props.onDelete}
        onNewFolder={() => pick('New Folder')}
        onProperties={() => pick('Properties...')}
        onToggleFolder={props.onToggleFolder}
        onMove={props.onMove}
        onContextMenu={setItemMenu}
        onEmptyContextMenu={setEmptyMenu}
        onClipboardKey={props.onClipboard}
        onDropOnPanel={props.onDropOnPanel}
        renameRequest={renameRequest}
        onDropOnStage={props.onDropOnStage}
        onEdit={props.onEdit}
        onOpenMedia={(id) => props.onProperties([id])}
        onNewSymbol={() => pick('New Symbol...')}
        soundPlaying={soundPlaying}
        onToggleSound={toggleSound}
      />
      {itemMenu && (
        <PanelMenu
          entries={withEnabled(LIBRARY_ITEM_MENU)}
          at={itemMenu}
          onPick={(label) => {
            setItemMenu(null);
            pick(label);
          }}
          onClose={() => setItemMenu(null)}
        />
      )}
      {emptyMenu && (
        <PanelMenu
          entries={withEnabled(LIBRARY_EMPTY_MENU)}
          at={emptyMenu}
          onPick={(label) => {
            setEmptyMenu(null);
            pick(label);
          }}
          onClose={() => setEmptyMenu(null)}
        />
      )}
      {docMenu && head && (
        <PanelMenu
          entries={head.list.map((d) => ({ label: d.label }))}
          // Pela posição, não pelo rótulo: duas abas podem ter o mesmo nome de arquivo (de pastas diferentes).
          checkedIndex={head.list.findIndex((d) => d.checked)}
          at={docMenu}
          onPick={(_label, index) => {
            setDocMenu(null);
            const item = head.list[index];
            if (item) head.onPick(item.id);
          }}
          onClose={() => setDocMenu(null)}
        />
      )}
    </PanelBody>
  );
}

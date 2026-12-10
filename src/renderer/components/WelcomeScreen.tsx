// A tela inicial: o que o Flush mostra na área do documento sem documento aberto, no modelo da Welcome Screen do original (650 x 500 fixos).
// Só desenha: a lista de recentes, os itens do Create New e do Create from Template, o estado do Don't show again e o que cada clique faz vêm por props
// (regras em core/welcome.ts). Os ícones são desenhos próprios. Marcas para o e2e: data-welcome.
import type { ReactNode } from 'react';
import type { NewDocumentType, NewDocumentTypeId } from '../../core/newDocument';
import type { WelcomeRecentItem, WelcomeTemplateItem } from '../../core/welcome';
import { WELCOME_HEADER_URL } from '../icons';
import { WELCOME_HEADER_FILE } from '../../core/appIcon';
import { APP_NAME } from '../../core/packaging';

export interface WelcomeScreenProps {
  recent: readonly WelcomeRecentItem[];
  createNew: readonly NewDocumentType[];
  templates: readonly WelcomeTemplateItem[];
  dontShowAgain: boolean;
  onOpenRecent(path: string): void;
  /** "Open..." = File > Open. */
  onOpen(): void;
  /** Só os habilitados chamam. */
  onCreate(id: NewDocumentTypeId): void;
  onTemplate(category: string): void;
  /** Getting Started abre a Help (F1); New Features, a página das novidades. */
  onGettingStarted(): void;
  onNewFeatures(): void;
  onDontShowAgain(checked: boolean): void;
}

type IconKind = 'fla' | 'folder' | 'template' | 'extend' | 'page';

/** Ícones de 16 px, desenho próprio: documento com a marca do tipo, pasta, página. As cores vêm dos tokens. */
function WelcomeIcon({ kind }: { kind: IconKind }): ReactNode {
  const sheet = 'M3 1h7l3 3v11H3z';
  switch (kind) {
    case 'folder':
      return (
        <svg className="welcome-icon" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M1 3h5l1.5 1.5H15V13H1z" style={{ fill: 'var(--welcome-icon-folder)' }} />
        </svg>
      );
    case 'extend':
      return (
        <svg className="welcome-icon" viewBox="0 0 16 16" aria-hidden="true">
          {/* O furo é furo de verdade (retângulo arredondado menos o círculo), não um círculo pintado com a cor do fundo. */}
          <path
            d="M3 4h10a1.5 1.5 0 0 1 1.5 1.5v6A1.5 1.5 0 0 1 13 13H3a1.5 1.5 0 0 1-1.5-1.5v-6A1.5 1.5 0 0 1 3 4zM8 6a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5z"
            fillRule="evenodd"
            style={{ fill: 'var(--welcome-icon-extend)' }}
          />
        </svg>
      );
    case 'page':
      return (
        <svg className="welcome-icon" viewBox="0 0 16 16" aria-hidden="true">
          <path d={sheet} style={{ fill: 'var(--welcome-icon-page)', stroke: 'var(--welcome-icon-line)' }} />
        </svg>
      );
    default:
      // 'fla' e 'template': a folha verde da paleta do ícone.
      return (
        <svg className="welcome-icon" viewBox="0 0 16 16" aria-hidden="true">
          <path d={sheet} style={{ fill: 'var(--welcome-icon-fla)' }} />
          <path d="M6 12V6.5h3M6 9h2.5" style={{ stroke: 'var(--welcome-icon-fla-mark)', fill: 'none' }} />
        </svg>
      );
  }
}

interface ItemProps {
  icon: IconKind;
  label: string;
  disabled?: boolean;
  onClick?: () => void;
  marks: Record<string, string>;
  title?: string;
}

/** Um item da coluna: a barra clara com borda aparece sob o mouse (CSS). Desabilitado fica cinza e o clique não faz nada. */
function Item({ icon, label, disabled, onClick, marks, title }: ItemProps): ReactNode {
  return (
    <div
      className={`welcome-item${disabled ? ' disabled' : ''}`}
      role="button"
      tabIndex={-1}
      title={title}
      aria-disabled={disabled ? 'true' : undefined}
      onClick={disabled ? undefined : onClick}
      {...marks}
    >
      <WelcomeIcon kind={icon} />
      <span className="welcome-item-label">{label}</span>
    </div>
  );
}

export function WelcomeScreen(props: WelcomeScreenProps): ReactNode {
  const { recent, createNew, templates, dontShowAgain } = props;
  const link = (id: string, label: string, onClick: () => void) => (
    <div key={id} className="welcome-link" role="button" tabIndex={-1} data-welcome={id} onClick={onClick}>
      <WelcomeIcon kind="page" />
      <span className="welcome-link-label">{label}</span>
    </div>
  );
  return (
    <div className="welcome-screen" data-welcome="screen">
      <div className="welcome-header">
        {/* O fundo é a cópia do ícone (tile, paisagem e redemoinho); o nome fica por cima, à direita do redemoinho. */}
        <img className="welcome-header-bg" src={WELCOME_HEADER_URL} width={650} height={104} alt="" aria-hidden="true" draggable={false} data-header={WELCOME_HEADER_FILE} />
        <span className="welcome-brand">{APP_NAME}</span>
      </div>
      <div className="welcome-columns">
        <div className="welcome-column">
          <h2 className="welcome-heading">Open a Recent Item</h2>
          {recent.map((r) => (
            <Item key={r.path} icon="fla" label={r.label} title={r.path} marks={{ 'data-welcome': 'recent', 'data-path': r.path }} onClick={() => props.onOpenRecent(r.path)} />
          ))}
          <Item icon="folder" label="Open..." marks={{ 'data-welcome': 'open' }} onClick={props.onOpen} />
        </div>
        <div className="welcome-column">
          <h2 className="welcome-heading">Create New</h2>
          {createNew.map((t) => (
            <Item key={t.id} icon="fla" label={t.label} marks={{ 'data-welcome': 'create', 'data-id': t.id }} onClick={() => props.onCreate(t.id)} />
          ))}
        </div>
        <div className="welcome-column">
          <h2 className="welcome-heading">Create from Template</h2>
          {templates.map((t) =>
            t.kind === 'category' ? (
              <Item key={t.category} icon="template" label={t.category} marks={{ 'data-welcome': 'template', 'data-category': t.category }} onClick={() => props.onTemplate(t.category)} />
            ) : (
              <Item key="more" icon="folder" label="More..." marks={{ 'data-welcome': 'template-more' }} disabled />
            ),
          )}
          <h2 className="welcome-heading welcome-extend">Extend</h2>
          <Item icon="extend" label="Extensions" disabled marks={{ 'data-welcome': 'extend' }} />
        </div>
      </div>
      <div className="welcome-footer">
        <div className="welcome-links">
          {link('getting-started', 'Getting Started', props.onGettingStarted)}
          {link('new-features', 'New Features', props.onNewFeatures)}
        </div>
        <div className="welcome-banner" aria-hidden="true" />
      </div>
      <div
        className="welcome-dont-show"
        role="checkbox"
        aria-checked={dontShowAgain}
        tabIndex={-1}
        data-welcome="dont-show"
        onClick={() => props.onDontShowAgain(!dontShowAgain)}
      >
        <span className={`welcome-check${dontShowAgain ? ' on' : ''}`} />
        <span>Don't show again</span>
      </div>
    </div>
  );
}

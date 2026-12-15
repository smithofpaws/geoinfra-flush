import { useEffect, useMemo, useRef } from 'react';
import type { ReactNode } from 'react';
import { filterHelp, HELP_NOT_AVAILABLE, type HelpPage, type HelpSection } from '../../core/help';
import { Icon } from '../icons';

interface Props {
  page: HelpPage;
  query: string;
  /** A âncora da seção para onde a janela rola ao abrir (Help do menu de um painel); null = o topo. */
  anchor: string | null;
  /** Muda a cada pedido de abrir (F1 de novo, busca, Help de painel): a janela aberta rola de novo. */
  nonce: number;
  /** Quem ficou na frente por último (Help ou New Features, que abrem na mesma posição). */
  front: boolean;
  onClose: () => void;
  onShowAll: () => void;
}

/**
 * Help > Flush Help (F1). Janela não modal desenhada dentro do Flush (nada vem de endereço nenhum): só a página e o resultado do filtro que o core entrega.
 * Esc não fecha (é do palco e da Pen); o X do título e o botão Close fecham.
 */
export function HelpWindow({ page, query, anchor, nonce, front, onClose, onShowAll }: Props): ReactNode {
  const result = useMemo(() => filterHelp(page, query), [page, query]);
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = body.current;
    if (!el) return;
    const target = anchor === null ? null : el.querySelector<HTMLElement>(`[data-help-section="${anchor}"]`);
    if (target) el.scrollTop = target.offsetTop;
    else el.scrollTop = 0;
  }, [nonce, anchor]);
  const goTo = (id: string) => {
    const el = body.current;
    const target = el?.querySelector<HTMLElement>(`[data-help-section="${id}"]`);
    if (el && target) el.scrollTop = target.offsetTop;
  };
  const keys = (list: readonly string[]) => list.join(', ');
  const renderSection = (s: HelpSection) => (
    <section key={s.id} className="help-section" data-help-section={s.id} data-available={s.available ? undefined : 'false'}>
      <h3 className="help-section-title">
        {s.title}
        {!s.available && <span className="help-off"> ({HELP_NOT_AVAILABLE})</span>}
      </h3>
      {s.opener !== undefined && (
        <p className="help-opener">
          {s.opener === null ? 'No menu command opens this panel.' : `Opened by ${s.opener.path}${s.opener.shortcuts.length > 0 ? ` (${keys(s.opener.shortcuts)})` : ''}.`}
        </p>
      )}
      <table className="help-table">
        <tbody>
          {s.rows.map((r) => (
            <tr key={r.key} data-help-row={r.key} data-kind={r.kind} className={r.available ? undefined : 'help-unavailable'}>
              <td className="help-name" style={{ paddingLeft: 6 + r.depth * 16 }}>
                {r.label}
                {!r.available && <span className="help-off"> ({HELP_NOT_AVAILABLE})</span>}
              </td>
              <td className="help-keys">{keys(r.shortcuts)}</td>
              <td className="help-desc">{r.description ?? ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
  return (
    <div
      className="help-window"
      role="dialog"
      aria-label={page.title}
      data-dialog="help"
      data-front={front ? 'true' : 'false'}
      data-help-query={result.query}
      data-help-matches={String(result.matches)}
      data-help-anchor={anchor ?? undefined}
    >
      <div className="help-window-title">
        <span>{page.title}</span>
        <button className="help-close" title="Close" aria-label="Close" data-answer="close" onClick={onClose}>{Icon.close}</button>
      </div>
      <div className="help-window-body" ref={body}>
        <p className="help-intro">{page.intro}</p>
        {result.query !== '' && (
          <p className="help-results">
            <span>Results for "{result.query}"</span>
            <button className="modal-button" data-answer="show-all" onClick={onShowAll}>Show All</button>
          </p>
        )}
        {result.message !== null && <p className="help-message">{result.message}</p>}
        {result.query === '' && (
          <nav className="help-index" aria-label="Sections">
            {page.sections.map((s) => (
              <button key={s.id} className="help-index-item" data-help-goto={s.id} onClick={() => goTo(s.id)}>{s.title}</button>
            ))}
          </nav>
        )}
        {result.sections.map(renderSection)}
      </div>
      <div className="help-window-footer">
        <button className="modal-button default" data-answer="close" onClick={onClose}>Close</button>
      </div>
    </div>
  );
}

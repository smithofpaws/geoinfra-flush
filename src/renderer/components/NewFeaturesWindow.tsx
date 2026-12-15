import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import type { NewFeaturesPage } from '../../core/newFeatures';
import { Icon } from '../icons';

interface Props {
  page: NewFeaturesPage;
  /** Muda a cada pedido de abrir: a janela aberta volta ao topo. */
  nonce: number;
  /** Fica na frente da Help quando as duas estão abertas (as duas abrem na mesma posição). */
  front: boolean;
  onClose: () => void;
}

/**
 * A página New Features (link da tela inicial). Janela não modal desenhada dentro do Flush, com o jeito da Help: as novidades da versão em cima e
 * o que só o Flush tem embaixo. Sem endereço nem rede. Esc não fecha (é do palco); o X do título e o botão Close fecham.
 */
export function NewFeaturesWindow({ page, nonce, front, onClose }: Props): ReactNode {
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (body.current) body.current.scrollTop = 0;
  }, [nonce]);
  const goTo = (id: 'release' | 'flush-only') => {
    const el = body.current;
    const target = el?.querySelector<HTMLElement>(`[data-nf-section="${id}"]`);
    if (el && target) el.scrollTop = target.offsetTop;
  };
  return (
    <div
      className="help-window"
      role="dialog"
      aria-label={page.title}
      data-dialog="new-features"
      data-version={page.version}
      data-nonce={String(nonce)}
      data-front={front ? 'true' : 'false'}
    >
      <div className="help-window-title">
        <span data-nf-title>{page.title}</span>
        <button className="help-close" title="Close" aria-label="Close" data-answer="close" onClick={onClose}>{Icon.close}</button>
      </div>
      <div className="help-window-body" ref={body}>
        <nav className="help-index" aria-label="Sections">
          <button className="help-index-item" data-nf-goto="release" onClick={() => goTo('release')}>{page.release.heading}</button>
          <button className="help-index-item" data-nf-goto="flush-only" onClick={() => goTo('flush-only')}>{page.flushOnly.heading}</button>
        </nav>
        <section className="help-section" data-nf-section="release">
          <h3 className="help-section-title">{page.release.heading}</h3>
          {page.release.message !== null && <p className="help-message">{page.release.message}</p>}
          <ul className="nf-list">
            {page.release.notes.map((text, i) => (
              <li key={i} data-nf-note={i}>{text}</li>
            ))}
          </ul>
        </section>
        <section className="help-section" data-nf-section="flush-only">
          <h3 className="help-section-title">{page.flushOnly.heading}</h3>
          <ul className="nf-list">
            {page.flushOnly.items.map((item) => (
              <li key={item.id} data-nf-item={item.id}>
                <strong>{item.title}</strong> {item.text}
              </li>
            ))}
          </ul>
        </section>
      </div>
      <div className="help-window-footer">
        <button className="modal-button default" data-answer="close" onClick={onClose}>Close</button>
      </div>
    </div>
  );
}

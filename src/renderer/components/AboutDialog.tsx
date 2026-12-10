import { useEffect } from 'react';
import type { ReactNode } from 'react';
import { aboutLines } from '../../core/about';
import { BrandLogo } from '../icons';

/** Help > About Flush: o logo, o nome, a versão do package.json, o copyright do titular e a licença, com OK. Enter, Esc e OK fecham. */
export function AboutDialog({ version, holder, onClose }: { version: string; holder: string; onClose: () => void }): ReactNode {
  const lines = aboutLines(version, holder);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' && e.key !== 'Escape') return;
      e.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop">
      <div className="modal about-modal" role="dialog" aria-modal="true" data-dialog="about">
        <BrandLogo size={64} />
        <p className="modal-title">{lines.title}</p>
        <p className="modal-text about-name">{lines.name}</p>
        <p className="modal-text about-version">{lines.version}</p>
        <p className="modal-text about-copyright">{lines.copyright}</p>
        <p className="modal-text about-license">{lines.license}</p>
        <div className="modal-buttons">
          <button className="modal-button default" data-answer="ok" onClick={onClose}>OK</button>
        </div>
      </div>
    </div>
  );
}

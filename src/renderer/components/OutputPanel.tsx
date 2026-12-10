import { useEffect, useRef } from 'react';
import { PanelBody } from './PanelBody';

export interface OutputPanelProps {
  /** As linhas do Output, a mais nova no fim (core/output.ts guarda as últimas). */
  lines: readonly string[];
}

/**
 * O conteúdo do painel Output: as linhas do que a importação do SVG não leu (ou não conseguiu ler), com o texto selecionável (o Ctrl+C do sistema copia) e a rolagem
 * no fim quando chega linha. Só desenha: o estado é do App (appendOutput de core/output.ts), e o menu do painel continua o de hoje (Help, Close, Close Group).
 */
export function OutputPanel({ lines }: OutputPanelProps) {
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = body.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines]);
  return (
    <PanelBody panel="output" bare>
      <div className="output-panel" data-output-lines={lines.length} ref={body}>
        {lines.map((line, i) => (
          <div key={i} className="output-line">
            {line}
          </div>
        ))}
      </div>
    </PanelBody>
  );
}

// A camada opaca que cobre a área do documento (abas, Edit Bar, réguas e palco) quando não há documento: vazia, ou com a tela inicial.
// O StageArea continua montado por baixo (as vistas e o centro do palco não mudam); aqui só se desenha por cima. Sem rolagem: a tela de 650 x 500 é cortada
// pelas bordas da área numa janela pequena.
import type { ReactNode } from 'react';
import { WelcomeScreen, type WelcomeScreenProps } from './WelcomeScreen';

export interface NoDocumentAreaProps {
  screen: 'welcome' | 'empty';
  welcome: WelcomeScreenProps;
}

export function NoDocumentArea({ screen, welcome }: NoDocumentAreaProps): ReactNode {
  return <div className="no-document-area" data-screen={screen}>{screen === 'welcome' && <WelcomeScreen {...welcome} />}</div>;
}

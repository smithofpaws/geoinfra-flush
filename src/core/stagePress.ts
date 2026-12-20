// Quem fica com o gesto do mouse sobre a vista: a ferramenta ou a rolagem do botão do meio.
// O navegador não manda pointerdown/pointerup para botões em acorde (o segundo botão chega como pointermove
// com `buttons` mudado), então a regra decide pelo estado e pelo `buttons`, nunca por `button` num movimento.

const BUTTON_MIDDLE = 1;
const BUTTONS_LEFT = 1;
const BUTTONS_MIDDLE = 4;

/** 'pan' = o botão do meio rola a vista; 'spent' = o gesto acabou e ainda há botão apertado: nada age até todos soltarem. */
export type StagePressState = 'idle' | 'pan' | 'spent';

export type StagePressInput =
  /** `inView`: na área da vista, fora das barras de rolagem. `busy`: uma ferramenta tem um gesto em curso com o botão apertado. */
  | { readonly kind: 'down'; readonly button: number; readonly inView: boolean; readonly busy: boolean }
  | { readonly kind: 'move'; readonly buttons: number; readonly busy: boolean }
  | { readonly kind: 'up'; readonly button: number }
  /** pointercancel, ou a janela perdeu o foco. */
  | { readonly kind: 'cancel' };

/**
 * 'pass' = segue para a ferramenta; 'ignore' = ninguém trata; 'panStart' | 'panMove' | 'panEnd' = o gesto da vista;
 * 'toolEnd' = o botão da ferramenta soltou com outro ainda apertado: o gesto dela termina neste ponto.
 */
export type StagePressAct = 'pass' | 'ignore' | 'panStart' | 'panMove' | 'panEnd' | 'toolEnd';

export function stagePressStep(state: StagePressState, input: StagePressInput): { readonly state: StagePressState; readonly act: StagePressAct } {
  const to = (s: StagePressState, act: StagePressAct) => ({ state: s, act });
  switch (input.kind) {
    case 'down':
      // Um pointerdown prova que não havia outro botão apertado: vale também depois de 'spent'.
      if (state === 'pan') return to('pan', 'ignore');
      if (input.button !== BUTTON_MIDDLE) return to('idle', 'pass');
      return input.inView && !input.busy ? to('pan', 'panStart') : to('idle', 'ignore');
    case 'move':
      if (state === 'pan') {
        if (input.buttons & BUTTONS_MIDDLE) return to('pan', 'panMove');
        return to(input.buttons === 0 ? 'idle' : 'spent', 'panEnd');
      }
      if (state === 'spent') return input.buttons === 0 ? to('idle', 'pass') : to('spent', 'ignore');
      // Movimento com `buttons === 0` no meio de um gesto válido é normal (eventos sintéticos): não encerra.
      if (input.busy && input.buttons !== 0 && !(input.buttons & BUTTONS_LEFT)) return to('spent', 'toolEnd');
      return to('idle', 'pass');
    case 'up':
      if (state === 'pan') return to('idle', 'panEnd');
      if (state === 'spent') return to('idle', 'ignore');
      return input.button === BUTTON_MIDDLE ? to('idle', 'ignore') : to('idle', 'pass');
    case 'cancel':
      return state === 'pan' ? to('idle', 'panEnd') : to('idle', 'pass');
  }
}

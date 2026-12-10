// Os pixels dos bitmaps do documento no renderer. O estado e a decodificação vivem em bitmapStore.ts (sem React, a página do Export HTML Canvas o leva); aqui fica só o hook que
// faz a interface redesenhar quando uma mídia termina de decodificar, e tudo o mais é reexportado (nenhum import de fora mudou).
import { useSyncExternalStore } from 'react';
import { bitmapTick, onBitmapsDecoded } from './bitmapStore';

export * from './bitmapStore';

/** O contador que sobe quando uma mídia termina de decodificar: quem desenha o põe nas dependências do efeito. */
export function useBitmapTick(): number {
  return useSyncExternalStore(onBitmapsDecoded, bitmapTick);
}

// O que a interface esconde quando "Hide features unavailable" vale. O App dá o valor (unavailableOf(hideUnavailableOf(prefs))); os painéis consultam.
// Sem Provider (testes, painéis soltos) vale NOTHING_UNAVAILABLE: a interface de hoje. Precedente: UiThemeContext (themeActions.ts).
import { createContext } from 'react';
import { NOTHING_UNAVAILABLE, type Unavailable } from '../core/unavailable';

export const UnavailableContext = createContext<Unavailable>(NOTHING_UNAVAILABLE);

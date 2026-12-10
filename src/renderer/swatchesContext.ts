// A lista do Swatches do documento para quem a mostra sem receber prop por todas as janelas (o seletor das caixas).
import { createContext } from 'react';
import { FACTORY_SWATCHES, type SwatchList } from '../core/swatches';

export const SwatchesContext = createContext<SwatchList>(FACTORY_SWATCHES);

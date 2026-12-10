/// <reference types="vite/client" />

import type { HostApi } from '../main/api';

declare global {
  /** A versão do package.json (vite.config.ts `define`), mostrada no About Flush. */
  const __APP_VERSION__: string;
  /** O author do package.json (vite.config.ts `define`), o titular mostrado no About Flush. */
  const __APP_AUTHOR__: string;

  interface Window {
    /** Ponte com o processo principal (src/main/preload.ts). */
    host: HostApi;
  }
}

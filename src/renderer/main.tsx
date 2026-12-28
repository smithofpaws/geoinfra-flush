import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { installPhotoFilter } from './bitmapStore';
import { installDrawCacheProbe } from './drawCacheProbe';
import { installVideoProbe } from './videoProbe';
import { installExportProbe } from './exportProbe';
import { installFrameCacheProbe } from './frameCacheProbe';
import { installPrefetchListeners } from './framePrefetch';
import { installLayoutProbe } from './layoutProbe';
import { filterPhotoInWorker } from './photoWorkerClient';
import { installStagePaintProbe } from './stagePaintProbe';
import { installUndoCeilingProbe } from './undoCeilingProbe';
import { parseLaunchArgument } from '../core/welcome';
import { applyUiTheme } from './themeActions';
import './styles.css';

installLayoutProbe();
installDrawCacheProbe();
installVideoProbe();
installUndoCeilingProbe();
installStagePaintProbe();
installFrameCacheProbe();
installExportProbe();
installPrefetchListeners();
installPhotoFilter(filterPhotoInWorker);
// A página nasce no tema da janela (o main o pôs no argumento), antes do primeiro quadro: sem piscar o Dark numa partida em Light.
applyUiTheme(parseLaunchArgument(window.host?.launchArgument ? [window.host.launchArgument] : []).theme ?? 'dark');

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

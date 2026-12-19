import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { browserAdapters, debugRequested } from './adapters';
import { createMapViewFactory } from './adapters/map-view';
import { App } from './App';
import { DriveEngine } from './engine';
import './styles.css';

const root = document.getElementById('root');
if (root) {
  const adapters = browserAdapters();
  const engine = new DriveEngine(adapters);
  const maps = createMapViewFactory(adapters.stage);
  void engine.init({ debugParam: debugRequested() });
  createRoot(root).render(
    <StrictMode>
      <App engine={engine} maps={maps} />
    </StrictMode>,
  );
  import.meta.hot?.dispose(() => engine.destroy());
}

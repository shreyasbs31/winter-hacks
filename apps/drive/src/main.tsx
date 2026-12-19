import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { browserAdapters, debugRequested } from './adapters';
import { App } from './App';
import { DriveEngine } from './engine';
import './styles.css';

const root = document.getElementById('root');
if (root) {
  const engine = new DriveEngine(browserAdapters());
  void engine.init({ debugParam: debugRequested() });
  createRoot(root).render(
    <StrictMode>
      <App engine={engine} />
    </StrictMode>,
  );
  import.meta.hot?.dispose(() => engine.destroy());
}

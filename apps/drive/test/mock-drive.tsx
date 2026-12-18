import { createRoot } from 'react-dom/client';
import { App } from '../src/App';
import { browserAdapters, debugRequested } from '../src/adapters';
import { DriveEngine } from '../src/engine';
import { mockLevelOf } from './mock-severity';
import '../src/styles.css';

const root = document.getElementById('root');
const adapters = browserAdapters();
if (import.meta.env.DEV && root && adapters.stage.stage === 'local') {
  const engine = new DriveEngine(adapters, { levelOf: mockLevelOf });
  void engine.init({ debugParam: debugRequested() });
  createRoot(root).render(<App engine={engine} />);
  import.meta.hot?.dispose(() => engine.destroy());
}

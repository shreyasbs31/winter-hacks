import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { browserAdapters } from './adapters';
import { App } from './App';
import { ConsoleSession } from './session/console-session';
import './styles.css';

const root = document.getElementById('root');
if (root) {
  const adapters = browserAdapters();
  const session = new ConsoleSession(adapters);
  const queryClient = new QueryClient();
  createRoot(root).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <App adapters={adapters} session={session} />
      </QueryClientProvider>
    </StrictMode>,
  );
}

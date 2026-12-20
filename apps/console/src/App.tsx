import { useEffect, useState } from 'react';
import type { ConsoleAdapters } from './adapters';
import { IncidentsPage } from './pages/incidents';
import { LiveMapPage } from './pages/live-map';
import { MetricsPage } from './pages/metrics';
import { SignInPage } from './pages/sign-in';
import { SimulatorPage } from './pages/simulator';
import type { ConsoleSession } from './session/console-session';
import { useConsole } from './session/use-console';

type Page = 'map' | 'incidents' | 'metrics' | 'simulator';

function readPage(simulation: boolean): Page {
  const hash = window.location.hash.replace(/^#\/?/, '');
  if (hash === 'incidents' || hash === 'metrics') return hash;
  if (hash === 'simulator' && simulation) return 'simulator';
  return 'map';
}

export function App({
  adapters,
  session,
}: {
  readonly adapters: ConsoleAdapters;
  readonly session: ConsoleSession;
}) {
  const state = useConsole(session);
  const simulation = adapters.stage.simulation;
  const [page, setPage] = useState<Page>(() =>
    typeof window === 'undefined' ? 'map' : readPage(simulation),
  );
  const [booting, setBooting] = useState(true);

  useEffect(() => {
    void session.restore().finally(() => setBooting(false));
  }, [session]);

  useEffect(() => {
    const onHash = () => setPage(readPage(simulation));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [simulation]);

  function go(next: Page) {
    window.location.hash = `#/${next}`;
    setPage(next);
  }

  if (booting) {
    return (
      <main className="sign-in">
        <p>Loading console…</p>
      </main>
    );
  }

  if (!state.session) {
    return (
      <SignInPage
        auth={adapters.auth}
        brokerAvailable={Boolean(adapters.stage.brokerUrl)}
        onSignedIn={(next) => {
          void session.enter(next);
        }}
      />
    );
  }

  return (
    <div className="shell">
      <header className="top">
        <strong>KOHRA Console</strong>
        <span className="muted">{state.session.email}</span>
        <nav>
          <button
            type="button"
            className={page === 'map' ? 'active' : ''}
            onClick={() => go('map')}
          >
            Map
          </button>
          <button
            type="button"
            className={page === 'incidents' ? 'active' : ''}
            onClick={() => go('incidents')}
          >
            Incidents
          </button>
          <button
            type="button"
            className={page === 'metrics' ? 'active' : ''}
            onClick={() => go('metrics')}
          >
            Metrics
          </button>
          {simulation && (
            <button
              type="button"
              className={page === 'simulator' ? 'active' : ''}
              onClick={() => go('simulator')}
            >
              Simulator
            </button>
          )}
        </nav>
        <button type="button" className="secondary" onClick={() => void session.leave()}>
          Sign out
        </button>
      </header>
      {state.banner && (
        <p className="banner" role="status">
          {state.banner}
        </p>
      )}
      <div className="body">
        {page === 'map' && <LiveMapPage maps={adapters.maps} session={session} state={state} />}
        {page === 'incidents' && <IncidentsPage session={session} state={state} />}
        {page === 'metrics' && <MetricsPage http={adapters.http} state={state} />}
        {page === 'simulator' && simulation && <SimulatorPage session={session} state={state} />}
      </div>
      <footer className="foot">© OpenStreetMap contributors</footer>
    </div>
  );
}

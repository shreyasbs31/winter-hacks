import { useState } from 'react';
import { config } from '@kohra/core/contracts';
import type { ConsoleSession, ConsoleSnapshot } from '../session/console-session';

const SCENARIOS: readonly string[] = ['replay-nuh', 'city-red-lights', 'two-way-road'];

function isScenario(value: string): boolean {
  return SCENARIOS.includes(value);
}

export function SimulatorPage({
  session,
  state,
}: {
  readonly session: ConsoleSession;
  readonly state: ConsoleSnapshot;
}) {
  const [scenario, setScenario] = useState('replay-nuh');
  const [adoption, setAdoption] = useState<number>(config.sim.adoptionLevels[2] ?? 30);
  const [seed, setSeed] = useState(1);
  const admin = state.session?.admin === true;

  return (
    <section className="panel">
      <h2>Simulator</h2>
      {!admin && <p className="muted">Simulator controls need the admins group.</p>}
      <form
        className="sim-controls"
        onSubmit={(event) => {
          event.preventDefault();
          void session.sendSim('start', scenario, adoption, seed);
        }}
      >
        <label>
          Scenario
          <select
            value={scenario}
            onChange={(event) => {
              const value = event.target.value;
              if (isScenario(value)) setScenario(value);
            }}
            disabled={!admin}
          >
            {SCENARIOS.map((id) => (
              <option key={id} value={id}>
                {id}
              </option>
            ))}
          </select>
        </label>
        <label>
          Adoption %
          <select
            value={adoption}
            onChange={(event) => setAdoption(Number(event.target.value))}
            disabled={!admin}
          >
            {config.sim.adoptionLevels.map((level) => (
              <option key={level} value={level}>
                {level}
              </option>
            ))}
          </select>
        </label>
        <label>
          Seed
          <input
            type="number"
            value={seed}
            onChange={(event) => setSeed(Number(event.target.value))}
            disabled={!admin}
          />
        </label>
        <div className="row">
          <button type="submit" disabled={!admin}>
            Start scenario
          </button>
          <button
            type="button"
            disabled={!admin}
            onClick={() => void session.sendSim('stop', scenario, adoption, seed)}
          >
            Stop
          </button>
          <button
            type="button"
            disabled={!admin}
            onClick={() => void session.sendSim('reset', scenario, adoption, seed)}
          >
            Reset
          </button>
        </div>
      </form>
      <h3>Results</h3>
      <p className="badge">simulation estimate</p>
      {state.estimates.length === 0 ? (
        <p className="muted">No live frames yet. Start a scenario to populate this table.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Run</th>
              <th>KOHRA</th>
              <th>Vehicles</th>
              <th>Driving</th>
              <th>Alerted</th>
              <th>Stopped</th>
              <th>Crashed</th>
            </tr>
          </thead>
          <tbody>
            {state.estimates.map((row) => (
              <tr key={`${row.run}-${row.kohra ? 'k' : 'n'}`}>
                <td>{row.run}</td>
                <td>{row.kohra ? 'with' : 'without'}</td>
                <td>{row.vehicles}</td>
                <td>{row.driving}</td>
                <td>{row.alerted}</td>
                <td>{row.stopped}</td>
                <td>{row.crashed}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

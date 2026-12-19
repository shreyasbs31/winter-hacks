import { useState } from 'react';
import type { VisibilitySetting } from '../engine';
import { SUPPORTED_LOCALES, isLocaleCode } from '../i18n';
import type { ScreenProps } from './onboarding';

const visibilityChoices: readonly VisibilitySetting[] = ['auto', 500, 200, 100, 50, 25];

export function Settings({ engine, state, text }: ScreenProps) {
  const [phone, setPhone] = useState('');
  const [wipeError, setWipeError] = useState(false);
  const [wiping, setWiping] = useState(false);
  const copy = text.settings;
  const validPhone = /^\+?[0-9][0-9 ()-]{5,19}$/.test(phone.trim());
  return (
    <section className="panel">
      <h1>{copy.title}</h1>
      {state.inputLocked && <p>{copy.lockedNotice}</p>}
      <fieldset disabled={state.inputLocked || wiping}>
        <label>
          {text.onboarding.languageLabel}
          <select
            value={state.locale}
            onChange={(event) => {
              if (isLocaleCode(event.target.value)) void engine.setLocale(event.target.value);
            }}
          >
            {SUPPORTED_LOCALES.map((locale) => (
              <option key={locale} value={locale}>
                {text.onboarding.languages[locale]}
              </option>
            ))}
          </select>
        </label>
        <label>
          {text.onboarding.profileLabel}
          <select
            value={state.profile}
            onChange={(event) =>
              void engine.setProfile(event.target.value === 'HEAVY' ? 'HEAVY' : 'CAR')
            }
          >
            <option value="CAR">{text.onboarding.profiles.CAR}</option>
            <option value="HEAVY">{text.onboarding.profiles.HEAVY}</option>
          </select>
        </label>
        <label>
          {copy.visibilityLabel}
          <select
            value={state.visibilitySetting}
            onChange={(event) => {
              const selection = visibilityChoices.find(
                (choice) => String(choice) === event.target.value,
              );
              if (selection !== undefined) void engine.setVisibilitySetting(selection);
            }}
          >
            {visibilityChoices.map((choice) => (
              <option key={choice} value={choice}>
                {choice === 'auto' ? copy.visibilityAuto : `${choice} ${text.alert.unit}`}
              </option>
            ))}
          </select>
        </label>
        <h2>{copy.contactsTitle}</h2>
        {state.contacts.length > 0 && (
          <ul className="contacts">
            {state.contacts.map((contact, index) => (
              <li key={`${contact}-${index}`}>
                {contact}{' '}
                <button
                  type="button"
                  onClick={() =>
                    void engine.setContacts(state.contacts.filter((_, at) => at !== index))
                  }
                >
                  {copy.removeContact}
                </button>
              </li>
            ))}
          </ul>
        )}
        <form
          className="actions"
          onSubmit={(event) => {
            event.preventDefault();
            if (validPhone && state.contacts.length < 3 && !state.contacts.includes(phone.trim())) {
              void engine.setContacts([...state.contacts, phone.trim()]);
              setPhone('');
            }
          }}
        >
          <input
            type="tel"
            aria-label={copy.contactPlaceholder}
            placeholder={copy.contactPlaceholder}
            value={phone}
            disabled={state.contacts.length >= 3}
            onChange={(event) => setPhone(event.target.value)}
          />
          <button type="submit" disabled={!validPhone || state.contacts.length >= 3}>
            {copy.addContact}
          </button>
        </form>
        <h2>{copy.privacyTitle}</h2>
        <h3>{copy.leavesPhoneTitle}</h3>
        <ul>
          {copy.leavesPhoneItems.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
        <h3>{copy.staysOnPhoneTitle}</h3>
        <ul>
          {copy.staysOnPhoneItems.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
        <button
          onClick={() => {
            setWiping(true);
            setWipeError(false);
            void engine
              .wipeLocalData()
              .catch(() => setWipeError(true))
              .finally(() => setWiping(false));
          }}
        >
          {copy.wipeButton}
        </button>
        {state.wipeNotice && <p role="status">{copy.wipeDone}</p>}
        {wipeError && (
          <p role="alert">
            {state.locale === 'hi-IN' ? 'स्थानीय डेटा साफ़ नहीं हुआ।' : 'Could not clear local data.'}
          </p>
        )}
        <h2>{copy.aboutTitle}</h2>
        <p>
          {copy.versionLabel} {state.appVersion}
        </p>
        <p>{copy.attribution}</p>
        <p>{text.welcome.disclaimer}</p>
        <h2>{copy.developerTitle}</h2>
        <label className="checkbox">
          <input
            type="checkbox"
            checked={state.debugEnabled}
            onChange={(event) => void engine.setDebugEnabled(event.target.checked)}
          />
          {copy.debugOverlayToggle}
        </label>
        <button onClick={() => engine.closeSettings()}>{copy.back}</button>
      </fieldset>
    </section>
  );
}

export function DebugOverlay({ engine, state, text }: ScreenProps) {
  const debug = state.debug;
  const copy = text.debug;
  const [way, setWay] = useState<number | null>(null);
  const [speed, setSpeed] = useState(80);
  const selected = way ?? debug.replayWays[0]?.wayId;
  return (
    <aside className="panel debug">
      <h2>{copy.title}</h2>
      <p>
        {copy.stageLabel} {debug.stage} · {debug.gh5}
      </p>
      <p>
        {copy.matchLabel} {debug.match ? `${debug.match.way} / ${debug.match.dir}` : copy.unmatched}
      </p>
      <p>
        {copy.pathLabel} {Math.round(debug.lookAheadM)} {text.alert.unit}
      </p>
      {debug.inTestArea && <p>{text.drive.testAreaBadge}</p>}
      <p>
        {copy.outboxLabel} {debug.outboxCount}
      </p>
      <h3>{copy.hazardsLabel}</h3>
      {!debug.hazards.length && <p>{copy.noHazards}</p>}
      {debug.hazards.length > 0 && (
        <ul>
          {debug.hazards.map((hazard) => (
            <li key={hazard.id}>
              {hazard.lvl} {hazard.kind} · {hazard.distM ?? '—'} {text.alert.unit} · {hazard.reason}
            </li>
          ))}
        </ul>
      )}
      <fieldset disabled={state.inputLocked}>
        <h3>{copy.traceTitle}</h3>
        <p>
          {copy.traceCount} {debug.traceCount}
        </p>
        {debug.traceRecording ? (
          <button onClick={() => void engine.stopTraceRecording()}>{copy.stopTrace}</button>
        ) : (
          <button onClick={() => engine.startTraceRecording()}>{copy.startTrace}</button>
        )}
        {state.simulationEnabled && (
          <>
            <h3>{copy.replayTitle}</h3>
            <label>
              {copy.matchLabel}
              <select
                value={selected ?? ''}
                onChange={(event) => setWay(Number(event.target.value))}
              >
                {debug.replayWays.map((choice) => (
                  <option key={`${choice.gh5}-${choice.wayId}`} value={choice.wayId}>
                    {choice.name ?? choice.wayId}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {copy.replaySpeed}
              <input
                type="number"
                min="1"
                value={speed}
                onChange={(event) => setSpeed(Number(event.target.value))}
              />
            </label>
            {debug.replaying ? (
              <button onClick={() => engine.stopRouteReplay()}>{copy.stopReplay}</button>
            ) : (
              <button
                disabled={
                  state.screen !== 'drive' ||
                  state.beacon.active ||
                  !selected ||
                  !Number.isFinite(speed) ||
                  speed <= 0
                }
                onClick={() => {
                  if (selected) engine.startRouteReplay(selected, speed);
                }}
              >
                {copy.startReplay}
              </button>
            )}
            <div className="actions">
              <button onClick={() => engine.simulateStop()}>{copy.simulateStop}</button>
              <button onClick={() => engine.simulateResume()}>{copy.simulateResume}</button>
            </div>
          </>
        )}
        <div className="actions">
          <button onClick={() => void engine.loadEruda()}>{copy.erudaButton}</button>
          <button onClick={() => engine.closeDebugOverlay()}>{copy.close}</button>
        </div>
      </fieldset>
    </aside>
  );
}

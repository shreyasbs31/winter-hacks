import { useState, type ReactNode } from 'react';
import type { VisibilitySetting } from '../engine';
import { SUPPORTED_LOCALES, isLocaleCode } from '../i18n';
import {
  CarIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  LockIcon,
  PhoneIcon,
  TruckIcon,
} from './icons';
import type { ScreenProps } from './onboarding';
import { formatVisibilityDisplay, weatherPending } from './visibility-display';

const visibilityChoices: readonly VisibilitySetting[] = ['auto', 500, 200, 100, 50, 25];

function Segment({
  label,
  children,
  columns,
}: {
  readonly label: string;
  readonly children: ReactNode;
  readonly columns?: number;
}) {
  return (
    <div
      className="segmented"
      role="group"
      aria-label={label}
      style={columns ? { gridTemplateColumns: `repeat(${columns}, 1fr)` } : undefined}
    >
      {children}
    </div>
  );
}

function SegmentButton({
  selected,
  onSelect,
  children,
}: {
  readonly selected: boolean;
  readonly onSelect: () => void;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={`segment${selected ? ' selected' : ''}`}
      aria-pressed={selected}
      onClick={onSelect}
    >
      {children}
    </button>
  );
}

function Disclosure({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <details className="disclosure">
      <summary>
        <span>{title}</span>
        <ChevronRightIcon size={18} className="icon disclosure-chevron" />
      </summary>
      <div className="disclosure-body">{children}</div>
    </details>
  );
}

export function Settings({ engine, state, text }: ScreenProps) {
  const [phone, setPhone] = useState('');
  const [wipeError, setWipeError] = useState(false);
  const [wiping, setWiping] = useState(false);
  const copy = text.settings;
  const validPhone = /^\+?[0-9][0-9 ()-]{5,19}$/.test(phone.trim());
  return (
    <section className="screen settings">
      <header className="nav-bar">
        <button
          className="nav-back"
          disabled={state.inputLocked}
          onClick={() => engine.closeSettings()}
        >
          <ChevronLeftIcon />
          <span>{copy.back}</span>
        </button>
        <h1>{copy.title}</h1>
      </header>
      <div className="screen-scroll">
        {state.inputLocked && (
          <p className="callout">
            <LockIcon size={18} />
            <span>{copy.lockedNotice}</span>
          </p>
        )}
        <fieldset disabled={state.inputLocked || wiping}>
          <p className="group-label">{text.onboarding.languageLabel}</p>
          <Segment label={text.onboarding.languageLabel}>
            {SUPPORTED_LOCALES.map((locale) => (
              <SegmentButton
                key={locale}
                selected={state.locale === locale}
                onSelect={() => {
                  if (isLocaleCode(locale)) void engine.setLocale(locale);
                }}
              >
                {text.onboarding.languages[locale]}
              </SegmentButton>
            ))}
          </Segment>

          <p className="group-label">{text.onboarding.profileLabel}</p>
          <Segment label={text.onboarding.profileLabel}>
            <SegmentButton
              selected={state.profile === 'CAR'}
              onSelect={() => void engine.setProfile('CAR')}
            >
              <CarIcon size={20} />
              {text.onboarding.profiles.CAR}
            </SegmentButton>
            <SegmentButton
              selected={state.profile === 'HEAVY'}
              onSelect={() => void engine.setProfile('HEAVY')}
            >
              <TruckIcon size={20} />
              {text.onboarding.profiles.HEAVY}
            </SegmentButton>
          </Segment>

          <p className="group-label">{copy.visibilityLabel}</p>
          <Segment label={copy.visibilityLabel} columns={3}>
            {visibilityChoices.map((choice) => (
              <SegmentButton
                key={choice}
                selected={state.visibilitySetting === choice}
                onSelect={() => void engine.setVisibilitySetting(choice)}
              >
                {choice === 'auto' ? copy.visibilityAuto : `${choice} ${text.alert.unit}`}
              </SegmentButton>
            ))}
          </Segment>
          <p className="footnote">
            {weatherPending(state)
              ? text.drive.visPending
              : `${formatVisibilityDisplay(state.visibilityM, text.alert.unit, text.alert.unitKm)} · ${text.drive.visSource[state.visibilitySource]} · ${
                  state.fogMode ? text.drive.fogModeOn : text.drive.fogModeOff
                }`}
          </p>

          <p className="group-label">{copy.contactsTitle}</p>
          <div className="group">
            {state.contacts.map((contact, index) => (
              <div className="row static" key={`${contact}-${index}`}>
                <span className="row-glyph" aria-hidden="true">
                  <PhoneIcon size={18} />
                </span>
                <span className="row-text">{contact}</span>
                <button
                  type="button"
                  className="row-action"
                  onClick={() =>
                    void engine.setContacts(state.contacts.filter((_, at) => at !== index))
                  }
                >
                  {copy.removeContact}
                </button>
              </div>
            ))}
            {state.contacts.length < 3 && (
              <form
                className="row contact-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (validPhone && !state.contacts.includes(phone.trim())) {
                    void engine.setContacts([...state.contacts, phone.trim()]);
                    setPhone('');
                  }
                }}
              >
                <input
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  aria-label={copy.contactPlaceholder}
                  placeholder={copy.contactPlaceholder}
                  value={phone}
                  onChange={(event) => setPhone(event.target.value)}
                />
                <button className="row-action accent" type="submit" disabled={!validPhone}>
                  {copy.addContact}
                </button>
              </form>
            )}
          </div>

          <div className="group disclosures">
            <Disclosure title={copy.privacyTitle}>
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
            </Disclosure>
            <Disclosure title={copy.aboutTitle}>
              <p>
                {copy.versionLabel} {state.appVersion}
              </p>
              <p>{copy.attribution}</p>
              <p>{text.welcome.disclaimer}</p>
            </Disclosure>
          </div>

          {state.debugEnabled && (
            <>
              <p className="group-label">{copy.developerTitle}</p>
              <div className="group">
                <label className="row toggle-row">
                  <span className="row-text">{copy.debugOverlayToggle}</span>
                  <input
                    type="checkbox"
                    role="switch"
                    checked={state.debugEnabled}
                    onChange={(event) => void engine.setDebugEnabled(event.target.checked)}
                  />
                </label>
              </div>
            </>
          )}

          <div className="group">
            <button
              type="button"
              className="row destructive"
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
          </div>
          {state.wipeNotice && (
            <p className="footnote" role="status">
              {copy.wipeDone}
            </p>
          )}
          {wipeError && (
            <p className="footnote" role="alert">
              {state.locale === 'hi-IN' ? 'स्थानीय डेटा साफ़ नहीं हुआ।' : 'Could not clear local data.'}
            </p>
          )}
        </fieldset>
      </div>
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
        {copy.matchLabel}{' '}
        {debug.match
          ? `${debug.match.way} / ${debug.match.dir} · s ${debug.match.sM.toFixed(1)} m · ${debug.match.lateralM.toFixed(1)} m`
          : copy.unmatched}
      </p>
      <p>
        {copy.stopLabel}{' '}
        {debug.stopContext.expected ? debug.stopContext.reason : copy.stopUnexpected}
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
        <button disabled={debug.traceCount === 0} onClick={() => engine.exportTraces()}>
          {copy.downloadTrace}
        </button>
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

import { useState } from 'react';
import type { VehicleProfile } from '@kohra/core/contracts';
import type { DriveEngine, EngineSnapshot } from '../engine';
import { SUPPORTED_LOCALES, getStrings, isLocaleCode, type DriveStrings } from '../i18n';

export interface ScreenProps {
  readonly engine: DriveEngine;
  readonly state: EngineSnapshot;
  readonly text: DriveStrings;
}

export function Welcome({ engine, text }: ScreenProps) {
  const copy = text.welcome;
  return (
    <section className="panel">
      <h1>{copy.title}</h1>
      <p>{copy.summary}</p>
      <h2>{copy.consentHeading}</h2>
      <p>{copy.consentBody}</p>
      <h2>{copy.disclaimerHeading}</h2>
      <p>{copy.disclaimer}</p>
      <p>{copy.crashDetectionNote}</p>
      <button className="primary" onClick={() => void engine.acceptConsent()}>
        {copy.agree}
      </button>
    </section>
  );
}

export function LanguageProfile({ engine, state, text }: ScreenProps) {
  const [locale, setLocale] = useState(state.locale);
  const [profile, setProfile] = useState<VehicleProfile>(state.profile);
  const copy = getStrings(locale).onboarding;
  return (
    <section className="panel">
      <h1>{copy.title}</h1>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void engine.completeOnboarding(locale, profile);
        }}
      >
        <label>
          {copy.languageLabel}
          <select
            value={locale}
            onChange={(event) => {
              if (isLocaleCode(event.target.value)) setLocale(event.target.value);
            }}
          >
            {SUPPORTED_LOCALES.map((language) => (
              <option key={language} value={language}>
                {text.onboarding.languages[language]}
              </option>
            ))}
          </select>
        </label>
        <label>
          {copy.profileLabel}
          <select
            value={profile}
            onChange={(event) => setProfile(event.target.value === 'HEAVY' ? 'HEAVY' : 'CAR')}
          >
            <option value="CAR">{copy.profiles.CAR}</option>
            <option value="HEAVY">{copy.profiles.HEAVY}</option>
          </select>
        </label>
        <p>{profile === 'HEAVY' ? copy.profiles.HEAVYDesc : copy.profiles.CARDesc}</p>
        <button className="primary" type="submit">
          {copy.continue}
        </button>
      </form>
    </section>
  );
}

export function Start({ engine, state, text }: ScreenProps) {
  const [busy, setBusy] = useState(false);
  const resuming = state.screen === 'resume';
  const { start, resume } = text;
  return (
    <section className="panel">
      <h1>{resuming ? resume.title : text.appName}</h1>
      <p>{resuming ? resume.body : start.stayOpenNotice}</p>
      <p>{start.permissionsNote}</p>
      {state.gpsHealth === 'denied' && <p role="alert">{start.locationDeniedBody}</p>}
      {state.tabConflict && <p role="alert">{start.tabConflictBody}</p>}
      <button
        className="primary"
        disabled={busy || state.tabConflict}
        onClick={() => {
          const started = engine.startDrive({ fromResume: resuming });
          setBusy(true);
          void started.finally(() => setBusy(false));
        }}
      >
        {busy ? start.starting : resuming ? resume.resumeButton : start.startButton}
      </button>
      {resuming ? (
        <button onClick={() => engine.configureStart()}>{resume.startFresh}</button>
      ) : (
        <button onClick={() => engine.openSettings()}>{start.settingsButton}</button>
      )}
    </section>
  );
}

export function MountCheck({ engine, state, text }: ScreenProps) {
  return (
    <section className="panel">
      <h1>{text.mount.title}</h1>
      <p>{text.mount.body}</p>
      <p className="mount-count">
        <strong>{state.mountSecondsLeft}</strong> {text.mount.secondsLeft}
      </p>
      <button disabled={state.inputLocked} onClick={() => engine.skipMountCheck()}>
        {text.mount.skip}
      </button>
    </section>
  );
}

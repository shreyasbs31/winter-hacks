import { useState, type CSSProperties, type ReactNode } from 'react';
import { config, type VehicleProfile } from '@kohra/core/contracts';
import type { MapViewFactory } from '../adapters/map-view';
import type { DriveEngine, EngineSnapshot } from '../engine';
import { SUPPORTED_LOCALES, getStrings, isLocaleCode, type DriveStrings } from '../i18n';
import { formatVisibilityDisplay, weatherPending } from './visibility-display';
import {
  CarIcon,
  CheckIcon,
  FogIcon,
  FogScene,
  GearIcon,
  KohraMark,
  MountIcon,
  PowerIcon,
  ScreenIcon,
  ShieldIcon,
  TruckIcon,
} from './icons';

export interface ScreenProps {
  readonly engine: DriveEngine;
  readonly state: EngineSnapshot;
  readonly text: DriveStrings;
  /** TD 12.8; absent where no map can be drawn (tests). */
  readonly maps?: MapViewFactory;
}

export function Brand({ text }: { readonly text: DriveStrings }) {
  return (
    <p className="brand">
      <KohraMark size={26} />
      <span>{text.appName}</span>
    </p>
  );
}

function ChoiceTile({
  selected,
  onSelect,
  glyph,
  label,
}: {
  readonly selected: boolean;
  readonly onSelect: () => void;
  readonly glyph: ReactNode;
  readonly label: string;
}) {
  return (
    <button
      type="button"
      className={`tile${selected ? ' selected' : ''}`}
      aria-pressed={selected}
      onClick={onSelect}
    >
      <span className="tile-glyph" aria-hidden="true">
        {glyph}
      </span>
      <strong>{label}</strong>
      <span className="tile-check" aria-hidden="true">
        <CheckIcon size={16} strokeWidth={2.6} />
      </span>
    </button>
  );
}

const languageGlyph: Readonly<Record<(typeof SUPPORTED_LOCALES)[number], string>> = {
  'en-IN': 'Aa',
  'hi-IN': 'अ',
};

export function Welcome({ engine, text }: ScreenProps) {
  const copy = text.welcome;
  return (
    <section className="screen welcome">
      <div className="screen-scroll">
        <Brand text={text} />
        <FogScene />
        <h1 className="display">{copy.title}</h1>
        <p className="lede">{text.tagline}</p>
        <p className="body">{copy.summary}</p>
        <div className="fine-print">
          <h2>{copy.consentHeading}</h2>
          <p>{copy.consentBody}</p>
          <h2>{copy.disclaimerHeading}</h2>
          <p>{copy.disclaimer}</p>
          <p>{copy.crashDetectionNote}</p>
        </div>
      </div>
      <div className="dock">
        <button className="primary" onClick={() => void engine.acceptConsent()}>
          {copy.agree}
        </button>
      </div>
    </section>
  );
}

export function LanguageProfile({ engine, state, text }: ScreenProps) {
  const [locale, setLocale] = useState(state.locale);
  const [profile, setProfile] = useState<VehicleProfile>(state.profile);
  const copy = getStrings(locale).onboarding;
  return (
    <section className="screen">
      <div className="screen-scroll">
        <Brand text={text} />
        <h1 className="display">{copy.title}</h1>
        <form
          id="onboarding-form"
          onSubmit={(event) => {
            event.preventDefault();
            void engine.completeOnboarding(locale, profile);
          }}
        >
          <p className="group-label">{copy.languageLabel}</p>
          <div className="tile-grid" role="group" aria-label={copy.languageLabel}>
            {SUPPORTED_LOCALES.map((language) => (
              <ChoiceTile
                key={language}
                selected={locale === language}
                onSelect={() => {
                  if (isLocaleCode(language)) setLocale(language);
                }}
                glyph={<span className="tile-letter">{languageGlyph[language]}</span>}
                label={text.onboarding.languages[language]}
              />
            ))}
          </div>
          <p className="group-label">{copy.profileLabel}</p>
          <div className="tile-grid" role="group" aria-label={copy.profileLabel}>
            <ChoiceTile
              selected={profile === 'CAR'}
              onSelect={() => setProfile('CAR')}
              glyph={<CarIcon size={34} strokeWidth={1.5} />}
              label={copy.profiles.CAR}
            />
            <ChoiceTile
              selected={profile === 'HEAVY'}
              onSelect={() => setProfile('HEAVY')}
              glyph={<TruckIcon size={34} strokeWidth={1.5} />}
              label={copy.profiles.HEAVY}
            />
          </div>
        </form>
      </div>
      <div className="dock">
        <button className="primary" type="submit" form="onboarding-form">
          {copy.continue}
        </button>
      </div>
    </section>
  );
}

export function Start({ engine, state, text }: ScreenProps) {
  const [busy, setBusy] = useState(false);
  const resuming = state.screen === 'resume';
  const { start, resume } = text;
  const profileLabel =
    state.profile === 'HEAVY' ? text.onboarding.profiles.HEAVY : text.onboarding.profiles.CAR;
  const label = busy ? start.starting : resuming ? resume.resumeButton : start.startButton;
  return (
    <section className="screen start">
      <header className="topbar">
        <Brand text={text} />
        {!resuming && (
          <button
            className="icon-button"
            aria-label={start.settingsButton}
            onClick={() => engine.openSettings()}
          >
            <GearIcon />
          </button>
        )}
      </header>
      <div className="start-body">
        <h1 className="display start-title">{resuming ? resume.title : text.tagline}</h1>
        <div className="ignition">
          <span className="ignition-halo" aria-hidden="true" />
          <button
            className="ignition-button"
            aria-label={label}
            disabled={busy || state.tabConflict}
            onClick={() => {
              const started = engine.startDrive({ fromResume: resuming });
              setBusy(true);
              void started.finally(() => setBusy(false));
            }}
          >
            <PowerIcon size={40} strokeWidth={2} />
            <span>{label}</span>
          </button>
        </div>
        {!resuming && (
          <div className="chips">
            <span className="chip">
              {state.profile === 'HEAVY' ? <TruckIcon size={18} /> : <CarIcon size={18} />}
              <span className="sr-only">{start.profileChip}: </span>
              {profileLabel}
            </span>
            <span className="chip">
              <FogIcon size={18} />
              <span className="sr-only">{start.visibilityChip}: </span>
              {weatherPending(state)
                ? text.drive.visPending
                : formatVisibilityDisplay(state.visibilityM, text.alert.unit, text.alert.unitKm)}
              {!weatherPending(state) && (
                <small>
                  {text.drive.visSource[state.visibilitySource]}
                  {!state.isOnline && state.visibilityFetchedAtMs !== null
                    ? ` · ${text.drive.visAgeMin.replace('{min}', String(Math.max(0, Math.round((Date.now() - state.visibilityFetchedAtMs) / 60000))))}`
                    : ''}
                </small>
              )}
            </span>
          </div>
        )}
        {state.gpsHealth === 'denied' && (
          <p className="callout" role="alert">
            {start.locationDeniedBody}
          </p>
        )}
        {state.tabConflict && (
          <p className="callout" role="alert">
            {start.tabConflictBody}
          </p>
        )}
      </div>
      <div className="dock">
        {resuming ? (
          <>
            <p className="hint">{resume.body}</p>
            <button className="ghost" onClick={() => engine.configureStart()}>
              {resume.startFresh}
            </button>
          </>
        ) : (
          <ul className="hints">
            <li>
              <ScreenIcon size={18} />
              {start.stayOpenNotice}
            </li>
            <li>
              <ShieldIcon size={18} />
              {start.permissionsNote}
            </li>
          </ul>
        )}
      </div>
    </section>
  );
}

export function MountCheck({ engine, state, text }: ScreenProps) {
  const progress = Math.max(0, Math.min(1, state.mountSecondsLeft / config.mount.checkS));
  const ringStyle: CSSProperties & { '--progress': string } = {
    '--progress': `${(1 - progress) * 360}deg`,
  };
  return (
    <section className="screen mount">
      <div className="screen-scroll centered">
        <div className="mount-ring" style={ringStyle}>
          <MountIcon size={30} strokeWidth={1.6} />
          <strong>{state.mountSecondsLeft}</strong>
          <span>{text.mount.secondsLeft}</span>
        </div>
        <h1 className="display">{text.mount.title}</h1>
        <p className="body">{text.mount.body}</p>
      </div>
      <div className="dock">
        <button
          className="secondary"
          disabled={state.inputLocked}
          onClick={() => engine.skipMountCheck()}
        >
          {text.mount.skip}
        </button>
      </div>
    </section>
  );
}

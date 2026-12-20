import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { config } from '@kohra/core/contracts';
import type { ActiveAlertView } from '../engine/state';
import { driveLayers } from './drive-layer';
import { MapScreen } from './map';
import type { ScreenProps } from './onboarding';
import { roadSpeedsView } from './road-speeds';
import { formatVisibilityDisplay, weatherPending } from './visibility-display';
import {
  ChevronLeftIcon,
  CheckCircleIcon,
  CheckIcon,
  CrashIcon,
  FogIcon,
  GearIcon,
  HazardLightsIcon,
  LockIcon,
  MapIcon,
  MessageIcon,
  PhoneIcon,
  PowerIcon,
  ShareIcon,
  StopIcon,
  TeamIcon,
  WarningIcon,
} from './icons';

type VarStyle = CSSProperties & Readonly<Record<`--${string}`, string>>;

function ExitHold({ engine, state, text }: ScreenProps) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [holding, setHolding] = useState(false);
  const cancel = () => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    setHolding(false);
  };
  useEffect(() => {
    if (state.inputLocked && timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    return () => {
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = null;
    };
  }, [state.inputLocked]);
  const start = () => {
    if (state.inputLocked || timer.current !== null) return;
    setHolding(true);
    timer.current = setTimeout(() => {
      timer.current = null;
      setHolding(false);
      if (!engine.snapshot().inputLocked) void engine.endDrive();
    }, config.ui.driveEndHoldS * 1000);
  };
  const active = holding && !state.inputLocked;
  const holdStyle: VarStyle = { '--hold-duration': `${config.ui.driveEndHoldS}s` };
  return (
    <button
      className={`secondary hold${active ? ' holding' : ''}`}
      style={holdStyle}
      disabled={state.inputLocked}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        start();
      }}
      onPointerUp={cancel}
      onPointerCancel={cancel}
      onLostPointerCapture={cancel}
      onKeyDown={(event) => {
        if (event.key === ' ' || event.key === 'Enter') start();
      }}
      onKeyUp={cancel}
      onBlur={cancel}
      onContextMenu={(event) => event.preventDefault()}
    >
      <span className="hold-fill" aria-hidden="true" />
      <PowerIcon />
      <span>{active ? text.drive.endDriveHolding : text.drive.endDriveHold}</span>
    </button>
  );
}

function CrashReport({ engine, state, text }: ScreenProps) {
  const [confirm, setConfirm] = useState(false);
  return confirm ? (
    <div className="confirm-sheet">
      <p role="status">
        {state.hasLocation ? text.drive.confirmCrashPrompt : text.sos.gpsRequiredForAlert}
      </p>
      <div className="pair">
        <button className="secondary" onClick={() => setConfirm(false)}>
          {text.drive.confirmCrashNo}
        </button>
        <button
          className="danger"
          onClick={() => {
            setConfirm(false);
            engine.reportCrash();
          }}
        >
          <CrashIcon />
          <span>{text.drive.confirmCrashYes}</span>
        </button>
      </div>
    </div>
  ) : (
    <button className="danger-soft wide" onClick={() => setConfirm(true)}>
      <CrashIcon />
      <span>{text.drive.reportCrash}</span>
    </button>
  );
}

function alertGlyph(alert: ActiveAlertView): ReactNode {
  const size = 64;
  switch (alert.kind) {
    case 'CRASH':
      return <CrashIcon size={size} strokeWidth={1.6} />;
    case 'STOPPED':
      return <StopIcon size={size} strokeWidth={1.6} />;
    case 'TEAM':
      return <TeamIcon size={size} strokeWidth={1.6} />;
    case 'CLEAR':
      return <CheckCircleIcon size={size} strokeWidth={1.6} />;
    default:
      return <WarningIcon size={size} strokeWidth={1.6} />;
  }
}

function SpeedGauge({ state, text }: Pick<ScreenProps, 'state' | 'text'>) {
  const fault = state.gpsHealth === 'lost' || state.gpsHealth === 'denied';
  const tone = fault ? 'fault' : state.speedAmberWarning ? 'over' : 'ok';
  return (
    <div className={`gauge ${tone}`}>
      <svg className="gauge-ring" viewBox="0 0 200 200" aria-hidden="true" focusable="false">
        <circle className="gauge-track" cx="100" cy="100" r="88" />
        <circle className="gauge-glow" cx="100" cy="100" r="88" />
        <circle className="gauge-arc" cx="100" cy="100" r="88" />
      </svg>
      <div className="gauge-readout">
        <div className="reading speed">{Math.round(state.speedKmh)}</div>
        <span className="speed-unit">{text.drive.speedUnit}</span>
      </div>
    </div>
  );
}

function RoadSpeeds({ state, text }: Pick<ScreenProps, 'state' | 'text'>) {
  const { limitKmh: limit, safeKmh } = roadSpeedsView(state.safeSpeedKmh, state.speedLimitKmh);
  if (limit === null && safeKmh === null) return null;
  return (
    <div className="road-speeds">
      {limit !== null && (
        <div className="speed-limit">
          <span className="roundel" aria-hidden="true">
            {limit}
          </span>
          <span className="speed-tag">
            <span>{text.drive.speedLimitLabel}</span>
            <strong>
              {limit} {text.drive.speedUnit}
            </strong>
          </span>
        </div>
      )}
      {safeKmh !== null && (
        <div className={`safe-speed${state.speedAmberWarning ? ' over' : ''}`}>
          <span className="safe-glyph" aria-hidden="true">
            <FogIcon size={22} />
          </span>
          <span className="speed-tag">
            <span>{text.drive.safeSpeedLabel}</span>
            <strong>
              {safeKmh} {text.drive.speedUnit}
            </strong>
          </span>
        </div>
      )}
    </div>
  );
}

export function Drive(props: ScreenProps) {
  const { engine, state, text, maps } = props;
  const alert = state.activeAlert;
  const showClear = state.clearFlashActive && !alert;
  const theme = showClear ? 'clear' : (alert?.lvl.toLowerCase() ?? '');
  const layers = driveLayers(state);
  const alerting = layers.alert;
  const redAlert = alert?.lvl === 'RED' || alert?.lvl === 'RED_PLUS';
  const flash = Boolean(redAlert) && !state.reducedMotion;
  const pulseBorder = Boolean(redAlert) && state.reducedMotion;
  const flashStyle: VarStyle = { '--flash-duration': `${1 / config.ui.redFlashHz}s` };
  const connectionClass =
    state.connectionStatus === 'connected'
      ? 'live'
      : state.connectionStatus === 'disconnected'
        ? 'offline'
        : 'reconnecting';
  const connectionLabel =
    state.connectionStatus === 'connected'
      ? text.drive.connected
      : state.connectionStatus === 'disconnected'
        ? text.drive.disconnected
        : text.drive.reconnecting;
  const faults = [
    state.pausedNotice && text.status.paused,
    !state.hasLocation && state.gpsHealth !== 'lost' && text.status.gpsFinding,
    state.hasLocation && state.gpsHealth === 'degraded' && text.status.gpsWeak,
    state.gpsHealth === 'lost' && text.status.gpsLost,
    state.hasLocation && state.gpsHealth === 'ok' && !state.hasTileCoverage && text.status.noMap,
    !state.isOnline && text.status.noNetwork,
  ].filter((fault): fault is string => typeof fault === 'string');
  const notes = [
    state.noMotion && text.drive.motionOffBanner,
    state.noMount && !state.noMotion && text.drive.mountSkippedBanner,
    state.wakeLockFallback && text.start.wakeLockTip,
  ].filter((note): note is string => typeof note === 'string');

  const alertView = alerting && (
    <section
      className={`driving alerting ${theme}${flash ? ' flashing' : ''}${pulseBorder ? ' pulse-border' : ''}`}
      style={flash || pulseBorder ? flashStyle : undefined}
    >
      {alert ? (
        <div role="alert" className={`alert ${theme}`}>
          <span className="alert-glyph">{alertGlyph(alert)}</span>
          <h1>{text.alert.words[alert.kind]}</h1>
          {alert.isOldOffline && <p className="status-line">{text.status.earlierInfo}</p>}
          {alert.kind !== 'CLEAR' && !alert.gpsDegraded && (
            <div className="reading distance">
              {Math.round(alert.distM)}
              <span>{text.alert.unit}</span>
            </div>
          )}
        </div>
      ) : (
        <div role="status" className="alert clear">
          <span className="alert-glyph">
            <CheckCircleIcon size={64} strokeWidth={1.6} />
          </span>
          <h1>{text.alert.words.CLEAR}</h1>
        </div>
      )}
    </section>
  );

  if (layers.map !== 'off' && maps) {
    return (
      <>
        <MapScreen {...props} maps={maps} hidden={layers.map === 'under_alert'} />
        {alertView}
      </>
    );
  }

  if (alertView) return alertView;

  return (
    <section className={`driving${state.fogMode && !weatherPending(state) ? ' fog' : ''}`}>
      <header className="hud">
        <span className={`capsule connection ${connectionClass}`}>
          <span className="dot" aria-hidden="true" />
          <span>{connectionLabel}</span>
        </span>
        <span className={`capsule ${state.fogMode && !weatherPending(state) ? 'fog-on' : ''}`}>
          <FogIcon size={18} />
          <span>
            {weatherPending(state)
              ? text.drive.fogPending
              : state.fogMode
                ? text.drive.fogModeOn
                : text.drive.fogModeOff}
          </span>
        </span>
        <span className="capsule quiet">
          <span>
            {weatherPending(state)
              ? text.drive.visPending
              : formatVisibilityDisplay(state.visibilityM, text.alert.unit, text.alert.unitKm)}
          </span>
          {!weatherPending(state) && (
            <small>
              {text.drive.visSource[state.visibilitySource]}
              {!state.isOnline && state.visibilityFetchedAtMs !== null
                ? ` · ${text.drive.visAgeMin.replace('{min}', String(Math.max(0, Math.round((Date.now() - state.visibilityFetchedAtMs) / 60000))))}`
                : ''}
            </small>
          )}
        </span>
        {state.inTestArea && <strong className="capsule badge">{text.drive.testAreaBadge}</strong>}
        {state.simulated && <strong className="capsule badge">{text.drive.simulatedBadge}</strong>}
      </header>

      {faults.length > 0 && (
        <div className="faults" role="status">
          {faults.map((fault) => (
            <p key={fault}>{fault}</p>
          ))}
        </div>
      )}

      <div className="cockpit">
        {state.beacon.active ? (
          <section className="beacon">
            <span className="beacon-glyph" aria-hidden="true">
              <HazardLightsIcon size={44} strokeWidth={1.8} />
            </span>
            <h2>{text.beacon.title}</h2>
            <p className="beacon-count">
              <strong>{state.beacon.warnedCount}</strong>
              <span>{text.beacon.warnedLabel}</span>
            </p>
            <p>{text.beacon.hazardLights}</p>
            {state.beacon.getOutActive && (
              <p className="beacon-urgent" role="alert">
                {text.beacon.getOutBanner}
              </p>
            )}
          </section>
        ) : (
          <>
            <SpeedGauge state={state} text={text} />
            <RoadSpeeds state={state} text={text} />
          </>
        )}
      </div>

      <footer className="controls">
        {notes.map((note) => (
          <p className="note" key={note}>
            {note}
          </p>
        ))}
        {state.inputLocked && (
          <p className="lock-note">
            <LockIcon size={16} />
            <span>{text.drive.inputLockedHint}</span>
          </p>
        )}
        {maps && (
          <button className="map-open wide" onClick={() => engine.openMap()}>
            <MapIcon />
            <span>{text.drive.mapButton}</span>
          </button>
        )}
        {!state.inputLocked && <CrashReport {...props} />}
        <div className="pair">
          <ExitHold {...props} />
          <button
            className="secondary"
            disabled={state.inputLocked}
            onClick={() => engine.openSettings()}
          >
            <GearIcon />
            <span>{text.start.settingsButton}</span>
          </button>
        </div>
      </footer>
    </section>
  );
}

export function AreYouOk({ engine, state, text }: ScreenProps) {
  const copy = text.areYouOk;
  const left = Math.max(0, state.crashFlow.countdownS);
  const ringStyle: VarStyle = {
    '--progress': `${(1 - left / config.sos.countdownS) * 360}deg`,
  };
  return (
    <section className="are-you-ok">
      <button className="ok-button" onClick={() => engine.confirmImOk()}>
        <CheckIcon size={56} strokeWidth={2.4} />
        <span>{copy.imOk}</span>
      </button>
      <div className="are-you-ok-body">
        <h1>{copy.title}</h1>
        {!state.crashFlow.sosPos && <p className="body">{text.sos.gpsRequiredForAlert}</p>}
        <div className="countdown">
          <span className="countdown-ring" style={ringStyle} aria-hidden="true">
            <strong>{left}</strong>
          </span>
          <p>
            {copy.countdownPrefix}{' '}
            <strong>
              {left} {copy.secondsUnit}
            </strong>
          </p>
        </div>
        <button
          className="danger wide"
          disabled={state.inputLocked}
          onClick={() => engine.getHelp()}
        >
          {copy.getHelp}
        </button>
      </div>
    </section>
  );
}

export function Sos({ engine, state, text }: ScreenProps) {
  const copy = text.sos;
  const canShareLocation = state.crashFlow.sosPos !== null || state.hasLocation;
  return (
    <section className="screen sos">
      <div className="screen-scroll">
        <h1 className="display">{copy.title}</h1>
        <p className="lede">{copy.subtitle}</p>
        <fieldset disabled={state.inputLocked} className="sos-actions">
          <button className="call-button" onClick={() => engine.callEmergency112()}>
            <span className="call-glyph" aria-hidden="true">
              <PhoneIcon size={30} strokeWidth={2} />
            </span>
            <span>{copy.call112}</span>
          </button>
          <div className="group">
            <button
              className="row"
              disabled={!canShareLocation || !state.contacts.length}
              onClick={() => engine.sendSosSms(copy.smsPrefix, copy.timeLabel)}
            >
              <span className="row-glyph" aria-hidden="true">
                <MessageIcon size={20} />
              </span>
              <span>{copy.sendSms}</span>
            </button>
            <button
              className="row"
              disabled={!canShareLocation}
              onClick={() =>
                void engine.shareSosLocation(copy.shareTitle, copy.smsPrefix, copy.timeLabel)
              }
            >
              <span className="row-glyph" aria-hidden="true">
                <ShareIcon size={20} />
              </span>
              <span>{copy.shareLocation}</span>
            </button>
          </div>
          {canShareLocation && !state.contacts.length && (
            <p className="footnote">{copy.noContactsHint}</p>
          )}
          {!canShareLocation && <p className="footnote">{copy.waitForGps}</p>}
        </fieldset>
      </div>
      <div className="dock">
        <button
          className="ghost"
          disabled={state.inputLocked}
          onClick={() => engine.returnFromSos()}
        >
          <ChevronLeftIcon />
          <span>{copy.backToDrive}</span>
        </button>
      </div>
    </section>
  );
}

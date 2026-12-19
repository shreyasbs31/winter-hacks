import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { config } from '@kohra/core/contracts';
import type { ScreenProps } from './onboarding';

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
  return (
    <button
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
    >
      {holding && !state.inputLocked ? text.drive.endDriveHolding : text.drive.endDriveHold}
    </button>
  );
}

function CrashReport({ engine, state, text }: ScreenProps) {
  const [confirm, setConfirm] = useState(false);
  return confirm ? (
    <>
      <p role="status">
        {state.hasLocation ? text.drive.confirmCrashPrompt : text.sos.gpsRequiredForAlert}
      </p>
      <button
        onClick={() => {
          setConfirm(false);
          engine.reportCrash();
        }}
      >
        {text.drive.confirmCrashYes}
      </button>
      <button onClick={() => setConfirm(false)}>{text.drive.confirmCrashNo}</button>
    </>
  ) : (
    <button onClick={() => setConfirm(true)}>{text.drive.reportCrash}</button>
  );
}

export function Drive(props: ScreenProps) {
  const { engine, state, text } = props;
  const alert = state.activeAlert;
  const theme = alert?.lvl.toLowerCase() ?? '';
  const flash = !state.reducedMotion && (alert?.lvl === 'RED' || alert?.lvl === 'RED_PLUS');
  const flashStyle: CSSProperties & { '--flash-duration': string } = {
    '--flash-duration': `${1 / config.ui.redFlashHz}s`,
  };
  return (
    <section className="driving">
      <div className="bar">
        <span>
          {state.connectionStatus === 'connected'
            ? text.drive.connected
            : state.connectionStatus === 'disconnected'
              ? text.drive.disconnected
              : text.drive.reconnecting}
        </span>
        <span>{state.fogMode ? text.drive.fogModeOn : text.drive.fogModeOff}</span>
        {state.inTestArea && <strong>{text.drive.testAreaBadge}</strong>}
        {state.simulated && <strong>{text.drive.simulatedBadge}</strong>}
      </div>
      {state.pausedNotice && <p role="status">{text.status.paused}</p>}
      {state.gpsHealth === 'degraded' && <p role="status">{text.status.gpsWeak}</p>}
      {state.gpsHealth === 'lost' && <p role="status">{text.status.gpsLost}</p>}
      {state.gpsHealth === 'ok' && !state.hasTileCoverage && <p>{text.status.noMap}</p>}
      {!state.isOnline && <p>{text.status.noNetwork}</p>}
      {state.noMotion && <p>{text.drive.motionOffBanner}</p>}
      {state.noMount && !state.noMotion && <p>{text.drive.mountSkippedBanner}</p>}
      {state.wakeLockFallback && <p>{text.start.wakeLockTip}</p>}
      {state.clearFlashActive && !alert && (
        <div role="status" className="alert clear">
          <h1>{text.alert.words.CLEAR}</h1>
        </div>
      )}
      {alert ? (
        <div
          role="alert"
          className={`alert ${theme}${flash ? ' flashing' : ''}`}
          style={flashStyle}
        >
          <h1>{text.alert.words[alert.kind]}</h1>
          {alert.kind !== 'CLEAR' && !alert.gpsDegraded && (
            <div className="reading distance">
              {Math.round(alert.distM)} <span>{text.alert.unit}</span>
            </div>
          )}
        </div>
      ) : (
        <div className={`speedometer${state.speedAmberWarning ? ' overspeed' : ''}`}>
          <div className="reading speed">{Math.round(state.speedKmh)}</div>
          <span>{text.drive.speedUnit}</span>
        </div>
      )}
      {state.fogMode && (
        <p className="safe-speed">
          {text.drive.safeSpeedLabel}{' '}
          <strong>
            {state.safeSpeedKmh} {text.drive.speedUnit}
          </strong>
        </p>
      )}
      {state.beacon.active && (
        <section className="beacon">
          <h2>{text.beacon.title}</h2>
          <p>{text.beacon.hazardLights}</p>
          <p>
            <strong>{state.beacon.warnedCount}</strong> {text.beacon.warnedLabel}
          </p>
          {state.beacon.getOutActive && <p role="alert">{text.beacon.getOutBanner}</p>}
        </section>
      )}
      {state.inputLocked && <p>{text.drive.inputLockedHint}</p>}
      <div className="actions">
        {!state.inputLocked && <CrashReport {...props} />}
        <ExitHold {...props} />
        <button disabled={state.inputLocked} onClick={() => engine.openSettings()}>
          {text.start.settingsButton}
        </button>
      </div>
    </section>
  );
}

export function AreYouOk({ engine, state, text }: ScreenProps) {
  const copy = text.areYouOk;
  return (
    <section className="are-you-ok">
      <button className="primary ok-button" onClick={() => engine.confirmImOk()}>
        {copy.imOk}
      </button>
      <div className="panel">
        <h1>{copy.title}</h1>
        {!state.crashFlow.sosPos && <p>{text.sos.gpsRequiredForAlert}</p>}
        <p>
          {copy.countdownPrefix}{' '}
          <strong>
            {state.crashFlow.countdownS} {copy.secondsUnit}
          </strong>
        </p>
        <button disabled={state.inputLocked} onClick={() => engine.getHelp()}>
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
    <section className="panel">
      <h1>{copy.title}</h1>
      <p>{copy.subtitle}</p>
      <fieldset disabled={state.inputLocked} className="actions">
        <button className="primary" onClick={() => engine.callEmergency112()}>
          {copy.call112}
        </button>
        <button
          disabled={!canShareLocation || !state.contacts.length}
          onClick={() => engine.sendSosSms(copy.smsPrefix, copy.timeLabel)}
        >
          {copy.sendSms}
        </button>
        {canShareLocation && !state.contacts.length && <p>{copy.noContactsHint}</p>}
        {!canShareLocation && <p>{copy.waitForGps}</p>}
        <button
          disabled={!canShareLocation}
          onClick={() =>
            void engine.shareSosLocation(copy.shareTitle, copy.smsPrefix, copy.timeLabel)
          }
        >
          {copy.shareLocation}
        </button>
        <button onClick={() => engine.returnFromSos()}>{copy.backToDrive}</button>
      </fieldset>
    </section>
  );
}

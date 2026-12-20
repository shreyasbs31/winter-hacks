import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { MapViewFactory } from '../src/adapters/map-view';
import type { DriveEngine, EngineSnapshot } from '../src/engine';
import { getStrings } from '../src/i18n';
import { Drive } from '../src/screens/drive';
import { driveLayers } from '../src/screens/drive-layer';

const text = getStrings('en-IN');

const base: EngineSnapshot = {
  screen: 'drive',
  previousScreen: null,
  locale: 'en-IN',
  profile: 'CAR',
  visibilitySetting: 'auto',
  visibilityM: 1000,
  visibilitySource: 'default',
  visibilityFetchedAtMs: null,
  visibilityPending: false,
  fogMode: true,
  speedKmh: 60,
  safeSpeedKmh: 330,
  speedLimitKmh: null,
  mapOpen: false,
  inputLocked: true,
  hasLocation: true,
  gpsHealth: 'ok',
  connectionStatus: 'connected',
  isOnline: true,
  hasTileCoverage: true,
  inTestArea: false,
  simulated: false,
  simulationEnabled: false,
  noMotion: false,
  noMount: false,
  mountSecondsLeft: 0,
  wakeLockFallback: false,
  tabConflict: false,
  pausedNotice: false,
  reducedMotion: false,
  activeAlert: null,
  clearFlashActive: false,
  speedAmberWarning: false,
  beacon: {
    active: false,
    hz: null,
    kind: null,
    warnedCount: 0,
    getOutActive: false,
    startedAtMs: null,
  },
  crashFlow: { countdownS: 15, sosPos: null, crashReportedAtMs: null },
  contacts: [],
  debugOpen: false,
  debugEnabled: false,
  debug: {
    stage: 'local',
    gh5: null,
    match: null,
    stopContext: { expected: false },
    lookAheadM: 0,
    inTestArea: false,
    hasTileCoverage: true,
    outboxCount: 0,
    hazards: [],
    traceRecording: false,
    traceCount: 0,
    replaying: false,
    replayWays: [],
    usingCoreFallback: false,
    erudaLoaded: false,
  },
  errorBanner: null,
  wipeNotice: false,
  appVersion: '0.0.0',
  serverOffsetMs: 0,
};

const alert: EngineSnapshot['activeAlert'] = {
  ref: 'C-01JFX7Q8M3K2W9V4T6R1Y5Z0AB',
  lvl: 'RED',
  kind: 'STOPPED',
  distM: 480,
  isOldOffline: false,
  gpsDegraded: false,
};

const engine = {} as DriveEngine;
const maps: MapViewFactory = () => new Promise(() => undefined);

function html(state: EngineSnapshot): string {
  return renderToStaticMarkup(<Drive engine={engine} state={state} text={text} maps={maps} />);
}

/** The opening tag of the first button whose text contains `label`. */
function buttonTag(markup: string, label: string): string {
  const at = markup.indexOf(label);
  const open = markup.lastIndexOf('<button', at);
  return markup.slice(open, markup.indexOf('>', open) + 1);
}

describe('map view on the Drive screen', () => {
  it('FR-MAP-01 the Map button works at 60 km/h while every other control is locked', () => {
    const markup = html(base);
    expect(buttonTag(markup, text.drive.mapButton)).not.toContain('disabled');
    expect(buttonTag(markup, text.start.settingsButton)).toContain('disabled');
  });

  it('FR-MAP-01 the open map has a working Back button and keeps the speed on screen', () => {
    const markup = html({ ...base, mapOpen: true });
    expect(markup).toContain('class="map-view"');
    expect(buttonTag(markup, text.map.back)).not.toContain('disabled');
    expect(markup).toContain('<strong>60</strong>');
  });

  it('FR-CTX-01 no road map stays off the strip until the first GPS fix', () => {
    const waiting = html({
      ...base,
      hasLocation: false,
      hasTileCoverage: false,
      inputLocked: false,
    });
    expect(waiting).not.toContain(text.status.noMap);
    const missing = html({
      ...base,
      hasLocation: true,
      hasTileCoverage: false,
      inputLocked: false,
    });
    expect(missing).toContain(text.status.noMap);
  });

  it('FR-MAP-06 an alert covers the open map at once', () => {
    const markup = html({ ...base, mapOpen: true, activeAlert: alert });
    expect(markup).toMatch(/<section class="map-view" hidden=""/);
    expect(markup).toContain('role="alert"');
    expect(markup).toContain(text.alert.words.STOPPED);
  });

  it('FR-RES-03 an old offline hazard shows earlier information on the alert', () => {
    const markup = html({
      ...base,
      inputLocked: false,
      activeAlert: { ...alert, kind: 'OLD', lvl: 'AMBER', isOldOffline: true },
    });
    expect(markup).toContain(text.status.earlierInfo);
    expect(markup).toContain(text.alert.words.OLD);
  });

  it.each([
    { activeAlert: null, clearFlashActive: false, mapOpen: true, alertOn: false, map: 'shown' },
    {
      activeAlert: alert,
      clearFlashActive: false,
      mapOpen: true,
      alertOn: true,
      map: 'under_alert',
    },
    { activeAlert: null, clearFlashActive: true, mapOpen: true, alertOn: true, map: 'under_alert' },
    { activeAlert: alert, clearFlashActive: false, mapOpen: false, alertOn: true, map: 'off' },
  ])(
    'FR-MAP-06 alert $alertOn, map $map (clear flash $clearFlashActive)',
    ({ activeAlert, clearFlashActive, mapOpen, alertOn, map }) => {
      expect(driveLayers({ activeAlert, clearFlashActive, mapOpen })).toEqual({
        alert: alertOn,
        map,
      });
    },
  );
});

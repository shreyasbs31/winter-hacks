import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { config } from '@kohra/core/contracts';
import { getStrings, SUPPORTED_LOCALES } from '../src/i18n';

describe('Drive P0 copy and lock rules', () => {
  it('FR-ONB-01 FR-SOS-08 welcome has disclaimer, consent, Agree, and Crash Detection note', () => {
    for (const locale of SUPPORTED_LOCALES) {
      const welcome = getStrings(locale).welcome;
      expect(welcome.agree.length).toBeGreaterThan(0);
      expect(welcome.consentBody.length).toBeGreaterThan(20);
      expect(welcome.disclaimer.length).toBeGreaterThan(20);
      expect(welcome.crashDetectionNote.toLowerCase()).toMatch(/crash detection|क्रैश/);
      expect(JSON.stringify(welcome).toLowerCase()).not.toMatch(/email|password|sign in|log in/);
    }
  });

  it('FR-ONB-02 FR-PRF-01 language and Car/Heavy profile choices exist in both locales', () => {
    expect(SUPPORTED_LOCALES).toEqual(['en-IN', 'hi-IN']);
    for (const locale of SUPPORTED_LOCALES) {
      const copy = getStrings(locale).onboarding;
      expect(copy.languages['en-IN']).toBeTruthy();
      expect(copy.languages['hi-IN']).toBeTruthy();
      expect(copy.profiles.CAR).toBeTruthy();
      expect(copy.profiles.HEAVY).toBeTruthy();
    }
  });

  it('FR-ONB-04 location denied explains how to allow it', () => {
    expect(getStrings('en-IN').start.locationDeniedBody).toMatch(/location/i);
    expect(getStrings('en-IN').start.locationDeniedBody).toMatch(/Start/);
  });

  it('FR-ONB-06 FR-ONB-07 FR-SET-01 input lock is 10 km/h and Drive Mode ends on a 2 s hold', () => {
    expect(config.ui.inputLockKmh).toBe(10);
    expect(config.ui.driveEndHoldS).toBe(2);
  });

  it('FR-SET-01 FR-SET-04 settings expose language, profile, visibility, contacts, privacy and about', () => {
    const settings = getStrings('en-IN').settings;
    expect(settings.privacyTitle.length).toBeGreaterThan(0);
    expect(settings.aboutTitle.length).toBeGreaterThan(0);
    expect(settings.attribution).toContain('OpenStreetMap');
    expect(settings.leavesPhoneItems.length).toBeGreaterThan(0);
    expect(settings.staysOnPhoneItems.join(' ')).toMatch(/contacts/i);
    expect(getStrings('en-IN').onboarding.languageLabel.length).toBeGreaterThan(0);
    expect(getStrings('en-IN').onboarding.profileLabel.length).toBeGreaterThan(0);
  });

  it('FR-SET-03 consent records a version and accepted time', () => {
    const source = readFileSync(new URL('../src/engine/drive-engine.ts', import.meta.url), 'utf8');
    expect(source).toContain('saveConsent({');
    expect(source).toContain('version: 1');
    expect(source).toContain('acceptedAtMs: this.adapters.clock.nowMs()');
  });

  it('FR-SOS-05 at most 3 emergency contacts stay on the phone', () => {
    const source = readFileSync(new URL('../src/engine/drive-engine.ts', import.meta.url), 'utf8');
    expect(source).toContain('.slice(0, 3)');
    expect(getStrings('en-IN').settings.staysOnPhoneItems.join(' ')).toMatch(/contacts/i);
  });

  it('FR-WEB-03 FR-WEB-05 Start says keep KOHRA open; Resume and one driving tab are explained', () => {
    const start = getStrings('en-IN').start;
    expect(start.stayOpenNotice).toMatch(/Keep KOHRA open/);
    expect(start.tabConflictBody).toMatch(/one session/);
    expect(getStrings('en-IN').resume.title.length).toBeGreaterThan(0);
    expect(config.resume.windowMin).toBe(5);
  });

  it('FR-WEB-04 the service worker caches the app shell, clips and tiles', () => {
    const vite = readFileSync(new URL('../vite.config.ts', import.meta.url), 'utf8');
    expect(vite).toContain('VitePWA');
    expect(vite).toContain('mp3');
    expect(vite).toContain('json');
    expect(vite).toContain('navigateFallbackDenylist');
    expect(vite).toContain('/console');
    expect(vite).toContain('runtimeCaching');
    expect(vite).toContain('kohra-tiles');
  });

  it('FR-RES-06 network fault waits 10 s and repeats every 5 minutes', () => {
    expect(config.net.faultAfterS).toBe(10);
    expect(config.net.repeatS).toBe(300);
    expect(getStrings('en-IN').clips.net_lost).toMatch(/No network/);
    expect(getStrings('en-IN').clips.net_back).toMatch(/KOHRA is back/);
  });

  it('FR-ALR-05 FR-WEB-02 Start explains silent-switch playback and permission prompts', () => {
    const start = getStrings('en-IN').start;
    expect(start.stayOpenNotice).toMatch(/music/);
    expect(start.permissionsNote).toMatch(/location, motion, sound/);
  });

  it('FR-RES-04 outbox holds 200 events', () => {
    expect(config.outbox.max).toBe(200);
  });

  it('FR-SOS-02 FR-SOS-03 Are you OK offers I am OK and Get help with a 15 s countdown', () => {
    const copy = getStrings('en-IN').areYouOk;
    expect(copy.title).toMatch(/Are you OK/);
    expect(copy.imOk).toMatch(/OK/);
    expect(copy.getHelp).toMatch(/help/i);
    expect(config.sos.countdownS).toBe(15);
  });

  it('FR-SLF-02 get-out advice waits 30 s and uses the get_out clip', () => {
    expect(config.coach.getOutAfterS).toBe(30);
    expect(getStrings('en-IN').clips.get_out).toMatch(/get out/i);
  });

  it('FR-RES-01 GPS degraded after 3 s or 50 m; lost after 10 s; Fault line after 30 s', () => {
    expect(config.gps.degradedGapS).toBe(3);
    expect(config.gps.degradedAccuracyM).toBe(50);
    expect(config.gps.lostAfterS).toBe(10);
    expect(config.gps.announceAfterS).toBe(30);
    expect(getStrings('en-IN').clips.gps_lost).toMatch(/No GPS/);
    expect(getStrings('en-IN').clips.gps_back).toMatch(/GPS is back/);
    expect(getStrings('en-IN').status.gpsFinding).toMatch(/Finding GPS/);
    expect(getStrings('hi-IN').status.gpsFinding.length).toBeGreaterThan(0);
  });

  it('FR-RES-03 held hazards age to Amber after 5 minutes and drop after 10', () => {
    expect(config.cache.oldS).toBe(300);
    expect(config.cache.dropS).toBe(600);
    expect(getStrings('en-IN').clips.amber_old).toMatch(/Earlier report/);
  });

  it('FR-SET-02 Hindi and English clip sets cover the same IDs with different lines', () => {
    const en = getStrings('en-IN').clips;
    const hi = getStrings('hi-IN').clips;
    expect(Object.keys(hi).sort()).toEqual(Object.keys(en).sort());
    expect(hi.on).not.toBe(en.on);
    expect(hi.clear).not.toBe(en.clear);
  });

  it('FR-WEB-06 SOS falls back to tel, sms and share when native features are missing', () => {
    const sos = getStrings('en-IN').sos;
    expect(sos.call112).toMatch(/112/);
    expect(sos.sendSms).toMatch(/location/i);
    expect(sos.shareLocation).toMatch(/Share/);
  });

  it('FR-ONB-03 Start asks for permissions in the tap and then says KOHRA is on', () => {
    const source = readFileSync(new URL('../src/engine/drive-engine.ts', import.meta.url), 'utf8');
    const start = source.slice(source.indexOf('startDrive('), source.indexOf('finishStartDrive'));
    expect(start).toContain('requestPermission');
    expect(start).toContain('audio.unlock');
    expect(start).toContain('wakeLock.acquire');
    expect(start).toContain('location.watch');
    expect(start.includes('await ')).toBe(false);
    expect(getStrings('en-IN').clips.on).toBe('KOHRA is on.');
    expect(getStrings('hi-IN').clips.on).toContain('चालू');
    const finish = source.slice(
      source.indexOf('finishStartDrive'),
      source.indexOf('beginMountCheck'),
    );
    expect(finish).toContain("clipId: 'on'");
  });

  it('FR-ALR-06 Red alerts flash at 1 Hz unless reduce motion is on', () => {
    const source = readFileSync(new URL('../src/screens/drive.tsx', import.meta.url), 'utf8');
    expect(config.ui.redFlashHz).toBe(1);
    expect(source).toContain("alert?.lvl === 'RED'");
    expect(source).toContain('!state.reducedMotion');
    expect(source).toContain('pulseBorder');
    expect(getStrings('en-IN').alert.words.STOPPED.length).toBeGreaterThan(0);
  });

  it('FR-ALR-10 acknowledgement is published when alert audio starts and carries visibility', () => {
    const source = readFileSync(new URL('../src/engine/drive-engine.ts', import.meta.url), 'utf8');
    const play = source.slice(
      source.indexOf('this.adapters.audio.play({'),
      source.indexOf('publishAck'),
    );
    expect(play).toContain('onStart');
    expect(source).toContain('vis: this.snap.visibilityM');
    expect(source).toContain('publishAck');
  });

  it('FR-SIM-09 debug overlay shows match s, lateral offset and stop context', () => {
    const overlay = readFileSync(new URL('../src/screens/settings.tsx', import.meta.url), 'utf8');
    expect(overlay).toContain('debug.match.sM');
    expect(overlay).toContain('debug.match.lateralM');
    expect(overlay).toContain('debug.stopContext');
    expect(getStrings('en-IN').debug.stopLabel.length).toBeGreaterThan(0);
    expect(getStrings('hi-IN').debug.stopLabel.length).toBeGreaterThan(0);
  });

  it('FR-SIM-09 ?debug=1 loads eruda', () => {
    const engine = readFileSync(new URL('../src/engine/drive-engine.ts', import.meta.url), 'utf8');
    expect(engine).toContain('if (opts?.debugParam) void this.loadEruda()');
  });

  it('FR-SPD-01 offline visibility keeps the last value and shows its age', () => {
    expect(getStrings('en-IN').drive.visAgeMin).toContain('{min}');
    expect(getStrings('hi-IN').drive.visAgeMin).toContain('{min}');
    const drive = readFileSync(new URL('../src/screens/drive.tsx', import.meta.url), 'utf8');
    expect(drive).toContain('visibilityFetchedAtMs');
    expect(drive).toContain('visAgeMin');
  });

  it('FR-SLF-01 CRASH plays the beacon line', () => {
    const source = readFileSync(new URL('../src/engine/drive-engine.ts', import.meta.url), 'utf8');
    const enter = source.slice(
      source.indexOf('private enterBeaconMode'),
      source.indexOf('reportCrash'),
    );
    expect(enter).toContain("clipId: 'beacon'");
    expect(enter).not.toContain("kind !== 'CRASH'");
  });

  it('FR-SOS-02 Are you OK repeats a tone until the driver answers', () => {
    const source = readFileSync(new URL('../src/engine/drive-engine.ts', import.meta.url), 'utf8');
    const flow = source.slice(
      source.indexOf('private startAreYouOkFlow'),
      source.indexOf('confirmImOk'),
    );
    expect(flow).toContain('setBeepInterval(config.alert.beepMsAt500)');
    expect(source).toContain('confirmImOk');
    expect(source.slice(source.indexOf('confirmImOk():'), source.indexOf('getHelp():'))).toContain(
      'setBeepInterval(null)',
    );
  });

  it('FR-ALR-08 an expired spoken alert plays road clear', () => {
    const source = readFileSync(new URL('../src/engine/drive-engine.ts', import.meta.url), 'utf8');
    expect(source).toContain('if (!liveRefs.has(ref)) this.maybeDismissAndClear(ref)');
  });

  it('FR-RES-02 the phone holds fast-path hazards until cleared or expired', () => {
    const source = readFileSync(new URL('../src/engine/drive-engine.ts', import.meta.url), 'utf8');
    expect(source).toContain('heldFastHazards.set');
    expect(source).toContain("p.type === 'RESUMED'");
    expect(source).toContain('heldFastHazards.delete');
    expect(source).toContain('expiresAtMs');
  });
});

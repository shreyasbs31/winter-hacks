import type { MapViewFactory } from './adapters/map-view';
import type { DriveEngine } from './engine';
import { getStrings } from './i18n';
import { AreYouOk, Drive, Sos } from './screens/drive';
import {
  LanguageProfile,
  MountCheck,
  Start,
  Welcome,
  type ScreenProps,
} from './screens/onboarding';
import { DebugOverlay, Settings } from './screens/settings';
import { useDrive } from './store/use-drive';

function screen(props: ScreenProps) {
  switch (props.state.screen) {
    case 'loading':
      return null;
    case 'welcome':
      return <Welcome {...props} />;
    case 'onboarding':
      return <LanguageProfile {...props} />;
    case 'resume':
    case 'start':
      return <Start {...props} />;
    case 'mount_check':
      return <MountCheck {...props} />;
    case 'beacon':
    case 'drive':
      return <Drive {...props} />;
    case 'are_you_ok':
      return <AreYouOk {...props} />;
    case 'sos':
      return <Sos {...props} />;
    case 'settings':
      return <Settings {...props} />;
  }
}

export function App({
  engine,
  maps,
}: {
  readonly engine: DriveEngine;
  readonly maps?: MapViewFactory;
}) {
  const state = useDrive(engine);
  const text = getStrings(state.locale);
  const props = { engine, state, text, maps };
  return (
    <main lang={state.locale}>
      {screen(props)}
      {state.debugEnabled && !state.debugOpen && state.screen !== 'are_you_ok' && (
        <button
          className="debug-toggle"
          disabled={state.inputLocked}
          onClick={() => engine.openDebugOverlay()}
        >
          {text.start.debugButton}
        </button>
      )}
      {state.debugOpen && state.screen !== 'are_you_ok' && <DebugOverlay {...props} />}
    </main>
  );
}

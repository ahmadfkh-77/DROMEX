/** Starts the website: who is this, then the app's own screens. */
import { Component, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { ActivityIndicator, View } from 'react-native';

import { sessionOutcome } from '../../apps/web/src/signin/machine';
import { DromexApp } from '../../../src/ui/DromexApp';
import { colors } from '../../../src/ui/theme';
import { person } from './person';
import { isAsking, onSignedOut, request } from './server';
import { forgetSettings, loadSettings, sendLastSettings, settingsAreWaiting } from './shims/kv-store';
import { SignIn, Words } from './SignIn';

/** The page goes away on purpose, so the browser does not have to ask. */
let leaving = false;

type State = { at: 'looking' } | { at: 'signIn' } | { at: 'app' } | { at: 'notOwner'; name: string } | { at: 'failed' };

/** Who is signed in here, by the server's own word. */
async function look(): Promise<State> {
  const outcome = sessionOutcome(await request('GET', '/api/session'));
  if (outcome.kind === 'ended') return { at: 'signIn' };
  if (outcome.kind === 'failed') return { at: 'failed' };
  if (!outcome.isOwner) return { at: 'notOwner', name: outcome.name };
  person.name = outcome.name;
  person.email = outcome.email;
  await loadSettings();
  return { at: 'app' };
}

function Website() {
  const [state, setState] = useState<State>({ at: 'looking' });
  /** Somebody who was signed out in the middle of the work. The page behind stays as it is. */
  const [again, setAgain] = useState(false);
  const waiting = useRef<Array<() => void>>([]);

  const start = useCallback(() => {
    setState({ at: 'looking' });
    look().then(setState, () => setState({ at: 'failed' }));
  }, []);

  useEffect(() => {
    onSignedOut(
      () =>
        new Promise((done) => {
          waiting.current.push(done);
          setAgain(true);
        }),
    );
    start();
  }, [start]);

  const back = useCallback(async () => {
    const outcome = sessionOutcome(await request('GET', '/api/session'));
    // Somebody else on the same computer: their own settings and their own unfinished work.
    if (outcome.kind !== 'active' || !outcome.isOwner || outcome.email !== person.email) {
      forgetSettings();
      leaving = true;
      return window.location.reload();
    }
    setAgain(false);
    for (const done of waiting.current.splice(0)) done();
  }, []);

  if (state.at === 'looking')
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background }}>
        <ActivityIndicator size="large" color={colors.brand} />
      </View>
    );
  if (state.at === 'signIn') return <SignIn onSignedIn={start} />;
  if (state.at === 'notOwner') return <Words title={`Hello ${state.name}`} text="Your account cannot use the website yet. Speak to the Owner." action="Sign out" onPress={() => void request('POST', '/api/auth/sign-out', {}).then(start)} />;
  if (state.at === 'failed') return <Words title="No connection" text="The DROMEX server does not answer. Check the internet and try again." action="Try again" onPress={start} />;
  return (
    <>
      <DromexApp />
      {again ? <SignIn again onSignedIn={() => void back()} /> : null}
    </>
  );
}

class Failure extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? <Words title="DROMEX could not continue" text="What was saved is safe. Open the page again to go on." action="Open again" onPress={() => window.location.reload()} /> : this.props.children;
  }
}

// What was changed a moment ago is sent before the page is gone, and a save on its way is not cut off without a question.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') sendLastSettings();
});
window.addEventListener('pagehide', sendLastSettings);
window.addEventListener('beforeunload', (event) => {
  if (!leaving && (isAsking() || settingsAreWaiting())) event.preventDefault();
});

createRoot(document.getElementById('root')!).render(
  <Failure>
    <Website />
  </Failure>,
);

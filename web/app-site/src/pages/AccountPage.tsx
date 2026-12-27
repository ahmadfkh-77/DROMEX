/** Who is signed in on the website, and signing out. It stands in place of the phone's cloud page. */
import { useState } from 'react';
import { ScrollView, StyleSheet, Text } from 'react-native';

import { signOutOutcome } from '../../../apps/web/src/signin/machine';
import { AppButton, AppCard, Feedback, PageHeader } from '../../../../src/ui/components/AppPrimitives';
import { colors } from '../../../../src/ui/theme';
import { person } from '../person';
import { request } from '../server';
import { sendSettings } from '../shims/kv-store';

export function AccountCloudScreen({ onBack }: { onBack?: () => void }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  async function signOut() {
    setBusy(true);
    setFailed(false);
    await sendSettings();
    const outcome = signOutOutcome(await request('POST', '/api/auth/sign-out', {}));
    // The whole page goes, so that nothing of this person stays on the screen or in the memory.
    if (outcome.kind === 'signedOut') window.location.replace('/');
    else {
      setBusy(false);
      setFailed(true);
    }
  }
  return (
    <ScrollView contentContainerStyle={styles.content}>
      <PageHeader eyebrow="SETUP" title="Account" onBack={onBack} />
      <AppCard tone="navy" title={person.name}>
        <Text style={styles.onCard}>{person.email}</Text>
      </AppCard>
      {failed ? <Feedback kind="error">Sign-out could not be confirmed. You may still be signed in. Try again.</Feedback> : null}
      <Text style={styles.text}>Sign out when you are finished, above all on a computer that other people use.</Text>
      <AppButton label="Sign out" busy={busy} disabled={busy} onPress={() => void signOut()} />
    </ScrollView>
  );
}
const styles = StyleSheet.create({ content: { padding: 20, paddingBottom: 44, gap: 16 }, onCard: { color: '#FFF', fontSize: 14, lineHeight: 21 }, text: { color: colors.muted, fontSize: 14, lineHeight: 21 } });

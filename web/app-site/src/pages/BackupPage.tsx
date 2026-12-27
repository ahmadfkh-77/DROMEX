/** On the website nobody makes a backup by hand: the server does it. */
import { ScrollView, StyleSheet, Text } from 'react-native';

import { AppCard, PageHeader } from '../../../../src/ui/components/AppPrimitives';
import { colors } from '../../../../src/ui/theme';

export function BackupRestoreScreen({ onBack }: { onBack: () => void }) {
  return (
    <ScrollView contentContainerStyle={styles.content}>
      <PageHeader eyebrow="SETUP" title="Backups" onBack={onBack} />
      <AppCard tone="navy" title="The server makes the backups">
        <Text style={styles.onCard}>Everything you save on the website is on the DROMEX server. The server makes an encrypted backup of it every half hour, and before every update.</Text>
      </AppCard>
      <Text style={styles.text}>You do not have to do anything here. An older backup can only be put back on the server itself.</Text>
      <Text style={styles.text}>The backup file of a phone or a laptop is made on that phone or laptop.</Text>
    </ScrollView>
  );
}
const styles = StyleSheet.create({ content: { padding: 20, paddingBottom: 44, gap: 16 }, onCard: { color: '#FFF', fontSize: 14, lineHeight: 21 }, text: { color: colors.muted, fontSize: 14, lineHeight: 21 } });

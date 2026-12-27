/** How printing works in a browser. */
import { ScrollView, StyleSheet, Text } from 'react-native';

import { AppCard, PageHeader } from '../../../../src/ui/components/AppPrimitives';
import { colors } from '../../../../src/ui/theme';

export function BluetoothPrinterScreen({ onBack }: { onBack: () => void }) {
  return (
    <ScrollView contentContainerStyle={styles.content}>
      <PageHeader eyebrow="SETUP" title="Printing" onBack={onBack} />
      <AppCard tone="navy" title="The print window of the browser">
        <Text style={styles.onCard}>Every Print and Share PDF button opens it. There you choose a printer, or “Save as PDF” to keep a file.</Text>
      </AppCard>
      <Text style={styles.text}>For a receipt, choose the receipt printer that is installed on this computer, and the paper width (58 or 80 mm) on the receipt itself.</Text>
      <Text style={styles.text}>A Bluetooth printer that belongs to a phone is used from the DROMEX app on that phone.</Text>
    </ScrollView>
  );
}
const styles = StyleSheet.create({ content: { padding: 20, paddingBottom: 44, gap: 16 }, onCard: { color: '#FFF', fontSize: 14, lineHeight: 21 }, text: { color: colors.muted, fontSize: 14, lineHeight: 21 } });

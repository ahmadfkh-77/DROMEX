import { Suspense } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { SQLiteProvider } from 'expo-sqlite';

import { prepareDatabase } from './src/data/sharing/prepare';
import { ReceiptCaptureHost } from './src/ui/components/ReceiptCaptureHost';
import { DromexApp } from './src/ui/DromexApp';
import { colors } from './src/ui/theme';

function DatabaseFallback() {
  return (
    <View style={styles.fallback}>
      <ActivityIndicator size="large" color={colors.brand} />
    </View>
  );
}

export default function App() {
  return (
    <Suspense fallback={<DatabaseFallback />}>
      <SQLiteProvider databaseName="dromex.db" onInit={prepareDatabase} useSuspense>
        <DromexApp />
        <ReceiptCaptureHost />
      </SQLiteProvider>
    </Suspense>
  );
}

const styles = StyleSheet.create({
  fallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.background,
  },
});


import { useEffect, useRef, useState } from 'react';
import { StyleSheet, TurboModuleRegistry, View } from 'react-native';

import { onceOnly, registerSlipCapturer } from '../../services/receiptPrint';
import type { SlipBlock } from '../../services/receiptSlip';
import { ReceiptSlipView } from './ReceiptSlipView';

type Job = { id: number; blocks: SlipBlock[]; dots: number; photograph: () => void };

/**
 * DEC-562. Mounted once at the app root. Draws one receipt segment far off the screen, photographs it, and removes
 * it. view-shot is loaded only when a picture is wanted and only if its native part is in this build: importing it
 * without that part would crash.
 */
export function ReceiptCaptureHost() {
  const [job, setJob] = useState<Job | null>(null);
  const view = useRef<View>(null);
  const jobs = useRef(0);

  useEffect(() => registerSlipCapturer((blocks, dots) => {
    const id = ++jobs.current;
    const result = new Promise<string>((done, fail) => {
      if (!TurboModuleRegistry.get('RNViewShot')) { fail(new Error('Picture receipts are not included in this installed build.')); return; }
      // Two frames after layout, so the text has been drawn into the view before it is photographed. Once per job:
      // layout can be reported again.
      const photograph = onceOnly(() => requestAnimationFrame(() => requestAnimationFrame(() => {
        try {
          const { captureRef } = require('react-native-view-shot') as typeof import('react-native-view-shot');
          // No width or height here: the library's raw path is wrong when it rescales.
          captureRef(view, { format: 'raw', result: 'base64' }).then(done, fail);
        } catch (cause) { fail(cause); }
      })));
      setJob({ id, blocks, dots, photograph });
    });
    return { result, cancel: () => setJob(current => (current?.id === id ? null : current)) };
  }), []);

  if (!job) return null;
  return (
    <View style={styles.offScreen} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View key={job.id} ref={view} collapsable={false} onLayout={job.photograph}>
        <ReceiptSlipView blocks={job.blocks} dots={job.dots} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({ offScreen: { position: 'absolute', top: 0, left: -10000 } });

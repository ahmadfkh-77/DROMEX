/** Space to leave above the app so its first bar is not drawn under the Android status bar (DEC-591 D0).
 * React Native's SafeAreaView adds no top inset on Android; iOS handles it itself, and the laptop (web) build has no status bar. */
export function topInset(os: string, statusBarHeight: number | null | undefined): number {
  if (os !== 'android') return 0;
  return typeof statusBarHeight === 'number' && statusBarHeight > 0 ? statusBarHeight : 0;
}

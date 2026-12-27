/** What the app's own screens get when they import 'react-native'. */
import { Platform as WebPlatform, PixelRatio as WebPixelRatio } from 'react-native-web';

import { alert } from './alert';

export * from 'react-native-web';

export const Alert = { alert };
// It answers as Android, so that the screens are the ones of the phone.
export const Platform = {
  ...WebPlatform,
  OS: 'android' as const,
  Version: 34,
  constants: {},
  select: <T>(choices: { android?: T; native?: T; default?: T }): T | undefined => ('android' in choices ? choices.android : 'native' in choices ? choices.native : choices.default),
};
export const PixelRatio = { ...WebPixelRatio, get: () => 1 };

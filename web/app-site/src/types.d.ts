/** react-native-web ships no types of its own; the app's screens are typed against React Native. */
declare module 'react-native-web';
declare module 'react-dom/client';
declare module '*.png' {
  const address: string;
  export default address;
}

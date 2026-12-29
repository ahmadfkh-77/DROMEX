/**
 * DEC-737. The app for trying, "DROMEX Test": the same app beside the real one, with another name and icon and with records
 * of its own. Fixed when it is built (scripts/make-test-app.mjs); nothing on a device changes it later.
 */
export const isTestApp=process.env.EXPO_PUBLIC_DROMEX_TEST_APP==='yes';

/** The test app shares with a server for trying. A backup of the real app would bring the real records there. */
export const NO_BACKUPS_HERE='Switched off in the test app. A backup of your real app holds your real records. The test app does not open it, so they cannot go to the server by mistake.';

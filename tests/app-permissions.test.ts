import {readFileSync} from 'node:fs';
import {describe,expect,it} from 'vitest';

/** Findings S5 and S6 of the security check of 2026-12-28 (DEC-732): both belong in the next phone version. */
const {expo}=JSON.parse(readFileSync('app.json','utf8')) as {expo:{android:{allowBackup?:boolean;permissions:string[]};plugins:Array<string|[string,Record<string,unknown>]>}};
describe('what the phone app asks of Android',()=>{
  it('does not let Android copy the records into the Google account',()=>{expect(expo.android.allowBackup).toBe(false);});
  it('does not ask for the microphone, neither itself nor through the camera part',()=>{
    expect(expo.android.permissions).not.toContain('android.permission.RECORD_AUDIO');
    const picker=expo.plugins.find(each=>Array.isArray(each)&&each[0]==='expo-image-picker')as[string,Record<string,unknown>];
    expect(picker[1].microphonePermission).toBe(false);
  });
  it('still asks for the printer and the camera',()=>{
    expect(expo.android.permissions).toEqual(['android.permission.BLUETOOTH','android.permission.BLUETOOTH_ADMIN','android.permission.BLUETOOTH_SCAN','android.permission.BLUETOOTH_CONNECT','android.permission.ACCESS_FINE_LOCATION']);
    expect(JSON.stringify(expo.plugins)).toContain('Allow DROMEX to photograph project work');
  });
});

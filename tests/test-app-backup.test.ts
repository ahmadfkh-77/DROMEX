import {beforeEach,describe,expect,it,vi} from 'vitest';

/** DEC-737. A backup of the real app holds the real records; opened in the test app, they would go to the server. */
const pick=vi.fn(async()=>({canceled:false,assets:[{uri:'file:///real.dromexbackup',name:'real.dromexbackup'}]})),read=vi.fn(async()=>{throw new Error('read');});
vi.mock('react-native',()=>({Platform:{OS:'android'}}));
vi.mock('expo-crypto',()=>({randomUUID:()=>'backup-id',getRandomBytes:(size:number)=>new Uint8Array(size)}));
vi.mock('expo-document-picker',()=>({getDocumentAsync:pick}));
vi.mock('expo-sharing',()=>({}));
vi.mock('expo-sqlite/kv-store',()=>({default:{getAllKeys:async()=>[],multiGet:async()=>[]}}));
vi.mock('expo-sqlite',()=>({}));
vi.mock('expo-file-system/legacy',()=>({documentDirectory:'file:///app/',makeDirectoryAsync:async()=>undefined,deleteAsync:async()=>undefined,moveAsync:async()=>undefined,StorageAccessFramework:{requestDirectoryPermissionsAsync:async()=>({granted:true,directoryUri:'content://folder'})}}));
vi.mock('../src/services/backup/BackupFiles',()=>({readBytes:read,writeBytes:async()=>undefined,saveToSafDirectory:async(_:string,name:string)=>`content://folder/${name}`}));
vi.mock('../src/services/backup/BackupArchive',()=>({createBackupArchive:async()=>({bytes:new Uint8Array(4),manifest:{}}),previewFromManifest:()=>({})}));
vi.mock('../src/services/backup/BackupCrypto',()=>({encryptBackupBytes:async()=>new Uint8Array(4),pause:async()=>undefined,validateNewBackupPassword:()=>undefined}));

const repository=async(testApp:string)=>{vi.resetModules();vi.stubEnv('EXPO_PUBLIC_DROMEX_TEST_APP',testApp);const{SqliteBackupRepository}=await import('../src/data/repositories/SqliteBackupRepository');return new SqliteBackupRepository({} as never);};
const file={uri:'file:///real.dromexbackup',name:'real.dromexbackup'};
beforeEach(()=>{pick.mockClear();read.mockClear();});

describe('backups in the test app',()=>{
  it('opens none, by no way, and does not even look into the file',async()=>{
    const backups=await repository('yes');
    await expect(backups.selectBackup()).rejects.toThrow('Switched off in the test app');
    await expect(backups.inspectBackup(file,'password of it')).rejects.toThrow('Switched off in the test app');
    await expect(backups.restoreBackup(file,'password of it','another password')).rejects.toThrow('Switched off in the test app');
    expect(pick).not.toHaveBeenCalled();expect(read).not.toHaveBeenCalled();
  });
  it('makes its own with a name that nobody takes for a real one',async()=>{
    expect((await(await repository('yes')).exportToSelectedFolder('a long password')).filename).toMatch(/^DROMEX-TEST-Backup-/);
  });
});
describe('backups in the real app',()=>{
  it('stay as they were',async()=>{
    const backups=await repository('');
    expect(await backups.selectBackup()).toEqual(file);
    await expect(backups.inspectBackup(file,'password of it')).rejects.toThrow('read');
    expect((await backups.exportToSelectedFolder('a long password')).filename).toMatch(/^DROMEX-Backup-/);
  });
});

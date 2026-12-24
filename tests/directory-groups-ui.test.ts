import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';

import {describe,expect,it} from 'vitest';

const read=(path:string)=>readFileSync(resolve(__dirname,'..',path),'utf8').replace(/\r\n/g,'\n');
const component=(name:string)=>read(`src/ui/components/${name}.tsx`);
const screen=(name:string)=>read(`src/ui/screens/${name}.tsx`);

/** DEC-563. Screens of the directory groups, checked as source like the other screen tests. */
describe('directory group screens',()=>{
  it('is wired once in the application shell',()=>{
    const app=read('src/ui/DromexApp.tsx');
    expect(app).toContain('new SqliteDirectoryGroupRepository(db)');
    expect(app).toContain('<DirectoryGroupsProvider repository={directoryGroupRepository}>{content}</DirectoryGroupsProvider>');
    expect(app).toMatch(/<CustomDirectoriesScreen [^\n]*?loads=\{loadRepository\} groups=\{directoryGroupRepository\}/);
  });

  it('chooses Belongs to inside the sheet and lists directories under headings',()=>{
    const list=screen('CustomDirectoriesScreen');
    expect(list).toContain('<InlineSelect label="Belongs to *"');
    expect(list).toContain("{id:'title',label:'New title...'}");
    expect(list).toContain('label="Title name *"');
    expect(list).toContain('directoryListSections(directories)');
    expect(component('DirectoryParts')).not.toContain('<Modal');
  });

  it('adds, chooses and previews inside a group directory without saving before confirm',()=>{
    const view=component('GroupDirectoryView');
    expect(view).toContain('label={`Add new ${one}`}');
    expect(view).toContain('label={`Choose existing ${many}`}');
    expect(view).toContain('label={`Move into ${title}`}');
    expect(view).not.toContain('moveEntries');
    const preview=component('MovePreviewSheet');
    expect(preview).toContain('previewEntryMove(directory.id,entryIds,plates)');
    expect(preview.match(/moveEntries\(directory\.id/g)).toHaveLength(1);
    expect(preview).toContain('Number plate *');
  });

  it('confirms a bulk move and only selects what is shown',()=>{
    const bulk=component('BulkMoveView');
    expect(bulk).toContain('new Set(visible.map(item=>item.id))');
    expect(bulk).toContain('fittingGroups(groups,shapes)');
    expect(bulk).toContain('Alert.alert(words.title,words.message');
    expect(screen('PeopleEquipmentScreen')).toContain('moveRecordsToGroup(kind,ids,groupId)');
  });

  it('uses the grouped picker everywhere a saved person, truck or machine is picked',()=>{
    for(const source of [
      screen('MakeReceiptScreen'),component('LoadCorrectionForm'),screen('QuarryPurchasesScreen'),component('SupplierLoadCorrectionPage'),
      screen('WasteDumpScreen'),screen('ReportsScreen'),component('fuel/FuelFillForm'),screen('FuelTrackingScreen'),component('BitumenFillPanels'),
    ])expect(source).toContain('<RecordSelect');
    expect(screen('AttendanceScreen')).toContain('sectionRecords');
    expect(component('RecordSelect')).toContain('GroupedSearchableSelect eyebrow=');
    expect(component('RecordSelect')).not.toContain('startOpen');
    expect(component('GroupedSearchableSelect')).not.toContain('startOpen');
    expect(component('GroupedSearchableSelect')).toContain('const expanded=searching||toggled.has(group.id)');
    expect(component('GroupedSearchableSelect')).toContain('function changeSearch');
    expect(component('GroupedSearchableSelect')).toContain('topInset(Platform.OS,StatusBar.currentHeight)');
  });

  it('puts Truck above Driver on Make Receipt',()=>{
    const receipt=screen('MakeReceiptScreen');
    const step=receipt.slice(receipt.indexOf('WHO CARRIED IT'));
    expect(step.indexOf('label="Truck')).toBeGreaterThan(-1);
    expect(step.indexOf('label="Truck')).toBeLessThan(step.indexOf('label="Driver'));
    expect(receipt).toContain('FILLED FROM LAST TRIP');
    // Both ways of changing the truck respect a drawn signature.
    expect(receipt.match(/signed: draft\.driverSignaturePaths\.length > 0/g)).toHaveLength(2);
  });

  it('draws no side stripes on the directory screens or picker headings',()=>{
    for(const source of [
      screen('CustomDirectoriesScreen'),screen('PeopleEquipmentScreen'),component('PeopleDirectory'),component('GroupedSearchableSelect'),
      component('DirectoryParts'),component('GroupDirectoryView'),component('ChooseExistingSheet'),component('MovePreviewSheet'),
      component('EquipmentSheet'),component('BulkMoveView'),
    ])expect(source).not.toMatch(/border(Left|Right|Start|End)(Width|Color)/);
  });
});

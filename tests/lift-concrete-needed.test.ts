import {DatabaseSync} from 'node:sqlite';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {afterEach, describe, expect, it} from 'vitest';

import {migrateDatabase} from '../src/data/database/migrations';
import {SqliteConstructionLiftRepository} from '../src/data/repositories/SqliteConstructionLiftRepository';
import {SqliteWallRepository} from '../src/data/repositories/SqliteWallRepository';
import {buildLiftDiagram, liftDiagramLiftFrom, withPreviewedStone} from '../src/domain/constructionLiftDiagram';
import {buildLiftReportGroup, liftHistoryEvents} from '../src/domain/constructionLiftReport';
import type {Foundation} from '../src/domain/foundations';
import type {LinkedFoundationActivity, LinkedWallWork, ReportProject} from '../src/domain/projectReports';
import {concreteEntry, liftMaterialText, liftTotalsText, stoneEntry} from '../src/domain/liftEntry';
import * as lifts from '../src/domain/wallConstructionLift';
import type {ConcreteMatrixPhaseDraft, ConstructionLift, StonePhaseDraft, VolumeDimensions} from '../src/domain/wallConstructionLift';
import {calculateVolumeSnapshot} from '../src/domain/wallConstructionLift';
import {constructionLiftRows} from '../src/services/dailyReportWorkbookCore';
import {wallConstructionSectionHtml} from '../src/services/projectReportWasteTemplate';

/**
 * DEC-602. Concrete needed = net lift volume − rocks used, where the rocks used are the final
 * quantity when one is recorded and the calculated volume otherwise. Every case runs through the real
 * repository and the real exports, for a foundation and for a wall.
 */
class TestDatabase {
  readonly raw: DatabaseSync;
  constructor(target = ':memory:') { this.raw = new DatabaseSync(target); }
  execAsync(sql: string) { this.raw.exec(sql); return Promise.resolve(); }
  getFirstAsync<T>(sql: string, ...params: unknown[]) { return Promise.resolve((this.raw.prepare(sql).get(...params as never[]) ?? null) as T | null); }
  getAllAsync<T>(sql: string, ...params: unknown[]) { return Promise.resolve(this.raw.prepare(sql).all(...params as never[]) as T[]); }
  runAsync(sql: string, ...params: unknown[]) { const result = this.raw.prepare(sql).run(...params as never[]); return Promise.resolve({changes: Number(result.changes), lastInsertRowId: Number(result.lastInsertRowid)}); }
  async withTransactionAsync(action: () => Promise<void>) { this.raw.exec('BEGIN'); try { await action(); this.raw.exec('COMMIT'); } catch (cause) { this.raw.exec('ROLLBACK'); throw cause; } }
  close() { this.raw.close(); }
}

const NOW = '2026-09-18T00:00:00.000Z', DAY = '2099-01-01';
const databases: TestDatabase[] = [], tempFiles: string[] = [];
afterEach(() => {
  for (const database of databases.splice(0)) { try { database.close(); } catch { /* already closed */ } }
  for (const file of tempFiles.splice(0)) fs.rmSync(file, {force: true});
});

/** A box 10 m long and 1 m high, so its thickness in metres ×10 is its volume: box(10) is a 10 m³ lift. */
const box = (volumeM3: number): VolumeDimensions => ({lengthM: 10, heightM: 1, bottomThicknessM: volumeM3 / 10, topThicknessM: volumeM3 / 10, deductionM3: 0});
const stone = (overrides: Partial<StonePhaseDraft> = {}): StonePhaseDraft => ({calculationDimensions: null, actualStoneQuantityM3: null, manualOverride: false, workDate: '2026-09-02', position: null, offsets: null, notes: '', ...overrides});
const concrete = (overrides: Partial<ConcreteMatrixPhaseDraft> = {}): ConcreteMatrixPhaseDraft => ({calculationMethod: 'estimated_matrix', independentDimensions: null, actualReadyMixQuantityM3: null, manualOverride: false, purpose: 'structural', workDate: '2026-09-03', notes: '', ...overrides});
const project: ReportProject = {id: 'road', name: 'Mountain Road', customerName: 'Road Co', location: 'Aley', status: 'active'};

async function setup(parentType: 'foundation' | 'wall') {
  const db = new TestDatabase(); databases.push(db);
  await migrateDatabase(db as never);
  db.raw.exec(`
    INSERT INTO customers (id,customer_type,name,is_own_company,is_active,created_at,updated_at) VALUES ('customer','company','Road Co',0,1,'${NOW}','${NOW}');
    INSERT INTO projects (id,customer_id,name,location,status,created_at,updated_at,is_archived) VALUES ('road','customer','Mountain Road','Aley','active','${NOW}','${NOW}',0);
  `);
  const walls = new SqliteWallRepository(db as never), repository = new SqliteConstructionLiftRepository(db as never);
  const section = await walls.createConstructionSection({projectId: 'road', name: 'Section A', location: '', description: ''});
  const foundation = await walls.createFoundation({
    projectId: 'road', constructionSectionId: section.id, reference: 'Foundation A', location: '', lengthM: 10, heightM: 4,
    bottomThicknessM: 1, topThicknessM: 1, deductionM3: 0, materialType: null, concretePurpose: null,
    customPurposeId: null, quantity: null, quantityUnit: null, manualOverride: false, consumptionDate: null, notes: '',
  });
  const wall = await walls.saveWall({
    projectId: 'road', name: 'Wall A', system: 'cyclopean_concrete', purpose: 'retaining', lengthM: 10, heightM: 4,
    bottomThicknessM: 1, topThicknessM: 1, deductionM3: 0, allowancePercent: 0, notes: '', foundationId: foundation.id,
  });
  const parentId = parentType === 'foundation' ? foundation.id : wall.id;
  const addLift = (sequence = 1, volume = 10) => repository.createLift({parentType, parentId, sequence, reference: `Lift ${sequence}`, startElevationM: sequence - 1, geometry: box(volume), notes: ''});
  const reconcile = () => parentType === 'foundation' ? repository.reconcileFoundation(parentId) : repository.reconcileWall(parentId);
  const list = (source = repository) => parentType === 'foundation' ? source.listLiftsForFoundation(parentId) : source.listLiftsForWall(parentId);

  /** The same lifts as the Daily Report PDF and workbook receive them. */
  const exportsOf = async (source = repository) => {
    const group = buildLiftReportGroup({parentType, parentId, parentReference: 'Parent', parentNetVolumeM3: 40, lifts: await list(source), asOf: DAY});
    const foundationRecord = foundation as Foundation;
    const wallWork: LinkedWallWork[] = parentType === 'wall' ? [{
      wallId: wall.id, wallName: 'Wall A', system: 'cyclopean_concrete', purpose: 'retaining', lengthM: 10, heightM: 4, bottomThicknessM: 1, topThicknessM: 1,
      netVolumeM3: 40, plannedVolumeM3: 40, layers: [], entries: [], foundation: null, constructionSectionName: 'Section A', foundationEvents: [],
      foundationStatusAsOf: null, foundationComposition: null, foundationLifts: null, wallLifts: group, foundationLegacyStage: null,
    }] : [];
    const activity: LinkedFoundationActivity[] = parentType === 'foundation'
      ? [{foundation: foundationRecord, constructionSectionName: 'Section A', foundationEvents: [], foundationStatusAsOf: 'planned', composition: null, lifts: group, legacyStage: null}] : [];
    return {group, html: wallConstructionSectionHtml(wallWork, activity), rows: constructionLiftRows(wallWork, activity, project, DAY)};
  };
  return {db, repository, addLift, reconcile, list, exportsOf};
}

/** The report text without the drawings, which repeat the same words and would hide a missing line. */
const withoutDrawings = (html: string) => html.replace(/<svg[\s\S]*?<\/svg>/g, '');
const variance = (lift: ConstructionLift) => lifts.describeConcreteVariance(lifts.liftConcreteVariance(lift)!);

describe.each(['foundation', 'wall'] as const)('concrete needed on a %s lift', parentType => {
  it('a) lift 10, typed rocks 6, no calculator: needs 4, and a real 4 matches', async () => {
    const {repository, addLift, reconcile, exportsOf} = await setup(parentType);
    const lift = await addLift();
    const withRocks = await repository.saveStonePhase(lift.id, stone({actualStoneQuantityM3: 6, manualOverride: true}));
    if (parentType === 'foundation') expect((await exportsOf()).html).toContain('Stone 6.00 m³ &middot; Concrete not recorded yet');
    expect(lifts.concreteNeededM3(withRocks)).toBe(4);
    const done = await repository.saveConcreteMatrixPhase(lift.id, concrete({actualReadyMixQuantityM3: 4}));
    expect(done.concretePhase!.estimatedMatrixVolumeM3).toBe(4);
    expect(variance(done)).toBe('Matches');
    expect(await reconcile()).toMatchObject({totalRocksUsedM3: 6, totalEstimatedConcreteM3: 4, totalActualReadyMixM3: 4, totalVarianceM3: 0});
    const {html, rows} = await exportsOf();
    expect(html).toContain('Concrete needed 4.00 m³');
    expect(html).toContain('Ready Mix 4.00 m³');
    expect(html).toContain('Matches');
    if (parentType === 'foundation') expect(html).toContain('Stone 6.00 m³ &middot; Concrete 4.00 m³');
    expect(rows[0]).toMatchObject({'Concrete Needed m³': 4, 'Actual Ready Mix m³': 4, 'Concrete Variance m³': 0});
    expect(buildLiftDiagram(liftDiagramLiftFrom(done)).svg).toContain('Matches');
  });

  it('b) calculator 5, final rocks 6: the final quantity decides, needs 4', async () => {
    const {repository, addLift} = await setup(parentType);
    const lift = await addLift();
    const saved = await repository.saveStonePhase(lift.id, stone({calculationDimensions: box(5), actualStoneQuantityM3: 6, manualOverride: true}));
    expect(lifts.rocksUsedM3(saved.stonePhase)).toBe(6);
    expect(lifts.concreteNeededM3(saved)).toBe(4);
    expect(liftDiagramLiftFrom(saved).estimatedConcreteM3).toBe(4);
  });

  it('c) calculator only, 6: needs 4', async () => {
    const {repository, addLift} = await setup(parentType);
    const lift = await addLift();
    const saved = await repository.saveStonePhase(lift.id, stone({calculationDimensions: box(6)}));
    expect(lifts.concreteNeededM3(saved)).toBe(4);
  });

  it('d) a recorded zero counts as zero, even beside a calculator: needs 10', async () => {
    const {repository, addLift, reconcile, exportsOf} = await setup(parentType);
    const lift = await addLift();
    const saved = await repository.saveStonePhase(lift.id, stone({calculationDimensions: box(5), actualStoneQuantityM3: 0, manualOverride: true}));
    expect(lifts.concreteNeededM3(saved)).toBe(10);
    expect(await reconcile()).toMatchObject({totalRocksUsedM3: 0, totalEstimatedConcreteM3: 10});
    // A total must not fall back to the calculator when a real zero was typed.
    expect((await exportsOf()).html).toContain('Stone 0.00 m³ &middot; Concrete needed 10.00 m³');
  });

  it('e) rocks 10 fill the lift (needs 0); rocks 12 are refused with both numbers and nothing is saved', async () => {
    const {repository, addLift} = await setup(parentType);
    const lift = await addLift();
    const full = await repository.saveStonePhase(lift.id, stone({actualStoneQuantityM3: 10}));
    expect(lifts.concreteNeededM3(full)).toBe(0);
    const done = await repository.saveConcreteMatrixPhase(lift.id, concrete({actualReadyMixQuantityM3: 0}));
    expect(variance(done)).toBe('Matches');
    await expect(repository.saveStonePhase(lift.id, stone({actualStoneQuantityM3: 12}))).rejects.toThrow(/12 m³.*10 m³/);
    expect((await repository.getLift(lift.id))!.stonePhase.actualStoneQuantityM3).toBe(10);
  });

  it('e) a small calculator figure never lets an oversized final quantity through', async () => {
    const {repository, addLift} = await setup(parentType);
    const lift = await addLift();
    await expect(repository.saveStonePhase(lift.id, stone({calculationDimensions: box(5), actualStoneQuantityM3: 20}))).rejects.toThrow(/20 m³.*10 m³/);
  });

  it.each([[3, '1 m³ less than needed', -1], [5, '1 m³ more than needed', 1]])('f) real concrete %d reads "%s" everywhere', async (real, words, signed) => {
    const {repository, addLift, reconcile, exportsOf} = await setup(parentType);
    const lift = await addLift();
    await repository.saveStonePhase(lift.id, stone({actualStoneQuantityM3: 6}));
    const done = await repository.saveConcreteMatrixPhase(lift.id, concrete({actualReadyMixQuantityM3: real}));
    expect(variance(done)).toBe(words);
    expect((await reconcile()).totalVarianceM3).toBe(signed);
    const {html, rows} = await exportsOf();
    expect(withoutDrawings(html)).toContain(`Variance: ${words}`);
    // Excel keeps the signed number.
    expect(rows[0]!['Concrete Variance m³']).toBe(signed);
    expect(buildLiftDiagram(liftDiagramLiftFrom(done)).svg).toContain(words);
  });

  it('g) rocks changed after the concrete was saved: the new result appears everywhere', async () => {
    const {db, repository, addLift, reconcile, exportsOf} = await setup(parentType);
    const lift = await addLift();
    await repository.saveStonePhase(lift.id, stone({actualStoneQuantityM3: 6}));
    await repository.saveConcreteMatrixPhase(lift.id, concrete({actualReadyMixQuantityM3: 4}));
    const changed = await repository.saveStonePhase(lift.id, stone({actualStoneQuantityM3: 5}));
    expect(changed.concretePhase!.estimatedMatrixVolumeM3).toBe(5);
    expect(changed.concretePhase!.actualReadyMixQuantityM3).toBe(4);
    expect(variance(changed)).toBe('1 m³ less than needed');
    expect(liftDiagramLiftFrom(changed)).toMatchObject({estimatedConcreteM3: 5, variance: {varianceM3: -1, direction: 'under'}});
    expect(await reconcile()).toMatchObject({totalEstimatedConcreteM3: 5, totalVarianceM3: -1});
    const {html, rows} = await exportsOf();
    expect(html).toContain('Concrete needed 5.00 m³');
    expect(rows[0]).toMatchObject({'Concrete Needed m³': 5, 'Concrete Variance m³': -1});
    expect(liftHistoryEvents([changed]).find(event => event.kind === 'concrete')!.summary).toContain('5 m³ needed');
    expect(db.raw.prepare('SELECT concrete_estimated_matrix_volume_m3 v FROM construction_lifts WHERE id=?').get(lift.id)).toEqual({v: 5});
  });

  it('g) the Stone screen preview recomputes the concrete and its comparison while typing', async () => {
    const {repository, addLift} = await setup(parentType);
    const lift = await addLift();
    await repository.saveStonePhase(lift.id, stone({actualStoneQuantityM3: 6}));
    const done = await repository.saveConcreteMatrixPhase(lift.id, concrete({actualReadyMixQuantityM3: 4}));
    const preview = withPreviewedStone(liftDiagramLiftFrom(done), {calculatedStoneVolumeM3: 0, actualStoneQuantityM3: 3, stoneGeometry: null, position: null, offsets: null, status: 'completed'});
    expect(preview).toMatchObject({estimatedConcreteM3: 7, variance: {varianceM3: -3, direction: 'under'}});
  });

  it('h) geometry corrected after the concrete was saved: recomputed, audited, and never below the rocks', async () => {
    const {repository, addLift, reconcile} = await setup(parentType);
    const lift = await addLift();
    await repository.saveStonePhase(lift.id, stone({actualStoneQuantityM3: 6}));
    await repository.saveConcreteMatrixPhase(lift.id, concrete({actualReadyMixQuantityM3: 4}));
    const correction = {reference: 'Lift 1', startElevationM: 0, notes: '', correctionReason: 're-measured'};
    const corrected = await repository.correctLift(lift.id, {...correction, geometry: box(9)});
    expect(lifts.concreteNeededM3(corrected)).toBe(3);
    expect(variance(corrected)).toBe('1 m³ more than needed');
    expect((await reconcile()).totalVarianceM3).toBe(1);
    expect(corrected.correctionHistory[0]!.changes).toEqual(expect.arrayContaining([{field: 'Estimated concrete matrix volume (m³)', originalValue: '4', newValue: '3'}]));
    await expect(repository.correctLift(lift.id, {...correction, geometry: box(5)})).rejects.toThrow(/6 m³.*5 m³/);
    expect((await repository.getLift(lift.id))!.netLiftVolumeM3).toBe(9);
  });

  it('i) "6,5" is saved as 6.5 and needs 3.5', async () => {
    const {repository, addLift} = await setup(parentType);
    const lift = await addLift();
    const typed = lifts.parseQuantityM3('6,5', 'Final Stone quantity');
    expect(typed).toEqual({value: 6.5, issue: null});
    const saved = await repository.saveStonePhase(lift.id, stone({actualStoneQuantityM3: typed.value}));
    expect(lifts.concreteNeededM3(saved)).toBe(3.5);
  });

  it('i) the repository refuses an invalid or negative quantity with a message, for rocks and for Ready Mix', async () => {
    const {repository, addLift} = await setup(parentType);
    const lift = await addLift();
    await expect(repository.saveStonePhase(lift.id, stone({actualStoneQuantityM3: Number.NaN}))).rejects.toThrow(/must be a number/);
    await expect(repository.saveStonePhase(lift.id, stone({actualStoneQuantityM3: -1}))).rejects.toThrow(/cannot be negative/);
    await repository.saveStonePhase(lift.id, stone({actualStoneQuantityM3: 6}));
    await expect(repository.saveConcreteMatrixPhase(lift.id, concrete({actualReadyMixQuantityM3: Number.NaN}))).rejects.toThrow(/must be a number/);
    await expect(repository.saveConcreteMatrixPhase(lift.id, concrete({actualReadyMixQuantityM3: -1}))).rejects.toThrow(/cannot be negative/);
  });

  it('j) independent method: the comparison and the figure beside it share one reference everywhere', async () => {
    const {repository, addLift, reconcile, exportsOf} = await setup(parentType);
    const lift = await addLift();
    await repository.saveStonePhase(lift.id, stone({actualStoneQuantityM3: 6}));
    const done = await repository.saveConcreteMatrixPhase(lift.id, concrete({calculationMethod: 'independent', independentDimensions: box(3), actualReadyMixQuantityM3: 3.5}));
    expect(lifts.concreteNeededM3(done)).toBe(4);
    expect(lifts.concreteReferenceM3(done)).toBe(3);
    expect(lifts.liftConcreteVariance(done)).toEqual({varianceM3: 0.5, direction: 'over'});
    expect(liftDiagramLiftFrom(done)).toMatchObject({estimatedConcreteM3: 3, variance: {varianceM3: 0.5}});
    expect(await reconcile()).toMatchObject({totalEstimatedConcreteM3: 3, totalActualReadyMixM3: 3.5, totalVarianceM3: 0.5});
    const {html, rows} = await exportsOf();
    expect(html).toContain('0.5 m³ more than needed');
    expect(html).toContain('calculated independently 3.00 m³');
    expect(rows[0]).toMatchObject({'Concrete Calculation': 'Calculated independently', 'Estimated Concrete Matrix m³': 4, 'Concrete Needed m³': 3, 'Actual Ready Mix m³': 3.5, 'Concrete Variance m³': 0.5});
  });

  it('j) the independent reference is not moved by previewing different rocks', async () => {
    const {repository, addLift} = await setup(parentType);
    const lift = await addLift();
    await repository.saveStonePhase(lift.id, stone({actualStoneQuantityM3: 6}));
    const done = await repository.saveConcreteMatrixPhase(lift.id, concrete({calculationMethod: 'independent', independentDimensions: box(3), actualReadyMixQuantityM3: 3.5}));
    const preview = withPreviewedStone(liftDiagramLiftFrom(done), {calculatedStoneVolumeM3: 0, actualStoneQuantityM3: 2, stoneGeometry: null, position: null, offsets: null, status: 'completed'});
    expect(preview).toMatchObject({estimatedConcreteM3: 3, variance: {varianceM3: 0.5}});
  });

  it('totals: a lift with rocks and no concrete counts what it still needs; a lift with no rocks stays out', async () => {
    const {repository, addLift, reconcile, exportsOf} = await setup(parentType);
    const first = await addLift(1), second = await addLift(2); await addLift(3);
    await repository.saveStonePhase(first.id, stone({actualStoneQuantityM3: 6}));
    await repository.saveConcreteMatrixPhase(first.id, concrete({actualReadyMixQuantityM3: 5}));
    await repository.saveStonePhase(second.id, stone({actualStoneQuantityM3: 7}));
    // 4 + 3 needed; only the poured lift is compared, so an unpoured lift never reads as a shortfall.
    expect(await reconcile()).toMatchObject({totalEstimatedConcreteM3: 7, totalActualReadyMixM3: 5, totalStillToPourM3: 3, totalVarianceM3: 1, liftsWithoutRocks: 1});
    const {html, rows} = await exportsOf();
    expect(html).toContain('Concrete needed 7.00 m³');
    expect(html).toContain('1 lift with no Stone recorded is not included');
    expect(html).toContain('Concrete needed 3.00 m³, not started');
    expect(rows[1]).toMatchObject({'Concrete Needed m³': 3, 'Actual Ready Mix m³': null, 'Concrete Variance m³': null});
    expect(rows[2]!['Concrete Needed m³']).toBeNull();
  });

  it('saving the concrete stores the needed figure, and a correction refreshes it in the record and in the outgoing copy', async () => {
    const {db, repository, addLift} = await setup(parentType);
    const lift = await addLift();
    await repository.saveStonePhase(lift.id, stone({actualStoneQuantityM3: 6}));
    await repository.saveConcreteMatrixPhase(lift.id, concrete({actualReadyMixQuantityM3: 4}));
    const stored = () => (db.raw.prepare('SELECT concrete_estimated_matrix_volume_m3 v FROM construction_lifts WHERE id=?').get(lift.id) as {v: number}).v;
    const sent = () => JSON.parse((db.raw.prepare('SELECT payload_json p FROM sync_outbox WHERE entity_id=? ORDER BY id DESC LIMIT 1').get(lift.id) as {p: string}).p) as ConstructionLift;
    expect(stored()).toBe(4);
    expect(sent()).toMatchObject({liftId: lift.id, estimatedMatrixVolumeM3: 4});
    await repository.correctLift(lift.id, {reference: 'Lift 1', startElevationM: 0, notes: '', correctionReason: 're-measured', geometry: box(9)});
    expect(stored()).toBe(3);
    expect(sent().concretePhase!.estimatedMatrixVolumeM3).toBe(3);
  });

  it('an old over-full lift never puts a false figure in the totals, the drawing, History, the PDF or Excel', async () => {
    const {db, repository, addLift, reconcile, exportsOf} = await setup(parentType);
    const good = await addLift(1), full = await addLift(2), fullUnpoured = await addLift(3), waiting = await addLift(4);
    for (const lift of [good, full, fullUnpoured, waiting]) await repository.saveStonePhase(lift.id, stone({actualStoneQuantityM3: 6}));
    await repository.saveConcreteMatrixPhase(good.id, concrete({actualReadyMixQuantityM3: 4}));
    await repository.saveConcreteMatrixPhase(full.id, concrete({actualReadyMixQuantityM3: 1}));
    for (const lift of [full, fullUnpoured]) db.raw.prepare('UPDATE construction_lifts SET stone_actual_quantity_m3=12 WHERE id=?').run(lift.id);
    const old = (await repository.getLift(full.id))!;
    expect(lifts.concreteReferenceM3(old)).toBeNull();
    expect(lifts.liftConcreteVariance(old)).toBeNull();
    // Only the two lifts that fit are counted: 4 poured, 4 still to pour. Entered quantities are still all added up.
    expect(await reconcile()).toMatchObject({totalEstimatedConcreteM3: 8, totalStillToPourM3: 4, totalVarianceM3: 0, totalActualReadyMixM3: 5, totalRocksUsedM3: 36, liftsWithTooMuchRock: 2});
    expect(liftTotalsText(await reconcile())).toMatchObject({poured: 'Poured lifts: Matches', stillToPour: 'Still to pour: 4.00 m³', tooMuchRock: expect.stringContaining('2 lifts hold more Stone than their own volume')});
    const drawing = buildLiftDiagram(liftDiagramLiftFrom(old)).svg;
    expect(drawing).toContain('Check the Stone');
    expect(drawing).not.toContain('than needed');
    const concreteEvent = liftHistoryEvents([old]).find(event => event.kind === 'concrete')!.summary;
    expect(concreteEvent).not.toMatch(/-\d/);
    expect(concreteEvent).toContain('Correct the rocks or the lift volume');
    const {html, rows} = await exportsOf();
    expect(withoutDrawings(html)).toContain('2 lifts hold more Stone than their own volume');
    expect(rows[1]).toMatchObject({'Estimated Concrete Matrix m³': null, 'Concrete Needed m³': null, 'Concrete Variance m³': null, 'Actual Stone m³': 12, 'Actual Ready Mix m³': 1, 'Concrete Calculation': expect.stringMatching(/12 m³.*10 m³/)});
  });

  it('two wrong pours that cancel out never read as a match', async () => {
    const {repository, addLift, reconcile} = await setup(parentType);
    for (const [sequence, real] of [[1, 6], [2, 2]] as const) {
      const lift = await addLift(sequence);
      await repository.saveStonePhase(lift.id, stone({actualStoneQuantityM3: 6}));
      await repository.saveConcreteMatrixPhase(lift.id, concrete({actualReadyMixQuantityM3: real}));
    }
    expect((await reconcile()).totalVarianceM3).toBe(0);
    expect(liftTotalsText(await reconcile()).poured).toBe('Poured lifts: 2 m³ more than needed on 1 lift, 2 m³ less than needed on 1 lift');
  });

  it('a planned lift asks for the Stone first and the report says it is left out, even when it is the only lift', async () => {
    const {addLift, exportsOf} = await setup(parentType);
    const planned = await addLift();
    const drawing = buildLiftDiagram(liftDiagramLiftFrom(planned)).svg;
    expect(drawing).toContain('Record the Stone first');
    expect(drawing).not.toMatch(/Concrete needed<[\s\S]{0,200}10 m³/);
    expect(withoutDrawings((await exportsOf()).html)).toContain('1 lift with no Stone recorded is not included in the concrete needed.');
  });

  it('a calculator figure left over from a bigger lift never blocks a final quantity that fits', async () => {
    const {repository, addLift} = await setup(parentType);
    const lift = await addLift();
    await repository.saveStonePhase(lift.id, stone({calculationDimensions: box(8), actualStoneQuantityM3: 5}));
    await repository.correctLift(lift.id, {reference: 'Lift 1', startElevationM: 0, notes: '', correctionReason: 'smaller', geometry: box(6)});
    const saved = await repository.saveStonePhase(lift.id, stone({calculationDimensions: box(8), actualStoneQuantityM3: 5.5}));
    expect(lifts.concreteNeededM3(saved)).toBe(0.5);
    await expect(repository.saveStonePhase(lift.id, stone({calculationDimensions: box(8)}))).rejects.toThrow(/cannot exceed this lift's net structural volume/);
  });

  it('the Stone screen figures: the final quantity decides, then the calculator, then nothing', async () => {
    expect(stoneEntry(10, '6', 5)).toMatchObject({quantityM3: 6, rocksM3: 6, tooMuchRock: false});
    expect(stoneEntry(10, '0', 5)).toMatchObject({quantityM3: 0, rocksM3: 0});
    expect(stoneEntry(10, '', 5)).toMatchObject({quantityM3: null, rocksM3: 5});
    expect(stoneEntry(10, '', null)).toMatchObject({rocksM3: null, tooMuchRock: false});
    expect(stoneEntry(10, '-1', 5)).toMatchObject({rocksM3: null, issue: 'Final Stone quantity cannot be negative.'});
    expect(stoneEntry(10, '12', 5)).toMatchObject({rocksM3: 12, tooMuchRock: true});
  });

  it('the Concrete screen figures: Use Estimated, the reference and the comparison', async () => {
    const {db, repository, addLift} = await setup(parentType);
    const lift = await addLift();
    const ready = await repository.saveStonePhase(lift.id, stone({calculationDimensions: box(3), actualStoneQuantityM3: 6}));
    expect(concreteEntry(ready, 'estimated_matrix', null, '4')).toMatchObject({neededM3: 4, useEstimatedText: '4', referenceM3: 4, variance: {varianceM3: 0, direction: 'none'}});
    expect(concreteEntry(ready, 'independent', calculateVolumeSnapshot(box(3)), '3,5')).toMatchObject({neededM3: 4, referenceM3: 3, variance: {varianceM3: 0.5, direction: 'over'}});
    expect(concreteEntry(ready, 'independent', null, '3.5')).toMatchObject({referenceM3: null, variance: null});
    expect(concreteEntry(ready, 'estimated_matrix', null, 'x')).toMatchObject({quantityM3: null, variance: null, issue: expect.stringContaining('must be a number')});
    db.raw.prepare('UPDATE construction_lifts SET stone_actual_quantity_m3=12 WHERE id=?').run(lift.id);
    expect(concreteEntry((await repository.getLift(lift.id))!, 'independent', calculateVolumeSnapshot(box(3)), '4')).toMatchObject({tooMuchRock: true, referenceM3: null, variance: null});
  });

  it('the lifts list and summary lines use the rocks really used', async () => {
    const {repository, addLift} = await setup(parentType);
    const lift = await addLift();
    expect(liftMaterialText(lift)).toEqual({stone: 'Stone not recorded yet', concrete: 'Concrete not started', issue: null, variance: null});
    const ready = await repository.saveStonePhase(lift.id, stone({calculationDimensions: box(5), actualStoneQuantityM3: 6}));
    expect(liftMaterialText(ready)).toMatchObject({stone: 'Stone 6.00 m³ · calculator 5.00 m³', concrete: 'Concrete needed 4.00 m³ · not started', variance: null});
    expect(liftMaterialText(await repository.saveConcreteMatrixPhase(lift.id, concrete({actualReadyMixQuantityM3: 3})))).toMatchObject({concrete: 'Concrete needed 4.00 m³ · Ready Mix 3.00 m³', variance: {varianceM3: -1}});
  });

  it('k) an old record with a wrong stored estimate displays correctly and its entered quantities never move', async () => {
    const {db, repository, addLift, reconcile, exportsOf} = await setup(parentType);
    const lift = await addLift();
    await repository.saveStonePhase(lift.id, stone({actualStoneQuantityM3: 6}));
    await repository.saveConcreteMatrixPhase(lift.id, concrete({actualReadyMixQuantityM3: 4}));
    db.raw.prepare('UPDATE construction_lifts SET concrete_estimated_matrix_volume_m3=10 WHERE id=?').run(lift.id);
    const snapshot = () => db.raw.prepare('SELECT * FROM construction_lifts WHERE id=?').get(lift.id);
    const before = snapshot();
    const old = (await repository.getLift(lift.id))!;
    expect(old.concretePhase!.estimatedMatrixVolumeM3).toBe(4);
    expect(variance(old)).toBe('Matches');
    expect((await reconcile()).totalVarianceM3).toBe(0);
    expect((await exportsOf()).rows[0]).toMatchObject({'Actual Stone m³': 6, 'Concrete Needed m³': 4, 'Actual Ready Mix m³': 4, 'Concrete Variance m³': 0});
    // Reading never writes: the stored row, wrong estimate included, is untouched.
    expect(snapshot()).toEqual(before);
  });

  it('k) an old lift with more rocks than its volume still opens, warns, and can be corrected either way', async () => {
    const {db, repository, addLift, exportsOf} = await setup(parentType);
    const lift = await addLift();
    await repository.saveStonePhase(lift.id, stone({actualStoneQuantityM3: 6}));
    db.raw.prepare('UPDATE construction_lifts SET stone_actual_quantity_m3=12 WHERE id=?').run(lift.id);
    const old = (await repository.getLift(lift.id))!;
    expect(lifts.concreteNeededM3(old)).toBe(-2);
    expect(lifts.rocksOverLiftIssue(old)).toMatch(/12 m³.*10 m³/);
    const {group, html} = await exportsOf();
    expect(group.reconciliation.liftsWithTooMuchRock).toBe(1);
    expect(html).toMatch(/12 m³.*10 m³/);
    expect(buildLiftDiagram(liftDiagramLiftFrom(old)).svg).toContain('more Stone than the lift holds');
    await expect(repository.saveConcreteMatrixPhase(lift.id, concrete({actualReadyMixQuantityM3: 1}))).rejects.toThrow(/12 m³.*10 m³/);
    // Renaming it is still possible, and so is fixing the volume or the rocks.
    const correction = {startElevationM: 0, notes: '', correctionReason: 'fix'};
    await expect(repository.correctLift(lift.id, {...correction, reference: 'Renamed', geometry: old.geometry})).resolves.toMatchObject({reference: 'Renamed'});
    await expect(repository.correctLift(lift.id, {...correction, reference: 'Renamed', geometry: box(11)})).rejects.toThrow(/12 m³.*11 m³/);
    const wider = await repository.correctLift(lift.id, {...correction, reference: 'Renamed', geometry: box(13)});
    expect(lifts.concreteNeededM3(wider)).toBe(1);
    expect(lifts.concreteNeededM3(await repository.saveStonePhase(lift.id, stone({actualStoneQuantityM3: 8})))).toBe(5);
  });

  it('l) an old backup with a wrong stored estimate restores and displays correctly', async () => {
    const {db, repository, addLift, exportsOf} = await setup(parentType);
    const lift = await addLift();
    await repository.saveStonePhase(lift.id, stone({actualStoneQuantityM3: 6}));
    await repository.saveConcreteMatrixPhase(lift.id, concrete({actualReadyMixQuantityM3: 4}));
    db.raw.prepare('UPDATE construction_lifts SET concrete_estimated_matrix_volume_m3=10 WHERE id=?').run(lift.id);
    const file = path.join(os.tmpdir(), `dromex-lift-needed-${parentType}-${process.pid}-${Date.now()}.sqlite`); tempFiles.push(file);
    db.raw.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
    const restored = new TestDatabase(file); databases.push(restored);
    await migrateDatabase(restored as never);
    const source = new SqliteConstructionLiftRepository(restored as never);
    const after = (await source.getLift(lift.id))!;
    expect(after.stonePhase.actualStoneQuantityM3).toBe(6);
    expect(after.concretePhase).toMatchObject({estimatedMatrixVolumeM3: 4, actualReadyMixQuantityM3: 4});
    expect(variance(after)).toBe('Matches');
    expect((await exportsOf(source)).rows[0]!['Concrete Variance m³']).toBe(0);
    expect(restored.raw.prepare('SELECT stone_actual_quantity_m3 s, concrete_actual_ready_mix_m3 c FROM construction_lifts').get()).toEqual({s: 6, c: 4});
    restored.close();
  });
});

describe('typed quantities', () => {
  it('accepts a dot, a comma and a value still being typed', () => {
    for (const [text, value] of [['6.5', 6.5], ['6,5', 6.5], [' 6 ', 6], ['6.', 6], [',5', 0.5], ['0', 0]] as const)
      expect(lifts.parseQuantityM3(text, 'Rocks')).toEqual({value, issue: null});
  });
  it('treats an empty field as not entered', () => { expect(lifts.parseQuantityM3('  ', 'Rocks')).toEqual({value: null, issue: null}); });
  it('explains a negative or unreadable value instead of guessing', () => {
    expect(lifts.parseQuantityM3('-2', 'Rocks')).toEqual({value: null, issue: 'Rocks cannot be negative.'});
    for (const text of ['abc', '1,2,3', '1.250,5', '6 5', 'Infinity', '1e3']) {
      const typed = lifts.parseQuantityM3(text, 'Rocks');
      expect(typed.value).toBeNull();
      expect(typed.issue).toMatch(/must be a number/);
    }
  });
});

describe('plain-word comparison', () => {
  it('rounds to what can be read, so a hair of a difference is a match', () => {
    expect(lifts.describeConcreteVariance(lifts.concreteMatrixVariance(4, 4.0001))).toBe('Matches');
    expect(lifts.describeConcreteVariance(lifts.concreteMatrixVariance(4, 1.75))).toBe('2.25 m³ less than needed');
  });
});

describe('figures at the edge of what can be measured', () => {
  const entry = (volume: number, rocks: number): ConstructionLift => ({netLiftVolumeM3: volume, stonePhase: {actualStoneQuantityM3: rocks, calculatedStoneVolumeM3: 0, workDate: DAY}, concretePhase: null} as unknown as ConstructionLift);
  it('never refuses a lift with two numbers that look the same', () => {
    const [message] = lifts.validateRocksAgainstLift(3.3333, 3.3334);
    expect(message).toContain('3.3334 m³');
    expect(message).toContain('3.3333 m³');
  });
  it('fills Use Estimated with text its own field accepts, and never shows a negative zero', () => {
    for (const [volume, rocks] of [[3.333333333, 3.333333], [3.3333333, 3.3333334]] as const) {
      const filled = concreteEntry(entry(volume, rocks), 'estimated_matrix', null, '');
      expect(filled.useEstimatedText).toBe('0');
      expect(Object.is(filled.neededM3, -0) || filled.neededM3 < 0).toBe(false);
    }
  });
  it('compares nothing with an emptied Stone field', () => {
    const poured = {...liftDiagramLiftFrom({...entry(10, 6), status: 'completed', concretePhase: {calculationMethod: 'estimated_matrix', independentCalculation: null, actualReadyMixQuantityM3: 4}} as unknown as ConstructionLift), geometry: box(10), sequence: 1, reference: 'Lift 1', startElevationM: 0};
    const preview = withPreviewedStone(poured, {calculatedStoneVolumeM3: 0, actualStoneQuantityM3: null, stoneGeometry: null, position: null, offsets: null, status: 'completed', rocksEntered: false});
    expect(preview.variance).toBeNull();
    expect(buildLiftDiagram(preview).svg).not.toContain('than needed');
  });
});

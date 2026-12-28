import { access } from 'node:fs/promises';

/**
 * The app's own rules, as the server uses them (DEC-718 (2)).
 *
 * The server never has a copy of a calculation. `tools/build-app-rules.ts`
 * builds one file from the phone app's `src/` folder, the way the Windows
 * program is built, and this module loads it. The built file is never edited
 * and never committed: a correction is made in `src/` and built again.
 *
 * Node cannot open the app's source directly, because its imports leave out
 * the file ending. The types below therefore describe only what the server
 * uses; the tests compare the results with the app's source itself.
 */

/** Where the built rules are, next to this file. Ignored by Git. */
export const APP_RULES_FILE = new URL('./app-rules.generated.mjs', import.meta.url);

/** The database calls the app makes, as expo-sqlite offers them on the phone. */
export interface AppDatabase {
  execAsync(sql: string): Promise<void>;
  runAsync(sql: string, ...values: unknown[]): Promise<{ changes: number; lastInsertRowId: number }>;
  getFirstAsync<Row = Record<string, unknown>>(sql: string, ...values: unknown[]): Promise<Row | null>;
  getAllAsync<Row = Record<string, unknown>>(sql: string, ...values: unknown[]): Promise<Row[]>;
  withTransactionAsync(action: () => Promise<void>): Promise<void>;
  /** The whole database as the bytes of a file. */
  serializeAsync(): Promise<Uint8Array>;
}

/** Where a file inside a backup belongs: a column of a record, or a place in its list. */
export interface BackupFilePlace {
  table: string;
  recordId: string;
  column: string;
  jsonIndex: number | null;
  archivePath: string;
}

export interface BackupContents {
  manifest: { backupId: string; createdAt: string; databaseVersion: number; media: BackupFilePlace[] };
  databaseBytes: Uint8Array;
  preferences: Array<[string, string]>;
  files: Record<string, Uint8Array>;
}

export interface MoneyTarget {
  id: string;
  type: 'load' | 'quarryPurchase' | 'openingBalance' | 'fuelDelivery';
  totalUsd: number;
  paidUsd: number;
  remainingUsd: number;
}

export interface FuelMovement {
  id: string;
  litres: number;
  pricePerLitreUsd: number | null;
}

export interface CompanyLoadTotal {
  itemName: string;
  unitSymbol: string;
  status: 'Active' | 'Cancelled';
  quantity: number;
  loadCount: number;
}

/** Which records a total covers. An empty date is no limit. */
export interface DateRange {
  fromDate: string;
  toDate: string;
}

export type CompanyTotalsFilters = DateRange & Record<string, unknown>;

type OnDatabase<Repository> = new (db: AppDatabase) => Repository;

export interface AppRules {
  /** The version of the phone's database these rules belong to. */
  readonly DATABASE_VERSION: number;
  migrateDatabase(db: AppDatabase): Promise<void>;
  decryptBackupBytes(encrypted: Uint8Array, password: string): Promise<Uint8Array>;
  encryptBackupBytes(plain: Uint8Array, password: string, options?: { iterations?: number }): Promise<Uint8Array>;
  validateNewBackupPassword(password: string): void;
  /** Checks the package and takes it apart. Its messages never contain a record. */
  decodeBackupArchive(plain: Uint8Array): BackupContents;
  createBackupArchive(db: AppDatabase, preferences: Array<[string, string]>, backupId: string, createdAt: string): Promise<{ bytes: Uint8Array }>;
  openableImage(databaseBytes: Uint8Array): Uint8Array;
  /** What `createBackupArchive` finds on "the phone", by the name in the record. */
  readonly filesInMemory: Map<string, Uint8Array>;
  /** ASP-00007 */
  formatSeriesNumber(prefix: string, sequence: number): string;
  /** INV-2026-007 */
  formatDocumentNumber(prefix: string, year: number, sequence: number): string;
  /** DSL-2026-00007 */
  formatBatchNumber(year: number, sequence: number): string;
  /** BIT-2026-00007 */
  formatBitumenBatchNumber(year: number, sequence: number): string;
  /** CEM-0007 */
  formatStockBatchNumber(prefix: string, sequence: number): string;
  emptyCompanyTotalsFilters(): CompanyTotalsFilters;
  readonly SqliteFinancialRepository: OnDatabase<{
    getOverview(): Promise<{ targets: MoneyTarget[] }>;
    /** Writes down again how much of it is paid. The app calls it after every payment; its own source keeps it private. */
    updateTargetStatus(type: MoneyTarget['type'], id: string): Promise<void>;
  }>;
  readonly SqliteFuelRepository: OnDatabase<{ getOverview(): Promise<{ currentBalanceLitres: number; movements: FuelMovement[] }> }>;
  readonly SqliteCompanyTotalsRepository: OnDatabase<{
    getCompanyTotals(filters: CompanyTotalsFilters): Promise<{ deliveries: unknown[]; usage: unknown[] }>;
    getCompanyLoadTotals(filters: CompanyTotalsFilters): Promise<CompanyLoadTotal[]>;
  }>;
  /** Gives a saved company load its number, and writes down that it was given. */
  issueLoadNumber(db: AppDatabase, load: { loadId: string; itemId: string; recordDate: string; issuedAt: string }): Promise<{ loadNumber: string }>;
  /** Works out again which batch every diesel fill took from, and what it cost. */
  recalculateDieselBatches(db: AppDatabase, causedByMovementId: string | null): Promise<void>;
  /** The note on bitumen that the app placed in a batch by itself, on the day of the load. */
  readonly AUTO_PLACED_NOTE: string;
  /** Both bring what the loads used in line with the loads. */
  readonly SqliteBitumenRepository: new (db: AppDatabase, preferences: { getItem(name: string): Promise<string | null> }) => {
    syncUse(): Promise<unknown>;
    getOverview(): Promise<{ batches: Array<{ id: string; remainingKg: number }> }>;
  };
  readonly SqliteStockRepository: OnDatabase<{ syncUse(): Promise<unknown>; getOverview(): Promise<{ items: Array<{ batches: Array<{ id: string; remainingQuantity: number }> }> }> }>;
  readonly SqliteProjectTotalsRepository: OnDatabase<{ getProjectTotals(projectId: string, range: DateRange): Promise<unknown> }>;
}

export async function loadAppRules(file: URL = APP_RULES_FILE): Promise<AppRules> {
  try {
    await access(file);
  } catch {
    throw new Error('The app\'s rules have not been built. In the "web" folder run: npm run build:rules --workspace @dromex/api');
  }
  return (await import(file.href)) as AppRules;
}

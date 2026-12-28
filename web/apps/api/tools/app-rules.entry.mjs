// What the server takes from the app (DEC-718 (2)). "@app" is the root of the
// repository. Only src/domain, src/data and src/services/backup may be used;
// tools/build-app-rules.ts refuses anything else.
export { DATABASE_VERSION, migrateDatabase } from '@app/src/data/database/migrations';
export { recalculateDieselBatches } from '@app/src/data/repositories/dieselBatches';
export { issueLoadNumber } from '@app/src/data/repositories/SqliteLoadNumberSeriesRepository';
export { formatBitumenBatchNumber } from '@app/src/domain/bitumen';
export { AUTO_PLACED_NOTE } from '@app/src/domain/bitumenUse';
export { formatDocumentNumber } from '@app/src/domain/businessDocuments';
export { emptyCompanyTotalsFilters } from '@app/src/domain/companyTotals';
export { formatBatchNumber } from '@app/src/domain/fuelBatches';
export { formatSeriesNumber } from '@app/src/domain/loadNumberSeries';
export { formatStockBatchNumber } from '@app/src/domain/stock';
export { createBackupArchive, decodeBackupArchive, openableImage } from '@app/src/services/backup/BackupArchive';
export { decryptBackupBytes, encryptBackupBytes, validateNewBackupPassword } from '@app/src/services/backup/BackupCrypto';
export { filesInMemory } from './files-in-memory.mjs';

// The app's record classes: the website works with all of them (DEC-730), see
// src/app-site/calls.ts.
export { SqliteAttendanceRepository } from '@app/src/data/repositories/SqliteAttendanceRepository';
export { SqliteBitumenRepository } from '@app/src/data/repositories/SqliteBitumenRepository';
export { SqliteBusinessDocumentRepository } from '@app/src/data/repositories/SqliteBusinessDocumentRepository';
export { SqliteBusinessReportRepository } from '@app/src/data/repositories/SqliteBusinessReportRepository';
export { SqliteCatalogRepository } from '@app/src/data/repositories/SqliteCatalogRepository';
export { SqliteCompanyHeaderRepository } from '@app/src/data/repositories/SqliteCompanyHeaderRepository';
export { SqliteCompanyTotalsRepository } from '@app/src/data/repositories/SqliteCompanyTotalsRepository';
export { SqliteConstructionLiftRepository } from '@app/src/data/repositories/SqliteConstructionLiftRepository';
export { SqliteContractQuantitiesRepository } from '@app/src/data/repositories/SqliteContractQuantitiesRepository';
export { SqliteCustomDirectoryRepository } from '@app/src/data/repositories/SqliteCustomDirectoryRepository';
export { SqliteDayRecordsRepository } from '@app/src/data/repositories/SqliteDayRecordsRepository';
export { SqliteDirectoryGroupRepository } from '@app/src/data/repositories/SqliteDirectoryGroupRepository';
export { SqliteDocumentSignerRepository } from '@app/src/data/repositories/SqliteDocumentSignerRepository';
export { SqliteFinancialRepository } from '@app/src/data/repositories/SqliteFinancialRepository';
export { SqliteFuelRepository } from '@app/src/data/repositories/SqliteFuelRepository';
export { SqliteLoadNumberSeriesRepository } from '@app/src/data/repositories/SqliteLoadNumberSeriesRepository';
export { SqliteLoadRepository } from '@app/src/data/repositories/SqliteLoadRepository';
export { SqlitePavementRepository } from '@app/src/data/repositories/SqlitePavementRepository';
export { SqliteProfileRepository } from '@app/src/data/repositories/SqliteProfileRepository';
export { SqliteProjectReportRepository } from '@app/src/data/repositories/SqliteProjectReportRepository';
export { SqliteProjectTotalsRepository } from '@app/src/data/repositories/SqliteProjectTotalsRepository';
export { SqliteQuarryRepository } from '@app/src/data/repositories/SqliteQuarryRepository';
export { SqliteQuickTextRepository } from '@app/src/data/repositories/SqliteQuickTextRepository';
export { SqliteScheduleRepository } from '@app/src/data/repositories/SqliteScheduleRepository';
export { SqliteStockRepository } from '@app/src/data/repositories/SqliteStockRepository';
export { SqliteSupervisorRepository } from '@app/src/data/repositories/SqliteSupervisorRepository';
export { SqliteWallRepository } from '@app/src/data/repositories/SqliteWallRepository';
export { SqliteWasteRepository } from '@app/src/data/repositories/SqliteWasteRepository';
export { SqliteWholeTargetRepository } from '@app/src/data/repositories/SqliteWholeTargetRepository';
export { SqliteWorkspaceRepository } from '@app/src/data/repositories/SqliteWorkspaceRepository';

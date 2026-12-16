/**
 * Dump Pattex ETL required columns (from mapping + columnSchemas) as JSON.
 * Run: npx ts-node scripts/dump_required_columns.ts
 */
import * as path from 'path';
import * as fs from 'fs';
import { etlConfigs } from '../src/utils/mapping';

const rows = etlConfigs.map((cfg, i) => ({
  index: i + 1,
  azureFile: path.basename(cfg.blobName),
  azureBlobPath: cfg.blobName,
  mongoCollection: cfg.collectionName,
  mongoDb: cfg.mongoDbName ?? 'MONGO_DB_NAME (.env)',
  azureContainer: cfg.azureContainer ?? 'AZURE_CONTAINER_NAME (.env)',
  requiredColumnCount: cfg.requiredColumns.length,
  requiredColumns: [...cfg.requiredColumns],
  dateColumns: cfg.dateColumns.map((d) => d.name),
}));

const out = path.join(__dirname, 'required_columns_dump.json');
fs.writeFileSync(out, JSON.stringify(rows, null, 2), 'utf8');
console.log(`Wrote ${out}`);
console.log(`Files: ${rows.length}`);
for (const r of rows) {
  console.log(`  ${r.azureFile} -> ${r.mongoCollection} (${r.requiredColumnCount} required cols)`);
}

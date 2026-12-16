import { BlobServiceClient, ContainerClient } from '@azure/storage-blob';
import { parse } from 'csv-parse';
import * as dotenv from 'dotenv';
import { createReadStream, promises as fs } from 'fs';
import { Db } from 'mongodb';
import * as os from 'os';
import * as path from 'path';
import { connectToDatabase, closeDatabase } from './config/db';
import { etlConfigs, EtlConfig, filterEtlConfigs, resolveEtlClient } from './utils/mapping';
import { normalizeColumnName, validateColumns } from './utils/columnSchemas';
import { log, ProcessResult } from './utils/logger';
import { makeRowFingerprint, validateDateValue } from './utils/validators';

dotenv.config();

const azureConnectionString = process.env.AZURE_CONNECTION_STRING ?? '';
const defaultContainerName = process.env.AZURE_CONTAINER_NAME ?? '';
const defaultDbName = process.env.MONGO_DB_NAME ?? '';
const INSERT_BATCH_SIZE = 2000;
const PARQUET_ROW_CHUNK = 50_000;

if (!azureConnectionString || !defaultContainerName) {
  throw new Error('Please define AZURE_CONNECTION_STRING and AZURE_CONTAINER_NAME in .env file');
}

type FileFormat = 'csv' | 'parquet';

function getFileFormat(blobName: string): FileFormat {
  const lower = blobName.toLowerCase();
  if (lower.endsWith('.parquet')) return 'parquet';
  if (lower.endsWith('.csv')) return 'csv';
  throw new Error(`Unsupported blob format for ${blobName} (expected .csv or .parquet)`);
}

function getContainerClient(
  blobServiceClient: BlobServiceClient,
  cache: Map<string, ContainerClient>,
  containerName: string
): ContainerClient {
  const cached = cache.get(containerName);
  if (cached) return cached;

  const containerClient = blobServiceClient.getContainerClient(containerName);
  cache.set(containerName, containerClient);
  return containerClient;
}

function getFileLabel(blobName: string): string {
  return blobName.split('/').pop()!.replace(/\.(csv|parquet)$/i, '');
}

/** Coerce parquet cell values to strings so Mongo docs match CSV ETL. */
function cellToString(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'bigint' || typeof value === 'boolean') {
    return String(value);
  }
  if (value instanceof Date) {
    const y = value.getUTCFullYear();
    const m = String(value.getUTCMonth() + 1).padStart(2, '0');
    const d = String(value.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return String(value);
}

type PreparedFile = {
  config: EtlConfig;
  fileLabel: string;
  records: Record<string, string>[];
};

/** Bypass TS CommonJS rewrite of `import()` → `require()` for ESM-only packages. */
function importEsm<T>(specifier: string): Promise<T> {
  return new Function('specifier', 'return import(specifier)')(specifier) as Promise<T>;
}

async function downloadBlobToTemp(
  containerClient: ContainerClient,
  blobName: string,
  fileLabel: string,
  format: FileFormat
): Promise<string> {
  const blobClient = containerClient.getBlobClient(blobName);
  const ext = format === 'parquet' ? 'parquet' : 'csv';
  const tmpPath = path.join(os.tmpdir(), `etl-${fileLabel}-${Date.now()}.${ext}`);
  log.info(`Downloading ${fileLabel} to temp file…`);
  await blobClient.downloadToFile(tmpPath);
  const stat = await fs.stat(tmpPath);
  log.info(`Downloaded ${fileLabel}: ${(stat.size / (1024 * 1024)).toFixed(1)} MiB`);
  return tmpPath;
}

async function* iterateCsvRows(tmpPath: string): AsyncGenerator<Record<string, string>> {
  const parser = createReadStream(tmpPath).pipe(
    parse({ columns: true, skip_empty_lines: true, trim: true, bom: true })
  );
  for await (const record of parser) {
    yield record as Record<string, string>;
  }
}

async function* iterateParquetRows(tmpPath: string): AsyncGenerator<Record<string, string>> {
  const hy = await importEsm<{
    parquetReadObjects: (opts: {
      file: ArrayBuffer;
      compressors?: unknown;
      rowStart?: number;
      rowEnd?: number;
    }) => Promise<Record<string, unknown>[]>;
    parquetMetadataAsync: (file: ArrayBuffer) => Promise<{ num_rows: number | bigint }>;
  }>('hyparquet');
  const { compressors } = await importEsm<{ compressors: unknown }>('hyparquet-compressors');

  log.info('Reading parquet rows…');
  const nodeBuffer = await fs.readFile(tmpPath);
  const file = nodeBuffer.buffer.slice(
    nodeBuffer.byteOffset,
    nodeBuffer.byteOffset + nodeBuffer.byteLength
  );

  const metadata = await hy.parquetMetadataAsync(file);
  const numRows = Number(metadata.num_rows);
  let yielded = 0;

  for (let start = 0; start < numRows; start += PARQUET_ROW_CHUNK) {
    const end = Math.min(start + PARQUET_ROW_CHUNK, numRows);
    const rows = await hy.parquetReadObjects({ file, compressors, rowStart: start, rowEnd: end });

    for (const row of rows) {
      yielded++;
      const asStrings: Record<string, string> = {};
      for (const key of Object.keys(row)) {
        asStrings[key] = cellToString(row[key]);
      }
      yield asStrings;
    }

    if (yielded % 100_000 === 0 || end === numRows) {
      log.info(`Parsed parquet: ${yielded.toLocaleString()} / ${numRows.toLocaleString()} rows…`);
    }
  }
}

async function validateAndPrepareFile(
  config: EtlConfig,
  containerClient: ContainerClient
): Promise<{ result: ProcessResult; prepared?: PreparedFile }> {
  const { blobName, collectionName, requiredColumns } = config;
  const fileLabel = getFileLabel(blobName);
  const format = getFileFormat(blobName);
  log.processing(`${fileLabel} (validate)`, collectionName);

  let tmpPath: string | undefined;

  try {
    const blobClient = containerClient.getBlobClient(blobName);

    if (!(await blobClient.exists())) {
      log.notFound(blobName);
      return { result: 'skipped' };
    }

    tmpPath = await downloadBlobToTemp(containerClient, blobName, fileLabel, format);

    const rowIterator =
      format === 'parquet' ? iterateParquetRows(tmpPath) : iterateCsvRows(tmpPath);

    const requiredSet = new Set(requiredColumns);
    const records: Record<string, string>[] = [];
    let headersValidated = false;
    const dateErrors: string[] = [];
    const seenRows = new Map<string, number>();
    const duplicateSamples: string[] = [];
    let rowNumber = 0;

    for await (const record of rowIterator) {
      rowNumber++;
      if (!headersValidated) {
        const validation = validateColumns(Object.keys(record), requiredColumns);

        if (validation.extraColumns.length > 0) {
          log.warn(`Extra columns in ${fileLabel} (skipped):`);
          validation.extraColumns.forEach((col) => log.warnItem(col));
        }

        if (!validation.valid) {
          log.error(`Stopped ${fileLabel} — missing required columns:`);
          validation.missingColumns.forEach((col) => log.errorItem(col));
          return { result: 'failed' };
        }

        headersValidated = true;
      }

      const cleanRecord: Record<string, string> = {};
      for (const key in record) {
        const cleanKey = normalizeColumnName(key);
        if (requiredSet.has(cleanKey)) {
          cleanRecord[cleanKey] = record[key];
        }
      }

      for (const dc of config.dateColumns) {
        const val = cleanRecord[dc.name];
        const res = validateDateValue(val, dc.formats);
        if (!res.ok) {
          if (dateErrors.length < 20) {
            dateErrors.push(
              `${dc.name}="${String(val ?? '').trim()}" (expected: ${res.expected})`
            );
          }
        }
      }

      const fp = makeRowFingerprint(cleanRecord, requiredColumns);
      const firstSeen = seenRows.get(fp);
      if (firstSeen !== undefined) {
        if (duplicateSamples.length < 10) {
          const hintCols = [
            'order_id',
            'campaign_name',
            'campaign',
            'asin',
            'sku',
            'fnsku',
            'date',
            'purchase_date',
            'country',
            'year_month',
          ]
            .filter((c) => c in cleanRecord)
            .slice(0, 5)
            .map((c) => `${c}="${String(cleanRecord[c] ?? '').trim()}"`)
            .join(', ');
          duplicateSamples.push(`row ${rowNumber} duplicates row ${firstSeen}${hintCols ? ` (${hintCols})` : ''}`);
        }
      } else {
        seenRows.set(fp, rowNumber);
      }

      records.push(cleanRecord);

      if (format === 'csv' && rowNumber % 100_000 === 0) {
        log.info(`Parsed ${fileLabel}: ${rowNumber.toLocaleString()} rows…`);
      }
    }

    if (!headersValidated) {
      log.error(`Stopped ${fileLabel} — file has no data rows to validate columns`);
      return { result: 'failed' };
    }

    if (records.length === 0) {
      log.info(`No data in ${fileLabel}`);
      return { result: 'skipped' };
    }

    if (duplicateSamples.length > 0) {
      log.error(`Stopped ${fileLabel} — duplicate rows found`);
      duplicateSamples.forEach((s) => log.errorItem(s));
      log.errorItem('Fix duplicates in source file then re-run ETL');
      return { result: 'failed' };
    }

    if (dateErrors.length > 0) {
      log.error(`Stopped ${fileLabel} — invalid date format(s) found:`);
      dateErrors.forEach((e) => log.errorItem(e));
      log.errorItem('Fix date values to the expected formats and re-run ETL');
      return { result: 'failed' };
    }

    log.info(`Validated ${fileLabel}: ${records.length.toLocaleString()} rows OK`);
    return { result: 'success', prepared: { config, fileLabel, records } };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    log.error(`Error with ${fileLabel}: ${message}`);
    return { result: 'failed' };
  } finally {
    if (tmpPath) {
      await fs.unlink(tmpPath).catch(() => undefined);
    }
  }
}

async function uploadAtomic(db: Db, prepared: PreparedFile): Promise<ProcessResult> {
  const { config, fileLabel, records } = prepared;
  const { collectionName } = config;
  log.processing(`${fileLabel} (upload)`, collectionName);

  const tmpName = `${collectionName}__tmp_${Date.now()}`;
  try {
    const tmp = db.collection(tmpName);

    for (let i = 0; i < records.length; i += INSERT_BATCH_SIZE) {
      const batch = records.slice(i, i + INSERT_BATCH_SIZE);
      await tmp.insertMany(batch, { ordered: true });
      if (records.length > INSERT_BATCH_SIZE && (i + INSERT_BATCH_SIZE) % 50_000 < INSERT_BATCH_SIZE) {
        log.info(
          `Uploading ${fileLabel}: ${Math.min(i + INSERT_BATCH_SIZE, records.length).toLocaleString()} / ${records.length.toLocaleString()}`
        );
      }
    }

    await tmp.rename(collectionName, { dropTarget: true });
    log.success(collectionName, records.length);
    return 'success';
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    log.error(`Upload failed for ${fileLabel}: ${message}`);
    log.warn(`Old data kept unchanged for [${collectionName}]`);
    try {
      await db.collection(tmpName).drop();
    } catch {
      // temp may not exist
    }
    return 'failed';
  }
}

async function start(): Promise<void> {
  const client = resolveEtlClient();
  const configs = filterEtlConfigs(client);

  log.init();
  log.banner(client === 'all' ? 'all clients' : client);
  log.start(`Starting ETL [${client}] — ${configs.length} file(s) selected (${etlConfigs.length} total configured)`);

  if (configs.length === 0) {
    log.warn(`No ETL configs found for client "${client}"`);
    return;
  }

  const blobServiceClient = BlobServiceClient.fromConnectionString(azureConnectionString);
  const containerCache = new Map<string, ContainerClient>();

  const validation = { success: 0, failed: 0, skipped: 0 };
  const upload = { success: 0, failed: 0, skipped: 0 };

  try {
    // Validate + upload one file at a time (keeps memory down for large parquet)
    for (const config of configs) {
      const containerName = config.azureContainer ?? defaultContainerName;
      const containerClient = getContainerClient(blobServiceClient, containerCache, containerName);
      const r = await validateAndPrepareFile(config, containerClient);
      validation[r.result]++;
      if (!r.prepared) continue;

      const dbName = r.prepared.config.mongoDbName ?? defaultDbName;
      const db = await connectToDatabase(dbName);
      const u = await uploadAtomic(db, r.prepared);
      upload[u]++;
      r.prepared.records.length = 0;
    }

    log.summary('✅ Validation Summary', validation.success, validation.failed, validation.skipped);
    const totalNotUploaded = validation.failed + validation.skipped + upload.failed + upload.skipped;
    const skippedNotUploaded = validation.failed + validation.skipped + upload.skipped;
    if (totalNotUploaded > 0) {
      log.info(
        `Not uploaded — Validation failed: ${validation.failed}, Validation skipped: ${validation.skipped}, Upload failed: ${upload.failed}, Upload skipped: ${upload.skipped}`
      );
    }
    log.summary('📦 Upload Summary', upload.success, upload.failed, skippedNotUploaded);
    log.complete(upload.success, upload.failed, skippedNotUploaded);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    log.error(`Critical error: ${message}`);
  } finally {
    await closeDatabase();
  }
}

start();

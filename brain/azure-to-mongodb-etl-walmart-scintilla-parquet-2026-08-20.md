# Walmart Scintilla: CSV → Parquet (azure-to-mongodb-etl)

Date: 2026-08-21

## Scope

**Only** Azure blobs whose filename starts with `walmart_scintilla` switch from CSV to Parquet.

| Parquet blob | MongoDB collection |
|---|---|
| walmart_scintilla_inventory.parquet | walmart_scintilla_inventory |
| walmart_scintilla_order_forecast.parquet | walmart_scintilla_order_forecast |
| walmart_scintilla_sales.parquet | walmart_scintilla_sales |
| walmart_scintilla_sku.parquet | walmart_scintilla_sku |
| walmart_scintilla_store_sales.parquet | walmart_scintilla_store_sales |

Not changed: sprout/kehe/waitrose/sps (still CSV). `walmart_po_vs_supply.csv` is not in this ETL.

## Code

- `mapping.ts` — five walmart_scintilla configs use `.parquet`
- `index.ts` — detects `.csv` vs `.parquet`; Parquet via `hyparquet` + compressors (ESM dynamic import); chunked row reads (50k); validate+upload one file at a time
- `columnSchemas.ts` — `walmart_calendar_quarter` dropped from store_sales required cols (absent in parquet)
- `package.json` — Node heap 8GB for large store_sales

## Notes

- Values coerced to strings (same Mongo shape as CSV ETL).
- Both CSV and Parquet copies may exist in Azure; ETL reads **only** the `.parquet` paths for these five.

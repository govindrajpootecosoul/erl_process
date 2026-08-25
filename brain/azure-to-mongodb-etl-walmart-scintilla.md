# Walmart Scintilla ETL files (azure-to-mongodb-etl)

Added 2026-07-14. Source path: `sanity_data/retail/` in Azure container.

**Format (2026-08-21):** Only files starting with `walmart_scintilla` use **Parquet**. Collection names and columns stay the same (except store_sales no longer requires `walmart_calendar_quarter`).

| Blob | MongoDB collection |
|---|---|
| walmart_scintilla_inventory.parquet | walmart_scintilla_inventory |
| walmart_scintilla_order_forecast.parquet | walmart_scintilla_order_forecast |
| walmart_scintilla_sales.parquet | walmart_scintilla_sales |
| walmart_scintilla_sku.parquet | walmart_scintilla_sku |
| walmart_scintilla_store_sales.parquet | walmart_scintilla_store_sales |

## Date columns validated

- inventory: `report_date`
- order_forecast: `sugg_order_dt`, `order_place_dt`, `sched_arvl_dt`
- sales / store_sales: `business_date`
- sku: none

## Notes

- Other retailers remain CSV. `walmart_po_vs_supply.csv` is out of scope.
- Parquet read: `hyparquet` in 50k-row chunks; validate+upload per file; Node `--max-old-space-size=8192`.
- Schemas: `columnSchemas.ts`; wiring: `mapping.ts`.

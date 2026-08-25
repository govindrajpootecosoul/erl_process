# azure-to-mongodb-etl configured files

All blobs under `sanity_data/retail/`.

## Existing (CSV — unchanged)

- sprout_inventory.csv → sprouts_inventory
- sprout_chain_store.csv → sprouts_chain_store
- kehe_inventory.csv → kehe_inventory
- kehe_chain_store.csv → kehe_chain_store
- waitrose_commerece.csv → purchase_orders_waitrose
- sps_commerce.csv → purchase_orders_sps

## Walmart Scintilla only (Parquet as of 2026-08-20/21)

Only blobs whose name **starts with** `walmart_scintilla` use Parquet. Other `walmart_*` files (e.g. `walmart_po_vs_supply.csv`) are not part of this ETL mapping and stay as-is.

- walmart_scintilla_inventory.parquet → walmart_scintilla_inventory
- walmart_scintilla_order_forecast.parquet → walmart_scintilla_order_forecast
- walmart_scintilla_sales.parquet → walmart_scintilla_sales
- walmart_scintilla_sku.parquet → walmart_scintilla_sku
- walmart_scintilla_store_sales.parquet → walmart_scintilla_store_sales

Column names match the previous CSV sources. `store_sales` parquet does not include `walmart_calendar_quarter` (removed from required schema).

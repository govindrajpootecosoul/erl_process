# Pattex schema column renames (2026-07-16)

CSV headers changed; schemas updated to match "extra" names and drop old "missing" ones.

## Renames (buybox / revenue / inventory / marketing)

| Old (removed) | New (kept) |
|---|---|
| vendor_confirmation_% | vendor_confirmation_pct |
| overall_vendor_lead_time_(days) | overall_vendor_lead_time_days |
| aged_90+_days_sellable_inventory | aged_90_plus_days_sellable_inventory |
| aged_90+_days_sellable_units | aged_90_plus_days_sellable_units |
| no/low_stock_wt_open_pos | no_low_stock_wt_open_pos |
| no/low_stock_wt_no_open_pos | no_low_stock_wt_no_open_pos |
| click_thru_rate_(ctr) | click_thru_rate_ctr |
| cost_per_click_(cpc) | cost_per_click_cpc |
| total_advertising_cost_of_sales_(acos) | total_advertising_cost_of_sales_acos |
| total_return_on_advertising_spend_(roas) | total_return_on_advertising_spend_roas |

## Removed

- `organic_sale` from pattex_revenue (no longer in CSV)

## noon_core_inventory

| Old | New |
|---|---|
| `_` | unallocated_inventory |
| express_(fbn) | express_fbn |

## Added `country`

buybox, revenue, inventory, marketing, seller_central_ads, vendor_central_ads, noon_minutes_ads/inventory/sales, noon_core_ads/inventory/sales.

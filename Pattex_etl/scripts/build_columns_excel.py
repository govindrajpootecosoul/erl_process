"""Build pattex_columns_schema.xlsx from schemas dump (required Azure columns)."""
import json
from pathlib import Path

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

ROOT = Path(__file__).resolve().parent
DUMP = ROOT / "required_columns_dump.json"
OUT = ROOT.parent / "pattex_required_columns.xlsx"

HEADER_FILL = PatternFill("solid", fgColor="1F4E79")
HEADER_FONT = Font(bold=True, color="FFFFFF")
ALT_FILL = PatternFill("solid", fgColor="D6EAF8")
THIN = Border(
    left=Side(style="thin", color="B0B0B0"),
    right=Side(style="thin", color="B0B0B0"),
    top=Side(style="thin", color="B0B0B0"),
    bottom=Side(style="thin", color="B0B0B0"),
)


def style_header_row(ws, row=1, cols=1):
    for c in range(1, cols + 1):
        cell = ws.cell(row, c)
        cell.fill = HEADER_FILL
        cell.font = HEADER_FONT
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        cell.border = THIN


def autosize(ws, max_width=70):
    for col in ws.columns:
        letter = get_column_letter(col[0].column)
        length = 0
        for cell in col:
            val = str(cell.value) if cell.value is not None else ""
            length = max(length, len(val))
        ws.column_dimensions[letter].width = min(max(length + 2, 12), max_width)


def main():
    data = json.loads(DUMP.read_text(encoding="utf8"))
    wb = Workbook()

    # --- Summary ---
    ws = wb.active
    ws.title = "Summary"
    headers = [
        "#",
        "Azure File",
        "Azure Blob Path",
        "Mongo Collection",
        "Mongo DB",
        "Azure Container",
        "Required Columns Count",
        "Date Columns (required)",
    ]
    ws.append(headers)
    style_header_row(ws, 1, len(headers))
    for i, item in enumerate(data, 1):
        ws.append(
            [
                i,
                item["azureFile"],
                item["azureBlobPath"],
                item["mongoCollection"],
                item["mongoDb"],
                item["azureContainer"],
                item["requiredColumnCount"],
                ", ".join(item.get("dateColumns", [])),
            ]
        )
        for c in range(1, len(headers) + 1):
            cell = ws.cell(i + 1, c)
            cell.border = THIN
            if i % 2 == 0:
                cell.fill = ALT_FILL
    ws.freeze_panes = "A2"
    autosize(ws, 80)

    # --- All required columns ---
    ws_all = wb.create_sheet("Required_Columns")
    all_headers = [
        "#",
        "Azure File",
        "Azure Blob Path",
        "Mongo Collection",
        "Mongo DB",
        "Col #",
        "Required Column Name (Azure)",
        "Is Date Column",
    ]
    ws_all.append(all_headers)
    style_header_row(ws_all, 1, len(all_headers))
    row = 2
    for item in data:
        date_set = set(item.get("dateColumns", []))
        for ci, col in enumerate(item["requiredColumns"], 1):
            ws_all.append(
                [
                    item["index"],
                    item["azureFile"],
                    item["azureBlobPath"],
                    item["mongoCollection"],
                    item["mongoDb"],
                    ci,
                    col,
                    "YES" if col in date_set else "",
                ]
            )
            for c in range(1, len(all_headers) + 1):
                cell = ws_all.cell(row, c)
                cell.border = THIN
                if item["index"] % 2 == 0:
                    cell.fill = ALT_FILL
            row += 1
    ws_all.freeze_panes = "A2"
    ws_all.auto_filter.ref = f"A1:H{row - 1}"
    autosize(ws_all, 70)

    # --- Per-file sheets ---
    for item in data:
        sheet_name = item["mongoCollection"][:31]
        base = sheet_name
        n = 1
        while sheet_name in wb.sheetnames:
            suffix = f"_{n}"
            sheet_name = base[: 31 - len(suffix)] + suffix
            n += 1
        ws_f = wb.create_sheet(sheet_name)
        meta = [
            ("Azure File", item["azureFile"]),
            ("Azure Blob Path", item["azureBlobPath"]),
            ("Mongo Collection", item["mongoCollection"]),
            ("Mongo DB", item["mongoDb"]),
            ("Azure Container", item["azureContainer"]),
            ("Required Columns Count", item["requiredColumnCount"]),
            ("Note", "These names are required in Azure file (normalized: spaces/dots -> _, lowercase)"),
        ]
        for label, value in meta:
            ws_f.append([label, value])
            ws_f.cell(ws_f.max_row, 1).font = Font(bold=True)
        ws_f.append([])
        ws_f.append(["Col #", "Required Column Name (Azure)", "Is Date Column"])
        header_row = ws_f.max_row
        style_header_row(ws_f, header_row, 3)
        date_set = set(item.get("dateColumns", []))
        for ci, col in enumerate(item["requiredColumns"], 1):
            r = header_row + ci
            ws_f.cell(r, 1, ci).border = THIN
            ws_f.cell(r, 2, col).border = THIN
            ws_f.cell(r, 3, "YES" if col in date_set else "").border = THIN
            if ci % 2 == 0:
                for c in range(1, 4):
                    ws_f.cell(r, c).fill = ALT_FILL
        ws_f.freeze_panes = f"A{header_row + 1}"
        autosize(ws_f, 70)

    wb.save(OUT)
    print(f"Saved: {OUT}")
    print(f"Files: {len(data)}")
    print(f"Total required column rows: {sum(len(x['requiredColumns']) for x in data)}")


if __name__ == "__main__":
    main()

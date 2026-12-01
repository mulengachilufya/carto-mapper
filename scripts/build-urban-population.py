"""Extract the largest urban centres per country from UN WUP 2025 table F21.

Usage: python scripts/build-urban-population.py WUP2025-F21-DEGURBA-Cities_Pop.xlsx
Requires openpyxl for fixture generation only. Source:
https://population.un.org/wup/assets/Download/Cities/WUP2025-F21-DEGURBA-Cities_Pop.xlsx
"""
from collections import defaultdict
import json
from pathlib import Path
import sys

from openpyxl import load_workbook

FIRST_YEAR, LAST_YEAR = 2022, 2030
workbook = load_workbook(sys.argv[1], read_only=True, data_only=True)
rows = iter(workbook["Data"].values)
headers = list(next(rows))
years = [headers.index(str(year)) for year in range(FIRST_YEAR, LAST_YEAR + 1)]
countries = defaultdict(list)

for row in rows:
    iso, name, longitude, latitude = (row[headers.index(key)] for key in (
        "ISO3_Code", "City_Name", "PWCent_Longitude", "PWCent_Latitude",
    ))
    if not (iso and name and longitude is not None and latitude is not None):
        continue
    counts = [round(row[column] * 1000) if isinstance(row[column], (int, float)) else None for column in years]
    if any(value is not None for value in counts):
        countries[iso].append([name, round(longitude, 5), round(latitude, 5), counts])

# Retain the union of each year's largest cities so changes in order remain verifiable.
for iso, places in countries.items():
    keep = set()
    for offset in range(len(years)):
        ordering = sorted(range(len(places)), key=lambda i: -(places[i][3][offset] or 0))
        keep.update(ordering[:20])
    countries[iso] = [
        {"name": name, "longitude": lon, "latitude": lat, "population": counts}
        for i, (name, lon, lat, counts) in enumerate(places) if i in keep
    ]

output = Path(__file__).resolve().parents[1] / "lib/engine/data/un-urban-population.json"
output.write_text(json.dumps({"firstYear": FIRST_YEAR, "lastYear": LAST_YEAR, "countries": countries},
                             ensure_ascii=False, separators=(",", ":"), sort_keys=True) + "\n", encoding="utf8")

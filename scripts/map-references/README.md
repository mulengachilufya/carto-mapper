# CartoMapper map references

Run `npm run check:maps` from the repository root. The six cases check geography matches and numeric values before generating production SVG, PNG and PDF. The exported raster is compared to the reviewed image at 800 pixels wide for reports and slides and 390 pixels wide for social. The suite uses the pinned Carlito copies under the included Open Font License and runs without accessing external data or a database.

The US county map uses the Census Bureau's Vintage 2024 estimate. Washington County, Oregon, deliberately starts with the ambiguous label “Washington County.” The Nordic and East African population maps and the Asian and Caribbean migration maps use 2023 World Bank values. The East African case deliberately omits Eritrea's value to exercise the no-data treatment. The São Paulo case uses Natural Earth populated-place coordinates, including nearby cities and names with accents. Each case records its source link in `cases.json`.

To review a rendering change, generate candidates in a separate directory.

```sh
CARTOMAPPER_REFERENCE_OUTPUT=/tmp/cartomapper-candidates npm run check:maps
```

Check the numbers and place names first. Inspect the candidates at the intended size, especially the 390-pixel social cards and the A4 PDFs at actual page size. Replace only the corresponding PNGs after reviewing the intended change. Run the suite again against the updated references.

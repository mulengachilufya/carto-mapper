import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import Module, { createRequire } from "node:module";
import { test } from "node:test";
import ts from "typescript";
import sharp from "sharp";

const loadProject = createRequire(import.meta.url);
const scriptDir = import.meta.dirname;
const root = path.resolve(scriptDir, "..");
const fixtures = path.join(scriptDir, "map-references");
const proposed = process.env.CARTOMAPPER_REFERENCE_OUTPUT;
process.chdir(root);

// Use the production artwork modules without running a Next server or a database.
const resolve = Module._resolveFilename;
Module._resolveFilename = function (specifier, ...args) {
  return resolve.call(this, specifier.startsWith("@/") ? path.join(root, specifier.slice(2)) : specifier, ...args);
};
const load = Module._load;
Module._load = function (specifier, ...args) {
  return specifier === "server-only" ? {} : load.call(this, specifier, ...args);
};
for (const extension of [".ts", ".tsx"]) {
  Module._extensions[extension] = (module, fileName) => module._compile(ts.transpileModule(fs.readFileSync(fileName, "utf8"), {
    fileName, compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText, fileName);
}

// Freeze the font source. The tests still use the application's font and export pipelines.
const fonts = ["Regular", "Bold"].map((weight) => fs.readFileSync(path.join(fixtures, "fonts", `Carlito-${weight}.ttf`)));
const fetchOriginal = globalThis.fetch;
globalThis.fetch = (url, options) => {
  if (String(url).startsWith("https://fonts.googleapis.com/")) {
    const font = String(url).endsWith("700") ? "Bold" : "Regular";
    return Promise.resolve(new Response(`url(https://fonts.gstatic.com/test/${font}.ttf)`));
  }
  if (String(url).startsWith("https://fonts.gstatic.com/test/")) {
    return Promise.resolve(new Response(fonts[String(url).endsWith("Bold.ttf") ? 1 : 0]));
  }
  return fetchOriginal(url, options);
};

const { artwork, rasterize } = loadProject("../lib/export/artwork");
const { makePdf } = loadProject("../lib/export/vector");
const { auditCoordinates, auditPlaces, chooseJoin, joinScope } = loadProject("../lib/cartography/join");
const { centroidOf, countriesFromTopology, unitsFromTopology } = loadProject("../lib/cartography/geo");
const { parseMapSpec } = loadProject("../lib/mapspec/schema");
const world = countriesFromTopology(loadProject("../public/geodata/countries-50m.json"));
const usCounties = unitsFromTopology(loadProject("../public/geodata/subdivisions/USA-2.json"));

function readJoin(map, spec, rows = map.rows) {
  return chooseJoin(rows.map(({ place }) => place), world, map.id === "usa-counties" ? { adm2: usCounties } : undefined, map.geography.level);
}

async function compare(name, image) {
  if (proposed) {
    fs.mkdirSync(proposed, { recursive: true });
    fs.writeFileSync(path.join(proposed, `${name}.png`), image);
    return;
  }
  const pixels = (bytes) => sharp(bytes).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const [actual, baseline] = await Promise.all([pixels(image), pixels(path.join(fixtures, `${name}.png`))]);
  assert.deepEqual(actual.info, baseline.info);
  let changed = 0;
  for (let index = 0; index < actual.data.length; index += 3) {
    if ([0, 1, 2].some((channel) => Math.abs(actual.data[index + channel] - baseline.data[index + channel]) > 18)) changed++;
  }
  assert.ok(changed / (actual.info.width * actual.info.height) < 0.002, `${name}: ${changed} pixels differ from the reference`);
}

for (const map of loadProject("./map-references/cases.json")) {
  test(map.id, async () => {
    let spec = parseMapSpec({
      title: map.title, geography: map.geography, mapType: map.mapType,
      data: { valueLabel: map.units, ...map.data, units: map.units },
      page: { destination: map.destination, orientation: map.orientation },
      dataSource: map.source, dataDate: map.period,
    });
    const points = map.data.latField;
    const join = points ? null : readJoin(map, spec);
    const entries = join ? auditPlaces(map.rows, join, spec).entries : auditCoordinates(map.rows, spec);
    assert.deepEqual(entries.map((row) => row.status), map.checks.statuses);
    if (map.correction && join) {
      const { index, desired, near } = map.correction;
      assert.ok(entries[index].options.length > 1);
      const corrected = entries[index].options.find((unit) => {
        const [lon, lat] = centroidOf(unit);
        return unit.properties.name === desired && Math.abs(lon - near[0]) < 1 && Math.abs(lat - near[1]) < 1;
      });
      assert.ok(corrected);
      const boundary = join.keyOf(corrected);
      spec = parseMapSpec({ ...spec, placeCorrections: { [index]: { input: map.rows[index].place, scope: joinScope(spec, join), boundary } } });
      assert.equal(auditPlaces(map.rows, join, spec).entries[index].status, "matched");
      assert.equal(auditPlaces(map.rows, join, spec).values.get(boundary), map.rows[index].value);
      const invalid = [...map.rows];
      invalid[index] = { ...invalid[index], place: "Unknown county" };
      assert.equal(auditPlaces(invalid, join, spec).entries[index].status, "unmapped");
      const conflict = [...map.rows, { place: "Los Angeles", value: 1 }];
      assert.equal(auditPlaces(conflict, join, spec).entries.at(-1).status, "conflict");
    }
    if (points) {
      const invalid = map.rows.map((row, index) => index ? row : { ...row, latitude: 100 });
      const check = auditCoordinates(invalid, spec)[0];
      assert.equal(check.status, "unmapped");
      const fixed = parseMapSpec({ ...spec, coordinateCorrections: { 0: { input: check.input, lat: map.rows[0].latitude, lon: map.rows[0].longitude } } });
      assert.equal(auditCoordinates(invalid, fixed)[0].status, "matched");
    }
    const finalEntries = join ? auditPlaces(map.rows, join, spec).entries : auditCoordinates(map.rows, spec);
    for (const entry of finalEntries) {
      if (!map.data.valueField || entry.status !== "matched") continue;
      assert.equal(entry.value, map.rows[entry.index][map.data.valueField]);
    }
    const [index, value] = map.checks.value;
    assert.equal(finalEntries[index].value, value);

    const result = await artwork(spec, map.rows, false);
    const { svg, width, height } = result;
    const expectedSize = map.destination === "social" ? [648, 810] : map.destination === "briefing" ? [960, 540]
      : map.orientation === "landscape" ? [841.89, 595.28] : [595.28, 841.89];
    assert.deepEqual([width, height], expectedSize);
    const legendPlacement = map.destination === "briefing" || map.orientation === "landscape" ? "beside" : "below";
    assert.ok(svg.includes(`data-legend-placement="${legendPlacement}"`));
    const titleBlocks = [...svg.matchAll(/<text[^>]+font-weight="700"[^>]*>([^<]*)<\/text>/g)].map((match) => match[1]);
    assert.ok(titleBlocks.join(" ").includes(map.title), "Title should remain complete");
    for (const text of [map.title.split(" ").slice(0, 2).join(" "), map.period, map.units, ...map.checks.labels])
      assert.ok(svg.includes(text), `Missing from vector artwork: ${text}`);
    assert.ok(svg.includes(map.source.slice(0, 19)));
    assert.equal(result.fonts.length, 2);
    const image = await rasterize(svg, map.destination === "social" ? 390 : 800, result.fonts, spec.typography.text);
    const pdf = await makePdf(svg, width, height, result.fonts);
    assert.equal(pdf.toString("ascii", 0, 5), "%PDF-");
    assert.ok(pdf.includes(Buffer.from(`/MediaBox [0 0 ${width} ${height}]`)), "Expected PDF page size");
    await compare(map.id, image);
    if (proposed) fs.writeFileSync(path.join(proposed, `${map.id}.pdf`), pdf);
  });
}

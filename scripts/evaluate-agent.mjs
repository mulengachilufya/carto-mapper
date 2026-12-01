import assert from "node:assert/strict";
import { test } from "node:test";

const base = process.env.CARTOMAPPER_EVAL_URL ?? "http://127.0.0.1:3000";
const places = ["France", "Germany", "Italy", "Spain"];

function data(field, values, options = {}) {
  return {
    table: {
      columns: ["Country", field],
      rows: values.map((value, index) => ({ Country: places[index], [field]: value })),
      rowCount: values.length,
      ...options,
    },
    roles: { nameField: "Country", valueField: field },
  };
}

async function plan(body, expectedStatus = 200) {
  const response = await fetch(new URL("/api/generate-spec", base), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  assert.equal(response.status, expectedStatus, JSON.stringify(result));
  return result;
}

const missing = [
  ["A numeric story needs evidence", { vibe: "Unemployment rate by state, United States" }, /values/],
  ["A location story needs a list", { vibe: "Public universities in Zambia" }, /places or coordinates/],
  ["An empty values column is missing evidence", { vibe: "Renewable energy by country", ...data("Renewable (%)", ["", null, "N/A"]) }, /measured values/],
  ["Counts are never relabelled as rates", { vibe: "Unemployment rate by country", ...data("Unemployment count", [240, 371]) }, /counts or totals/],
  ["Coordinates cannot be filled with zero from blanks", {
    vibe: "Our store locations",
    table: { columns: ["lat", "lon"], rows: [{ lat: "", lon: null }], rowCount: 1 },
    roles: { latField: "lat", lonField: "lon" },
  }, /valid latitude and longitude/],
];

for (const [name, input, issue] of missing) {
  test(name, async () => assert.match((await plan(input, 422)).message, issue));
}

test("A real zero is a measured value", async () => {
  const { spec } = await plan({ vibe: "Renewable energy by country", ...data("Renewable (%)", [0, null]) });
  assert.equal(spec.mapType, "choropleth");
  assert.equal(spec.data.illustrative, undefined);
});

test("An explicit 0.5 percent stays 0.5 percent", async () => {
  const { spec } = await plan({ vibe: "Renewable energy by country", ...data("Renewable", ["0.5%", "0.3%"]) });
  assert.match(spec.data.valueLabel, /%/);
  assert.equal(spec.data.valueFormat, ",~g");
});

test("Explicit fractions use percentage formatting", async () => {
  const { spec } = await plan({ vibe: "Renewable energy by country", ...data("Renewable fraction", [0.5, 0.3]) });
  assert.equal(spec.data.valueFormat, ".1%");
});

test("A raw ratio without declared units stays numeric", async () => {
  const { spec } = await plan({ vibe: "Index by country", ...data("Index", [0.4, 0.2]) });
  assert.equal(spec.data.valueFormat, ",~g");
});

test("An explicit demo is marked in both subtitle and source", async () => {
  const { spec } = await plan({ vibe: "Illustrative renewable energy by country", ...data("Renewable (%)", [14, 40], { illustrative: true }) });
  assert.equal(spec.data.illustrative, true);
  assert.match(spec.subtitle, /illustrative/i);
  assert.match(spec.source, /illustrative/i);
});

test("A political reference map uses boundaries without inventing a table", async () => {
  const { spec, rows } = await plan({ vibe: "Provinces of Japan" });
  assert.equal(spec.mapType, "reference");
  assert.equal(spec.geography.region, "Japan");
  assert.equal(rows, null);
});

test("A footprint can use countries the user explicitly names", async () => {
  const { spec, rows } = await plan({ vibe: "Where we work: France, Germany and Italy" });
  assert.equal(spec.mapType, "footprint");
  assert.deepEqual(rows.map(({ Country }) => Country), places.slice(0, 3));
});

for (const [medium, layout] of [["technical report", "report"], ["feature story", "feature"], ["atlas", "centered"]]) {
  test(`Compose the map for a ${medium}`, async () => {
    const { spec } = await plan({ vibe: `Renewable energy by country for a ${medium}`, ...data("Renewable (%)", [25, 40]) });
    assert.equal(spec.page.layout, layout);
  });
}


test("A brief about the most developed Zambian towns maps published 2026 population projections", async () => {
  const { spec, rows, researchedRoles } = await plan({ vibe: "Which Zambian towns are the most developed as of 2026?" });
  assert.equal(spec.geography.region, "Zambia");
  assert.equal(spec.mapType, "proportional_symbol");
  assert.equal(spec.dataDate, "2026 UN projection");
  assert.match(spec.subtitle, /proxy/);
  assert.match(spec.research.method, /infrastructure/);
  assert.match(spec.research.sources[0].title, /UN DESA/);
  assert.equal(rows.length, 10);
  assert.deepEqual(rows.slice(0, 3).map(({ Place, Population }) => [Place, Population]),
    [["Lusaka", 3629896], ["Kitwe", 690619], ["Ndola", 544747]]);
  assert.ok(rows.every(({ Latitude, Longitude }) => Latitude < 0 && Longitude > 0));
  assert.equal(researchedRoles.latField, "Latitude");
});

test("A research instruction sent as a legacy place row does not make a country map", async () => {
  const { spec } = await plan({
    vibe: "Show the 3 largest cities in Japan by population in 2025",
    table: { columns: ["Place"], rows: [{ Place: "do the research" }], rowCount: 1 },
    roles: { nameField: "Place" },
    geography: { level: "world", region: "World" },
  });
  assert.equal(spec.geography.region, "Japan");
  assert.equal(spec.dataDate, "2025 UN estimate");
  assert.equal(spec.mapType, "proportional_symbol");
});


test("Uploaded farm waypoints in New Zealand use their local extent", async () => {
  const rows = [
    { place: "Barn", latitude: -43.55, longitude: 172.48 },
    { place: "Water tank", latitude: -43.551, longitude: 172.483 },
    { place: "Main gate", latitude: -43.553, longitude: 172.477 },
  ];
  const { spec } = await plan({
    vibe: "Show our farm sites in New Zealand",
    table: { columns: Object.keys(rows[0]), rows, rowCount: rows.length },
    roles: { nameField: "place", latField: "latitude", lonField: "longitude" },
  });
  assert.equal(spec.mapType, "point");
  assert.equal(spec.geography.level, "city");
  assert.equal(spec.geography.region, undefined);
  assert.equal(spec.furniture.scalebar, true);
  assert.equal(spec.title, "Farm Sites in New Zealand");
  assert.equal(spec.data.valueLabel, undefined);
  assert.doesNotMatch(spec.subtitle ?? "", /t\/ha/);
  assert.equal(spec.research, undefined);
});

test("A private campground brief requests site coordinates and does not guess a layout", async () => {
  const result = await plan({ vibe: "Map my campground in Canada", researchRequested: true }, 422);
  assert.match(result.message, /places or coordinates from your site/);
});

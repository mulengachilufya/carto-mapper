/**
 * The engine's promises, checked without a server, a database or the real AI:
 * the brief reader, the fact checker, the guardrails, the designer's answer applied
 * with the customer's choices kept, invented maps, and the whole draft, render and
 * review loop against a stand-in for the AI API.
 *
 *   npm run check:engine
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import Module, { createRequire } from "node:module";
import { test } from "node:test";
import ts from "typescript";

const loadProject = createRequire(import.meta.url);
const root = path.resolve(import.meta.dirname, "..");
process.chdir(root);

// Load the application's TypeScript directly (the same way check-map-references does).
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
// Resolve "./references" to references.ts before references.json, as Next does.
const json = Module._extensions[".json"];
delete Module._extensions[".json"];
Module._extensions[".json"] = json;

// Every font request gets the reference fixtures' Carlito: no network.
const fixtureFonts = ["Regular", "Bold"].map((w) => fs.readFileSync(path.join(root, "scripts/map-references/fonts", `Carlito-${w}.ttf`)));
const realFetch = globalThis.fetch;
globalThis.fetch = (url, options) => {
  const u = String(url);
  if (u.startsWith("https://fonts.googleapis.com/")) return Promise.resolve(new Response(`url(https://fonts.gstatic.com/test/${u.endsWith("700") ? "Bold" : "Regular"}.ttf)`));
  if (u.startsWith("https://fonts.gstatic.com/test/")) return Promise.resolve(new Response(fixtureFonts[u.endsWith("Bold.ttf") ? 1 : 0]));
  return realFetch(url, options);
};

const { parseMapSpec } = loadProject("../lib/mapspec/schema");
const { readBrief, plan, finalize, noDash } = loadProject("../lib/engine");
const { checkClaims, stripClaims } = loadProject("../lib/engine/grounding");
const { isPlainTitle } = loadProject("../lib/engine/inspect");
const { applyDesign, designOf, pinLocked } = loadProject("../lib/design/apply");
const { DesignSchema, ReviewSchema } = loadProject("../lib/design/schema");
const { buildJob, evidenceFor, locksFor } = loadProject("../lib/design/job");
const { Budget, runDesign } = loadProject("../lib/design/loop");
const { artwork } = loadProject("../lib/export/artwork");
const { makePdf } = loadProject("../lib/export/vector");
const { betaZodOutputFormat } = loadProject("@anthropic-ai/sdk/helpers/beta/zod");

// Renewable share of electricity, a small European table.
const table = {
  columns: ["Country", "Renewable share (%)"],
  rows: [
    { Country: "Portugal", "Renewable share (%)": 58.2 },
    { Country: "Spain", "Renewable share (%)": 47 },
    { Country: "Germany", "Renewable share (%)": 41.1 },
    { Country: "Italy", "Renewable share (%)": 36.8 },
    { Country: "France", "Renewable share (%)": 22.3 },
    { Country: "Poland", "Renewable share (%)": 21 },
  ],
  rowCount: 6,
};
const roles = { nameField: "Country", valueField: "Renewable share (%)" };
const vibe = "Renewable share of electricity across Europe, for a client report";
const evidence = {
  asked: vibe, rows: table.rows, nameField: roles.nameField, valueField: roles.valueField,
  text: [table.columns.join(", ")],
};

test("Brief: continents, demonyms and invented places are read correctly", () => {
  assert.ok(!readBrief("Population of South America").countries.includes("United States"));
  assert.ok(!readBrief("Chinese restaurants in London").countries.includes("China"));
  assert.deepEqual(readBrief("Rice yields in North Korean provinces").countries, ["North Korea"]);
  for (const t of ["A treasure map of a pirate island for a birthday party", "A fantasy kingdom with three realms for my novel"])
    assert.equal(readBrief(t).fictional, true, t);
  for (const t of ["Hotels on the island of Mallorca", "Population by state, United States"])
    assert.equal(readBrief(t).fictional, false, t);
  assert.equal(readBrief("A treasure map of a pirate island", { hasData: true }).fictional, false);
});

test("Facts: numbers, years, rankings and sources must come from the evidence", () => {
  const base = parseMapSpec({ title: "Renewable Electricity, Europe", mapType: "choropleth", data: { ...roles } });
  const ok = parseMapSpec({
    ...base,
    subtitle: "Share of electricity from renewable sources (%) · Data from your table",
    caption: "Portugal leads with 58.2%. Poland trails at 21%. The average is about 37.7%.",
    art: { annotations: [{ text: "Highest share: Portugal, 58.2%", place: "Portugal" }, { text: "Six countries compared" }] },
  });
  assert.deepEqual(checkClaims(ok, evidence), []);

  const bad = parseMapSpec({
    ...base,
    title: "Renewables Hit 64% in 2024",
    subtitle: "Share of electricity (%) · Source: World Bank",
    caption: "France has the highest share. Germany doubled since 2010.",
    art: { annotations: [{ text: "The target is 42.5% by 2030", x: 80, y: 20 }, { text: "Highest share: Portugal, 58.2%", place: "Portugal" }] },
  });
  const claims = checkClaims(bad, evidence);
  const fields = new Set(claims.map((c) => c.field));
  for (const f of ["title", "subtitle", "caption", "annotation:0"]) assert.ok(fields.has(f), `expected a claim in ${f}`);
  assert.ok(!fields.has("annotation:1"));

  const { spec, removed } = stripClaims(bad, claims, { title: base.title, subtitle: undefined });
  assert.equal(spec.title, base.title);
  assert.equal(spec.subtitle, "Share of electricity (%)");
  assert.equal(spec.caption, undefined);
  assert.deepEqual(spec.art.annotations.map((a) => a.text), ["Highest share: Portugal, 58.2%"]);
  assert.ok(removed.length >= 4 && removed.every((d) => d.rule === "V1" && d.by === "check"));

  // Invented maps invent freely.
  assert.deepEqual(checkClaims(parseMapSpec({ ...bad, mapType: "fictional" }), evidence), []);

  // A reference map may count what its own boundaries draw, under any spelling of the country.
  for (const [region, count] of [["Japan", 47], ["United States", 56], ["Kenya", 47]]) {
    const reference = parseMapSpec({ title: "Map", mapType: "reference", geography: { level: "admin1", region } });
    const facts = evidenceFor({ vibe: `A reference map of ${region}`, table: null, base: reference });
    assert.deepEqual(checkClaims(parseMapSpec({ ...reference, title: `The ${count} Units of ${region}` }), facts), [], region);
    assert.equal(checkClaims(parseMapSpec({ ...reference, title: `The ${count + 3} Units of ${region}` }), facts).length, 1, region);
  }
});

test("Guardrails: house style holds whatever the designer proposes", () => {
  const run = plan({ table, roles, prompt: vibe });
  const proposed = parseMapSpec({
    ...run.plan.spec,
    title: "Renewables \u2014 Europe 2010\u20132020",
    style: "atlas",
    typography: { title: "Courier Prime", text: "Space Mono", scale: "standard" },
    art: { paper: "#f3e9d2", water: "#c8a46e", ink: "#e5e5e5", ramp: ["#08306b", "#deebf7", "#6baed6"], annotations: [{ text: "Coastal \u2014 sunny" }] },
  });
  const spec = finalize(proposed, run, { table, roles }, { designer: "ai" });
  assert.equal(spec.style, "editorial", "no terrain on a data map nobody asked for");
  assert.equal(spec.art.paper, undefined, "no beige ground");
  assert.equal(spec.art.water, undefined, "water stays blue");
  assert.equal(spec.art.ink, undefined, "text stays readable");
  assert.equal(spec.art.ramp, undefined, "a ramp must order lightness for amounts");
  assert.ok(!/mono|courier/i.test(spec.typography.title + spec.typography.text), "no monospace");
  const text = JSON.stringify([spec.title, spec.art.annotations, spec.decisions]);
  assert.ok(!/[\u2013\u2014]/.test(text), "no dashes anywhere");
  assert.match(spec.title, /2010 to 2020/);

  assert.equal(isPlainTitle("Where Do Europeans Get Their Power?"), false);
  assert.equal(isPlainTitle("Sunshine Powers the South"), true);
  const pitched = finalize(parseMapSpec({ ...run.plan.spec, title: "Discover Europe's Green Grid" }), run, { table, roles }, { designer: "ai" });
  assert.notEqual(pitched.title, "Discover Europe's Green Grid");
  assert.equal(noDash("1990\u20132000 \u2014 rising"), "1990 to 2000, rising");
});

test("Guardrails: real data keeps a map real; an invented brief keeps it invented", () => {
  const real = plan({ table, roles, prompt: vibe });
  const asFiction = finalize(parseMapSpec({ ...real.plan.spec, mapType: "fictional" }), real, { table, roles }, { designer: "ai" });
  assert.equal(asFiction.mapType, "choropleth");
  assert.equal(asFiction.fiction, undefined);

  const invented = plan({ table: null, prompt: "A treasure map of a pirate island for a birthday party" });
  assert.equal(invented.plan.spec.mapType, "fictional");
  assert.ok(invented.plan.spec.fiction.lands.length >= 1);
  assert.ok(invented.plan.spec.fiction.places.some((p) => p.kind === "treasure"));
  const kept = finalize(parseMapSpec({ ...invented.plan.spec, mapType: "reference", fiction: undefined }), invented, { table: null }, { designer: "ai" });
  assert.equal(kept.mapType, "fictional");
  assert.ok(kept.fiction.lands.length >= 1);
});

test("Designer: its answer is clamped and the customer's choices are kept", () => {
  const run = plan({ table, roles, prompt: vibe });
  const base = parseMapSpec({ ...run.plan.spec, title: "Our Clean Power", style: "night", source: "Ember, 2025", typography: { title: "Lato", text: "Lato" } });
  const design = {
    ...designOf(base),
    title: "Something Else", style: "dots", classes: 12, titleFont: "Oswald", textFont: "Oswald",
    art: { ...designOf(base).art, ramp: ["#fff", "nope", "#e0f3db", "#43a2ca"], notes: [{ text: "Portugal leads", place: "Portugal", x: -1, y: -1 }, { text: "", place: "", x: 50, y: 50 }] },
  };
  const locks = locksFor({ userTitle: true, look: true, fonts: { title: "Lato", text: "Lato" } });
  const applied = applyDesign(base, design, locks);
  assert.equal(applied.title, "Our Clean Power");
  assert.equal(applied.style, "night");
  assert.equal(applied.typography.title, "Lato");
  assert.equal(applied.symbology.classes, 7);
  assert.deepEqual(applied.art.ramp, ["#e0f3db", "#43a2ca"]);
  assert.deepEqual(applied.art.annotations, [{ text: "Portugal leads", place: "Portugal" }]);
  const pinned = pinLocked(parseMapSpec({ ...applied, source: "Invented", title: "Changed by a check" }), base, locks);
  assert.equal(pinned.source, "Ember, 2025");
  assert.equal(pinned.title, "Our Clean Power");
  assert.deepEqual(locksFor({ revisionRequest: "make it green" }).sort(), ["fonts", "layout"]);
});

test("Designer: its output schema uses only what structured outputs enforce", () => {
  for (const schema of [DesignSchema, ReviewSchema]) {
    const json = JSON.stringify(betaZodOutputFormat(schema));
    for (const key of ["minimum", "maximum", "minItems", "maxItems", "minLength", "maxLength", "exclusiveMinimum", "pattern"])
      assert.ok(!json.includes(`"${key}"`), `${key} in the designer's schema`);
  }
});

// A stand-in for the AI API: a draft with one unsupported note, one revision, then ship.
function standIn(reply) {
  const calls = [];
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      const body = JSON.parse(raw);
      calls.push({ body, headers: req.headers });
      const { status = 200, json } = reply(body, calls.length);
      res.writeHead(status, { "content-type": "application/json", "request-id": `req_${calls.length}` });
      res.end(JSON.stringify(json));
    });
  });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok({ server, calls, url: `http://127.0.0.1:${server.address().port}` })));
}
const message = (value, stop = "end_turn") => ({
  json: {
    id: "msg_test", type: "message", role: "assistant", model: "claude-opus-5-5",
    content: stop === "refusal" ? [] : [{ type: "text", text: JSON.stringify(value) }],
    stop_reason: stop, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 100 },
  },
});
const isReview = (body) => body.messages[0].content.some((block) => block.type === "image");

async function withStandIn(reply, run) {
  const { server, calls, url } = await standIn(reply);
  const saved = { key: process.env.ANTHROPIC_API_KEY, url: process.env.ANTHROPIC_BASE_URL };
  process.env.ANTHROPIC_API_KEY = "test-key";
  process.env.ANTHROPIC_BASE_URL = url;
  try {
    return await run(calls);
  } finally {
    server.close();
    if (saved.key === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = saved.key;
    if (saved.url === undefined) delete process.env.ANTHROPIC_BASE_URL; else process.env.ANTHROPIC_BASE_URL = saved.url;
  }
}

function startingSpec(input) {
  const job = buildJob({ vibe: input.vibe, table: input.table, roles: input.roles, base: parseMapSpec({}) });
  const checked = finalize(job.run.plan.spec, job.run, job.facts);
  const base = parseMapSpec({ ...checked, design: { engine: "rules", reviews: 0, pending: 3, locks: input.locks ?? [] } });
  return { job: buildJob({ ...input, base }), base };
}

test("Loop: draft, look at the render, revise, ship, with unsupported facts removed", async () => {
  const { job, base } = startingSpec({ vibe, table, roles });
  const draft = {
    ...designOf(base),
    story: "Iberia leads on renewable power.",
    title: "Renewable Electricity Across Europe",
    subtitle: "Share of electricity from renewable sources (%)",
    caption: "Portugal leads with 58.2%. Poland trails at 21%.",
    classes: 4,
    art: {
      ...designOf(base).art,
      ramp: ["#e8f3ee", "#a9d5c0", "#5fae8f", "#2b7a5e", "#0f4a37"],
      accent: "#8b2e26",
      notes: [
        { text: "Highest share: Portugal, 58.2%", place: "Portugal", x: -1, y: -1 },
        { text: "The EU target is 42.5% by 2030, according to the European Commission.", place: "", x: 80, y: 20 },
      ],
      emphasis: ["Portugal"],
      finish: "hand", frame: "double", compass: "rose", labelDensity: "normal",
    },
    reasons: [{ topic: "Colour", choice: "Greens", because: "Renewables read as green." }],
  };
  const revised = { ...draft, art: { ...draft.art, labelDensity: "sparse", frame: "rule", notes: [draft.art.notes[0]] } };
  await withStandIn((body, n) => {
    if (!isReview(body)) return message(draft);
    return message(n === 2 ? { verdict: "revise", critique: ["Names crowd the small countries."], design: revised } : { verdict: "ship", critique: ["Ready."], design: null });
  }, async (calls) => {
    const spec = await runDesign(job, base, new Budget(600_000));
    assert.equal(calls.length, 3, "one draft and two looks");
    const [first, second] = calls;
    assert.equal(first.body.model, "claude-opus-5-5");
    assert.deepEqual(first.body.thinking, { type: "adaptive" });
    assert.deepEqual(first.body.fallbacks, [{ model: "claude-opus-4-8" }]);
    assert.match(String(first.headers["anthropic-beta"]), /server-side-fallback-2026-07-01/);
    assert.equal(first.body.system[0].cache_control.type, "ephemeral");
    assert.ok(first.body.output_config.format, "structured output");
    assert.match(first.body.messages[0].content.at(-1).text, /Portugal 58\.2/, "the designer sees the facts it may use");
    assert.doesNotMatch(first.body.messages[0].content.at(-1).text, /Time on this server is short/, "no hurry with minutes to spare");
    const image = second.body.messages[0].content[0];
    assert.equal(image.source.media_type, "image/jpeg");
    if (process.env.CARTOMAPPER_ENGINE_OUTPUT) {
      fs.mkdirSync(process.env.CARTOMAPPER_ENGINE_OUTPUT, { recursive: true });
      fs.writeFileSync(path.join(process.env.CARTOMAPPER_ENGINE_OUTPUT, "what-the-designer-saw.jpg"), Buffer.from(image.source.data, "base64"));
    }
    assert.ok(Buffer.from(image.source.data, "base64").length > 20_000, "a real render");
    assert.match(second.body.messages[0].content[1].text, /European Commission|42\.5|2030/, "the review hears what the checker removed");

    assert.equal(spec.design.engine, "ai");
    assert.equal(spec.subtitle, "Share of electricity from renewable sources (%)");
    assert.equal(spec.design.reviews, 1);
    assert.equal(spec.design.pending, 0);
    assert.deepEqual(spec.design.critique, ["Ready."]);
    assert.equal(spec.title, "Renewable Electricity Across Europe");
    assert.deepEqual(spec.art.annotations.map((a) => a.text), ["Highest share: Portugal, 58.2%"]);
    assert.equal(spec.art.labelDensity, "sparse");
    assert.equal(spec.data.valueField, roles.valueField);
    assert.ok(spec.decisions.some((d) => d.by === "ai"));
  });
});

test("Loop: a declined or failed draft leaves the rulebook's map, and says why", async () => {
  const { job, base } = startingSpec({ vibe, table, roles });
  await withStandIn(() => message(null, "refusal"), async () => {
    const spec = await runDesign(job, base, new Budget(600_000));
    assert.equal(spec.design.engine, "rules");
    assert.equal(spec.design.pending, 0);
    assert.match(spec.design.fallbackReason, /declined/);
    assert.equal(spec.title, base.title);
  });
  await withStandIn(() => ({ status: 529, json: { type: "error", error: { type: "overloaded_error", message: "Overloaded" } } }), async () => {
    const spec = await runDesign(job, base, new Budget(600_000));
    assert.equal(spec.design.engine, "rules");
    assert.match(spec.design.fallbackReason, /busy/);
  });
  // Too little time left: nothing runs, nothing is lost.
  const spec = await runDesign(job, base, new Budget(10_000));
  assert.equal(spec, base);
});

test("Loop: a short window asks for a compact answer, and a slow render ends the step", async () => {
  const { job, base } = startingSpec({ vibe, table, roles });
  await withStandIn((body) => message(isReview(body) ? { verdict: "ship", critique: [], design: null } : designOf(base)), async (calls) => {
    // Netlify's window: the draft and the look both hear that time is short.
    const spec = await runDesign(job, base, new Budget(48_000));
    assert.equal(spec.design.engine, "ai");
    assert.ok(calls.length >= 1);
    for (const call of calls) assert.match(call.body.messages[0].content.at(-1).text, /Time on this server is short/);
  });
  await withStandIn(() => message({ verdict: "ship", critique: [], design: null }), async (calls) => {
    // Enough time when the look starts, too little once the render is done.
    let reads = 0;
    const slow = { get left() { return reads++ === 0 ? 30_000 : 10_000; } };
    const drafted = parseMapSpec({ ...base, design: { ...base.design, engine: "ai", pending: 1 } });
    const spec = await runDesign(job, drafted, slow);
    assert.equal(calls.length, 0, "no call it couldn't finish");
    assert.equal(spec.design.pending, 0);
    assert.equal(spec.design.engine, "ai");
  });
});

test("Invented map: the designer's world is drawn, exported to PDF, and never fact-checked", async () => {
  const brief = "A treasure map of a pirate island for a birthday party";
  const { job, base } = startingSpec({ vibe: brief, table: null, locks: ["mapType"] });
  const world = designOf(base);
  const draft = {
    ...world,
    title: "The Isle of Kestrel",
    subtitle: "Where the captain buried 1,000 gold coins in 1721",
    titleFont: "Cinzel", textFont: "EB Garamond",
    art: { ...world.art, finish: "engraved", frame: "ornate", compass: "rose" },
    fiction: { ...world.fiction, places: world.fiction.places.map((p, i) => (i === 0 ? { ...p, name: "Kestrel Cove" } : p)) },
  };
  await withStandIn((body) => message(isReview(body) ? { verdict: "ship", critique: [], design: null } : draft), async () => {
    const spec = await runDesign(job, base, new Budget(600_000));
    assert.equal(spec.mapType, "fictional");
    assert.equal(spec.design.engine, "ai");
    assert.equal(spec.subtitle, draft.subtitle, "invented facts are the point of an invented map");
    assert.equal(spec.typography.title, "Cinzel");
    assert.ok(spec.fiction.places.some((p) => p.name === "Kestrel Cove"));
    const { svg, width, height, fonts } = await artwork(spec, [], false);
    assert.ok(svg.includes("Kestrel Cove"));
    const pdf = await makePdf(svg, width, height, fonts);
    assert.equal(pdf.toString("ascii", 0, 5), "%PDF-");
    if (process.env.CARTOMAPPER_ENGINE_OUTPUT) {
      fs.mkdirSync(process.env.CARTOMAPPER_ENGINE_OUTPUT, { recursive: true });
      fs.writeFileSync(path.join(process.env.CARTOMAPPER_ENGINE_OUTPUT, "invented.pdf"), pdf);
    }
  });
});

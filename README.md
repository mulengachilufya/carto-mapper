# CartoMapper

Generate **publication-quality, print-ready cartographic maps** (300 DPI PDF) from your
data in about a minute. Editing and preview are free, and PDF, PNG, JPEG and SVG exports cost $3.99 USD per map. The whole point: every output looks like a
professional human cartographer made it, not AI clip-art.

> New here? Read **[SETUP.md](SETUP.md)** to run it and go live, and **[PROGRESS.md](PROGRESS.md)**
> for exactly what's built.

## Quick start

```powershell
cd "C:\Users\Mapalo L. Moonze\Documents\carto-mapper-repo"
npm run dev
```

Open http://localhost:3000. The create flow and map preview work with **no keys** (the map
spec uses the built-in cartographic rules engine). Accounts, saved projects, and the AI cartographer need keys — see [SETUP.md](SETUP.md).

`sample-map.pdf` in this folder is a real export from the engine — open it to see the output.

## What it does

Pick an industry → answer 5 quick questions (+ optional plain-English "vibe") → upload a
CSV/Excel, paste a table, or generate a sample → preview a live map → tweak the furniture →
unlock PDF, SVG, PNG and JPEG exports, saved to "My maps".

## Tech

- **Next.js 15 / 16** (App Router, TypeScript) + **Tailwind v4**
- **D3** (`d3-geo`, `d3-scale`, `d3-scale-chromatic`) + **TopoJSON** + Natural Earth geodata
- **Map intelligence:** an AI designer (Anthropic Claude) drafts the map, looks at a render
  of it and refines it, within hard guardrails: house style is enforced in code and every
  number, year, ranking and source on the map is checked against the customer's data. A
  deterministic cartographic **rulebook** designs the map when no key is set, and takes over
  if the AI is slow or declines. See `lib/design/` and `lib/engine/`.
- **Supabase**: accounts (email and password), saved maps, and the limits on sign-ups and AI use
- **PDF export:** client-side `jsPDF` + `svg2pdf`
- **Netlify** for hosting

## The cartography (why it looks right)

`lib/cartography/` is a deliberate design system, not ad-hoc styling:

- **Equal-area projections** fitted to the region (`projection.ts`) — never Web Mercator for thematic maps
- **ColorBrewer palettes only** (`palettes.ts`) — sequential / diverging / qualitative, muted
- **Honest classification** (`classify.ts`) — quantile, equal-interval, or Jenks (ckmeans)
- **Real map furniture** (`scalebar.ts`, `CartoMap.tsx`) — km scale bar, discreet north arrow,
  graticule, neatline, hierarchical legend, source line — with conventions applied
  (e.g. world maps drop the scale bar and north arrow)

The renderer (`components/cartography/CartoMap.tsx`) uses D3 for the math and React for the
SVG, so the same component renders in the browser preview and server-side for the PDF.

## Project layout

```
app/                     routes (landing, /create, /download) + API routes
  api/generate-spec      brief and data to a MapSpec (rulebook, then the AI's draft)
  api/design/step        one look at the render and one refinement by the AI designer
  api/job, api/me        saved maps, who's signed in + today's usage
  signup, login, …       accounts (Supabase Auth); proxy.ts gates /create, /download, /account
components/
  cartography/CartoMap   the map renderer (D3 math + React SVG)
  create/                the guided wizard (industry → questions → data → preview)
  marketing/             live example maps on the landing page
lib/
  cartography/           projections, palettes, classification, scale bar, geo loaders
  mapspec/               MapSpec schema (Zod) and brief extraction
  engine/                the rulebook, guardrails and fact checker
  design/                the AI designer: prompt, schema, draft and review loop
  fiction/               invented maps (treasure maps, fantasy worlds)
  data/                  CSV/Excel/paste parsing, column inference, sample generation
  industries.ts          24 industries × 5 controlled questions
public/geodata/          Natural Earth countries (TopoJSON)
supabase/schema.sql      profiles + map_jobs (run in a new Supabase project)
```

## Agent and terrain workflow

See [CartoMapper agent](docs/cartomapper-agent.md) for evidence checks, design references,
local QGIS and Blender rendering, and evaluation commands.

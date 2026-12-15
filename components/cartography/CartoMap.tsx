"use client";

import { useEffect, useMemo, useState } from "react";
import { DEFAULT_MAP_FONT } from "@/lib/mapspec/schema";
import { loadAtlasLayers, type AtlasLayers } from "@/lib/cartography/atlas";
import { renderRelief, type ReliefImages } from "@/lib/cartography/relief";
import { buildMap, MapArtwork, type Props } from "./MapArtwork";
import { buildFiction, FictionArtwork } from "./FictionArtwork";

function useAtlasLayers(enabled: boolean, provided: AtlasLayers | null | undefined) {
  const [layers, setLayers] = useState<AtlasLayers | null>(null);
  useEffect(() => {
    if (!enabled || provided !== undefined) return;
    let alive = true;
    loadAtlasLayers().then((l) => alive && setLayers(l));
    return () => {
      alive = false;
    };
  }, [enabled, provided]);
  return provided !== undefined ? provided : enabled ? layers : null;
}

export function CartoMap(props: Props) {
  return props.spec.mapType === "fictional" && props.spec.fiction ? <FictionMap {...props} /> : <RealMap {...props} />;
}

/** An invented world: no boundaries, data or terrain to load. */
function FictionMap({ spec, width, height, className }: Props) {
  const m = useMemo(() => buildFiction(spec, width, height), [spec, width, height]);
  const fonts = spec.typography ?? { title: DEFAULT_MAP_FONT, text: DEFAULT_MAP_FONT };
  useMapFonts([fonts.title, fonts.text]);
  return <FictionArtwork spec={spec} width={width} height={height} className={className} model={m} />;
}

function RealMap({
  spec,
  data = [],
  geo,
  subdivisions,
  atlas,
  reliefResolution,
  width,
  height,
  className,
}: Props) {
  const layers = useAtlasLayers(spec.style === "atlas" || spec.style === "classic" || spec.art?.labelDensity === "rich", atlas);
  const m = useMemo(
    () => buildMap(spec, data, geo, width, height, subdivisions, layers),
    [spec, data, geo, width, height, subdivisions, layers],
  );
  const { frame } = m;
  const T = m.theme;

  // Terrain renders in the browser after layout; the vector map shows meanwhile.
  const pixelRatio = reliefResolution ?? 1.6;
  const reliefKey = m.reliefModes.length
    ? [
        m.reliefModes.join("+"),
        m.projection.scale(),
        ...m.projection.translate(),
        ...m.projection.rotate(),
        frame.x,
        frame.y,
        frame.w,
        frame.h,
        pixelRatio,
      ]
        .map((v) => (typeof v === "number" ? v.toFixed(3) : v))
        .join("|")
    : "";
  const [relief, setRelief] = useState<{ key: string; images: ReliefImages } | null>(null);
  useEffect(() => {
    if (!reliefKey) return;
    let alive = true;
    const paper = T.paper.match(/\w\w/g)!.map((h) => parseInt(h, 16)) as [number, number, number];
    renderRelief({ projection: m.projection, frame, pixelRatio, modes: m.reliefModes, paper })
      .then((images) => alive && setRelief({ key: reliefKey, images: images ?? {} }))
      .catch(() => alive && setRelief({ key: reliefKey, images: {} }));
    return () => {
      alive = false;
    };
    // reliefKey captures everything the image depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reliefKey]);
  const images = relief?.key === reliefKey ? relief.images : null;
  const fonts = spec.typography ?? { title: DEFAULT_MAP_FONT, text: DEFAULT_MAP_FONT };
  useMapFonts([fonts.title, fonts.text]);
  return <MapArtwork spec={spec} width={width} height={height} className={className} model={m} images={images} pendingRelief={Boolean(reliefKey && !images)} />;
}

/** Load the map's fonts from Google Fonts once per family (screen only; PDFs embed their own). */
function useMapFonts(families: string[]) {
  const key = families.join("|");
  useEffect(() => {
    if (typeof document === "undefined") return;
    for (const fam of new Set(key.split("|").filter(Boolean))) {
      const id = `cm-font-${fam.replace(/\s+/g, "-")}`;
      if (document.getElementById(id)) continue;
      const link = document.createElement("link");
      link.id = id;
      link.rel = "stylesheet";
      const q = encodeURIComponent(fam).replace(/%20/g, "+");
      link.href = `https://fonts.googleapis.com/css2?family=${q}:wght@400;700&display=swap`;
      // A family without a bold cut rejects the request; ask for it plain instead.
      link.onerror = () => (link.href = `https://fonts.googleapis.com/css2?family=${q}&display=swap`);
      document.head.appendChild(link);
    }
  }, [key]);
}

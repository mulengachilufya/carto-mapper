"use client";

import { useRef, useState } from "react";
import type { ColumnRoles, ParsedTable } from "@/lib/data/parse";
import type { MapSpec } from "@/lib/mapspec/schema";

/** What a step needs when there is no saved map to load (local development, no accounts). */
export interface StepInput {
  vibe: string;
  table?: ParsedTable;
  roles?: ColumnRoles;
  rows: unknown[];
}

/**
 * The map on screen and the AI designer's later steps: its draft, if the first request
 * ran out of time, then a look at each render. Each step returns a complete map. A change
 * by hand, a new request or a failed step ends the loop and keeps the map as it is.
 * Used by the create flow and by saved maps, so a revision gets the same treatment in both.
 */
export function useDesignSteps<S extends MapSpec | null>(initial: S) {
  const [spec, setSpecState] = useState<S>(initial);
  // The map as the server last saved it, so the preview doesn't save it back (a save
  // by hand would end the designer's remaining steps).
  const [serverSpec, setServerSpec] = useState<MapSpec | null>(initial);
  const [refining, setRefining] = useState<string | null>(null);
  const specRef = useRef<MapSpec | null>(initial);
  const generation = useRef(0);

  /** A change on screen. An edit by hand also ends a running loop at its next step. */
  const setSpec = (next: MapSpec) => {
    specRef.current = next;
    setSpecState(next as S);
  };

  /** A new request: any loop still running stops. Returns the request's generation. */
  const begin = () => {
    setRefining(null);
    return ++generation.current;
  };
  const isCurrent = (gen: number) => generation.current === gen;

  /** A map the server has just saved; its remaining design steps run if any are pending. */
  function received(gen: number, next: MapSpec, mapId: string | null, input: StepInput, pending: number) {
    setSpec(next);
    setServerSpec(next);
    if (pending > 0) void refine(gen, next, mapId, input);
  }

  async function refine(gen: number, start: MapSpec, mapId: string | null, input: StepInput) {
    let current = start;
    try {
      while (generation.current === gen && (current.design?.pending ?? 0) > 0) {
        const design = current.design!;
        setRefining(design.engine === "ai"
          ? `The AI designer is looking at the render and refining it (${design.reviews + 1} of ${design.reviews + design.pending})`
          : "The AI designer is drafting this map");
        const res = await fetch("/api/design/step", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(mapId ? { mapId } : { spec: current, vibe: input.vibe, table: input.table, roles: input.roles, rows: input.rows }),
        });
        if (generation.current !== gen || specRef.current !== current || !res.ok) return;
        const json = await res.json();
        current = json.spec as MapSpec;
        setSpec(current);
        setServerSpec(current);
        if (!json.pending) return;
      }
    } catch {
      // The map on screen is complete; a failed step just ends the refinement.
    } finally {
      if (generation.current === gen) setRefining(null);
    }
  }

  return { spec, setSpec, serverSpec, refining, begin, isCurrent, received };
}

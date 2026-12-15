import references from "./references.json";
import type { MapType } from "../mapspec/schema";

/** Curated design notes, selected by the resolved renderer capability. */
export function flatMapReferences(mapType: MapType | "all"): string {
  return references
    .filter(({ appliesTo }) => mapType === "all" || appliesTo.includes("all") || appliesTo.includes(mapType))
    .map(({ id, appliesTo, guidance, example }) =>
      `- [${id}]${mapType === "all" && !appliesTo.includes("all") ? ` (${appliesTo.join(", ")})` : ""} ${guidance} Example: ${example}`)
    .join("\n");
}

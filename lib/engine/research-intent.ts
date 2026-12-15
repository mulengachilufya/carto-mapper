import type { Brief } from "./brief";

/** Instructions belong in the brief. Keep legitimate place names out of this filter. */
export function isResearchInstruction(text: string) {
  return /^(?:please\s+)?(?:(?:do|conduct|carry out)\s+(?:(?:the|your own)\s+)?research|(?:find|look up|search for|use)\s+(?:(?:the|public|official)\s+)*(?:data|sources)|research (?:it|this|the data))(?:\s+for me)?[.!?\s]*$/i.test(text.trim());
}

export function needsPrivateData(text: string) {
  return /\b(?:our|my|we|i)\s+(?:own\s+)?(?:stores|sites|sales|offices|work|operate|presence|branches|clients|customers|facilities|projects|cooperatives|data|records|business|farms?|fields?|properties|property|ranches?|campgrounds?|campsites?|campus|cabins?|plots?)\b|\bwhere we\b/i.test(text);
}

export function wantsResearch(brief: Brief, explicit = false) {
  // An invented place has no public data to find.
  if (!brief.text.trim() || brief.illustrative || brief.fictional || needsPrivateData(brief.text)) return false;
  const evidenceRequested = /\b(?:research|look up|find public|find official|most|least|top|bottom|largest|smallest|best|worst|rank(?:ing|ed)?|by population|development|developed|electricity access|economic activity|median|mean|average|compare|comparison|per capita|distribution|rate)\b/i.test(brief.text);
  return explicit || evidenceRequested || brief.intent === "locations" || brief.intent === "thematic";
}

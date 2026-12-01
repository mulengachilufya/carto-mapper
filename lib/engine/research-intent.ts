import type { Brief } from "./brief";

/** Instructions belong in the brief. Keep legitimate place names out of this filter. */
export function isResearchInstruction(text: string) {
  return /^(?:please\s+)?(?:(?:do|conduct|carry out)\s+(?:(?:the|your own)\s+)?research|(?:find|look up|search for|use)\s+(?:(?:the|public|official)\s+)*(?:data|sources)|research (?:it|this|the data))(?:\s+for me)?[.!?\s]*$/i.test(text.trim());
}

export function wantsResearch(brief: Brief, explicit = false) {
  if (!brief.text.trim() || brief.illustrative) return false;
  // The web cannot establish where an unspecified customer, company or team operates.
  if (/\b(?:our|my|we|i)\s+(?:own\s+)?(?:stores|sites|sales|offices|work|operate|presence|branches|clients|customers|facilities|projects|cooperatives|data|records|business)\b|\bwhere we\b/i.test(brief.text)) return false;
  const evidenceRequested = /\b(?:research|look up|find public|find official|most|least|top|bottom|largest|smallest|best|worst|rank(?:ing|ed)?|by population|development|developed|electricity access|economic activity|median|mean|average|compare|comparison|per capita|distribution|rate)\b/i.test(brief.text);
  return explicit || evidenceRequested || brief.intent === "locations" || brief.intent === "thematic";
}

/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/lib/suggest-api.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Typed call to the server's search suggestions (/api/v1/suggest).
 *
 * DETAILED EXPLANATION:
 *   suggest(q) returns up to 8 suggestions (each a tag, a place name or a mark title that exists and that the member may see) and, when nothing matches, a "did you mean" word.
 *   Used by components/SearchBox.tsx. The call works for visitors and members; it sends the token when there is one. Separate from lib/endpoints.ts on purpose.
 *
 * CONNECTS TO: lib/api.ts (apiRequest), server/src/modules/suggest/suggest.ts.
 */
import { apiRequest } from "./api";

export interface SuggestionItem {
  type: "tag" | "place" | "title";
  text: string;
}

export interface SuggestResult {
  suggestions: SuggestionItem[];
  didYouMean: string | null;
}

export const suggestApi = {
  suggest: (q: string) => apiRequest<SuggestResult>("/suggest", { auth: true, query: { q } }),
};

// File: web/src/lib/suggest-api.ts
// End of file
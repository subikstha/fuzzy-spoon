import { z } from "zod";
import { tool } from "ai";

export function makeSearchWeb(apiKey: string) {
  // NOTE: The reason why we are encapsulating this in a function is because it needs to take in an API key
  return tool({
    description: `Search the web for current information. Use this when a user asks you about tech that you don't know about or never heard of or gives you a URL to reference.`,
    inputSchema: z.object({
      query: z.string(),
      maxResults: z.number().nullable(),
    }),
    execute: async ({ query, maxResults }) => {
      if (!apiKey) return { error: "API key not configured, tell the user" };

      try {
        const response = await fetch("https://api.tavily.com/search", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            api_key: apiKey,
            query,
            max_results: maxResults ?? 5,
            search_depth: "basic",
          }),
        });

        if (!response.ok) {
          return {
            error: `Search came back with an error: ${await response.text()}`,
          };
        }

        const data = (await response.json()) as any;
        const results = (data.results ?? []).map((r) => ({
          title: r.title ?? "",
          content: r.content ?? "",
          url: r.url ?? "",
        }));

        return { results }; // NOTE: may be we can TOONify this according to Scott
      } catch (e) {
        return { error: "Search failed with some error" };
      }
    },
  });
}

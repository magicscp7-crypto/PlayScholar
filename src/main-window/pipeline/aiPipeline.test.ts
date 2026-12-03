import { describe, expect, it } from "vitest";
import { extractJsonObject } from "./aiPipeline";

describe("extractJsonObject", () => {
  it("parses standard fenced JSON", () => {
    const raw = '```json\n{"pages": [{"pageNumber": 1, "pageRole": "content"}], "knowledgePoints": []}\n```';
    expect(extractJsonObject(raw)).toEqual({
      pages: [{ pageNumber: 1, pageRole: "content" }],
      knowledgePoints: [],
    });
  });

  it("recovers Markdown-escaped JSON copied from Web AI chats", () => {
    const raw = String.raw`\{ "pages": \[\{ "pageNumber": 3, "pageRole": "content" \}\], "knowledgePoints": \[\] \}`;
    expect(extractJsonObject(raw)).toEqual({
      pages: [{ pageNumber: 3, pageRole: "content" }],
      knowledgePoints: [],
    });
  });
});

import { describe, expect, it } from "vitest";
import {
  buildFontStacks,
  DEFAULT_FONT_MONO_STACK,
  DEFAULT_FONT_SANS_STACK,
  inferFontDescriptors,
  quoteFontFamily,
  sanitizeFontSettings,
  selectPackFilesToLoad,
} from "./fonts";

describe("font preferences helpers", () => {
  it("quotes custom families and builds fallback stacks cleanly", () => {
    expect(quoteFontFamily("IBM Plex Sans")).toBe('"IBM Plex Sans"');
    expect(quoteFontFamily("sans-serif")).toBe("sans-serif");
    expect(quoteFontFamily('Foo, "Bar"')).toBe('"Foo", "Bar"');

    const stacks = buildFontStacks({
      uiFont: { kind: "pack", family: "PS IBM Plex Sans", packId: "ibm-plex-sans" },
      monoFont: { kind: "system", family: "Cascadia Code" },
      cjkFallback: "PS LXGW WenKai",
    });

    expect(stacks.sans).toBe(
      `"PS IBM Plex Sans", "PS LXGW WenKai", ${DEFAULT_FONT_SANS_STACK}`,
    );
    expect(stacks.mono).toBe(`"Cascadia Code", ${DEFAULT_FONT_MONO_STACK}`);
  });

  it("sanitizes invalid or incomplete font settings back to system defaults", () => {
    const sanitized = sanitizeFontSettings({
      uiFont: { kind: "pack", family: "PS Inter" }, // missing packId
      monoFont: { kind: "custom", family: "PS Custom Foo" }, // missing file
      cjkFallback: "  Microsoft YaHei UI  ",
    });

    expect(sanitized.uiFont).toEqual({ kind: "system", family: "PS Inter" });
    expect(sanitized.monoFont).toEqual({ kind: "system", family: "PS Custom Foo" });
    expect(sanitized.cjkFallback).toBe("Microsoft YaHei UI");
  });

  it("infers weight and italic style descriptors from font filenames", () => {
    expect(inferFontDescriptors("InterVariable.woff2")).toEqual({
      weight: "100 900",
      style: "normal",
    });
    expect(inferFontDescriptors("JetBrainsMono-Italic[wght].woff2")).toEqual({
      weight: "100 900",
      style: "italic",
    });
    expect(inferFontDescriptors("IBMPlexSans-SemiBoldItalic.woff2")).toEqual({
      weight: "600",
      style: "italic",
    });
    expect(inferFontDescriptors("SourceHanSansCN-Bold.otf")).toEqual({
      weight: "700",
      style: "normal",
    });
  });

  it("prefers variable font files when selecting pack files to load", () => {
    const selected = selectPackFilesToLoad([
      "Inter-Regular.woff2",
      "Inter-Bold.woff2",
      "InterVariable.woff2",
      "InterVariable-Italic.woff2",
    ]);
    expect(selected).toEqual(["InterVariable.woff2", "InterVariable-Italic.woff2"]);
  });
});

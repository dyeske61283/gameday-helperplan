import { globSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const TINY_TEXT_PATTERNS = [
  "text-[8px]",
  "text-[10px]",
  "text-[11px]",
  "size=\"xs\"",
];

function findTinyText(sources: Array<{ path: string; source: string }>) {
  return sources.flatMap(({ path, source }) =>
    TINY_TEXT_PATTERNS
      .filter(pattern => source.includes(pattern))
      .map(pattern => `${path}: ${pattern}`),
  );
}

describe("typography guard", () => {
  it("reports hard-coded tiny text and extra-small controls", () => {
    expect(findTinyText([{
      path: "app/example.vue",
      source: "<UButton size=\"xs\">Save</UButton><span class=\"text-[10px]\">Meta</span>",
    }])).toEqual([
      "app/example.vue: text-[10px]",
      "app/example.vue: size=\"xs\"",
    ]);
  });

  it("keeps every application view off hard-coded 8/10/11px text", () => {
    const sources = globSync("app/**/*.vue").map(path => ({ path, source: readFileSync(path, "utf8") }));
    expect(findTinyText(sources)).toEqual([]);
  });
});

const TOKEN_PAIRS: Array<[string, string]> = [
  ["on-surface", "surface"],
  ["on-surface-muted", "surface"],
  ["on-surface-muted", "surface-container-low"],
  ["secondary-text", "surface"],
  ["warning-text", "surface"],
  ["error-text", "surface"],
];

function readCssBlock(source: string, selector: string) {
  const start = source.indexOf(`${selector} {`);
  if (start === -1)
    throw new Error(`Missing ${selector} block in app/assets/css/main.css`);

  let depth = 0;
  for (let index = source.indexOf("{", start); index < source.length; index++) {
    if (source[index] === "{")
      depth++;
    else if (source[index] === "}" && --depth === 0)
      return source.slice(start, index + 1);
  }
  throw new Error(`Unclosed ${selector} block in app/assets/css/main.css`);
}

function readColorTokens(block: string) {
  const tokens: Record<string, string> = {};
  for (const match of block.matchAll(/--color-([\w-]+):\s*(#[0-9a-f]{3,8})\s*;/gi)) {
    const [, name, value] = match;
    if (name && value)
      tokens[name] = value;
  }
  return tokens;
}

function channel(value: number) {
  const normalized = value / 255;
  return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string) {
  const value = hex.replace("#", "");
  const [r = 0, g = 0, b = 0] = [0, 2, 4].map(offset => Number.parseInt(value.slice(offset, offset + 2), 16));
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrast(foreground: string, background: string) {
  const foregroundLuminance = luminance(foreground);
  const backgroundLuminance = luminance(background);
  const lighter = Math.max(foregroundLuminance, backgroundLuminance);
  const darker = Math.min(foregroundLuminance, backgroundLuminance);
  return (lighter + 0.05) / (darker + 0.05);
}

describe("semantic token contrast", () => {
  it("keeps body and status tokens above WCAG AA on their surfaces", () => {
    const css = readFileSync("app/assets/css/main.css", "utf8");
    const themes = {
      light: readColorTokens(readCssBlock(css, "@theme")),
      dark: readColorTokens(readCssBlock(css, ".dark")),
    };

    const failures = Object.entries(themes).flatMap(([theme, tokens]) =>
      TOKEN_PAIRS.flatMap(([foreground, background]) => {
        const foregroundColor = tokens[foreground];
        const backgroundColor = tokens[background];
        if (!foregroundColor || !backgroundColor)
          return [`${theme}: missing ${foreground} or ${background} token`];
        const ratio = contrast(foregroundColor, backgroundColor);
        return ratio < 4.5
          ? [`${theme}: ${foreground} on ${background} is ${ratio.toFixed(2)}:1 (minimum 4.5)`]
          : [];
      }),
    );

    expect(failures).toEqual([]);
  });

  it("computes the WCAG contrast ratio for known colours", () => {
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 0);
    expect(contrast("#ffffff", "#ffffff")).toBeCloseTo(1, 0);
  });
});

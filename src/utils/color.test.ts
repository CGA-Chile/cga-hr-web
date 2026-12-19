import { expect, it } from "vitest";
import { contrastRatio, readableTextOn, relativeLuminance } from "./color";

it("measures luminance as WCAG defines it", () => {
  expect(relativeLuminance("#000000")).toBe(0);
  expect(relativeLuminance("#ffffff")).toBe(1);
  expect(relativeLuminance("#767676")).toBeCloseTo(0.181, 3);
});

it("measures the contrast ratio in either order", () => {
  expect(contrastRatio("#000000", "#ffffff")).toBe(21);
  expect(contrastRatio("#ffffff", "#767676")).toBeCloseTo(4.54, 2);
  expect(contrastRatio("#767676", "#ffffff")).toBe(contrastRatio("#ffffff", "#767676"));
});

it("writes white on a dark background and black on a light one", () => {
  expect(readableTextOn("#6d4fc2")).toBe("#ffffff");
  expect(readableTextOn("#0f766e")).toBe("#ffffff");
  expect(readableTextOn("#d6c8f5")).toBe("#000000");
  expect(readableTextOn("#ffff00")).toBe("#000000");
});

it("always reaches WCAG AA for normal text, whatever the background", () => {
  for (let level = 0; level <= 255; level += 1) {
    const channel = level.toString(16).padStart(2, "0");
    for (const background of [`#${channel}${channel}${channel}`, `#${channel}0000`, `#00${channel}00`, `#0000${channel}`]) {
      expect(contrastRatio(background, readableTextOn(background))).toBeGreaterThanOrEqual(4.5);
    }
  }
});

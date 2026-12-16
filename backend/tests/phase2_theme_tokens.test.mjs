import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

function hexToRgb(hex) {
  const h = hex.replace("#", "");
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16),
  ];
}

function relativeLuminance(hex) {
  const [r, g, b] = hexToRgb(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(hex1, hex2) {
  const l1 = relativeLuminance(hex1);
  const l2 = relativeLuminance(hex2);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

test("Phase 2: all 4 Theme x Mode combinations (Voice Aura /login+/signup palette) meet WCAG AA (>= 4.5:1)", () => {
  const pairs = [
    ["Light Ink / Canvas", "#111827", "#f6f6f7"],
    ["Light Ink / Surface", "#111827", "#ffffff"],
    ["Light Muted / Canvas", "#475569", "#f6f6f7"],
    ["Light PERSONA Accent / Surface", "#b45309", "#ffffff"],
    ["Light PERSONA Accent / Canvas", "#b45309", "#f6f6f7"],
    ["Light RESEARCH Accent / Surface", "#175cd3", "#ffffff"],
    ["Light RESEARCH Accent / Canvas", "#175cd3", "#f6f6f7"],
    ["Dark Ink / Canvas", "#ffffff", "#11141c"],
    ["Dark Ink / Surface", "#ffffff", "#151923"],
    ["Dark Muted / Canvas", "#94a3b8", "#11141c"],
    ["Dark PERSONA Accent / Canvas", "#f59e0b", "#11141c"],
    ["Dark RESEARCH Accent / Canvas", "#38bdf8", "#11141c"],
  ];

  for (const [label, fg, bg] of pairs) {
    const ratio = contrastRatio(fg, bg);
    assert.ok(ratio >= 4.5, `${label} contrast ${ratio.toFixed(2)}:1 must be >= 4.5:1`);
    console.log(`${label}: ${ratio.toFixed(2)}:1`);
  }
});

test("Phase 2: tokens.css, ThemeModeSelect, and voice/page.tsx support independent data-theme x data-mode and reduced motion", () => {
  const tokens = fs.readFileSync(path.resolve("frontend/app/voice/tokens.css"), "utf8");
  const select = fs.readFileSync(path.resolve("frontend/app/voice/components/ThemeModeSelect.tsx"), "utf8");
  const page = fs.readFileSync(path.resolve("frontend/app/voice/page.tsx"), "utf8");
  const appShell = fs.readFileSync(path.resolve("frontend/app/components/AppShell.tsx"), "utf8");

  assert.ok(tokens.includes('[data-theme="light"][data-mode="persona"]'));
  assert.ok(tokens.includes('[data-theme="dark"][data-mode="persona"]'));
  assert.ok(tokens.includes('[data-theme="light"][data-mode="research"]'));
  assert.ok(tokens.includes('[data-theme="dark"][data-mode="research"]'));
  assert.ok(tokens.includes("prefers-reduced-motion: reduce"));

  assert.ok(select.includes('"light", "dark", "system"'));
  assert.ok(page.includes('data-theme={isDark ? "dark" : "light"}') || appShell.includes('data-theme={isDark ? "dark" : "light"}'));
  assert.ok(page.includes('data-mode={isPersonaMode ? "persona" : "research"}'));
  assert.ok(page.includes('aria-live="polite"'));
});

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const tokens = new Map(
  [
    ...readFileSync(new URL('./theme.css', import.meta.url), 'utf8').matchAll(
      /--([\w-]+):\s*(#[\da-f]{6});/gi,
    ),
  ].map((match) => [match[1]!, match[2]!] as const),
);

function luminance(token: string): number {
  const hex = tokens.get(token);
  if (!hex) throw new Error(`Missing opaque color token: ${token}`);
  const channels = [1, 3, 5].map((offset) => {
    const channel = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return channel <= 0.04045
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return channels[0]! * 0.2126 + channels[1]! * 0.7152 + channels[2]! * 0.0722;
}

function checkContrast(
  foreground: string,
  background: string,
  minimum: number,
): void {
  const light = luminance(foreground);
  const dark = luminance(background);
  const ratio = (Math.max(light, dark) + 0.05) / (Math.min(light, dark) + 0.05);
  expect(
    ratio,
    `${foreground} on ${background}: ${ratio.toFixed(2)}:1`,
  ).toBeGreaterThanOrEqual(minimum);
}

const surfaces = [
  'background',
  'surface',
  'surface-raised',
  'surface-hover',
  'player',
];

describe('hum theme accessibility', () => {
  it('keeps normal text, metadata and active text at WCAG AA on every used surface', () => {
    for (const foreground of [
      'text-primary',
      'text-secondary',
      'text-muted',
      'accent',
      'success',
      'warning',
      'error',
    ]) {
      for (const background of surfaces)
        checkContrast(foreground, background, 4.5);
    }
    for (const background of [
      'accent',
      'accent-hover',
      'accent-pressed',
      'error',
    ]) {
      checkContrast('on-accent', background, 4.5);
    }
    checkContrast('error', 'error-surface', 4.5);
  });

  it('keeps meaningful control borders, slider tracks/thumb boundaries and focus rings distinguishable', () => {
    for (const background of surfaces) {
      checkContrast('control-border', background, 3);
      checkContrast('focus', background, 3);
    }
    checkContrast('on-accent', 'accent', 3);
    checkContrast('error', 'error-surface', 3);
  });
});

// AFS Lift UI: accent colour. Blue by default; picked in Settings → Appearance.
import * as S from '../store.js';

export const ACCENTS = [
  ['blue', 'Blue', '#3d82ff'],
  ['volt', 'Volt', '#c6f432'],
  ['orange', 'Orange', '#ff6b2c'],
  ['red', 'Red', '#ff4d5e'],
  ['violet', 'Violet', '#9b87ff'],
  ['cyan', 'Cyan', '#2ed3e6'],
  ['pink', 'Pink', '#ff5fa2'],
  ['white', 'Chalk', '#eceef2'],
];
export function accentHex() {
  const a = S.settings.accent || 'blue';
  if (/^#[0-9a-f]{6}$/i.test(a)) return a;
  return (ACCENTS.find((x) => x[0] === a) || ACCENTS[0])[2];
}
// Text on the accent: dark on light accents, white on dark ones.
export function onAccent(hex) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  const L = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  return L > 0.36 ? '#0d0f14' : '#ffffff';
}
export function applyAccent() {
  const hex = accentHex();
  const r = document.documentElement.style;
  r.setProperty('--accent', hex);
  r.setProperty('--accent-fg', onAccent(hex));
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', '#12141a');
}

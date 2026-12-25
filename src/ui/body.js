// AFS Lift UI: the anatomical front/back figure shared by the body map (Progress) and muscle recovery.
// Shapes come from react-native-body-highlighter (MIT, see THIRD_PARTY_NOTICES.md); each is tagged with one
// of our muscle keys, or '' for parts that aren't a tracked group (head, hands, knees, serratus...).
// The deltoid is one shape in the drawing: it shows the front (or rear) delts, with its outer edge
// clipped off as the side delts.
import BODY from '../data/body.json';
import { esc } from './core.js';

const VIEW = { front: '40 88 648 1262', back: '764 88 648 1262' };
// neck down: the head has no muscle to show, so cropping it saves the space
const CROP = { front: '40 206 648 1142', back: '764 206 648 1142' };
const SIDE_DELT = { front: [[0, 229], [500, 9999]], back: [[0, 941], [1226, 9999]] }; // outer strips, x ranges
let uid = 0;

// fill(key) -> CSS colour, or null to leave the muscle unshaded. act: data-act for tapping a muscle.
export function bodyFigure(side, fill, { act = '', label = '', crop = false } = {}) {
  const id = `bd${++uid}`;
  const base = 'var(--bg3)';
  const tag = (k) => (act && k ? ` class="bm" data-act="${act}" data-k="${esc(k)}"` : '');
  const delt = side === 'front' ? 'front delts' : 'rear delts';
  const clips = SIDE_DELT[side].map(([a, b], i) => `<clipPath id="${id}c${i}"><rect x="${a}" y="0" width="${b - a}" height="1448"/></clipPath>`).join('');
  const parts = BODY[side].map(([k, d]) => {
    if (k === 'delt') {
      return `<path${tag(delt)} d="${d}" fill="${fill(delt) || base}"/>` +
        SIDE_DELT[side].map((_, i) => `<path${tag('side delts')} d="${d}" clip-path="url(#${id}c${i})" fill="${fill('side delts') || base}"/>`).join('');
    }
    return `<path${tag(k)} d="${d}" fill="${k ? fill(k) || base : 'var(--bodybase)'}"/>`;
  }).join('');
  return `<svg class="bodyfig" viewBox="${crop ? CROP[side] : VIEW[side]}" role="img" aria-label="${esc(label || side)}"><defs>${clips}</defs>
    <g stroke="var(--bodyline)" stroke-width="5" stroke-linejoin="round">${parts}</g></svg>`;
}

// Shade from faint to full accent by share of the maximum.
export const accentShade = (v, max) => (v > 0 ? `color-mix(in srgb, var(--accent) ${Math.round(14 + 86 * Math.min(1, v / max))}%, var(--bg3))` : null);

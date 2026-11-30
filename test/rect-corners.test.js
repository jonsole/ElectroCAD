// K2 (#109): Mitre sets new rectangles' corners: Straight cuts them across, Round rounds them, 0
// leaves them square; on the outline (Edge.Cuts shapes) and as a drawing's ring of points.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rectOutline, rectRing } from '../src/renderer/core/board.js';

test('Straight cuts each corner across by the mitre length', () => {
  const ring = rectRing([0, 0], [100, 60], 10, 'straight');
  assert.deepEqual(ring, [[90, 0], [100, 10], [100, 50], [90, 60], [10, 60], [0, 50], [0, 10], [10, 0]]);
  const o = rectOutline([0, 0], [100, 60], 10, 'straight');
  assert.equal(o.length, 8);
  assert.ok(o.every((s) => s.type === 'line' && s.layer === 'Edge.Cuts'));
  // the lines close the ring, each starting where the last ended
  o.forEach((s, i) => assert.deepEqual(s.pts[0], o[(i + 7) % 8].pts[1]));
});

test('Round rounds each corner with that radius; 0 leaves it square; the length is capped by the sides', () => {
  const o = rectOutline([0, 0], [100, 60], 10, 'round');
  assert.equal(o.filter((s) => s.type === 'arc').length, 4);
  const ring = rectRing([0, 0], [100, 60], 10, 'round');
  // every point of a corner's arc is the radius from its centre
  for (const q of ring.filter((p) => p[0] > 90 && p[1] < 10)) assert.ok(Math.abs(Math.hypot(q[0] - 90, q[1] - 10) - 10) <= 1, JSON.stringify(q));
  assert.deepEqual(rectRing([0, 0], [100, 60], 0, 'round'), [[0, 0], [100, 0], [100, 60], [0, 60]]);
  assert.equal(rectOutline([0, 0], [100, 60], 0, 'straight')[0].type, 'rect');
  // a mitre longer than half a side is cut back to it
  const big = rectRing([0, 0], [100, 60], 500, 'straight');
  assert.ok(big.every((q) => q[0] >= 0 && q[0] <= 100 && q[1] >= 0 && q[1] <= 60));
});

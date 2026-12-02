// Rubik's Cube solver — my own implementation of Herbert Kociemba's two-phase
// algorithm, written from the algorithm's published description.
//
// Idea: a scrambled cube is solved in two phases. Phase 1 (any of the 18 face
// turns) reaches the subgroup H where every corner and edge is oriented and
// the four middle-slice edges sit in the middle slice. Phase 2 (only the 10
// turns that stay inside H: quarter/half turns of U and D, half turns of
// R, L, F, B) then solves the cube. Both phases are depth-first searches
// (IDA*) guided by admissible pruning tables built at start-up by
// breadth-first search, so the search is complete for the depth it tries.
//
// The search is deterministic: it counts nodes, never reads the clock, uses
// no randomness and no hash iteration order. The same input always yields
// the same output bytes. Depths are tried ascending (14, 15, ...), so the
// first solution found is the shortest the search reaches.
//
// Coordinates (Kociemba's): twist (corner orientation, 3^7), flip (edge
// orientation, 2^11), slice (which 4 of 12 positions hold middle-slice
// edges, C(12,4)), corner permutation (8!), UD-edge permutation (8!),
// slice-edge permutation (4!). Pruning tables pair coordinates, as in the
// published algorithm: (twist,flip), (slice,flip), (slice,twist) for
// phase 1; (corner,slice), (edge,slice) for phase 2.
//
// Input:  /input/<id>/cube.txt, a 54-letter facelet string (Kociemba order,
// faces U, R, F, D, L, B) — see the kit's cube model.
// Output: /output/<id>/solution.txt, moves separated by spaces, half-turn
// metric (U, U2, U' each count one move).
//
// Runtime: Node 22, no dependencies, no network, no files outside
// /bot, /input, /output. It never deletes anything; it only creates
// /output/<id>/ directories and writes solution.txt files.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------------------
// Cubie model. Corners URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB (0..7);
// edges UR, UF, UL, UB, DR, DF, DL, DB, FR, FL, BL, BR (0..11).
// A basic quarter turn is a permutation of cubie positions plus orientation
// deltas, in the same convention the kit's cube model uses: applying a move
// m to a cube c gives cp'[to] = c.cp[m.cp[to]] and
// co'[to] = (c.co[m.cp[to]] + m.co[to]) % 3 (edges likewise mod 2).
// ---------------------------------------------------------------------------

const FACES = 'URFDLB';
const MOVE_NAMES = ['U', "U2", "U'", 'R', 'R2', "R'", 'F', 'F2', "F'",
  'D', 'D2', "D'", 'L', 'L2', "L'", 'B', 'B2', "B'"];
// Move number m = face * 3 + power, power 0 = quarter, 1 = half, 2 = counter.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];

const f = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
];
const EDGE_FACELET = [
  [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)], [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)], [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)], [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function identityCubie() {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}

function cloneCubie(c) {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}

// One clockwise quarter turn of a face, applied in place. Scratch arrays are
// reused (single-threaded search) so the hot loop allocates nothing.
const SCP = new Array(8); const SCO = new Array(8);
const SEP = new Array(12); const SEO = new Array(12);
function turnFace(c, face) {
  const m = BASIC[face];
  for (let to = 0; to < 8; to++) { SCP[to] = c.cp[m.cp[to]]; SCO[to] = (c.co[m.cp[to]] + m.co[to]) % 3; }
  for (let to = 0; to < 12; to++) { SEP[to] = c.ep[m.ep[to]]; SEO[to] = (c.eo[m.ep[to]] + m.eo[to]) % 2; }
  for (let to = 0; to < 8; to++) { c.cp[to] = SCP[to]; c.co[to] = SCO[to]; }
  for (let to = 0; to < 12; to++) { c.ep[to] = SEP[to]; c.eo[to] = SEO[to]; }
}

// Move m (face * 3 + power): power 0/1/2 = 1/2/3 quarter turns.
function applyMove(c, m) {
  const face = (m / 3) | 0; const turns = (m % 3) + 1;
  for (let k = 0; k < turns; k++) turnFace(c, face);
}
function undoMove(c, m) {
  const face = (m / 3) | 0; const turns = 3 - (m % 3);
  for (let k = 0; k < turns; k++) turnFace(c, face);
}

// Facelet string -> cubie. Orientation is found by trial: the one twist
// that reproduces the observed facelets is the right one.
function faceletsToCubie(s) {
  const c = identityCubie();
  for (let i = 0; i < 8; i++) {
    const got = [s[CORNER_FACELET[i][0]], s[CORNER_FACELET[i][1]], s[CORNER_FACELET[i][2]]];
    let found = -1;
    for (let j = 0; j < 8 && found < 0; j++) {
      const col = CORNER_COLOR[j];
      if (got.slice().sort().join('') !== col.split('').sort().join('')) continue;
      for (let o = 0; o < 3; o++) {
        let ok = true;
        for (let k = 0; k < 3; k++) if (got[k] !== col[(k - o + 3) % 3]) { ok = false; break; }
        if (ok) { found = j; c.cp[i] = j; c.co[i] = o; break; }
      }
    }
    if (found < 0) return null;
  }
  for (let i = 0; i < 12; i++) {
    const got = [s[EDGE_FACELET[i][0]], s[EDGE_FACELET[i][1]]];
    let found = -1;
    for (let j = 0; j < 12 && found < 0; j++) {
      const col = EDGE_COLOR[j];
      if (got.slice().sort().join('') !== col.split('').sort().join('')) continue;
      for (let o = 0; o < 2; o++) {
        let ok = true;
        for (let k = 0; k < 2; k++) if (got[k] !== col[(k - o + 2) % 2]) { ok = false; break; }
        if (ok) { found = j; c.ep[i] = j; c.eo[i] = o; break; }
      }
    }
    if (found < 0) return null;
  }
  return c;
}

// ---------------------------------------------------------------------------
// Coordinates.
// ---------------------------------------------------------------------------

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function binom(n, k) {
  if (k < 0 || k > n || n < 0) return 0;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}

function twistOf(co) {
  let t = 0;
  for (let i = 0; i < 7; i++) t += co[i] * (3 ** i);
  return t;
}
function twistToCo(t) {
  const co = new Array(8).fill(0);
  let sum = 0;
  for (let i = 0; i < 7; i++) { co[i] = t % 3; t = (t / 3) | 0; sum += co[i]; }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}
function flipOf(eo) {
  let v = 0;
  for (let i = 0; i < 11; i++) v += eo[i] * (2 ** i);
  return v;
}
function flipToEo(v) {
  const eo = new Array(12).fill(0);
  let sum = 0;
  for (let i = 0; i < 11; i++) { eo[i] = v % 2; v = (v / 2) | 0; sum += eo[i]; }
  eo[11] = sum % 2;
  return eo;
}
// Slice coordinate: rank of the 4 positions (ascending p0<p1<p2<p3) that hold
// the middle-slice edges (values 8..11), combinadic ranking, flipped so the
// solved cube (slice edges at positions 8, 9, 10, 11) has coordinate 0.
function sliceOf(ep) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  return 494 - (binom(pos[0], 1) + binom(pos[1], 2) + binom(pos[2], 3) + binom(pos[3], 4));
}
function sliceToEp(s) {
  const pos = new Array(4);
  let rem = 494 - s;
  for (let k = 3; k >= 0; k--) {
    let p = k;
    while (binom(p + 1, k + 1) <= rem) p++;
    pos[k] = p;
    rem -= binom(p, k + 1);
  }
  const ep = new Array(12);
  let sliceEdge = 8; let other = 0;
  for (let i = 0; i < 12; i++) {
    if (pos.includes(i)) { ep[i] = sliceEdge++; } else { ep[i] = other++; }
  }
  return ep;
}
// Lehmer-code rank of a permutation of 0..n-1.
function permRank(a) {
  const n = a.length;
  let r = 0;
  for (let i = 0; i < n - 1; i++) {
    let smaller = 0;
    for (let j = i + 1; j < n; j++) if (a[j] < a[i]) smaller++;
    r += smaller * FACT[n - 1 - i];
  }
  return r;
}
function permUnrank(r, n) {
  const items = [];
  for (let i = 0; i < n; i++) items.push(i);
  const a = new Array(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const q = (r / f) | 0;
    r -= q * f;
    a[i] = items.splice(q, 1)[0];
  }
  return a;
}

// ---------------------------------------------------------------------------
// Move tables. Built once at start-up by applying each move to a
// representative cubie of each coordinate value and reading the result.
// ---------------------------------------------------------------------------

// Phase-2 moves: U, U2, U', D, D2, D', R2, L2, F2, B2 (move numbers).
const PHASE2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

let twistMove, flipMove, sliceMove;       // [coord][18]
let cpMove10, epMove10, spMove10;        // [coord][10]
let twistFlipPrun, sliceFlipPrun, sliceTwistPrun; // Int8Array
let cornerSlicePrun, edgeSlicePrun;      // Int8Array

function buildMoveTables() {
  twistMove = new Uint16Array(2187 * 18);
  flipMove = new Uint16Array(2048 * 18);
  sliceMove = new Uint16Array(495 * 18);
  for (let t = 0; t < 2187; t++) {
    const c = identityCubie(); c.co = twistToCo(t);
    for (let m = 0; m < 18; m++) {
      const d = cloneCubie(c); applyMove(d, m);
      twistMove[t * 18 + m] = twistOf(d.co);
    }
  }
  for (let v = 0; v < 2048; v++) {
    const c = identityCubie(); c.eo = flipToEo(v);
    for (let m = 0; m < 18; m++) {
      const d = cloneCubie(c); applyMove(d, m);
      flipMove[v * 18 + m] = flipOf(d.eo);
    }
  }
  for (let s = 0; s < 495; s++) {
    const c = identityCubie(); c.ep = sliceToEp(s);
    for (let m = 0; m < 18; m++) {
      const d = cloneCubie(c); applyMove(d, m);
      sliceMove[s * 18 + m] = sliceOf(d.ep);
    }
  }
  cpMove10 = new Uint16Array(40320 * 10);
  epMove10 = new Uint16Array(40320 * 10);
  spMove10 = new Uint16Array(24 * 10);
  for (let p = 0; p < 40320; p++) {
    const c = identityCubie(); c.cp = permUnrank(p, 8);
    for (let j = 0; j < 10; j++) {
      const d = cloneCubie(c); applyMove(d, PHASE2_MOVES[j]);
      cpMove10[p * 10 + j] = permRank(d.cp);
    }
  }
  for (let p = 0; p < 40320; p++) {
    const perm = permUnrank(p, 8);
    const c = identityCubie();
    for (let i = 0; i < 8; i++) c.ep[i] = perm[i];
    for (let j = 0; j < 10; j++) {
      const d = cloneCubie(c); applyMove(d, PHASE2_MOVES[j]);
      epMove10[p * 10 + j] = permRank(d.ep.slice(0, 8));
    }
  }
  for (let p = 0; p < 24; p++) {
    const perm = permUnrank(p, 4);
    const c = identityCubie();
    for (let i = 0; i < 4; i++) c.ep[8 + i] = 8 + perm[i];
    for (let j = 0; j < 10; j++) {
      const d = cloneCubie(c); applyMove(d, PHASE2_MOVES[j]);
      spMove10[p * 10 + j] = permRank(d.ep.slice(8).map((v) => v - 8));
    }
  }
}

// Breadth-first search over a combined coordinate. next(state, move) maps a
// state index to its neighbour; returns an Int8Array of exact distances
// from state 0 (the solved coordinate).
function bfsPruning(size, nMoves, next) {
  const prun = new Int8Array(size).fill(-1);
  const queue = new Int32Array(size);
  prun[0] = 0;
  queue[0] = 0;
  let head = 0; let tail = 1;
  while (head < tail) {
    const cur = queue[head++];
    const d = prun[cur];
    for (let m = 0; m < nMoves; m++) {
      const nb = next(cur, m);
      if (prun[nb] < 0) { prun[nb] = d + 1; queue[tail++] = nb; }
    }
  }
  return prun;
}

function buildPruningTables() {
  twistFlipPrun = bfsPruning(2187 * 2048, 18, (cur, m) => {
    const tw = (cur / 2048) | 0; const fl = cur % 2048;
    return twistMove[tw * 18 + m] * 2048 + flipMove[fl * 18 + m];
  });
  sliceFlipPrun = bfsPruning(495 * 2048, 18, (cur, m) => {
    const sl = (cur / 2048) | 0; const fl = cur % 2048;
    return sliceMove[sl * 18 + m] * 2048 + flipMove[fl * 18 + m];
  });
  sliceTwistPrun = bfsPruning(495 * 2187, 18, (cur, m) => {
    const sl = (cur / 2187) | 0; const tw = cur % 2187;
    return sliceMove[sl * 18 + m] * 2187 + twistMove[tw * 18 + m];
  });
  cornerSlicePrun = bfsPruning(40320 * 24, 10, (cur, m) => {
    const cp = (cur / 24) | 0; const sp = cur % 24;
    return cpMove10[cp * 10 + m] * 24 + spMove10[sp * 10 + m];
  });
  edgeSlicePrun = bfsPruning(40320 * 24, 10, (cur, m) => {
    const ep = (cur / 24) | 0; const sp = cur % 24;
    return epMove10[ep * 10 + m] * 24 + spMove10[sp * 10 + m];
  });
}

// ---------------------------------------------------------------------------
// Two-phase search. Deterministic node budgets only — no clock, no random
// numbers. Depths are tried ascending, so the first solution found is the
// shortest the search reaches within its budgets.
// ---------------------------------------------------------------------------

const ABORT = { aborted: true };
const MIN_DEPTH = 14;        // nothing shorter can beat par on these cubes
const MAX_DEPTH = 22;        // house baseline answers at most 22
const PHASE1_MAX = 12;       // published diameter of the phase-1 quotient
const NODE_CAP_FIRST = 4000000;   // nodes to find a first solution (<= 22)
const NODE_CAP_IMPROVE_HIGH = 10000000; // nodes per attempt to shorten the
// best when the target is >= 20: a 20-move solution is usually found
// within this (practice set: 5.3M-8.5M), while the 1.5M cap of v2 aborted
// just short of it and left the cube at 21.
const NODE_CAP_IMPROVE_LOW = 1000000; // nodes per attempt below 20: the
// trees there are huge, but a find that comes at all is usually cheap
// (practice set: 0.01M-1.0M); a bigger cap mostly pays for proving
// optimality, which earns no points.
const NODE_CAP_FALLBACK = 2000000;
const GLOBAL_NODE_BUDGET = 62000000; // nodes for the whole run (all 10 cubes):
// the 60 s wall is budgeted by work, never by the clock. The practice set
// spends ~61M this way (about 33 s on one local core, ~45 s at 1.5M
// nodes/s); the budget, not the clock, is what keeps the run inside the
// wall. Each cube's first solution keeps a reserve of 2,000,000 nodes per
// cube still to come, so a hard scored set can never starve a later cube
// of its first solution.
let globalSpent = 0;
const PHASE2_CAP = 100000;   // nodes per single phase-2 attempt; beyond this
// the phase-1 search moves on to another phase-1 solution instead of
// burning the budget proving one H-state has no short phase 2.

let nodeCount = 0;
let nodeCap = 0;
let lastAborted = false;
let p2Start = 0;
let p2Abort = false;
let phase1Moves = [];
let phase2Moves = [];

// Per-depth scratch for move ordering (recursion reuses one slot per depth,
// so a child's ordering never clobbers its parent's list). Int32 throughout:
// corner/edge permutation coordinates run to 40319, past Int16's range.
const P1_ORD = [];
for (let d = 0; d < 13; d++) P1_ORD.push({ m: new Int32Array(18), t: new Int32Array(18), f: new Int32Array(18), s: new Int32Array(18), h: new Int32Array(18) });
const P2_ORD = [];
for (let d = 0; d < 32; d++) P2_ORD.push({ j: new Int32Array(10), cp: new Int32Array(10), ep: new Int32Array(10), sp: new Int32Array(10), h: new Int32Array(10) });

function phase1Heuristic(twist, flip, slice) {
  const a = twistFlipPrun[twist * 2048 + flip];
  const b = sliceFlipPrun[slice * 2048 + flip];
  const c = sliceTwistPrun[slice * 2187 + twist];
  return a > b ? (a > c ? a : c) : (b > c ? b : c);
}

function phase2DFS(depth, maxD, cp, ep, sp, prevFace) {
  nodeCount++;
  if (nodeCount > nodeCap) throw ABORT;
  if (p2Abort) return false;
  if (nodeCount - p2Start > PHASE2_CAP) { p2Abort = true; return false; }
  if (cp === 0 && ep === 0 && sp === 0) return true;
  if (depth >= maxD) return false;
  const a = cornerSlicePrun[cp * 24 + sp];
  const b = edgeSlicePrun[ep * 24 + sp];
  const h = a > b ? a : b;
  if (depth + h > maxD) return false;
  // Try the most promising moves first: order by the resulting heuristic.
  const o = P2_ORD[depth];
  let nc = 0;
  for (let j = 0; j < 10; j++) {
    const m = PHASE2_MOVES[j];
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    const ncp = cpMove10[cp * 10 + j];
    const nep = epMove10[ep * 10 + j];
    const nsp = spMove10[sp * 10 + j];
    const ha = cornerSlicePrun[ncp * 24 + nsp];
    const hb = edgeSlicePrun[nep * 24 + nsp];
    o.j[nc] = j; o.cp[nc] = ncp; o.ep[nc] = nep; o.sp[nc] = nsp;
    o.h[nc] = ha > hb ? ha : hb;
    nc++;
  }
  for (let i = 1; i < nc; i++) {
    const mj = o.j[i]; const mc = o.cp[i]; const me = o.ep[i]; const ms = o.sp[i]; const mh = o.h[i];
    let k = i - 1;
    while (k >= 0 && (o.h[k] > mh || (o.h[k] === mh && o.j[k] > mj))) {
      o.j[k + 1] = o.j[k]; o.cp[k + 1] = o.cp[k]; o.ep[k + 1] = o.ep[k]; o.sp[k + 1] = o.sp[k]; o.h[k + 1] = o.h[k];
      k--;
    }
    o.j[k + 1] = mj; o.cp[k + 1] = mc; o.ep[k + 1] = me; o.sp[k + 1] = ms; o.h[k + 1] = mh;
  }
  for (let k = 0; k < nc; k++) {
    const m = PHASE2_MOVES[o.j[k]];
    const face = (m / 3) | 0;
    phase2Moves.push(m);
    if (phase2DFS(depth + 1, maxD, o.cp[k], o.ep[k], o.sp[k], face)) return true;
    phase2Moves.pop();
    if (p2Abort) return false;
  }
  return false;
}

function phase1DFS(depth, maxD1, twist, flip, slice, prevFace, totalD, cubie) {
  nodeCount++;
  if (nodeCount > nodeCap) throw ABORT;
  if (twist === 0 && flip === 0 && slice === 0) {
    const cp = permRank(cubie.cp);
    const ep = permRank(cubie.ep.slice(0, 8));
    const sp = permRank(cubie.ep.slice(8).map((v) => v - 8));
    phase2Moves = [];
    p2Start = nodeCount;
    p2Abort = false;
    if (phase2DFS(0, totalD - depth, cp, ep, sp, -1)) return true;
    return false;
  }
  if (depth >= maxD1) return false;
  if (depth + phase1Heuristic(twist, flip, slice) > maxD1) return false;
  // Try the most promising moves first: order by the resulting
  // (twist,flip) distance, which focuses the search on paths that reach
  // the phase-1 subgroup quickly.
  const o = P1_ORD[depth];
  let nc = 0;
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    const nt = twistMove[twist * 18 + m];
    const nf = flipMove[flip * 18 + m];
    const ns = sliceMove[slice * 18 + m];
    o.m[nc] = m; o.t[nc] = nt; o.f[nc] = nf; o.s[nc] = ns;
    o.h[nc] = twistFlipPrun[nt * 2048 + nf];
    nc++;
  }
  for (let i = 1; i < nc; i++) {
    const mm = o.m[i]; const mt = o.t[i]; const mf = o.f[i]; const ms = o.s[i]; const mh = o.h[i];
    let k = i - 1;
    while (k >= 0 && (o.h[k] > mh || (o.h[k] === mh && o.m[k] > mm))) {
      o.m[k + 1] = o.m[k]; o.t[k + 1] = o.t[k]; o.f[k + 1] = o.f[k]; o.s[k + 1] = o.s[k]; o.h[k + 1] = o.h[k];
      k--;
    }
    o.m[k + 1] = mm; o.t[k + 1] = mt; o.f[k + 1] = mf; o.s[k + 1] = ms; o.h[k + 1] = mh;
  }
  for (let k = 0; k < nc; k++) {
    const m = o.m[k];
    const face = (m / 3) | 0;
    applyMove(cubie, m);
    phase1Moves.push(m);
    if (phase1DFS(depth + 1, maxD1, o.t[k], o.f[k], o.s[k], face, totalD, cubie)) return true;
    phase1Moves.pop();
    undoMove(cubie, m);
  }
  return false;
}

// One complete search for a solution of at most `total` moves. Returns the
// move list or null; sets lastAborted when the node budget ran out (the
// search was incomplete, so null then proves nothing). `reserve` nodes are
// held back for cubes still to come and never spent here.
//
// Phase 1 is searched by iterative deepening on its own depth d1 (from the
// heuristic lower bound up to 12): shallow phase-1 solutions leave the most
// room for phase 2 and their trees are exponentially smaller than the
// depth-12 tree, so the first solution is found far sooner than by a single
// depth-first dive to 12.
function searchTotal(start, total, cap, reserve) {
  const remaining = GLOBAL_NODE_BUDGET - globalSpent - (reserve ?? 0);
  if (remaining <= 0) { lastAborted = true; return null; }
  nodeCount = 0;
  nodeCap = cap < remaining ? cap : remaining;
  lastAborted = false;
  phase1Moves = [];
  phase2Moves = [];
  const rootTwist = twistOf(start.co);
  const rootFlip = flipOf(start.eo);
  const rootSlice = sliceOf(start.ep);
  const maxD1 = total < PHASE1_MAX ? total : PHASE1_MAX;
  for (let d1 = phase1Heuristic(rootTwist, rootFlip, rootSlice); d1 <= maxD1; d1++) {
    phase1Moves = [];
    phase2Moves = [];
    try {
      const cubie = cloneCubie(start);
      if (phase1DFS(0, d1, rootTwist, rootFlip, rootSlice, -1, total, cubie)) {
        globalSpent += nodeCount;
        return phase1Moves.concat(phase2Moves);
      }
    } catch (e) {
      if (e !== ABORT) throw e;
      lastAborted = true;
      globalSpent += nodeCount;
      return null;
    }
  }
  globalSpent += nodeCount;
  return null;
}

// First solution for one cube: any solution of at most 22 moves (the cheap,
// baseline-like search), with the 24/26 fallbacks if the first search runs
// out of budget. Shortening happens later, in the improvement rounds in
// the entry point, so that a hard early cube can never starve a later cube
// of its first solution — or of its own cheap improvement round.
// `reserve` nodes are held back for cubes still to come.
function solveFirst(facelets, reserve) {
  const start = faceletsToCubie(facelets);
  if (start === null) throw new Error('cube.txt names no cube');
  let best = searchTotal(start, MAX_DEPTH, NODE_CAP_FIRST, reserve);
  if (best === null) best = searchTotal(start, 24, NODE_CAP_FALLBACK, reserve);
  if (best === null) best = searchTotal(start, 26, NODE_CAP_FALLBACK, reserve);
  return best;
}

// ---------------------------------------------------------------------------
// Entry point. Reads /input/<id>/cube.txt, writes /output/<id>/solution.txt.
// Only creates output directories and writes solution files; never deletes.
// ---------------------------------------------------------------------------

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

buildMoveTables();
buildPruningTables();
const ids = readdirSync(I).sort();
// Phase 1: a first solution for every cube, before any improvement
// spending.
const cubes = ids.map((id, idx) => {
  const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const reserve = 2000000 * (ids.length - idx - 1);
  return { id, facelets, best: solveFirst(facelets, reserve) };
});
// Phase 2: improvement rounds, cheapest targets first. Round T tries
// target T for every cube whose best is exactly T+1; a cube that fails
// a round is never tried at a lower target (a shorter solution would
// have to pass through the failed one), and a cube that finds shorter
// than T skips straight to the round for its new best. Descending beats
// ascending here: finding a solution at a depth is cheap, proving none
// exists is dear, and the rounds pay for only one failed attempt per
// cube per level — the level just below its best.
for (let target = MAX_DEPTH - 1; target >= MIN_DEPTH; target--) {
  const cap = target >= 20 ? NODE_CAP_IMPROVE_HIGH : NODE_CAP_IMPROVE_LOW;
  for (const cube of cubes) {
    if (cube.best === null || cube.best.length !== target + 1) continue;
    const start = faceletsToCubie(cube.facelets);
    if (start === null) continue;
    const sol = searchTotal(start, target, cap, 0);
    if (sol !== null) cube.best = sol;
  }
}
for (const cube of cubes) {
  const text = (cube.best ?? []).map((m) => MOVE_NAMES[m]).join(' ') + '\n';
  mkdirSync(join(O, cube.id), { recursive: true });
  writeFileSync(join(O, cube.id, 'solution.txt'), text);
}

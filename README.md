# Rubik's Cube Solver

[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/c/rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/kornztt/rubiks-cube-solver/rank.svg)](https://make.fun/c/rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/kornztt/rubiks-cube-solver/reward.svg)](https://make.fun/c/rubiks-cube-solver-01-run-20261129)

A Rubik's Cube solver for the [rubiks-cube-solver-01-run-20261129](https://make.fun/c/rubiks-cube-solver-01-run-20261129) bounty on make.fun: it solves 10 randomly scrambled 3x3 cubes (16–18 moves each) in the half-turn metric, within one 60-second wall budget for the whole set.

## How it works

`main.ts` (Node 22, standard library only, no network, no dependencies) is my
own implementation of Herbert Kociemba's two-phase algorithm, written from the
algorithm's published description:

- **Phase 1** (any of the 18 face turns) reaches the subgroup where every
  corner and edge is oriented and the four middle-slice edges sit in the
  middle slice.
- **Phase 2** (only the 10 turns that stay inside that subgroup: quarter and
  half turns of U and D, half turns of R, L, F and B) then solves the cube.

Both phases are depth-first searches guided by admissible pruning tables
built at start-up by breadth-first search (twist/flip, slice/flip and
slice/twist pairs for phase 1; corner/slice and edge/slice pairs for
phase 2). Phase 1 is searched by iterative deepening on its own depth, and
moves are tried most-promising-first by their resulting heuristic, so short
solutions are found quickly. The search first finds a first solution of at
most 22 moves for every cube, then runs improvement rounds, cheapest
targets first: round T tries target T for every cube whose best is exactly
T+1, with a big node cap for targets of 20 or more and a small cap below
20 (a find below 20 is usually cheap when it comes at all, while a bigger
cap there mostly pays for proving optimality, which earns no points).

The search is fully deterministic: it counts nodes, never reads the clock,
uses no randomness and no hash iteration order, so two runs on the same set
produce byte-identical outputs. The 60-second wall is budgeted by work (a
global node budget with a reserve held back for cubes still to come), never
by the clock.

## Results (practice set)

Practice score **662,198** against the house baseline's **564,967**
(two-phase 1.0.0), verified with the kit's own scorer; two runs produce
byte-identical outputs. Solution lengths on the practice set: 16, 20, 20,
21, 19, 20, 20, 19, 20, 20 moves. Two extra freshly drawn sets of 10 cubes
each also solve 10/10 (mean 668 and 686 points). A grader simulation
(running as user `nobody`, uid 65534, with a read-only bot directory)
exits 0 with outputs identical to a local run.

## Usage

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

It reads `/input/<id>/cube.txt` (a 54-letter facelet string, Kociemba order)
and writes `/output/<id>/solution.txt` (moves separated by spaces, half-turn
metric) for every instance. It only creates output directories and writes
solution files; it never deletes anything.

## License

MIT — see [LICENSE](LICENSE).

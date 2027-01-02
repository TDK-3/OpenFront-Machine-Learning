# Native kernels (N-API, C++)

Hot engine loops ported to C++ and loaded by the harness. Every kernel must be
**bit-exact** with the TypeScript engine it replaces, checked two ways:

1. `tests/native-flood.test.ts`: randomized comparison against a line-for-line
   JS reference (visited stamps, size, fallout flag, offset typed-array views).
2. Per-tick state digests: run the same seed with and without `--native` and
   diff the `--digestOut` files. They must be identical.

## Files

- `flood_kernel.cc`: `floodComponent`, a port of
  `PlayerExecution.floodComponent` (engine v0.38.2). It replaces the territory
  scanline fill, which was about 6.5% of game time.
- `build.mjs`: builds `build/flood_kernel.node` with `g++` against the Node
  N-API headers. No package registry needed. `node native/build.mjs`.

## Enabling

The engine only uses a kernel when `globalThis.__OFML_NATIVE__` is set, and the
harness sets it only for `--native` runs. The default path is the TypeScript
engine and is unchanged. The engine hook lives in `engine-patch/native-flood.patch`.

```
node native/build.mjs
node --import tsx src/harness/BotGame.ts --seed s1 --maxMin 15 --native \
  --digestEvery 300 --digestOut results/dig_native.jsonl
```

The harness prints `native floodComponent calls=N` to stderr, so you can
confirm the kernel actually ran.

## Digests

`--digestEvery N --digestOut f.jsonl` writes one line per N ticks:
`{"tick":T,"sha":"..."}`. The sha is SHA-256 over the raw tile-state buffer
(owner, fallout, and all other bits) plus each player's id, troops, gold,
alive flag, and tile count. Identical digest files mean identical game state.

## Adding a kernel

1. Write the port next to `flood_kernel.cc`, registered in the same addon.
2. Add a randomized equivalence test against a JS reference.
3. Hook it in the engine through a new patch under `engine-patch/`, guarded
   on `globalThis.__OFML_NATIVE__`, and list the patch in
   `scripts/setup-engine.mjs`.
4. Prove equality with digests on at least two seeds, then record speed in
   `docs/research/`.

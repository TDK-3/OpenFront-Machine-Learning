# Snippet — stand-in view helper (adapted)

Source: Deeznull2/openfront-bot `bot/harness/StandIn.ts` (AGPL-3.0).
Live version: `src/harness/StandIn.ts`.

A view of `obj` whose methods run on `obj` itself, with some keys
overridden — same behavior as a Proxy, without a trap on every
property read (the Proxy cost ~7% of a roulette game's CPU):

```ts
function view(obj, overrides) {
  const v = {};
  const seen = new Set(Object.keys(overrides));
  for (let o = obj; o && o !== Object.prototype; o = Object.getPrototypeOf(o)) {
    for (const k of Reflect.ownKeys(o)) {
      if (k === "constructor" || seen.has(k)) continue;
      seen.add(k);
      const d = Object.getOwnPropertyDescriptor(o, k);
      if (typeof d.value === "function") v[k] = d.value.bind(obj);
      else Object.defineProperty(v, k, {
        get: () => Reflect.get(obj, k, obj),
        set: (x) => Reflect.set(obj, k, x, obj),
        enumerable: true,
      });
    }
  }
  return Object.assign(v, overrides);
}
```

Used by `withDifficulty(game, Impossible)`: the stand-in is a
Human-type player (human rules) driven by the Impossible AI, seeing
the game through a view whose `gameConfig().difficulty` reads
Impossible while the global difficulty stays Medium (the real
public-FFA setting).

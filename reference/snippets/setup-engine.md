# Snippet — engine setup (adapted)

Source: Deeznull2/openfront-bot `setup.sh` (AGPL-3.0). Live version:
`scripts/setup-engine.sh`.

```bash
GAME_COMMIT=v0.38.2
git clone https://github.com/openfrontio/OpenFrontIO.git tools/game
cd tools/game && git checkout "$GAME_COMMIT"
git apply "$HERE/engine-patch/autoplay.patch"
mkdir -p packages/engine/src/execution/bot tests/bot
cp "$HERE/src/bot/"*.ts packages/engine/src/execution/bot/
cp "$HERE/src/harness/"* tests/bot/
npm ci --ignore-scripts --engine-strict=false
```

Why: the bot must run the exact engine version as the server (shadow
engine hash-compare). Pin the tag, apply the autoplay patch, copy the
bot + harness in, install with `npm ci` (never `npm install` — the
engine rejects it).

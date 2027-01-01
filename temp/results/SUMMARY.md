# Temp kit run — 2027-01-01T05:16:24.437Z

## Steps

| Step | Status | Detail | Seconds |
|---|---|---|---|
| env | ok | {"node":"v22.20.0","npm":"10.9.3","git":"git version 2.52.0.windows.1","platform":"win32 x64 cpus=16"} | 1s |
| root-deps | ok | installed | 8s |
| setup-engine | ok | engine ready | 60s |
| tune-surv1 | ok | gen 4 best fit=0.168 wins=0 deaths=0 | 692s |
| adoption-eval | ok | mean=0.314 CI=[-0.044, 0.655] verdict=open W6/L2/T8 | 195s |
| corpus-oc30 | ok | win=3 dead=12 timeout=4 lost=5 | 68s |
| corpus-rou30 | ok | win=0 dead=15 timeout=0 lost=1 | 131s |
| proxy-refit | ok | floors NOT cleared (alive@15m=7 wins_alive=0) — pwin15 unchanged | 0s |
| proxy-views | ok | joined view samples: 447 (outcomes by seed from results/games_cache.jsonl) | bucket 0-5m: n=191 wins=15 |   cv AUC 0.253 w = [-2.057, 0.0605, 1.0968, -0.709] (bias, log share, log share/leader, log players/50) | 9s |
| browser-install | ok | chromium installed | 25s |
| dev-server | ok | client listening on :9000 | 17s |
| browser-probe | ok | 9/11 probe steps ok | 154s |
| collect | ok | 28 result files, 13 log files | 0s |

## Key outputs

- **environment**: {"node":"v22.20.0","npm":"10.9.3","git":"git version 2.52.0.windows.1","platform":"win32 x64 cpus=16"}
- **tuneCandidate**: {"trigger":0.891,"reserve":0.221,"expand":0.161,"rate":30,"wDist":1.159,"wLand":0.538,"wTribe":0.412,"distCap":100,"defK":1.123,"defMin":0.179,"allyRange":248,"defCap":0.813,"cExtra":0.683,"counterMax":0.893,"cFloor":0.322,"cPart":0.073,"dumpAt":0.763,"dumpKeep":0.554,"dumpRel":2.649}
- **tuneBestFit**: {"gen":4,"fit":0.16812285204987984,"wins":0,"deaths":0}
- **adoptionVsControl**: {"metric":"phaseFit","n":16,"mean":0.314,"lo":-0.044,"hi":0.655,"W":6,"L":2,"T":8,"p":0.289,"verdict":"open"}
- **corpus_oc30**: {"win":3,"dead":12,"timeout":4,"lost":5,"phaseFit":2.32}
- **corpus_rou30**: {"win":0,"dead":15,"timeout":0,"lost":1,"phaseFit":0.096}
- **proxyFloors**: {"alive15m":7,"winsAlive":0,"needed":"alive>=10 and wins_alive>=3"}
- **browserProbe**: {"ok":9,"total":11,"userscript":{"panel":true,"paramsType":"object","paramsKeys":["_comment","trigger","reserve","expand","rate","spawnDelay","spawnSamples","wDist","wLand","wTribe","wWater","distCap","defK","defMin","defCap","defSum","openCap","counter","cExtra","counterMax"],"summaryText":"params: 95 keys · trigger=0.85 defK=1.1 defMin=0.25 defCap=0.75 cExtra=1 counterMax=0.75 reserve=0.35 rate=40 (saved)"},"globals":{"interesting":["clientInformation","ongamepadconnected","ongamepaddisconnected","_pwBotScore","CrazyGames","ContextualEngine","__OFML_PARAMS__"],"totalWindowKeys":652,"canvasCount":0,"title":"OpenFront (ALPHA)"}}
- **artifactCounts**: {"results":28,"logs":13}

## Files to push back

- `temp/results/` and `temp/logs/` (whole folders)
- `results/games_cache.jsonl` (updated corpus)
- `src/harness/stats.mjs` IF proxy weights were applied (see above)
- anything under `results/` named in SUMMARY steps

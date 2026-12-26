#!/bin/sh
# run-sweep.sh <Z80Explorer dir> <out dir> <shards> <variants> <fuzz> <seed> <verbose>
d=$(dirname "$0"); mkdir -p "$2"; rm -f "$2"/shard*.json
i=0; while [ $i -lt $3 ]; do
  node node_modules/tsx/dist/cli.mjs $d/sweep.ts "$1" $i $3 $4 $5 $6 > "$2/shard$i.json" 2> "$2/shard$i.err" &
  i=$((i+1)); done; wait
cat "$2"/*.err | head -20
node $d/report.mjs $7 "$2"/shard*.json

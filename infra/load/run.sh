#!/bin/sh
# Runs the load test from several processes (one Node process cannot drive 1,000 sockets at full speed).
#   infra/load/run.sh [players=1000] [rampSeconds=60] [procs=4] [races=1]
N=${1:-1000}; RAMP=${2:-60}; P=${3:-4}; R=${4:-1}
per=$((N / P))
for i in $(seq 1 $P); do
  LOAD_OFFSET=$(( (i - 1) * per )) node "$(dirname "$0")/load.mjs" $per $RAMP $R > /tmp/iw-load-$i.txt 2>&1 &
done
wait
for i in $(seq 1 $P); do echo "--- process $i"; grep -v "^Room\|^  t=" /tmp/iw-load-$i.txt | tail -16; done

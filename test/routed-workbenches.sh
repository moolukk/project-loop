#!/usr/bin/env bash
set -euo pipefail
umask 077

tmp=$(mktemp -d)
alice="loop-a-$$"
bob="loop-b-$$"
router="loop-r-$$"
cleanup() {
  for ns in "$alice" "$bob" "$router"; do
    sudo -n ip netns pids "$ns" 2>/dev/null | xargs -r sudo -n kill 2>/dev/null || true
    sudo -n ip netns del "$ns" 2>/dev/null || true
  done
  rm -rf "$tmp"
}
trap cleanup EXIT

device() {
  local ns=$1
  shift
  sudo -n ip netns exec "$ns" sudo -n -u "#$(id -u)" env "PATH=$PATH" "HOME=$HOME" "$@"
}
for ns in "$alice" "$bob" "$router"; do
  sudo -n ip netns add "$ns"
  sudo -n ip -n "$ns" link set lo up
done
attach() {
  local ns=$1 subnet=$2 other=$3 port=$4
  sudo -n ip -n "$ns" link add eth0 type veth peer name "$port" netns "$router"
  sudo -n ip -n "$ns" addr add "10.71.$subnet.2/24" dev eth0
  sudo -n ip -n "$router" addr add "10.71.$subnet.1/24" dev "$port"
  sudo -n ip -n "$ns" link set eth0 up
  sudo -n ip -n "$router" link set "$port" up
  sudo -n ip -n "$ns" route add "10.71.$other.0/24" via "10.71.$subnet.1"
}
attach "$alice" 1 2 left
attach "$bob" 2 1 right
sudo -n ip netns exec "$router" sysctl -qw net.ipv4.ip_forward=1
diagnostics="--require=$PWD/test/routed-diagnostics.cjs"
device "$alice" env NODE_OPTIONS="$diagnostics" npm run discovery -- --host 10.71.1.2 >"$tmp/discovery.log" 2>&1 &

wait_for() {
  local label=$1 until=$((SECONDS + 55))
  shift
  until "$@"; do
    if (( SECONDS >= until )); then
      echo "Timeout waiting for $label" >&2
      for ns in "$alice" "$bob"; do
        sudo -n ip -n "$ns" route show
        sudo -n ip netns exec "$ns" ss -H -lun
        grep '^loop-net ' "$tmp/$ns.log" 2>/dev/null | tail -3 || true
      done
      grep '^loop-net ' "$tmp/discovery.log" | tail -3 || true
      return 1
    fi
    sleep 0.5
  done
}
wait_for "private discovery startup" grep -Fq 'Team discovery is ready' "$tmp/discovery.log"

origin=http://127.0.0.1:4738
api() {
  local ns=$1 path=$2
  shift 2
  device "$ns" curl --noproxy '*' --fail --silent --max-time 7 \
    -b "$tmp/$ns.cookies" -c "$tmp/$ns.cookies" -H "Origin: $origin" -H 'Content-Type: application/json' "$@" "$origin$path"
}
ready() { api "$1" /api/me | jq -e '.peerCapable == true' >/dev/null; }
for ns in "$alice" "$bob"; do
  device "$ns" env NODE_OPTIONS="$diagnostics" LOOP_DEMO=1 LOOP_HOST=127.0.0.1 LOOP_ORIGIN="$origin" PORT=4738 \
    LOOP_PEER_BOOTSTRAP=10.71.1.2:49751 LOOP_STORE="$tmp/$ns.json" npm start >"$tmp/$ns.log" 2>&1 &
  wait_for "workbench startup" ready "$ns"
  device "$ns" ss -H -lnt 'sport = :4738' | awk '$4 == "127.0.0.1:4738" { found++ } END { exit !(NR == 1 && found == 1) }'
done

api "$alice" /auth/demo --data '{"name":"Alice"}' >/dev/null
api "$bob" /auth/demo --data '{"name":"Bob"}' >/dev/null
project=$(api "$alice" /api/projects --data '{"name":"Routed team rehearsal"}' | jq -er '.id')
base="/api/projects/$project"
api "$alice" "$base/devices" --data '{}' >"$tmp/invite.json"
api "$bob" /api/peer-join --data-binary "@$tmp/invite.json" | jq -e --arg id "$project" '.id == $id' >/dev/null
replied() {
  api "$1" "$base/connection-check" --data '{}' | jq -e \
    '.state == "checked" and (.devices | length == 1) and .devices[0].status == "replied" and (.devices[0].rttMs | type == "number" and . >= 0)' >/dev/null
}
wait_for "Alice's peer reply" replied "$alice"
wait_for "Bob's peer reply" replied "$bob"

received() {
  api "$1" "$base" | jq -e --arg text "$2" 'any(.roomMessages[]; .text == $text and (.peer | type == "string"))' >/dev/null
}
api "$alice" "$base/room" --data '{"text":"Ready in subnet A","clientId":"alice-1"}' >/dev/null
wait_for "Alice's message on Bob's workbench" received "$bob" 'Ready in subnet A'
api "$bob" "$base/room" --data '{"text":"Confirmed from subnet B","clientId":"bob-1"}' >/dev/null
wait_for "Bob's reply on Alice's workbench" received "$alice" 'Confirmed from subnet B'
echo 'Passed: two loopback workbenches on routed private subnets exchanged messages and answered both connection checks.'

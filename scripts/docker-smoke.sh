#!/usr/bin/env bash
# Builds the image, starts the site in its own compose project and checks it from the outside.
# Never asks iRail anything: the address given here leads nowhere.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

export COMPOSE_FILE=$PWD/compose.yaml # or else compose also looks for one in the parent folders
export COMPOSE_PROJECT_NAME="coupling-smoke-$$"
export COUPLING_PORT=0 # Docker picks a free one
export IRAIL_BASE_URL=http://127.0.0.1:9
MAX_STOP_SECONDS=8 # Docker kills after 10

work=$(mktemp -d)
cleanup() {
	status=$?
	trap - EXIT
	if ((status != 0)); then docker compose logs --no-color --tail 50 >&2 || true; fi
	docker compose down --rmi local --volumes --remove-orphans --timeout 5 >"$work/down.log" 2>&1 || cat "$work/down.log" >&2
	rm -rf "$work"
	exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

pass() { echo "ok: $*"; }
fail() {
	echo "FAIL: $*" >&2
	exit 1
}

docker compose build web
docker compose up --detach --no-build --wait --wait-timeout 60 web || fail "the site did not become healthy"
pass "healthy"

site="http://$(docker compose port web 3000)"
get() { curl --silent --show-error --max-time 10 --output "$work/body" --write-out "$1" "$site$2" || fail "no answer on $2"; }

code=$(get '%{http_code}' /health)
[[ $code == 200 ]] || fail "/health gives $code"
pass "/health gives 200"

code=$(get '%{http_code}' /)
[[ $code == 200 ]] || fail "/ gives $code"
grep -q Coupling "$work/body" || fail "/ does not contain \"Coupling\""
pass "/ contains \"Coupling\""

# 503 and not 500: the code that asks iRail works, there is just nobody to answer.
code=$(get '%{http_code}' /station/008892007)
[[ $code == 503 ]] || fail "a station page without iRail gives $code"
pass "a station page without iRail gives 503"

answer=$(get '%{http_code} %{content_type}' /map/engine.wasm)
[[ $answer == "200 application/wasm" ]] || fail "/map/engine.wasm gives $answer"
pass "/map/engine.wasm is application/wasm"

uid=$(docker compose exec -T web stat -c %u /proc/1)
[[ $uid =~ ^[1-9][0-9]*$ ]] || fail "the site runs as user id $uid"
pass "runs as user id $uid, not as root"

container=$(docker compose ps --quiet web)
SECONDS=0
docker compose stop web 2>"$work/stop.log" || fail "could not stop: $(cat "$work/stop.log")"
((SECONDS <= MAX_STOP_SECONDS)) || fail "stopping took $SECONDS s"
code=$(docker inspect --format '{{.State.ExitCode}}' "$container")
[[ $code == 0 ]] || fail "stopped with exit code $code"
pass "stops cleanly in $SECONDS s"

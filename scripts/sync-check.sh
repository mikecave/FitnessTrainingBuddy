#!/bin/sh
# Keeps every working copy on GitHub main, so no session builds on a stale or
# private copy. Two copies drifting apart (a month of uncommitted local work
# here, and a private repo never pulled) once made deploys drop live features
# and live config.
#
#   sync-check.sh start   Session start: fast-forward both repos when safe,
#                         and report anything out of step.
#   sync-check.sh stop    Session end: block once if work is uncommitted,
#                         unpushed, behind, or on a branch other than main.
#   sync-check.sh deploy  Exit 1 unless both repos match GitHub main exactly.
#
# Checks this repo and, when checked out, the private instance repo.

mode=${1:-start}
cd "$(dirname "$0")/.." || exit 1

problems=""
add() { problems="${problems}- $1
"; }

check() {
  dir=$1 name=$2
  [ -e "$dir/.git" ] || return 0
  if ! git -C "$dir" fetch -q origin 2>/dev/null; then
    add "$name: couldn't reach GitHub to compare with main"
    return
  fi
  branch=$(git -C "$dir" rev-parse --abbrev-ref HEAD)
  dirty=$(git -C "$dir" status --porcelain)
  set -- $(git -C "$dir" rev-list --left-right --count HEAD...origin/main)
  ahead=$1 behind=$2

  if [ "$mode" = start ] && [ "$branch" = main ] && [ -z "$dirty" ] && [ "$ahead" = 0 ] && [ "$behind" != 0 ]; then
    git -C "$dir" merge --ff-only -q origin/main && behind=0
  fi

  [ "$branch" = main ] || add "$name: on branch '$branch', not main. Merge it into main and push."
  [ -z "$dirty" ] || add "$name: uncommitted changes. Commit and push them to main."
  [ "$ahead" = 0 ] || add "$name: $ahead commit(s) not on GitHub. Push to main."
  [ "$behind" = 0 ] || add "$name: $behind commit(s) behind GitHub main. Pull before working."
}

check . "code repo"
check private "private repo"

case $mode in
  start)
    if [ -n "$problems" ]; then
      msg="FitBuddy copies are out of step with GitHub main. Fix this before any other work:
$problems"
      jq -n --arg m "$msg" '{systemMessage: $m, hookSpecificOutput: {hookEventName: "SessionStart", additionalContext: $m}}'
    fi
    ;;
  stop)
    # stop_hook_active: this stop already follows a block, so don't loop.
    if [ -n "$problems" ] && ! grep -q '"stop_hook_active": *true'; then
      jq -n --arg m "Before finishing, get every FitBuddy copy onto GitHub main (or tell the user why not):
$problems" '{decision: "block", reason: $m}'
    fi
    ;;
  deploy)
    if [ -n "$problems" ]; then
      printf 'Not deploying: only code and config that are on GitHub main may go live.\n%s' "$problems" >&2
      exit 1
    fi
    ;;
esac
exit 0

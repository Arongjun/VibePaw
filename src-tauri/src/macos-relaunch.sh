#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-only
# $1: outgoing application PID; $2: absolute LaunchServices opener; $3: bundle.
# Signal 0 only observes our departing process. Do not start a second instance
# on a slow exit or accidentally bypass LaunchServices by launching the Mach-O.
case "$1" in ''|0*|*[!0-9]*) exit 64 ;; esac
attempt=0
while /bin/kill -0 "$1" 2>/dev/null; do
    attempt=$((attempt + 1))
    [ "$attempt" -lt 120 ] || exit 75
    /bin/sleep 0.10
done
exec "$2" -n "$3"

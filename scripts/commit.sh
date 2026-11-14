#!/usr/bin/env sh
# Commit with the owner's GitHub no-reply address. A plain `git commit` uses a
# private email, and GitHub rejects pushes that contain it.
# Usage: sh scripts/commit.sh -m "T<id>: summary"
exec git -c user.email="74272600+hassenhamdi@users.noreply.github.com" commit "$@"

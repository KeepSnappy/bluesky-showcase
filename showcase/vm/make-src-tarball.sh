#!/usr/bin/env bash
set -euo pipefail

if (( $# != 1 )); then
  echo "Usage: $0 OUTPUT.tar.gz" >&2
  exit 2
fi

repo=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
output=$1
if [[ $output != /* ]]; then output=$PWD/$output; fi

# Package committed content only, even when local dependencies are installed.
git -C "$repo" archive --format=tar.gz --output="$output" HEAD -- . \
  ':(exclude,glob)**/.git' ':(exclude,glob)**/.git/**' \
  ':(exclude,glob)**/node_modules' ':(exclude,glob)**/node_modules/**' \
  ':(exclude,glob)**/.env*' ':(exclude,glob)**/*.pem'

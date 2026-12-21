#!/bin/sh
# finge ser `uv run --quiet <script>`: ignora os 2 primeiros args e roda o script com python3
shift; shift
exec python3 "$@"

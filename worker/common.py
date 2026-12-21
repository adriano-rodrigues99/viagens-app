"""Helpers compartilhados pelos workers: JSON no stdin, um JSON no stdout, log no stderr."""
import json, sys


def read_input() -> str:
    return sys.stdin.read()


def emit(obj) -> None:
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def log(msg: str) -> None:
    print(msg, file=sys.stderr)


def main(handler) -> None:
    """handler(raw: str) -> dict. Qualquer exceção vira {"ok": false, "error": ...}; exit 0 sempre."""
    try:
        emit(handler(read_input()))
    except Exception as e:
        log(f"erro: {e!r}")
        emit({"ok": False, "error": str(e) or e.__class__.__name__})

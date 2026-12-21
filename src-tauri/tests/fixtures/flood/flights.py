import sys, json
sys.stdin.read()
sys.stderr.write("x" * 2_000_000)
print(json.dumps({"ok": True, "offers": [], "errors": []}))

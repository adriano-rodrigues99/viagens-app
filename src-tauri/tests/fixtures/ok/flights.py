import sys, json
inp = json.load(sys.stdin)
print(json.dumps({"ok": True, "offers": [{"source": "x", "price_total": 2000, "price_pp": 1000, "airline": "Gol", "stops": 0, "link": "http://l", "option_key": "k1", "echo": inp.get("q")}], "errors": ["e1"]}))

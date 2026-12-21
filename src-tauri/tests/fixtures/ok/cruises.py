import sys, json
json.load(sys.stdin)
print(json.dumps({"ok": True, "options": [{"line": "MSC", "ship": "MSC Musica", "cabin": "Interna", "price_pp": 3500.0, "link": None, "sold_out": True, "option_key": "c1"}], "errors": [], "lines_ok": ["MSC"]}))

import sys, json
json.load(sys.stdin)
print(json.dumps({"ok": True, "options": [{"name": "Hotel Clásico Palermo", "price_pp": 412, "price_total": 2884, "link": "https://g/h", "sold_out": False, "option_key": "hotel|Hotel Clásico Palermo|2027-04-21|7"}], "errors": [], "lines_ok": None}))

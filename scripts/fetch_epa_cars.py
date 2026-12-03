#!/usr/bin/env python3
"""Download the FuelEconomy.gov (EPA/DOE) year -> make -> model menus into
cars/epa/years.json and cars/epa/<year>.json for Modlist's car picker.

Source: https://www.fueleconomy.gov/feg/ws/ (public domain, US government work).
Run by .github/workflows/car-list.yml. Standard library only.
"""
import json, os, sys, time, urllib.parse, urllib.request

BASE = "https://www.fueleconomy.gov/ws/rest/vehicle/menu/"
OUT = os.path.join(os.path.dirname(__file__), "..", "cars", "epa")
DELAY = 0.15  # be polite to the government server

def menu(path, **params):
    url = BASE + path + ("?" + urllib.parse.urlencode(params) if params else "")
    for attempt in range(4):
        try:
            req = urllib.request.Request(url, headers={"Accept": "application/json", "User-Agent": "Modlist car list (modlist.speedchurch.org)"})
            with urllib.request.urlopen(req, timeout=30) as r:
                body = r.read().decode("utf-8").strip()
            time.sleep(DELAY)
            if not body or body == "null":
                return []
            items = json.loads(body).get("menuItem", [])
            if isinstance(items, dict):  # a single item comes back as an object
                items = [items]
            return [i["value"] for i in items if i.get("value")]
        except Exception as e:
            print(f"retry {attempt+1} {url}: {e}", file=sys.stderr)
            time.sleep(2 * (attempt + 1))
    raise SystemExit(f"Failed: {url}")

def main():
    os.makedirs(OUT, exist_ok=True)
    years = sorted({int(y) for y in menu("year")}, reverse=True)
    if len(years) < 30:
        raise SystemExit(f"Suspiciously few years: {years}")
    total = 0
    for y in years:
        data = {}
        for make in menu("make", year=y):
            models = sorted(set(menu("model", year=y, make=make)), key=str.lower)
            if models:
                data[make] = models
                total += len(models)
        with open(os.path.join(OUT, f"{y}.json"), "w") as f:
            json.dump(data, f, separators=(",", ":"), sort_keys=True)
        print(f"{y}: {len(data)} makes, {sum(len(v) for v in data.values())} models")
    with open(os.path.join(OUT, "years.json"), "w") as f:
        json.dump({"source": "FuelEconomy.gov (US EPA / DOE)", "updated": time.strftime("%Y-%m-%d"),
                   "years": years}, f, separators=(",", ":"))
    print(f"Done: {len(years)} years, {total} year/make/model entries")

if __name__ == "__main__":
    main()

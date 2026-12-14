import json, sys, pathlib
from playwright.sync_api import sync_playwright
html = pathlib.Path(sys.argv[1]).resolve().as_uri()
with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome", headless=True)
    pg = b.new_page()
    errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto(html)
    res = pg.evaluate("runE2E()")
    b.close()
ok = 0
for r in res:
    print(("  ✓ " if r["ok"] else "  ✗ ") + r["name"])
    if not r["ok"]: print("    " + r["err"].splitlines()[0][:600])
    ok += r["ok"]
print(f"\n{ok}/{len(res)} passed", "| page errors:", errs or "none")
sys.exit(0 if ok == len(res) and not errs else 1)

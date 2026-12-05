"""Build + lint. Usage: uv run --no-project python tools/build.py

Produces dist/chrome, dist/firefox and a store-ready .zip for each.
This is a TRIPWIRE, not a proof: it catches careless regressions (network calls, dynamic code,
HTML injection, widened permissions). Manual review of src/content.js remains the real control.
Fails (and leaves NO zips behind) if anything is off."""
import json, re, shutil, sys, zipfile, pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC, MAN, DIST = ROOT / "src", ROOT / "manifests", ROOT / "dist"

# Only these files may ship. Anything else in src/ fails the build.
ALLOWED_FILES = {"config.js", "content.js", "content.css",
                 "icons/icon16.png", "icons/icon32.png", "icons/icon48.png", "icons/icon128.png"}

SCOPE = ["https://edu.orbund.com/einstein-freshair/*"]
CSP = "script-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'"
COMMON = {
    "manifest_version": 3,
    "name": "EDU GPA Tools (Unofficial)",
    "permissions": ["storage"],
    "host_permissions": SCOPE,
    "content_scripts": [{"matches": SCOPE, "all_frames": True, "js": ["config.js", "content.js"],
                         "css": ["content.css"], "run_at": "document_idle"}],
    "content_security_policy": {"extension_pages": CSP},
}
ICONS = {"16": "icons/icon16.png", "32": "icons/icon32.png", "48": "icons/icon48.png", "128": "icons/icon128.png"}
# Allowed top-level keys per browser (anything else fails).
KEYS = {
    "chrome": set(COMMON) | {"version", "description", "icons", "minimum_chrome_version"},
    "firefox": set(COMMON) | {"version", "description", "icons", "browser_specific_settings"},
}

FORBIDDEN = [  # JS patterns that must never appear
    (r"\bfetch\b", "network: fetch"), (r"XMLHttpRequest", "network: XHR"), (r"WebSocket", "network: WebSocket"),
    (r"sendBeacon|EventSource|WebTransport|RTCPeerConnection|\bImage\s*\(|\bWorker\b|SharedWorker|serviceWorker", "network/worker API"),
    (r"\bimport\b|importScripts", "dynamic import"),
    (r"\beval\b|\bFunction\b|setTimeout\s*\(\s*[\"'`]|setInterval\s*\(\s*[\"'`]", "dynamic code"),
    (r"innerHTML|outerHTML|insertAdjacentHTML|document\.write|srcdoc|DOMParser|HTMLUnsafe|createContextualFragment", "HTML injection"),
    (r"\.src\b|\.href\b|\.action\b|\.submit\b|createElement\(\s*[\"'](script|iframe|img|a|form|link|object|embed|base)", "resource loading / navigation"),
    (r"window\.open|\blocation\b|postMessage|clipboard|navigator\.|\.click\s*\(", "navigation / cross-context / clipboard"),
    (r"setAttribute\(\s*[\"'`](on|href|src|style|action|srcdoc)", "dangerous attribute"),
    (r"storage\.(sync|managed|session)", "storage area other than local"),
    (r"\.tabs\b|scripting|webNavigation|webRequest|cookies|\.history|\.downloads|runtime\.|\.alarms", "extension API outside scope"),
    (r"localStorage|sessionStorage|indexedDB|document\.cookie|\bglobalThis\b|\bwindow\s*\[", "page-visible storage / indirection"),
    (r"\[\s*[\"'`][A-Za-z]+[\"'`]\s*\+", "string-built property access"),
    (r"url\(|@import", "url() in JS"),
]

def strip_comments(t, css=False):
    t = re.sub(r"/\*.*?\*/", "", t, flags=re.S)
    return t if css else re.sub(r"(?m)(^|\s)//.*$", "", t)

def lint():
    bad = []
    present = {p.relative_to(SRC).as_posix() for p in SRC.rglob("*") if p.is_file()}
    for extra in sorted(present - ALLOWED_FILES): bad.append(f"unexpected file in src/: {extra}")
    for miss in sorted(ALLOWED_FILES - present): bad.append(f"missing file in src/: {miss}")
    for name in ("config.js", "content.js"):
        f = SRC / name
        if not f.exists(): continue
        text = strip_comments(f.read_text(encoding="utf8"))
        for pat, why in FORBIDDEN:
            for m in re.finditer(pat, text):
                bad.append(f"{name}: {why} -> {m.group(0)!r}")
        for u in re.findall(r"(?:https?:)?//[A-Za-z0-9.-]+\.[a-z]{2,}[^\s\"')]*", text):
            if u != "http://www.w3.org/2000/svg": bad.append(f"{name}: URL literal {u}")
    css = strip_comments((SRC / "content.css").read_text(encoding="utf8"), css=True) if (SRC / "content.css").exists() else ""
    if re.search(r"url\(|@import|image-set|expression\(|-moz-binding|behavior:", css): bad.append("content.css: url()/@import/binding not allowed")
    return bad

def expected(target):
    m = json.loads(json.dumps(COMMON))
    m["version"] = json.loads((MAN / f"manifest.{target}.json").read_text(encoding="utf8"))["version"]
    m["description"] = "Unofficial, student-made what-if GPA & CGPA calculator for the EDU portal transcript. Works locally; collects no data."
    m["icons"] = ICONS
    if target == "chrome": m["minimum_chrome_version"] = "102"
    else: m["browser_specific_settings"] = {"gecko": {"id": "{6f1d7c0e-3b52-4a8e-9c47-2d5e8a1b4f93}", "strict_min_version": "140.0",
                                                      "gecko_android": {"strict_min_version": "142.0"},
                                                      "data_collection_permissions": {"required": ["none"]}}}
    return m

def check_manifest(target):
    got = json.loads((MAN / f"manifest.{target}.json").read_text(encoding="utf8"))
    want = expected(target)
    errs = []
    if set(got) - KEYS[target]: errs.append(f"{target}: unexpected top-level keys {sorted(set(got) - KEYS[target])}")
    if got != want: errs.append(f"{target}: manifest differs from the pinned expected manifest in build.py (permissions/scope/CSP/world/update_url...). Update deliberately if intended.")
    if len(got.get("description", "")) > 132: errs.append(f"{target}: description > 132 chars")
    return errs, got

def build(target):
    errs, m = check_manifest(target)
    if errs: return errs
    out = DIST / target
    if out.exists(): shutil.rmtree(out)
    shutil.copytree(SRC, out)
    (out / "manifest.json").write_text(json.dumps(m, indent=2) + "\n", encoding="utf8")
    z = DIST / f"edu-gpa-tools-unofficial-{target}-{m['version']}.zip"
    with zipfile.ZipFile(z, "w", zipfile.ZIP_DEFLATED) as zf:
        for p in sorted(out.rglob("*")):
            if p.is_file():
                zi = zipfile.ZipInfo(p.relative_to(out).as_posix(), (2026, 1, 1, 0, 0, 0))
                zi.compress_type = zipfile.ZIP_DEFLATED; zi.external_attr = 0o644 << 16
                zf.writestr(zi, p.read_bytes())
    with zipfile.ZipFile(z) as zf:
        names = set(zf.namelist())
    if names != ALLOWED_FILES | {"manifest.json"}: errs.append(f"{target}: zip contents unexpected: {sorted(names ^ (ALLOWED_FILES | {'manifest.json'}))}")
    print("built", z.name)
    return errs

if __name__ == "__main__":
    DIST.mkdir(exist_ok=True)
    for old in DIST.glob("*.zip"): old.unlink()   # never leave stale/uploadable zips
    problems = lint()
    if not problems:
        for t in ("chrome", "firefox"): problems += build(t)
    if problems:
        for old in DIST.glob("*.zip"): old.unlink()
        print("\nBUILD FAILED:"); [print(" -", p) for p in problems]; sys.exit(1)
    print("lint + manifest checks passed")

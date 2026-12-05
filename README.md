# EDU GPA Tools (Unofficial)

Free, student-made what-if GPA/CGPA calculator and performance charts for the EDU portal transcript page.
Not affiliated with East Delta University or Orbund. Fully local: no network, no analytics. See [PRIVACY.md](PRIVACY.md).

## Layout
- `src/`: the extension (`content.js`, `config.js`, `content.css`, `icons/`). Shared by both browsers.
- `manifests/`: `manifest.chrome.json` and `manifest.firefox.json` (differences: Firefox ID/data-consent block vs. Chrome minimum version). `build.py` pins both exactly.
- `tools/build.py`: a tripwire, not a proof: it fails the build on network/eval/HTML-injection patterns, files outside the allowlist, or any manifest that differs from the pinned one, then builds `dist/`. Manual review of `src/content.js` stays the real control.
- `tools/make_icons.py`: regenerates the icons.

## Build
```powershell
uv run --no-project python tools/build.py
```
Outputs `dist/chrome`, `dist/firefox`, and a store-ready zip for each.

## Try it locally
- **Chrome/Edge:** `chrome://extensions` -> Developer mode -> Load unpacked -> `dist/chrome`.
- **Firefox/LibreWolf:** `about:debugging#/runtime/this-firefox` -> Load Temporary Add-on -> `dist/firefox/manifest.json`.

Then open the portal -> Reports & Transcripts -> Academic Transcripts.

## Publishing notes
- Firefox (AMO): upload the `-firefox-` zip. The add-on ID in the manifest is permanent once published. AMO may ask for the source: zip this whole folder (no build step is needed beyond the script).
- Chrome Web Store: upload the `-chrome-` zip. Host the privacy policy at a public URL (e.g. the GitHub-rendered PRIVACY.md) and link it in the listing. Single-purpose statement: "Shows a what-if GPA/CGPA calculator on the EDU portal transcript page."
- Bump `version` in both manifests for every release.

# Privacy Policy: EDU GPA Tools (Unofficial)

**Short version: this extension collects nothing and sends nothing anywhere.**

- **No data collection.** No analytics, telemetry, tracking, ads, accounts, or remote servers.
- **No network requests.** The extension contains no code that contacts any server, and it has no background process.
- **Where it runs.** The extension is loaded on pages of `https://edu.orbund.com/einstein-freshair/*`, but it only acts (reads and shows anything) when the page contains the academic transcript. It reads the transcript already displayed in your browser (course codes, titles, credits, grades) to compute GPA/CGPA on your device.
- **What it stores.** By default, **nothing**: your what-if choices live in memory and disappear when you leave or reload the page. Only if you tick "Remember my what-if choices on this computer" are they saved in the browser's `storage.local` on your device. That saved data contains: changed grades, ticked/unticked courses, hypothetical courses you add, and which tab is open, plus the semester names and course codes they refer to. Unticking the box deletes the saved data; "Reset everything" clears the choices; uninstalling the extension deletes everything. Leave the box unticked on shared or public computers.
- **What it never does.** It never modifies the portal or your records, never reads passwords or cookies, never reads other websites, and never shares data with anyone.
- **Page visibility.** The panel is drawn inside the portal page, so scripts that the portal itself runs can in principle see what is displayed in it. The extension does not send anything to them or anyone else.
- **Permissions.** `storage` (only used if you opt in to remembering) and access to the single address above (to show the panel).

## Disclaimer
This is an unofficial, free, student-made tool. It is **not** affiliated with, endorsed by, or sponsored by East Delta University or Orbund. All names belong to their owners. Calculations are estimates based on the grade scale in `config.js`; your official transcript is the only authoritative record.

If this policy ever changes, the change will be described in the extension's release notes.

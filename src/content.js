// EDU GPA Tools (Unofficial)
// Runs only on the transcript page of the EDU portal. Reads the transcript already shown
// on that page, computes GPA/CGPA locally, and draws a panel above it.
// It makes NO network requests, never modifies the portal's data, and stores only the
// user's what-if choices in this browser's extension storage.
(() => {
  "use strict";
  const CFG = window.GPA_CONFIG;
  // `chrome` returns promises in both Chrome MV3 and Firefox MV3. Never use a bare `browser`:
  // on Chrome a page element with id="browser" could shadow it.
  const api = chrome;
  const SCALE = CFG.scale;
  const GRADES = Object.keys(SCALE);

  let loaded = false; // closure flag: the page can't see or set it

  // ---------- tiny DOM helper (text nodes only: page data never becomes markup) ----------
  const ATTRS = new Set(["id", "class", "type", "value", "size", "maxlength", "step", "min", "max", "placeholder", "title", "checked"]);
  const EVENTS = new Set(["click", "change", "input"]);
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k.startsWith("on")) {
        const ev = k.slice(2);
        if (typeof v !== "function" || !EVENTS.has(ev)) throw new Error("bad handler");
        // Ignore synthetic events dispatched by page scripts; only real user input counts.
        el.addEventListener(ev, (e) => { if (e.isTrusted) v(e); });
        continue;
      }
      if (!ATTRS.has(k)) throw new Error("attribute not allowed: " + k);
      if (k === "class") el.className = v;
      else if (v === true) el.setAttribute(k, "");
      else if (v !== false && v != null) el.setAttribute(k, String(v));
    }
    for (const kid of kids.flat()) {
      if (kid == null || kid === false) continue;
      el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    return el;
  }

  // ---------- parsing (everything read from the page is treated as plain text) ----------
  const clean = (s) => (s || "").replace(/ /g, " ").replace(/\s+/g, " ").trim().slice(0, 200);
  const SEASON = { spring: 1, summer: 2, fall: 3, autumn: 3, winter: 0 };

  function semOrder(label, idx) {
    const m = /(spring|summer|fall|autumn|winter)\s*(\d{4})/i.exec(label);
    if (!m) return 1e6 + idx;
    return +m[2] * 10 + SEASON[m[1].toLowerCase()];
  }

  function findCards() {
    return [...document.querySelectorAll(".card")].filter((c) => {
      const t = c.querySelector("h5.card-title, .card-title");
      const th = [...c.querySelectorAll("th")].map((x) => clean(x.textContent));
      return t && th.includes("Course Number");
    });
  }

  function parseTranscript() {
    const cards = findCards();
    if (!cards.length) return null;
    const seen = new Map();
    const entries = [];
    cards.forEach((card, ci) => {
      const sem = clean(card.querySelector(".card-title").textContent).slice(0, 60);
      const order = semOrder(sem, ci);
      card.querySelectorAll("tbody tr").forEach((tr) => {
        if (entries.length >= 1000) return; // sanity cap against a hostile/huge page
        const cell = (t) => {
          for (const td of tr.querySelectorAll("td[data-title]")) {
            if (td.getAttribute("data-title") === t) return clean(td.textContent);
          }
          return "";
        };
        const code = cell("Course Number").slice(0, 40);
        if (!code) return;
        const credits = Math.min(Math.max(parseFloat(cell("Attempted Credit Hours")) || 0, 0), 30);
        const k0 = `${sem}|${code}`;
        const n = (seen.get(k0) || 0) + 1;
        seen.set(k0, n);
        entries.push({
          key: `${k0}|${n}`,
          sem, order, code,
          title: cell("Course Title"),
          credits,
          grade: cell("Grade"),
          extra: false
        });
      });
    });
    let portalCgpa = null;
    document.querySelectorAll("tr").forEach((tr) => {
      const tds = tr.querySelectorAll("td");
      if (tds.length === 2 && /cumulative gpa/i.test(tds[0].textContent)) portalCgpa = clean(tds[1].textContent);
    });
    return { entries, portalCgpa, cards };
  }

  // ---------- state (validated on load; storage is treated as untrusted input) ----------
  const STORE_KEY = "eduGpaState_v1";
  // `remember` is OFF by default: what-if choices then live in memory only and vanish on reload,
  // so nothing about a student is left behind on a shared computer unless they opt in.
  const state = { over: {}, off: {}, extra: [], tab: "whatif", useWhatIf: true, collapsed: false, remember: false };

  const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  const str = (v, max) => (typeof v === "string" ? v.slice(0, max) : "");
  const MAX_KEYS = 2000, MAX_EXTRA = 50;

  function sanitize(raw) {
    const out = { over: {}, off: {}, extra: [], tab: "whatif", useWhatIf: true, collapsed: false, remember: false };
    if (!isObj(raw)) return out;
    if (raw.remember === true) out.remember = true;
    if (raw.tab === "whatif" || raw.tab === "perf") out.tab = raw.tab;
    if (typeof raw.useWhatIf === "boolean") out.useWhatIf = raw.useWhatIf;
    if (typeof raw.collapsed === "boolean") out.collapsed = raw.collapsed;
    if (isObj(raw.over)) {
      for (const k of Object.keys(raw.over).slice(0, MAX_KEYS)) {
        if (k === "__proto__" || k.length > 300) continue;
        if (typeof raw.over[k] === "string" && hasOwn(SCALE, raw.over[k])) out.over[k] = raw.over[k];
      }
    }
    if (isObj(raw.off)) {
      for (const k of Object.keys(raw.off).slice(0, MAX_KEYS)) {
        if (k === "__proto__" || k.length > 300) continue;
        if (typeof raw.off[k] === "boolean") out.off[k] = raw.off[k];
      }
    }
    if (Array.isArray(raw.extra)) {
      for (const x of raw.extra.slice(0, MAX_EXTRA)) {
        if (!isObj(x) || typeof x.grade !== "string" || !hasOwn(SCALE, x.grade)) continue;
        const credits = Number(x.credits);
        out.extra.push({
          id: str(x.id, 40) === "__proto__" ? newId() : str(x.id, 40) || newId(),
          sem: str(x.sem, 40) || "Planned",
          code: str(x.code, 20),
          title: "Hypothetical course",
          credits: Number.isFinite(credits) ? Math.min(Math.max(credits, 0), 30) : 0,
          grade: x.grade
        });
      }
    }
    return out;
  }

  let idCounter = 0;
  function newId() { return `x${Date.now().toString(36)}${(idCounter++).toString(36)}`; }

  async function loadState() {
    try {
      const r = await api.storage.local.get(STORE_KEY);
      const saved = sanitize(r && r[STORE_KEY]);
      if (saved.remember) Object.assign(state, saved); // only if the student opted in
    } catch (e) { /* storage unavailable: run in-memory */ }
  }
  // Writes are validated and pruned to the current transcript, so stale keys can't pile up.
  function saveState() {
    try {
      let p;
      if (!state.remember) {
        p = api.storage.local.remove(STORE_KEY); // not opted in: keep nothing on disk
      } else {
        const out = sanitize(state);
        out.remember = true;
        const live = new Set(data.entries.map((e) => e.key));
        for (const k of Object.keys(out.over)) if (!live.has(k)) delete out.over[k];
        for (const k of Object.keys(out.off)) if (!live.has(k) && !out.extra.some((x) => x.id === k)) delete out.off[k];
        p = api.storage.local.set({ [STORE_KEY]: out });
      }
      if (p && p.catch) p.catch(() => {});
    } catch (e) { /* ignore */ }
  }

  // ---------- calculation ----------
  const pts = (g) => (typeof g === "string" && hasOwn(SCALE, g) ? SCALE[g] : null);

  function allEntries(base) {
    const extras = state.extra.map((x) => ({
      key: x.id, sem: x.sem, order: 2e6, code: x.code || ("NEW-" + x.id), shown: x.code || "NEW", title: x.title,
      credits: x.credits, grade: x.grade, extra: true
    }));
    return base.concat(extras);
  }

  function effGrade(e, whatIf) {
    if (e.extra) return e.grade;
    return whatIf && hasOwn(state.over, e.key) ? state.over[e.key] : e.grade;
  }

  function defaultOff(e) {
    return CFG.excludeByDefault.some((re) => re.test(e.code));
  }
  function isOff(e) {
    return hasOwn(state.off, e.key) ? state.off[e.key] : defaultOff(e);
  }

  function tally(list) {
    let credits = 0, qp = 0;
    list.forEach((x) => { credits += x.credits; qp += x.credits * x.p; });
    return { credits, qp, gpa: credits ? qp / credits : null };
  }

  function countable(list, whatIf) {
    return list
      .map((e) => ({ e, g: effGrade(e, whatIf) }))
      .filter((x) => pts(x.g) != null && x.e.credits > 0 && !isOff(x.e))
      .map((x) => ({ ...x.e, g: x.g, p: pts(x.g) }));
  }

  function applyRetake(list) {
    if (CFG.retakePolicy === "average") return list;
    const by = new Map();
    const norm = (c) => c.toUpperCase().replace(/\s+/g, "");
    list.forEach((x) => { const k = norm(x.code); if (!by.has(k)) by.set(k, []); by.get(k).push(x); });
    const out = [];
    by.forEach((arr) => {
      // A retake means the same course in DIFFERENT semesters; duplicates inside one semester all count.
      if (new Set(arr.map((x) => x.order)).size < 2) { out.push(...arr); return; }
      arr.sort((a, b) => a.order - b.order);
      if (CFG.retakePolicy === "best") out.push(arr.reduce((m, x) => (x.p > m.p ? x : m)));
      else { const last = arr[arr.length - 1].order; out.push(...arr.filter((x) => x.order === last)); }
    });
    return out;
  }

  function analyse(entries, whatIf) {
    const sems = [...new Map(entries.map((e) => [e.sem, e.order])).entries()]
      .sort((a, b) => a[1] - b[1]).map((x) => x[0]);
    const rows = [];
    const semIdx = new Map(sems.map((s, i) => [s, i]));
    sems.forEach((sem, i) => {
      const semEntries = entries.filter((e) => e.sem === sem);
      const semT = tally(countable(semEntries, whatIf));
      const upTo = entries.filter((e) => semIdx.get(e.sem) <= i);
      const cumT = tally(applyRetake(countable(upTo, whatIf)));
      rows.push({ sem, semGpa: semT.gpa, semCredits: semT.credits, cgpa: cumT.gpa, cumCredits: cumT.credits });
    });
    const total = tally(applyRetake(countable(entries, whatIf)));
    return { rows, cgpa: total.gpa, credits: total.credits, qp: total.qp };
  }

  const f2 = (n) => (n == null || !Number.isFinite(n) ? "—" : n.toFixed(2));
  const clamp = (v, lo, hi, dflt) => { const n = Number(v); return Number.isFinite(n) ? Math.min(Math.max(n, lo), hi) : dflt; };

  // ---------- UI ----------
  let root, body, data;

  function mount() {
    if (document.getElementById("gpa-ext")) return;
    const host = document.querySelector(".inner_content") || data.cards[0].parentElement;
    root = h("div", { id: "gpa-ext" });
    host.insertBefore(root, host.firstChild);
    render();
  }

  function render() {
    root.textContent = "";
    const tabBtn = (id, label) =>
      h("button", { class: "g-tab" + (state.tab === id ? " on" : ""), onclick: () => { state.tab = id; saveState(); render(); } }, label);
    root.append(
      h("div", { class: "g-head" },
        h("span", { class: "g-title" }, "GPA Tools (Unofficial)"),
        tabBtn("whatif", "What-If GPA / CGPA"),
        tabBtn("perf", "Performance"),
        h("button", { class: "g-tab", onclick: () => { state.collapsed = !state.collapsed; saveState(); render(); } }, state.collapsed ? "Show" : "Hide")
      )
    );
    if (state.collapsed) return;
    body = h("div", { class: "g-body" });
    root.append(body);
    if (state.tab === "whatif") renderWhatIf(); else renderPerf();
    body.append(h("p", { class: "g-note g-disclaimer" },
      "Unofficial, student-made tool. Not affiliated with or endorsed by East Delta University or Orbund. " +
      "Results are estimates only; your official transcript is the only authoritative record."));
  }

  function gradeSelect(e, current, onchange) {
    const real = e.grade;
    const sel = h("select", { onchange: (ev) => onchange(ev.target.value) });
    const realKnown = pts(real) != null;
    if (!e.extra && !realKnown) sel.append(h("option", { value: "" }, `${real || "—"} (not counted)`));
    if (e.extra) sel.append(h("option", { value: "" }, "— grade —"));
    GRADES.forEach((g) => {
      const label = CFG.ranges && CFG.ranges[g] ? `${g}  (${SCALE[g].toFixed(2)})` : g;
      const o = h("option", { value: g }, label);
      if (g === current) o.selected = true;
      sel.append(o);
    });
    if (!current || pts(current) == null) sel.selectedIndex = 0;
    return sel;
  }

  function renderWhatIf() {
    const entries = allEntries(data.entries);
    const real = analyse(data.entries, false);
    const wi = analyse(entries, true);
    const diff = wi.cgpa != null && real.cgpa != null ? wi.cgpa - real.cgpa : null;

    body.append(
      h("div", { class: "g-stats" },
        stat("CGPA (actual grades)", f2(real.cgpa), `${real.credits} cr counted`),
        stat("CGPA (what-if)", f2(wi.cgpa), `${wi.credits} cr counted`),
        stat("Change", diff == null ? "—" : (diff >= 0 ? "+" : "") + diff.toFixed(2), "", diff == null ? "" : diff >= 0 ? "g-up" : "g-down"),
        stat("Portal shows", data.portalCgpa || "—", "official CGPA")
      )
    );

    const bulk = h("select", {});
    GRADES.forEach((g) => bulk.append(h("option", { value: g }, g)));
    body.append(
      h("div", { class: "g-row" },
        h("span", {}, "Set every in-progress (IP) course to"),
        bulk,
        h("button", { class: "g-btn", onclick: () => {
          if (!hasOwn(SCALE, bulk.value)) return;
          data.entries.forEach((e) => { if (e.grade === "" || /^IP$/i.test(e.grade)) state.over[e.key] = bulk.value; });
          saveState(); render();
        } }, "Apply"),
        h("button", { class: "g-btn", onclick: () => { state.over = {}; state.extra = []; state.off = {}; saveState(); render(); } }, "Reset everything")
      )
    );

    body.append(
      h("div", { class: "g-row" },
        h("label", {}, h("input", { type: "checkbox", checked: state.remember, onchange: (ev) => { state.remember = ev.target.checked; saveState(); render(); } }),
          " Remember my what-if choices on this computer (off = forgotten when you leave the page; leave off on shared computers)")
      )
    );

    const sems = [...new Map(entries.map((e) => [e.sem, e.order])).entries()].sort((a, b) => a[1] - b[1]).map((x) => x[0]);
    sems.forEach((sem) => {
      const r = wi.rows.find((x) => x.sem === sem);
      body.append(h("h4", {}, `${sem}  —  GPA ${f2(r.semGpa)}  ·  CGPA ${f2(r.cgpa)}`));
      const tbody = h("tbody");
      entries.filter((e) => e.sem === sem).forEach((e) => {
        const g = effGrade(e, true);
        const changed = !e.extra && hasOwn(state.over, e.key) && state.over[e.key] !== e.grade;
        const off = isOff(e);
        const tr = h("tr", { class: (changed ? "changed " : "") + (off ? "off" : "") },
          h("td", {}, e.shown || e.code),
          h("td", {}, e.title),
          h("td", { class: "n" }, e.credits),
          h("td", {}, gradeSelect(e, g, (v) => {
            if (e.extra) { const x = state.extra.find((q) => q.id === e.key); if (x && hasOwn(SCALE, v)) x.grade = v; }
            else if (v === "") delete state.over[e.key];
            else if (hasOwn(SCALE, v)) state.over[e.key] = v;
            saveState(); render();
          })),
          h("td", { class: "n" }, pts(g) != null ? pts(g).toFixed(2) : "—"),
          h("td", {}, h("input", { type: "checkbox", checked: !off, title: "Count in GPA", onchange: (ev) => { state.off[e.key] = !ev.target.checked; saveState(); render(); } })),
          h("td", {}, e.extra
            ? h("button", { class: "g-x", title: "Remove", onclick: () => { state.extra = state.extra.filter((x) => x.id !== e.key); saveState(); render(); } }, "×")
            : changed ? h("button", { class: "g-btn", onclick: () => { delete state.over[e.key]; saveState(); render(); } }, `undo (${e.grade})`) : "")
        );
        tbody.append(tr);
      });
      body.append(h("table", {},
        h("thead", {}, h("tr", {}, h("th", {}, "Course"), h("th", {}, "Title"), h("th", { class: "n" }, "Cr"), h("th", {}, "Grade"), h("th", { class: "n" }, "Pts"), h("th", {}, "Count"), h("th", {}, ""))),
        tbody));
    });

    const semIn = h("input", { type: "text", value: "Planned", size: 14, maxlength: 40 });
    const codeIn = h("input", { type: "text", placeholder: "Code", size: 8, maxlength: 20 });
    const crIn = h("input", { type: "number", value: 3, step: 0.5, min: 0, max: 30 });
    const grSel = h("select", {}); GRADES.forEach((g) => grSel.append(h("option", { value: g }, g)));
    body.append(
      h("h4", {}, "Add a hypothetical course (future semester / retake)"),
      h("div", { class: "g-row" }, semIn, codeIn, crIn, grSel,
        h("button", { class: "g-btn", onclick: () => {
          if (!hasOwn(SCALE, grSel.value) || state.extra.length >= MAX_EXTRA) return;
          state.extra.push({
            id: newId(), sem: semIn.value.trim().slice(0, 40) || "Planned", code: codeIn.value.trim().slice(0, 20),
            title: "Hypothetical course", credits: clamp(crIn.value, 0, 30, 0), grade: grSel.value
          });
          saveState(); render();
        } }, "Add")),
      h("div", { class: "g-note" }, `Retake rule: ${CFG.retakePolicy}. Grades not in the scale (e.g. IP, W) are ignored. What-if changes are stored only in this browser; the portal is never modified and nothing is sent anywhere.`)
    );
  }

  function stat(label, value, sub, cls) {
    return h("div", { class: "g-stat" }, h("div", { class: "l" }, label), h("div", { class: "v " + (cls || "") }, value), sub ? h("div", { class: "g-note" }, sub) : null);
  }

  // ---------- performance tab ----------
  function renderPerf() {
    body.append(
      h("div", { class: "g-row" },
        h("label", {}, h("input", { type: "checkbox", checked: state.useWhatIf, onchange: (e) => { state.useWhatIf = e.target.checked; saveState(); render(); } }), " Include my what-if grades")
      )
    );
    const entries = allEntries(data.entries);
    const A = analyse(entries, state.useWhatIf);
    const graded = A.rows.filter((r) => r.semGpa != null);
    if (!graded.length) {
      body.append(h("p", { class: "g-warn" }, "No graded courses yet. Go to the What-If tab and set projected grades (or tick “Include my what-if grades”) to see a projection here."));
      return;
    }

    body.append(h("h4", {}, "Semester GPA and CGPA"), chart(graded),
      h("div", { class: "g-legend" },
        h("span", {}, h("span", { class: "sw sw-green" }), "Semester GPA"),
        h("span", {}, h("span", { class: "sw sw-blue" }), "CGPA")));

    const tb = h("tbody");
    A.rows.forEach((r, i) => {
      const prev = A.rows.slice(0, i).reverse().find((x) => x.semGpa != null);
      const d0 = r.semGpa != null && prev ? r.semGpa - prev.semGpa : null;
      const d = d0 != null && Math.abs(d0) < 0.005 ? 0 : d0; // avoid a red "-0.00" from float rounding
      tb.append(h("tr", {},
        h("td", {}, r.sem), h("td", { class: "n" }, r.semCredits), h("td", { class: "n" }, f2(r.semGpa)),
        h("td", { class: "n " + (d == null ? "" : d >= 0 ? "g-up" : "g-down") }, d == null ? "—" : (d >= 0 ? "▲ +" : "▼ ") + d.toFixed(2)),
        h("td", { class: "n" }, f2(r.cgpa)), h("td", { class: "n" }, r.cumCredits)));
    });
    body.append(h("h4", {}, "By semester"),
      h("table", {}, h("thead", {}, h("tr", {}, h("th", {}, "Semester"), h("th", { class: "n" }, "Credits"), h("th", { class: "n" }, "GPA"), h("th", { class: "n" }, "vs previous"), h("th", { class: "n" }, "CGPA"), h("th", { class: "n" }, "Cum. credits"))), tb));

    const counted = countable(entries, state.useWhatIf).sort((a, b) => a.order - b.order || a.code.localeCompare(b.code));
    const ctb = h("tbody");
    counted.forEach((c) => {
      const semRow = A.rows.find((r) => r.sem === c.sem);
      const rel0 = semRow && semRow.semGpa != null ? c.p - semRow.semGpa : null;
      const rel = rel0 != null && Math.abs(rel0) < 0.005 ? 0 : rel0;
      const bar = h("span", { class: "g-bar" });
      bar.style.width = Math.round(clamp(c.p / CFG.maxPoints, 0, 1, 0) * 120) + "px"; // CSSOM, not an inline style attribute
      ctb.append(h("tr", {},
        h("td", {}, c.sem), h("td", {}, c.shown || c.code), h("td", {}, c.title), h("td", { class: "n" }, c.credits),
        h("td", {}, c.g), h("td", { class: "n" }, c.p.toFixed(2)),
        h("td", {}, bar),
        h("td", { class: "n " + (rel == null ? "" : rel >= 0 ? "g-up" : "g-down") }, rel == null ? "—" : (rel >= 0 ? "+" : "") + rel.toFixed(2))));
    });
    body.append(h("h4", {}, "Course history"),
      h("table", {}, h("thead", {}, h("tr", {}, h("th", {}, "Semester"), h("th", {}, "Code"), h("th", {}, "Title"), h("th", { class: "n" }, "Cr"), h("th", {}, "Grade"), h("th", { class: "n" }, "Pts"), h("th", {}, ""), h("th", { class: "n" }, "vs sem. GPA"))), ctb));

    const ins = h("ul", { class: "g-ins" });
    const best = counted.reduce((m, x) => (!m || x.p > m.p ? x : m), null);
    const worst = counted.reduce((m, x) => (!m || x.p < m.p ? x : m), null);
    if (best) ins.append(h("li", {}, `Best course: ${best.shown || best.code} ${best.title} (${best.g})`));
    if (worst && worst !== best) ins.append(h("li", {}, `Weakest course: ${worst.shown || worst.code} ${worst.title} (${worst.g})`));
    if (graded.length > 1) {
      const last = graded[graded.length - 1], before = graded[graded.length - 2];
      const d = last.semGpa - before.semGpa;
      ins.append(h("li", {}, `${last.sem} GPA is ${Math.abs(d).toFixed(2)} ${d >= 0 ? "higher" : "lower"} than ${before.sem}.`));
    }
    body.append(h("h4", {}, "Highlights"), ins);

    const tgt = h("input", { type: "number", step: 0.01, min: 0, max: 4, value: 3.5 });
    const rem = h("input", { type: "number", step: 1, min: 1, max: 400, value: 30 });
    const out = h("div", { class: "g-note" });
    const calc = () => {
      const T = clamp(tgt.value, 0, CFG.maxPoints, 0), R = clamp(rem.value, 0, 400, 0);
      if (!R) { out.textContent = ""; return; }
      const need = (T * (A.credits + R) - A.qp) / R;
      out.textContent = need > CFG.maxPoints + 1e-9
        ? `Not reachable: you'd need an average of ${need.toFixed(2)} (above the ${CFG.maxPoints.toFixed(2)} maximum).`
        : need <= 0 ? "Already guaranteed, even with straight zeros." : `You need an average GPA of ${need.toFixed(2)} over the next ${R} credits.`;
    };
    tgt.addEventListener("input", calc); rem.addEventListener("input", calc); calc();
    body.append(h("h4", {}, "Target planner"),
      h("div", { class: "g-row" }, "Target CGPA", tgt, "over the next", rem, "credits"), out);
  }

  function chart(rows) {
    const W = 820, H = 320, L = 56, R = 30, T = 44, B = 48, M = CFG.maxPoints;
    const P = 56; // inner padding so first/last labels never collide with the axis or get clipped
    const x = (i) => L + P + (rows.length === 1 ? (W - L - R - 2 * P) / 2 : (i * (W - L - R - 2 * P)) / (rows.length - 1));
    const y = (v) => T + (1 - v / M) * (H - T - B);
    const NS = "http://www.w3.org/2000/svg";
    const s = (tag, a, txt) => { const e = document.createElementNS(NS, tag); for (const k in a) e.setAttribute(k, String(a[k])); if (txt != null) e.textContent = txt; return e; };
    const GREEN = "#2e7d32", BLUE = "#1259a8";
    const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, class: "g-chart", role: "img", "aria-label": "Semester GPA and CGPA chart" });
    for (let v = 0; v <= M + 1e-9; v += 1) {
      svg.append(s("line", { x1: L, x2: W - R, y1: y(v), y2: y(v), stroke: "#dfe3e8" }));
      svg.append(s("text", { x: L - 10, y: y(v) + 5, "text-anchor": "end", "font-size": 14, fill: "#3b4553" }, v.toFixed(1)));
    }
    // `above(r)`: the higher of the two values at a semester labels above its point, the lower one below,
    // so the two labels can never land on top of each other.
    const line = (key, color, dash, above) => {
      const pts_ = rows.filter((r) => Number.isFinite(r[key]));
      if (rows.length > 1 && pts_.length === rows.length) svg.append(s("polyline", { points: rows.map((r, i) => `${x(i)},${y(r[key])}`).join(" "), fill: "none", stroke: color, "stroke-width": 3, "stroke-dasharray": dash || "none" }));
      rows.forEach((r, i) => {
        if (!Number.isFinite(r[key])) return;
        svg.append(s("circle", { cx: x(i), cy: y(r[key]), r: 5.5, fill: color, stroke: "#fff", "stroke-width": 2 }));
        svg.append(s("text", { x: x(i), y: y(r[key]) + (above(r) ? -14 : 24), "text-anchor": "middle", "font-size": 14, "font-weight": 700, fill: color }, r[key].toFixed(2)));
      });
    };
    line("cgpa", BLUE, "7 5", (r) => r.cgpa > r.semGpa);
    line("semGpa", GREEN, "", (r) => r.semGpa >= r.cgpa);
    rows.forEach((r, i) => svg.append(s("text", { x: x(i), y: H - 14, "text-anchor": "middle", "font-size": 14, fill: "#1d2430" }, r.sem)));
    return svg;
  }

  // ---------- boot ----------
  async function init() {
    if (loaded) return true;
    const parsed = parseTranscript();
    if (!parsed) return false;
    loaded = true;
    data = parsed;
    await loadState();
    mount();
    return true;
  }

  init().then((ok) => {
    if (ok) return;
    // The portal injects pages with JS, so wait for the transcript to appear (throttled).
    let pending = false;
    const mo = new MutationObserver(() => {
      if (pending || loaded) return;
      pending = true;
      setTimeout(() => {
        pending = false;
        if (!loaded && findCards().length) { mo.disconnect(); init(); }
      }, 200);
    });
    mo.observe(document.documentElement, { childList: true, subtree: true });
  });
})();

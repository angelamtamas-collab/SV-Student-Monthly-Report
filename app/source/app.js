import * as pdfjsLib from "./lib/pdf.min.js";
import * as core from "./mpr-core.js";

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL("./lib/pdf.worker.min.js", import.meta.url).href;
const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "text") n.textContent = v; else if (k === "class") n.className = v;
    else if (k.startsWith("on")) n.addEventListener(k.slice(2), v); else if (v !== false && v != null) n.setAttribute(k, v === true ? "" : v);
  }
  for (const c of kids.flat()) if (c != null) n.append(c);
  return n;
};
const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
const state = { sky: null, tracking: new Map(), trackingBytes: null, mprs: new Map(), students: [], flags: [], built: null, template: null, previous: new Map() };
let downloads = null, dirty = false;

// ---------- Step 1 ----------
{
  const now = new Date(), sel = $("month");
  for (let k = -2; k <= 1; k++) {
    const d = new Date(now.getFullYear(), now.getMonth() + k, 1), v = `${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
    sel.append(el("option", { value: v, text: v, selected: k === 0 }));
  }
  const today = new Date(now.getTime() - now.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
  $("evaldate").value = today;
  if (!$("planend").value) $("planend").value = "2027-06-15";
  if (!$("reason").value) $("reason").value = core.DEFAULT_REASON;
  try { const saved = JSON.parse(localStorage.getItem("svreport-teacher") || "{}"); if (saved.name) $("tname").value = saved.name; if (saved.last) $("tlast").value = saved.last; } catch (e) {}
  for (const id of ["tname", "tlast", "month"]) $(id).addEventListener("input", step1);
  $("month").addEventListener("input", () => { $("semester").value = String(core.semesterFor($("month").value)); semesterChanged(); });
  $("semester").addEventListener("change", semesterChanged);
  $("semester").value = String(core.semesterFor($("month").value));
  $("tname").addEventListener("change", () => { for (const st of state.students) { for (const r of st.courses) if (!r.teacherEdited) r.teacher = $("tname").value.trim(); st.rerender && st.rerender(); } });
  $("reason").addEventListener("change", () => { for (const st of state.students) if (!st.reasonEdited) { st.reason = $("reason").value.trim() || core.DEFAULT_REASON; st.rerender && st.rerender(); } });
  step1();
}
// Last name for the folder: the box, or the last word of "Your name".
function lastName() { return $("tlast").value.trim() || ($("tname").value.trim().split(/\s+/).pop() || "").replace(/[^A-Za-z'\-]/g, ""); }
function step1() {
  const last = lastName();
  try { localStorage.setItem("svreport-teacher", JSON.stringify({ name: $("tname").value.trim(), last })); } catch (e) {}
  $("folderPreview").textContent = last ? `Your folder will be named "${folderName()}", with one folder per student holding "Student Name Updated WSLP ${$("month").value}.pdf" (or "... Updated WSLP and Intervention Plan 1 ...").` : "Enter your last name to continue.";
  const ok = !!last;
  mark(1, ok); enable("s2", true); enable("s3", true);   // the uploads always work; the name is only needed to name the folder
  refreshBuild();
}
function semNow() { return Number($("semester").value) || 1; }
// Switching to Semester 2 brings forward each student's Semester 1 courses from the imported WSLPs.
function semesterChanged() {
  if (!state.students.length) return;
  for (const st of state.students) { st.semNow = semNow(); core.applyPrevious(st, core.findByName(state.previous, st.name), semNow()); }
  renderReview();
}
function monthName() { return $("month").value.split(" ")[0]; }
function folderName() { return `WSLP DV ${lastName() || "Teacher"} ${$("month").value}`; }
// Intervention plan goals run to the 27th of the next month.
function nextMonthText() { const i = MONTHS.indexOf(monthName()); return `${MONTHS[(i + 1) % 12]} 27`; }
const schoolYear = () => { const b = Number($("planend").value.slice(0, 4)); return b ? `${b - 1}-${String(b).slice(2)}` : ""; };
const usDate = id => { const v = $(id).value; if (!v) return ""; const [y, m, d] = v.split("-"); return `${m}/${d}/${y}`; };
function enable(id, on) { $(id).setAttribute("aria-disabled", on ? "false" : "true"); }
function mark(n, done) {
  const sec = $("s" + n), r = $("r" + n);
  sec.classList.toggle("done", done); r.classList.toggle("done", done);
  const firstOpen = [1, 2, 3, 4, 5].find(i => !$("s" + i).classList.contains("done"));
  for (let i = 1; i <= 5; i++) $("r" + i).classList.toggle("now", i === firstOpen);
}

// ---------- Uploads ----------
function status(id, msg, kind) { const s = $(id); s.textContent = msg; s.className = "status" + (kind ? " " + kind : ""); }
// A file that remembers its folder path (so "Last, First/KE WSLP.docx" keeps the student's folder name).
const withPath = (file, path) => ({ name: path || file.webkitRelativePath || file.name, type: file.type, arrayBuffer: () => file.arrayBuffer() });
// Everything inside dropped folders (any depth).
async function droppedFiles(dt) {
  const items = [...(dt.items || [])].map(i => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean);
  if (!items.length) return [...dt.files].map(f => withPath(f));
  const out = [];
  const walk = async (entry, path) => {
    if (entry.isFile) { const f = await new Promise((res, rej) => entry.file(res, rej)); out.push(withPath(f, path + entry.name)); return; }
    if (entry.isDirectory) {
      const reader = entry.createReader(); let batch;
      do { batch = await new Promise((res, rej) => reader.readEntries(res, rej)); for (const e of batch) await walk(e, path + entry.name + "/"); } while (batch.length);
    }
  };
  for (const e of items) await walk(e, "");
  return out;
}
const wireManyWith = (statId, folderId) => (dropId, pickId, fileId, handler) => wireMany(dropId, pickId, fileId, handler, statId, folderId);
function wireMany(dropId, pickId, fileId, handler, statId, folderId) {
  const drop = $(dropId), input = $(fileId);
  const run = async files => {
    try { if (!files.length) throw new Error("No files were received. Try the Choose button, or drop the .zip itself."); await handler(files); }
    catch (e) { if (statId) status(statId, "Couldn't read those files: " + (e && e.message ? e.message : e) + " Try the .zip, the PDFs themselves, or the Choose folder button.", "bad"); }
  };
  $(pickId).addEventListener("click", () => input.click());
  input.addEventListener("change", async () => { await run([...input.files].map(f => withPath(f))); input.value = ""; });
  if (folderId && $(folderId)) {
    const fin = $(folderId + "In");
    $(folderId).addEventListener("click", () => fin.click());
    fin.addEventListener("change", async () => { await run([...fin.files].map(f => withPath(f))); fin.value = ""; });
  }
  drop.addEventListener("dragover", e => { e.preventDefault(); drop.classList.add("over"); });
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  drop.addEventListener("drop", async e => { e.preventDefault(); drop.classList.remove("over"); let files = []; try { files = await droppedFiles(e.dataTransfer); } catch (err) { files = [...e.dataTransfer.files].map(f => withPath(f)); } await run(files); });
}
// Every file of the given kinds inside the chosen files (a .zip folder is opened).
async function eachFile(files, fn, exts = /\.pdf$/i) {
  for (const f of files) {
    const bytes = new Uint8Array(await f.arrayBuffer());
    if (/\.zip$/i.test(f.name)) {
      const z = await JSZip.loadAsync(bytes);
      for (const e of Object.values(z.files)) if (!e.dir && exts.test(e.name) && !/(^|\/)(__MACOSX|\._)/.test(e.name)) await fn(e.name, await e.async("uint8array"));
    } else if (exts.test(f.name) || (f.type === "application/pdf" && exts.test(".pdf"))) await fn(f.name, bytes);
    else if (!/\.(ds_store|ini)$/i.test(f.name) && !/(^|\/)\./.test(f.name)) { /* other file types are ignored */ }
  }
}
const eachPdf = (files, fn) => eachFile(files, fn);

// Step 2: the month's MPRs
wireManyWith("statMpr", "folderMpr")("dropMpr", "pickMpr", "fileMpr", async files => {
  status("statMpr", "Reading the MPRs…");
  let read = 0, other = 0, months = new Set();
  await eachPdf(files, async (name, bytes) => {
    try { const r = await core.readMpr(pdfjsLib, PDFLib, bytes); if (r) { state.mprs.set(r.name.toLowerCase(), r); months.add(r.month); read++; } else other++; } catch (e) { other++; }
  });
  if (!state.mprs.size) { mark(2, false); status("statMpr", "No Monthly Progress Reports found. Upload the MPR folder (.zip) or the MPR PDFs made by the MPR Maker.", "bad"); return; }
  const m = [...months];
  if (m.length === 1 && m[0] !== $("month").value && state.trackingBytes) { /* month changes below; re-read the sheet afterwards */ }
  if (m.length === 1 && m[0] !== $("month").value) { const sel = $("month"); if (![...sel.options].some(o => o.value === m[0])) sel.append(el("option", { value: m[0], text: m[0] })); sel.value = m[0]; $("semester").value = String(core.semesterFor(m[0])); step1(); }
  const unsat = [...state.mprs.values()].filter(r => !r.satisfactory).length;
  status("statMpr", `Read ${read} MPR(s) for ${state.mprs.size} student(s) (${m.join(", ")}). ${unsat} not making satisfactory progress.` + (other ? ` ${other} other file(s) skipped.` : ""), "ok");
  if (state.trackingBytes) state.tracking = (await core.readTrackingXlsx(JSZip, state.trackingBytes, $("month").value)) || new Map();
  mark(2, true); combine();
});

// Step 3: Skyward (optional) for absence dates
wireManyWith("statSky", null)("dropSky", "pickSky", "fileSky", async files => {
  const f = files[0]; if (!f) return;
  status("statSky", "Reading " + f.name + "…");
  try {
    const pages = await core.readPdf(pdfjsLib, new Uint8Array(await f.arrayBuffer()));
    if (!core.looksLikeSkyward(pages)) throw new Error("This doesn't look like a Skyward Student Information report.");
    const sky = core.parseSkyward(pages);
    if (!sky.hasAttendance) throw new Error("No attendance section found. Turn on Attendance Totals with a date range in the Skyward report.");
    state.sky = sky;
    status("statSky", `Found attendance for ${sky.length} students.`, "ok"); mark(3, true); combine();
  } catch (e) { mark(3, false); status("statSky", e.message, "bad"); }
});

// Step 1: last month's WSLPs (optional)
wireManyWith("statPrev", "folderPrev")("dropPrev", "pickPrev", "filePrev", async files => {
  status("statPrev", "Reading…");
  let read = 0, manual = 0, fromFile = [], skipped = [], sheet = "";
  await eachFile(files, async (name, bytes) => {
    try {
      if (/\.xlsx$/i.test(name)) {
        const t = await core.readTrackingXlsx(JSZip, bytes, $("month").value);
        if (t && t.size) { state.trackingBytes = bytes; state.tracking = t; sheet = name.split("/").pop(); } else skipped.push(name.split("/").pop());
        return;
      }
      const got = await core.readAnyWslp(pdfjsLib, JSZip, name, bytes);
      if (!got) { skipped.push(name.split("/").pop()); return; }
      for (const d of Array.isArray(got) ? got : [got]) {
        if ($("tname").value.trim() && core.nameKey(d.name) === core.nameKey($("tname").value)) { skipped.push(name.split("/").pop()); continue; }   // a template in the teacher's own folder
        core.mergePrevious(state.previous, d); read++; if (d.v === "manual") manual++; if (d.nameFromFile) fromFile.push(d.name);
      }
    } catch (e) { skipped.push(name.split("/").pop()); }
  }, /\.(pdf|docx|txt|xlsx)$/i);
  const withDates = [...state.previous.values()].filter(d => d.startDate).length;
  status("statPrev", `Read ${read} earlier WSLP(s) for ${state.previous.size} student(s)` + (manual ? ` (${manual} hand-made)` : "") + `; ${withDates} have start dates.` +
    (fromFile.length ? ` No student name inside ${fromFile.length} file(s), so the file name was used: ${fromFile.join(", ")}.` : "") +
    (sheet ? ` Tracking sheet "${sheet}": earlier Satisfactory/Unsatisfactory months for ${state.tracking.size} student(s).` : "") +
    (skipped.length ? ` Not read: ${skipped.length} file(s) (blank templates, MPRs, letters).` : "") + (state.students.length ? "" : " They are applied when you add the MPRs."), read || sheet ? "ok" : "bad");
  if (state.students.length) combine();
});

// ---------- Step 4: review ----------
function combine() {
  if (!state.mprs.size) return;
  const month = $("month").value, prevSt = new Map(state.students.map(s => [s.key, s]));
  const students = [];
  for (const rec of state.mprs.values()) {
    let prev = core.findByName(state.previous, rec.name);
    const trk = core.findByName(state.tracking, rec.name);
    // The tracking sheet supplies last month's Satisfactory/Unsatisfactory when the earlier WSLP doesn't
    if (trk && trk.month && (!prev || prev.satisfactory === undefined)) prev = { ...(prev || { name: rec.name, courses: [] }), month: trk.month, satisfactory: trk.satisfactory, ipCount: trk.ipCount, fromSheet: trk.history.join(", ") };
    const s = core.studentFromMpr(rec, prev, state.sky, month);
    const old = prevSt.get(s.key);
    if (old) {   // re-uploading keeps everything typed so far
      for (const k of ["include", "reason", "reasonEdited", "removedText", "startDate", "meetingDate", "meetingFromSheet", "sem1", "plan", "notice", "noticeEdited", "satisfactory", "ipCount", "imported"]) s[k] = old[k];
      const oc = new Map(old.courses.map(r => [r.course, r]));
      for (const r of s.courses) { const o = oc.get(r.course); if (o) for (const k of ["keep", "code", "credit", "teacher", "teacherEdited", "hours", "added", "effective", "standards", "gradReq", "edited"]) r[k] = o[k]; }
    }
    core.prepareWslp(s, { teacher: $("tname").value.trim(), reason: $("reason").value.trim() });
    if (!old) s.include = false;
    s.semNow = semNow();
    core.applyPrevious(s, prev, semNow());
    if (prev && prev.v === "manual") s.imported = "hand-made WSLP";
    if (!s.meetingDate && trk && trk.meeting) { s.meetingDate = trk.meeting; s.meetingFromSheet = true; }
    if (prev && prev.v === "manual" && !s.grade && prev.grade) s.grade = prev.grade;
    if (!prev) s.flags.push("No earlier WSLP imported for this student: type the start date and check the CEDARS codes.");
    core.preparePlan(s);
    if (!s.satisfactory && !s.plan.text.trim() && $("autoCom").checked) { s.plan.text = core.draftPlan(s, nextMonthText()); s.plan.source = "quick draft"; }
    if (!s.noticeEdited) s.notice = core.defaultNotice(s);
    students.push(s);
  }
  students.sort((a, b) => a.last.localeCompare(b.last) || a.first.localeCompare(b.first));
  state.flags = state.sky ? [] : ["No Skyward report added: absences this month are not counted toward the limit of 3."];
  const matched = new Set(students.map(s => core.findByName(state.previous, s.name)).filter(Boolean));
  const orphans = [...state.previous.values()].filter(d => !matched.has(d)).map(d => d.name);
  if (orphans.length) state.flags.push(`Earlier WSLP(s) with no MPR this month (check the name matches the MPR): ${orphans.join(", ")}.`);
  dirty = true; state.students = students; state.built = null; $("result").hidden = true;
  enable("s4", true); enable("s5", true); renderReview(); mark(4, true); refreshBuild();
}

function renderReview() {
  $("globalFlags").replaceChildren(...state.flags.map(f => el("li", { text: f })));
  $("cards").replaceChildren(...state.students.map(card));
}

function card(st) {
  const chips = el("span", {});
  const summary = el("summary", {}, el("span", { class: "nm", text: st.name }), chips);
  const body = el("div", { class: "body" });
  const d = el("details", { class: "card" }, summary, body);
  const warnBox = el("ul", { class: "flags" });
  const refreshChips = () => {
    const wl = core.wslpWarnings(st).map(w => el("li", { text: w.replace(st.name + ": ", "") }));
    warnBox.replaceChildren(...wl); warnBox.hidden = !wl.length;
    const lim = core.limitReasons(st), warn = core.wslpWarnings(st);
    const c = [el("span", { class: "chip", text: st.grade ? "Grade " + st.grade : "No grade" })];
    if (lim.length) c.push(el("span", { class: "chip warn strong", text: "LIMIT REACHED" }));
    c.push(el("span", { class: "chip" + (st.satisfactory ? " good" : " warn"), text: st.satisfactory ? "Satisfactory" : `Intervention Plan ${st.ipCount}` }));
    c.push(el("span", { class: "chip" + ((st.absences || []).length >= 2 ? " warn" : ""), text: `${(st.absences || []).length} of 3 absences` }));
    c.push(st.startDate ? el("span", { class: "chip", text: "Start " + st.startDate }) : el("span", { class: "chip warn", text: "No start date" }));
    if (st.include) c.push(el("span", { class: "chip good", text: "WSLP revised" }));
    if (warn.length) c.push(el("span", { class: "chip warn", text: warn.length + " to fix" }));
    chips.replaceChildren(...c);
  };
  const build = () => {
    body.replaceChildren();
    if (st.flags.length) body.append(el("ul", { class: "flags" }, st.flags.map(f => el("li", { text: f }))));
    const lim = core.limitReasons(st);
    if (lim.length) body.append(el("ul", { class: "flags limit" }, el("li", { text: "Limit reached: " + lim.join("; ") + ". A notice page is added to the front of this student's PDF." })));

    // ===== 1. From the MPR =====
    body.append(el("h3", { class: "sechead", text: "1. From this month's MPR" }));
    body.append(el("div", { class: "scroll" }, el("table", { class: "courses" },
      el("thead", {}, el("tr", {}, ["Course", "Actual grade", "Grade", "Passing", "Complete", "Goal", "On target"].map(h => el("th", { text: h })))),
      el("tbody", {}, st.courses.map(r => el("tr", {}, el("td", { text: r.course }), el("td", { text: r.started ? r.actual.toFixed(1) + "%" : "—" }), el("td", { text: r.letter }),
        el("td", { text: r.started ? (r.gradeOk ? "Yes" : "No") : "—" }), el("td", { text: r.percent + "%" }), el("td", { text: r.goalLabel.replace("Goal: ", "") }), el("td", { text: r.completeOk ? "Yes" : "No" })))))));
    const prevTxt = st.before ? `Last month (${st.before.month}): ${st.before.satisfactory ? "Satisfactory" : "Intervention Plan " + st.before.ipCount}.` : "No earlier month imported (add last month's WSLPs or your tracking sheet in step 1).";
    body.append(el("div", { class: "two" },
      el("div", { class: "checks" }, el("label", { class: "f", text: "Satisfactory monthly progress (from the MPR)" }),
        ...[["Yes", true], ["No (Intervention Plan)", false]].map(([t, v]) => el("label", {}, el("input", { type: "radio", name: "sat-" + st.key, checked: st.satisfactory === v, onchange: () => {
          st.satisfactory = v; const ref = st.before; st.ipCount = v ? 0 : (ref && !ref.satisfactory ? ref.ipCount + 1 : 1);
          core.preparePlan(st); if (!v && !st.plan.text.trim()) { st.plan.text = core.draftPlan(st, nextMonthText()); st.plan.source = "quick draft"; }
          if (!st.noticeEdited) st.notice = core.defaultNotice(st); build(); refreshChips(); } }), el("span", { text: t }))),
        el("p", { class: "mini", text: prevTxt + " A satisfactory month starts the intervention count over." })),
      el("div", {}, el("label", { class: "f", text: "Seaview absences this school year (limit 3)" }),
        el("input", { type: "text", class: "absin", value: (st.absences || []).join(", "), placeholder: "e.g. 10/02/2026, 11/16/2026", "aria-label": "Seaview absence dates this school year",
          onchange: e => { st.absences = [...new Set(e.target.value.split(/[,;\s]+/).map(x => x.trim()).filter(Boolean))]; if (!st.noticeEdited) st.notice = core.defaultNotice(st); build(); refreshChips(); } }),
        el("p", { class: "mini", text: (state.sky ? "Earlier months come from last month's WSLP; this month's dates come from the Skyward report." : "Add the Skyward report in step 3 to count this month's absences.") + " Type any earlier absence dates here (hand-made WSLPs don't record them), separated by commas." }))));

    // ===== Notice (limit reached) =====
    if (lim.length) {
      const nt = el("textarea", { id: "nt-" + st.key, oninput: e => { st.notice = e.target.value; st.noticeEdited = true; } }); nt.value = st.notice;
      body.append(el("div", { class: "plan" }, el("h3", { class: "sechead", text: "Notice: limit reached" }), el("label", { class: "f", for: "nt-" + st.key, text: "Notice wording (edit as needed)" }), nt));
    }

    // ===== 2. Intervention Plan =====
    if (!st.satisfactory) {
      const p = st.plan;
      const tin = (key, label, type) => el("div", {}, el("label", { class: "f", for: `${key}-${st.key}`, text: label }),
        el("input", { type, id: `${key}-${st.key}`, value: type === "date" ? isoDate(p[key]) : p[key], oninput: e => { p[key] = type === "date" ? usFromIso(e.target.value) : e.target.value; } }));
      const course = el("textarea", { class: "short", id: "cs-" + st.key, oninput: e => { p.course = e.target.value; p.courseSource = "edited"; } }); course.value = p.course;
      const goals = el("textarea", { id: "g-" + st.key, placeholder: "Goals for the month", oninput: e => { p.text = e.target.value; p.source = "edited"; refreshChips(); } }); goals.value = p.text;
      const num = el("input", { type: "number", min: "1", max: "9", class: "hoursin", value: st.ipCount, "aria-label": "Intervention plan number", onchange: e => { const v = parseInt(e.target.value); if (v >= 1) { st.ipCount = v; if (!st.noticeEdited) st.notice = core.defaultNotice(st); build(); refreshChips(); } } });
      body.append(el("div", { class: "plan" },
        el("h3", { class: "sechead", text: `2. Intervention Plan ${st.ipCount}` }),
        el("p", { class: "mini", text: "Numbered by consecutive unsatisfactory MPRs (1, 2, 3); a satisfactory month starts over. Put the plan in place within five school days (WAC 392-550-025(4))." }),
        el("div", { class: "grid" }, el("div", {}, el("label", { class: "f", text: "Plan number" }), num), tin("date", "Date", "date"), tin("time", "Time of meeting", "time")),
        el("label", { class: "f", text: "Strategies (choose at least one)" }),
        el("div", { class: "checks" }, core.STRATEGIES.map(([k, t]) => el("label", {}, el("input", { type: "checkbox", checked: p.strategies.has(k), onchange: e => {
          e.target.checked ? p.strategies.add(k) : p.strategies.delete(k);
          if (p.source === "quick draft") { p.text = core.draftPlan(st, nextMonthText()); goals.value = p.text; } refreshChips(); } }), el("span", { text: t })))),
        el("label", { class: "f", for: "cs-" + st.key, text: "Course of study" }), course,
        el("label", { class: "f", for: "g-" + st.key, text: "Goal(s) for the month" }), goals,
        el("div", { class: "toolbar" }, el("button", { type: "button", class: "ghost", onclick: () => { p.text = core.draftPlan(st, nextMonthText()); p.source = "quick draft"; goals.value = p.text; refreshChips(); } }, "Draft goals"))));
    }

    // ===== 3. WSLP =====
    body.append(el("h3", { class: "sechead", text: (st.satisfactory ? "2" : "3") + ". Written Student Learning Plan (WSLP)" }));
    body.append(el("div", { class: "startrow" }, el("label", { class: "f", for: "sd-" + st.key, text: "Student's WSLP start date (enrollment date)" }),
      el("input", { type: "date", id: "sd-" + st.key, class: "datein", value: isoDate(st.startDate), onchange: e => { st.startDate = usFromIso(e.target.value); refreshChips(); } }),
      el("p", { class: "mini", text: `Rolling enrollment: carried over exactly as written on the WSLP${st.startDate ? ` ("${st.startDate}")` : ""}; the app never changes it.` })));
    body.append(el("div", { class: "startrow" }, el("label", { class: "f", for: "md-" + st.key, text: "WSLP meeting date (carried over as written)" }),
      el("input", { type: "text", id: "md-" + st.key, class: "datein", value: st.meetingDate, placeholder: "e.g. 9/2/26", oninput: e => { st.meetingDate = e.target.value.trim(); st.meetingFromSheet = false; refreshChips(); } }),
      el("p", { class: "mini", text: st.meetingFromSheet ? "Taken from the \"Initial WSLP Meet\" column of your tracking sheet because the WSLP had none. Check it." : "From the earlier WSLP. Printed in the WSLP Meeting Date box." })));
    body.append(el("label", { class: "autobox", for: "inc-" + st.key }, el("input", { type: "checkbox", id: "inc-" + st.key, checked: st.include, onchange: e => { st.include = e.target.checked; build(); refreshChips(); } }),
      el("span", {}, el("strong", { text: "The WSLP changed this month" }), el("br"), el("span", { class: "mini", text: "Adds a revision record (courses added and removed, reason, signatures) before the WSLP form." }))));
    if (st.semNow === 2) {
      const s1 = st.sem1;
      const inp = (e, key, label, cls, type = "text") => el("td", {}, el("input", { type, class: cls, value: e[key] ?? "", "aria-label": "Semester 1 " + label, oninput: ev => { e[key] = type === "number" ? Number(ev.target.value) : ev.target.value; refreshChips(); } }));
      const rows1 = s1.map((e, i) => el("tr", {},
        inp(e, "course", "course", "coursein"), inp(e, "code", "CEDARS code", "codein"), inp(e, "credit", "credit", "creditin"), inp(e, "teacher", "teacher", "teacherin"),
        inp(e, "grade", "grade", "codein"), inp(e, "hours", "weekly hours", "hoursin", "number"),
        el("td", {}, el("button", { type: "button", class: "ghost small", onclick: () => { s1.splice(i, 1); build(); refreshChips(); } }, "Remove"))));
      body.append(el("h4", { class: "semhead", text: "Semester 1 courses" }),
        el("div", { class: "scroll" }, el("table", { class: "courses wslp" },
          el("thead", {}, el("tr", {}, ["Course", "CEDARS code", "Credit", "Certificated teacher", "Sem 1 grade", "Hrs/week", ""].map(h => el("th", { text: h })))),
          el("tbody", {}, rows1))),
        el("div", { class: "toolbar" }, el("button", { type: "button", class: "ghost", onclick: () => { s1.push({ course: "", code: "", credit: "0.5", teacher: $("tname").value.trim(), hours: 5, standards: true, gradReq: true, grade: "" }); build(); } }, "Add a Semester 1 course")),
        el("h4", { class: "semhead", text: "Semester 2 courses (from the MPR)" }));
    }
    const field = (r, key, label, cls, type = "text", onEdit) => el("td", {}, el("input", { type, class: cls, value: r[key] ?? "", "aria-label": label + " for " + r.course, oninput: e => { r[key] = e.target.value; r.edited = true; onEdit && onEdit(); refreshChips(); } }));
    const tick = (r, key, label, after) => el("td", {}, el("input", { type: "checkbox", checked: !!r[key], "aria-label": label + " for " + r.course, onchange: e => { r[key] = e.target.checked; after ? after() : refreshChips(); } }));
    const head = ["On WSLP", "Course", "CEDARS code", "Credit", "Certificated teacher", "Hrs/week", ...(st.include ? ["Added now", "Start date"] : []), "WA standards", "Grad req."];
    const rows = st.courses.map(r => el("tr", { class: r.keep ? "" : "removed" },
      tick(r, "keep", "Keep on the WSLP", () => { r.droppedBefore = false; build(); refreshChips(); }),
      el("td", { text: r.course }),
      field(r, "code", "CEDARS code", "codein"), field(r, "credit", "Credit", "creditin"),
      field(r, "teacher", "Certificated teacher", "teacherin", "text", () => { r.teacherEdited = true; }),
      field(r, "hours", "Estimated weekly hours", "hoursin", "number"),
      ...(st.include ? [tick(r, "added", "Added in this revision", () => build()),
        el("td", {}, r.added ? el("input", { type: "date", class: "datein", value: isoDate(r.effective), "aria-label": "Start date for " + r.course,
          onchange: e => { r.effective = usFromIso(e.target.value); refreshChips(); } }) : el("span", { class: "mini", text: "—" }))] : []),
      tick(r, "standards", "Meets Washington learning standards"), tick(r, "gradReq", "Meets district graduation requirements")));
    body.append(el("div", { class: "scroll" }, el("table", { class: "courses wslp" }, el("thead", {}, el("tr", {}, head.map(h => el("th", { text: h })))), el("tbody", {}, rows))), warnBox);
    if (st.include) {
      const removed = el("textarea", { class: "short", id: "rm-" + st.key, placeholder: "Other courses removed from the plan, one per line", oninput: e => { st.removedText = e.target.value; refreshChips(); } });
      removed.value = st.removedText;
      const reason = el("textarea", { class: "short", id: "rs-" + st.key, oninput: e => { st.reason = e.target.value; st.reasonEdited = true; } });
      reason.value = st.reason;
      body.append(el("label", { class: "f", for: "rs-" + st.key, text: "Reason for this WSLP revision" }), reason, el("label", { class: "f", for: "rm-" + st.key, text: "Other removed courses" }), removed);
    }
    body.append(el("div", { class: "toolbar" }, el("button", { type: "button", class: "ghost", onclick: () => previewOne(st) }, "Preview this student's PDF")));
  };
  st.rerender = () => { if (d.open) build(); refreshChips(); };
  d.addEventListener("toggle", () => { if (d.open && !body.childElementCount) build(); });
  refreshChips();
  return d;
}
const isoDate = us => { const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec((us || "").trim()); return m ? `${m[3].length === 2 ? "20" + m[3] : m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}` : ""; };
const usFromIso = v => { if (!v) return ""; const [y, m, d] = v.split("-"); return `${m}/${d}/${y}`; };
$("autoCom").addEventListener("change", e => {
  const on = e.target.checked;
  for (const st of state.students) {
    if (on && !st.satisfactory && !st.plan.text.trim()) { st.plan.text = core.draftPlan(st, nextMonthText()); st.plan.source = "quick draft"; }
    else if (!on && st.plan.source === "quick draft") { st.plan.text = ""; st.plan.source = "not written"; }
    st.rerender && st.rerender();
  }
});

// ---------- Build ----------
function refreshBuild() { $("build").disabled = !state.students.length; }
async function templateBytes() {
  if (!state.template) state.template = new Uint8Array(await (await fetch("../../templates/WSLP_26-27_Template.pdf")).arrayBuffer());
  return state.template;
}
const opts = async () => ({ month: $("month").value, label: "WSLP", revDate: usDate("evaldate"), dateTaken: usDate("evaldate"), planEnd: usDate("planend"), schoolYear: schoolYear(), fillable: true,
  semester: Number($("semester").value), fillGrades: $("fillGrades").checked, teacher: $("tname").value.trim(), templateBytes: await templateBytes() });

$("build").addEventListener("click", async () => {
  const btn = $("build"); btn.disabled = true; $("result").hidden = true;
  const o = await opts(), month = $("month").value, folder = folderName();
  const zip = new JSZip(), dir = zip.folder(folder), review = await PDFLib.PDFDocument.create();
  const all = state.students, list = all.filter(core.needsPdf), problems = [], used = new Set(); let i = 0;
  try {
    if (!list.length) status("statBuild", "No student has a revised WSLP or an Intervention Plan this month; building the summary only.");
    for (const st of list) {
      status("statBuild", `Building ${st.name} (${++i} of ${list.length})…`);
      $("bar").style.width = (100 * i / list.length) + "%";
      if (!st.satisfactory && !st.plan.strategies.size) problems.push(`${st.name}: Intervention Plan has no strategy chosen`);
      if (!st.satisfactory && !st.plan.text.trim()) problems.push(`${st.name}: Intervention Plan goals are empty`);
      problems.push(...core.wslpWarnings(st));
      const bytes = await core.buildStudentWslp(PDFLib, st, o);
      problems.push(...core.verifyWslpText(st, await core.pdfText(pdfjsLib, bytes)));
      let fname = core.wslpOnlyFileName(st, month), n = 2;
      while (used.has(fname)) fname = core.wslpOnlyFileName(st, month).replace(/\.pdf$/, ` (${n++}).pdf`);   // two students with the same name
      used.add(fname); dir.file(fname, bytes);
      const src = await PDFLib.PDFDocument.load(bytes);
      (await review.copyPages(src, src.getPageIndices())).forEach(p => review.addPage(p));
    }
    const unsat = list.filter(s => !s.satisfactory).length, lim = list.filter(s => core.limitReasons(s).length), revisedOnly = list.filter(s => s.satisfactory).length;
    const none = all.filter(s => !core.needsPdf(s)).map(s => s.name);
    dir.file(`VERIFICATION ${month}.txt`, `${list.length} PDF(s) for ${month}: ${unsat} with an Intervention Plan, ${revisedOnly} revised WSLP(s); ${lim.length} at the limit.\n` +
      (none.length ? `No changes, so no PDF (kept in the SUMMARY for next month): ${none.join(", ")}.\n` : "") + (problems.length ? problems.join("\n") : "Every course on each WSLP appears in its PDF, and every course has a CEDARS code, a teacher and weekly hours.") + (state.flags.length ? "\n\nNotes:\n" + state.flags.join("\n") : ""));
    status("statBuild", "Building the summary…");
    const summary = await core.buildWslpIpSummary(PDFLib, all, state.flags, o);
    dir.file(`SUMMARY ${month}.pdf`, summary);
    const emails = await core.buildEmailList(PDFLib, list, { ...o, label: "WSLP" });
    dir.file(`EMAIL LIST ${month}.pdf`, emails);
    state.built = { zip: await zip.generateAsync({ type: "blob" }), review: new Blob([await review.save()], { type: "application/pdf" }), summary: new Blob([summary], { type: "application/pdf" }), emails: new Blob([emails], { type: "application/pdf" }), folder };
    $("resultText").textContent = `${list.length} PDF(s) built: ${unsat} with an Intervention Plan, ${revisedOnly} revised WSLP(s)` + (lim.length ? `; ${lim.length} at the limit (${lim.map(s => s.name).join(", ")})` : "") + `. ${none.length} student(s) had no changes, so no PDF. Keep the whole folder: its SUMMARY carries every student into next month.` + (problems.length ? ` Check these first: ${problems.join("; ")}` : "");
    $("result").hidden = false; status("statBuild", "", ""); mark(5, true); $("dlNote").textContent = "";
  } catch (e) { status("statBuild", "Something went wrong while building: " + e.message, "bad"); }
  btn.disabled = false;
});
async function save(filename, blob) {
  if (!downloads) { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = filename; document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000); $("dlNote").textContent = "Downloaded " + filename + ". Check your Downloads folder."; dirty = false; return; }
  try { await downloads.save({ filename, data: blob }); $("dlNote").textContent = "Saved " + filename + "."; dirty = false; }
  catch (e) { $("dlNote").textContent = e.code === "declined" ? "Download cancelled." : e.code === "rate_limited" ? "Another download is in progress; try again in a moment." : "Couldn't download here (" + (e.code || "error") + "). Try Google Chrome on a computer."; }
}
$("dlZip").addEventListener("click", () => state.built && save(state.built.folder + ".zip", state.built.zip));
$("dlReview").addEventListener("click", () => state.built && save(state.built.folder + " - REVIEW.pdf", state.built.review));
$("dlSummary").addEventListener("click", () => state.built && save(state.built.folder + " - SUMMARY.pdf", state.built.summary));
$("dlEmails").addEventListener("click", () => state.built && save(state.built.folder + " - EMAIL LIST.pdf", state.built.emails));

// ---------- Preview ----------
async function previewOne(st) {
  const dlg = $("preview"); $("pvTitle").textContent = st.name; $("pvBody").replaceChildren(el("p", { class: "mini", text: "Drawing preview…", style: "padding:14px" }));
  dlg.showModal();
  try {
  const bytes = await core.buildStudentWslp(PDFLib, st, await opts());
  const doc = await pdfjsLib.getDocument({ data: bytes, verbosity: 0 }).promise;
  const canvases = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p), vp = page.getViewport({ scale: 1.6 });
    const c = el("canvas", { width: vp.width, height: vp.height });
    await page.render({ canvasContext: c.getContext("2d"), viewport: vp }).promise; canvases.push(c);
  }
  $("pvBody").replaceChildren(...canvases);
  } catch (e) { $("pvBody").replaceChildren(el("p", { class: "status bad", text: "Couldn't draw this preview: " + e.message, style: "padding:14px" })); }
}
$("pvClose").addEventListener("click", () => $("preview").close());

// ---------- Capabilities ----------
window.addEventListener("beforeunload", e => { if (dirty) { e.preventDefault(); e.returnValue = ""; } });
(async () => {
  if (!window.claude || !window.claude.use) return;
  try { downloads = await window.claude.use("downloads"); } catch (e) { downloads = null; }
})();

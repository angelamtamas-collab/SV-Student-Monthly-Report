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
const state = { sky: null, edg: null, students: [], flags: [], built: null, template: null, header: null, previous: new Map() };
let downloads = null, dirty = false;

// ---------- Step 1 ----------
{
  const now = new Date(), sel = $("month");
  for (let k = -2; k <= 1; k++) {
    const d = new Date(now.getFullYear(), now.getMonth() + k, 1), v = `${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
    sel.append(el("option", { value: v, text: v, selected: k === 0 }));
  }
  const today = new Date(now.getTime() - now.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
  $("taken").value = today; $("evaldate").value = today; $("shared").value = today;
  if (!$("planend").value) $("planend").value = "2027-06-15";
  if (!$("reason").value) $("reason").value = core.DEFAULT_REASON;
  try { const saved = JSON.parse(localStorage.getItem("svreport-teacher") || "{}"); if (saved.name) $("tname").value = saved.name; if (saved.last) $("tlast").value = saved.last; } catch (e) {}
  for (const id of ["tname", "tlast", "month", "taken"]) $(id).addEventListener("input", step1);
  $("month").addEventListener("input", () => { $("semester").value = String(core.semesterFor($("month").value)); semesterChanged(); });
  $("semester").addEventListener("change", semesterChanged);
  $("semester").value = String(core.semesterFor($("month").value));
  $("tname").addEventListener("change", () => { for (const st of state.students) { for (const r of st.courses) if (!r.teacherEdited) r.teacher = $("tname").value.trim(); st.rerender && st.rerender(); } });
  $("reason").addEventListener("change", () => { for (const st of state.students) if (!st.reasonEdited) { st.reason = $("reason").value.trim() || core.DEFAULT_REASON; st.rerender && st.rerender(); } });
  step1();
}
function step1() {
  const last = $("tlast").value.trim();
  try { localStorage.setItem("svreport-teacher", JSON.stringify({ name: $("tname").value.trim(), last })); } catch (e) {}
  $("folderPreview").textContent = last ? `Your folder will be named "${folderName()}", with one folder per student holding "${core.PACKET_LABEL} ${$("month").value} Student Name.pdf".` : "Enter your last name to continue.";
  const ok = !!last;
  mark(1, ok); enable("s2", ok); enable("s3", ok);
  refreshBuild();
}
function semNow() { return Number($("semester").value) || 1; }
// Switching to Semester 2 brings forward each student's Semester 1 courses from the imported WSLPs.
function semesterChanged() {
  if (!state.students.length) return;
  for (const st of state.students) { st.semNow = semNow(); core.applyPrevious(st, state.previous.get(st.name.toLowerCase()), semNow()); }
  renderReview();
}
function monthName() { return $("month").value.split(" ")[0]; }
function folderName() { return `MPR and WSLP DV ${$("tlast").value.trim()} ${$("month").value}`; }
// Intervention plan goals run to the 27th of the next month.
function nextMonthText() { const i = MONTHS.indexOf(monthName()); return `${MONTHS[(i + 1) % 12]} 27`; }
const schoolYear = () => { const b = Number($("planend").value.slice(0, 4)); return b ? `${b - 1}-${String(b).slice(2)}` : ""; };
const usDate = id => { const v = $(id).value; if (!v) return ""; const [y, m, d] = v.split("-"); return `${m}/${d}/${y}`; };
const takenText = () => usDate("taken");
function enable(id, on) { $(id).setAttribute("aria-disabled", on ? "false" : "true"); }
function mark(n, done) {
  const sec = $("s" + n), r = $("r" + n);
  sec.classList.toggle("done", done); r.classList.toggle("done", done);
  const firstOpen = [1, 2, 3, 4, 5].find(i => !$("s" + i).classList.contains("done"));
  for (let i = 1; i <= 5; i++) $("r" + i).classList.toggle("now", i === firstOpen);
}

// ---------- Uploads ----------
function wireDrop(dropId, pickId, fileId, handler) {
  const drop = $(dropId), input = $(fileId);
  $(pickId).addEventListener("click", () => input.click());
  input.addEventListener("change", async () => { const f = input.files[0]; if (f) await handler(f); input.value = ""; });
  drop.addEventListener("dragover", e => { e.preventDefault(); drop.classList.add("over"); });
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  drop.addEventListener("drop", e => { e.preventDefault(); drop.classList.remove("over"); const f = e.dataTransfer.files[0]; if (f) handler(f); });
}
function status(id, msg, kind) { const s = $(id); s.textContent = msg; s.className = "status" + (kind ? " " + kind : ""); }

const notPdf = f => !/\.pdf$/i.test(f.name) && f.type !== "application/pdf";
wireDrop("dropSky", "pickSky", "fileSky", async f => {
  status("statSky", "Reading " + f.name + "…");
  try {
    if (notPdf(f)) throw new Error(f.name + " is not a PDF. Save the Skyward report as a PDF and upload that.");
    const pages = await core.readPdf(pdfjsLib, new Uint8Array(await f.arrayBuffer()));
    if (!core.looksLikeSkyward(pages)) {
      if (core.looksLikeEdgenuity(pages)) throw new Error("This looks like the Edgenuity page. Upload it in step 3, and upload the Skyward report here.");
      throw new Error("This doesn't look like a Skyward Student Information report. Check the settings in the directions above.");
    }
    const sky = core.parseSkyward(pages);
    if (!sky.length) throw new Error("No students found in this report.");
    state.sky = sky;
    const emails = sky.reduce((n, s) => n + (s.school_email ? 1 : 0) + s.family.filter(f => f.email).length, 0);
    let msg = `Found ${sky.length} students and ${emails} email addresses.`;
    if (!sky.hasAttendance) { msg += " No attendance section was found: turn on Attendance Totals with a date range (step 4 of the directions), or continue and attendance will come from Edgenuity check-ins only."; status("statSky", msg, "bad"); }
    else status("statSky", msg + " Attendance found.", "ok");
    mark(2, true); combine();
  } catch (e) { state.sky = null; mark(2, false); status("statSky", e.message, "bad"); }
});
wireDrop("dropEdg", "pickEdg", "fileEdg", async f => {
  status("statEdg", "Reading " + f.name + "…");
  try {
    if (notPdf(f)) throw new Error(f.name + " is not a PDF. Print the Edgenuity page to PDF and upload that.");
    const pages = await core.readPdf(pdfjsLib, new Uint8Array(await f.arrayBuffer()));
    if (!core.looksLikeEdgenuity(pages)) {
      if (core.looksLikeSkyward(pages)) throw new Error("This looks like the Skyward report. Upload it in step 2, and upload the Edgenuity page here.");
      throw new Error("This doesn't look like the Edgenuity Group Progress Overview. Check the directions above.");
    }
    const edg = core.parseEdgenuity(pages);
    if (!edg.length) throw new Error("No students found. Make sure Records Per Page is ALL and you clicked Search before saving.");
    state.edg = edg;
    status("statEdg", `Found ${edg.length} students and ${edg.reduce((n, s) => n + s.courses.length, 0)} courses.`, "ok");
    mark(3, true); combine();
  } catch (e) { state.edg = null; mark(3, false); status("statEdg", e.message, "bad"); }
});

// ---------- Previous WSLPs (optional) ----------
{
  const drop = $("dropPrev"), input = $("filePrev");
  $("pickPrev").addEventListener("click", () => input.click());
  input.addEventListener("change", async () => { await importPrevious([...input.files]); input.value = ""; });
  drop.addEventListener("dragover", e => { e.preventDefault(); drop.classList.add("over"); });
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  drop.addEventListener("drop", e => { e.preventDefault(); drop.classList.remove("over"); importPrevious([...e.dataTransfer.files]); });
}
async function importPrevious(files) {
  status("statPrev", "Reading " + files.length + " file(s)…");
  let read = 0, skipped = 0;
  const handle = async (name, bytes) => {
    if (!/\.pdf$/i.test(name)) return;
    try { const d = await core.readPreviousWslp(pdfjsLib, bytes); if (d) { core.mergePrevious(state.previous, d); read++; } else skipped++; } catch (e) { skipped++; }
  };
  for (const f of files) {
    const bytes = new Uint8Array(await f.arrayBuffer());
    if (/\.zip$/i.test(f.name)) {
      const z = await JSZip.loadAsync(bytes);
      for (const entry of Object.values(z.files)) if (!entry.dir && /(^|\/)Updated [^/]*\.pdf$/i.test(entry.name)) await handle(entry.name, await entry.async("uint8array"));
    } else await handle(f.name, bytes);
  }
  let applied = 0;
  for (const st of state.students) if (core.applyPrevious(st, state.previous.get(st.name.toLowerCase()), semNow())) { applied++; st.rerender && st.rerender(); }
  const withDates = [...state.previous.values()].filter(d => d.startDate).length;
  const msg = `Read ${read} earlier WSLP(s) for ${state.previous.size} student(s); ${withDates} have start dates.` + (skipped ? ` ${skipped} file(s) were not updated WSLPs and were skipped.` : "") +
    (state.students.length ? ` Filled in ${applied} student(s) below.` : " They will be filled in when you upload this month's exports.");
  status("statPrev", msg, read ? "ok" : "bad");
}

// ---------- Step 4: review ----------
function combine() {
  if (!state.sky || !state.edg) return;
  const { students, flags } = core.combine(state.edg, state.sky);
  const prev = new Map(state.students.map(s => [s.key, s]));
  for (const s of students) {
    const old = prev.get(s.key);
    if (old) {   // re-uploading a file keeps everything typed so far, including start dates
      s.comment = old.comment; s.commentSource = old.commentSource; s.satisfactory = old.satisfactory; s.concerns = old.concerns; s.plan = old.plan; for (const r of old.recipients) { const n = s.recipients.find(x => x.email === r.email); if (n) n.send = r.send; }
      s.include = old.include; s.reason = old.reason; s.reasonEdited = old.reasonEdited; s.removedText = old.removedText; s.startDate = old.startDate; s.sem1 = old.sem1;
      const oc = new Map(old.courses.map(r => [r.course, r]));
      for (const r of s.courses) { const o = oc.get(r.course); if (o) for (const k of ["keep", "actual", "passFail", "letter", "gradeOk", "code", "credit", "teacher", "teacherEdited", "hours", "added", "effective", "standards", "gradReq", "edited"]) r[k] = o[k]; }
      s.imported = old.imported;
    }
    core.prepareWslp(s, { teacher: $("tname").value.trim(), reason: $("reason").value.trim() });
    if (!old) s.include = false;   // the WSLP is revised only when the schedule changes
    if (!old) { s.comment = $("autoCom").checked ? core.draftComment(s) : ""; s.commentSource = $("autoCom").checked ? "quick draft" : "not written"; }
    core.preparePlan(s);
    if (!old && !s.satisfactory && $("autoCom").checked) { s.plan.text = core.draftPlan(s, nextMonthText()); s.plan.source = "quick draft"; }
    s.semNow = semNow();
    core.applyPrevious(s, state.previous.get(s.name.toLowerCase()), semNow());
  }
  dirty = true;
  state.students = students; state.flags = flags; state.built = null; $("result").hidden = true;
  enable("s4", true); enable("s5", true); renderReview(); mark(4, true); refreshBuild();
}

function renderReview() {
  const gf = $("globalFlags"); gf.replaceChildren(...state.flags.map(f => el("li", { text: f })));
  const cards = $("cards"); cards.replaceChildren(...state.students.map(card));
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
    const ch = core.wslpChanges(st), warn = core.wslpWarnings(st);
    const c = [el("span", { class: "chip", text: st.grade ? "Grade " + st.grade : "No grade" })];
    if (st.flags.length) c.push(el("span", { class: "chip warn", text: st.flags.length + (st.flags.length === 1 ? " flag" : " flags") }));
    c.push(el("span", { class: "chip" + (st.satisfactory ? " good" : " warn"), text: st.satisfactory ? "Satisfactory" : "Intervention plan" }));
    c.push(el("span", { class: "chip", text: "Comment: " + st.commentSource }));
    c.push(st.startDate ? el("span", { class: "chip", text: "Start " + st.startDate }) : el("span", { class: "chip warn", text: "No start date" }));
    if (st.include) c.push(el("span", { class: "chip good", text: `WSLP revised: ${ch.added.length} added, ${ch.removed.length} removed` }));
    if (st.imported) c.push(el("span", { class: "chip", text: "From " + st.imported }));
    if (warn.length) c.push(el("span", { class: "chip warn", text: warn.length + " to fix" }));
    c.push(el("span", { class: "chip", text: st.recipients.filter(r => r.send).length + " recipients" }));
    chips.replaceChildren(...c);
  };
  const build = () => {
    body.replaceChildren();
    if (st.flags.length) body.append(el("ul", { class: "flags" }, st.flags.map(f => el("li", { text: f }))));
    const regrade = () => {
      core.proposeChecks(st); core.preparePlan(st);
      if (st.commentSource === "quick draft") st.comment = core.draftComment(st);
      if (st.plan.source === "quick draft") st.plan.text = core.draftPlan(st, nextMonthText());
      build(); refreshChips();
    };

    // ===== 1. Monthly Progress Report =====
    body.append(el("h3", { class: "sechead", text: "1. Monthly Progress Report" }));
    const gradeCell = r => {
      if (!r.started) return el("td", { text: "—" });
      const inp = el("input", { type: "number", class: "gradein", min: "0", max: "110", step: "0.1", value: r.actual.toFixed(1), "aria-label": "Actual grade for " + r.course,
        onchange: e => { const v = parseFloat(e.target.value); if (isNaN(v) || v < 0 || v > 110) { e.target.value = r.actual.toFixed(1); return; } r.actual = Math.round(v * 10) / 10; core.applyGrade(r); regrade(); } });
      return el("td", {}, inp, r.actual !== r.edgActual ? el("div", { class: "mini", text: "Edgenuity: " + r.edgActual.toFixed(1) + "%" }) : null);
    };
    const mrows = st.courses.map(r => el("tr", { class: r.keep ? "" : "removed" },
      el("td", {}, el("input", { type: "checkbox", checked: r.keep, "aria-label": "Include " + r.course, onchange: e => { r.keep = e.target.checked; r.droppedBefore = false; regrade(); } })),
      el("td", { text: r.course }), gradeCell(r),
      el("td", {}, r.started ? el("input", { type: "checkbox", checked: r.passFail, "aria-label": "Pass/Fail at 50% for " + r.course, onchange: e => { r.passFail = e.target.checked; core.applyGrade(r); regrade(); } }) : null),
      el("td", { text: r.letter }), el("td", { class: "mini", text: r.started ? r.overall.toFixed(1) + "%" : "—" }),
      el("td", { text: r.started ? r.percent + "%" : "0%" }), el("td", { text: r.goalLabel.replace("Goal: ", "") }),
      el("td", { text: r.started ? (r.completeOk ? "Yes" : "No") : "No" })));
    body.append(el("div", { class: "scroll" }, el("table", { class: "courses" },
      el("thead", {}, el("tr", {}, ["On report", "Course", "Actual grade", "P/F", "Grade", "Overall", "Complete", "Goal", "On target"].map(h => el("th", { text: h })))),
      el("tbody", {}, mrows))),
      el("p", { class: "mini", text: "Untick On report to leave a course off the MPR and the WSLP (when the WSLP is revised it is listed as Removed). Type in the Actual grade box to add extra credit; tick P/F for Pass/Fail (passes at 50%)." }));
    const att = { absent: `Absent${st.noContact ? " with no contact" : ""}: ${core.formatDates(st.absenceDates)}`, post_checkins: "Meets attendance requirements; needs to post check-ins in Edgenuity", ok: "No attendance concerns", unknown: "Unknown (not in Skyward)" }[st.attendance];
    const checks = el("div", { class: "checks" },
      el("label", { class: "f", text: "Satisfactory monthly progress" }),
      el("p", { class: "mini", text: "Proposed by district policy: Yes when passing at least half of the courses on the report. No adds the Intervention Plan." }),
      ...[["Yes", true], ["No (add an Intervention Plan)", false]].map(([t, v]) => el("label", {}, el("input", { type: "radio", name: "sat-" + st.key, checked: st.satisfactory === v, onchange: () => {
        st.satisfactory = v; core.preparePlan(st);
        if (!v && !st.plan.text.trim()) { st.plan.text = core.draftPlan(st, nextMonthText()); st.plan.source = "quick draft"; }
        if (!v) st.concerns.add("wslp");
        build(); refreshChips(); } }), el("span", { text: t }))),
      el("label", { class: "f", text: "Concerns" }),
      ...core.CONCERNS.map(([k, t]) => el("label", {}, el("input", { type: "checkbox", checked: st.concerns.has(k), onchange: e => { e.target.checked ? st.concerns.add(k) : st.concerns.delete(k); } }), el("span", { text: t }))),
      el("p", { class: "mini", text: "Attendance: " + att }));
    const recips = el("div", { class: "recips" }, el("label", { class: "f", text: "Email recipients (untick anyone who must not receive it)" }),
      st.recipients.length ? st.recipients.map(r => el("label", {}, el("input", { type: "checkbox", checked: r.send, onchange: e => { r.send = e.target.checked; refreshChips(); } }),
        el("span", { text: `${r.name} (${r.relationship}) ${r.email}` }))) : el("p", { class: "mini", text: "No email on file." }));
    body.append(el("div", { class: "two" }, checks, recips));
    const ta = el("textarea", { id: "c-" + st.key, "aria-label": "Comment for " + st.name, placeholder: "Write your comment for " + st.name + " here, or tick Auto populate above.", oninput: e => { st.comment = e.target.value; st.commentSource = "edited"; refreshChips(); } });
    ta.value = st.comment;
    body.append(el("label", { class: "f", for: "c-" + st.key, text: "Additional comments (MPR)" }), ta,
      el("div", { class: "toolbar" }, el("button", { type: "button", class: "ghost", onclick: () => { st.comment = core.draftComment(st); st.commentSource = "quick draft"; ta.value = st.comment; refreshChips(); } }, "Quick draft")));

    // ===== 2. Intervention Plan (only when not satisfactory) =====
    if (!st.satisfactory) {
      const p = st.plan;
      const tin = (key, label, type) => el("div", {}, el("label", { class: "f", for: `${key}-${st.key}`, text: label }),
        el("input", { type, id: `${key}-${st.key}`, value: type === "date" ? isoDate(p[key]) : p[key], oninput: e => { p[key] = type === "date" ? usFromIso(e.target.value) : e.target.value; } }));
      const course = el("textarea", { class: "short", id: "cs-" + st.key, oninput: e => { p.course = e.target.value; p.courseSource = "edited"; } }); course.value = p.course;
      const goals = el("textarea", { id: "g-" + st.key, placeholder: "Goals for the month", oninput: e => { p.text = e.target.value; p.source = "edited"; refreshChips(); } }); goals.value = p.text;
      body.append(el("div", { class: "plan" },
        el("h3", { class: "sechead", text: "2. Intervention Plan" }),
        el("p", { class: "mini", text: "Student is not making satisfactory progress. Put the plan in place within five school days of this evaluation (WAC 392-550-025(4))." }),
        el("div", { class: "grid" }, tin("date", "Date", "date"), tin("time", "Time of meeting", "time")),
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
    body.append(el("div", { class: "startrow" }, el("label", { class: "f", for: "sd-" + st.key, text: "Student's WSLP start date (enrollment date, typed by you)" }),
      el("input", { type: "date", id: "sd-" + st.key, class: "datein", value: isoDate(st.startDate), onchange: e => { st.startDate = usFromIso(e.target.value); refreshChips(); } }),
      el("p", { class: "mini", text: "Rolling enrollment: the app never fills in or changes this date. Import last month's PDFs in step 1 to bring it forward." })));
    body.append(el("label", { class: "autobox", for: "inc-" + st.key }, el("input", { type: "checkbox", id: "inc-" + st.key, checked: st.include, onchange: e => { st.include = e.target.checked; build(); refreshChips(); } }),
      el("span", {}, el("strong", { text: "The WSLP changed this month" }), el("br"), el("span", { class: "mini", text: "Adds a revision record (courses added and removed, reason, signatures) before the WSLP form. Leave unticked when the schedule hasn't changed." }))));
    if (st.semNow === 2) {
      const s1 = st.sem1;
      const inp = (e, key, label, cls, type = "text") => el("td", {}, el("input", { type, class: cls, value: e[key] ?? "", "aria-label": "Semester 1 " + label, oninput: ev => { e[key] = type === "number" ? Number(ev.target.value) : ev.target.value; refreshChips(); } }));
      const rows1 = s1.map((e, i) => el("tr", {},
        inp(e, "course", "course", "coursein"), inp(e, "code", "CEDARS code", "codein"), inp(e, "credit", "credit", "creditin"), inp(e, "teacher", "teacher", "teacherin"),
        inp(e, "grade", "grade", "codein"), inp(e, "hours", "weekly hours", "hoursin", "number"),
        el("td", {}, el("button", { type: "button", class: "ghost small", onclick: () => { s1.splice(i, 1); build(); refreshChips(); } }, "Remove"))));
      body.append(el("h4", { class: "semhead", text: "Semester 1 courses" }),
        el("p", { class: "mini", text: s1.length ? "Carried forward from the earlier WSLP. Check them and add the final Semester 1 grades." : "None yet. Import last semester's PDFs in step 1, or add them here." }),
        el("div", { class: "scroll" }, el("table", { class: "courses wslp" },
          el("thead", {}, el("tr", {}, ["Course", "CEDARS code", "Credit", "Certificated teacher", "Sem 1 grade", "Hrs/week", ""].map(h => el("th", { text: h })))),
          el("tbody", {}, rows1))),
        el("div", { class: "toolbar" }, el("button", { type: "button", class: "ghost", onclick: () => { s1.push({ course: "", code: "", credit: "0.5", teacher: $("tname").value.trim(), hours: 5, standards: true, gradReq: true, grade: "" }); build(); } }, "Add a Semester 1 course")),
        el("h4", { class: "semhead", text: "Semester 2 courses (from Edgenuity)" }));
    }
    const field = (r, key, label, cls, type = "text", onEdit) => el("td", {}, el("input", { type, class: cls, value: r[key] ?? "", "aria-label": label + " for " + r.course, oninput: e => { r[key] = e.target.value; r.edited = true; onEdit && onEdit(); refreshChips(); } }));
    const tick = (r, key, label, after) => el("td", {}, el("input", { type: "checkbox", checked: !!r[key], "aria-label": label + " for " + r.course, onchange: e => { r[key] = e.target.checked; after ? after() : refreshChips(); } }));
    const head = ["Course", "CEDARS code", "Credit", "Certificated teacher", "Hrs/week", ...(st.include ? ["Added now", "Start date"] : []), "WA standards", "Grad req."];
    const rows = st.courses.filter(r => r.keep).map(r => el("tr", {},
      el("td", { text: r.course }),
      field(r, "code", "CEDARS code", "codein"), field(r, "credit", "Credit", "creditin"),
      field(r, "teacher", "Certificated teacher", "teacherin", "text", () => { r.teacherEdited = true; }),
      field(r, "hours", "Estimated weekly hours", "hoursin", "number"),
      ...(st.include ? [tick(r, "added", "Added in this revision", () => build()),
        el("td", {}, r.added ? el("input", { type: "date", class: "datein", value: isoDate(r.effective), "aria-label": "Start date for " + r.course,
          onchange: e => { r.effective = usFromIso(e.target.value); refreshChips(); } }) : el("span", { class: "mini", text: "—" }))] : []),
      tick(r, "standards", "Meets Washington learning standards"), tick(r, "gradReq", "Meets district graduation requirements")));
    body.append(el("div", { class: "scroll" }, el("table", { class: "courses wslp" }, el("thead", {}, el("tr", {}, head.map(h => el("th", { text: h })))), el("tbody", {}, rows))),
      el("p", { class: "mini", text: st.semNow === 2 ? "These fill the Semester 2 list on the WSLP form; the Semester 1 courses above fill the Semester 1 list." : "These fill the Semester 1 list on the WSLP form." }));
    body.append(warnBox);
    if (st.include) {
      const removed = el("textarea", { class: "short", id: "rm-" + st.key, placeholder: "Other courses removed from the plan that are no longer in Edgenuity, one per line", oninput: e => { st.removedText = e.target.value; refreshChips(); } });
      removed.value = st.removedText;
      const reason = el("textarea", { class: "short", id: "rs-" + st.key, oninput: e => { st.reason = e.target.value; st.reasonEdited = true; } });
      reason.value = st.reason;
      body.append(el("label", { class: "f", for: "rs-" + st.key, text: "Reason for this WSLP revision" }), reason,
        el("label", { class: "f", for: "rm-" + st.key, text: "Other removed courses" }), removed);
    }
    body.append(el("div", { class: "toolbar" }, el("button", { type: "button", class: "ghost", onclick: () => previewOne(st) }, "Preview this student's PDF")));
  };
  st.rerender = () => { if (d.open) build(); refreshChips(); };
  d.addEventListener("toggle", () => { if (d.open && !body.childElementCount) build(); });
  refreshChips();
  return d;
}
const isoDate = us => { const m = /^(\d\d)\/(\d\d)\/(\d{4})$/.exec(us || ""); return m ? `${m[3]}-${m[1]}-${m[2]}` : ""; };
const usFromIso = v => { if (!v) return ""; const [y, m, d] = v.split("-"); return `${m}/${d}/${y}`; };
$("autoCom").addEventListener("change", e => {
  const on = e.target.checked;
  for (const st of state.students) {
    if (on && !st.comment.trim()) { st.comment = core.draftComment(st); st.commentSource = "quick draft"; }
    else if (!on && st.commentSource === "quick draft") { st.comment = ""; st.commentSource = "not written"; }
    if (on && !st.satisfactory && !st.plan.text.trim()) { st.plan.text = core.draftPlan(st, nextMonthText()); st.plan.source = "quick draft"; }
    else if (!on && st.plan.source === "quick draft") { st.plan.text = ""; st.plan.source = "not written"; }
    st.rerender && st.rerender();
  }
});

// ---------- Build ----------
function refreshBuild() { $("build").disabled = !(state.students.length && $("tlast").value.trim()); }
async function templateBytes() {
  if (!state.template) state.template = new Uint8Array(await (await fetch("../../templates/WSLP_26-27_Template.pdf")).arrayBuffer());
  return state.template;
}
async function headerPng() {
  if (!state.header) state.header = new Uint8Array(await (await fetch("header.png")).arrayBuffer());
  return state.header;
}
const opts = async () => ({ month: $("month").value, label: "MPR", subject: `SV - MPR - ${monthName()} Overviews`, dateTaken: takenText(), dateShared: usDate("shared"),
  revDate: usDate("evaldate"), planEnd: usDate("planend"), schoolYear: schoolYear(), fillable: true,
  semester: Number($("semester").value), fillGrades: $("fillGrades").checked, teacher: $("tname").value.trim(), templateBytes: await templateBytes(), headerPng: await headerPng() });

$("build").addEventListener("click", async () => {
  const btn = $("build"); btn.disabled = true; $("result").hidden = true;
  const o = await opts(), month = $("month").value, folder = folderName();
  const zip = new JSZip(), dir = zip.folder(folder), review = await PDFLib.PDFDocument.create();
  const list = state.students, problems = [], used = new Set(); let i = 0;
  try {
    for (const st of list) {
      status("statBuild", `Building ${st.name} (${++i} of ${list.length})…`);
      $("bar").style.width = (100 * i / list.length) + "%";
      if (!st.comment.trim()) problems.push(`${st.name}: MPR comment is empty`);
      if (!st.recipients.some(r => r.send)) problems.push(`${st.name}: no email recipients selected`);
      if (!st.satisfactory && !st.plan.strategies.size) problems.push(`${st.name}: Intervention Plan has no strategy chosen`);
      if (!st.satisfactory && !st.plan.text.trim()) problems.push(`${st.name}: Intervention Plan goals are empty`);
      problems.push(...core.wslpWarnings(st));
      const bytes = await core.buildPacket(PDFLib, st, o);
      const text = await core.pdfText(pdfjsLib, bytes);
      problems.push(...core.verifyText(st, text));
      let sub = core.studentFolder(st, month), n = 2;
      while (used.has(sub)) sub = `${core.studentFolder(st, month)} (${n++})`;   // two students with the same name
      used.add(sub); dir.folder(sub).file(core.packetFileName(st, month), bytes);
      const src = await PDFLib.PDFDocument.load(bytes);
      (await review.copyPages(src, src.getPageIndices())).forEach(p => review.addPage(p));
    }
    const unsat = list.filter(s => !s.satisfactory).length, revised = list.filter(s => s.include).length;
    const verification = `${list.length} student PDFs built for ${month}: MPR for every student, ${unsat} Intervention Plan(s), WSLP for every student (${revised} revised this month).\n` +
      (problems.length ? problems.join("\n") : "Every grade and percentage matched the uploaded data, and every WSLP course has a CEDARS code, a teacher and weekly hours.") +
      (state.flags.length ? "\n\nNotes:\n" + state.flags.join("\n") : "");
    dir.file(`VERIFICATION ${month}.txt`, verification);
    status("statBuild", "Building the class summary…");
    const summary = await core.buildSummary(PDFLib, list, state.flags, o);
    dir.file(`SUMMARY ${month}.pdf`, summary);
    if (revised) dir.file(`WSLP CHANGES ${month}.pdf`, await core.buildWslpSummary(PDFLib, list, [], { ...o }));
    const emails = await core.buildEmailList(PDFLib, list, o);
    dir.file(`EMAIL LIST ${month}.pdf`, emails);
    state.built = { zip: await zip.generateAsync({ type: "blob" }), review: new Blob([await review.save()], { type: "application/pdf" }), summary: new Blob([summary], { type: "application/pdf" }), emails: new Blob([emails], { type: "application/pdf" }), folder };
    $("resultText").textContent = (problems.length ? `${list.length} student PDFs built. Check these first: ${problems.join("; ")}` : `${list.length} student PDFs built. Every grade and percentage matched your data.`) + ` ${unsat} Intervention Plan(s); ${revised} WSLP(s) revised.`;
    $("result").hidden = false; status("statBuild", "", ""); mark(5, true);
    $("dlNote").textContent = "";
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
  const bytes = await core.buildPacket(PDFLib, st, await opts());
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

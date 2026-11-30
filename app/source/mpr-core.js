// MPR core: parse Skyward + Edgenuity PDFs, apply the Seaview MPR rules, draft comments,
// and draw each report with pdf-lib. Runs in the browser and in Node (libs are passed in).
// All student data stays in memory; nothing here stores or sends it.

const PCT = /^\d+(?:\.\d+)?%$/;
const STUDENT_NAME = /^[A-Za-z][A-Za-z'\-. ]*,\s*[A-Za-z][A-Za-z'\-. ]*$/;
const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
export const CONCERNS = [
  ["attendance", "Student attendance check-ins"],
  ["time", "Amount of time student is engaged in coursework"],
  ["communications", "Student responding to staff communications promptly and appropriately"],
  ["wslp", "Students meeting objectives as indicated in WSLP or Intervention Plan"],
  ["graduation", "Student making adequate progress to on time graduation"],
];

const title = s => s.trim().toLowerCase()
  .replace(/(^|[\s\-'])([a-z])/g, (m, a, b) => a + b.toUpperCase())
  .replace(/\bMc([a-z])/g, (m, a) => "Mc" + a.toUpperCase());

// ---------- PDF text extraction ----------
export async function readPdf(pdfjsLib, data) {
  const doc = await pdfjsLib.getDocument({ data, verbosity: 0, isEvalSupported: false }).promise;
  const pages = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    pages.push(tc.items.filter(it => it.str && it.str.trim()).map(it => ({
      str: it.str, x: it.transform[4], y: it.transform[5], w: it.width,
      font: it.fontName, family: (tc.styles[it.fontName] || {}).fontFamily || "",
    })));
  }
  return pages;
}

function groupLines(items, tol = 2) {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines = [];
  for (const it of sorted) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(last.y - it.y) <= tol) last.items.push(it);
    else lines.push({ y: it.y, items: [it] });
  }
  lines.forEach(l => l.items.sort((a, b) => a.x - b.x));
  return lines;
}

export function looksLikeSkyward(pages) {
  const t = pages.slice(0, 2).flat().map(i => i.str).join(" ");
  return /Information Report/.test(t) && /Family Members|Profile Information/.test(t);
}
export function looksLikeEdgenuity(pages) {
  const t = pages.slice(0, 1).flat().map(i => i.str).join(" ");
  return /Group Progress Overview/.test(t) && /% \(Time\)/.test(t);
}

// ---------- Edgenuity Group Progress Overview ----------
export function parseEdgenuity(pages) {
  const students = []; let cur = null, lastRow = null, started = false, done = false;
  for (const items of pages) {
    if (done) break;
    const longFonts = new Set(items.filter(i => i.str.trim().length > 3).map(i => i.font));
    const clean = items.filter(i => i.family !== "serif" && !(/^\d{1,2}$/.test(i.str.trim()) && !longFonts.has(i.font)));
    for (const line of groupLines(clean)) {
      const text = line.items.map(i => i.str.trim()).join(" ").trim();
      if (!text) continue;
      if (/^(Back to Home|Copyright)/.test(text) || line.items.some(i => /^Back to Home/.test(i.str))) { done = true; break; }
      const nameItem = line.items.find(i => STUDENT_NAME.test(i.str.trim()) && !i.str.includes("%"));
      if (nameItem && line.items.length <= 2 && !/Course Name/.test(text)) {
        const [last, first] = nameItem.str.split(",").map(s => s.trim());
        cur = { name_raw: nameItem.str.trim(), last: title(last), first: title(first), rows: [] };
        students.push(cur); lastRow = null; started = true; continue;
      }
      if (!started || /^Course Name/.test(text)) continue;
      const pcts = line.items.filter(i => PCT.test(i.str.trim()));
      if (pcts.length >= 5 && cur) {
        const vals = pcts.slice(-5).map(i => parseFloat(i.str));
        const name = line.items.filter(i => !PCT.test(i.str.trim())).map(i => i.str.trim()).join(" ");
        lastRow = { name, time: vals[0], count: vals[1], rg: vals[2], og: vals[3], ag: vals[4] };
        cur.rows.push(lastRow); continue;
      }
      if (lastRow) lastRow.name += " " + text;
    }
  }
  for (const s of students) {
    const att = s.rows.filter(r => /attendance/i.test(r.name));
    s.attendance = att[0] || null;
    s.courses = s.rows.filter(r => !att.includes(r));
    delete s.rows;
  }
  return students;
}

// ---------- Skyward Information Report ----------
function skywardText(pages) {
  // Rebuild the fixed-width layout: column = x / character width.
  const out = [];
  for (const items of pages) {
    const ws = items.filter(i => i.str.length > 3).map(i => i.w / i.str.length);
    const cw = ws.length ? ws.sort((a, b) => a - b)[Math.floor(ws.length / 2)] : 4.8;
    for (const line of groupLines(items, 1.5)) {
      let s = "";
      for (const it of line.items) {
        const col = Math.max(Math.round((it.x - 12) / cw), s.length ? s.length + 1 : 0);
        s = s.padEnd(col, " ") + it.str;
      }
      out.push(s);
    }
  }
  return out;
}

const HEADER = /^([A-Z][A-Z .'\-]+?)\s{3,}(.+?)\s{3,}Grade\s+(\S+)\s*$/;
const NOISE = /^\s*(1serst\S*|05\.\d\d\.\S+)/;
const RESTRICT = /no contact|protection order|restrain|custody|court order|not to be within/i;
const PHONE = /\(\d{3}\)\s*\d{3}-\d{4}/g;
const DATE_ROW = /^\s*(\d\d\/\d\d\/\d\d)\s+(\w{3})\s+(Yes|No)?\s*(.*)$/;
const TYPE_ROW = /^\s*([A-Z0-9]{1,3})\s*:\s*(.+?)\s+Days:\s*(\d+)\s+Periods:\s*(\d+)/;

export function parseSkyward(pages) {
  const lines = skywardText(pages).filter(l => !NOISE.test(l));
  const students = new Map(); let cur = null, section = null, att = null, inAlert = false;
  let sawAttendance = false;
  lines.forEach((line, i) => {
    const s = line.trim();
    const m = HEADER.exec(s);
    if (m) {
      const full = m[1].trim();
      cur = students.get(full);
      if (!cur) {
        const parts = full.split(/\s+/);
        cur = { name_raw: full, first: title(parts[0]), last: title(parts[parts.length - 1]),
          grade: m[3].replace(/^0+(?=\d)/, ""), school_email: "", home_email: "", entity: "",
          family: [], restriction: "", attendance: [] };
        students.set(full, cur);
      }
      section = null; return;
    }
    if (!cur) return;
    if (s.startsWith("Profile Information")) { section = "profile"; return; }
    if (s.startsWith("Family Members")) { section = "family"; return; }
    if (s.startsWith("Attendance Detail")) { section = "attendance"; sawAttendance = true; att = { school: "", rows: [], types: [] }; cur.attendance.push(att); return; }
    if (s.startsWith("Attendance Types") || s.startsWith("Attendance Reasons")) { section = "att_types"; return; }
    if (section === "profile") {
      const se = line.split("School Email:")[1]; if (se !== undefined) cur.school_email = (se.trim().split(/\s+/)[0] || "");
      const he = line.split("Home Email:")[1]; if (he !== undefined) { const t = he.trim().split(/\s+/)[0] || ""; cur.home_email = t.includes("@") ? t : ""; }
      const en = line.split("Entity:")[1]; if (en !== undefined) cur.entity = en.trim().split("/")[0];
      if (s.startsWith("Alert:")) inAlert = true;
      if (s.startsWith("_")) inAlert = false;
      if (inAlert && RESTRICT.test(s)) cur.restriction = "Skyward alert mentions a court order or no-contact restriction. Check the recipients before sending.";
    } else if (section === "family") {
      const nxt = (lines[i + 1] || "").trim();
      if (nxt.startsWith("Guardian Email:") && s && !s.startsWith("Family")) {
        const body = s.replace(PHONE, "").trim();
        const parts = body.split(/\s{2,}/).filter(Boolean);
        const [rel, name] = parts.length === 1 ? ["", parts[0]] : [parts[0], parts[1]];
        const email = nxt.split("Guardian Email:")[1].trim().toLowerCase();
        const nameT = title(name);
        if (nameT.toLowerCase() === `${cur.first} ${cur.last}`.toLowerCase()) return;
        if (!cur.family.some(f => f.name === nameT)) cur.family.push({ name: nameT, relationship: title(rel) || "Guardian", email });
      }
    } else if (section === "attendance") {
      const sm = /^\s*(\d{3})\/(.+)$/.exec(line);
      if (sm && !att.rows.length) { att.school = sm[1]; return; }
      const dm = DATE_ROW.exec(line);
      if (dm) att.rows.push({ date: dm[1], codes: dm[4].trim().split(/\s+/).filter(Boolean) });
    } else if (section === "att_types") {
      const tm = TYPE_ROW.exec(line);
      if (tm && att) att.types.push({ code: tm[1], desc: tm[2].trim(), days: +tm[3] });
    }
  });
  const out = [];
  for (const st of students.values()) {
    const home = st.entity || "520";
    st.home_absences = []; st.other_absences = [];
    for (const a of st.attendance) for (const r of a.rows)
      (a.school === "" || a.school === home ? st.home_absences : st.other_absences).push({ school: a.school || home, date: r.date, codes: r.codes });
    delete st.attendance;
    out.push(st);
  }
  out.hasAttendance = sawAttendance;
  return out;
}

// ---------- Rules ----------
export function letter(p) {
  for (const [cut, l] of [[93,"A"],[90,"A-"],[87,"B+"],[83,"B"],[80,"B-"],[77,"C+"],[73,"C"],[70,"C-"],[67,"D+"],[60,"D"]]) if (p >= cut) return l;
  return "F";
}

export function cleanCourse(name) {
  let n = name.trim();
  const lincoln = /^(Lincoln|LINCOLN HIGH SCHOOL)\b/.test(n);
  n = n.replace(/^(SV\s?\d\d|SV HS \d{4}|SEAVIEW ACADEMY|Seaview|LINCOLN HIGH SCHOOL|Lincoln)\s+/, "");
  n = n.replace(/^(SV\s?\d\d|SV HS \d{4})\s+/, "");
  n = n.replace(/\s*-\s*\d{1,2}\/\d{1,2}\/\d{4}$/, "");
  n = n.replace(/:\s*(1st|2nd)\s+Semester/, "");
  n = n.replace(/\s*-?\s*(WA)?\d{4,6}$/, "");
  n = n.replace(/\s*-\s*$/, "").trim();
  return n + (lincoln ? " (Lincoln)" : "");
}

// The CEDARS course code, when the Edgenuity course name ends with one (e.g. "... - WA04151").
export function cedarsCode(name) {
  const m = /(?:^|[\s\-])(?:WA)?(\d{5})\s*$/.exec(name.trim().replace(/\s*-\s*\d{1,2}\/\d{1,2}\/\d{4}$/, ""));
  return m ? m[1] : "";
}

function courseRow(c) {
  if (c.og === 0 && c.time === 0)
    return { course: cleanCourse(c.name), code: cedarsCode(c.name), started: false, actual: null, overall: null, letter: "—", gradeOk: null, percent: 0, goal: null, goalLabel: "Not started", completeOk: false, keep: true, src: c };
  const onPace = c.ag >= c.og - 0.05;
  const goal = onPace ? null : (c.ag > 0 ? Math.min(100, c.time * c.og / c.ag) : 100);
  // The report shows Edgenuity's ACTUAL grade (ag), not the Overall grade (og).
  return { course: cleanCourse(c.name), code: cedarsCode(c.name), started: true, actual: c.ag, edgActual: c.ag, overall: c.og, passFail: false, letter: letter(c.ag), gradeOk: c.ag >= 60,
    percent: Math.round(c.time), goal, goalLabel: goal === null ? "Goal: on pace" : `Goal: ${Math.round(goal)}%`,
    completeOk: goal === null || c.time >= goal - 5, keep: true, src: c };
}

// Re-apply the grade rules after a teacher edits a grade (e.g. extra credit) or marks a course Pass/Fail.
// Pass/Fail courses pass at 50%; letter-graded courses pass at 60%.
export function applyGrade(r) {
  if (!r.started) return;
  r.gradeOk = r.actual >= (r.passFail ? 50 : 60);
  r.letter = r.passFail ? (r.gradeOk ? "Pass" : "Fail") : letter(r.actual);
}

function matchSky(e, sky) {
  const f = e.first.toLowerCase();
  const c = sky.filter(s => s.last.toLowerCase() === e.last.toLowerCase() &&
    (s.first.toLowerCase().startsWith(f) || f.startsWith(s.first.toLowerCase())));
  return c.length === 1 ? c[0] : null;
}

export function combine(edg, sky) {
  const flags = [], used = new Set(), students = [];
  for (const e of edg) {
    const s = matchSky(e, sky);
    const courses = e.courses.map(courseRow);
    const attAg = e.attendance ? e.attendance.ag : null;
    const st = { key: `${e.last}, ${e.first}`, first: e.first, last: e.last, courses, edgAttendanceAg: attAg,
      name: `${e.first} ${e.last}`, grade: "", recipients: [], attendance: "unknown", absenceDates: [], noContact: false,
      otherAbsenceDays: 0, restriction: "", flags: [] };
    if (!s) st.flags.push("Not found in the Skyward report: no grade level, emails or attendance.");
    else {
      used.add(s.name_raw);
      st.name = `${s.first} ${s.last}`; st.grade = s.grade; st.restriction = s.restriction;
      st.absenceDates = [...new Set(s.home_absences.map(a => a.date))].sort();
      st.noContact = s.home_absences.some(a => a.codes.some(c => c.includes("NC")));
      st.attendance = st.absenceDates.length ? "absent" : (attAg !== null && attAg < 90 ? "post_checkins" : "ok");
      if (s.school_email) st.recipients.push({ name: `${s.first} ${s.last}`, relationship: "student", email: s.school_email, send: true });
      for (const f of s.family) {
        if (f.email) st.recipients.push({ name: f.name, relationship: f.relationship.toLowerCase(), email: f.email, send: true });
        else st.flags.push(`No email on file for ${f.name} (${f.relationship.toLowerCase()}).`);
      }
      st.otherAbsenceDays = new Set(s.other_absences.map(a => a.date)).size;
      if (s.restriction) st.flags.push(s.restriction);
      if (st.otherAbsenceDays) st.flags.push(`${st.otherAbsenceDays} day(s) absent at another school in Skyward. Not written into the comment unless you add it.`);
    }
    for (const r of courses.filter(r => !r.started)) st.flags.push(`${r.course} shows 0% and no grade (Not started). Untick it below to leave it off the report.`);
    proposeChecks(st);
    students.push(st);
  }
  for (const s of sky) if (!used.has(s.name_raw)) flags.push(`${s.first} ${s.last} is in Skyward but not in the Edgenuity export, so no report will be made.`);
  for (const e of students) if (!e.recipients.length && !e.flags.length) e.flags.push("No email recipients.");
  return { students, flags };
}

export function proposeChecks(st) {
  const started = st.courses.filter(r => r.started && r.keep);
  const behind = started.filter(r => !r.completeOk);
  const notStarted = st.courses.filter(r => !r.started && r.keep);
  const failing = started.filter(r => !r.gradeOk);
  const c = new Set([...(st.concerns || [])].filter(k => k === "communications" || k === "wslp"));
  if (st.attendance === "absent") c.add("attendance");
  if (behind.length >= 2 || (behind.length && started.length <= 2)) c.add("time");
  if (notStarted.length || (st.grade === "12" && behind.length >= 2) || failing.length) c.add("graduation");
  st.concerns = c;
  // District policy: Satisfactory when the student is passing at least half of their courses on the
  // report. Not-started courses count as not passing. Pace does not affect it.
  const total = started.length + notStarted.length, passing = started.length - failing.length;
  st.satisfactory = total > 0 && passing * 2 >= total;
}

// ---------- Draft comments ----------
function toDate(s) { const [m, d, y] = s.split("/").map(Number); return new Date(Date.UTC(y < 100 ? 2000 + y : y, m - 1, d)); }
export function formatDates(strs) {
  const ds = [...new Set(strs)].map(toDate).sort((a, b) => a - b);
  if (!ds.length) return "";
  const runs = []; let cur = [ds[0]];
  for (const x of ds.slice(1)) {
    const gap = (x - cur[cur.length - 1]) / 864e5;
    if (gap === 1 || (gap === 3 && cur[cur.length - 1].getUTCDay() === 5)) cur.push(x); else { runs.push(cur); cur = [x]; }
  }
  runs.push(cur);
  const parts = runs.map(r => {
    const a = r[0], b = r[r.length - 1], ma = MONTHS[a.getUTCMonth()], mb = MONTHS[b.getUTCMonth()];
    if (+a === +b) return `${ma} ${a.getUTCDate()}`;
    if (r.length === 2 && ma === mb) return `${ma} ${a.getUTCDate()} and ${b.getUTCDate()}`;
    return ma === mb ? `${ma} ${a.getUTCDate()} to ${b.getUTCDate()}` : `${ma} ${a.getUTCDate()} to ${mb} ${b.getUTCDate()}`;
  });
  return parts.length === 1 ? parts[0] : parts.slice(0, -1).join(", ") + " and " + parts[parts.length - 1];
}
const join = a => a.length === 1 ? a[0] : a.slice(0, -1).join(", ") + " and " + a[a.length - 1];

export function draftComment(st) {
  const first = st.first;
  const started = st.courses.filter(r => r.started && r.keep);
  const behind = started.filter(r => !r.completeOk).sort((a, b) => ((b.goal || 0) - b.percent) - ((a.goal || 0) - a.percent));
  const notStarted = st.courses.filter(r => !r.started && r.keep);
  const done = started.filter(r => r.percent >= 100);
  const strong = started.filter(r => !r.passFail && r.actual >= 90);
  const onPace = !behind.length && !notStarted.length;
  const tail = onPace ? " and is on pace in every course" : "";
  const s = [];
  if (done.length) s.push(`Congratulations to ${first} on finishing ${join(done.map(r => r.course))}!`);
  if (strong.length) s.push(`${first} has ${strong.length === 1 ? "an A" : "A's"} in ${join(strong.slice(0, 3).map(r => r.course))}${tail}.`);
  else if (started.length && started.every(r => r.gradeOk)) s.push(`${first} is passing every course${tail}.`);
  else if (onPace) s.push(`${first} is on pace in every course.`);
  if (!onPace) {
    const bits = behind.slice(0, 2).map(r => `${r.course} is ${r.percent}% complete (goal about ${Math.round(r.goal)}%)`);
    if (bits.length) s.push(`The main concern is pace: ${join(bits)}.`);
    if (notStarted.length) s.push(`${join(notStarted.map(r => r.course))} ${notStarted.length === 1 ? "has" : "have"} not been started yet.`);
  }
  if (st.attendance === "absent") {
    const d = formatDates(st.absenceDates);
    s.push(`Our attendance records show ${first} absent${st.noContact ? " with no contact" : ""} ${d.includes(" to ") ? "from" : "on"} ${d}, so please make sure ${first} connects with me every week.`);
  } else if (st.attendance === "post_checkins") {
    s.push(`Attendance requirements are being met, but some check-ins haven't been posted in Edgenuity, so please remind ${first} to post them each week.`);
  }
  if (st.concerns.has("graduation") || behind.length >= 3 || notStarted.length) s.push(`I'd like to meet with ${first} and family to make a plan for getting back on track.`);
  else if (behind.length) s.push(`Setting aside time each school day for ${behind[0].course} will help close the gap.`);
  else s.push(`Keep up the great work, ${first}!`);
  return s.join(" ");
}

export function claudePrompt(st, teacher) {
  const data = {
    student_first_name: st.first, grade_level: st.grade,
    courses: st.courses.filter(r => r.keep).map(r => r.started
      ? { course: r.course, actual_grade: `${r.actual}% (${r.letter})`, percent_complete: r.percent, goal_percent_today: r.goal === null ? "on pace" : Math.round(r.goal), on_pace: r.completeOk }
      : { course: r.course, status: "not started" }),
    attendance: st.attendance === "absent" ? `Absent${st.noContact ? " with no contact" : ""}: ${formatDates(st.absenceDates)}`
      : st.attendance === "post_checkins" ? "Meeting attendance requirements, but needs to post attendance check-ins in Edgenuity" : "No concerns",
    satisfactory_progress: st.satisfactory, concerns: [...st.concerns],
  };
  return `You write the "Additional Comments" box of a Monthly Progress Report for an online high school (Seaview Academy). The teacher${teacher ? ` (${teacher})` : ""} sends it to the student and family.

Write 3 to 5 sentences in the teacher's first-person voice, addressed to the student and family:
- Lead with a genuine strength from the data (grades on completed work, a finished course, being on pace).
- Then the specific concern with real numbers, e.g. "Civics is 35% complete, goal about 49%".
- If attendance shows absences, name the dates. If it says check-ins need posting, say attendance requirements are met and remind them to post check-ins in Edgenuity.
- End with one concrete next step. Offer a meeting with the student and family only if things are serious.
- Plain, warm and human. No jargon, no dashes, no lists, no greeting or sign-off. Use only the student's first name, and no pronouns unless the data gives them. Never invent facts, calls, meetings or events.

Data:
${JSON.stringify(data, null, 1)}

Reply with the comment text only.`;
}

// ---------- Report PDF (pdf-lib) ----------
const W = 612, H = 792, M = 43;
function safe(t) {
  return String(t).replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, m => m === "—" ? "—" : "-")
    .replace(/[^\x20-\x7E -ÿ—•]/g, "");
}
// A fillable, multi-line text box (the text can still be changed in Adobe Reader or Preview).
let fieldNo = 0;
function fillBox(doc, page, name, value, rect, font, size) {
  const f = doc.getForm().createTextField(`${name} ${++fieldNo}`);
  f.enableMultiline(); f.setText(String(value || "").split("\n").map(safe).join("\n"));
  f.addToPage(page, { ...rect, font, borderWidth: 0 });
  f.setFontSize(size); f.updateAppearances(font);
  return f;
}

function wrap(text, font, size, width) {
  const out = [];
  for (const para of String(text).split("\n").map(safe)) {
    let line = "";
    for (const word of para.split(/\s+/)) {
      const t = line ? line + " " + word : word;
      if (font.widthOfTextAtSize(t, size) <= width) line = t; else { if (line) out.push(line); line = word; }
    }
    out.push(line);
  }
  return out;
}

export async function buildReport(PDFLib, st, opt, into) {
  const { PDFDocument, StandardFonts, rgb } = PDFLib;
  const doc = into || await PDFDocument.create();
  if (!into) { doc.setTitle(`Monthly Progress Report - ${opt.month} - ${st.name}`); doc.setAuthor("Seaview Academy"); }
  const R = await doc.embedFont(StandardFonts.Helvetica), B = await doc.embedFont(StandardFonts.HelveticaBold), I = await doc.embedFont(StandardFonts.HelveticaOblique);
  const hdr = await doc.embedPng(opt.headerPng);
  const black = rgb(0, 0, 0);
  let page = doc.addPage([W, H]), y = H - 29;
  const need = h => { if (y - h < 28) { page = doc.addPage([W, H]); y = H - 40; } };
  const text = (t, x, yy, f = R, s = 10.5, c = black) => page.drawText(safe(t), { x, y: yy, font: f, size: s, color: c });
  const center = (t, cx, yy, f, s) => text(t, cx - f.widthOfTextAtSize(safe(t), s) / 2, yy, f, s);
  const box = (x, yy, on) => {
    page.drawRectangle({ x, y: yy - 1, width: 8, height: 8, borderColor: black, borderWidth: 0.8 });
    if (on) { page.drawLine({ start: { x: x + 1.5, y: yy + 0.5 }, end: { x: x + 6.5, y: yy + 5.5 }, thickness: 1 }); page.drawLine({ start: { x: x + 1.5, y: yy + 5.5 }, end: { x: x + 6.5, y: yy + 0.5 }, thickness: 1 }); }
  };
  const check = (label, on) => { need(15); box(M + 14, y - 9, on); text(label, M + 28, y - 9, B, 10.5); y -= 14; };

  // Email block
  const rec = st.recipients.filter(r => r.send).map(r => `${r.name} (${r.relationship}) <${r.email}>`);
  const toLines = rec.length ? rec : ["(no email on file)"];
  const eh = 14 + toLines.length * 12 + 18;
  page.drawRectangle({ x: M, y: y - eh, width: W - 2 * M, height: eh, color: rgb(0.933, 0.953, 0.969), borderColor: rgb(0.357, 0.486, 0.6), borderWidth: 0.75 });
  text("To:", M + 6, y - 13, B, 9.5);
  toLines.forEach((l, i) => text(l, M + 64, y - 13 - i * 12, R, 9.5));
  const sy = y - 13 - toLines.length * 12 - 6;
  text("Subject:", M + 6, sy, B, 9.5); text(opt.subject, M + 64, sy, R, 9.5);
  y -= eh + 10;

  // Header + title
  const hw = 360, hh = hw * hdr.height / hdr.width;
  page.drawImage(hdr, { x: (W - hw) / 2, y: y - hh, width: hw, height: hh }); y -= hh + 18;
  center(`Monthly Progress Report - ${opt.month}`, W / 2, y, B, 14); y -= 24;
  text("Student Name: ", M, y, B); text(st.name, M + B.widthOfTextAtSize("Student Name: ", 10.5), y); y -= 14;
  text("Grade Level: ", M, y, B); text(st.grade || "", M + B.widthOfTextAtSize("Grade Level: ", 10.5), y); y -= 14;
  text("Gradebook Snapshot: ", M, y, B); text("Imagine Edgenuity Group Progress", M + B.widthOfTextAtSize("Gradebook Snapshot: ", 10.5), y);
  text("Date Taken: ", M + 332, y, B); text(opt.dateTaken || "", M + 335 + B.widthOfTextAtSize("Date Taken: ", 10.5), y); y -= 12;

  // Table
  const cols = [169, 65, 54, 76, 79, 83], xs = cols.reduce((a, w, i) => (a.push(a[i] + w), a), [M]);
  const cell = (i, t, f, s, yy) => center(t, xs[i] + cols[i] / 2, yy, f, s);
  const drawRow = (hgt, fill) => { for (let i = 0; i < 6; i++) page.drawRectangle({ x: xs[i], y: y - hgt, width: cols[i], height: hgt, borderColor: black, borderWidth: 0.75 }); };
  need(32); drawRow(30);
  text("Course", xs[0] + 6, y - 18, B, 10);
  [["Actual", "Grade"], ["Grade"], ["On Target?"], ["Percent", "Complete"], ["On Target?"]].forEach((ls, k) => ls.forEach((l, j) => cell(k + 1, l, B, 10, y - (ls.length === 1 ? 18 : 13 + j * 11))));
  y -= 30;
  for (const r of st.courses.filter(r => r.keep)) {
    const nl = wrap(r.course, B, 10, cols[0] - 12), hgt = Math.max(30, 14 + nl.length * 12);
    need(hgt); drawRow(hgt);
    const mid = y - hgt / 2;
    nl.forEach((l, j) => text(l, xs[0] + 6, mid + (nl.length - 1) * 6 - j * 12 - 3.5, B, 10));
    if (r.started) {
      cell(1, `${r.actual.toFixed(1)}%`, B, 10, mid - 3.5); cell(2, r.letter, B, 10, mid - 3.5); cell(3, r.gradeOk ? "Yes" : "No", B, 10, mid - 3.5);
      cell(4, `${r.percent}%`, B, 10, mid + 1); cell(4, r.goalLabel, B, 7, mid - 9); cell(5, r.completeOk ? "Yes" : "No", B, 10, mid - 3.5);
    } else {
      for (const k of [1, 2, 3]) cell(k, "—", B, 10, mid - 3.5);
      cell(4, "0%", B, 10, mid + 1); cell(4, "Not started", B, 7, mid - 9); cell(5, "No", B, 10, mid - 3.5);
    }
    y -= hgt;
  }
  y -= 4;
  for (const l of wrap((st.courses.some(r => r.keep && r.passFail) ? "Pass/Fail courses pass at 50%. " : "") + "Actual Grade is the Edgenuity Actual Grade: the grade on completed work, lowered when the student is behind pace. Percent Complete is time-weighted; Goal is where the student should be by this date based on the course calendar. Goal: on pace means the student is on or ahead of schedule.", I, 8, W - 2 * M)) { need(10); text(l, M, y - 7, I, 8, rgb(0.27, 0.27, 0.27)); y -= 10; }
  y -= 6;
  for (const l of wrap("See attached Session Log for detailed account of time logged into Edgenuity and number of activities completed.", B, 10.5, W - 2 * M)) { need(14); text(l, M, y - 9, B); y -= 14; }
  y -= 8; need(14); text("Student is making Satisfactory Monthly progress as evidenced by gradebook snapshot:", M, y - 9, B); y -= 14;
  check("Yes", st.satisfactory); check("No", !st.satisfactory);
  y -= 8; need(14); text("There are concerns with:", M, y - 9, B); y -= 14;
  for (const [k, label] of CONCERNS) check(label, st.concerns.has(k));

  // Comments (kept together)
  y -= 8;
  const cl = wrap(st.comment || "", R, 10.5, W - 2 * M - 16), ch = cl.length * 14.5 + 14;
  need(18 + ch); text("Additional Comments:", M, y - 9, B); y -= 16;
  page.drawRectangle({ x: M, y: y - ch, width: W - 2 * M, height: ch, borderColor: black, borderWidth: 0.75 });
  if (opt.fillable) fillBox(doc, page, "MPR Additional Comments", st.comment || "", { x: M + 2, y: y - ch + 2, width: W - 2 * M - 4, height: ch - 4 }, R, 10.5);
  else cl.forEach((l, j) => text(l, M + 8, y - 16 - j * 14.5));
  y -= ch + 12;

  // Shared with + signature (kept together)
  need(80);
  const lbl = "Date Monthly Progress Report was shared with:";
  text(lbl, M, y - 9, B); if (opt.dateShared) text(opt.dateShared, M + B.widthOfTextAtSize(lbl, 10.5) + 6, y - 9, R); y -= 14;
  const sent = st.recipients.filter(r => r.send);
  check("Student", sent.some(r => r.relationship === "student")); check("Family", sent.some(r => r.relationship !== "student")); y -= 22;
  if (opt.teacher) text(opt.teacher, M + 4, y + 4, R, 10.5);
  page.drawLine({ start: { x: M, y }, end: { x: M + 317, y }, thickness: 0.8 });
  page.drawLine({ start: { x: M + 382, y }, end: { x: M + 497, y }, thickness: 0.8 });
  center("Certificated Staff", M + 158, y - 10, R, 7.5); center("Date", M + 440, y - 10, R, 7.5);
  return into ? doc : doc.save();
}

export async function pdfText(pdfjsLib, bytes) {
  const pages = await readPdf(pdfjsLib, bytes.slice ? bytes.slice(0) : bytes);
  return pages.flat().map(i => i.str).join(" ");
}

export function verifyText(st, text) {
  const probs = [];
  for (const r of st.courses.filter(r => r.keep && r.started))
    for (const v of [`${r.actual.toFixed(1)}%`, `${r.percent}%`]) if (!text.includes(v)) probs.push(`${st.name}: ${r.course} ${v} missing`);
  if (!text.includes(st.name)) probs.push(`${st.name}: name missing`);
  return probs;
}

export function fileName(st, all, month) {
  const dup = all.filter(s => s.last === st.last).length > 1;
  return `${dup ? `${st.last}, ${st.first}` : st.last} - ${month} - MPR.pdf`;
}

// ---------- Class summary PDF ----------
// One summary per run: who needs an intervention plan (not making Satisfactory progress),
// who is behind pace, attendance, and notes to check. Uses only the courses on each report.
export function studentStats(st) {
  const kept = st.courses.filter(r => r.keep);
  const started = kept.filter(r => r.started), notStarted = kept.filter(r => !r.started);
  const failing = started.filter(r => !r.gradeOk), behind = started.filter(r => !r.completeOk);
  return { total: kept.length, passing: started.length - failing.length, failing, notStarted, behind };
}

// Shared layout for the teacher-only PDFs (class summary, email list).
async function pdfKit(PDFLib, title, footer = true) {
  const { PDFDocument, StandardFonts, rgb } = PDFLib;
  const doc = await PDFDocument.create();
  doc.setTitle(title); doc.setAuthor("Seaview Academy");
  const R = await doc.embedFont(StandardFonts.Helvetica), B = await doc.embedFont(StandardFonts.HelveticaBold), I = await doc.embedFont(StandardFonts.HelveticaOblique);
  const ink = rgb(0.06, 0.16, 0.23), teal = rgb(0.17, 0.44, 0.56), red = rgb(0.70, 0.21, 0.12), grey = rgb(0.4, 0.4, 0.4), line = rgb(0.8, 0.85, 0.88);
  const CW = W - 2 * M;
  const k = { doc, R, B, I, ink, teal, red, grey, line, CW, page: null, y: 0, pageNo: 0 };
  k.newPage = () => { k.page = doc.addPage([W, H]); k.y = H - 46; k.pageNo++; if (footer) k.page.drawText(safe(`${title}   |   page ${k.pageNo}`), { x: M, y: 24, size: 8, font: R, color: grey }); };
  k.newPage();
  k.need = h => { if (k.y - h < 40) k.newPage(); };
  k.write = (t, f = R, sz = 10, c = ink, x = M, w = CW) => { for (const l of wrap(t, f, sz, w)) { k.need(sz + 4); k.page.drawText(l, { x, y: k.y - sz, size: sz, font: f, color: c }); k.y -= sz + 4; } };
  k.title = (t, sub) => { k.page.drawText(safe(t), { x: M, y: k.y - 20, size: 20, font: B, color: ink }); k.y -= 30; if (sub) k.write(sub, R, 10, grey); };
  k.heading = (t, c = teal) => { k.y -= 10; k.need(40); k.page.drawText(safe(t), { x: M, y: k.y - 13, size: 13, font: B, color: c }); k.y -= 18; k.page.drawLine({ start: { x: M, y: k.y }, end: { x: W - M, y: k.y }, thickness: 1, color: c }); k.y -= 6; };
  k.table = (cols, head, rows) => {
    const xs = cols.reduce((a, w, i) => (a.push(a[i] + w * CW), a), [M]);
    const drawHead = () => { k.need(18); head.forEach((h, i) => k.page.drawText(safe(h), { x: xs[i] + 3, y: k.y - 11, size: 8.5, font: B, color: grey })); k.y -= 15; k.page.drawLine({ start: { x: M, y: k.y }, end: { x: W - M, y: k.y }, thickness: 0.6, color: line }); };
    drawHead();
    for (const r of rows) {
      const cells = r.map((t, i) => wrap(String(t), i === 0 ? B : R, 9, cols[i] * CW - 6));
      const h = Math.max(...cells.map(c => c.length)) * 11.5 + 6;
      if (k.y - h < 40) { k.newPage(); drawHead(); }
      cells.forEach((ls, i) => ls.forEach((l, j) => k.page.drawText(l, { x: xs[i] + 3, y: k.y - 12 - j * 11.5, size: 9, font: i === 0 ? B : R, color: ink })));
      k.y -= h; k.page.drawLine({ start: { x: M, y: k.y }, end: { x: W - M, y: k.y }, thickness: 0.4, color: line });
    }
  };
  return k;
}

export async function buildSummary(PDFLib, students, globalFlags, opt) {
  const k = await pdfKit(PDFLib, `${opt.label || "MPR"} Summary - ${opt.month}`);
  const { R, B, I, ink, teal, red, grey, CW } = k;
  const write = k.write, heading = k.heading, table = k.table, need = h => k.need(h);
  const fmtCourse = r => `${r.course} (${r.actual.toFixed(1)}%)`;
  const stats = students.map(st => ({ st, ...studentStats(st) }));
  const unsat = stats.filter(s => !s.st.satisfactory), sat = stats.filter(s => s.st.satisfactory);

  // Title block
  k.title(`${opt.label || "MPR"} Summary - ${opt.month}`, [opt.teacher && `Teacher: ${opt.teacher}`, opt.dateTaken && `Data pulled: ${opt.dateTaken}`, `${students.length} students`].filter(Boolean).join("   |   "));
  k.y -= 6;
  const boxW = (CW - 16) / 3, boxes = [[String(sat.length), "Satisfactory", teal], [String(unsat.length), "Need an intervention plan", red], [String(stats.filter(s => s.st.satisfactory && s.behind.length).length), "Satisfactory but behind pace", ink]];
  need(56);
  boxes.forEach(([n, l, c], i) => {
    const x = M + i * (boxW + 8);
    k.page.drawRectangle({ x, y: k.y - 50, width: boxW, height: 50, borderColor: c, borderWidth: 1 });
    k.page.drawText(n, { x: x + 10, y: k.y - 28, size: 20, font: B, color: c });
    k.page.drawText(safe(l), { x: x + 10, y: k.y - 43, size: 8.5, font: R, color: ink });
  });
  k.y -= 58;
  write("Satisfactory follows district policy: passing at least half of the courses on the report (60% Actual Grade, or 50% for Pass/Fail courses). Not-started courses count as not passing.", I, 8, grey);

  heading("Intervention plan needed (not making Satisfactory progress)", red);
  if (!unsat.length) write("None this month: every student is passing at least half of their courses.");
  else table([0.24, 0.08, 0.12, 0.56], ["Student", "Grade", "Passing", "Why"], unsat.map(s => [
    s.st.name, s.st.grade || "-", `${s.passing} of ${s.total}`,
    [s.failing.length && `Not passing: ${s.failing.map(fmtCourse).join(", ")}.`,
     s.notStarted.length && `Not started: ${s.notStarted.map(r => r.course).join(", ")}.`,
     s.st.attendance === "absent" && `Absent${s.st.noContact ? " with no contact" : ""}: ${formatDates(s.st.absenceDates)}.`,
     !s.total && "No courses on the report."].filter(Boolean).join(" ")]));

  const watch = sat.filter(s => s.behind.length);
  heading("Watch list: Satisfactory, but behind pace");
  if (!watch.length) write("No Satisfactory students are behind pace.");
  else table([0.24, 0.08, 0.68], ["Student", "Grade", "Behind pace (complete / goal)"], watch.map(s => [s.st.name, s.st.grade || "-",
    s.behind.map(r => `${r.course} ${r.percent}% / ${r.goal === null ? "on pace" : Math.round(r.goal) + "%"}`).join("; ")]));

  const absent = stats.filter(s => s.st.attendance === "absent"), checkins = stats.filter(s => s.st.attendance === "post_checkins");
  heading("Attendance");
  if (!absent.length && !checkins.length) write("No attendance concerns this month.");
  if (absent.length) table([0.32, 0.68], ["Absent (Seaview/ALE)", "Dates"], absent.map(s => [s.st.name, `${formatDates(s.st.absenceDates)}${s.st.noContact ? " (no contact)" : ""}`]));
  if (checkins.length) { k.y -= 4; write(`Meeting attendance requirements but need to post Edgenuity check-ins: ${checkins.map(s => s.st.name).join(", ")}.`); }

  const notes = [...globalFlags, ...stats.filter(s => !s.st.recipients.some(r => r.send)).map(s => `${s.st.name}: no email recipients selected.`),
    ...stats.filter(s => s.st.attendance === "unknown").map(s => `${s.st.name}: not found in the Skyward report.`)];
  heading("Notes to check");
  if (!notes.length) write("Nothing else to check.");
  for (const n of notes) write("- " + n, R, 9.5);

  heading("All students");
  table([0.26, 0.08, 0.16, 0.12, 0.14, 0.24], ["Student", "Grade", "Satisfactory", "Passing", "Behind pace", "Attendance"], stats.map(s => [
    s.st.name, s.st.grade || "-", s.st.satisfactory ? "Yes" : "No - plan", `${s.passing} of ${s.total}`, String(s.behind.length),
    { absent: "Absent", post_checkins: "Post check-ins", ok: "OK", unknown: "Not in Skyward" }[s.st.attendance] || "-"]));
  return k.doc.save();
}

// Every student and family address for the month, and nothing else, so the teacher can
// select all, copy and paste into BCC. Only recipients ticked in the review step are included.
export async function buildEmailList(PDFLib, students, opt) {
  const k = await pdfKit(PDFLib, `${opt.label || "MPR"} Email List - ${opt.month}`, false);
  const addrs = [...new Set(students.flatMap(st => st.recipients.filter(r => r.send).map(r => r.email.trim().toLowerCase())))];
  k.write(addrs.length ? addrs.join("; ") : "No email addresses selected.", k.R, 11);
  return k.doc.save();
}

// ======================================================================================
// WSLP: revise each student's Written Student Learning Plan for the school year.
// The WSLP covers the whole school year. It is revised only when a student's academic
// schedule changes (courses added, removed or changed to meet the student's needs).
// Each PDF = a Revision Record page (what changed, plus the WAC 392-550-025(1)(d) items the
// district form does not show) followed by the district WSLP template, filled in.
// Monthly progress and intervention plans stay on the MPR, not here.
// ======================================================================================
export const DOC_LABEL = "WLSP";             // spelling used in the PDF title and file name
const LW = 792, LH = 612;                      // landscape template page
const top = t => LH - t;                       // template measurements are from the top edge
// Template geometry (points), measured from WSLP_26-27_Template.pdf.
const WT = {
  rowsSem: { 1: [247, 275, 304, 332, 364, 395, 427], 2: [246, 274, 303, 331, 363, 394, 426] },
  totalRow: { 1: [427, 469], 2: [426, 468] },
  cols: { 1: [39, 147, 216, 263, 309, 408, 528, 597, 670, 750], 2: [39, 147, 216, 263, 309, 408, 528, 599, 665, 746] },
};
export const PROGRAM_OF_STUDIES = "https://docs.google.com/document/u/0/d/1bX4qK-oNErCZ7pbsLUD4io0L1sE9RusyWF08BA_gRfU/edit";
export const DEFAULT_REASON = "Change to the student's academic schedule based on the student's academic needs.";

export function semesterFor(month) {         // "November 2026" -> 1, "March 2027" -> 2
  const m = MONTHS.indexOf(String(month).split(" ")[0]);
  return m >= 1 && m <= 5 ? 2 : 1;             // February-June = semester 2
}

export function wslpFileName(st, month) { return `Updated ${DOC_LABEL} ${month} ${st.name}.pdf`; }

// Set up the WSLP fields for a student after combine().
export function prepareWslp(st, o = {}) {
  for (const r of st.courses) {
    if (r.credit === undefined) r.credit = "0.5";
    if (r.teacher === undefined) r.teacher = o.teacher || "";
    if (r.hours === undefined) r.hours = 5;
    if (r.added === undefined) r.added = false;
    if (r.effective === undefined) r.effective = "";
    if (r.standards === undefined) r.standards = true;   // meets Washington State K-12 Learning Standards
    if (r.gradReq === undefined) r.gradReq = true;       // meets district graduation requirements
  }
  if (st.include === undefined) st.include = true;
  if (st.startDate === undefined) st.startDate = "";
  if (st.meetingDate === undefined) st.meetingDate = "";   // the WSLP meeting date, carried over as written
  if (st.sem1 === undefined) st.sem1 = [];   // Semester 1 courses, used once Semester 2 starts (carried from earlier WSLPs or typed)      // rolling enrollment: typed by the teacher, never filled in or changed here
  if (st.reason === undefined) st.reason = o.reason || DEFAULT_REASON;
  if (st.removedText === undefined) st.removedText = "";
}

const hoursOf = list => list.reduce((n, r) => n + (Number(r.hours) || 0), 0);
export function wslpChanges(st, revDate) {
  const kept = st.courses.filter(r => r.keep);
  const removed = [...st.courses.filter(r => !r.keep && !r.droppedBefore).map(r => ({ course: r.course, code: r.code, note: "" })),
    ...String(st.removedText || "").split("\n").map(s => s.trim()).filter(Boolean).map(s => ({ course: s, code: "", note: "" }))];
  return { kept, added: kept.filter(r => r.added), removed, total: hoursOf(kept), revDate };
}

export async function buildWslp(PDFLib, st, opt, into) {
  const { PDFDocument, StandardFonts, rgb } = PDFLib;
  const doc = into || await PDFDocument.create();
  if (!into) {
    doc.setTitle(`Updated ${DOC_LABEL} ${opt.month} ${st.name}`); doc.setAuthor("Seaview Academy"); doc.setKeywords([`${DOC_LABEL} updated ${opt.month}`, `Revised ${opt.revDate || ""}`]);
    doc.setSubject(`Written Student Learning Plan ${st.startDate || ""} to ${opt.planEnd || ""}, revised ${opt.revDate || opt.month}`);
  }
  // What the teacher typed, so next time's import can bring it back (stays inside this PDF only).
  doc.getInfoDict().set(PDFLib.PDFName.of("WSLPData"), PDFLib.PDFHexString.fromText(JSON.stringify(wslpData(st, opt))));
  const black = rgb(0, 0, 0), blue = rgb(0.05, 0.15, 0.45), grey = rgb(0.3, 0.3, 0.3), white = rgb(1, 1, 1);
  const ch = wslpChanges(st, opt.revDate), kept = ch.kept;
  const sem = opt.semester || semesterFor(opt.month);
  const yn = v => v ? "Yes" : "No";
  const gradeText = r => opt.fillGrades && r.started ? `${r.letter} ${r.actual.toFixed(1)}%` : "";
  const sem1 = sem === 2 ? (st.sem1 || []).filter(e => e.course && e.course.trim()) : [];

  let R, B, I;
  if (opt.revisionRecord !== false) {
  // ---------- Page 1: Revision Record ----------
  // Drawn on a tall scratch page, then placed on one landscape page (scaled down only if it is long).
  const scratch = await PDFDocument.create();
  R = await scratch.embedFont(StandardFonts.Helvetica); B = await scratch.embedFont(StandardFonts.HelveticaBold); I = await scratch.embedFont(StandardFonts.HelveticaOblique);
  const TALL = 2400, M2 = 40, CW = LW - 2 * M2;
  const page = scratch.addPage([LW, TALL]); let y = TALL - 30;
  const text = (t, x, yy, f = R, s = 10, c = black) => page.drawText(safe(t), { x, y: yy, font: f, size: s, color: c });
  const center = (t, cx, yy, f, s, c) => text(t, cx - f.widthOfTextAtSize(safe(t), s) / 2, yy, f, s, c);
  const para = (t, f = R, s = 10, x = M2, w = CW, lh = s + 3.5, c = black) => { for (const l of wrap(t, f, s, w)) { text(l, x, y - s, f, s, c); y -= lh; } };
  const pair = (label, val, x) => { text(label, x, y - 10, B, 10); text(val || "", x + B.widthOfTextAtSize(label, 10) + 4, y - 10, R, 10); };

  // Email block (left out when the WSLP follows the MPR, which already has one)
  if (!opt.noEmail) {
  const rec = st.recipients.filter(r => r.send).map(r => `${r.name} (${r.relationship}) <${r.email}>`);
  const toLines = rec.length ? rec : ["(no email on file)"];
  const eh = 14 + toLines.length * 12 + 18;
  page.drawRectangle({ x: M2, y: y - eh, width: CW, height: eh, color: rgb(0.933, 0.953, 0.969), borderColor: rgb(0.357, 0.486, 0.6), borderWidth: 0.75 });
  text("To:", M2 + 6, y - 13, B, 9.5);
  toLines.forEach((l, i) => text(l, M2 + 64, y - 13 - i * 12, R, 9.5));
  text("Subject:", M2 + 6, y - 13 - toLines.length * 12 - 6, B, 9.5); text(opt.subject, M2 + 64, y - 13 - toLines.length * 12 - 6, R, 9.5);
  y -= eh + 12;
  }

  center("SEAVIEW ACADEMY ONLINE PROGRAM", LW / 2, y - 11, B, 11); y -= 15;
  center(`WRITTEN STUDENT LEARNING PLAN ${opt.schoolYear ? opt.schoolYear + " " : ""}: REVISION RECORD`.replace(" :", ":"), LW / 2, y - 11, B, 11); y -= 24;
  pair("Student:", st.name, M2); pair("Grade:", st.grade, M2 + 300); pair("Plan dates:", `${st.startDate || "____"} to ${opt.planEnd || ""}`, M2 + 470); y -= 15;
  pair("Certificated Teacher:", opt.teacher, M2); pair("Revision date:", opt.revDate, M2 + 300); pair("Course list:", `Semester ${sem}`, M2 + 470); y -= 15;
  pair(`Total estimated weekly hours (all Semester ${sem} courses):`, String(ch.total), M2); y -= 18;
  text("Reason for revision:", M2, y - 10, B, 10); y -= 14; para(st.reason || DEFAULT_REASON, R, 10, M2 + 8, CW - 16, 13.5); y -= 6;

  // Course table: every course on the plan after this revision, plus removed courses
  const links = [];   // [x, yTop, w, h] in scratch coordinates, turned into clickable links later
  const cols = [168, 58, 38, 100, 66, 98, 74, 55, 55], xs = cols.reduce((a, w, i) => (a.push(a[i] + w), a), [M2]);
  const head = ["Course (CEDARS name)", "CEDARS code", "Credit", "Certificated teacher", "Change", "Required Course Description/Syllabus", "Text Used for Course", "Meets WA learning standards", "Meets district grad. requirements"];
  const rowBox = h => { for (let i = 0; i < cols.length; i++) page.drawRectangle({ x: xs[i], y: y - h, width: cols[i], height: h, borderColor: black, borderWidth: 0.6 }); };
  const HH = 36; rowBox(HH);
  head.forEach((t, i) => { const ls = wrap(t, B, 8, cols[i] - 6), y0 = y - (HH - ls.length * 9) / 2 - 7; ls.forEach((l, j) => (i ? center(l, xs[i] + cols[i] / 2, y0 - j * 9, B, 8) : text(l, xs[0] + 5, y0, B, 8))); });
  y -= HH;
  const linkBlue = rgb(0.07, 0.33, 0.8);
  const row = (vals, f = R, edg = false) => {
    const nl = wrap(vals[0], f, 9, cols[0] - 10), h = Math.max(24, 6 + nl.length * 11);
    rowBox(h); const mid = y - h / 2 - 3;
    nl.forEach((l, j) => text(l, xs[0] + 5, mid + (nl.length - 1) * 5.5 - j * 11, f, 9));
    vals.slice(1).forEach((t, i) => { const w = cols[i + 1] - 6; let z = 9; while (z > 6 && R.widthOfTextAtSize(safe(t), z) > w) z -= 0.25; center(t, xs[i + 1] + cols[i + 1] / 2, mid, R, z); });
    if (edg) {
      const cx = xs[5] + cols[5] / 2, w1 = R.widthOfTextAtSize("See ", 8.5), w2 = R.widthOfTextAtSize("Program of Studies", 8.5), x0 = cx - (w1 + w2) / 2;
      text("See ", x0, mid, R, 8.5); text("Program of Studies", x0 + w1, mid, R, 8.5, linkBlue);
      page.drawLine({ start: { x: x0 + w1, y: mid - 1.5 }, end: { x: x0 + w1 + w2, y: mid - 1.5 }, thickness: 0.5, color: linkBlue });
      links.push([x0 + w1, mid - 3, w2, 12]);
      center("Edgenuity Online", xs[6] + cols[6] / 2, mid, R, 8.5);
    }
    y -= h;
  };
  const groupRow = label => { page.drawRectangle({ x: M2, y: y - 16, width: CW, height: 16, color: rgb(0.89, 0.94, 0.96), borderColor: black, borderWidth: 0.6 }); text(label, M2 + 5, y - 11.5, B, 9); y -= 16; };
  if (sem === 2) {
    groupRow("SEMESTER 1 COURSES");
    for (const e of sem1) row([e.course, e.code || "", String(e.credit ?? ""), e.teacher || "", e.grade ? `Sem 1 grade: ${e.grade}` : "Semester 1", "", "", yn(e.standards !== false), yn(e.gradReq !== false)], R, true);
    if (!sem1.length) row(["Semester 1 courses not entered.", "", "", "", "", "", "", "", ""], I);
    groupRow("SEMESTER 2 COURSES");
  }
  for (const r of kept) row([r.course, r.code || "", String(r.credit ?? ""), r.teacher || "", r.added ? (r.effective ? `Added ${r.effective}` : "Added") : "Continuing", "", "", yn(r.standards), yn(r.gradReq)], R, true);
  for (const r of ch.removed) row([r.course, r.code || "", "", "", `Removed ${opt.revDate || ""}`.trim(), "", "", "", ""], I);
  if (!kept.length && !ch.removed.length) row(["No courses on this plan.", "", "", "", "", "", "", "", ""], I);
  y -= 8;

  // WAC 392-550-025(1)(d) items the district form covers only in general terms
  text("This plan, as revised, includes (WAC 392-550-025(1)(d)):", M2, y - 10, B, 10); y -= 15;
  const items = [
    `Beginning and ending dates: the plan runs from the student's start date, ${st.startDate || "____"}, to ${opt.planEnd || "____"}; each course's due date is on the course list; added courses begin on the date shown above.`,
    `Estimated average weekly hours: ${ch.total} hours per school week in total for all courses (shown at the top).`,
    `Weekly contact: direct personal contact with the certificated teacher at least once each school week, as described on the plan's first page.`,
    `Course descriptions, learning goals, performance objectives and completion requirements: the district Program of Studies and the Edgenuity course syllabus for each course (Required Course Description/Syllabus column).`,
    `Certificated teacher responsible for each course: listed for each course above.`,
    `Instructional materials: Edgenuity Online for each course (Text Used for Course column)${opt.materials ? "; " + opt.materials : ""}, plus any textbooks or materials the certificated teacher lists on the course list.`,
    `Timelines and methods for evaluating progress: weekly review and a monthly progress evaluation by the certificated teacher (Monthly Progress Report), as described on the plan's first page.`,
    `Whether each course meets Washington State K-12 Learning Standards and district graduation requirements: shown for each course above.`,
  ];
  for (const t of items) { const ls = wrap(t, R, 9, CW - 20); text("-", M2 + 6, y - 9, R, 9); ls.forEach((l, j) => text(l, M2 + 16, y - 9 - j * 11.5, R, 9)); y -= ls.length * 11.5 + 2; }
  y -= 4;
  para("The plan was developed and approved by the certificated teacher, with input from the student and family. All other parts of the plan are unchanged.", I, 8.5, M2, CW, 11, grey);

  // Signatures
  y -= 22;
  const sigs = [["Certificated Teacher Signature", 160], ["Date", 56], ["Student Signature", 160], ["Date", 56], ["Guardian Signature", 160], ["Date", 56]];
  let sx = M2; for (const [l, w] of sigs) { page.drawLine({ start: { x: sx, y }, end: { x: sx + w, y }, thickness: 0.7 }); text(l, sx, y - 10, R, 7.5); sx += w + (l === "Date" ? 14 : 6); }
  y -= 16;
  const used = TALL - y, scale = Math.min(1, LH / used);
  const sdoc = await PDFDocument.load(await scratch.save());   // finalises fonts before embedding
  const form = await doc.embedPage(sdoc.getPage(0), { left: 0, bottom: y, right: LW, top: TALL });
  const p1 = doc.addPage([LW, LH]), ox = (LW - LW * scale) / 2, oy = LH - used * scale;
  p1.drawPage(form, { x: ox, y: oy, width: LW * scale, height: used * scale });
  const annots = links.map(([x, yb, w, h]) => doc.context.register(doc.context.obj({
    Type: "Annot", Subtype: "Link", Border: [0, 0, 0],
    Rect: [ox + x * scale, oy + (yb - y) * scale, ox + (x + w) * scale, oy + (yb - y + h) * scale],
    A: { Type: "Action", S: "URI", URI: PDFLib.PDFString.of(PROGRAM_OF_STUDIES) } })));
  if (annots.length) p1.node.set(PDFLib.PDFName.of("Annots"), doc.context.obj(annots));
  }
  R = await doc.embedFont(StandardFonts.Helvetica); B = await doc.embedFont(StandardFonts.HelveticaBold);

  // ---------- Pages 2-4: the district WSLP template, filled in ----------
  const tpl = await PDFDocument.load(opt.templateBytes);
  const tpages = await doc.copyPages(tpl, tpl.getPageIndices());
  tpages.forEach(p => doc.addPage(p));
  const fit = (t, f, s, w) => { let z = s; while (z > 6 && f.widthOfTextAtSize(safe(t), z) > w) z -= 0.25; return z; };
  for (const p of tpages) {
    const T = (t, x, tt, f = R, s = 9.5, c = blue) => p.drawText(safe(t), { x, y: top(tt), font: f, size: s, color: c });
    T(st.name, 122, 59.5, R, fit(st.name, R, 9.5, 160));
    T(st.grade || "", 330, 59.5);
    T(opt.revised === false ? `Current for ${opt.month}` : `Revised ${opt.revDate || opt.month}`, 509, 59.5, B, 9.5);
    T(opt.teacher || "", 184, 77.5, R, fit(opt.teacher || "", R, 9.5, 100));
    T(st.startDate || "", 348, 77.5, B, 9.5);   // the template's printed start date was removed (rolling enrollment)
    p.drawRectangle({ x: 286, y: top(104.5), width: 120, height: 19, color: white });  // replace the "@gg..." stub with the full address
    const em = (st.recipients.find(r => r.relationship === "student") || {}).email || "";
    T(em, 193, 95.5, R, fit(em, R, 9.5, 300));
    T(String(ch.total), 634, 116.5, B, 9.5);
    const meet = st.meetingDate || (opt.revised !== false ? opt.revDate || "" : "");
    if (meet) T(meet, 614, 138.5, R, fit(meet, R, 9.5, 100));
    // Birthdate is intentionally left blank: birthdates are never copied from Skyward.
  }
  // items: { course, code, credit, teacher, hours, grade }
  const fillTable = (p, s, list) => {
    const rows = WT.rowsSem[s], xs = WT.cols[s];
    const C = (i, t, tt, f = R, sz = 8.5) => { const z = fit(t, f, sz, xs[i + 1] - xs[i] - 6); p.drawText(safe(t), { x: (xs[i] + xs[i + 1]) / 2 - f.widthOfTextAtSize(safe(t), z) / 2, y: top(tt), font: f, size: z, color: blue }); };
    list.slice(0, 6).forEach((r, k) => {
      const t0 = rows[k], t1 = rows[k + 1], mid = (t0 + t1) / 2;
      const nl = wrap(r.course, R, 8, xs[1] - xs[0] - 6).slice(0, 3);
      nl.forEach((l, j) => p.drawText(l, { x: xs[0] + 3, y: top(mid - (nl.length - 1) * 4.75 + j * 9.5 + 3), font: R, size: 8, color: blue }));
      C(1, r.code || "", mid + 3); C(2, String(r.credit ?? ""), mid + 3);
      const tl = wrap(r.teacher || "", R, 8, xs[5] - xs[4] - 6).slice(0, 2);
      tl.forEach((l, j) => C(4, l, mid - (tl.length - 1) * 4.75 + j * 9.5 + 3, R, 8));
      if (r.grade) C(7, r.grade, mid + 3, B, 8.5);
      p.drawRectangle({ x: xs[8] + 1.5, y: top(t1 - 1.5), width: xs[9] - xs[8] - 3, height: t1 - t0 - 3, color: white });   // replace the printed "5"
      C(8, String(r.hours ?? ""), mid + 4, R, 11);
    });
    const [a, b] = WT.totalRow[s];
    C(8, String(hoursOf(list.slice(0, 6))), (a + b) / 2 + 4, B, 11);
  };
  // More than six courses in a semester: continue the list on an extra page.
  const overflow = (s, list) => {
    if (list.length <= 6) return;
    const p = doc.addPage([LW, LH]); let yy = LH - 50;
    p.drawText(safe(`LIST OF COURSES - SEMESTER ${s} (continued): ${st.name}`), { x: 40, y: yy, font: B, size: 11 }); yy -= 22;
    const h2 = ["Course Title", "Course Code (CEDARS)", "Credit", "Certificated Teacher", `Semester ${s} Grade`, "Est. Weekly Hours"], cx = [40, 300, 410, 460, 620, 710];
    h2.forEach((t, i) => p.drawText(t, { x: cx[i], y: yy, font: B, size: 8.5 })); yy -= 16;
    for (const r of list.slice(6)) {
      [r.course, r.code || "", String(r.credit ?? ""), r.teacher || "", r.grade || "", String(r.hours ?? "")].forEach((t, i) => p.drawText(safe(t), { x: cx[i], y: yy, font: R, size: 8.5, color: blue }));
      yy -= 16;
    }
  };
  const current = kept.map(r => ({ course: r.course, code: r.code, credit: r.credit, teacher: r.teacher, hours: r.hours, grade: gradeText(r) }));
  if (sem === 2) { fillTable(tpages[1], 1, sem1); fillTable(tpages[2], 2, current); }   // both terms of the year
  else fillTable(tpages[1], 1, current);
  if (sem === 2) overflow(1, sem1);
  overflow(sem, current);
  return into ? doc : doc.save();
}

// ---------- Import from earlier updated WSLPs ----------
function wslpData(st, opt) {
  return { v: 1, name: st.name, key: st.key, startDate: st.startDate || "", meetingDate: st.meetingDate || "", revDate: (opt.revised === false ? opt.dateTaken : opt.revDate) || opt.revDate || "", month: opt.month,
    courses: st.courses.filter(r => r.keep).map(r => ({ course: r.course, code: r.code || "", credit: String(r.credit ?? ""), teacher: r.teacher || "",
      hours: Number(r.hours) || 0, standards: !!r.standards, gradReq: !!r.gradReq, effective: r.effective || "" })),
    removed: st.courses.filter(r => !r.keep).map(r => r.course), semester: opt.semester || semesterFor(opt.month),
    // Intervention plan streak and absences, so next month can number the plan and count toward the limit
    satisfactory: st.satisfactory !== false, ipCount: st.satisfactory === false ? (st.ipCount || 1) : 0, absences: st.absences || [],
    before: st.before || null,
    // Semester 1 course list, carried into every Semester 2 revision
    sem1: (opt.semester || semesterFor(opt.month)) === 2 ? (st.sem1 || []).filter(e => e.course && e.course.trim())
      : st.courses.filter(r => r.keep).map(r => ({ course: r.course, code: r.code || "", credit: String(r.credit ?? ""), teacher: r.teacher || "", hours: Number(r.hours) || 0,
          standards: !!r.standards, gradReq: !!r.gradReq, grade: opt.fillGrades && r.started ? `${r.letter} ${r.actual.toFixed(1)}%` : "" })) };
}
const NAME_FROM_TITLE = /^Updated\s+\S+(?:\s+and\s+MPR)?\s+[A-Za-z]+\s+\d{4}\s+(.+)$/;
const NAME_BEFORE_TITLE = /^(.+?)\s+Updated\s+WSLP\b/;
// Reads one earlier "Updated WLSP ..." PDF. Returns null when it is not one.
export async function readPreviousWslp(pdfjsLib, bytes) {
  const pdf = await pdfjsLib.getDocument({ data: bytes, verbosity: 0, isEvalSupported: false }).promise;
  const meta = await pdf.getMetadata().catch(() => ({ info: {} }));
  const info = meta.info || {}, raw = info.Custom && info.Custom.WSLPData;
  if (raw) { try { const d = JSON.parse(raw); if (d && d.name) return d; } catch (e) {} }
  const all = info.Custom && info.Custom.WSLPAll;   // a month's summary: every student
  if (all) { try { const list = JSON.parse(all); if (Array.isArray(list) && list.length) return list; } catch (e) {} }
  // Older files without embedded data: read the name from the title and the start date from page 1.
  const m = NAME_FROM_TITLE.exec(String(info.Title || "").trim()) || NAME_BEFORE_TITLE.exec(String(info.Title || "").trim());
  if (!m) return null;
  const page = await pdf.getPage(1), tc = await page.getTextContent(), text = tc.items.map(i => i.str).join(" ");
  const sd = /Plan dates:\s*(\d\d\/\d\d\/\d{4})/.exec(text), rv = /Revision date:\s*(\d\d\/\d\d\/\d{4})/.exec(text);
  return { v: 0, name: m[1].trim(), startDate: sd ? sd[1] : "", revDate: rv ? rv[1] : "", courses: [] };
}
const usTime = s => { const m = /^(\d\d)\/(\d\d)\/(\d{4})$/.exec(s || ""); return m ? Date.UTC(+m[3], +m[1] - 1, +m[2]) : 0; };
// Keep the most recent record per student.
// "Doe, Jane" / "Jane M. Doe" / "JANE DOE" -> "jane doe"
export function nameKey(name) {
  let n = String(name || "").trim();
  if (n.includes(",")) { const [l, f] = n.split(","); n = `${f} ${l}`; }
  const p = n.toLowerCase().replace(/[^a-z' -]/g, " ").split(/\s+/).filter(Boolean);
  return p.length ? (p.length > 1 ? `${p[0]} ${p[p.length - 1]}` : p[0]) : "";
}
// "English 12A (Lincoln)" and "ELA 12A" match; codes and punctuation are ignored.
export function courseKey(c) {
  return String(c || "").toLowerCase().replace(/\(lincoln\)/g, "").replace(/\b(wa)?\d{5}\b/g, "")
    .replace(/\benglish( language arts)?\b|\blanguage arts\b/g, "ela").replace(/\bphysical education\b/g, "pe").replace(/\bmathematics\b/g, "math")
    .replace(/[^a-z0-9]/g, "");
}
// Find a student's record even when the first name is spelled differently ("Madi"/"Madilyn", "Eleanor"/"Eleanore"):
// exact first + last name, else the only record with the same last name and the same first three letters.
export function findByName(map, name) {
  const k = nameKey(name), hit = map.get(k);
  if (hit) return hit;
  const [f, ...rest] = k.split(" "), l = rest[rest.length - 1];
  if (!l) return undefined;
  const c = [...map.entries()].filter(([key]) => { const p = key.split(" "); return p[p.length - 1] === l && p[0].slice(0, 3) === f.slice(0, 3); });
  return c.length === 1 ? c[0][1] : undefined;
}
// Course match: same key, or one name's words all appear in the other ("Helwick Physical Contract" / "Helwick Physical Education Contract").
function courseWords(c) { return String(c || "").toLowerCase().replace(/\(lincoln\)/g, "").replace(/\b(wa)?\d{4,5}\b/g, "").replace(/\benglish\b|\blanguage arts\b/g, "ela").split(/[^a-z0-9]+/).filter(w => w && !["and", "the", "of", "to", "a", "contract"].includes(w)); }
export function findCourse(list, name) {
  const k = courseKey(name), exact = list.find(c => courseKey(c.course) === k);
  if (exact) return exact;
  const w = courseWords(name);
  const level = s => (/\b(\d*[AB]|I+[AB]?)\s*$/i.exec(String(s).replace(/\(lincoln\)/i, "").trim()) || [])[1] || "";
  const cands = list.filter(c => {
    const v = courseWords(c.course); if (!v.length || !w.length) return false;
    if (level(c.course).toLowerCase() !== level(name).toLowerCase()) return false;   // A and B semesters are different courses
    const small = v.length <= w.length ? v : w, big = v.length <= w.length ? w : v;
    return small.every(x => big.includes(x));
  });
  return cands.length === 1 ? cands[0] : undefined;
}
export function mergePrevious(map, d) {
  const k = nameKey(d.name), old = map.get(k);
  if (!old || usTime(d.revDate) >= usTime(old.revDate)) map.set(k, d);
}
// Fill a student's blanks from an earlier WSLP. Never replaces a start date or anything already typed.
export function applyPrevious(st, d, semester = 1) {
  if (!d) return false;
  if (!st.startDate && d.startDate) st.startDate = d.startDate;
  if (!st.meetingDate && d.meetingDate) st.meetingDate = d.meetingDate;
  // Semester 2: bring forward the Semester 1 course list (only if none has been entered yet).
  if (semester === 2 && !(st.sem1 || []).some(e => e.course)) {
    const src = d.sem1 && d.sem1.length ? d.sem1 : ((d.semester || 1) === 1 ? (d.courses || []) : []);
    st.sem1 = src.map(c => ({ course: c.course, code: c.code || "", credit: String(c.credit ?? ""), teacher: c.teacher || "", hours: Number(c.hours) || 0,
      standards: c.standards !== false, gradReq: c.gradReq !== false, grade: c.grade || "" }));
  }
  const known = [...(d.courses || []), ...(d.sem1 || []).filter(c => !(d.courses || []).some(x => courseKey(x.course) === courseKey(c.course)))];
  const dropped = new Set((d.removed || []).map(courseKey));
  for (const r of st.courses) if (dropped.has(courseKey(r.course)) && !r.edited && !findCourse(known, r.course)) { r.keep = false; r.droppedBefore = true; }
  for (const r of st.courses) {
    const c = findCourse(known, r.course); if (!c) continue;
    if (!r.code && c.code) r.code = c.code;
    if (!r.edited) {
      if (c.credit) r.credit = c.credit;
      if (c.teacher) { r.teacher = c.teacher; r.teacherEdited = true; }
      if (c.hours) r.hours = c.hours;
      r.standards = c.standards !== false; r.gradReq = c.gradReq !== false;
    }
    if (!r.effective && c.effective) r.effective = c.effective;
  }
  st.imported = d.revDate || d.month || "earlier WSLP";
  return true;
}

export function verifyWslpText(st, text) {
  const probs = [], squash = s => s.replace(/\s+/g, "");
  const t = squash(text);
  for (const r of st.courses.filter(r => r.keep)) if (!t.includes(squash(r.course).slice(0, 20))) probs.push(`${st.name}: ${r.course} missing`);
  if (!text.includes(st.name)) probs.push(`${st.name}: name missing`);
  return probs;
}

// Checks before building: things that would leave the plan short of WAC 392-550-025(1)(d).
export function wslpWarnings(st) {
  const w = [], kept = st.courses.filter(r => r.keep);
  if (!kept.length) w.push(`${st.name}: no courses on the plan`);
  if (!st.startDate) w.push(`${st.name}: no start date entered`);
  if (!st.meetingDate) w.push(`${st.name}: no WSLP meeting date`);
  if (st.semNow === 2 && !(st.sem1 || []).some(e => e.course && e.course.trim())) w.push(`${st.name}: no Semester 1 courses (import an earlier WSLP or add them)`);
  for (const r of kept) if (r.added && !r.effective) w.push(`${st.name}: ${r.course} is added but has no start date`);
  for (const r of kept) {
    if (!r.code) w.push(`${st.name}: ${r.course} has no CEDARS code`);
    if (!String(r.teacher || "").trim()) w.push(`${st.name}: ${r.course} has no certificated teacher`);
    if (!(Number(r.hours) > 0)) w.push(`${st.name}: ${r.course} has no weekly hours`);
  }
  return w;
}

// Teacher-only summary of this round of WSLP revisions.
export async function buildWslpSummary(PDFLib, students, globalFlags, opt) {
  const k = await pdfKit(PDFLib, `${DOC_LABEL} Revisions - ${opt.month}`);
  const inc = students.filter(s => s.include);
  k.title(`${DOC_LABEL} Revisions - ${opt.month}`, [opt.teacher && `Teacher: ${opt.teacher}`, opt.revDate && `Revision date: ${opt.revDate}`, `${inc.length} of ${students.length} students revised`].filter(Boolean).join("   |   "));
  k.heading("Revised plans");
  if (!inc.length) k.write("No students were selected.");
  else k.table([0.2, 0.07, 0.31, 0.24, 0.08, 0.1], ["Student", "Grade", "Added", "Removed", "Hours", "Courses"], inc.map(st => {
    const c = wslpChanges(st, opt.revDate);
    return [st.name, st.grade || "-", c.added.map(r => r.course).join(", ") || "-", c.removed.map(r => r.course).join(", ") || "-", String(c.total), String(c.kept.length)];
  }));
  const warn = inc.flatMap(wslpWarnings);
  k.heading("Check before signing", k.red);
  if (!warn.length) k.write("Every course has a CEDARS code, a certificated teacher and weekly hours.");
  for (const n of warn) k.write("- " + n, k.R, 9.5);
  const notes = [...globalFlags, ...inc.filter(s => !s.recipients.some(r => r.send)).map(s => `${s.name}: no email recipients selected.`)];
  k.heading("Notes");
  if (!notes.length) k.write("Nothing else to check.");
  for (const n of notes) k.write("- " + n, k.R, 9.5);
  const skipped = students.filter(s => !s.include);
  if (skipped.length) { k.heading("Not revised this time"); k.write(skipped.map(s => s.name).join(", ")); }
  return k.doc.save();
}

// ======================================================================================
// Intervention Plan (WAC 392-550-025(4)): added when the student is not making
// satisfactory monthly progress. Developed within five school days of the monthly
// evaluation, with at least one of the four state strategies.
// ======================================================================================
// The four strategies, in the order and wording of the Seaview Intervention Plan form.
export const STRATEGIES = [
  ["contact_how", "Modify how our direct weekly contact is achieved"],
  ["contact_more", "Increase the frequency and time spent each week with the student to enhance student achievement"],
  ["goals", "Modify the student's learning goals and performance outcomes"],
  ["courses", "Modify the number of courses being taken in WSLP and the scope and sequence of the learning goals and objectives"],
];

export function preparePlan(st) {
  if (!st.plan) st.plan = { strategies: new Set(), date: "", time: "", course: "", courseSource: "auto", text: "", source: "not written" };
  if (!st.satisfactory && !st.plan.strategies.size) st.plan.strategies.add("contact_more");
  if (st.plan.courseSource === "auto") st.plan.course = courseOfStudy(st);
}

// Default "Course of study": the courses on the MPR with grade and percent complete.
export function courseOfStudy(st) {
  return st.courses.filter(r => r.keep).map(r => r.started
    ? `${r.course}: ${r.actual.toFixed(1)}% (${r.letter}), ${r.percent}% complete${r.completeOk ? "" : `, goal ${Math.round(r.goal)}%`}`
    : `${r.course}: not started`).join("\n");
}

export function draftPlan(st, byText) {
  const first = st.first, kept = st.courses.filter(r => r.keep);
  const failing = kept.filter(r => r.started && !r.gradeOk), behind = kept.filter(r => r.started && !r.completeOk && !failing.includes(r)), notStarted = kept.filter(r => !r.started);
  const goals = [];
  for (const r of failing) goals.push(`raise ${r.course} from ${r.actual.toFixed(1)}% to ${r.passFail ? 50 : 60}% or higher`);
  for (const r of behind) goals.push(`bring ${r.course} from ${r.percent}% to at least ${Math.round(r.goal)}% complete`);
  for (const r of notStarted) goals.push(`start ${r.course} and complete the first unit`);
  const s = [];
  if (goals.length) s.push(`By ${byText || "the next monthly progress evaluation"}, ${first} will ${join(goals.slice(0, 4))}.`);
  if (st.plan.strategies.has("contact_more")) s.push(`${first} will meet with me at least twice a week until back on track.`);
  if (st.plan.strategies.has("contact_how")) s.push(`Our weekly contact will move to video or phone so we can work through assignments together.`);
  if (st.attendance === "absent") s.push(`${first} will post attendance check-ins every week.`);
  if (st.plan.strategies.has("goals")) s.push(`Weekly targets are adjusted so ${first} can finish each course by its due date.`);
  if (st.plan.strategies.has("courses")) s.push(`We will review ${first}'s course load and change the courses on the WSLP if needed.`);
  return s.join(" ");
}

const fmtTime = t => { const m = /^(\d{1,2}):(\d\d)$/.exec(t || ""); if (!m) return t || ""; const h = +m[1]; return `${(h + 11) % 12 + 1}:${m[2]} ${h < 12 ? "AM" : "PM"}`; };
export async function buildIntervention(PDFLib, st, opt, doc) {
  const { StandardFonts, rgb } = PDFLib;
  const R = await doc.embedFont(StandardFonts.Helvetica), B = await doc.embedFont(StandardFonts.HelveticaBold);
  const black = rgb(0, 0, 0), blue = rgb(0.05, 0.15, 0.45);
  const page = doc.addPage([W, H]); let y = H - 50;
  const text = (t, x, yy, f = R, s = 11, c = black) => page.drawText(safe(t), { x, y: yy, font: f, size: s, color: c });
  const center = (t, yy, f, s) => text(t, W / 2 - f.widthOfTextAtSize(safe(t), s) / 2, yy, f, s);
  center("Seaview Academy Online Program", y, B, 14); y -= 20;
  center(st.ipCount ? `Intervention Plan ${st.ipCount}` : "Intervention Plan", y, B, 14); y -= 36;

  const line = (label, val) => { text(label, M, y, B, 11); text(val || "", M + B.widthOfTextAtSize(label, 11) + 6, y, R, 11, blue); y -= 20; };
  line("Student Name:", st.name); line("Grade:", st.grade); line("Month of:", opt.month); line("Date:", st.plan.date); line("Time of Meeting:", fmtTime(st.plan.time));
  y -= 16;

  // Strategy lines: "_______" with an X when chosen (WAC 392-550-025(4) needs at least one)
  for (const [k, t] of STRATEGIES) {
    page.drawLine({ start: { x: M, y: y - 2 }, end: { x: M + 46, y: y - 2 }, thickness: 0.8 });
    if (st.plan.strategies.has(k)) text("X", M + 19, y + 1, B, 12, blue);
    const ls = wrap(t, R, 11, W - 2 * M - 58);
    ls.forEach((l, j) => text(l, M + 56, y - j * 14, R, 11));
    y -= ls.length * 14 + 18;
  }
  y -= 6;

  const box = (label, name, value, h) => {
    text(label, M, y, B, 11); y -= 8;
    page.drawRectangle({ x: M, y: y - h, width: W - 2 * M, height: h, borderColor: rgb(0.6, 0.6, 0.6), borderWidth: 0.6 });
    if (opt.fillable) fillBox(doc, page, name, value, { x: M + 2, y: y - h + 2, width: W - 2 * M - 4, height: h - 4 }, R, 10);
    else { let yy = y - 14; for (const para of String(value || "").split("\n")) for (const l of wrap(para, R, 10, W - 2 * M - 16)) { text(l, M + 8, yy, R, 10); yy -= 13; } }
    y -= h + 18;
  };
  const courseH = Math.max(70, String(st.plan.course || "").split("\n").reduce((n, p) => n + wrap(p, R, 10, W - 2 * M - 16).length, 0) * 13 + 14);
  box("COURSE OF STUDY:", "Course of Study", st.plan.course || "", courseH);
  box("GOAL(S) FOR THE MONTH:", "Goals for the Month", st.plan.text || "", Math.max(120, y - 130 - (H - H)));

  // Signatures
  const sig = (label, w) => { const lw = B.widthOfTextAtSize(label, 11); text(label, M, y, B, 11); page.drawLine({ start: { x: M + lw + 6, y: y - 2 }, end: { x: M + lw + 6 + w, y: y - 2 }, thickness: 0.8 }); y -= 30; };
  y = Math.min(y, 110);
  sig("Certificated Teacher Signature:", 320);
  sig("Student Signature (as available):", 300);
  return doc;
}

// ======================================================================================
// One PDF per student: MPR, then the Intervention Plan (only when not satisfactory), then the WSLP.
// ======================================================================================
export const PACKET_LABEL = "Updated WSLP and MPR";
export function packetFileName(st, month) { return `${PACKET_LABEL} ${month} ${st.name}.pdf`; }
export function studentFolder(st, month) { return `${st.name} - ${month}`; }

export async function buildPacket(PDFLib, st, opt) {
  const doc = await PDFLib.PDFDocument.create();
  doc.setTitle(`${PACKET_LABEL} ${opt.month} ${st.name}`); doc.setAuthor("Seaview Academy");
  doc.setSubject(`Monthly Progress Report, ${st.satisfactory ? "" : "Intervention Plan, "}and Written Student Learning Plan, ${opt.month}`);
  doc.setKeywords([`MPR ${opt.month}`, `WSLP updated ${opt.month}`, `Revised ${opt.revDate || ""}`]);
  await buildReport(PDFLib, st, opt, doc);
  if (!st.satisfactory) await buildIntervention(PDFLib, st, opt, doc);
  await buildWslp(PDFLib, st, { ...opt, noEmail: true, revisionRecord: !!st.include, revised: !!st.include }, doc);
  return doc.save();
}


// ======================================================================================
// WSLP + Intervention Plan from the month's MPRs (the MPRs are made by the MPR Maker).
// Reads each MPR PDF: student, grade, recipients, courses and the Satisfactory box.
// ======================================================================================
const MPR_TITLE = /^Monthly Progress Report\s*-\s*([A-Za-z]+\s+\d{4})\s*-\s*(.+)$/;
export async function readMpr(pdfjsLib, PDFLib, bytes) {
  const pdf = await pdfjsLib.getDocument({ data: bytes.slice(0), verbosity: 0, isEvalSupported: false }).promise;
  const meta = await pdf.getMetadata().catch(() => ({ info: {} }));
  const m = MPR_TITLE.exec(String((meta.info || {}).Title || "").trim());
  if (!m) return null;
  const pages = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    const tc = await (await pdf.getPage(p)).getTextContent();
    pages.push(tc.items.filter(it => it.str && it.str.trim()).map(it => ({ str: it.str.trim(), x: it.transform[4], y: it.transform[5], w: it.width })));
  }
  const rec = { month: m[1], name: m[2].trim(), grade: "", recipients: [], courses: [], satisfactory: null, comment: "" };
  // Column edges of the MPR course table (see buildReport)
  const X = [43, 212, 277, 331, 407, 486, 569], col = it => { const c = it.x + it.w / 2; for (let i = 0; i < 6; i++) if (c >= X[i] && c < X[i + 1]) return i; return -1; };
  let inTable = false, cur = null, yesNo = [];
  pages.forEach((items, pi) => {
    const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
    const markers = [], names = [];
    for (const it of sorted) {
      const t = it.str;
      const rm = /^(.+) \(([^)]+)\) <([^>]+@[^>]+)>$/.exec(t);
      if (rm) { rec.recipients.push({ name: rm[1], relationship: rm[2], email: rm[3].toLowerCase(), send: true }); continue; }
      if (t.startsWith("Grade Level:")) { const v = sorted.find(o => Math.abs(o.y - it.y) < 2 && o.x > it.x + 5); rec.grade = (v ? v.str : t.replace("Grade Level:", "")).trim(); continue; }
      if (t === "Course" && pi === 0) { inTable = true; continue; }
      if (/^(Actual Grade is the Edgenuity|Pass\/Fail courses pass)/.test(t)) { inTable = false; continue; }
      if (inTable && col(it) === 1 && it.y < 760 && /^(\d+(\.\d+)?%|—|-|Pass|Fail)$/.test(t) && !markers.some(k => Math.abs(k.y - it.y) < 3)) markers.push({ y: it.y, actual: t });
      else if (inTable && col(it) === 0) names.push(it);
      if ((t === "Yes" || t === "No") && Math.abs(it.x - 71) < 3) yesNo.push({ page: pi, label: t, y: it.y });
    }
    for (const k of markers) {
      const near = y => sorted.filter(o => Math.abs(o.y - y) < 15);
      const cells = i => near(k.y).filter(o => col(o) === i).map(o => o.str);
      const name = names.filter(o => Math.abs(o.y - k.y) < 15 && markers.every(j => Math.abs(o.y - k.y) <= Math.abs(o.y - j.y))).sort((a, b) => b.y - a.y).map(o => o.str).join(" ");
      const c2 = cells(2), c3 = cells(3), c4 = cells(4), c5 = cells(5);
      const started = /%$/.test(k.actual) || /^(Pass|Fail)$/.test(c2[0] || "");
      const pct = c4.find(v => /^\d+%$/.test(v)), goalTxt = c4.find(v => /^(Goal:|Not started)/.test(v)) || "";
      const gm = /Goal:\s*(\d+)%/.exec(goalTxt);
      rec.courses.push({ course: name, started, actual: started ? parseFloat(k.actual) : null, edgActual: started ? parseFloat(k.actual) : null, letter: c2[0] || "—",
        passFail: /^(Pass|Fail)$/.test(c2[0] || ""), gradeOk: started ? c3[0] === "Yes" : null, percent: pct ? parseInt(pct) : 0,
        goal: gm ? +gm[1] : null, goalLabel: started ? (goalTxt || "Goal: on pace") : "Not started", completeOk: (c5[0] || "No") === "Yes", keep: true });
    }
  });
  // The Satisfactory boxes: the first Yes/No pair after "Satisfactory"; a box is ticked when an X is drawn on it.
  const pair = yesNo.slice(0, 2);
  if (pair.length === 2 && PDFLib) {
    try {
      const doc = await PDFLib.PDFDocument.load(bytes);
      const marks = (pi) => {
        const node = doc.getPage(pi).node, c = node.Contents(); const list = c instanceof PDFLib.PDFArray ? c.asArray().map(r => doc.context.lookup(r)) : [c];
        return list.map(st => new TextDecoder("latin1").decode(PDFLib.decodePDFRawStream(st).decode())).join("\n");
      };
      const ticked = p => { const src = marks(p.page); const re = /([\d.]+) ([\d.]+) m\n([\d.]+) ([\d.]+) l\nS/g; let mm; while ((mm = re.exec(src))) if (Math.abs(+mm[1] - 58.5) < 1.5 && +mm[2] >= p.y - 2 && +mm[2] <= p.y + 8) return true; return false; };
      const yes = pair.find(p => p.label === "Yes"), no = pair.find(p => p.label === "No");
      if (yes && ticked(yes)) rec.satisfactory = true; else if (no && ticked(no)) rec.satisfactory = false;
    } catch (e) {}
  }
  if (rec.satisfactory === null) {   // not readable: fall back to the district rule
    const kept = rec.courses, passing = kept.filter(r => r.started && r.gradeOk).length;
    rec.satisfactory = kept.length > 0 && passing * 2 >= kept.length; rec.satisfactoryGuessed = true;
  }
  return rec;
}

// Build a student record (same shape the WSLP code uses) from an MPR, earlier WSLP data and Skyward attendance.
export function studentFromMpr(rec, prev, sky, month) {
  const parts = rec.name.split(/\s+/);
  const st = { key: rec.name, name: rec.name, first: parts[0], last: parts[parts.length - 1], grade: rec.grade, recipients: rec.recipients,
    courses: rec.courses.map(r => ({ ...r, code: "" })), satisfactory: rec.satisfactory, satisfactoryGuessed: !!rec.satisfactoryGuessed,
    attendance: "unknown", absenceDates: [], noContact: false, flags: [], concerns: new Set() };
  if (rec.satisfactoryGuessed) st.flags.push("Couldn't read the Satisfactory box on the MPR, so it was worked out from the grades. Check it.");
  const s = sky && sky.find(x => x.last.toLowerCase() === st.last.toLowerCase() && (x.first.toLowerCase().startsWith(st.first.toLowerCase()) || st.first.toLowerCase().startsWith(x.first.toLowerCase())));
  if (s) {
    st.absenceDates = [...new Set(s.home_absences.map(a => a.date))].sort();
    st.noContact = s.home_absences.some(a => a.codes.some(c => c.includes("NC")));
    st.attendance = st.absenceDates.length ? "absent" : "ok";
    if (s.restriction) st.flags.push(s.restriction);
  }
  // Earlier months: use the record from before this month (re-running a month doesn't count twice).
  let ref = prev ? (prev.month === month ? prev.before : prev) : null;
  if (ref && ref.satisfactory === undefined) ref = { ...ref, unknown: true };
  st.before = ref && !ref.unknown ? { month: ref.month, satisfactory: ref.satisfactory !== false, ipCount: ref.ipCount || 0, absences: ref.absences || [] } : null;
  st.ipCount = st.satisfactory ? 0 : (ref && !ref.unknown && ref.satisfactory === false ? (ref.ipCount || 1) + 1 : 1);
  const toUs = d => { const m2 = /^(\d\d)\/(\d\d)\/(\d\d)$/.exec(d); return m2 ? `${m2[1]}/${m2[2]}/20${m2[3]}` : d; };
  st.absences = [...new Set([...((ref && ref.absences) || []), ...st.absenceDates.map(toUs)])];
  return st;
}

export const ABSENCE_LIMIT = 3, IP_LIMIT = 3;
export function limitReasons(st) {
  const r = [];
  if (!st.satisfactory && st.ipCount >= IP_LIMIT) r.push(`third consecutive unsatisfactory Monthly Progress Report (Intervention Plan ${st.ipCount})`);
  if ((st.absences || []).length >= ABSENCE_LIMIT) r.push(`${st.absences.length} Seaview absences this school year (${st.absences.join(", ")})`);
  return r;
}
export function defaultNotice(st) {
  const why = limitReasons(st);
  return `${st.name} has reached the Seaview Academy limit: ${join(why)}. A student may have no more than three absences (15 academic days) or three consecutive unsatisfactory Monthly Progress Reports. A meeting with the student and family is required to review the student's enrollment and next steps.`;
}

export function wslpOnlyFileName(st, month) {
  return `${st.name} Updated WSLP${st.satisfactory ? "" : ` and Intervention Plan ${st.ipCount}`} ${month}.pdf`;
}
// A student gets a PDF this month only when the WSLP changed or there is an Intervention Plan.
export function needsPdf(st) { return !!st.include || !st.satisfactory; }

async function buildNotice(PDFLib, st, opt, doc) {
  const { StandardFonts, rgb } = PDFLib;
  const R = await doc.embedFont(StandardFonts.Helvetica), B = await doc.embedFont(StandardFonts.HelveticaBold);
  const page = doc.addPage([W, H]); let y = H - 60; const red = rgb(0.7, 0.21, 0.12);
  const text = (t, x, yy, f = R, s = 11, c = rgb(0, 0, 0)) => page.drawText(safe(t), { x, y: yy, font: f, size: s, color: c });
  const center = (t, yy, f, s, c) => text(t, W / 2 - f.widthOfTextAtSize(safe(t), s) / 2, yy, f, s, c);
  center("Seaview Academy Online Program", y, B, 14); y -= 20;
  center("Notice: Limit Reached", y, B, 14, red); y -= 36;
  for (const [l, v] of [["Student Name:", st.name], ["Grade:", st.grade], ["Month of:", opt.month]]) { text(l, M, y, B); text(v || "", M + B.widthOfTextAtSize(l, 11) + 6, y); y -= 20; }
  y -= 14; const h = 260;
  page.drawRectangle({ x: M, y: y - h, width: W - 2 * M, height: h, borderColor: red, borderWidth: 1 });
  if (opt.fillable) fillBox(doc, page, "Notice", st.notice || defaultNotice(st), { x: M + 2, y: y - h + 2, width: W - 2 * M - 4, height: h - 4 }, R, 11);
  else wrap(st.notice || defaultNotice(st), R, 11, W - 2 * M - 16).forEach((l, j) => text(l, M + 8, y - 16 - j * 15));
  y -= h + 50;
  for (const l of ["Certificated Teacher Signature:", "Student Signature (as available):", "Parent / Guardian Signature:"]) { const lw = B.widthOfTextAtSize(l, 11); text(l, M, y, B); page.drawLine({ start: { x: M + lw + 6, y: y - 2 }, end: { x: W - M, y: y - 2 }, thickness: 0.8 }); y -= 32; }
}

// One PDF per student: notice (when a limit is reached), Intervention Plan (when not satisfactory), then the WSLP.
export async function buildStudentWslp(PDFLib, st, opt) {
  const doc = await PDFLib.PDFDocument.create();
  const title = wslpOnlyFileName(st, opt.month).replace(/\.pdf$/, "");
  doc.setTitle(title); doc.setAuthor("Seaview Academy");
  doc.setSubject(`Written Student Learning Plan${st.satisfactory ? "" : ` and Intervention Plan ${st.ipCount}`}, ${opt.month}`);
  doc.setKeywords([`WSLP updated ${opt.month}`, st.satisfactory ? "Satisfactory" : `Intervention Plan ${st.ipCount}`]);
  if (limitReasons(st).length) await buildNotice(PDFLib, st, opt, doc);
  if (!st.satisfactory) await buildIntervention(PDFLib, st, opt, doc);
  await buildWslp(PDFLib, st, { ...opt, noEmail: true, revisionRecord: !!st.include, revised: !!st.include }, doc);
  return doc.save();
}

export async function buildWslpIpSummary(PDFLib, students, flags, opt) {
  const k = await pdfKit(PDFLib, `WSLP and Intervention Summary - ${opt.month}`);
  // Every student's WSLP details (start date, meeting date, courses, plan count, absences) for next month's import,
  // including students who got no PDF this month.
  k.doc.getInfoDict().set(PDFLib.PDFName.of("WSLPAll"), PDFLib.PDFHexString.fromText(JSON.stringify(students.map(st => wslpData(st, { ...opt, revised: !!st.include })))));
  k.title(`WSLP and Intervention Summary - ${opt.month}`, [opt.teacher && `Teacher: ${opt.teacher}`, `${students.length} students`].filter(Boolean).join("   |   "));
  const lim = students.filter(s => limitReasons(s).length);
  k.heading("Limit reached (notice added)", k.red);
  if (!lim.length) k.write("No student has reached 3 absences or a third consecutive Intervention Plan.");
  else k.table([0.25, 0.75], ["Student", "Why"], lim.map(s => [s.name, limitReasons(s).join("; ")]));
  const ip = students.filter(s => !s.satisfactory);
  k.heading("Intervention Plans this month", k.red);
  if (!ip.length) k.write("None: every student is making satisfactory progress.");
  else k.table([0.3, 0.15, 0.55], ["Student", "Plan number", "Strategies"], ip.map(s => [s.name, String(s.ipCount), STRATEGIES.filter(([x]) => s.plan.strategies.has(x)).map(([, t]) => t).join("; ") || "None chosen"]));
  k.heading("All students");
  k.table([0.28, 0.14, 0.14, 0.2, 0.24], ["Student", "Satisfactory", "IP number", "Absences (year)", "WSLP revised"], students.map(s => [s.name, s.satisfactory ? "Yes" : "No", s.satisfactory ? "-" : String(s.ipCount), String((s.absences || []).length), s.include ? "Yes" : "No"]));
  const notes = [...flags, ...students.flatMap(wslpWarnings)];
  k.heading("Notes to check");
  if (!notes.length) k.write("Nothing else to check.");
  for (const n of notes) k.write("- " + n, k.R, 9.5);
  return k.doc.save();
}


// ======================================================================================
// Hand-made WSLPs (this school year): Google Docs downloaded as PDF, Word .docx, or text.
// Reads the header (Student, Grade, Start Date) and each LIST OF COURSES table.
// ======================================================================================
const DATE_DUE = /^\s*\d{1,2}\/\d{1,2}\/\d{2,4}\s*$/;
const HEADER_WORDS = /^(course title|&|course code|\(cedars\)|course code \(cedars\)|credit|date due|date|due|certificated teacher|certificated|teacher|required course description\/syllabus|required course|description\/syllabus|text used for course|text used|for course|1st|2nd|semester|grade|estimated|weekly|instructional hours|instructional|hours|estimated weekly instructional hours)$/i;
const NUM = /^\s*\d*\.?\d+\s*$/;

function headerFields(text) {
  const grab = re => { const m = re.exec(text); return m ? m[1].trim() : ""; };
  let name = grab(/Student(?: Name)?\s*:\s*([^\n:]*?)(?=\s+Grade\s*:|\n|$)/i);
  const grade = grab(/\bGrade\s*:\s*([0-9K]{1,2})\b/i);
  const start = grab(/Start Date\s*:\s*(\d{1,2}\/\d{1,2}\/\d{2,4})/i);
  let meeting = grab(/WSLP Meeting Date\s*:[ \t]*([^\n]*)/i).replace(/\s+(Student|Grade|Certificated|Course|Birthdate|Estimated)\b.*$/i, "").trim();
  if (/^(grade|certificated)/i.test(name)) name = "";
  return { name, grade, startDate: start, meetingDate: meeting };
}
const fullYear = d => { const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec((d || "").trim()); if (!m) return d || ""; const y = m[3].length === 2 ? "20" + m[3] : m[3]; return `${m[1].padStart(2, "0")}/${m[2].padStart(2, "0")}/${y}`; };
function nameFromFile(fn) {
  return String(fn || "").split("/").pop().replace(/\.[a-z]+$/i, "").replace(/\b(copy of|updated|wslp|wlsp|written student learning plan|and intervention plan \d|intervention plan|\d{4}-\d{2,4}|\d{4}|january|february|march|april|may|june|july|august|september|october|november|december)\b/gi, " ")
    .replace(/[_\-]+/g, " ").replace(/\s+/g, " ").trim();
}
// "SV 26 Civics 04161" -> Civics / 04161; "SV HS 2026 Helwick Physical Contract: 1st Semester 8001" -> Helwick Physical Contract / 08001
function splitTitle(t) {
  t = String(t || "").trim();
  const m = /(?:^|[\s\-–])(?:WA)?(\d{4,5})\s*$/.exec(t) || /\b(?:WA)?(\d{5})\b/.exec(t);
  const code = m ? m[1].padStart(5, "0") : "";
  const course = cleanCourse(t.replace(/\b(?:WA)?\d{5}\b(?!\s*$)/, "")).replace(/[\s,;\-–]+$/, "").replace(/^[\s,;\-–]+/, "").trim();
  return { course, code };
}
// A student's name from a "Last, First" folder (as in a Google Drive download), otherwise from the file name.
function nameFromPath(path) {
  const parts = String(path || "").split("/").filter(Boolean);
  for (let i = parts.length - 2; i >= 0; i--) if (/^[A-Za-z' \-]+,\s*[A-Za-z' \-]+$/.test(parts[i].trim())) return parts[i].trim();
  const n = nameFromFile(path);
  return /\d/.test(n) || n.split(" ").length < 2 ? "" : n;
}

// Sequence parser for .docx / text: tokens are the cell texts in reading order (empty cells dropped).
export function parseManualTokens(lines, fileName) {
  const text = lines.join("\n"), hf = headerFields(text);
  if (!/LIST OF COURSES/i.test(text)) return null;   // not a WSLP (e.g. an MPR or a letter)
  const sections = [];
  let cur = null;
  const toks = lines.map(l => l.replace(/ /g, " ").trim());
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    const sm = /LIST OF COURSES\s*-\s*SEMESTER\s*(\d)/i.exec(t);
    if (sm) { cur = { sem: +sm[1], tokens: [] }; sections.push(cur); continue; }
    if (!cur) continue;
    if (/^Total Estimated hours/i.test(t)) { cur.tokens.push("__END__"); cur = null; continue; }
    if (t) cur.tokens.push(t);
  }
  const out = { 1: [], 2: [] };
  for (const sec of sections) {
    const hEnd = sec.tokens.findIndex(t => /instructional hours$/i.test(t));   // the header row ends with "...Instructional Hours"
    const T = sec.tokens.slice(hEnd + 1).filter(t => !HEADER_WORDS.test(t));
    const dates = T.map((t, i) => DATE_DUE.test(t) ? i : -1).filter(i => i >= 0);
    let prevEnd = 0;
    dates.forEach((di, n) => {
      // tokens between the previous row's text/grade and this date: [prev hours?] [title?] [credit?]
      const pre = T.slice(prevEnd, di);
      const row = { date: T[di].trim(), title: "", credit: "", teacher: "", grade: "", hours: "" };
      const nums = pre.filter(t => NUM.test(t)), words = pre.filter(t => !NUM.test(t) && t !== "__END__");
      if (nums.length >= 2) { row.credit = nums[nums.length - 1]; if (n) sec.rows[n - 1].hours = nums[0]; }
      else if (nums.length === 1) { if (parseFloat(nums[0]) <= 1.5 && NUM.test(pre[pre.length - 1] || "")) row.credit = nums[0]; else if (n) sec.rows[n - 1].hours = nums[0]; }
      row.title = words.join(" ");
      // after the date: teacher, "See Program of Studies", text used, grade
      let j = di + 1;
      const after = [];
      while (j < T.length && after.length < 4 && !DATE_DUE.test(T[j]) && T[j] !== "__END__") {
        if (NUM.test(T[j]) && after.length >= 2) break;
        after.push(T[j]); j++;
      }
      const isProg = t => /program of studies/i.test(t), isText = t => /edgenuity|online|textbook/i.test(t);
      row.teacher = after.find(t => !isProg(t) && !isText(t) && after.indexOf(t) === 0) || "";
      const gi = after.findIndex(isText);
      row.grade = gi >= 0 && after[gi + 1] ? after[gi + 1] : "";
      prevEnd = j;
      (sec.rows = sec.rows || []).push(row);
      if (n === dates.length - 1) { const tail = T.slice(j, T.indexOf("__END__", j) < 0 ? T.length : T.indexOf("__END__", j)); const h = tail.find(t => NUM.test(t)); if (h) row.hours = h; }
    });
    for (const r of sec.rows || []) {
      if (!r.title.trim()) continue;
      const { course, code } = splitTitle(r.title);
      out[sec.sem === 2 ? 2 : 1].push({ course, code, credit: r.credit.replace(/^\./, "0."), teacher: r.teacher, hours: parseFloat(r.hours) || 0,
        grade: /skyward/i.test(r.grade) ? "" : r.grade, standards: true, gradReq: true });
    }
  }
  const name = hf.name || nameFromPath(fileName);
  if (!name || (!out[1].length && !out[2].length)) return null;   // a blank template
  const sem = out[2].length ? 2 : 1;
  return { v: "manual", name, grade: hf.grade, startDate: hf.startDate, meetingDate: hf.meetingDate, revDate: "", month: "", semester: sem,
    courses: sem === 2 ? out[2] : out[1], sem1: out[1], removed: [], source: "hand-made WSLP", nameFromFile: !hf.name };
}

// Column parser for PDFs (Google Docs export): finds each table's columns from its header words.
async function parseManualPdf(pdfjsLib, bytes, fileName) {
  const pdf = await pdfjsLib.getDocument({ data: bytes.slice(0), verbosity: 0, isEvalSupported: false }).promise;
  const pages = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    const tc = await (await pdf.getPage(p)).getTextContent();
    pages.push(tc.items.filter(it => it.str && it.str.trim()).map(it => ({ str: it.str.replace(/ /g, " ").trim(), x: it.transform[4], y: it.transform[5], w: it.width })));
  }
  const allText = pages.map(items => groupLines(items, 2).map(l => l.items.map(i => i.str).join(" ")).join("\n")).join("\n");
  if (!/LIST OF COURSES/i.test(allText)) return null;
  const hf = headerFields(allText);
  const out = { 1: [], 2: [] };
  for (const items of pages) {
    const heads = items.filter(i => /LIST OF COURSES\s*-\s*SEMESTER\s*\d/i.test(i.str)).sort((a, b) => b.y - a.y);
    heads.forEach((h, hi) => {
      const sem = +/SEMESTER\s*(\d)/i.exec(h.str)[1];
      const lowest = hi + 1 < heads.length ? heads[hi + 1].y : -1;
      const totals = items.filter(i => /^Total/i.test(i.str) && i.y < h.y && i.y > lowest).sort((a, b) => b.y - a.y);
      const bottom = totals.length ? totals[0].y - 2 : lowest;
      const inT = items.filter(i => i.y < h.y && i.y > bottom);
      const firstDate = inT.filter(i => DATE_DUE.test(i.str)).sort((a, b) => b.y - a.y)[0];
      if (!firstDate) return;
      const band = inT.filter(i => i.y > firstDate.y + 4);   // the header row
      // Any word of each column heading (headings wrap differently in different exports)
      const groups = [/^(credit)$/i, /^(date|due|date due)$/i, /^(certifi|teacher)/i, /^(required|description|syllabus|course description)/i, /^(text|used|text used)/i, /^(1st|2nd|semester|grade)/i, /^(estimated|weekly|instructional|hours)/i];
      const xs = groups.map(re => { const f = band.filter(i => re.test(i.str)); return f.length ? Math.min(...f.map(i => i.x)) : null; });
      if (xs[1] == null) xs[1] = firstDate.x;
      for (let k = 0; k < xs.length; k++) if (xs[k] == null) {   // fill a missing column from its neighbours
        const a = xs.slice(0, k).reverse().findIndex(v => v != null), lo = a < 0 ? null : k - 1 - a;
        const b2 = xs.slice(k + 1).findIndex(v => v != null), hi = b2 < 0 ? null : k + 1 + b2;
        xs[k] = lo != null && hi != null ? xs[lo] + (xs[hi] - xs[lo]) * (k - lo) / (hi - lo) : lo != null ? xs[lo] + 55 * (k - lo) : xs[hi] - 55 * (hi - k);
      }
      if (xs[0] == null || xs.some(v => v == null || isNaN(v))) return;
      const edges = xs.map(v => v - 4);
      const colOf = i => { const c = i.x + Math.min(i.w, 30) / 2; let k = 0; while (k < edges.length && c >= edges[k]) k++; return k; };   // 0 title,1 credit,2 date,3 teacher,4 req,5 text,6 grade,7 hours
      const dates = inT.filter(i => colOf(i) === 2 && DATE_DUE.test(i.str)).sort((a, b) => b.y - a.y);
      dates.forEach((d, n) => {
        const topY = d.y + 6, botY = n + 1 < dates.length ? dates[n + 1].y + 6 : bottom;
        const cell = k => inT.filter(i => colOf(i) === k && i.y <= topY && i.y > botY).sort((a, b) => b.y - a.y || a.x - b.x).map(i => i.str).join(" ").trim();
        const title = cell(0);
        if (!title) return;
        const { course, code } = splitTitle(title);
        const g = cell(6);
        out[sem === 2 ? 2 : 1].push({ course, code, credit: cell(1).replace(/^\./, "0."), teacher: cell(3), hours: parseFloat(cell(7)) || 0, grade: /skyward/i.test(g) ? "" : g, standards: true, gradReq: true });
      });
    });
  }
  const name = hf.name || nameFromPath(fileName);
  if (!name || (!out[1].length && !out[2].length)) return null;   // a blank template
  const sem = out[2].length ? 2 : 1;
  return { v: "manual", name, grade: hf.grade, startDate: hf.startDate, meetingDate: hf.meetingDate, revDate: "", month: "", semester: sem,
    courses: sem === 2 ? out[2] : out[1], sem1: out[1], removed: [], source: "hand-made WSLP", nameFromFile: !hf.name };
}

async function docxLines(JSZip, bytes) {
  const z = await JSZip.loadAsync(bytes);
  const parts = Object.keys(z.files).filter(n => /^word\/(header\d*|document)\.xml$/.test(n)).sort((a, b) => (a.includes("header") ? 0 : 1) - (b.includes("header") ? 0 : 1));
  const lines = [];
  for (const p of parts) {
    const xml = await z.file(p).async("string");
    for (const para of xml.split(/<\/w:p>/)) {
      const t = [...para.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:tab\/>|<w:br\/>/g)].map(m => m[1] !== undefined ? m[1] : m[0] === "<w:br/>" ? "\n" : " ").join("");
      for (const piece of t.split("\n")) lines.push(piece.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'"));
    }
  }
  return lines;
}

// One earlier WSLP of any kind. Generated ones carry their own data; hand-made ones are read from the page.
export async function readAnyWslp(pdfjsLib, JSZip, fileName, bytes) {
  if (/(^|\/)unenrolled\//i.test(fileName)) return null;
  if (/\.pdf$/i.test(fileName)) {
    const d = await readPreviousWslp(pdfjsLib, bytes.slice(0)).catch(() => null);
    if (d && d.v !== 0) return d;
    const m = await parseManualPdf(pdfjsLib, bytes, fileName).catch(() => null);
    return m || d;
  }
  if (/\.docx$/i.test(fileName)) return parseManualTokens(await docxLines(JSZip, bytes), fileName);
  if (/\.txt$/i.test(fileName)) return parseManualTokens(new TextDecoder().decode(bytes).split(/\r?\n/), fileName);
  return null;
}


// ======================================================================================
// The teacher's tracking spreadsheet (.xlsx): "<Month> MPR sent" followed by a
// "Satisfactory/Unsatisfactory" column for each month. Gives each student's last
// recorded month and how many unsatisfactory months in a row led up to it.
// ======================================================================================
export async function readTrackingXlsx(JSZip, bytes, beforeMonth) {
  const z = await JSZip.loadAsync(bytes);
  const xml = async p => z.file(p) ? await z.file(p).async("string") : "";
  const dec = t => t.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'");
  const shared = [...(await xml("xl/sharedStrings.xml")).matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => dec([...m[1].matchAll(/<t[^>]*>([^<]*)<\/t>/g)].map(x => x[1]).join("")));
  const sheetName = Object.keys(z.files).filter(n => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort()[0];
  if (!sheetName) return null;
  const rows = [];
  for (const rm of (await xml(sheetName)).matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const row = [];
    for (const cm of rm[1].matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const col = [...cm[1]].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
      const v = /<v>([^<]*)<\/v>/.exec(cm[3] || ""), is = /<is>[\s\S]*?<t[^>]*>([^<]*)<\/t>/.exec(cm[3] || "");
      row[col] = /t="s"/.test(cm[2]) && v ? shared[+v[1]] : is ? dec(is[1]) : v ? dec(v[1]) : "";
    }
    rows.push(row);
  }
  if (!rows.length) return null;
  const head = rows[0].map(h => String(h || "").replace(/\s+/g, " ").trim());
  const meetCol = head.findIndex(h => /initial\s*wslp/i.test(h));
  const excelDate = v => { const n = Number(v); if (!/^\d+(\.\d+)?$/.test(String(v).trim()) || n < 30000 || n > 80000) return String(v || "").trim(); const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(n) * 864e5); return `${d.getUTCMonth() + 1}/${d.getUTCDate()}/${d.getUTCFullYear()}`; };
  const months = [];
  head.forEach((h, i) => {
    const m = /^(January|February|March|April|May|June|July|August|September|October|November|December)\b.*MPR/i.exec(h);
    if (!m) return;
    const sat = head.findIndex((x, j) => j > i && /satisfactory/i.test(x));
    if (sat > i && sat - i <= 3) months.push({ month: m[1][0].toUpperCase() + m[1].slice(1).toLowerCase(), col: sat });
  });
  if (!months.length) return null;
  const stop = beforeMonth ? months.findIndex(m => beforeMonth.startsWith(m.month)) : -1;
  const usable = stop >= 0 ? months.slice(0, stop) : months;
  const out = new Map();
  for (const row of rows.slice(1)) {
    const name = String(row[0] || "").trim();
    if (!name) continue;
    const vals = usable.map(m => ({ month: m.month, v: String(row[m.col] || "").trim().toLowerCase() })).filter(x => x.v);
    const meeting = meetCol >= 0 ? excelDate(row[meetCol]) : "";
    if (!vals.length) { if (meeting) out.set(nameKey(name), { name, meeting, history: [] }); continue; }
    const last = vals[vals.length - 1];
    let streak = 0;
    for (let i = vals.length - 1; i >= 0 && vals[i].v.startsWith("unsat"); i--) streak++;
    out.set(nameKey(name), { name, meeting, month: last.month, satisfactory: !last.v.startsWith("unsat"), ipCount: streak, history: vals.map(x => `${x.month}: ${x.v.startsWith("unsat") ? "Unsatisfactory" : "Satisfactory"}`) });
  }
  return out;
}

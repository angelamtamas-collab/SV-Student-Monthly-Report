# Seaview Student Monthly Report (MPR + Intervention Plan + WSLP)

Each month, one PDF per student, in this order:
1. **Monthly Progress Report (MPR)**: email block (student + family, subject `SV - MPR - <Month> Overviews`),
   grades, percent complete, pace goals, Satisfactory Yes/No, concerns, comments, signature.
2. **Intervention Plan**, only when the student is **not** making satisfactory progress (WAC 392-550-025(4)),
   laid out like the Seaview Intervention Plan form: Student Name, Grade, Month of, Date, Time of Meeting,
   the four strategy lines, Course of Study, Goal(s) for the Month, and signatures.
3. **Written Student Learning Plan (WSLP)**: the district WSLP form filled in for the school year
   (both semester tables once Semester 2 starts). When the student's schedule changed this month,
   a revision record comes first (courses added and removed, reason, WAC checklist, signatures).

Download layout:
```
MPR and WSLP DV <LastName> <Month Year>/
  <Student Name> - <Month Year>/
    Updated WSLP and MPR <Month Year> <Student Name>.pdf
  SUMMARY <Month Year>.pdf        (who needs an intervention plan, watch list, attendance)
  EMAIL LIST <Month Year>.pdf     (all ticked addresses, ready for BCC)
  WSLP CHANGES <Month Year>.pdf   (only when a WSLP was revised)
  VERIFICATION <Month Year>.txt
```

**Editable:** every part of the MPR, Intervention Plan and WSLP can be changed on the web page before you
build, and the MPR comment, Course of Study and Goal(s) boxes stay fillable in the downloaded PDF
(Adobe Reader or Preview).

**Rolling enrollment:** type each student's WSLP start date once. Next month, drop last month's PDFs or
.zip into step 1 and the start dates, CEDARS codes, credits, teachers, hours, dropped courses and the
Semester 1 course list carry forward. Nothing you type is ever replaced.

| You provide | Where it comes from |
| --- | --- |
| Edgenuity **Group Progress Overview**, saved as PDF | Courses, grades, percent complete, pace |
| Skyward **Information Report** (Attendance Detail + Family Members), PDF | Grade level, emails, attendance |
| Built in | `templates/WSLP_26-27_Template.pdf` (district WSLP form, printed start date removed for rolling enrollment) and the Seaview header |

## The web app
Open `app/index.html` in Chrome (or the GitHub Pages link once Pages is turned on for this repository:
Settings → Pages → Deploy from a branch → main, / (root)). It asks for the staff password. Everything
stays in the browser tab.

How the WSLP template lines up with WAC 392-550-025: `docs/WSLP_COMPLIANCE.md`. Rules: `docs/RULES.md`.

**This repository contains no student data, and it must stay that way.** See "Keeping it clean" below.

## Option B: with ChatGPT
Custom GPTs can no longer be created on personal ChatGPT accounts, so use a **Project**:
1. In ChatGPT, create a new Project named "Seaview MPR".
2. Open the Project's instructions and paste the whole of `AGENTS.md`.
3. Add `docs/RULES.md` and `examples/sample-comments.json` as Project files.
4. Start chats inside the Project. ChatGPT walks you through the web app step by step and
   helps write comments. It does not build the PDFs itself; the web app does.
OpenAI Codex reads `AGENTS.md` from this repository automatically.

## Option C: with Gemini
1. At gemini.google.com, open **Gem manager** and click **New Gem**. Name it "Seaview MPR".
2. Paste the whole of `AGENTS.md` into Instructions.
3. Under Knowledge, add `docs/RULES.md` and `examples/sample-comments.json`. Save.
4. Chat with the Gem; it guides you through the web app and helps write comments.
Gemini CLI reads `GEMINI.md` from this repository automatically.

## Option D: with Claude
Fork this repository, connect your fork to Claude (Settings → Connectors → GitHub, then install
the Claude GitHub App on your fork), and start a chat with the fork attached. `CLAUDE.md` makes
the assistant walk you through each month one question at a time, write the comments with you,
and hand back the finished folder.

`AGENTS.md`, `GEMINI.md` and `CLAUDE.md` hold the same instructions. If you change one, copy
the change into the other two.

## Option E: on your own Mac
One-time setup in **Terminal** (Applications → Utilities → Terminal). Paste each line, press Return:
```
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
brew install python poppler git
git clone https://github.com/<your-account>/<your-fork>.git ~/mpr
pip3 install -r ~/mpr/requirements.txt
```
Each month (put your exports in a folder such as `~/MPR-work/November`, never inside `~/mpr`):
```
cd ~/mpr
python3 mpr/run.py --edgenuity ~/MPR-work/November/progress.pdf --skyward ~/MPR-work/November/skyward.pdf --month "November 2026" --teacher YourLastName --date-taken 11/27/2026 --out ~/MPR-work/November
```
The first run checks your data, lists anything that needs your decision, and writes draft comments
to `~/MPR-work/November/comments.json`. Open that file in TextEdit, read and edit every comment,
save, then run the same command again to build the reports.

To use your own template, add `--template ~/path/to/your_template.pdf`.

## How each report is filled in
See `docs/RULES.md` (grades, pace goals, on-target checks, attendance rule, checkboxes).
To adjust any box for one student, add it to that student's entry in `comments.json`:
```
"Doe, Jane": {"comment": "...", "satisfactory": true, "concerns": ["time"], "exclude_courses": ["Geometry B"]}
```
Concern keys: `attendance`, `time`, `communications`, `wslp`, `graduation`.

## Keeping it clean (required)
- Never put exports, contact lists, `mpr_data.json`, `comments.json` or reports in the repository.
  `run.py` refuses to write inside it, and `.gitignore` blocks those file types.
- Before every push, run `python3 scripts/check_no_student_data.py --all`. It fails on email
  addresses, phone numbers, and data files.
- To run the check automatically on every commit:
  `printf '#!/bin/sh\npython3 scripts/check_no_student_data.py\n' > .git/hooks/pre-commit && chmod +x .git/hooks/pre-commit`
- The parsers ignore Skyward health alerts, birthdates and home addresses, and never print excused-absence reasons.
- Check district policy before using AI tools with student records.

## Contents
| Path | What it does |
| --- | --- |
| `AGENTS.md`, `GEMINI.md`, `CLAUDE.md` | The same assistant instructions for ChatGPT, Gemini and Claude |
| `app/index.html` | The WSLP Maker web app (one file, runs in any browser) |
| `mpr/run.py` | One command: exports in, reports out |
| `mpr/parse_edgenuity.py` | Reads the Edgenuity Group Progress Overview PDF |
| `mpr/parse_skyward.py` | Reads the Skyward Information Report PDF |
| `mpr/compute.py` | Applies the rules and lists flags for your review |
| `mpr/draft_comments.py` | Drafts a first-pass comment for each student |
| `mpr/build_reports.py` | Builds the PDFs, review PDF, zip and verification file |
| `scripts/check_no_student_data.py` | Blocks commits that contain student data |
| `docs/RULES.md` | How every field and checkbox is decided |
| `templates/` | The blank WSLP 26-27 template (used by the web app) and the MPR template |
| `examples/sample-comments.json` | Comment file format (fictional student) |

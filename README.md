# Seaview WSLP Maker (Written Student Learning Plan revisions)

Each Seaview student has one **Written Student Learning Plan (WSLP) for the school year**. When a
student's academic schedule changes to meet their academic needs (courses added, dropped or changed),
the WSLP Maker builds the revised plan. It is not a monthly report: monthly progress and intervention
plans stay on the Monthly Progress Report (MPR Maker, in the SV-MPR-pilot repository).

| You provide | Where it comes from | What it supplies |
| --- | --- | --- |
| Current courses | Edgenuity **Group Progress Overview**, saved as PDF | The student's current schedule |
| Student details + emails | Skyward **Information Report** (Family Members), PDF | Grade level, student and family emails |
| WSLP template | `templates/WSLP_26-27_Template.pdf` (built into the web app) | The district WSLP form |

Students enroll on a rolling basis, so you type each student's start date once; the app never fills it in or changes it.
Next time, drop the earlier updated WSLPs (PDFs or the .zip) into step 1 and every start date carries forward.
Once Semester 2 starts, each WSLP shows both terms: the Semester 1 courses (carried forward from the earlier WSLPs, with final grades) and the Semester 2 courses from Edgenuity.
At the end of Semester 1, build with "Fill in semester grades" ticked so the final grades carry into Semester 2.
You choose which students' plans are changing, untick courses that were dropped, tick courses that were
added (with their start dates), and check CEDARS codes, teachers, credits and weekly hours.

Each PDF is titled and named **`Updated WLSP <Month Year> <Student Name>.pdf`** and has:
1. **Revision Record**: email block (subject `SV - WLSP - Updated Written Student Learning Plan`),
   plan dates, revision date, total estimated weekly hours for all courses, reason for revision, every
   course with its change (Continuing, Added with start date, Removed), CEDARS code, credit, teacher,
   Required Course Description/Syllabus ("See Program of Studies", linked), Text Used for Course
   ("Edgenuity Online"), and whether it meets Washington learning standards and district graduation requirements, a checklist of the WAC 392-550-025(1)(d)
   elements, and teacher, student and guardian signature lines.
2. **The district WSLP form, filled in**: student, grade, teacher, full school email, total weekly hours,
   revision/meeting date, and the Semester 1 or Semester 2 course list. Semester grades are filled only
   if you tick "Fill in semester grades" at the end of a semester. Birthdate is left blank on purpose.

The folder `WLSP DV <YourLastName> <Month Year>` also holds a SUMMARY of what changed for each student
(and what still needs fixing), an EMAIL LIST for BCC, a combined REVIEW PDF and a VERIFICATION file.

How the template lines up with WAC 392-550-025, and what to fix on the district form: `docs/WSLP_COMPLIANCE.md`.

**This repository contains no student data, and it must stay that way.** See "Keeping it clean" below.

## Option A: the WSLP Maker web app (any browser, no AI account needed)
Open **https://angelamtamas-collab.github.io/WLSP/** (it asks for the staff password), upload your two
PDFs, pick the students whose plans are changing, record the changes, and download the finished folder. Everything stays in your browser tab. You can also download
`app/index.html` and double-click it to open it in Chrome.

The options below and the `mpr/` command-line scripts are carried over from the MPR pilot and still
build Monthly Progress Reports, not WSLPs. The WSLP web app is the supported way to build WSLP updates.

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

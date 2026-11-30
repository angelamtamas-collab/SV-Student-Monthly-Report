# Seaview WSLP and Intervention Plan (from the month's MPRs)

Run this **after** the month's Monthly Progress Reports are made (MPR Maker, SV-MPR-pilot). It does not
make MPRs. You give it:

| Input | What it supplies |
| --- | --- |
| This month's **MPR folder** (.zip) or MPR PDFs | Each student's courses, grades, percent complete, recipients, and whether the Satisfactory box is Yes or No |
| **Last month's updated WSLPs** (.zip or PDFs) | Start dates, CEDARS codes, credits, teachers, hours, Semester 1 courses, the Intervention Plan count and absences so far |
| **Your tracking spreadsheet** (.xlsx, optional) | Each month's Satisfactory/Unsatisfactory, so the first generated month numbers Intervention Plans correctly |
| or, this school year, **your hand-filled WSLPs** (PDF from Google Docs, Word .docx, or a .zip of them) | Student name, grade, start date and each semester's course list (title & CEDARS code, credit, teacher, hours). A whole Google Drive folder (.zip) works: student folders named "Last, First" give the name; the Unenrolled folder, blank and grade-level templates, MPRs and letters are skipped. Name spellings may differ slightly ("Madi"/"Madilyn"). Earlier absence dates and the Intervention Plan count aren't on the hand-filled form: type them on the student's card the first month. |
| **Skyward** Information Report with Attendance Detail (optional) | This month's Seaview absence dates |

It makes a PDF **only** for students who need one this month, all directly in one folder:
- `<Student Name> Updated WSLP <Month Year>.pdf` when the student's WSLP changed this month, or
- `<Student Name> Updated WSLP and Intervention Plan <n> <Month Year>.pdf` when the MPR is unsatisfactory.

Students with no WSLP change and a satisfactory MPR get no PDF. The folder's `SUMMARY <Month>.pdf` carries
every student's details (start date, meeting date, courses and codes, plan count, absences) into next
month, so keep the whole folder and add it in step 1 next time.

**Intervention Plan number (n):** 1, 2, 3 for consecutive unsatisfactory MPRs. A satisfactory MPR starts
the count over, so the next unsatisfactory month is Intervention Plan 1 again.

**Limit:** a student may have no more than **3 Seaview absences** (15 academic days) in the school year or
**3 consecutive unsatisfactory MPRs**. When either is reached the student is marked LIMIT REACHED in the
app and the summary, and a notice page (wording editable) is added to the front of their PDF.

Inside each PDF: the notice (if any), the Intervention Plan on the Seaview form (Student Name, Grade,
Month of, Date, Time of Meeting, the four strategies, Course of Study, Goal(s) for the Month, signatures),
then the WSLP (revision record first when the schedule changed, then the district form with both
semesters once Semester 2 starts). Everything is editable on the web page; the plan, course of study and
notice boxes stay fillable in the PDF.

The main folder also holds `SUMMARY <Month>.pdf` (limits, intervention plans, absences), `EMAIL LIST`
and `VERIFICATION`.

## The web app
Open `app/index.html` in Chrome (or GitHub Pages once it is turned on: Settings → Pages → Deploy from a
branch → main, / (root)). Staff password required. Everything stays in the browser tab.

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

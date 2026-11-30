# How each report is filled in

| Report field | Rule | Source |
| --- | --- | --- |
| Actual Grade | Edgenuity **Actual Grade** (AG): the grade on completed work, lowered when the student is behind pace. Never the Overall Grade. | Edgenuity |
| Grade | Letter for the Actual Grade: A 93+, A- 90, B+ 87, B 83, B- 80, C+ 77, C 73, C- 70, D+ 67, D 60, F below 60 | Calculated |
| Grade On Target? | Yes when the Actual Grade is 60% or above |
| Teacher changes (web app) | The teacher can type a new Actual Grade (e.g. extra credit); the report uses it and the review screen shows the Edgenuity grade beside it. A course marked Pass/Fail shows Pass or Fail and passes at 50%. | Teacher | Calculated |
| Percent Complete | % (Time), rounded | Edgenuity |
| Goal | Where the student should be today: %Time x Overall / Actual, capped at 100%. "On pace" when Actual equals Overall | Calculated |
| Completion On Target? | Yes when on pace or within 5 points of the goal | Calculated |
| Not started | 0% complete and no grade: "Not started", On Target No (teacher decides whether to keep it) | Edgenuity |
| Grade Level | Grade listed in Skyward | Skyward |
| Recipients | Student school email + every guardian email in Skyward | Skyward |
| Subject | SV - MPR - <Month> Overviews | Fixed |

## Proposed checkboxes (the teacher confirms)
- **Satisfactory progress: Yes** when the student is passing at least half (50%) of the courses on the report, per district policy. A course passes at 60% Actual Grade, or 50% if marked Pass/Fail. Not-started courses count as not passing. Pace does not affect it.
  and no more than a third of courses (minimum 1) are behind pace.
- **Attendance check-ins**: Seaview/ALE absences in Skyward this month.
- **Time engaged**: two or more courses behind pace (or the only courses behind).
- **On-time graduation**: a course not started, a failing course, or a senior behind in two or more courses.
- **Staff communications** and **WSLP / Intervention Plan**: only when the teacher says so.

## Attendance
- Seaview/ALE absences in Skyward → attendance concern, dates named in the comment.
- Skyward clean but Edgenuity attendance course AG below 90% → meets attendance requirements;
  comment reminds the student to post check-ins in Edgenuity; box unchecked.
- Other-school absences → flagged to the teacher only.
- Reasons for excused absences are never written into reports.

## Class summary (SUMMARY <Month>.pdf, web app)
Each download folder includes one summary for the teacher (not for families):
- **Intervention plan needed:** every student not making Satisfactory progress, with passing count
  and why (courses not passing, not started, Seaview/ALE absences).
- **Watch list:** Satisfactory students who are behind pace in any course.
- **Attendance:** absence dates and students who need to post Edgenuity check-ins.
- **Notes to check:** students missing from either export and students with no email recipients.
- **All students:** one line each with Satisfactory, passing count, courses behind and attendance.

## Email list (EMAIL LIST <Month>.pdf, web app)
Each download folder also includes an email list: every student and family address ticked in the
review step, and nothing else, separated by semicolons and with no duplicates, ready to copy
and paste into BCC.

## Updated WSLP (WSLP Maker web app)
The WSLP is a plan for the whole school year. It is revised only when a student's schedule changes.
| Field | Rule |
| --- | --- |
| File and PDF title | `Updated WLSP <Month Year> <Student Name>` (month of the revision) |
| Which students | Only the students the teacher ticks |
| Start date (rolling enrollment) | Typed by the teacher for each student. Never filled in, defaulted or changed by the app; kept when an export is re-uploaded. Printed on the revision record and in the Start Date box on every page of the district form (the template's printed 9/3/2026 was removed; the original is `templates/WSLP_26-27_Template_original.pdf`). Missing = flagged before building. |
| Import from earlier WSLPs | Step 1 accepts earlier "Updated WLSP ..." PDFs or the downloaded .zip (several at once; the newest revision of each student wins). Each PDF carries its data inside the file, so the next import brings back the start date, CEDARS codes, credits, teachers, weekly hours, standards answers and courses dropped earlier. It only fills blanks: a start date or anything typed is never replaced. PDFs made before this feature give back the start date only. |
| Title month | The month in every title, file and folder name is the month of the revision date (changing the revision date changes it). Each PDF's keywords also record "WLSP updated <Month Year>" and the exact revision date. |
| Added course start date | Typed by the teacher; blank until entered; flagged if missing. |
| Course changes | Unticked course = Removed (dated with the revision date). "Added now" = Added, with its start date. Everything else = Continuing. |
| Course list | Semester 1 (September to January, set by the revision date; the teacher can switch): this month's Edgenuity courses fill the Semester 1 table. Semester 2 (February to June): BOTH tables are filled, so the plan shows both terms. The Semester 1 table comes from the earlier WSLPs imported in step 1, with final Semester 1 grades when they were filled in; the teacher can edit, add or remove Semester 1 courses. This month's Edgenuity courses fill the Semester 2 table. The revision record lists Semester 1 and Semester 2 courses under their own headings. More than six courses in a term continue on an extra page. |
| CEDARS code | Taken from the end of the Edgenuity course name when present (e.g. `WA04101`); otherwise the teacher types it. Every course needs one. |
| Credit / teacher / weekly hours | 0.5 credit, the teacher's name and 5 hours per course by default, all editable. The revision record shows only the total estimated weekly hours for all courses, in its heading. |
| Description / text | Every Edgenuity course: Required Course Description/Syllabus = "See Program of Studies" (linked to the district Program of Studies); Text Used for Course = "Edgenuity Online". |
| Standards | "Meets WA learning standards" and "Meets district graduation requirements" default to Yes per course; untick when a course does not. |
| Semester grade column | Blank unless "Fill in semester grades" is ticked (end of semester). |
| Birthdate | Never filled in (birthdates are not copied from Skyward). |

## Intervention Plan count and limits
| Rule | How the app applies it |
| --- | --- |
| Satisfactory | Read from the ticked box on each MPR (if it can't be read, worked out from the grades and flagged). The teacher can change it. |
| Plan number | Unsatisfactory after an unsatisfactory month: last number + 1. After a satisfactory month (or no earlier record): 1. Re-running the same month does not count twice. |
| Absences | Each Seaview absence date counts once. Earlier dates come from last month's WSLP, this month's from Skyward. |
| Limit | 3 absences (15 academic days) in the school year, or a 3rd consecutive Intervention Plan: LIMIT REACHED flag plus an editable notice page at the front of the PDF. |

## Intervention Plan (Seaview form, WAC 392-550-025(4))
| Field | Rule |
| --- | --- |
| When | Added to the student's PDF whenever the MPR is not Satisfactory (the teacher has the final say) |
| Date / Time of Meeting | Typed by the teacher; must be within five school days of the monthly evaluation |
| Strategies | Four lines in the form's order; "Increase the frequency and time..." is proposed; at least one must be marked |
| Course of Study | Filled from the courses on the MPR (grade, percent complete, goal); editable |
| Goal(s) for the Month | Draft goals to the 27th of next month from failing, behind and not-started courses; editable |
| Signatures | Certificated Teacher; Student (as available) |

## Hand-filled WSLPs (2026-27)
| Field | How it is read |
| --- | --- |
| Student, Grade, Start Date | From the "Student:", "Grade:" and "Start Date:" boxes at the top of the form; if the name isn't there, from the file name |
| Courses | Each row of LIST OF COURSES - SEMESTER 1 / 2 that has a course title. "Course Title & Course Code" can hold both (a 5-digit code is split off). Empty rows are skipped. "See Skyward Transcript" in the grade column is left blank. |
| Matching | Student names match regardless of order or middle names ("Doe, Jane" = "Jane M. Doe"). Course names match loosely ("ELA 12A" = "English 12A", "PE" = "Physical Education"). |

## Start date and WSLP meeting date
| Field | Rule |
| --- | --- |
| Start date | Copied exactly as written on the earlier WSLP (e.g. "9/3/2026"), never reformatted or changed by the app. Only the teacher can change it. |
| WSLP meeting date | Copied exactly as written on the earlier WSLP (e.g. "9/2/26", "Sept. 1, 2026") and carried forward every month. If the WSLP has none, the "Initial WSLP Meet" column of the tracking sheet is used and marked for checking. A WSLP revision does not replace it; the revision date goes in the "Revised" box and on the revision record. |

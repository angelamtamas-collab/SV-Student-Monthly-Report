# Seaview WSLP and Intervention Plan (web app)

`index.html` is the whole app in one file: open it in Chrome, Edge, Firefox or Safari 17+,
from a web link or by double-clicking it. Teachers upload their Skyward report and Edgenuity
Group Progress PDF, review each student, and download the `WLSP DV <LastName> <Month Year>` folder
of revised WSLPs (`Updated WLSP <Month Year> <Student Name>.pdf`). The WSLP covers the school year;
teachers revise it only for students whose schedules change.

Everything runs inside the browser tab. No files are uploaded or stored anywhere.

Live site (GitHub Pages): https://angelamtamas-collab.github.io/WLSP/

## Changing the app
1. Edit the readable files in `source/` (`mpr-core.js` = parsing, rules, and the WSLP drawing in its last section;
   `app.js` = screens; `index.html` = page and styles).
2. Rebuild the single file: `python3 scripts/build_standalone.py`
3. Open `app/index.html` and test with real exports before sharing it.

The staff password is checked against a SHA-256 hash in `source/index.html` (search for `HASH`).
To change it, replace that hash with the hash of the new password and rebuild.

The WSLP template is `templates/WSLP_26-27_Template.pdf`; the build script embeds it. The text is
placed at fixed positions measured from that file (`WT` in `mpr-core.js`), so a new year's template
with a different layout needs those positions re-measured. The spelling used in titles and file
names is `DOC_LABEL` in `mpr-core.js`.

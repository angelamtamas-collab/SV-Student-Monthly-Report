#!/usr/bin/env python3
"""Build app/index.html (one self-contained file) from app/source/.

Edit the files in app/source/, then run:  python3 scripts/build_standalone.py
"""
import base64, re, pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = ROOT / "app" / "source"
OUT = ROOT / "app" / "index.html"

def b64(p): return base64.b64encode((SRC / p).read_bytes()).decode()
def text(p): return (SRC / p).read_text(encoding="utf-8")

html = text("index.html")

# Images -> data URIs
html = re.sub(r'<img src="(img/[^"]+\.png)"', lambda m: f'<img src="data:image/png;base64,{b64(m.group(1))}"', html)

# Classic libraries inline
import os
SIM = os.environ.get("SIMULATE_OLD_SAFARI") == "1"   # test only: remove the newer features first
SIM_JS = ("delete Promise.try; delete URL.parse; delete Math.sumPrecise; delete ReadableStream.prototype[Symbol.asyncIterator]; "
          "delete ReadableStream.prototype.values; delete Response.prototype.bytes; delete Blob.prototype.bytes; delete AbortSignal.any;\n") if SIM else ""
COMPAT = "" if os.environ.get("NO_COMPAT") == "1" else text("lib/compat.js")   # NO_COMPAT: test only
for lib in ("lib/compat.js", "lib/pdf-lib.min.js", "lib/jszip.min.js"):
    tag = f'<script src="{lib}"></script>'
    assert html.count(tag) == 1, tag
    body = (SIM_JS + COMPAT) if lib == "lib/compat.js" else text(lib)
    html = html.replace(tag, "<script>" + body + "\n</script>")

# Core module -> function scope
core = text("mpr-core.js")
exports = re.findall(r'^export (?:async function|function|const) (\w+)', core, flags=re.M)
core = re.sub(r'^export ', '', core, flags=re.M)

app = text("app.js")
head, rest = app.split("\n", 4)[:4], app.split("\n", 4)[4]
assert head[0].startswith("import * as pdfjsLib") and head[1].startswith("import * as core"), "app.js imports changed"
TEMPLATE = ROOT / "templates" / "WSLP_26-27_Template.pdf"
loader = 'if (!state.template) state.template = new Uint8Array(await (await fetch("../../templates/WSLP_26-27_Template.pdf")).arrayBuffer());'
assert rest.count(loader) == 1, "template loader changed"
rest = rest.replace(loader, 'if (!state.template) state.template = b64bytes(document.getElementById("tpl-wslp").textContent.trim());')
hloader = 'if (!state.header) state.header = new Uint8Array(await (await fetch("header.png")).arrayBuffer());'
rest = rest.replace(hloader, 'if (!state.header) state.header = b64bytes(document.getElementById("img-header").textContent.trim());')

module = (
    '\nconst b64bytes = s => { const bin = atob(s); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; };\n'
    'const blobUrl = id => URL.createObjectURL(new Blob([b64bytes(document.getElementById(id).textContent.trim())], { type: "text/javascript" }));\n'
    'const pdfjsLib = await import(blobUrl("lib-pdfjs"));\n'
    'pdfjsLib.GlobalWorkerOptions.workerSrc = blobUrl("lib-pdfjs-worker");\n'
    'const core = (() => {\n' + core + '\nreturn { ' + ", ".join(exports) + ' };\n})();\n' + rest
)
tag = '<script type="module" src="app.js"></script>'
assert html.count(tag) == 1
html = html.replace(tag,
    f'<script type="text/plain" id="lib-pdfjs">{b64("lib/pdf.min.js")}</script>\n'
    f'<script type="text/plain" id="lib-pdfjs-worker">{base64.b64encode((SIM_JS + COMPAT + chr(10) + text("lib/pdf.worker.min.js")).encode()).decode()}</script>\n'
    f'<script type="text/plain" id="img-header">{b64("header.png")}</script>\n'
    f'<script type="text/plain" id="tpl-wslp">{base64.b64encode(TEMPLATE.read_bytes()).decode()}</script>\n'
    f'<script type="module">{module}</script>')
OUT.write_text(html, encoding="utf-8")
print(f"Wrote {OUT.relative_to(ROOT)} ({OUT.stat().st_size // 1024} KB)")

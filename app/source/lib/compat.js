// Fills in newer JavaScript features that pdf.js uses but older Safari (and some older
// browsers) don't have yet. Loaded before pdf.js on the page and inside its worker.
(function (g) {
  if (!Promise.try) Promise.try = function (fn, ...args) { return new Promise(resolve => resolve(fn(...args))); };
  if (!Promise.withResolvers) Promise.withResolvers = function () { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
  if (g.URL && !URL.parse) URL.parse = function (u, base) { try { return base === undefined ? new URL(u) : new URL(u, base); } catch (e) { return null; } };
  if (!Math.sumPrecise) Math.sumPrecise = function (items) { let s = 0; for (const v of items) s += v; return s; };
  if (g.ReadableStream && !ReadableStream.prototype[Symbol.asyncIterator]) {
    const iterate = async function* () {
      const reader = this.getReader();
      try { for (;;) { const { done, value } = await reader.read(); if (done) return; yield value; } }
      finally { try { reader.releaseLock(); } catch (e) {} }
    };
    ReadableStream.prototype[Symbol.asyncIterator] = iterate;
    if (!ReadableStream.prototype.values) ReadableStream.prototype.values = iterate;
  }
  if (g.Response && !Response.prototype.bytes) Response.prototype.bytes = async function () { return new Uint8Array(await this.arrayBuffer()); };
  if (g.Blob && !Blob.prototype.bytes) Blob.prototype.bytes = async function () { return new Uint8Array(await this.arrayBuffer()); };
  if (g.AbortSignal && !AbortSignal.any) AbortSignal.any = function (signals) {
    const c = new AbortController();
    for (const s of signals) { if (s.aborted) { c.abort(s.reason); break; } s.addEventListener("abort", () => c.abort(s.reason), { once: true }); }
    return c.signal;
  };
  if (!Array.prototype.findLast) Array.prototype.findLast = function (fn, t) { for (let i = this.length - 1; i >= 0; i--) if (fn.call(t, this[i], i, this)) return this[i]; };
  if (!Array.prototype.findLastIndex) Array.prototype.findLastIndex = function (fn, t) { for (let i = this.length - 1; i >= 0; i--) if (fn.call(t, this[i], i, this)) return i; return -1; };
  if (!Array.prototype.at) Array.prototype.at = function (n) { n = Math.trunc(n) || 0; if (n < 0) n += this.length; return this[n]; };
  if (!g.structuredClone) g.structuredClone = v => JSON.parse(JSON.stringify(v));
})(typeof globalThis !== "undefined" ? globalThis : self);

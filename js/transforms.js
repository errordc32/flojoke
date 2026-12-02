/* Axis transforms: linear, log and biexponential (arcsinh). Axis settings are in raw units. */
(function (FJ) {
  'use strict';
  const SUP = { '-': '⁻', 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹' };
  const sup = s => String(s).split('').map(c => SUP[c] || c).join('');
  const LOG_FLOOR = 1e-3;

  function fwd(t, v) {
    if (t.type === 'log') return Math.log10(v > LOG_FLOOR ? v : LOG_FLOOR);
    if (t.type === 'asinh') return Math.asinh(v / t.cofactor);
    return v;
  }
  function inv(t, u) {
    if (t.type === 'log') return Math.pow(10, u);
    if (t.type === 'asinh') return t.cofactor * Math.sinh(u);
    return u;
  }

  // Maps raw values to pixels along [p0, p1] (p1 < p0 is fine for a y axis).
  function scale(t, p0, p1) {
    const a = fwd(t, t.min), b = fwd(t, t.max);
    const k = (p1 - p0) / (b - a || 1);
    return {
      t, p0, p1, a, b,
      toPix: v => p0 + (fwd(t, v) - a) * k,
      fromPix: p => inv(t, a + (p - p0) / k),
      pixToT: p => a + (p - p0) / k,
    };
  }

  function niceStep(range, n) {
    const raw = range / n;
    const p = Math.pow(10, Math.floor(Math.log10(raw)));
    const f = raw / p;
    return (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * p;
  }
  function fmtLin(v) {
    const a = Math.abs(v);
    if (a >= 1e6) return +(v / 1e6).toFixed(1) + 'M';
    if (a >= 1e3) return +(v / 1e3).toFixed(1) + 'K';
    return String(+v.toFixed(2));
  }

  function linTicks(min, max, n) {
    const out = [];
    const st = niceStep(max - min || 1, n || 5);
    for (let v = Math.ceil(min / st) * st; v <= max + st * 1e-9; v += st) {
      const x = Math.abs(v) < st * 1e-9 ? 0 : v;
      out.push({ v: x, label: fmtLin(x), major: true });
    }
    return out;
  }

  function ticks(t) {
    if (t.type === 'lin') return linTicks(t.min, t.max, 5);
    const dec = (s, e) => (s < 0 ? '-' : '') + '10' + sup(e);
    const out = [];
    if (t.type === 'log') {
      const lo = Math.max(t.min, LOG_FLOOR);
      for (let e = Math.floor(Math.log10(lo)); e <= Math.ceil(Math.log10(t.max)); e++) {
        for (let m = 1; m < 10; m++) {
          const v = m * Math.pow(10, e);
          if (v < lo * (1 - 1e-9) || v > t.max * (1 + 1e-9)) continue;
          out.push({ v, label: m === 1 ? dec(1, e) : '', major: m === 1 });
        }
      }
      return out;
    }
    if (t.min <= 0 && t.max >= 0) out.push({ v: 0, label: '0', major: true });
    for (const s of [1, -1]) {
      for (let e = 0; e <= 9; e++) {
        for (let m = 1; m < 10; m++) {
          const v = s * m * Math.pow(10, e);
          if (v < t.min || v > t.max) continue;
          out.push({ v, label: m === 1 ? dec(s, e) : '', major: m === 1 });
        }
      }
    }
    return out;
  }

  FJ.tx = { fwd, inv, scale, ticks, linTicks, fmtLin };
})(typeof window !== 'undefined' ? (window.FJ = window.FJ || {}) : (globalThis.FJ = globalThis.FJ || {}));

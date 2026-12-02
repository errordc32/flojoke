/* Canvas rendering: pseudocolor / dot plots, histograms and axes. */
(function (FJ) {
  'use strict';
  const T = FJ.tx;
  const MARGIN = { l: 72, r: 16, t: 16, b: 56 };
  const FONT = '11px -apple-system, "Segoe UI", Roboto, sans-serif';

  const CMAPS = {
    classic: [[0, 20, 40, 200], [0.25, 0, 170, 255], [0.5, 40, 210, 70], [0.75, 255, 215, 0], [1, 230, 20, 20]],
    viridis: [[0, 68, 1, 84], [0.25, 59, 82, 139], [0.5, 33, 145, 140], [0.75, 94, 201, 98], [1, 253, 231, 37]],
    inferno: [[0, 30, 10, 80], [0.33, 150, 30, 110], [0.66, 240, 110, 40], [1, 250, 240, 150]],
    gray: [[0, 190, 190, 190], [1, 0, 0, 0]],
  };
  const lutCache = {};
  function lut(name) {
    if (lutCache[name]) return lutCache[name];
    const st = CMAPS[name] || CMAPS.classic;
    const out = new Uint8Array(256 * 3);
    for (let i = 0; i < 256; i++) {
      const p = i / 255;
      let k = 0;
      while (k < st.length - 2 && p > st[k + 1][0]) k++;
      const a = st[k], b = st[k + 1], f = (p - a[0]) / (b[0] - a[0] || 1);
      for (let j = 0; j < 3; j++) out[i * 3 + j] = Math.round(a[j + 1] + (b[j + 1] - a[j + 1]) * f);
    }
    return (lutCache[name] = out);
  }

  function setup(cv, w, h) {
    const dpr = window.devicePixelRatio || 1;
    cv.style.width = w + 'px';
    cv.style.height = h + 'px';
    const W = Math.round(w * dpr), H = Math.round(h * dpr);
    if (cv.width !== W) cv.width = W;
    if (cv.height !== H) cv.height = H;
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    return { ctx, dpr };
  }

  function makeView(w, h, xT, yT, isHist) {
    const g = { w, h, x0: MARGIN.l, x1: w - MARGIN.r, y0: h - MARGIN.b, y1: MARGIN.t };
    return { g, sx: T.scale(xT, g.x0, g.x1), sy: isHist ? null : T.scale(yT, g.y0, g.y1), isHist };
  }

  function boxBlur(src, W, H, r) {
    const tmp = new Float32Array(W * H), out = new Float32Array(W * H), n = 2 * r + 1;
    const cl = (v, m) => (v < 0 ? 0 : v > m ? m : v);
    for (let y = 0; y < H; y++) {
      const row = y * W;
      let s = 0;
      for (let x = -r; x <= r; x++) s += src[row + cl(x, W - 1)];
      for (let x = 0; x < W; x++) {
        tmp[row + x] = s / n;
        s += src[row + cl(x + r + 1, W - 1)] - src[row + cl(x - r, W - 1)];
      }
    }
    for (let x = 0; x < W; x++) {
      let s = 0;
      for (let y = -r; y <= r; y++) s += tmp[cl(y, H - 1) * W + x];
      for (let y = 0; y < H; y++) {
        out[y * W + x] = s / n;
        s += tmp[cl(y + r + 1, H - 1) * W + x] - tmp[cl(y - r, H - 1) * W + x];
      }
    }
    return out;
  }

  function drawDensity(ctx, view, spec, dpr) {
    const { g, sx, sy } = view;
    const W = Math.max(1, Math.round((g.x1 - g.x0) * dpr)), H = Math.max(1, Math.round((g.y0 - g.y1) * dpr));
    const { X, Y, idx } = spec;
    const counts = new Float32Array(W * H);
    const tx = sx.t, ty = sy.t, ax = sx.a, ay = sy.a, kx = W / (sx.b - sx.a), ky = H / (sy.b - sy.a);
    for (let j = 0; j < idx.length; j++) {
      const i = idx[j];
      let px = Math.floor((T.fwd(tx, X[i]) - ax) * kx), py = Math.floor((T.fwd(ty, Y[i]) - ay) * ky);
      if (!(px >= 0)) px = 0; else if (px >= W) px = W - 1;
      if (!(py >= 0)) py = 0; else if (py >= H) py = H - 1;
      counts[(H - 1 - py) * W + px]++;
    }
    const img = ctx.createImageData(W, H);
    const d = img.data;
    d.fill(255);
    if (spec.plotType === 'dot') {
      for (let k = 0; k < counts.length; k++) if (counts[k] > 0) { d[k * 4] = 25; d[k * 4 + 1] = 25; d[k * 4 + 2] = 35; }
    } else {
      const r = Math.max(1, Math.round(1.5 * dpr));
      const sm = boxBlur(boxBlur(counts, W, H, r), W, H, r);
      let mx = 0;
      for (let k = 0; k < counts.length; k++) if (counts[k] > 0 && sm[k] > mx) mx = sm[k];
      const L = lut(spec.cmap), lm = Math.log1p(mx) || 1;
      for (let k = 0; k < counts.length; k++) {
        if (!(counts[k] > 0)) continue;
        const c = Math.min(255, Math.round((255 * Math.log1p(sm[k])) / lm)) * 3;
        d[k * 4] = L[c]; d[k * 4 + 1] = L[c + 1]; d[k * 4 + 2] = L[c + 2];
      }
    }
    ctx.putImageData(img, Math.round(g.x0 * dpr), Math.round(g.y1 * dpr));
  }

  function histogram(X, idx, sx, nb) {
    const c = new Float64Array(nb), k = nb / (sx.b - sx.a), t = sx.t;
    for (let j = 0; j < idx.length; j++) {
      let b = Math.floor((T.fwd(t, X[idx[j]]) - sx.a) * k);
      if (!(b >= 0)) b = 0; else if (b >= nb) b = nb - 1;
      c[b]++;
    }
    return c;
  }
  function smooth(c) {
    const w = [1, 2, 3, 2, 1], out = new Float64Array(c.length);
    for (let i = 0; i < c.length; i++) {
      let s = 0, ws = 0;
      for (let k = -2; k <= 2; k++) { const j = i + k; if (j >= 0 && j < c.length) { s += c[j] * w[k + 2]; ws += w[k + 2]; } }
      out[i] = s / ws;
    }
    return out;
  }
  const maxOf = a => { let m = 0; for (let i = 0; i < a.length; i++) if (a[i] > m) m = a[i]; return m; };

  function drawHist(ctx, view, spec) {
    const { g, sx } = view, nb = 256;
    const norm = spec.series.length > 1;
    const hs = spec.series.map(s => {
      let h = histogram(s.X, s.idx, sx, nb);
      if (spec.smooth) h = smooth(h);
      if (norm) { const m = maxOf(h) || 1; h = h.map(v => (v / m) * 100); }
      return h;
    });
    const ymax = norm ? 105 : Math.max(1, ...hs.map(maxOf)) * 1.05;
    view.hy = { max: ymax, norm };
    const bw = (g.x1 - g.x0) / nb, hgt = g.y0 - g.y1;
    hs.forEach((h, si) => {
      const col = spec.series[si].color;
      ctx.beginPath();
      ctx.moveTo(g.x0, g.y0);
      for (let b = 0; b < nb; b++) ctx.lineTo(g.x0 + (b + 0.5) * bw, g.y0 - (h[b] / ymax) * hgt);
      ctx.lineTo(g.x1, g.y0);
      ctx.closePath();
      ctx.globalAlpha = norm ? 0.12 : 0.3;
      ctx.fillStyle = col;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.4;
      ctx.stroke();
    });
    if (norm) {
      ctx.font = FONT;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'top';
      spec.series.forEach((s, i) => {
        const y = g.y1 + 6 + i * 15;
        ctx.fillStyle = 'rgba(255,255,255,.85)';
        const w = ctx.measureText(s.label).width;
        ctx.fillRect(g.x1 - 22 - w, y - 1, w + 18, 14);
        ctx.fillStyle = s.color;
        ctx.fillRect(g.x1 - 14, y + 3, 8, 8);
        ctx.fillStyle = '#222';
        ctx.fillText(s.label, g.x1 - 18, y);
      });
    }
  }

  function placeTicks(ticks, toPix, lo, hi, draw) {
    const pr = t => (t.v === 0 ? 0 : t.major ? 1 : 2);
    const sorted = ticks.slice().sort((a, b) => pr(a) - pr(b) || Math.abs(b.v) - Math.abs(a.v));
    const tickPix = [], labelPix = [];
    for (const t of sorted) {
      const p = toPix(t.v);
      if (p < Math.min(lo, hi) - 0.5 || p > Math.max(lo, hi) + 0.5) continue;
      if (tickPix.some(q => Math.abs(q - p) < 3)) continue;
      tickPix.push(p);
      let label = t.label;
      if (label && labelPix.some(q => Math.abs(q - p) < 28)) label = '';
      if (label) labelPix.push(p);
      draw(Math.round(p) + 0.5, t.major, label);
    }
  }

  function drawAxes(ctx, view, spec) {
    const { g, sx, sy } = view;
    ctx.strokeStyle = '#2b2f36';
    ctx.lineWidth = 1;
    ctx.strokeRect(g.x0 + 0.5, g.y1 + 0.5, g.x1 - g.x0, g.y0 - g.y1);
    ctx.font = FONT;
    ctx.fillStyle = '#2b2f36';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    placeTicks(T.ticks(sx.t), sx.toPix, g.x0, g.x1, (p, major, label) => {
      ctx.beginPath(); ctx.moveTo(p, g.y0 + 1); ctx.lineTo(p, g.y0 + (major ? 6 : 3)); ctx.stroke();
      if (label) ctx.fillText(label, p, g.y0 + 9);
    });
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    const yt = sy ? T.ticks(sy.t) : T.linTicks(0, view.hy.max, 5);
    const ypix = sy ? sy.toPix : v => g.y0 - (v / view.hy.max) * (g.y0 - g.y1);
    placeTicks(yt, ypix, g.y0, g.y1, (p, major, label) => {
      ctx.beginPath(); ctx.moveTo(g.x0, p); ctx.lineTo(g.x0 - (major ? 6 : 3), p); ctx.stroke();
      if (label) ctx.fillText(label, g.x0 - 9, p);
    });
    ctx.font = '600 12px -apple-system, "Segoe UI", Roboto, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(spec.xLabel, (g.x0 + g.x1) / 2, g.h - 12);
    ctx.save();
    ctx.translate(16, (g.y0 + g.y1) / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textBaseline = 'middle';
    ctx.fillText(sy ? spec.yLabel : view.hy.norm ? '% of Max' : 'Count', 0, 0);
    ctx.restore();
  }

  function draw(cv, view, spec) {
    const { ctx, dpr } = setup(cv, view.g.w, view.g.h);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, view.g.w, view.g.h);
    if (view.isHist) drawHist(ctx, view, spec);
    else drawDensity(ctx, view, spec, dpr);
    drawAxes(ctx, view, spec);
  }

  FJ.plot = { setup, makeView, draw, CMAPS, FONT };
})(window.FJ = window.FJ || {});

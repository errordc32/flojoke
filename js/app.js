/* Flojoke application: state, UI, gating interaction. */
(function () {
  'use strict';
  const FJ = window.FJ, T = FJ.tx, G = FJ.gates, EDGE = G.EDGE;
  const $ = (s, r) => (r || document).querySelector(s);
  const PALETTE = ['#2563eb', '#dc2626', '#16a34a', '#9333ea', '#ea580c', '#0891b2', '#db2777', '#65a30d'];
  const ICONS = { rect: '▭', polygon: '⬠', range: '↔', quad: '✚' };

  const S = {
    samples: [], gates: [], axes: {}, compOn: true,
    cur: { sid: null, pop: 'root', x: null, y: null, plot: 'pseudo', tool: 'pointer', sel: null, cmap: 'classic', overlay: false, smooth: true },
  };
  let view = null, draft = null, drag = null, sidN = 0, gateN = 0, rangeY = {};

  /* ---------- helpers ---------- */
  function h(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (k === 'class') e.className = v;
      else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v);
    }
    kids.flat(Infinity).forEach(k => k != null && e.append(k instanceof Node ? k : String(k)));
    return e;
  }
  const fmtN = n => (n == null ? '–' : Math.round(n).toLocaleString());
  const fmtP = p => (isFinite(p) ? p.toFixed(p < 1 ? 2 : 1) : '–');
  const fmtV = v => (v == null || !isFinite(v) ? '–' : Math.abs(v) >= 100 ? Math.round(v).toLocaleString() : v.toFixed(2));
  const clone = o => JSON.parse(JSON.stringify(o));
  const curSample = () => S.samples.find(s => s.id === S.cur.sid) || null;
  const gateById = id => S.gates.find(g => g.id === id);
  const pop = (s, gid) => G.population(s, gid, S.gates);
  const popName = gid => (gid === 'root' ? 'All Events' : (gateById(gid) || {}).name || '?');
  function chLabel(s, name) { const c = s && s.ch[name]; return c && c.label ? `${c.name} :: ${c.label}` : name; }
  function shortLabel(s, name) { const c = s && s.ch[name]; return (c && c.label) || name.replace(/^Comp-/, ''); }
  function parentCount(s, gid) { return gid === 'root' ? s.nEvents : pop(s, gateById(gid).parent).length; }
  function invalidate() { S.samples.forEach(s => { s.cache.clear(); s.statCache.clear(); }); }
  function download(blob, name) {
    const a = h('a', { href: URL.createObjectURL(blob), download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  let toastTimer;
  function toast(msg, err) {
    const t = $('#toast');
    t.textContent = msg; t.className = 'show' + (err ? ' err' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.className = ''), err ? 6000 : 2800);
  }

  /* ---------- samples ---------- */
  function extent(data) {
    const n = data.length, step = Math.max(1, Math.floor(n / 20000)), v = [];
    let max = -Infinity;
    for (let i = 0; i < n; i++) if (data[i] > max) max = data[i];
    for (let i = 0; i < n; i += step) if (isFinite(data[i])) v.push(data[i]);
    v.sort((a, b) => a - b);
    return { lo: v.length ? v[Math.floor(v.length * 0.001)] : 0, max: isFinite(max) ? max : 1 };
  }
  function defaultAxis(c) {
    const n = c.name.toUpperCase(), { lo, max } = extent(c.data);
    const top = c.range > 0 ? c.range : Math.max(max, 1);
    if (/TIME/.test(n)) return { type: 'lin', min: 0, max: Math.max(max, 1), cofactor: 150 };
    if (/^(FSC|SSC|FS|SS)/.test(n)) return { type: 'lin', min: Math.min(0, lo), max: top, cofactor: 150 };
    if (c.logAmp) return { type: 'log', min: 1, max: top, cofactor: 150 };
    const cof = Math.max(0.5, Math.round(top / 1750));
    return { type: 'asinh', min: Math.min(-cof, Math.round(lo * 1.3)), max: top, cofactor: cof };
  }
  function prepare(s) {
    FJ.compensate(s, S.compOn);
    if (s.compError) toast(`${s.name}: compensation not applied (${s.compError})`, true);
    s.ch = {};
    s.channels.forEach(c => (s.ch[c.name] = c));
    if (!s.all) { s.all = new Uint32Array(s.nEvents); for (let i = 0; i < s.nEvents; i++) s.all[i] = i; }
    s.cache = new Map(); s.statCache = new Map();
    s.channels.forEach(c => { if (!S.axes[c.name]) S.axes[c.name] = defaultAxis(c); });
  }
  function addSample(s) {
    s.id = 's' + ++sidN;
    prepare(s);
    S.samples.push(s);
    if (!S.cur.sid) selectSample(s.id); else renderAll();
  }
  async function loadFiles(files) {
    for (const f of files) {
      if (/\.json$/i.test(f.name)) { openWorkspace(f); continue; }
      try { addSample(FJ.parseFCS(await f.arrayBuffer(), f.name)); }
      catch (e) { toast(`Could not read ${f.name}: ${e.message}`, true); }
    }
  }
  function selectSample(id) { S.cur.sid = id; draft = null; fixSelection(); renderAll(); }
  function removeSample(id) {
    S.samples = S.samples.filter(s => s.id !== id);
    if (S.cur.sid === id) S.cur.sid = S.samples.length ? S.samples[0].id : null;
    fixSelection(); renderAll();
  }
  function fixSelection() {
    const s = curSample();
    if (!s) return;
    if (S.cur.pop !== 'root' && !gateById(S.cur.pop)) S.cur.pop = 'root';
    const names = s.channels.map(c => c.name);
    const find = re => names.find(n => re.test(n));
    if (!names.includes(S.cur.x)) S.cur.x = find(/^FSC-A$/i) || find(/^FS/i) || names[0];
    if (!names.includes(S.cur.y)) S.cur.y = find(/^SSC-A$/i) || find(/^SS/i) || names[1] || names[0];
  }

  /* ---------- navigation ---------- */
  function navigate(gid) {
    S.cur.pop = gid; S.cur.sel = null; draft = null;
    const kid = G.children(S.gates, gid)[0];
    const s = curSample();
    if (kid && s && s.ch[kid.xCh]) {
      S.cur.x = kid.xCh;
      if (kid.type === 'range') S.cur.plot = 'hist';
      else if (s.ch[kid.yCh]) { S.cur.y = kid.yCh; if (S.cur.plot === 'hist') S.cur.plot = 'pseudo'; }
    }
    renderAll();
  }

  /* ---------- rendering ---------- */
  function renderAll() { renderSamples(); renderTree(); renderControls(); renderPlot(); renderStats(); }

  function renderSamples() {
    const ul = $('#samples');
    ul.innerHTML = '';
    if (!S.samples.length) { ul.append(h('li', { class: 'muted small' }, 'Drop .fcs files anywhere')); return; }
    S.samples.forEach(s => ul.append(h('li', { class: s.id === S.cur.sid ? 'active' : '', title: s.name, onclick: () => selectSample(s.id) },
      h('span', { class: 'sname' }, s.name.replace(/\.fcs$/i, '')),
      h('span', { class: 'scount' }, fmtN(s.nEvents)),
      h('button', { class: 'x', title: 'Remove sample', onclick: e => { e.stopPropagation(); removeSample(s.id); } }, '×'))));
  }

  function renderTree() {
    const box = $('#tree'), s = curSample();
    box.innerHTML = '';
    if (!s) return;
    const row = (gid, depth) => {
      const g = gateById(gid), n = pop(s, gid).length;
      const pct = gid === 'root' ? null : (100 * n) / (parentCount(s, gid) || 1);
      const cls = ['trow', S.cur.pop === gid ? 'active' : '', S.cur.sel === gid ? 'sel' : ''].join(' ');
      box.append(h('div', { class: cls, style: `padding-left:${8 + depth * 16}px`, onclick: () => navigate(gid) },
        h('span', { class: 'ticon' }, g ? ICONS[g.type] : '◉'),
        h('span', { class: 'tname', title: g ? g.name + ' (double-click to rename)' : '', ondblclick: e => { if (g) { e.stopPropagation(); renameGate(g); } } }, popName(gid)),
        pct != null ? h('span', { class: 'tpct' }, fmtP(pct) + '%') : null,
        h('span', { class: 'tcount' }, fmtN(n)),
        g ? h('button', { class: 'x', title: 'Delete gate', onclick: e => { e.stopPropagation(); deleteGate(g.id); } }, '×') : null));
      G.children(S.gates, gid).forEach(c => row(c.id, depth + 1));
    };
    row('root', 0);
  }

  function renderControls() {
    const s = curSample(), isHist = S.cur.plot === 'hist';
    const fill = (sel, val) => {
      sel.innerHTML = '';
      if (s) s.channels.forEach(c => sel.append(h('option', { value: c.name, selected: c.name === val }, chLabel(s, c.name))));
    };
    fill($('#sel-x'), S.cur.x);
    fill($('#sel-y'), S.cur.y);
    $('#sel-y').disabled = isHist;
    $('#btn-axis-y').disabled = isHist;
    $('#sel-plot').value = S.cur.plot;
    $('#sel-cmap').value = S.cur.cmap;
    $('#cmap-wrap').classList.toggle('hidden', S.cur.plot !== 'pseudo');
    $('#hist-opts').classList.toggle('hidden', !isHist);
    $('#chk-overlay').checked = S.cur.overlay;
    $('#chk-smooth').checked = S.cur.smooth;
    const allowed = isHist ? ['pointer', 'range'] : ['pointer', 'rect', 'polygon', 'quad'];
    if (!allowed.includes(S.cur.tool)) S.cur.tool = 'pointer';
    document.querySelectorAll('[data-tool]').forEach(b => {
      b.classList.toggle('on', b.dataset.tool === S.cur.tool);
      b.classList.toggle('hidden', !allowed.includes(b.dataset.tool));
    });
    const crumbs = $('#crumbs');
    crumbs.innerHTML = '';
    if (s) {
      const chain = [];
      for (let id = S.cur.pop; id; id = id === 'root' ? null : gateById(id).parent) chain.unshift(id);
      chain.forEach((id, i) => {
        if (i) crumbs.append(h('span', { class: 'sep' }, '›'));
        crumbs.append(h('a', { onclick: () => navigate(id), class: i === chain.length - 1 ? 'cur' : '' }, popName(id)));
      });
    }
    const hints = {
      pointer: 'Click a gate to select it · drag to move · drag handles to reshape · double-click to open its population · Del deletes',
      rect: 'Drag to draw a rectangle gate',
      polygon: 'Click to add vertices · double-click or click the first vertex to close · Esc cancels',
      quad: 'Click to place the quadrant center',
      range: 'Drag horizontally to draw a range gate',
    };
    $('#hint').textContent = s ? hints[S.cur.tool] : '';
  }

  function renderPlot() {
    const s = curSample();
    $('#empty').classList.toggle('hidden', !!s);
    $('#plot-area').classList.toggle('hidden', !s);
    if (!s) { view = null; return; }
    const wrap = $('#plotwrap');
    const side = Math.floor(Math.max(320, Math.min(wrap.clientWidth - 8, wrap.clientHeight - 8, 900)));
    const isHist = S.cur.plot === 'hist';
    view = FJ.plot.makeView(side, side, S.axes[S.cur.x], isHist ? null : S.axes[S.cur.y], isHist);
    const idx = pop(s, S.cur.pop);
    const spec = { plotType: S.cur.plot, cmap: S.cur.cmap, smooth: S.cur.smooth, xLabel: chLabel(s, S.cur.x), yLabel: isHist ? '' : chLabel(s, S.cur.y) };
    if (isHist) {
      spec.series = S.cur.overlay
        ? S.samples.filter(o => o.ch[S.cur.x]).map((o, i) => ({ X: o.ch[S.cur.x].data, idx: pop(o, S.cur.pop), color: PALETTE[i % PALETTE.length], label: o.name.replace(/\.fcs$/i, '') }))
        : [{ X: s.ch[S.cur.x].data, idx, color: '#475569', label: s.name }];
    } else Object.assign(spec, { X: s.ch[S.cur.x].data, Y: s.ch[S.cur.y].data, idx });
    FJ.plot.draw($('#cv-base'), view, spec);
    renderOverlay();
    $('#caption').textContent = `${s.name} · ${popName(S.cur.pop)} · ${fmtN(idx.length)} events`;
  }

  /* ---------- gate geometry in pixels ---------- */
  function clampPx(p, a, b) { const lo = Math.min(a, b) - 2, hi = Math.max(a, b) + 2; return p < lo ? lo : p > hi ? hi : p; }
  const px = v => clampPx(view.sx.toPix(v), view.g.x0, view.g.x1);
  const py = v => clampPx(view.sy.toPix(v), view.g.y0, view.g.y1);

  function visibleGates() {
    return G.children(S.gates, S.cur.pop).filter(g => g.xCh === S.cur.x &&
      (view.isHist ? g.type === 'range' : g.type !== 'range' && g.yCh === S.cur.y));
  }
  function shape(g) {
    switch (g.type) {
      case 'rect': return [[px(g.x[0]), py(g.y[0])], [px(g.x[1]), py(g.y[0])], [px(g.x[1]), py(g.y[1])], [px(g.x[0]), py(g.y[1])]];
      case 'polygon': return g.pts.map(([x, y]) => [px(x), py(y)]);
      case 'range': return [[px(g.x[0]), rangeY[g.id]], [px(g.x[1]), rangeY[g.id]]];
      case 'quad': return [[px(g.center[0]), py(g.center[1])]];
    }
  }

  function labelBox(ctx, text, x, y, align) {
    ctx.font = FJ.plot.FONT;
    const w = ctx.measureText(text).width + 8;
    let lx = align === 'right' ? x - w : align === 'center' ? x - w / 2 : x;
    lx = Math.max(view.g.x0 + 2, Math.min(view.g.x1 - w - 2, lx));
    const ly = Math.max(view.g.y1 + 2, Math.min(view.g.y0 - 18, y));
    ctx.fillStyle = 'rgba(255,255,255,.88)';
    ctx.fillRect(lx, ly, w, 16);
    ctx.fillStyle = '#111';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, lx + 4, ly + 8.5);
  }

  function renderOverlay() {
    const s = curSample();
    if (!s || !view) return;
    const { ctx } = FJ.plot.setup($('#cv-over'), view.g.w, view.g.h);
    const vis = visibleGates();
    rangeY = {};
    vis.filter(g => g.type === 'range').forEach((g, i) => (rangeY[g.id] = view.g.y1 + 34 + (i % 6) * 26));
    const pn = pop(s, S.cur.pop).length || 1;
    const quadDone = new Set();
    vis.forEach(g => {
      const sel = g.id === S.cur.sel, pts = shape(g);
      const pct = fmtP((100 * pop(s, g.id).length) / pn) + '%';
      ctx.strokeStyle = sel ? '#e11d48' : '#111';
      ctx.lineWidth = sel ? 2 : 1.4;
      if (g.type === 'quad') {
        const [cx, cy] = pts[0];
        if (!quadDone.has(g.group)) {
          quadDone.add(g.group);
          ctx.beginPath();
          ctx.moveTo(cx, view.g.y1); ctx.lineTo(cx, view.g.y0);
          ctx.moveTo(view.g.x0, cy); ctx.lineTo(view.g.x1, cy);
          ctx.stroke();
        }
        const right = g.quadrant[0] === '+', top = g.quadrant[1] === '+';
        labelBox(ctx, `${g.name}  ${pct}`, right ? view.g.x1 - 4 : view.g.x0 + 4, top ? view.g.y1 + 4 : view.g.y0 - 20, right ? 'right' : 'left');
        if (sel) handle(ctx, cx, cy);
        return;
      }
      if (g.type === 'range') {
        const [[a, y], [b]] = pts;
        ctx.beginPath();
        ctx.moveTo(a, y); ctx.lineTo(b, y);
        ctx.moveTo(a, y - 7); ctx.lineTo(a, y + 7);
        ctx.moveTo(b, y - 7); ctx.lineTo(b, y + 7);
        ctx.stroke();
        labelBox(ctx, `${g.name}  ${pct}`, (a + b) / 2, y - 22, 'center');
        if (sel) { handle(ctx, a, y); handle(ctx, b, y); }
        return;
      }
      ctx.beginPath();
      pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
      ctx.stroke();
      if (sel) { ctx.fillStyle = 'rgba(225,29,72,.06)'; ctx.fill(); pts.forEach(([x, y]) => handle(ctx, x, y)); }
      const top = pts.reduce((a, b) => (b[1] < a[1] ? b : a));
      const left = Math.min(...pts.map(p => p[0]));
      labelBox(ctx, `${g.name}  ${pct}`, left, top[1] - 19, 'left');
    });
    if (draft) drawDraft(ctx);
  }
  function handle(ctx, x, y) {
    ctx.fillStyle = '#fff';
    ctx.fillRect(x - 4, y - 4, 8, 8);
    ctx.strokeRect(x - 4 + 0.5, y - 4 + 0.5, 7, 7);
  }
  function drawDraft(ctx) {
    ctx.strokeStyle = '#e11d48';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    if (draft.type === 'rect') {
      const [ax, ay] = draft.a, [bx, by] = draft.b;
      ctx.rect(Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax), Math.abs(by - ay));
    } else if (draft.type === 'range') {
      const y = view.g.y1 + 34;
      ctx.moveTo(draft.a, y); ctx.lineTo(draft.b, y);
      ctx.moveTo(draft.a, view.g.y1); ctx.lineTo(draft.a, view.g.y0);
      ctx.moveTo(draft.b, view.g.y1); ctx.lineTo(draft.b, view.g.y0);
    } else if (draft.type === 'polygon') {
      draft.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      if (draft.hover) ctx.lineTo(draft.hover[0], draft.hover[1]);
    }
    ctx.stroke();
    ctx.setLineDash([]);
    if (draft.type === 'polygon') draft.pts.forEach(([x, y], i) => { ctx.strokeStyle = i ? '#e11d48' : '#111'; handle(ctx, x, y); });
  }

  /* ---------- statistics ---------- */
  function chanStats(s, gid, name) {
    const key = gid + '|' + name;
    if (s.statCache.has(key)) return s.statCache.get(key);
    const idx = pop(s, gid), d = s.ch[name].data, n = idx.length;
    let r = { median: null, mean: null, rcv: null, sd: null };
    if (n) {
      const v = new Float32Array(n);
      let sum = 0, sq = 0;
      for (let j = 0; j < n; j++) { const x = d[idx[j]]; v[j] = x; sum += x; sq += x * x; }
      v.sort();
      const q = p => { const k = p * (n - 1), i = Math.floor(k), f = k - i; return v[i] + (i + 1 < n ? (v[i + 1] - v[i]) * f : 0); };
      const mean = sum / n, med = q(0.5);
      r = { median: med, mean, sd: Math.sqrt(Math.max(0, sq / n - mean * mean)), rcv: med ? (100 * (q(0.8413) - q(0.1587))) / 2 / Math.abs(med) : null };
    }
    s.statCache.set(key, r);
    return r;
  }
  function statChannels(s) {
    return s.channels.filter(c => !s.ch['Comp-' + c.name]).map(c => c.name);
  }
  function renderStats() {
    const box = $('#stats'), s = curSample();
    box.innerHTML = '';
    if (!s) { box.append(h('p', { class: 'muted small' }, 'No sample loaded.')); return; }
    const gid = S.cur.pop, n = pop(s, gid).length;
    box.append(h('div', { class: 'kpis' },
      kpi('Count', fmtN(n)),
      kpi('% of parent', gid === 'root' ? '100' : fmtP((100 * n) / (parentCount(s, gid) || 1))),
      kpi('% of total', fmtP((100 * n) / (s.nEvents || 1)))));
    const tb = h('tbody');
    statChannels(s).forEach(name => {
      const st = chanStats(s, gid, name);
      tb.append(h('tr', { class: name === S.cur.x || name === S.cur.y ? 'hl' : '' },
        h('td', { title: chLabel(s, name) }, shortLabel(s, name)), h('td', {}, fmtV(st.median)), h('td', {}, fmtV(st.mean)), h('td', {}, st.rcv == null ? '–' : st.rcv.toFixed(1))));
    });
    box.append(h('table', { class: 'stat' }, h('thead', {}, h('tr', {}, h('th', {}, 'Channel'), h('th', {}, 'Median'), h('th', {}, 'Mean'), h('th', {}, 'rCV %'))), tb));
    const kw = s.text || {};
    const meta = [['File', s.name], ['Version', s.version], ['Cytometer', kw.$CYT], ['Date', kw.$DATE], ['Events', fmtN(s.nEvents)], ['Parameters', s.channels.filter(c => !c.isComp).length], ['Compensated', s.comp && S.compOn && !s.compError ? 'Yes' : 'No']];
    box.append(h('h3', {}, 'Sample'), h('dl', { class: 'meta' }, meta.filter(m => m[1]).map(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])));
  }
  const kpi = (k, v) => h('div', { class: 'kpi' }, h('div', { class: 'kv' }, v), h('div', { class: 'kk' }, k));

  /* ---------- gate creation & editing ---------- */
  function snap(scale, v) {
    const u = T.fwd(scale.t, v), eps = (scale.b - scale.a) * 0.004;
    if (u <= scale.a + eps) return -EDGE;
    if (u >= scale.b - eps) return EDGE;
    return v;
  }
  const snapX = v => snap(view.sx, v), snapY = v => snap(view.sy, v);
  function stampTransforms(g) {
    g.xT = clone(S.axes[g.xCh]);
    g.yT = g.yCh ? clone(S.axes[g.yCh]) : null;
  }
  function addGate(type, props, defName) {
    const name = prompt('Name this population:', defName || `Gate ${++gateN}`);
    if (name === null || !name.trim()) { renderOverlay(); return null; }
    const g = Object.assign({ id: G.newId(), name: name.trim(), type, parent: S.cur.pop, xCh: S.cur.x, yCh: view.isHist ? null : S.cur.y }, props);
    stampTransforms(g);
    S.gates.push(g);
    S.cur.sel = g.id;
    S.cur.tool = 'pointer';
    invalidate(); renderAll();
    return g;
  }
  function finishRect() {
    const [ax, ay] = draft.a, [bx, by] = draft.b;
    draft = null;
    if (Math.abs(ax - bx) < 4 || Math.abs(ay - by) < 4) return renderOverlay();
    addGate('rect', {
      x: [snapX(view.sx.fromPix(Math.min(ax, bx))), snapX(view.sx.fromPix(Math.max(ax, bx)))],
      y: [snapY(view.sy.fromPix(Math.max(ay, by))), snapY(view.sy.fromPix(Math.min(ay, by)))],
    });
  }
  function finishRange() {
    const a = Math.min(draft.a, draft.b), b = Math.max(draft.a, draft.b);
    draft = null;
    if (b - a < 4) return renderOverlay();
    addGate('range', { x: [snapX(view.sx.fromPix(a)), snapX(view.sx.fromPix(b))] }, shortLabel(curSample(), S.cur.x) + '+');
  }
  function finishPolygon() {
    const pts = draft.pts;
    draft = null;
    if (pts.length < 3) return renderOverlay();
    addGate('polygon', { pts: pts.map(([x, y]) => [snapX(view.sx.fromPix(x)), snapY(view.sy.fromPix(y))]) });
  }
  function createQuad(mx, my) {
    const s = curSample(), xl = shortLabel(s, S.cur.x), yl = shortLabel(s, S.cur.y);
    const center = [view.sx.fromPix(mx), view.sy.fromPix(my)], group = G.newId();
    const quads = ['-+', '++', '+-', '--'].map((q, i) => {
      const g = { id: G.newId(), name: `Q${i + 1}: ${xl}${q[0]} ${yl}${q[1]}`, type: 'quad', quadrant: q, group, center: center.slice(), parent: S.cur.pop, xCh: S.cur.x, yCh: S.cur.y };
      stampTransforms(g);
      return g;
    });
    S.gates.push(...quads);
    S.cur.sel = quads[1].id;
    S.cur.tool = 'pointer';
    invalidate(); renderAll();
  }
  function renameGate(g) {
    const n = prompt('Rename population:', g.name);
    if (n && n.trim()) { g.name = n.trim(); renderAll(); }
  }
  function deleteGate(id) {
    const ids = G.descendants(S.gates, id), g = gateById(id);
    if (ids.length > 1 && !confirm(`Delete "${g.name}" and its ${ids.length - 1} sub-population(s)?`)) return;
    S.gates = S.gates.filter(q => !ids.includes(q.id));
    if (ids.includes(S.cur.pop)) S.cur.pop = g.parent;
    if (ids.includes(S.cur.sel)) S.cur.sel = null;
    invalidate(); renderAll();
  }

  function mpos(e) { const r = $('#cv-over').getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
  const inPlot = (x, y) => view && x >= view.g.x0 && x <= view.g.x1 && y >= view.g.y1 && y <= view.g.y0;
  const clampPlot = (x, y) => [Math.max(view.g.x0, Math.min(view.g.x1, x)), Math.max(view.g.y1, Math.min(view.g.y0, y))];

  function hitTest(mx, my) {
    const vis = visibleGates();
    const order = vis.slice().sort((a, b) => (a.id === S.cur.sel) - (b.id === S.cur.sel)).reverse();
    for (const g of order) {
      const pts = shape(g);
      const hi = pts.findIndex(([x, y]) => Math.abs(x - mx) <= 6 && Math.abs(y - my) <= 6);
      if (hi >= 0) return { gate: g, handle: g.type === 'quad' ? 0 : hi };
    }
    for (const g of order) {
      const pts = shape(g);
      if (g.type === 'quad') {
        if (Math.abs(pts[0][0] - mx) < 5 || Math.abs(pts[0][1] - my) < 5) return { gate: g, handle: 0 };
      } else if (g.type === 'range') {
        const [[a, y], [b]] = pts;
        if (Math.abs(my - y) < 8 && mx >= a - 4 && mx <= b + 4) return { gate: g, handle: -1 };
      } else if (G.pointInPoly(mx, my, pts.map(p => p[0]), pts.map(p => p[1]))) return { gate: g, handle: -1 };
    }
    return null;
  }

  function applyDrag(mx, my) {
    const { gate: g, orig: o, handle, start } = drag;
    const sx = view.sx, sy = view.sy;
    const dux = sx.pixToT(mx) - sx.pixToT(start[0]), duy = sy ? sy.pixToT(my) - sy.pixToT(start[1]) : 0;
    const shX = v => (Math.abs(v) >= EDGE ? v : T.inv(sx.t, T.fwd(sx.t, v) + dux));
    const shY = v => (Math.abs(v) >= EDGE ? v : T.inv(sy.t, T.fwd(sy.t, v) + duy));
    const [cx, cy] = clampPlot(mx, my);
    const rx = sx.fromPix(cx), ry = sy ? sy.fromPix(cy) : 0;
    const setQuad = c => S.gates.filter(q => q.group === g.group).forEach(q => (q.center = c.slice()));
    if (g.type === 'quad') setQuad(handle < 0 ? [shX(o.center[0]), shY(o.center[1])] : [rx, ry]);
    else if (handle < 0) {
      if (g.x) g.x = o.x.map(shX);
      if (g.y) g.y = o.y.map(shY);
      if (g.pts) g.pts = o.pts.map(([x, y]) => [shX(x), shY(y)]);
    } else if (g.type === 'rect') {
      g.x[handle === 1 || handle === 2 ? 1 : 0] = rx;
      g.y[handle === 2 || handle === 3 ? 1 : 0] = ry;
    } else if (g.type === 'polygon') g.pts[handle] = [rx, ry];
    else if (g.type === 'range') g.x[handle] = rx;
    drag.moved = true;
    renderOverlay();
  }
  function finishDrag() {
    const g = drag.gate, moved = drag.moved;
    drag = null;
    if (!moved) return;
    const sort = a => (a[0] > a[1] ? [a[1], a[0]] : a);
    if (g.x) g.x = sort(g.x).map(snapX);
    if (g.y) g.y = sort(g.y).map(snapY);
    if (g.pts) g.pts = g.pts.map(([x, y]) => [snapX(x), snapY(y)]);
    S.gates.filter(q => q === g || (g.group && q.group === g.group)).forEach(stampTransforms);
    invalidate(); renderAll();
  }

  function bindCanvas() {
    const cv = $('#cv-over');
    cv.addEventListener('pointerdown', e => {
      if (!view || e.button !== 0) return;
      const [mx, my] = mpos(e), tool = S.cur.tool;
      if (tool === 'pointer') {
        if (!inPlot(mx, my)) {
          if (my > view.g.y0 + 4) openAxis('x');
          else if (mx < view.g.x0 - 4 && !view.isHist) openAxis('y');
          return;
        }
        const hit = hitTest(mx, my);
        S.cur.sel = hit ? hit.gate.id : null;
        if (hit) { drag = { gate: hit.gate, handle: hit.handle, start: [mx, my], orig: clone(hit.gate) }; cv.setPointerCapture(e.pointerId); }
        renderOverlay(); renderTree();
        return;
      }
      if (!inPlot(mx, my)) return;
      if (tool === 'rect') { draft = { type: 'rect', a: [mx, my], b: [mx, my] }; cv.setPointerCapture(e.pointerId); }
      else if (tool === 'range') { draft = { type: 'range', a: mx, b: mx }; cv.setPointerCapture(e.pointerId); }
      else if (tool === 'quad') createQuad(mx, my);
      else if (tool === 'polygon') {
        if (!draft) draft = { type: 'polygon', pts: [[mx, my]] };
        else {
          const [fx, fy] = draft.pts[0], [lx, ly] = draft.pts[draft.pts.length - 1];
          if (draft.pts.length >= 3 && Math.hypot(mx - fx, my - fy) < 8) return finishPolygon();
          if (Math.hypot(mx - lx, my - ly) > 3) draft.pts.push([mx, my]);
        }
      }
      renderOverlay();
    });
    cv.addEventListener('pointermove', e => {
      if (!view) return;
      const [mx, my] = mpos(e);
      if (drag) return applyDrag(mx, my);
      if (draft && draft.type === 'rect') { draft.b = clampPlot(mx, my); return renderOverlay(); }
      if (draft && draft.type === 'range') { draft.b = clampPlot(mx, my)[0]; return renderOverlay(); }
      if (draft && draft.type === 'polygon') { draft.hover = [mx, my]; return renderOverlay(); }
      let cur = 'crosshair';
      if (S.cur.tool === 'pointer') {
        const hit = inPlot(mx, my) && hitTest(mx, my);
        cur = hit ? (hit.handle >= 0 ? 'grab' : 'move') : inPlot(mx, my) ? 'default' : 'pointer';
      }
      cv.style.cursor = cur;
    });
    cv.addEventListener('pointerup', () => {
      if (drag) return finishDrag();
      if (draft && draft.type === 'rect') finishRect();
      else if (draft && draft.type === 'range') finishRange();
    });
    cv.addEventListener('dblclick', e => {
      if (!view) return;
      if (draft && draft.type === 'polygon') return finishPolygon();
      if (S.cur.tool === 'pointer') {
        const [mx, my] = mpos(e), hit = inPlot(mx, my) && hitTest(mx, my);
        if (hit) navigate(hit.gate.id);
      }
    });
  }

  /* ---------- modals ---------- */
  function modal(title, body, wide) {
    $('#modal-title').textContent = title;
    const b = $('#modal-body');
    b.innerHTML = '';
    b.append(body);
    $('#modal-box').classList.toggle('wide', !!wide);
    $('#modal').classList.remove('hidden');
  }
  const closeModal = () => $('#modal').classList.add('hidden');

  function openAxis(which) {
    const s = curSample();
    if (!s) return;
    const name = which === 'x' ? S.cur.x : S.cur.y, a = S.axes[name];
    const type = h('select', {}, [['lin', 'Linear'], ['log', 'Logarithmic'], ['asinh', 'Biexponential (arcsinh)']].map(([v, l]) => h('option', { value: v, selected: a.type === v }, l)));
    const min = h('input', { type: 'number', value: a.min, step: 'any' });
    const max = h('input', { type: 'number', value: a.max, step: 'any' });
    const cof = h('input', { type: 'number', value: a.cofactor, step: 'any', min: '0.01' });
    const cofRow = h('label', {}, 'Cofactor (width of linear region)', cof);
    const sync = () => cofRow.classList.toggle('hidden', type.value !== 'asinh');
    type.addEventListener('change', () => { if (type.value === 'log' && +min.value <= 0) min.value = 1; sync(); });
    sync();
    const apply = () => {
      const t = { type: type.value, min: +min.value, max: +max.value, cofactor: Math.max(0.01, +cof.value || 150) };
      if (t.type === 'log' && t.min <= 0) t.min = 1;
      if (!(t.max > t.min)) return toast('Maximum must be greater than minimum', true);
      S.axes[name] = t;
      closeModal(); renderPlot();
    };
    modal(`Axis: ${chLabel(s, name)}`, h('div', { class: 'form' },
      h('label', {}, 'Transform', type), h('label', {}, 'Minimum', min), h('label', {}, 'Maximum', max), cofRow,
      h('div', { class: 'row' },
        h('button', { onclick: () => { const d = defaultAxis(s.ch[name]); type.value = d.type; min.value = d.min; max.value = d.max; cof.value = d.cofactor; sync(); } }, 'Reset to default'),
        h('span', { class: 'grow' }),
        h('button', { class: 'primary', onclick: apply }, 'Apply'))));
  }

  function openComp() {
    const s = curSample();
    if (!s) return toast('Load a sample first', true);
    const raw = s.channels.filter(c => !c.isComp && !/^(FSC|SSC|FS|SS|TIME)/i.test(c.name)).map(c => c.name);
    let M = s.comp ? clone(s.comp) : null;
    const body = h('div', { class: 'form' });
    const draw = () => {
      body.innerHTML = '';
      const on = h('input', { type: 'checkbox', checked: S.compOn });
      body.append(h('label', { class: 'inline' }, on, ' Apply compensation to all samples'));
      on.addEventListener('change', () => { S.compOn = on.checked; S.samples.forEach(prepare); invalidate(); fixSelection(); renderAll(); });
      if (!M) {
        body.append(h('p', { class: 'muted' }, 'This sample has no spillover matrix.'),
          h('button', { onclick: () => { M = { names: raw, matrix: raw.map((_, i) => raw.map((_, j) => (i === j ? 1 : 0))) }; draw(); } }, 'Create identity matrix from fluorescence channels'));
        return;
      }
      if (s.compError) body.append(h('p', { class: 'err' }, 'Not applied: ' + s.compError));
      body.append(h('p', { class: 'muted small' }, 'Spillover in % — row = fluorochrome, column = detector it spills into.'));
      const tbl = h('table', { class: 'matrix' });
      tbl.append(h('tr', {}, h('th', {}, ''), M.names.map(n => h('th', {}, shortLabel(s, n) + '\n' + n))));
      M.names.forEach((rn, i) => tbl.append(h('tr', {}, h('th', {}, rn), M.names.map((_, j) => {
        const inp = h('input', { type: 'number', step: 'any', value: +(M.matrix[i][j] * 100).toFixed(3), disabled: i === j });
        inp.addEventListener('input', () => (M.matrix[i][j] = (+inp.value || 0) / 100));
        return h('td', {}, inp);
      }))));
      body.append(h('div', { class: 'scroll' }, tbl));
      const applyTo = list => {
        list.forEach(t => { t.comp = clone(M); prepare(t); });
        invalidate(); fixSelection(); renderAll(); closeModal();
        toast(`Compensation applied to ${list.length} sample(s)`);
      };
      body.append(h('div', { class: 'row' },
        h('button', { onclick: () => { M = s.spill ? clone(s.spill) : M; draw(); } , disabled: !s.spill }, 'Revert to acquisition matrix'),
        h('span', { class: 'grow' }),
        h('button', { onclick: () => applyTo([s]) }, 'Apply to this sample'),
        h('button', { class: 'primary', onclick: () => applyTo(S.samples.filter(t => M.names.every(n => t.channels.some(c => c.name === n)))) }, 'Apply to all samples')));
    };
    draw();
    modal('Compensation — ' + s.name, body, true);
  }

  const STATS = [['fp', 'Freq. of parent (%)'], ['ft', 'Freq. of total (%)'], ['count', 'Count'], ['median', 'Median'], ['mean', 'Mean'], ['rcv', 'Robust CV (%)']];
  function batchValue(s, gid, stat, ch) {
    const n = pop(s, gid).length;
    if (stat === 'count') return n;
    if (stat === 'fp') return (100 * n) / (parentCount(s, gid) || 1);
    if (stat === 'ft') return (100 * n) / (s.nEvents || 1);
    if (!s.ch[ch]) return null;
    return chanStats(s, gid, ch)[stat];
  }
  function openBatch() {
    if (!S.samples.length) return toast('Load samples first', true);
    const s0 = curSample();
    const stat = h('select', {}, STATS.map(([v, l]) => h('option', { value: v }, l)));
    const ch = h('select', {}, statChannels(s0).map(n => h('option', { value: n }, chLabel(s0, n))));
    const out = h('div', { class: 'scroll' });
    let rows = [];
    const build = () => {
      ch.disabled = ['fp', 'ft', 'count'].includes(stat.value);
      const cols = [{ gid: 'root', path: ['All Events'] }].concat(G.flatten(S.gates).map(f => ({ gid: f.gate.id, path: f.path })));
      const head = ['Sample'].concat(cols.map(c => c.path.join(' / ')));
      rows = [head].concat(S.samples.map(s => [s.name].concat(cols.map(c => batchValue(s, c.gid, stat.value, ch.value)))));
      const tbl = h('table', { class: 'batch' },
        h('thead', {}, h('tr', {}, head.map((t, i) => h('th', { title: t }, i ? cols[i - 1].path[cols[i - 1].path.length - 1] : t)))),
        h('tbody', {}, rows.slice(1).map(r => h('tr', {}, r.map((v, i) => h('td', {}, i === 0 ? v : stat.value === 'count' ? fmtN(v) : fmtV(v)))))));
      out.innerHTML = '';
      out.append(tbl);
    };
    stat.addEventListener('change', build);
    ch.addEventListener('change', build);
    build();
    const csv = () => {
      const q = v => (v == null ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
      const label = STATS.find(x => x[0] === stat.value)[1] + (ch.disabled ? '' : ' ' + ch.value);
      download(new Blob(['# ' + label + '\n' + rows.map(r => r.map(q).join(',')).join('\n')], { type: 'text/csv' }), 'flojoke-table.csv');
    };
    modal('Batch table', h('div', { class: 'form' },
      h('div', { class: 'row' }, h('label', {}, 'Statistic', stat), h('label', {}, 'Channel', ch), h('span', { class: 'grow' }), h('button', { class: 'primary', onclick: csv }, 'Export CSV')),
      out), true);
  }

  /* ---------- workspace & export ---------- */
  function saveWorkspace() {
    const ws = {
      app: 'flojoke', version: 1, saved: new Date().toISOString(), gates: S.gates, axes: S.axes, compOn: S.compOn,
      comps: Object.fromEntries(S.samples.filter(s => s.comp).map(s => [s.name, s.comp])),
      samples: S.samples.map(s => s.name),
    };
    download(new Blob([JSON.stringify(ws, null, 1)], { type: 'application/json' }), 'workspace.flojoke.json');
  }
  async function openWorkspace(file) {
    try {
      const ws = JSON.parse(await file.text());
      if (ws.app !== 'flojoke' || !Array.isArray(ws.gates)) throw new Error('not a Flojoke workspace');
      const fix = v => (v === null ? EDGE : v);
      ws.gates.forEach(g => {
        if (g.x) g.x = g.x.map(fix);
        if (g.y) g.y = g.y.map(fix);
        if (g.pts) g.pts = g.pts.map(p => p.map(fix));
      });
      S.gates = ws.gates;
      Object.assign(S.axes, ws.axes || {});
      S.compOn = ws.compOn !== false;
      S.samples.forEach(s => { if (ws.comps && ws.comps[s.name]) s.comp = ws.comps[s.name]; prepare(s); });
      S.cur.pop = 'root'; S.cur.sel = null;
      invalidate(); fixSelection(); renderAll();
      const missing = (ws.samples || []).filter(n => !S.samples.some(s => s.name === n));
      toast(`Workspace loaded: ${S.gates.length} gates` + (missing.length ? ` · ${missing.length} sample file(s) not loaded` : ''));
    } catch (e) { toast('Could not open workspace: ' + e.message, true); }
  }
  function exportPNG() {
    if (!view) return;
    const b = $('#cv-base'), o = $('#cv-over'), c = document.createElement('canvas');
    c.width = b.width; c.height = b.height;
    const ctx = c.getContext('2d');
    ctx.drawImage(b, 0, 0); ctx.drawImage(o, 0, 0);
    c.toBlob(bl => download(bl, `${curSample().name.replace(/\.fcs$/i, '')} - ${popName(S.cur.pop)}.png`));
  }
  function exportFCS() {
    const s = curSample();
    if (!s) return;
    const idx = pop(s, S.cur.pop);
    download(new Blob([FJ.writeFCS(s, idx)], { type: 'application/octet-stream' }), `${s.name.replace(/\.fcs$/i, '')} - ${popName(S.cur.pop)}.fcs`);
    toast(`Exported ${fmtN(idx.length)} events`);
  }
  function loadDemo() {
    toast('Generating demo samples…');
    setTimeout(() => {
      FJ.makeDemo(60000).forEach(addSample);
      toast('Loaded 3 demo samples — try gating FSC-A vs SSC-A');
    }, 30);
  }

  /* ---------- wiring ---------- */
  function init() {
    const on = (sel, ev, fn) => document.querySelectorAll(sel).forEach(e => e.addEventListener(ev, fn));
    on('.act-open', 'click', () => $('#file-fcs').click());
    on('.act-demo', 'click', loadDemo);
    $('#file-fcs').addEventListener('change', e => { loadFiles([...e.target.files]); e.target.value = ''; });
    $('#file-ws').addEventListener('change', e => { if (e.target.files[0]) openWorkspace(e.target.files[0]); e.target.value = ''; });
    $('#btn-save').addEventListener('click', saveWorkspace);
    $('#btn-load').addEventListener('click', () => $('#file-ws').click());
    $('#btn-comp').addEventListener('click', openComp);
    $('#btn-batch').addEventListener('click', openBatch);
    $('#btn-png').addEventListener('click', exportPNG);
    $('#btn-fcs').addEventListener('click', exportFCS);
    $('#btn-axis-x').addEventListener('click', () => openAxis('x'));
    $('#btn-axis-y').addEventListener('click', () => openAxis('y'));
    $('#btn-swap').addEventListener('click', () => { if (S.cur.plot !== 'hist') { [S.cur.x, S.cur.y] = [S.cur.y, S.cur.x]; S.cur.sel = null; renderAll(); } });
    $('#sel-x').addEventListener('change', e => { S.cur.x = e.target.value; S.cur.sel = null; draft = null; renderAll(); });
    $('#sel-y').addEventListener('change', e => { S.cur.y = e.target.value; S.cur.sel = null; draft = null; renderAll(); });
    $('#sel-plot').addEventListener('change', e => { S.cur.plot = e.target.value; S.cur.sel = null; draft = null; renderAll(); });
    $('#sel-cmap').addEventListener('change', e => { S.cur.cmap = e.target.value; renderPlot(); });
    $('#chk-overlay').addEventListener('change', e => { S.cur.overlay = e.target.checked; renderPlot(); });
    $('#chk-smooth').addEventListener('change', e => { S.cur.smooth = e.target.checked; renderPlot(); });
    document.querySelectorAll('[data-tool]').forEach(b => b.addEventListener('click', () => { S.cur.tool = b.dataset.tool; draft = null; renderControls(); renderOverlay(); }));
    $('#modal-close').addEventListener('click', closeModal);
    $('#modal').addEventListener('pointerdown', e => { if (e.target.id === 'modal') closeModal(); });
    document.addEventListener('keydown', e => {
      if (/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) return;
      if (e.key === 'Escape') { if (!$('#modal').classList.contains('hidden')) closeModal(); draft = null; drag = null; renderOverlay(); }
      else if ((e.key === 'Delete' || e.key === 'Backspace') && S.cur.sel) { e.preventDefault(); deleteGate(S.cur.sel); }
      else if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        const map = { v: 'pointer', r: S.cur.plot === 'hist' ? 'range' : 'rect', p: 'polygon', q: 'quad' };
        if (map[e.key] && curSample()) { S.cur.tool = map[e.key]; draft = null; renderControls(); renderOverlay(); }
      }
    });
    window.addEventListener('dragover', e => { e.preventDefault(); document.body.classList.add('dragging'); });
    window.addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('dragging'); });
    window.addEventListener('drop', e => { e.preventDefault(); document.body.classList.remove('dragging'); loadFiles([...e.dataTransfer.files]); });
    let rt;
    new ResizeObserver(() => { clearTimeout(rt); rt = setTimeout(renderPlot, 60); }).observe($('#plotwrap'));
    bindCanvas();
    renderAll();
  }
  document.addEventListener('DOMContentLoaded', init);
})();

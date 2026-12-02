/* Synthetic PBMC-like demo samples (with spillover), round-tripped through the FCS writer/reader. */
(function (FJ) {
  'use strict';

  function rng(seed) {
    let a = seed >>> 0;
    const u = () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const norm = () => {
      let x = 0;
      while (x === 0) x = u();
      return Math.sqrt(-2 * Math.log(x)) * Math.cos(2 * Math.PI * u());
    };
    return { u, norm, ln: (m, s) => Math.exp(Math.log(m) + s * norm()) };
  }

  const NAMES = ['FSC-A', 'FSC-H', 'SSC-A', 'FITC-A', 'PE-A', 'APC-A', 'PE-Cy7-A', 'BV421-A', 'Time'];
  const LABELS = ['', '', '', 'CD3', 'CD4', 'CD8', 'CD19', 'Live-Dead', ''];
  const FLUORS = ['FITC-A', 'PE-A', 'APC-A', 'PE-Cy7-A', 'BV421-A'];
  // SPILL[i][j]: fraction of fluor i's signal seen in detector j.
  const SPILL = [
    [1, 0.22, 0, 0.004, 0],
    [0.01, 1, 0.003, 0.09, 0],
    [0, 0, 1, 0.02, 0],
    [0, 0.03, 0.012, 1, 0],
    [0.03, 0.004, 0, 0, 1],
  ];

  function generate(n, seed, p) {
    const R = rng(seed);
    const cols = NAMES.map(() => new Float32Array(n));
    const pick = weights => {
      let u = R.u(), acc = 0;
      for (const [k, w] of weights) { acc += w; if (u < acc) return k; }
      return weights[weights.length - 1][0];
    };

    function cell() {
      const type = pick([['debris', p.debris], ['lymph', p.lymph], ['mono', p.mono], ['gran', 1 - p.debris - p.lymph - p.mono]]);
      const t = [0, 0, 0, 0, 0];
      const af = type === 'gran' ? 320 : type === 'mono' ? 200 : 120;
      for (let k = 0; k < 4; k++) t[k] = R.ln(af, 0.5);
      t[4] = R.ln(af * 0.8, 0.5);
      let fsc, ssc;
      if (type === 'debris') { fsc = R.ln(14000, 0.45); ssc = R.ln(7000, 0.6); }
      else if (type === 'lymph') {
        fsc = 62000 + 7000 * R.norm(); ssc = 16000 + 3500 * R.norm();
        const sub = pick([['T', p.T], ['B', p.B], ['NK', p.NK], ['other', 1 - p.T - p.B - p.NK]]);
        if (sub === 'T') {
          t[0] = R.ln(9000, 0.3);
          const ts = pick([['4', p.cd4], ['8', p.cd8], ['dn', 1 - p.cd4 - p.cd8]]);
          if (ts === '4') t[1] = R.ln(6500, 0.3);
          if (ts === '8') t[2] = R.ln(11000, 0.3);
        } else if (sub === 'B') t[3] = R.ln(5000, 0.35);
        else if (sub === 'NK' && R.u() < 0.5) t[2] = R.ln(1300, 0.35);
      } else if (type === 'mono') { fsc = 98000 + 11000 * R.norm(); ssc = 48000 + 9000 * R.norm(); t[1] = R.ln(1400, 0.35); }
      else { fsc = 112000 + 12000 * R.norm(); ssc = 150000 + 22000 * R.norm(); }
      const dead = type === 'debris' ? R.u() < 0.5 : R.u() < p.dead;
      if (dead) { t[4] = R.ln(9000, 0.4); fsc *= 0.72; ssc *= 1.15; }
      return { fsc, fscH: fsc * (0.82 + 0.03 * R.norm()), ssc, t };
    }

    for (let i = 0; i < n; i++) {
      let c = cell();
      if (R.u() < p.doublet) {
        const d = cell();
        c = { fsc: c.fsc + d.fsc, fscH: Math.max(c.fscH, d.fscH) * 1.08, ssc: c.ssc + d.ssc, t: c.t.map((v, k) => v + d.t[k]) };
      }
      const clip = v => Math.max(0, Math.min(262143, v));
      cols[0][i] = clip(c.fsc + 600 * R.norm());
      cols[1][i] = clip(c.fscH + 600 * R.norm());
      cols[2][i] = clip(c.ssc + 500 * R.norm());
      for (let j = 0; j < 5; j++) {
        let o = 0;
        for (let k = 0; k < 5; k++) o += c.t[k] * SPILL[k][j];
        o += 60 * R.norm() + Math.sqrt(Math.max(o, 0)) * 2.5 * R.norm();
        cols[3 + j][i] = Math.min(262143, o);
      }
      cols[8][i] = (i / n) * 600 + R.u() * 0.01;
    }
    return cols;
  }

  const SPECS = [
    { name: 'Donor A - Unstim.fcs', seed: 101, p: { debris: 0.1, lymph: 0.5, mono: 0.14, doublet: 0.05, dead: 0.07, T: 0.65, B: 0.14, NK: 0.14, cd4: 0.62, cd8: 0.3 } },
    { name: 'Donor A - Stim.fcs', seed: 202, p: { debris: 0.14, lymph: 0.48, mono: 0.1, doublet: 0.06, dead: 0.19, T: 0.68, B: 0.12, NK: 0.13, cd4: 0.6, cd8: 0.32 } },
    { name: 'Donor B - Unstim.fcs', seed: 303, p: { debris: 0.08, lymph: 0.55, mono: 0.12, doublet: 0.04, dead: 0.05, T: 0.58, B: 0.2, NK: 0.15, cd4: 0.38, cd8: 0.52 } },
  ];

  function makeDemo(nEvents) {
    const n = nEvents || 60000;
    return SPECS.map(spec => {
      const cols = generate(n, spec.seed, spec.p);
      const fake = {
        channels: NAMES.map((nm, k) => ({ name: nm, label: LABELS[k], range: nm === 'Time' ? 1024 : 262144, data: cols[k] })),
        comp: { names: FLUORS, matrix: SPILL },
      };
      const all = new Uint32Array(n);
      for (let i = 0; i < n; i++) all[i] = i;
      return FJ.parseFCS(FJ.writeFCS(fake, all), spec.name);
    });
  }

  FJ.makeDemo = makeDemo;
})(typeof window !== 'undefined' ? (window.FJ = window.FJ || {}) : (globalThis.FJ = globalThis.FJ || {}));

/* Gate geometry, membership and the population hierarchy.
   Gate coordinates are stored in raw channel units; ±EDGE means "extends to infinity". */
(function (FJ) {
  'use strict';
  const EDGE = 1e300;
  let counter = 0;
  const newId = () => 'g' + Date.now().toString(36) + (counter++).toString(36);

  function pointInPoly(x, y, xs, ys) {
    let inside = false;
    for (let i = 0, j = xs.length - 1; i < xs.length; j = i++) {
      if ((ys[i] > y) !== (ys[j] > y) && x < ((xs[j] - xs[i]) * (y - ys[i])) / (ys[j] - ys[i]) + xs[i]) inside = !inside;
    }
    return inside;
  }

  function compute(gate, sample, parent) {
    const xc = sample.ch[gate.xCh];
    const yc = gate.yCh ? sample.ch[gate.yCh] : null;
    if (!xc || (gate.yCh && !yc)) return new Uint32Array(0);
    const X = xc.data, Y = yc ? yc.data : null;
    const out = new Uint32Array(parent.length);
    let n = 0;
    switch (gate.type) {
      case 'range': {
        const [x0, x1] = gate.x;
        for (let j = 0; j < parent.length; j++) { const i = parent[j], x = X[i]; if (x >= x0 && x <= x1) out[n++] = i; }
        break;
      }
      case 'rect': {
        const [x0, x1] = gate.x, [y0, y1] = gate.y;
        for (let j = 0; j < parent.length; j++) {
          const i = parent[j], x = X[i], y = Y[i];
          if (x >= x0 && x <= x1 && y >= y0 && y <= y1) out[n++] = i;
        }
        break;
      }
      case 'quad': {
        const [cx, cy] = gate.center;
        const xp = gate.quadrant[0] === '+', yp = gate.quadrant[1] === '+';
        for (let j = 0; j < parent.length; j++) {
          const i = parent[j];
          if ((X[i] >= cx) === xp && (Y[i] >= cy) === yp) out[n++] = i;
        }
        break;
      }
      case 'polygon': {
        // Tested in the transformed space the gate was drawn in.
        const tx = FJ.tx, xT = gate.xT, yT = gate.yT;
        const xs = gate.pts.map(p => tx.fwd(xT, p[0])), ys = gate.pts.map(p => tx.fwd(yT, p[1]));
        const bx0 = Math.min(...xs), bx1 = Math.max(...xs), by0 = Math.min(...ys), by1 = Math.max(...ys);
        for (let j = 0; j < parent.length; j++) {
          const i = parent[j];
          const x = tx.fwd(xT, X[i]);
          if (x < bx0 || x > bx1) continue;
          const y = tx.fwd(yT, Y[i]);
          if (y < by0 || y > by1) continue;
          if (pointInPoly(x, y, xs, ys)) out[n++] = i;
        }
        break;
      }
    }
    return out.slice(0, n);
  }

  function population(sample, gateId, gates) {
    if (gateId === 'root') return sample.all;
    const hit = sample.cache.get(gateId);
    if (hit) return hit;
    const g = gates.find(q => q.id === gateId);
    if (!g) return new Uint32Array(0);
    const idx = compute(g, sample, population(sample, g.parent, gates));
    sample.cache.set(gateId, idx);
    return idx;
  }

  const children = (gates, pid) => gates.filter(g => g.parent === pid);

  function descendants(gates, id) {
    const out = [id];
    for (let k = 0; k < out.length; k++) children(gates, out[k]).forEach(c => out.push(c.id));
    return out;
  }

  // Depth-first ordering with full paths, for tables.
  function flatten(gates) {
    const out = [];
    const walk = (pid, path) => children(gates, pid).forEach(g => {
      const p = path.concat(g.name);
      out.push({ gate: g, path: p });
      walk(g.id, p);
    });
    walk('root', []);
    return out;
  }

  FJ.gates = { EDGE, newId, compute, population, children, descendants, flatten, pointInPoly };
})(typeof window !== 'undefined' ? (window.FJ = window.FJ || {}) : (globalThis.FJ = globalThis.FJ || {}));

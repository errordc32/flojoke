/* FCS 2.0 / 3.0 / 3.1 reader & writer, plus compensation. */
(function (FJ) {
  'use strict';

  function ascii(bytes, s, e) {
    let r = '';
    for (let i = s; i < e && i < bytes.length; i++) r += String.fromCharCode(bytes[i]);
    return r;
  }

  function parseTextSegment(str) {
    const delim = str[0];
    const tokens = [];
    let cur = '';
    for (let i = 1; i < str.length; i++) {
      const c = str[i];
      if (c === delim) {
        if (str[i + 1] === delim && i + 1 < str.length - 1) { cur += delim; i++; continue; }
        tokens.push(cur);
        cur = '';
      } else cur += c;
    }
    if (cur.length) tokens.push(cur);
    const kv = {};
    for (let i = 0; i + 1 < tokens.length; i += 2) kv[tokens[i].trim().toUpperCase()] = tokens[i + 1];
    return kv;
  }

  function parseSpill(str, channelNames) {
    const parts = String(str).split(',').map(s => s.trim());
    const n = parseInt(parts[0], 10);
    if (!(n > 0) || parts.length < 1 + n + n * n) return null;
    const names = parts.slice(1, 1 + n).map(nm => {
      // Some instruments store parameter numbers instead of names.
      if (!channelNames.includes(nm) && /^\d+$/.test(nm) && channelNames[+nm - 1]) return channelNames[+nm - 1];
      return nm;
    });
    const vals = parts.slice(1 + n, 1 + n + n * n).map(parseFloat);
    if (vals.some(v => !isFinite(v))) return null;
    const matrix = [];
    for (let i = 0; i < n; i++) matrix.push(vals.slice(i * n, i * n + n));
    return { names, matrix };
  }

  function parseFCS(buffer, fileName) {
    const bytes = new Uint8Array(buffer);
    const version = ascii(bytes, 0, 6);
    if (!/^FCS\d\.\d$/.test(version)) throw new Error('not an FCS file (bad header)');
    const off = s => parseInt(ascii(bytes, s, s + 8).trim() || '0', 10) || 0;
    const tS = off(10), tE = off(18);
    let dS = off(26), dE = off(34);
    if (!(tE > tS)) throw new Error('missing TEXT segment');

    const seg = bytes.subarray(tS, tE + 1);
    let textStr;
    try { textStr = new TextDecoder('utf-8', { fatal: true }).decode(seg); }
    catch (e) { textStr = new TextDecoder('latin1').decode(seg); }
    const text = parseTextSegment(textStr);
    const num = k => (text[k] === undefined ? NaN : parseFloat(String(text[k]).trim()));

    if (!dS || !dE) { dS = num('$BEGINDATA'); dE = num('$ENDDATA'); }
    if (!(dE > dS)) throw new Error('missing DATA segment');
    const mode = (text.$MODE || 'L').trim().toUpperCase();
    if (mode !== 'L') throw new Error('only list-mode ($MODE=L) files are supported');

    const nPar = num('$PAR');
    if (!(nPar > 0)) throw new Error('missing $PAR');
    const dtype = (text.$DATATYPE || 'F').trim().toUpperCase();
    if (!'FDI'.includes(dtype)) throw new Error('unsupported $DATATYPE ' + dtype);
    const little = (text.$BYTEORD || '1,2,3,4').trim().split(',')[0].trim() === '1';

    const bits = [], ranges = [], names = [], labels = [], logAmp = [];
    for (let p = 1; p <= nPar; p++) {
      bits.push(dtype === 'F' ? 32 : dtype === 'D' ? 64 : parseInt(text['$P' + p + 'B'], 10));
      ranges.push(num('$P' + p + 'R') || 0);
      names.push((text['$P' + p + 'N'] || 'P' + p).trim());
      labels.push((text['$P' + p + 'S'] || '').trim());
      const e = String(text['$P' + p + 'E'] || '0,0').split(',').map(parseFloat);
      logAmp.push(dtype === 'I' && e[0] > 0 ? [e[0], e[1] > 0 ? e[1] : 1] : null);
    }
    if (bits.some(b => !(b > 0) || b % 8)) throw new Error('unsupported parameter bit width');
    const bpe = bits.reduce((a, b) => a + b, 0) / 8;
    const avail = Math.min(dE - dS + 1, buffer.byteLength - dS);
    let nTot = num('$TOT');
    const maxEv = Math.floor(avail / bpe);
    if (!(nTot >= 0) || nTot > maxEv) nTot = maxEv;

    const cols = names.map(() => new Float32Array(nTot));
    if (dtype === 'F' && little && dS % 4 === 0) {
      const f = new Float32Array(buffer, dS, nTot * nPar);
      for (let i = 0, k = 0; i < nTot; i++) for (let p = 0; p < nPar; p++) cols[p][i] = f[k++];
    } else {
      const dv = new DataView(buffer);
      const masks = bits.map((b, p) => {
        if (dtype !== 'I' || !(ranges[p] > 0) || b > 32) return 0;
        let m = 1;
        while (m < ranges[p]) m *= 2;
        return m - 1 < Math.pow(2, b) - 1 ? m - 1 : 0;
      });
      let o = dS;
      for (let i = 0; i < nTot; i++) {
        for (let p = 0; p < nPar; p++) {
          let v;
          const b = bits[p];
          if (dtype === 'F') v = dv.getFloat32(o, little);
          else if (dtype === 'D') v = dv.getFloat64(o, little);
          else if (b === 8) v = dv.getUint8(o);
          else if (b === 16) v = dv.getUint16(o, little);
          else if (b === 32) v = dv.getUint32(o, little);
          else if (b === 64) v = Number(dv.getBigUint64(o, little));
          else throw new Error('unsupported integer width ' + b);
          if (masks[p]) v = v % (masks[p] + 1);
          if (logAmp[p]) v = Math.pow(10, logAmp[p][0] * v / (ranges[p] || 1)) * logAmp[p][1];
          cols[p][i] = v;
          o += b / 8;
        }
      }
    }

    const spillKey = ['$SPILLOVER', 'SPILL', '$SPILL', 'SPILLOVER'].find(k => text[k]);
    const spill = spillKey ? parseSpill(text[spillKey], names) : null;
    return {
      name: fileName,
      version,
      text,
      nEvents: nTot,
      channels: names.map((n, p) => ({ name: n, label: labels[p], range: ranges[p], data: cols[p], logAmp: !!logAmp[p] })),
      spill,
      comp: spill ? { names: spill.names.slice(), matrix: spill.matrix.map(r => r.slice()) } : null,
    };
  }

  /* ---------- compensation ---------- */
  function invert(M) {
    const n = M.length;
    const A = M.map((r, i) => r.concat(Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))));
    for (let c = 0; c < n; c++) {
      let piv = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
      if (Math.abs(A[piv][c]) < 1e-12) throw new Error('compensation matrix is singular');
      [A[c], A[piv]] = [A[piv], A[c]];
      const d = A[c][c];
      for (let j = 0; j < 2 * n; j++) A[c][j] /= d;
      for (let r = 0; r < n; r++) {
        if (r === c) continue;
        const f = A[r][c];
        if (f) for (let j = 0; j < 2 * n; j++) A[r][j] -= f * A[c][j];
      }
    }
    return A.map(r => r.slice(n));
  }

  // Adds "Comp-<name>" channels computed as observed · S⁻¹.
  function compensate(sample, enabled) {
    sample.channels = sample.channels.filter(c => !c.isComp);
    sample.compError = null;
    if (!enabled || !sample.comp) return;
    const { names, matrix } = sample.comp;
    const src = names.map(n => sample.channels.find(c => c.name === n));
    if (src.some(c => !c)) { sample.compError = 'matrix refers to a channel this sample lacks'; return; }
    let inv;
    try { inv = invert(matrix); } catch (e) { sample.compError = e.message; return; }
    const k = names.length, N = sample.nEvents;
    const flat = new Float64Array(k * k);
    for (let a = 0; a < k; a++) for (let b = 0; b < k; b++) flat[a * k + b] = inv[a][b];
    const out = names.map(() => new Float32Array(N));
    const v = new Float64Array(k);
    const data = src.map(c => c.data);
    for (let i = 0; i < N; i++) {
      for (let a = 0; a < k; a++) v[a] = data[a][i];
      for (let b = 0; b < k; b++) {
        let s = 0;
        for (let a = 0; a < k; a++) s += v[a] * flat[a * k + b];
        out[b][i] = s;
      }
    }
    names.forEach((n, b) => sample.channels.push({
      name: 'Comp-' + n, label: src[b].label, range: src[b].range, data: out[b], isComp: true,
    }));
  }

  /* ---------- writer (FCS 3.1, float, little-endian) ---------- */
  function writeFCS(sample, idx) {
    const chans = sample.channels.filter(c => !c.isComp);
    const nPar = chans.length, nEv = idx.length;
    const kw = [
      ['$BYTEORD', '1,2,3,4'], ['$DATATYPE', 'F'], ['$MODE', 'L'], ['$NEXTDATA', '0'],
      ['$PAR', String(nPar)], ['$TOT', String(nEv)], ['$CYT', 'Flojoke export'],
      ['$BEGINANALYSIS', '0'], ['$ENDANALYSIS', '0'], ['$BEGINSTEXT', '0'], ['$ENDSTEXT', '0'],
    ];
    chans.forEach((c, i) => {
      const p = i + 1;
      kw.push(['$P' + p + 'N', c.name], ['$P' + p + 'B', '32'], ['$P' + p + 'E', '0,0'],
        ['$P' + p + 'R', String(c.range || 262144)]);
      if (c.label) kw.push(['$P' + p + 'S', c.label]);
    });
    if (sample.comp) {
      const { names, matrix } = sample.comp;
      kw.push(['$SPILLOVER', [names.length, ...names, ...matrix.flat()].join(',')]);
    }
    const esc = s => String(s).replace(/\|/g, '||');
    const pad = n => String(n).padStart(12, '0');
    const build = (b, e) => '|' + kw.concat([['$BEGINDATA', pad(b)], ['$ENDDATA', pad(e)]])
      .filter(([, v]) => String(v).length)
      .map(([k, v]) => esc(k) + '|' + esc(v)).join('|') + '|';
    const enc = new TextEncoder();
    const tS = 58;
    const tLen = enc.encode(build(0, 0)).length;
    const tE = tS + tLen - 1;
    const dLen = nEv * nPar * 4;
    const dS = dLen ? tE + 1 : 0, dE = dLen ? tE + dLen : 0;
    const textBytes = enc.encode(build(dS, dE));
    const buf = new ArrayBuffer(tE + 1 + dLen);
    const u8 = new Uint8Array(buf);
    const f8 = n => (n > 99999999 ? '0' : String(n)).padStart(8, ' ');
    const header = 'FCS3.1    ' + f8(tS) + f8(tE) + f8(dS) + f8(dE) + f8(0) + f8(0);
    for (let i = 0; i < header.length; i++) u8[i] = header.charCodeAt(i);
    u8.set(textBytes, tS);
    const dv = new DataView(buf);
    let o = tE + 1;
    for (let j = 0; j < nEv; j++) {
      const i = idx[j];
      for (let p = 0; p < nPar; p++) { dv.setFloat32(o, chans[p].data[i], true); o += 4; }
    }
    return buf;
  }

  FJ.parseFCS = parseFCS;
  FJ.writeFCS = writeFCS;
  FJ.compensate = compensate;
  FJ.invertMatrix = invert;
})(typeof window !== 'undefined' ? (window.FJ = window.FJ || {}) : (globalThis.FJ = globalThis.FJ || {}));

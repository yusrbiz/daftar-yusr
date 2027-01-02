// رسوم بيانية خفيفة (SVG) تعمل داخل التطبيق وداخل ملفات PDF دون أي مكتبة خارجية

export const CHART_COLORS = {
  debt_me: '#00A651', // ديون جديدة لك (نفس لون «دين لي»)
  received: '#0A7CFF', // مقبوضات (نفس لون «قبضت»)
  debt_on: '#FF5A1F', // ديون جديدة عليك
  paid: '#B620E0', // مدفوعات
  discount: '#E8173A', // خصومات
  expense: '#7A8699', // مصاريف
  cash: '#4F46E5', // بيع وشراء نقدي (نفس لون «نقدي» في القوائم)
  balMe: '#1F5E8E',
  balOn: '#E36A2E',
};

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** تنسيق مختصر للمحور: 1.2k / 3.4M */
export function shortNum(cents) {
  const v = Math.abs(cents) / 100;
  if (v >= 1e9) return `${+(v / 1e9).toFixed(1)}B`;
  if (v >= 1e6) return `${+(v / 1e6).toFixed(1)}M`;
  if (v >= 1e3) return `${+(v / 1e3).toFixed(1)}k`;
  return `${Math.round(v)}`;
}

function niceMax(v) {
  if (v <= 0) return 100;
  const p = 10 ** Math.floor(Math.log10(v));
  const n = v / p;
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10;
  return step * p;
}

/** مفتاح الألوان مع التفاف تلقائي إلى أكثر من سطر. يعيد {svg, h} */
function legend(series, W, y, textColor) {
  let x = 8;
  let row = 0;
  const parts = [];
  for (const s of series) {
    const w = 26 + s.name.length * 6.6;
    if (x + w > W - 4 && x > 8) { x = 8; row++; }
    parts.push(`<g transform="translate(${x.toFixed(1)},${y + row * 20})"><rect width="11" height="11" rx="3" fill="${s.color}"/><text x="16" y="10" font-size="11.5" fill="${textColor}">${esc(s.name)}</text></g>`);
    x += w + 10;
  }
  return { svg: parts.join(''), h: (row + 1) * 20 };
}

/**
 * أعمدة متجاورة لكل فترة زمنية.
 * labels: أسماء الفترات، series: [{name, color, values:[cents]}]
 */
export function barChart({ labels, series, width = 640, height = 260, text = '#5A6474', grid = '#E3E7ED' }) {
  const S = series.filter((s) => s.values.some((v) => v));
  if (!S.length || !labels.length) return '';
  const lg = legend(S, width, 6, text);
  const top = lg.h + 16;
  const bottom = 26;
  const left = 40;
  const right = 10;
  const H = height - top - bottom;
  const W = width - left - right;
  const max = niceMax(Math.max(...S.flatMap((s) => s.values)));
  const n = labels.length;
  const gw = W / n;
  const bw = Math.max(3, Math.min(24, (gw * 0.86) / S.length));
  const out = [];
  for (let i = 0; i <= 4; i++) {
    const y = top + H - (H * i) / 4;
    out.push(`<line x1="${left}" x2="${width - right}" y1="${y}" y2="${y}" stroke="${grid}" stroke-width="1" ${i ? 'stroke-dasharray="3 4"' : ''}/>`);
    out.push(`<text x="${left - 6}" y="${y + 4}" font-size="11" text-anchor="end" fill="${text}">${shortNum((max * i) / 4)}</text>`);
  }
  const every = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(W / 30))));
  labels.forEach((lb, i) => {
    const gx = left + gw * i + (gw - bw * S.length) / 2;
    S.forEach((s, j) => {
      const v = s.values[i] || 0;
      const h = (H * v) / max;
      if (h > 0) out.push(`<rect x="${(gx + bw * j).toFixed(1)}" y="${(top + H - h).toFixed(1)}" width="${(bw - 1.5).toFixed(1)}" height="${Math.max(1.5, h).toFixed(1)}" rx="${Math.min(4, bw / 3).toFixed(1)}" fill="${s.color}"/>`);
    });
    if (i % every === 0) out.push(`<text x="${(left + gw * i + gw / 2).toFixed(1)}" y="${height - 10}" font-size="11" text-anchor="middle" fill="${text}">${esc(lb)}</text>`);
  });
  return `<svg viewBox="0 0 ${width} ${height}" width="100%" xmlns="http://www.w3.org/2000/svg" direction="ltr" style="display:block;font-family:inherit;direction:ltr">${lg.svg}${out.join('')}</svg>`;
}

/** خطوط مع تظليل (مثل تطوّر الرصيد عبر الفترة) */
export function lineChart({ labels, series, width = 640, height = 230, text = '#5A6474', grid = '#E3E7ED' }) {
  const S = series.filter((s) => s.values.some((v) => v));
  if (!S.length || labels.length < 2) return '';
  const lg = legend(S, width, 6, text);
  const top = lg.h + 16;
  const bottom = 26;
  const left = 40;
  const right = 12;
  const H = height - top - bottom;
  const W = width - left - right;
  const max = niceMax(Math.max(...S.flatMap((s) => s.values)));
  const n = labels.length;
  const X = (i) => left + (W * i) / (n - 1);
  const Y = (v) => top + H - (H * v) / max;
  const out = [];
  for (let i = 0; i <= 4; i++) {
    const y = top + H - (H * i) / 4;
    out.push(`<line x1="${left}" x2="${width - right}" y1="${y}" y2="${y}" stroke="${grid}" stroke-width="1" ${i ? 'stroke-dasharray="3 4"' : ''}/>`);
    out.push(`<text x="${left - 6}" y="${y + 4}" font-size="11" text-anchor="end" fill="${text}">${shortNum((max * i) / 4)}</text>`);
  }
  const defs = [];
  S.forEach((s, k) => {
    const id = `lg${k}${Math.random().toString(36).slice(2, 7)}`;
    defs.push(`<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${s.color}" stop-opacity=".28"/><stop offset="1" stop-color="${s.color}" stop-opacity="0"/></linearGradient>`);
    const pts = s.values.map((v, i) => `${X(i).toFixed(1)},${Y(v || 0).toFixed(1)}`);
    out.push(`<path d="M${pts[0]} L${pts.slice(1).join(' L')} L${X(n - 1).toFixed(1)},${top + H} L${left},${top + H} Z" fill="url(#${id})"/>`);
    out.push(`<polyline points="${pts.join(' ')}" fill="none" stroke="${s.color}" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/>`);
    const lx = X(n - 1);
    const ly = Y(s.values[n - 1] || 0);
    out.push(`<circle cx="${lx.toFixed(1)}" cy="${ly.toFixed(1)}" r="4.5" fill="#fff" stroke="${s.color}" stroke-width="2.4"/>`);
  });
  const every = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(W / 40))));
  labels.forEach((lb, i) => { if (i % every === 0 || i === n - 1) out.push(`<text x="${X(i).toFixed(1)}" y="${height - 10}" font-size="11" text-anchor="middle" fill="${text}">${esc(lb)}</text>`); });
  return `<svg viewBox="0 0 ${width} ${height}" width="100%" xmlns="http://www.w3.org/2000/svg" direction="ltr" style="display:block;font-family:inherit;direction:ltr"><defs>${defs.join('')}</defs>${lg.svg}${out.join('')}</svg>`;
}

/** حلقة توزيع النسب مع مفتاح الألوان */
export function donutChart({ items, centerTop = '', centerBottom = '', width = 640, height = 230, compact = false, text = '#5A6474', strong = '#111827', track = '#EEF1F5' }) {
  const list = items.filter((x) => x.value > 0);
  if (!list.length) return '';
  const total = list.reduce((a, x) => a + x.value, 0);
  const cx = compact ? width / 2 : 115;
  const cy = compact ? 100 : height / 2;
  const r = compact ? 74 : 82;
  const sw = compact ? 26 : 30;
  const C = 2 * Math.PI * r;
  let off = 0;
  const arcs = list.map((x) => {
    const len = (C * x.value) / total;
    const gap = list.length > 1 ? Math.min(3, len / 3) : 0;
    const s = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${x.color}" stroke-width="${sw}" stroke-dasharray="${Math.max(0.1, len - gap).toFixed(2)} ${(C - len + gap).toFixed(2)}" stroke-dashoffset="${(-off).toFixed(2)}" transform="rotate(-90 ${cx} ${cy})"/>`;
    off += len;
    return s;
  });
  const lx = compact ? 10 : 250;
  const ly = compact ? 214 : 34;
  const rows = list.map((x, i) => {
    const y = ly + i * 28;
    const pct = Math.round((x.value / total) * 100);
    return `<g transform="translate(${lx},${y})"><rect width="13" height="13" rx="4" fill="${x.color}" y="-10"/><text x="20" font-size="12.5" fill="${strong}">${esc(x.label)}</text><text x="${width - lx - 10}" font-size="12.5" text-anchor="end" fill="${text}">${pct}% · ${esc(x.amount || shortNum(x.value))}</text></g>`;
  });
  return `<svg viewBox="0 0 ${width} ${compact ? ly + list.length * 28 : Math.max(height, 34 + list.length * 30)}" width="100%" xmlns="http://www.w3.org/2000/svg" direction="ltr" style="display:block;font-family:inherit;direction:ltr">
    <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${track}" stroke-width="${sw}"/>${arcs.join('')}
    <text x="${cx}" y="${cy - 2}" font-size="20" font-weight="800" text-anchor="middle" fill="${strong}">${esc(centerTop)}</text>
    <text x="${cx}" y="${cy + 20}" font-size="12" text-anchor="middle" fill="${text}">${esc(centerBottom)}</text>
    ${rows.join('')}</svg>`;
}

/** أعمدة أفقية لأعلى الأسماء */
export function hbarChart({ items, color = '#2F6FDB', width = 640, text = '#5A6474', strong = '#111827', track = '#EEF1F5' }) {
  const list = items.filter((x) => x.value > 0);
  if (!list.length) return '';
  const max = Math.max(...list.map((x) => x.value));
  const rowH = 34;
  const height = list.length * rowH + 8;
  const barX = 8;
  const barW = width - 16;
  const rows = list.map((x, i) => {
    const y = 6 + i * rowH;
    const w = Math.max(4, (barW * x.value) / max);
    return `<g><rect x="${barX}" y="${y + 16}" width="${barW}" height="9" rx="4.5" fill="${track}"/><rect x="${barX}" y="${y + 16}" width="${w.toFixed(1)}" height="9" rx="4.5" fill="${x.color || color}"/>
      <text x="${width - 8}" y="${y + 11}" font-size="12.5" text-anchor="end" fill="${strong}">${esc(x.label)}</text>
      <text x="8" y="${y + 11}" font-size="12" fill="${text}">${esc(x.amount || shortNum(x.value))}</text></g>`;
  });
  return `<svg viewBox="0 0 ${width} ${height}" width="100%" xmlns="http://www.w3.org/2000/svg" direction="ltr" style="display:block;font-family:inherit;direction:ltr">${rows.join('')}</svg>`;
}

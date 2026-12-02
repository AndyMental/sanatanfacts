// Tiny inline-SVG charts for the admin dashboard (no chart library).
// Colours come from CSS custom properties on .adm (light + dark steps), text uses text inks.
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const nice = (m: number) => { if (m <= 4) return 4; const p = 10 ** Math.floor(Math.log10(m)); const f = m / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p; };
/** Rounded-top bar path anchored to the baseline. */
const bar = (x: number, y: number, w: number, h: number, r = 3) => {
  if (h <= 0) return '';
  const rr = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
};
const legend = (series: { label: string; color: string }[]) =>
  `<div class="lg">${series.map((s) => `<span><i style="background:${s.color}"></i>${esc(s.label)}</span>`).join('')}</div>`;

export type Series = { label: string; color: string; values: number[] };

/** Grouped vertical bars (e.g. submissions vs decisions per week). Hover tooltips via <title>. */
export function groupedBars(labels: string[], series: Series[], opts: { height?: number; title: string }) {
  const W = 640, H = opts.height ?? 220, L = 34, B = 26, T = 10, R = 6;
  const max = nice(Math.max(1, ...series.flatMap((s) => s.values)));
  const pw = W - L - R, ph = H - T - B, gw = pw / labels.length, bw = Math.max(3, Math.min(18, (gw - 6) / series.length - 2));
  const y = (v: number) => T + ph - (v / max) * ph;
  const ticks = max % 2 ? [0, max] : [0, max / 2, max];
  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(opts.title)}" class="chart">`;
  svg += ticks.map((t) => `<line x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}" class="grid"/><text x="${L - 6}" y="${y(t) + 4}" text-anchor="end" class="ax">${t}</text>`).join('');
  labels.forEach((lab, i) => {
    const gx = L + i * gw + (gw - series.length * (bw + 2)) / 2;
    series.forEach((s, j) => {
      const v = s.values[i] ?? 0, x = gx + j * (bw + 2);
      svg += `<g class="hit"><rect x="${L + i * gw}" y="${T}" width="${gw}" height="${ph}" fill="transparent"/><path d="${bar(x, y(v), bw, T + ph - y(v))}" fill="${s.color}"/><title>${esc(lab)} · ${esc(s.label)}: ${v}</title></g>`;
    });
    if (labels.length <= 12 || i % 2 === 0) svg += `<text x="${L + i * gw + gw / 2}" y="${H - 8}" text-anchor="middle" class="ax">${esc(lab.slice(5))}</text>`;
  });
  return svg + `<line x1="${L}" x2="${W - R}" y1="${T + ph}" y2="${T + ph}" class="base"/></svg>` + (series.length > 1 ? legend(series) : '');
}

/** Stacked vertical bars with a 2px surface gap between segments. */
export function stackedBars(labels: string[], series: Series[], opts: { height?: number; title: string }) {
  const W = 640, H = opts.height ?? 220, L = 34, B = 26, T = 10, R = 6;
  const totals = labels.map((_, i) => series.reduce((s, x) => s + (x.values[i] ?? 0), 0));
  const max = nice(Math.max(1, ...totals));
  const pw = W - L - R, ph = H - T - B, gw = pw / labels.length, bw = Math.max(4, Math.min(28, gw - 8));
  const sc = (v: number) => (v / max) * ph;
  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(opts.title)}" class="chart">`;
  svg += (max % 2 ? [0, max] : [0, max / 2, max]).map((t) => `<line x1="${L}" x2="${W - R}" y1="${T + ph - sc(t)}" y2="${T + ph - sc(t)}" class="grid"/><text x="${L - 6}" y="${T + ph - sc(t) + 4}" text-anchor="end" class="ax">${t}</text>`).join('');
  labels.forEach((lab, i) => {
    let base = T + ph; const x = L + i * gw + (gw - bw) / 2;
    const tip = `${lab}: ` + series.map((s) => `${s.label} ${s.values[i] ?? 0}`).join(', ');
    svg += `<g class="hit"><title>${esc(tip)}</title><rect x="${L + i * gw}" y="${T}" width="${gw}" height="${ph}" fill="transparent"/>`;
    const segs = series.filter((s) => (s.values[i] ?? 0) > 0);
    segs.forEach((s, k) => {
      const h = sc(s.values[i]); const top = k === segs.length - 1;
      svg += top ? `<path d="${bar(x, base - h, bw, h)}" fill="${s.color}"/>` : `<rect x="${x}" y="${base - h}" width="${bw}" height="${Math.max(0, h - 2)}" fill="${s.color}"/>`;
      base -= h;
    });
    svg += `</g>`;
    if (labels.length <= 12 || i % 2 === 0) svg += `<text x="${L + i * gw + gw / 2}" y="${H - 8}" text-anchor="middle" class="ax">${esc(lab.slice(5))}</text>`;
  });
  return svg + `<line x1="${L}" x2="${W - R}" y1="${T + ph}" y2="${T + ph}" class="base"/></svg>` + legend(series);
}

/** Horizontal magnitude bars, one hue, direct value labels. */
export function hbars(rows: { label: string; value: number; sub?: string }[], opts: { title: string; color?: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  if (!rows.length) return '<p class="muted">Nothing yet.</p>';
  return `<div class="hb" role="img" aria-label="${esc(opts.title)}">${rows.map((r) => `<div class="hb-row" title="${esc(r.label)}: ${r.value}${r.sub ? ` (${esc(r.sub)})` : ''}"><span class="hb-l">${esc(r.label)}</span><span class="hb-t"><i style="width:${(r.value / max) * 100}%;background:${opts.color ?? 'var(--s1)'}"></i></span><b>${r.value}</b></div>`).join('')}</div>`;
}

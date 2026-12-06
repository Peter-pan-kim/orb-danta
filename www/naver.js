// 네이버 증권 데이터 불러오기 (앱 안에서는 CapacitorHttp가 네이티브로 요청 → CORS 제한 없음)
(function (g) {
  const DEFAULT_WATCHLIST = {
    '005930': '삼성전자', '000660': 'SK하이닉스', '373220': 'LG에너지솔루션', '005380': '현대차',
    '035420': 'NAVER', '035720': '카카오', '247540': '에코프로비엠', '086520': '에코프로',
  };
  const HEADERS = { Referer: 'https://m.stock.naver.com/' };
  const pad = n => String(n).padStart(2, '0');
  const ymd = d => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
  const num = x => typeof x === 'string' ? parseFloat(x.replace(/,/g, '')) : Number(x);
  const pick = (o, ...ks) => { for (const k of ks) if (o && o[k] != null) return o[k]; };

  async function getText(url) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 8000);
    try {
      const r = await fetch(url, { headers: HEADERS, signal: ctl.signal });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.text();
    } finally { clearTimeout(t); }
  }

  // "202612040901" → bar time/mins
  function stamp(s) {
    s = String(s);
    const y = +s.slice(0, 4), mo = +s.slice(4, 6), d = +s.slice(6, 8), h = +s.slice(8, 10), mi = +s.slice(10, 12);
    return { time: Date.UTC(y, mo - 1, d, h, mi) / 1000, mins: h * 60 + mi, day: s.slice(0, 8) };
  }

  async function minuteApi(code, day) {
    const d = ymd(day);
    const txt = await getText(`https://api.stock.naver.com/chart/domestic/item/${code}/minute?startDateTime=${d}0900&endDateTime=${d}1530`);
    let data = JSON.parse(txt);
    if (!Array.isArray(data)) data = pick(data, 'priceInfos', 'datas', 'result') || [];
    const rows = data.map(it => {
      const st = stamp(pick(it, 'localDateTime', 'localDate', 'dt'));
      const c = num(pick(it, 'currentPrice', 'closePrice', 'close'));
      return Object.assign(st, {
        open: num(pick(it, 'openPrice', 'open') ?? c), high: num(pick(it, 'highPrice', 'high') ?? c),
        low: num(pick(it, 'lowPrice', 'low') ?? c), close: c,
        vol: pick(it, 'tradingVolume', 'volume'), acc: pick(it, 'accumulatedTradingVolume'),
      });
    }).filter(r => r.day === d && isFinite(r.close)).sort((a, b) => a.time - b.time);
    rows.forEach((r, i) => {
      if (r.vol != null) r.volume = num(r.vol);
      else if (r.acc != null) r.volume = Math.max(0, num(r.acc) - (i ? num(rows[i - 1].acc) : 0));
      else r.volume = 0;
    });
    return rows;
  }

  async function minuteFchart(code, day) {
    const d = ymd(day);
    const txt = await getText(`https://fchart.stock.naver.com/sise.nhn?symbol=${code}&timeframe=minute&count=2000&requestType=0`);
    const rows = [];
    for (const m of txt.matchAll(/data="([^"]+)"/g)) {
      const f = m[1].split('|');
      if (f.length < 6 || !f[4] || f[4] === 'null' || !f[0].startsWith(d)) continue;
      const c = num(f[4]);
      const o = f[1] && f[1] !== 'null' ? num(f[1]) : c;
      const h = f[2] && f[2] !== 'null' ? num(f[2]) : Math.max(o, c);
      const l = f[3] && f[3] !== 'null' ? num(f[3]) : Math.min(o, c);
      rows.push(Object.assign(stamp(f[0]), { open: o, high: h, low: l, close: c, volume: num(f[5]) }));
    }
    return rows.sort((a, b) => a.time - b.time);
  }

  async function minuteBars(code, day) {
    for (const fn of [minuteApi, minuteFchart]) {
      try { const r = await fn(code, day); if (r.length) return r; } catch (e) { /* 다음 방법 */ }
    }
    return [];
  }

  async function stockName(code) {
    if (DEFAULT_WATCHLIST[code]) return DEFAULT_WATCHLIST[code];
    try { const j = JSON.parse(await getText(`https://m.stock.naver.com/api/stock/${code}/basic`)); return pick(j, 'stockName', 'itemName') || code; }
    catch (e) { return code; }
  }

  async function ranking(kind, market, n = 15) {
    try {
      const j = JSON.parse(await getText(`https://m.stock.naver.com/api/stocks/${kind}/${market}?page=1&pageSize=${n}`));
      const items = Array.isArray(j) ? j : (j.stocks || []);
      const out = {};
      for (const it of items) { const c = String(pick(it, 'itemCode', 'code') || ''); if (/^\d{6}$/.test(c)) out[c] = pick(it, 'stockName', 'name') || c; }
      return out;
    } catch (e) { return {}; }
  }

  function recentWeekdays(n, from) {
    const out = []; const d = new Date(from);
    while (out.length < n) { if (d.getDay() > 0 && d.getDay() < 6) out.push(new Date(d)); d.setDate(d.getDate() - 1); }
    return out;
  }

  // ---- 데모 데이터 (네이버 연결 없이 화면 확인용) ----
  function demoBars(seed, day, scenario) {
    let s = seed * 9301 + 49297;
    const rnd = () => (s = (s * 9301 + 49297) % 233280) / 233280;
    const gauss = () => { let u = 0; for (let i = 0; i < 6; i++) u += rnd(); return (u - 3) / Math.sqrt(0.5); };
    const rows = []; let price = 50000;
    const y = day.getFullYear(), mo = day.getMonth(), dd = day.getDate();
    for (let i = 0; i < 381; i++) {
      const mins = 540 + i;
      let drift = 0;
      if (scenario === 'breakout' && i >= 75 && i < 160) drift = 0.0011;
      if (scenario === 'fail' && i >= 70 && i < 80) drift = 0.0012;
      if (scenario === 'fail' && i >= 80 && i < 140) drift = -0.0012;
      const o = price, c = o * (1 + drift + gauss() * 0.0012);
      const h = Math.max(o, c) * (1 + Math.abs(gauss() * 0.0005)), l = Math.min(o, c) * (1 - Math.abs(gauss() * 0.0005));
      const v = Math.round((8000 + rnd() * 7000) * (drift > 0 ? 3 : 1) * (i < 10 ? 2.5 : 1));
      const r10 = x => Math.round(x / 10) * 10;
      rows.push({ time: Date.UTC(y, mo, dd, Math.floor(mins / 60), mins % 60) / 1000, mins, open: r10(o), high: r10(h), low: r10(l), close: r10(c), volume: v });
      price = c;
    }
    return rows;
  }

  g.Naver = { DEFAULT_WATCHLIST, minuteBars, stockName, ranking, recentWeekdays, demoBars, ymd };
  if (typeof module !== 'undefined') module.exports = g.Naver;
})(typeof window !== 'undefined' ? window : globalThis);

'use strict';
const TZ = 'Asia/Kuala_Lumpur';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rm = (c, dec) => { const neg = c < 0; c = Math.abs(c); const w = Math.floor(c / 100).toLocaleString('en-US'); const d = c % 100; return (neg ? '-' : '') + 'RM' + w + (d || dec ? '.' + String(d).padStart(2, '0') : ''); };
const dtf = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
function fdt(ms) { if (!ms) return ''; const o = {}; for (const p of dtf.formatToParts(new Date(ms))) o[p.type] = p.value; if (o.hour === '24') o.hour = '00'; return `${o.year}-${o.month}-${o.day} ${o.hour}:${o.minute}`; }
const fd = (ms) => fdt(ms).slice(0, 10);
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Date.now() + '-' + Math.random().toString(36).slice(2, 12));
const ls = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch {} }, del(k) { try { localStorage.removeItem(k); } catch {} } };

async function api(path, { method = 'GET', body } = {}) {
  let r;
  try {
    r = await fetch(path, { method, headers: { 'Content-Type': 'application/json' }, body: method === 'GET' ? undefined : JSON.stringify(body || {}), credentials: 'same-origin' });
  } catch (e) { const er = new Error('网络连接失败，请检查网络后重试'); er.network = true; throw er; }
  let d = {}; try { d = await r.json(); } catch {}
  if (!r.ok) {
    const er = new Error(d.error || `出错了（${r.status}）`); er.status = r.status; er.code = d.code; er.data = d;
    if (r.status === 401) window.dispatchEvent(new CustomEvent('auth-required', { detail: d.code }));
    throw er;
  }
  return d;
}

function toast(msg, kind = '', ms = 3500) {
  let box = $('.toasts'); if (!box) { box = document.createElement('div'); box.className = 'toasts'; document.body.appendChild(box); }
  const t = document.createElement('div'); t.className = 'toast ' + kind; t.textContent = msg; box.appendChild(t);
  setTimeout(() => t.remove(), ms);
}
function modal(html, { wide, onClose } = {}) {
  const ov = document.createElement('div'); ov.className = 'overlay';
  ov.innerHTML = `<div class="modal ${wide ? 'wide' : ''}" role="dialog">${html}</div>`;
  document.body.appendChild(ov);
  const close = () => { ov.remove(); onClose && onClose(); };
  ov.addEventListener('mousedown', (e) => { if (e.target === ov) close(); });
  return { el: ov.firstChild, close, overlay: ov };
}
// 实时：EventSource 会自动重连；每次（重新）连上都回调一次，让页面重新拉最新资料
function live(url, onChange, onStatus) {
  let es, alive = true;
  const open = () => {
    es = new EventSource(url);
    es.addEventListener('hello', () => { onStatus && onStatus(true); onChange({ why: 'connect' }); });
    es.addEventListener('changed', (e) => { let d = {}; try { d = JSON.parse(e.data); } catch {} onChange(d); });
    es.onerror = () => { onStatus && onStatus(false); if (es.readyState === 2 && alive) setTimeout(open, 3000); };
  };
  open();
  // 备援：每 20 秒对一次账，防止推送被代理拦截
  const t = setInterval(() => onChange({ why: 'poll' }), 20000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) onChange({ why: 'visible' }); });
  return () => { alive = false; clearInterval(t); es && es.close(); };
}
function beep() {
  try {
    const A = window.AudioContext || window.webkitAudioContext; const c = beep.c || (beep.c = new A());
    [880, 1175].forEach((f, i) => { const o = c.createOscillator(), g = c.createGain(); o.frequency.value = f; o.connect(g); g.connect(c.destination); const t = c.currentTime + i * 0.16; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.15); o.start(t); o.stop(t + 0.16); });
  } catch {}
}
const statusLabel = { active: ['可使用', 'ok'], locked: ['柜台处理中', 'warn'], used: ['已使用', 'gray'], expired: ['已过期', 'bad'], void: ['已作废', 'gray'] };
const statusBadge = (s) => { const [t, k] = statusLabel[s] || [s, '']; return `<span class="badge ${k}">${t}</span>`; };
const notifLabel = { sent: ['已发送', 'ok'], failed: ['发送失败', 'bad'], not_connected: ['待连接', 'warn'], no_consent: ['未同意接收，未发送', 'gray'], pending: ['等待发送', 'warn'], sending: ['发送中', 'warn'] };
const notifBadge = (s) => { const [t, k] = notifLabel[s] || [s, '']; return `<span class="badge ${k}">${t}</span>`; };

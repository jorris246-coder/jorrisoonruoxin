'use strict';
const crypto = require('crypto');

const TZ = 'Asia/Kuala_Lumpur';
const MY = 8 * 3600e3; // 马来西亚固定 UTC+8，无夏令时
const DAY = 864e5;

class AppError extends Error {
  constructor(status, message, code, extra) {
    super(message);
    this.status = status;
    this.code = code || 'ERROR';
    this.extra = extra || {};
  }
}

/* ---------- 手机号 ---------- */
function validMY(n) {
  return /^1\d{8,9}$/.test(n) ? '+60' + n : null;
}
function validIntl(d) {
  if (d.startsWith('60')) return validMY(d.slice(2));
  if (/^[1-9]\d{7,14}$/.test(d)) return '+' + d;
  return null;
}
// 本地格式 012-345 6789、0123456789、+60123456789、60123456789、0060… 都归一成 +60123456789
function normalizePhone(raw) {
  if (raw == null) return null;
  const s = String(raw).trim();
  const plus = s.startsWith('+');
  let d = s.replace(/\D/g, '');
  if (!d) return null;
  if (!plus && d.startsWith('00')) return validIntl(d.slice(2));
  if (plus) return validIntl(d);
  if (d.startsWith('60')) return validMY(d.slice(2));
  if (d.startsWith('0')) return validMY(d.slice(1));
  return validMY(d);
}
function displayPhone(e164) {
  if (!e164) return '';
  if (e164.startsWith('+60')) {
    const n = e164.slice(3);
    if (n.length === 9) return `+60 ${n.slice(0, 2)}-${n.slice(2, 5)} ${n.slice(5)}`;
    return `+60 ${n.slice(0, 2)}-${n.slice(2, 6)} ${n.slice(6)}`;
  }
  return e164;
}
const last4 = (p) => String(p).replace(/\D/g, '').slice(-4);

/* ---------- 金额（统一用 sen 整数） ---------- */
function parseMoney(raw) {
  if (raw == null) return null;
  const s = String(raw).replace(/RM/gi, '').replace(/[,\s]/g, '');
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(s)) return null;
  const [a, b = ''] = s.split('.');
  return parseInt(a, 10) * 100 + parseInt((b + '00').slice(0, 2), 10);
}
function fmtRM(c, forceDec) {
  const neg = c < 0; c = Math.abs(c);
  const whole = Math.floor(c / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const dec = c % 100;
  return (neg ? '-' : '') + 'RM' + whole + (dec || forceDec ? '.' + String(dec).padStart(2, '0') : '');
}

/* ---------- 时间（马来西亚） ---------- */
function parts(ms) {
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  const o = {};
  for (const p of f.formatToParts(new Date(ms))) o[p.type] = p.value;
  if (o.hour === '24') o.hour = '00';
  return o;
}
function fmtDT(ms) { const p = parts(ms); return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`; }
function fmtD(ms) { const p = parts(ms); return `${p.year}-${p.month}-${p.day}`; }
const startOfDay = (ms) => Math.floor((ms + MY) / DAY) * DAY - MY;
const endOfDay = (ms) => startOfDay(ms) + DAY - 1;
function dateEnd(yyyymmdd) { // 指定截止日 23:59:59 马来西亚时间
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(yyyymmdd || '');
  if (!m) return null;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], 23, 59, 59, 999) - MY;
}

/* ---------- 随机码 / 哈希 ---------- */
const ALPHA = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
function randCode(n) { let s = ''; for (let i = 0; i < n; i++) s += ALPHA[crypto.randomInt(ALPHA.length)]; return s; }
function voucherCode() { const c = randCode(12); return `JJ-${c.slice(0, 4)}-${c.slice(4, 8)}-${c.slice(8)}`; }
function normVoucherCode(raw) {
  let s = String(raw || '').trim();
  const m = s.match(/\/v\/([^/?#\s]+)/i); // 扫到的是 https://域名/v/CODE
  if (m) s = decodeURIComponent(m[1]);
  s = s.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (s.startsWith('JJ')) s = s.slice(2);
  if (s.length !== 12) return null;
  return `JJ-${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8)}`;
}
const token = () => crypto.randomBytes(32).toString('base64url');
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
function hashPw(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  return `scrypt$${salt}$${crypto.scryptSync(pw, salt, 64).toString('hex')}`;
}
function checkPw(pw, stored) {
  const [alg, salt, hash] = String(stored).split('$');
  if (alg !== 'scrypt') return false;
  const h = crypto.scryptSync(String(pw), salt, 64);
  const b = Buffer.from(hash, 'hex');
  return b.length === h.length && crypto.timingSafeEqual(h, b);
}

module.exports = { AppError, TZ, normalizePhone, displayPhone, last4, parseMoney, fmtRM, fmtDT, fmtD, startOfDay, endOfDay, dateEnd, voucherCode, normVoucherCode, token, sha, hashPw, checkPw, randCode };

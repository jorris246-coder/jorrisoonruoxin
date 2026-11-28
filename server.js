'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const QR = require('qrcode');
const U = require('./lib/util');
const { AppError } = U;
const D = require('./lib/db');
const { get, all, run, tx, getSetting, setSetting } = D;
const core = require('./lib/core');
const wa = require('./lib/wa');

const PORT = parseInt(process.env.PORT || '3000', 10);
const PUB = path.join(__dirname, 'public');
const TRUST = process.env.TRUST_PROXY === '1' || /^https:/.test(process.env.PUBLIC_URL || '');
const routes = [];
const route = (method, pat, opts, fn) => {
  if (typeof opts === 'function') { fn = opts; opts = {}; }
  const keys = [];
  const re = new RegExp('^' + pat.replace(/:[a-z]+/gi, (m) => { keys.push(m.slice(1)); return '([^/]+)'; }) + '$');
  routes.push({ method, re, keys, auth: opts.auth, fn });
};

/* ---------- 工具 ---------- */
const parseCookies = (h) => Object.fromEntries(String(h || '').split(/;\s*/).filter(Boolean).map((c) => { const i = c.indexOf('='); return [c.slice(0, i), decodeURIComponent(c.slice(i + 1))]; }));
const clientIp = (req) => (TRUST && req.headers['x-forwarded-for'] ? String(req.headers['x-forwarded-for']).split(',')[0].trim() : req.socket.remoteAddress) || '';
const isHttps = (req) => TRUST ? (req.headers['x-forwarded-proto'] || '').includes('https') || /^https:/.test(process.env.PUBLIC_URL || '') : false;
const baseUrl = (req) => (process.env.PUBLIC_URL || `${isHttps(req) ? 'https' : 'http'}://${req.headers.host}`).replace(/\/$/, '');
function setCookie(res, req, name, val, days) {
  const c = [`${name}=${encodeURIComponent(val)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${days ? days * 86400 : 0}`];
  if (isHttps(req)) c.push('Secure');
  const prev = res.getHeader('Set-Cookie') || [];
  res.setHeader('Set-Cookie', [].concat(prev, c.join('; ')));
}
function readBody(req) {
  return new Promise((ok, bad) => {
    const chunks = []; let n = 0;
    req.on('data', (c) => { n += c.length; if (n > 200e3) { bad(new AppError(413, '请求太大')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { ok(chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {}); } catch { bad(new AppError(400, '请求格式错误')); } });
    req.on('error', bad);
  });
}
function json(res, status, obj) {
  const b = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(b);
}
function sse(req, res, channel) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.write('retry: 2000\n\nevent: hello\ndata: {}\n\n');
  core.subscribe(channel, res);
}
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };
function sendFile(res, file) {
  fs.readFile(file, (e, buf) => {
    if (e) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': file.endsWith('.html') ? 'no-store' : 'no-cache' });
    res.end(buf);
  });
}
const page = (name) => (ctx) => { sendFile(ctx.res, path.join(PUB, name)); return undefined; };

const needStaff = (ctx) => { if (!ctx.user) throw new AppError(401, '请先登录', 'AUTH'); };
const needOwner = (ctx) => { needStaff(ctx); if (ctx.user.role !== 'owner') throw new AppError(403, '只有老板可以进行此操作', 'FORBIDDEN'); };
const needMember = (ctx) => { if (!ctx.member) throw new AppError(401, '请先验证手机号码', 'MEMBER_AUTH'); };
const counterOf = (id) => { const c = get('SELECT * FROM counters WHERE id=? AND active=1', id); if (!c) throw new AppError(404, '找不到柜台'); return c; };
const staffCounter = (ctx) => { needStaff(ctx); const c = counterOf(+ctx.params.id); core.assertStoreAccess(ctx.user, c.store_id); return c; };

/* ---------- 页面 ---------- */
route('GET', '/', (c) => { c.res.writeHead(302, { Location: '/m' }); c.res.end(); });
for (const p of ['/m', '/c/:token']) route('GET', p, page('member.html'));
route('GET', '/counter', page('counter.html'));
route('GET', '/admin', page('admin.html'));
route('GET', '/print/qr', page('print-qr.html'));
route('GET', '/healthz', () => ({ ok: true }));
route('GET', '/v/:code', ({ res, params }) => {
  const code = U.normVoucherCode(params.code);
  const v = code && get('SELECT * FROM vouchers WHERE code=?', code);
  const view = v && core.voucherView(v);
  const label = !view ? '找不到此券' : { active: '可使用', locked: '使用中', used: '此券已使用', expired: '已过期', void: '已作废' }[view.status];
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(`<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>Jodie &amp; Jolie 电子券</title><body style="font-family:system-ui,'PingFang SC','Microsoft YaHei',sans-serif;background:#faf5f1;color:#3b2430;text-align:center;padding:48px 20px"><h2 style="font-family:Georgia,serif">Jodie &amp; Jolie</h2><p style="font-size:44px;margin:8px 0;font-weight:700">${view ? U.fmtRM(view.face_cents) : ''}</p><p style="font-size:22px;color:${view && ['active', 'locked'].includes(view.status) ? '#2f7d4f' : '#a33'}">${label}</p><p style="color:#8a6f78">请向店员出示此券。会员请至「我的优惠券」查看。</p></body>`);
  return undefined;
});
route('GET', '/api/qr', ({ res, query }) => {
  const t = String(query.text || '').slice(0, 400);
  if (!t) throw new AppError(400, 'text required');
  return QR.toString(t, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#2b1a22', light: '#ffffff' } }).then((svg) => {
    res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=86400' }); res.end(svg);
  });
});

/* ---------- 公共：柜台信息 / 签到 ---------- */
route('GET', '/api/public/counter/:token', ({ params }) => {
  const c = get('SELECT c.name, s.name store FROM counters c JOIN stores s ON s.id=c.store_id WHERE c.token=? AND c.active=1 AND s.active=1', params.token);
  if (!c) throw new AppError(404, '此二维码已失效，请向店员确认', 'NO_COUNTER');
  return { counter: c.name, store: c.store, otp: wa.otpStatus().mode };
});
route('POST', '/api/checkin', ({ body, ip, member }) => {
  const c = get('SELECT * FROM counters WHERE token=? AND active=1', String(body.counter_token || ''));
  if (!c) throw new AppError(404, '此二维码已失效，请向店员确认', 'NO_COUNTER');
  const r = core.checkin({ counter: c, phoneRaw: body.phone, name: body.name, marketing: !!body.marketing_opt_in, via: 'customer', ip });
  return { checkin_id: r.ci.id, position: r.position, phone: r.member.phone, phone_display: U.displayPhone(r.member.phone), verified: !!(member && member.id === r.member.id) };
});

/* ---------- 顾客：验证 / 我的 ---------- */
route('POST', '/api/otp/request', async ({ body, ip }) => core.otpRequest(body.phone, ip));
route('POST', '/api/otp/verify', ({ body, ip, res, req }) => {
  const r = core.otpVerify(body.phone, body.code, ip);
  setCookie(res, req, 'jj_m', r.token, 60);
  return { ok: true };
});
route('POST', '/api/member/logout', ({ res, req, cookies }) => { core.destroySession(cookies.jj_m); setCookie(res, req, 'jj_m', '', 0); return { ok: true }; });
route('GET', '/api/member/me', (ctx) => { needMember(ctx); return core.memberMe(ctx.member); });
route('GET', '/api/member/stream', (ctx) => { needMember(ctx); sse(ctx.req, ctx.res, `member:${ctx.member.id}`); return undefined; });
route('POST', '/api/member/redeem', (ctx) => { needMember(ctx); return core.redeem({ member: ctx.member, tierId: +ctx.body.tier_id, requestId: ctx.body.request_id }); });
route('POST', '/api/member/settings', (ctx) => {
  needMember(ctx);
  const b = ctx.body;
  if (b.marketing_opt_in !== undefined) run('UPDATE members SET marketing_opt_in=? WHERE id=?', b.marketing_opt_in ? 1 : 0, ctx.member.id);
  if (b.name !== undefined) run('UPDATE members SET name=? WHERE id=?', String(b.name).trim().slice(0, 60) || null, ctx.member.id);
  core.publish(`member:${ctx.member.id}`, {});
  return { ok: true };
});

/* ---------- 员工：登录 / 柜台 ---------- */
route('POST', '/api/login', ({ body, ip, res, req }) => {
  const r = core.login(body.username, body.password, ip);
  setCookie(res, req, 'jj_s', r.token, 14);
  return { user: r.user };
});
route('POST', '/api/logout', ({ res, req, cookies }) => { core.destroySession(cookies.jj_s); setCookie(res, req, 'jj_s', '', 0); return { ok: true }; });
route('GET', '/api/session', (ctx) => ({ user: ctx.user || null, wa: wa.status(), otp: wa.otpStatus() }));
route('GET', '/api/counters', (ctx) => {
  needStaff(ctx);
  const rows = ctx.user.role === 'owner' ? all('SELECT c.id,c.name,c.token,s.name store,s.id store_id FROM counters c JOIN stores s ON s.id=c.store_id WHERE c.active=1 AND s.active=1 ORDER BY c.id')
    : all('SELECT c.id,c.name,c.token,s.name store,s.id store_id FROM counters c JOIN stores s ON s.id=c.store_id WHERE c.active=1 AND s.active=1 AND s.id=? ORDER BY c.id', ctx.user.store_id);
  return { counters: rows.map((r) => ({ ...r, qr_url: `${baseUrl(ctx.req)}/c/${r.token}` })) };
});
route('GET', '/api/counter/:id/state', (ctx) => { const c = staffCounter(ctx); return core.counterState(c.id); });
route('GET', '/api/counter/:id/stream', (ctx) => { const c = staffCounter(ctx); sse(ctx.req, ctx.res, `counter:${c.id}`); return undefined; });
route('POST', '/api/counter/:id/checkin-manual', (ctx) => {
  const c = staffCounter(ctx);
  if (!ctx.body.customer_agreed) throw new AppError(400, '请先确认顾客同意由店员代为输入号码', 'CONSENT');
  const r = core.checkin({ counter: c, phoneRaw: ctx.body.phone, name: ctx.body.name, marketing: !!ctx.body.marketing_opt_in, via: 'staff', userId: ctx.user.id, ip: ctx.ip });
  return { checkin_id: r.ci.id, position: r.position, created: r.created };
});
route('POST', '/api/counter/:id/draft', (ctx) => { staffCounter(ctx); return core.saveDraft({ user: ctx.user, checkinId: +ctx.body.checkin_id, receipt: ctx.body.receipt_no, amount: ctx.body.amount }); });
route('POST', '/api/counter/:id/cancel', (ctx) => { staffCounter(ctx); return core.cancelCheckin({ user: ctx.user, checkinId: +ctx.body.checkin_id }); });
route('POST', '/api/counter/:id/confirm', (ctx) => {
  const c = staffCounter(ctx);
  return core.confirmTxn({ user: ctx.user, counterId: c.id, checkinId: +ctx.body.checkin_id, receiptNo: ctx.body.receipt_no, amount: ctx.body.amount, requestId: ctx.body.request_id, voucherId: ctx.body.voucher_id ? +ctx.body.voucher_id : null });
});
route('POST', '/api/counter/:id/voucher/lookup', (ctx) => { const c = staffCounter(ctx); return core.voucherLookup({ user: ctx.user, counterId: c.id, code: ctx.body.code, phoneRaw: ctx.body.phone, confirmedByCustomer: !!ctx.body.customer_agreed }); });
route('POST', '/api/counter/:id/voucher/lock', (ctx) => { const c = staffCounter(ctx); return core.voucherLock({ user: ctx.user, counterId: c.id, voucherId: +ctx.body.voucher_id, preAmount: ctx.body.pre_amount }); });
route('POST', '/api/counter/:id/voucher/release', (ctx) => { const c = staffCounter(ctx); return core.voucherRelease({ user: ctx.user, counterId: c.id, voucherId: +ctx.body.voucher_id }); });

/* ---------- 老板后台 ---------- */
const A = (m, p, fn) => route(m, '/api/admin' + p, (ctx) => { needOwner(ctx); return fn(ctx); });
A('GET', '/overview', () => core.overview());
A('GET', '/backup', ({ res }) => {
  const f = path.join(D.DATA_DIR, `backup-${Date.now()}.db`);
  D.db.exec(`VACUUM INTO '${f.replace(/'/g, "''")}'`);
  const buf = fs.readFileSync(f); fs.unlinkSync(f);
  res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="jodie-jolie-${U.fmtD(Date.now())}.db"`, 'Cache-Control': 'no-store' });
  res.end(buf); return undefined;
});
A('GET', '/stream', (ctx) => { sse(ctx.req, ctx.res, 'admin'); return undefined; });
A('GET', '/search', ({ query }) => core.search(query.q));
A('GET', '/members', ({ query }) => {
  const q = String(query.q || '').trim(), d = q.replace(/\D/g, '');
  const rows = q ? all('SELECT * FROM members WHERE phone LIKE ? OR name LIKE ? ORDER BY id DESC LIMIT 200', `%${d.replace(/^0/, '') || '@@'}%`, `%${q}%`) : all('SELECT * FROM members ORDER BY id DESC LIMIT 200');
  return { total: get('SELECT COUNT(*) n FROM members').n, members: rows.map((m) => ({ ...core.memberBrief(m), vouchers: get("SELECT COUNT(*) n FROM vouchers WHERE member_id=? AND status IN ('active','locked') AND expires_at>=?", m.id, Date.now()).n })) };
});
A('GET', '/members/:id', ({ params }) => {
  const m = get('SELECT * FROM members WHERE id=?', +params.id);
  if (!m) throw new AppError(404, '找不到会员');
  return {
    member: core.memberBrief(m), vouchers: core.vouchersOf(m.id).map((v) => ({ ...core.voucherView(v), used: core.usedInfo(v) })),
    transactions: all('SELECT * FROM transactions WHERE member_id=? ORDER BY id DESC LIMIT 100', m.id).map(core.txnView),
    ledger: all('SELECT * FROM ledger WHERE member_id=? ORDER BY id DESC LIMIT 100', m.id),
  };
});
A('GET', '/transactions', ({ query }) => {
  const q = String(query.q || '').trim();
  const rows = q ? all('SELECT * FROM transactions WHERE receipt_key LIKE ? ORDER BY id DESC LIMIT 100', `%${q.toUpperCase()}%`) : all('SELECT * FROM transactions ORDER BY id DESC LIMIT 100');
  return { transactions: rows.map(core.txnView) };
});
A('POST', '/transactions/:id/correct', (ctx) => ({ txn: core.correctTxn({ user: ctx.user, txnId: +ctx.params.id, receiptNo: ctx.body.receipt_no, amount: ctx.body.amount, reason: ctx.body.reason, allowShortfall: !!ctx.body.allow_shortfall }) }));
A('POST', '/vouchers/:id/release', (ctx) => core.voucherRelease({ user: ctx.user, counterId: 0, voucherId: +ctx.params.id }));

A('GET', '/tiers', () => ({ tiers: all('SELECT * FROM tiers ORDER BY points'), voucher_days: +getSetting('points_voucher_days', '90') }));
A('POST', '/tiers', ({ body }) => {
  const p = parseInt(body.points, 10), v = U.parseMoney(body.value);
  if (!(p > 0) || !v) throw new AppError(400, '请填写正确的积分和券面额');
  try { run('INSERT INTO tiers(points,value_cents) VALUES(?,?)', p, v); } catch { throw new AppError(409, '已有相同积分的档位'); }
  return { ok: true };
});
A('PUT', '/tiers/:id', ({ params, body }) => {
  const t = get('SELECT * FROM tiers WHERE id=?', +params.id); if (!t) throw new AppError(404, '找不到档位');
  const v = body.value != null ? U.parseMoney(body.value) : t.value_cents;
  if (!v) throw new AppError(400, '券面额格式不正确');
  run('UPDATE tiers SET value_cents=?, active=? WHERE id=?', v, body.active === undefined ? t.active : (body.active ? 1 : 0), t.id);
  return { ok: true };
});

A('GET', '/users', () => ({ users: all('SELECT u.id,u.username,u.display_name,u.role,u.store_id,u.active,s.name store FROM users u LEFT JOIN stores s ON s.id=u.store_id ORDER BY u.id') }));
A('POST', '/users', ({ body }) => {
  const un = String(body.username || '').trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,30}$/.test(un)) throw new AppError(400, '账号请用 3–30 位英文字母、数字或 . _ -');
  if (String(body.password || '').length < 8) throw new AppError(400, '密码至少 8 位');
  try { run("INSERT INTO users(username,display_name,role,pw_hash,store_id,created_at) VALUES(?,?, 'staff', ?, ?, ?)", un, String(body.display_name || un).trim(), U.hashPw(body.password), +body.store_id || 1, Date.now()); }
  catch { throw new AppError(409, '此账号已存在'); }
  return { ok: true };
});
A('PUT', '/users/:id', ({ params, body, user }) => {
  const u = get('SELECT * FROM users WHERE id=?', +params.id); if (!u) throw new AppError(404, '找不到账号');
  if (u.id === user.id && body.active === false) throw new AppError(400, '不能停用自己的账号');
  if (body.password) { if (String(body.password).length < 8) throw new AppError(400, '密码至少 8 位'); run('UPDATE users SET pw_hash=? WHERE id=?', U.hashPw(body.password), u.id); run("DELETE FROM sessions WHERE kind='user' AND subject_id=?", u.id); }
  if (body.display_name !== undefined) run('UPDATE users SET display_name=? WHERE id=?', String(body.display_name).trim(), u.id);
  if (body.store_id && u.role === 'staff') run('UPDATE users SET store_id=? WHERE id=?', +body.store_id, u.id);
  if (body.active !== undefined) { run('UPDATE users SET active=? WHERE id=?', body.active ? 1 : 0, u.id); if (!body.active) run("DELETE FROM sessions WHERE kind='user' AND subject_id=?", u.id); }
  return { ok: true };
});
A('GET', '/stores', ({ req }) => ({
  stores: all('SELECT * FROM stores ORDER BY id').map((s) => ({ ...s, counters: all('SELECT * FROM counters WHERE store_id=? ORDER BY id', s.id).map((c) => ({ ...c, qr_url: `${baseUrl(req)}/c/${c.token}` })) })), base_url: baseUrl(req),
}));
A('POST', '/stores', ({ body }) => { const n = String(body.name || '').trim(); if (!n) throw new AppError(400, '请填写门店名称'); const r = run('INSERT INTO stores(name,address) VALUES(?,?)', n, String(body.address || '').trim()); run("INSERT INTO counters(store_id,name,token) VALUES(?, '柜台 1', ?)", r.lastInsertRowid, U.token().slice(0, 16)); return { ok: true }; });
A('PUT', '/stores/:id', ({ params, body }) => { const s = get('SELECT * FROM stores WHERE id=?', +params.id); if (!s) throw new AppError(404, '找不到门店'); run('UPDATE stores SET name=?, address=?, active=? WHERE id=?', String(body.name ?? s.name).trim() || s.name, body.address ?? s.address, body.active === undefined ? s.active : (body.active ? 1 : 0), s.id); return { ok: true }; });
A('POST', '/counters', ({ body }) => { const n = String(body.name || '').trim(); if (!n || !get('SELECT 1 FROM stores WHERE id=?', +body.store_id)) throw new AppError(400, '请选择门店并填写柜台名称'); run('INSERT INTO counters(store_id,name,token) VALUES(?,?,?)', +body.store_id, n, U.token().slice(0, 16)); return { ok: true }; });
A('PUT', '/counters/:id', ({ params, body }) => { const c = get('SELECT * FROM counters WHERE id=?', +params.id); if (!c) throw new AppError(404, '找不到柜台'); run('UPDATE counters SET name=?, active=? WHERE id=?', String(body.name ?? c.name).trim() || c.name, body.active === undefined ? c.active : (body.active ? 1 : 0), c.id); return { ok: true }; });

A('GET', '/settings', () => ({ owner_notify_phone: getSetting('owner_notify_phone', ''), owner_notify_display: U.displayPhone(getSetting('owner_notify_phone', '')), points_voucher_days: +getSetting('points_voucher_days', '90'), wa: wa.status(), otp: wa.otpStatus(), mock: wa.status().mode === 'mock' }));
A('PUT', '/settings', ({ body }) => {
  if (body.owner_notify_phone !== undefined) { const p = U.normalizePhone(body.owner_notify_phone); if (!p) throw new AppError(400, '老板接收号码格式不正确'); setSetting('owner_notify_phone', p); }
  if (body.points_voucher_days !== undefined) { const d = parseInt(body.points_voucher_days, 10); if (!(d >= 1 && d <= 3650)) throw new AppError(400, '有效天数请填 1–3650'); setSetting('points_voucher_days', d); }
  return { ok: true };
});

A('POST', '/campaigns/preview', ({ body }) => core.campaignPreview(body));
A('POST', '/campaigns/send', ({ body, user }) => core.campaignSend(user, body));
A('GET', '/campaigns', () => ({
  campaigns: all('SELECT * FROM campaigns ORDER BY id DESC LIMIT 50').map((c) => ({
    id: c.id, name: c.name, face_cents: c.face_cents, min_spend_cents: c.min_spend_cents, created_at: c.created_at,
    vouchers: get('SELECT COUNT(*) n FROM vouchers WHERE campaign_id=?', c.id).n, used: get("SELECT COUNT(*) n FROM vouchers WHERE campaign_id=? AND status='used'", c.id).n,
    notif: Object.fromEntries(all('SELECT n.status, COUNT(*) n FROM notifications n JOIN vouchers v ON v.id=n.voucher_id WHERE v.campaign_id=? GROUP BY n.status', c.id).map((r) => [r.status, r.n])),
  })),
}));
A('GET', '/campaigns/:id', ({ params }) => ({
  recipients: all(`SELECT v.id vid, v.code, v.status vstatus, v.expires_at, m.phone, m.name, m.marketing_opt_in, n.id nid, n.status nstatus, n.error, n.attempts, n.sent_at
    FROM vouchers v JOIN members m ON m.id=v.member_id LEFT JOIN notifications n ON n.voucher_id=v.id WHERE v.campaign_id=? ORDER BY v.id`, +params.id)
    .map((r) => ({ ...r, phone_display: U.displayPhone(r.phone), voucher_status: core.voucherView(get('SELECT * FROM vouchers WHERE id=?', r.vid)).status })),
}));
A('GET', '/notifications', ({ query }) => ({
  notifications: all(`SELECT n.*, m.phone member_phone, v.code, v.face_cents FROM notifications n JOIN members m ON m.id=n.member_id LEFT JOIN vouchers v ON v.id=n.voucher_id
    ${query.status ? 'WHERE n.status=?' : 'WHERE ?=?'} ORDER BY n.id DESC LIMIT 100`, ...(query.status ? [query.status] : [1, 1])).map((n) => ({ ...n, member_display: U.displayPhone(n.member_phone) })),
}));
A('POST', '/notifications/resend-pending', async () => {
  const ids = all("SELECT id FROM notifications WHERE status IN ('failed','not_connected','pending')").map((r) => r.id);
  for (const id of ids) await core.dispatch(id);
  return { count: ids.length };
});
A('POST', '/notifications/:id/resend', async ({ params }) => core.resendNotification(+params.id));

/* ---------- 测试专用（仅 WA_PROVIDER=mock） ---------- */
if ((process.env.WA_PROVIDER || '') === 'mock') {
  route('POST', '/api/_test/wa-fail', ({ body }) => { setSetting('mock_fail', body.on ? '1' : '0'); return { ok: true }; });
  route('GET', '/api/_test/outbox', () => ({ outbox: all('SELECT * FROM outbox ORDER BY id') }));
}

/* ---------- 分发 ---------- */
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  try {
    res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Referrer-Policy', 'same-origin'); res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    if (req.method === 'GET' && (u.pathname.startsWith('/css/') || u.pathname.startsWith('/js/') || u.pathname === '/favicon.svg')) {
      const f = path.join(PUB, path.normalize(u.pathname).replace(/^(\.\.[/\\])+/, ''));
      if (!f.startsWith(PUB)) { res.writeHead(403); return res.end(); }
      return sendFile(res, f);
    }
    for (const r of routes) {
      if (r.method !== req.method) continue;
      const m = r.re.exec(u.pathname); if (!m) continue;
      const params = {}; r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
      const cookies = parseCookies(req.headers.cookie);
      let body = {};
      if (req.method !== 'GET') {
        if (!String(req.headers['content-type'] || '').startsWith('application/json')) throw new AppError(415, '请求格式不支持');
        body = await readBody(req);
      }
      const ctx = { req, res, params, query: Object.fromEntries(u.searchParams), body, cookies, ip: clientIp(req),
        user: core.staffAuth(cookies.jj_s), member: core.memberAuth(cookies.jj_m) };
      const out = await r.fn(ctx);
      if (out !== undefined && !res.headersSent) json(res, 200, out);
      return;
    }
    json(res, 404, { error: '找不到页面', code: 'NOT_FOUND' });
  } catch (e) {
    if (e instanceof AppError) { if (!res.headersSent) json(res, e.status, { error: e.message, code: e.code, ...e.extra }); }
    else { console.error(e); if (!res.headersSent) json(res, 500, { error: '系统出错了，请稍后再试', code: 'SERVER' }); }
  }
});
server.keepAliveTimeout = 65e3;

const made = core.ensureOwner();
if (made) console.log('已建立老板账户：', process.env.OWNER_USERNAME);
else if (made === null) console.log('⚠ 还没有老板账户。请设置环境变量 OWNER_USERNAME 和 OWNER_PASSWORD（至少 8 位）后重新启动。');
server.listen(PORT, () => {
  console.log(`Jodie & Jolie 会员系统已启动：http://localhost:${PORT}  | WhatsApp: ${wa.status().label} | 手机验证: ${wa.otpStatus().label}`);
  core.recoverNotifications().catch((e) => console.error(e));
});
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => { server.close(); process.exit(0); });

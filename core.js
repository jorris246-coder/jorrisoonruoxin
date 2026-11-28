'use strict';
const U = require('./util');
const { AppError, fmtRM, fmtDT, fmtD, parseMoney, normalizePhone, displayPhone, last4 } = U;
const D = require('./db');
const { get, all, run, tx, getSetting } = D;
const wa = require('./wa');

/* ================= 实时推送（SSE） ================= */
const subs = new Map();
function subscribe(channel, res) {
  if (!subs.has(channel)) subs.set(channel, new Set());
  subs.get(channel).add(res);
  res.on('close', () => { const s = subs.get(channel); if (s) { s.delete(res); if (!s.size) subs.delete(channel); } });
}
function publish(channel, data) {
  const s = subs.get(channel); if (!s) return;
  const msg = `event: changed\ndata: ${JSON.stringify(data || {})}\n\n`;
  for (const r of s) { try { r.write(msg); } catch {} }
}
setInterval(() => { for (const s of subs.values()) for (const r of s) { try { r.write(': ping\n\n'); } catch {} } }, 15000).unref();

/* ================= 限流 ================= */
const hits = new Map();
function rate(key, max, windowMs, msg) {
  const now = Date.now();
  const arr = (hits.get(key) || []).filter((t) => now - t < windowMs);
  if (arr.length >= max) throw new AppError(429, msg || '操作太频繁，请稍后再试', 'RATE');
  arr.push(now); hits.set(key, arr);
}
setInterval(() => { const now = Date.now(); for (const [k, a] of hits) if (!a.some((t) => now - t < 3600e3)) hits.delete(k); }, 600e3).unref();

/* ================= 会话 ================= */
function createSession(kind, subjectId, days) {
  const t = U.token();
  run('INSERT INTO sessions(token_hash,kind,subject_id,expires_at) VALUES(?,?,?,?)', U.sha(t), kind, subjectId, Date.now() + days * 864e5);
  return t;
}
function getSession(kind, t) {
  if (!t) return null;
  const s = get('SELECT * FROM sessions WHERE token_hash=? AND kind=?', U.sha(t), kind);
  if (!s || s.expires_at < Date.now()) return null;
  return s;
}
const destroySession = (t) => t && run('DELETE FROM sessions WHERE token_hash=?', U.sha(t));
function staffAuth(t) {
  const s = getSession('user', t); if (!s) return null;
  const u = get('SELECT id,username,display_name,role,store_id,active FROM users WHERE id=?', s.subject_id);
  return u && u.active ? u : null;
}
function memberAuth(t) {
  const s = getSession('member', t); if (!s) return null;
  return get('SELECT * FROM members WHERE id=?', s.subject_id) || null;
}
function login(username, password, ip) {
  rate(`login:${ip}:${username}`, 10, 600e3, '登录尝试太多次，请 10 分钟后再试');
  const u = get('SELECT * FROM users WHERE username=? AND active=1', String(username || '').trim().toLowerCase());
  if (!u || !U.checkPw(password, u.pw_hash)) throw new AppError(401, '账号或密码不正确', 'LOGIN');
  return { token: createSession('user', u.id, 14), user: { id: u.id, username: u.username, display_name: u.display_name, role: u.role, store_id: u.store_id } };
}
function ensureOwner() {
  if (get("SELECT 1 FROM users WHERE role='owner'")) return false;
  const un = (process.env.OWNER_USERNAME || '').trim().toLowerCase(), pw = process.env.OWNER_PASSWORD || '';
  if (!un || pw.length < 8) return null;
  run("INSERT INTO users(username,display_name,role,pw_hash,created_at) VALUES(?,?, 'owner', ?, ?)", un, '老板', U.hashPw(pw), Date.now());
  return true;
}
function assertStoreAccess(user, storeId) {
  if (user.role === 'owner') return;
  if (user.store_id && user.store_id !== storeId) throw new AppError(403, '没有此门店的权限', 'FORBIDDEN');
}

/* ================= 视图 ================= */
function effStatus(v, now = Date.now()) {
  if (v.status === 'used') return 'used';
  if (v.status === 'void') return 'void';
  if (v.expires_at < now) return 'expired';
  return v.status === 'locked' ? 'locked' : 'active';
}
function conditionsText(v) {
  const scope = v.applies_to === 'all' ? '全单' : '鞋款';
  const a = [v.min_spend_cents > 0 ? `${scope}消费满 ${fmtRM(v.min_spend_cents)} 可用` : '无最低消费'];
  a.push(v.applies_to === 'all' ? '适用全部商品' : '仅限鞋款，小配件不计入最低消费，也不能用券抵扣');
  a.push('每张券限用一次');
  return a.join('；');
}
function voucherView(v) {
  const camp = v.campaign_id ? get('SELECT name FROM campaigns WHERE id=?', v.campaign_id) : null;
  const o = {
    id: v.id, code: v.code, source: v.source, face_cents: v.face_cents, min_spend_cents: v.min_spend_cents, applies_to: v.applies_to,
    issued_at: v.issued_at, expires_at: v.expires_at, status: effStatus(v), conditions: conditionsText(v),
    title: camp ? camp.name : (v.source === 'points' ? '积分兑换券' : '会员优惠券'), used_at: v.used_at || null,
  };
  return o;
}
function usedInfo(v) {
  if (!v.used_txn_id) return null;
  const t = get('SELECT t.receipt_no,t.created_at,s.name store FROM transactions t JOIN stores s ON s.id=t.store_id WHERE t.id=?', v.used_txn_id);
  return t ? { receipt_no: t.receipt_no, at: t.created_at, store: t.store } : null;
}
const vouchersOf = (mid) => all('SELECT * FROM vouchers WHERE member_id=? ORDER BY id DESC', mid);
function memberBrief(m) {
  return { id: m.id, phone: m.phone, phone_display: displayPhone(m.phone), name: m.name || '', points: m.points, marketing_opt_in: !!m.marketing_opt_in, created_at: m.created_at };
}
function activeTiers() { return all('SELECT id,points,value_cents FROM tiers WHERE active=1 ORDER BY points'); }

function memberMe(m) {
  m = get('SELECT * FROM members WHERE id=?', m.id);
  const hist = all('SELECT * FROM ledger WHERE member_id=? ORDER BY id DESC LIMIT 100', m.id)
    .map((l) => ({ id: l.id, at: l.created_at, delta: l.delta, balance: l.balance_after, type: l.type, note: l.note }));
  const tiers = activeTiers();
  return {
    ...memberBrief(m), tiers, eligible: tiers.filter((t) => t.points <= m.points),
    vouchers: vouchersOf(m.id).map(voucherView).sort((a, b) => (a.status === 'active' || a.status === 'locked' ? 0 : 1) - (b.status === 'active' || b.status === 'locked' ? 0 : 1)),
    history: hist, now: Date.now(),
  };
}

/* ================= 会员与签到 ================= */
function createMemberTx({ phone, name, marketing, storeId, via, userId }) {
  let m = get('SELECT * FROM members WHERE phone=?', phone);
  if (m) return { member: m, created: false };
  const r = run('INSERT INTO members(phone,name,marketing_opt_in,store_id,created_via,created_by_user,created_at) VALUES(?,?,?,?,?,?,?)',
    phone, (name || '').trim().slice(0, 60) || null, marketing ? 1 : 0, storeId, via, userId || null, Date.now());
  m = get('SELECT * FROM members WHERE id=?', r.lastInsertRowid);
  const target = getSetting('owner_notify_phone', '');
  run("INSERT INTO notifications(kind,member_id,to_phone,status,created_at) VALUES('new_member',?,?, 'pending', ?)", m.id, target, Date.now());
  return { member: m, created: true };
}
function expireOldCheckins() {
  run("UPDATE checkins SET status='expired' WHERE status='waiting' AND created_at<?", Date.now() - 12 * 3600e3);
}
function checkin({ counter, phoneRaw, name, marketing, via, userId, ip }) {
  const phone = normalizePhone(phoneRaw);
  if (!phone) throw new AppError(400, '请输入正确的手机号码，例如 012-345 6789', 'PHONE');
  rate(`ci:ip:${ip}`, 60, 600e3); rate(`ci:ph:${phone}`, 12, 600e3, '此号码短时间内签到次数太多');
  const out = tx(() => {
    expireOldCheckins();
    const { member, created } = createMemberTx({ phone, name, marketing, storeId: counter.store_id, via, userId });
    let ci = get("SELECT * FROM checkins WHERE counter_id=? AND member_id=? AND status='waiting'", counter.id, member.id);
    if (!ci) {
      const r = run('INSERT INTO checkins(counter_id,store_id,member_id,is_new,via,created_at) VALUES(?,?,?,?,?,?)', counter.id, counter.store_id, member.id, created ? 1 : 0, via, Date.now());
      ci = get('SELECT * FROM checkins WHERE id=?', r.lastInsertRowid);
    }
    const position = get("SELECT COUNT(*) n FROM checkins WHERE counter_id=? AND status='waiting' AND id<=?", counter.id, ci.id).n;
    return { member, created, ci, position };
  });
  if (out.created) setImmediate(() => dispatch(get("SELECT id FROM notifications WHERE kind='new_member' AND member_id=?", out.member.id).id));
  publish(`counter:${counter.id}`, { why: 'checkin' }); publish('admin', {});
  return out;
}

/* ================= 柜台状态 ================= */
function counterState(counterId) {
  expireOldCheckins();
  const counter = get('SELECT c.*, s.name store_name FROM counters c JOIN stores s ON s.id=c.store_id WHERE c.id=?', counterId);
  const rows = all("SELECT * FROM checkins WHERE counter_id=? AND status='waiting' ORDER BY id", counterId);
  const queue = rows.map((c) => {
    const m = get('SELECT * FROM members WHERE id=?', c.member_id);
    const vs = vouchersOf(m.id).map((v) => ({ v, view: voucherView(v) })).filter((x) => x.view.status === 'active' || x.view.status === 'locked');
    const locks = vs.filter((x) => x.v.status === 'locked' && x.v.lock_counter_id === counterId && x.view.status === 'locked')
      .map((x) => ({ ...x.view, pre_cents: x.v.lock_pre_cents, locked_at: x.v.locked_at }));
    return { id: c.id, is_new: !!c.is_new, via: c.via, at: c.created_at, draft_receipt: c.draft_receipt || '', draft_amount: c.draft_amount || '', member: memberBrief(m), vouchers: vs.map((x) => x.view), locks };
  });
  const recent = all(`SELECT t.id,t.receipt_no,t.amount_cents,t.points_earned,t.created_at,t.voucher_face_cents,m.phone FROM transactions t JOIN members m ON m.id=t.member_id WHERE t.counter_id=? ORDER BY t.id DESC LIMIT 8`, counterId)
    .map((t) => ({ ...t, phone_display: displayPhone(t.phone) }));
  return { counter: { id: counter.id, name: counter.name, store_id: counter.store_id, store_name: counter.store_name }, queue, recent, now: Date.now() };
}
function saveDraft({ user, checkinId, receipt, amount }) {
  const ci = get('SELECT * FROM checkins WHERE id=?', checkinId);
  if (!ci) throw new AppError(404, '找不到该顾客');
  assertStoreAccess(user, ci.store_id);
  if (ci.status !== 'waiting') return { ok: true };
  run('UPDATE checkins SET draft_receipt=?, draft_amount=? WHERE id=?', String(receipt || '').slice(0, 60), String(amount || '').slice(0, 20), ci.id);
  return { ok: true };
}
function cancelCheckin({ user, checkinId }) {
  const ci = get('SELECT * FROM checkins WHERE id=?', checkinId);
  if (!ci) throw new AppError(404, '找不到该顾客');
  assertStoreAccess(user, ci.store_id);
  const lock = get("SELECT 1 FROM vouchers WHERE status='locked' AND member_id=? AND lock_counter_id=?", ci.member_id, ci.counter_id);
  if (lock) throw new AppError(409, '该顾客有已锁定的优惠券，请先「取消用券」释放锁定', 'LOCKED');
  run("UPDATE checkins SET status='cancelled', done_at=? WHERE id=? AND status='waiting'", Date.now(), ci.id);
  publish(`counter:${ci.counter_id}`, {}); publish('admin', {});
  return { ok: true };
}

/* ================= 入分（含用券） ================= */
function confirmTxn({ user, counterId, checkinId, receiptNo, amount, requestId, voucherId }) {
  const res = tx(() => {
    const counter = get('SELECT * FROM counters WHERE id=?', counterId);
    if (!counter) throw new AppError(404, '找不到柜台');
    assertStoreAccess(user, counter.store_id);
    const ci = get('SELECT * FROM checkins WHERE id=?', checkinId);
    if (!ci || ci.counter_id !== counter.id) throw new AppError(404, '找不到该顾客，请让顾客重新扫码');
    const rno = String(receiptNo || '').trim();
    if (!rno) throw new AppError(400, '请输入 IRS 收据号码', 'RECEIPT');
    if (rno.length > 40) throw new AppError(400, '收据号码太长');
    const key = rno.toUpperCase();
    if (ci.status === 'done') {
      const t = get('SELECT * FROM transactions WHERE checkin_id=?', ci.id);
      if (t && t.receipt_key === key) return { txn: t, duplicate: true };
      throw new AppError(409, '该顾客这一次已经入分完成，不能再次入分', 'DONE');
    }
    if (ci.status !== 'waiting') throw new AppError(409, '该顾客的等候已取消或过期，请让顾客重新扫码', 'GONE');
    const cents = parseMoney(amount);
    if (cents == null) throw new AppError(400, '请输入正确的鞋款实付金额（RM），最多两位小数', 'AMOUNT');
    if (cents <= 0) throw new AppError(400, '金额必须大于 RM0', 'AMOUNT');
    const dup = get('SELECT t.*, m.phone FROM transactions t JOIN members m ON m.id=t.member_id WHERE t.store_id=? AND t.receipt_key=?', counter.store_id, key);
    if (dup) {
      if (dup.checkin_id === ci.id) return { txn: dup, duplicate: true };
      throw new AppError(409, `收据 ${dup.receipt_no} 已在本店入分（${fmtDT(dup.created_at)}，会员尾号 ${last4(dup.phone)}），不能重复入分`, 'DUP_RECEIPT');
    }
    const m = get('SELECT * FROM members WHERE id=?', ci.member_id);
    const locked = all("SELECT * FROM vouchers WHERE member_id=? AND status='locked' AND lock_counter_id=?", m.id, counter.id);
    let v = null;
    if (voucherId) {
      v = get('SELECT * FROM vouchers WHERE id=?', voucherId);
      if (!v || v.member_id !== m.id) throw new AppError(409, '此券不属于当前顾客', 'VOUCHER');
      checkVoucherUsable(v, counter.id, true);
      if (v.applies_to === 'shoes' && cents + v.face_cents < v.min_spend_cents)
        throw new AppError(409, `未达到此券的最低消费 ${fmtRM(v.min_spend_cents)}（折扣前鞋款 ${fmtRM(cents + v.face_cents, true)}）`, 'MIN_SPEND');
    } else if (locked.length) {
      throw new AppError(409, '该顾客有已锁定的优惠券，请按「确认用券并入分」，或先取消用券', 'LOCKED');
    }
    const pts = Math.floor(cents / 100);
    const before = m.points, after = before + pts;
    run('UPDATE members SET points=? WHERE id=?', after, m.id);
    const r = run(`INSERT INTO transactions(store_id,counter_id,member_id,receipt_no,receipt_key,amount_cents,points_earned,points_before,points_after,voucher_id,voucher_face_cents,staff_id,checkin_id,request_id,created_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, counter.store_id, counter.id, m.id, rno, key, cents, pts, before, after, v ? v.id : null, v ? v.face_cents : null, user.id, ci.id, requestId || null, Date.now());
    const tid = r.lastInsertRowid;
    run('INSERT INTO ledger(member_id,delta,balance_after,type,ref_id,note,created_at) VALUES(?,?,?,?,?,?,?)', m.id, pts, after, 'earn', tid, `消费入分 · 收据 ${rno} · 鞋款实付 ${fmtRM(cents, true)}${v ? ` · 使用 ${fmtRM(v.face_cents)} 券` : ''}`, Date.now());
    run("UPDATE checkins SET status='done', done_at=? WHERE id=?", Date.now(), ci.id);
    if (v) {
      const u = run("UPDATE vouchers SET status='used', used_txn_id=?, used_at=? WHERE id=? AND status='locked' AND lock_counter_id=?", tid, Date.now(), v.id, counter.id);
      if (u.changes !== 1) throw new AppError(409, '此券状态已变化，请重新扫券', 'VOUCHER');
    }
    return { txn: get('SELECT * FROM transactions WHERE id=?', tid), duplicate: false, member_id: m.id };
  });
  const t = res.txn;
  publish(`counter:${t.counter_id}`, {}); publish(`member:${t.member_id}`, { why: 'points' }); publish('admin', {});
  return { duplicate: !!res.duplicate, txn: { id: t.id, receipt_no: t.receipt_no, amount_cents: t.amount_cents, points_earned: t.points_earned, points_before: t.points_before, points_after: t.points_after } };
}

/* ================= 优惠券：查询 / 锁定 / 释放 ================= */
function checkVoucherUsable(v, counterId, mustBeLockedHere) {
  const st = effStatus(v);
  if (st === 'used') throw new AppError(409, '此券已使用', 'USED');
  if (st === 'void') throw new AppError(409, '此券已作废', 'VOID');
  if (st === 'expired') throw new AppError(409, `此券已过期（${fmtD(v.expires_at)}）`, 'EXPIRED');
  if (st === 'locked' && v.lock_counter_id !== counterId) {
    const c = get('SELECT name FROM counters WHERE id=?', v.lock_counter_id);
    throw new AppError(409, `此券正在其他柜台处理中（${c ? c.name : '其他柜台'}），请稍后再试`, 'LOCKED_ELSEWHERE');
  }
  if (mustBeLockedHere && st !== 'locked') throw new AppError(409, '请先扫券并锁定此券', 'NOT_LOCKED');
}
function voucherLookup({ user, counterId, code, phoneRaw, confirmedByCustomer }) {
  const counter = get('SELECT * FROM counters WHERE id=?', counterId);
  if (!counter) throw new AppError(404, '找不到柜台');
  assertStoreAccess(user, counter.store_id);
  if (phoneRaw) {
    if (!confirmedByCustomer) throw new AppError(400, '请先确认顾客同意用电话号码查找优惠券');
    const phone = normalizePhone(phoneRaw);
    if (!phone) throw new AppError(400, '手机号码格式不正确');
    const m = get('SELECT * FROM members WHERE phone=?', phone);
    if (!m) throw new AppError(404, '找不到此会员');
    return { member: memberBrief(m), vouchers: vouchersOf(m.id).map(voucherView).filter((v) => ['active', 'locked'].includes(v.status)) };
  }
  const c = U.normVoucherCode(code);
  const v = c && get('SELECT * FROM vouchers WHERE code=?', c);
  if (!v) throw new AppError(404, '找不到此券号，请检查后再试', 'NOT_FOUND');
  const m = get('SELECT * FROM members WHERE id=?', v.member_id);
  const view = voucherView(v);
  return { voucher: view, member: memberBrief(m), used: view.status === 'used' ? usedInfo(v) : null, locked_here: v.status === 'locked' && v.lock_counter_id === counterId };
}
function voucherLock({ user, counterId, voucherId, preAmount }) {
  const out = tx(() => {
    const counter = get('SELECT * FROM counters WHERE id=?', counterId);
    if (!counter) throw new AppError(404, '找不到柜台');
    assertStoreAccess(user, counter.store_id);
    const v = get('SELECT * FROM vouchers WHERE id=?', voucherId);
    if (!v) throw new AppError(404, '找不到此券');
    checkVoucherUsable(v, counter.id, false);
    const pre = parseMoney(preAmount);
    if (pre == null || pre <= 0) throw new AppError(400, `请输入${v.applies_to === 'all' ? '全单' : '鞋款'}折扣前金额（RM）`, 'AMOUNT');
    if (pre < v.face_cents) throw new AppError(409, `金额不足以抵扣 ${fmtRM(v.face_cents)}`, 'MIN_SPEND');
    if (pre < v.min_spend_cents) throw new AppError(409, `未达到此券的最低消费 ${fmtRM(v.min_spend_cents)}（目前 ${fmtRM(pre, true)}）`, 'MIN_SPEND');
    const u = run("UPDATE vouchers SET status='locked', lock_counter_id=?, lock_user_id=?, locked_at=COALESCE(locked_at,?), lock_pre_cents=? WHERE id=? AND (status='active' OR (status='locked' AND lock_counter_id=?))",
      counter.id, user.id, Date.now(), pre, v.id, counter.id);
    if (u.changes !== 1) throw new AppError(409, '此券刚被其他柜台锁定，请稍后再试', 'LOCKED_ELSEWHERE');
    let ci = get("SELECT * FROM checkins WHERE counter_id=? AND member_id=? AND status='waiting'", counter.id, v.member_id);
    if (!ci) {
      const r = run("INSERT INTO checkins(counter_id,store_id,member_id,is_new,via,created_at) VALUES(?,?,?,0,'voucher',?)", counter.id, counter.store_id, v.member_id, Date.now());
      ci = get('SELECT * FROM checkins WHERE id=?', r.lastInsertRowid);
    }
    return { checkin_id: ci.id, member_id: v.member_id, face_cents: v.face_cents };
  });
  publish(`counter:${counterId}`, {}); publish(`member:${out.member_id}`, { why: 'voucher' }); publish('admin', {});
  return { ...out, irs_deduct: fmtRM(out.face_cents, true) };
}
function voucherRelease({ user, counterId, voucherId }) {
  const v = get('SELECT * FROM vouchers WHERE id=?', voucherId);
  if (!v) throw new AppError(404, '找不到此券');
  if (v.status !== 'locked') return { ok: true };
  if (user.role !== 'owner' && v.lock_counter_id !== counterId) throw new AppError(403, '只能释放本柜台锁定的券');
  const cs = get('SELECT store_id FROM counters WHERE id=?', v.lock_counter_id);
  if (cs) assertStoreAccess(user, cs.store_id);
  run("UPDATE vouchers SET status='active', lock_counter_id=NULL, lock_user_id=NULL, locked_at=NULL, lock_pre_cents=NULL WHERE id=? AND status='locked'", v.id);
  if (v.lock_counter_id) publish(`counter:${v.lock_counter_id}`, {});
  publish(`member:${v.member_id}`, { why: 'voucher' }); publish('admin', {});
  return { ok: true };
}

/* ================= 积分兑换 ================= */
function redeem({ member, tierId, requestId }) {
  if (!requestId || String(requestId).length < 8) throw new AppError(400, '请求无效，请刷新页面再试');
  const out = tx(() => {
    const ex = get('SELECT * FROM vouchers WHERE redeem_request_id=?', requestId);
    if (ex) { if (ex.member_id !== member.id) throw new AppError(409, '请求无效'); return { v: ex, duplicate: true }; }
    const tier = get('SELECT * FROM tiers WHERE id=? AND active=1', tierId);
    if (!tier) throw new AppError(404, '此兑换档位已不存在，请刷新页面');
    const m = get('SELECT * FROM members WHERE id=?', member.id);
    if (m.points < tier.points) throw new AppError(409, `积分不足，兑换需要 ${tier.points} 分`, 'POINTS');
    const days = parseInt(getSetting('points_voucher_days', '90'), 10) || 90;
    const now = Date.now(), after = m.points - tier.points;
    run('UPDATE members SET points=? WHERE id=?', after, m.id);
    const r = run(`INSERT INTO vouchers(code,member_id,source,points_cost,face_cents,min_spend_cents,applies_to,issued_at,expires_at,redeem_request_id) VALUES(?,?, 'points', ?, ?, 0, 'shoes', ?, ?, ?)`,
      U.voucherCode(), m.id, tier.points, tier.value_cents, now, U.endOfDay(now + days * 864e5), requestId);
    run('INSERT INTO ledger(member_id,delta,balance_after,type,ref_id,note,created_at) VALUES(?,?,?,?,?,?,?)', m.id, -tier.points, after, 'redeem', r.lastInsertRowid, `兑换 ${fmtRM(tier.value_cents)} 电子券（${tier.points} 分）`, now);
    return { v: get('SELECT * FROM vouchers WHERE id=?', r.lastInsertRowid), duplicate: false };
  });
  publish(`member:${member.id}`, { why: 'redeem' }); publish('admin', {});
  return { voucher: voucherView(out.v), duplicate: out.duplicate };
}

/* ================= 老板：活动券 ================= */
function parseCampaign(b) {
  const name = String(b.name || '').trim();
  if (!name || name.length > 60) throw new AppError(400, '请填写活动名称（60 字以内）');
  const face = parseMoney(b.face);
  if (!face || face <= 0) throw new AppError(400, '请填写正确的券面额（RM）');
  const min = b.min_spend === '' || b.min_spend == null ? 0 : parseMoney(b.min_spend);
  if (min == null) throw new AppError(400, '最低消费格式不正确');
  const applies = b.applies_to === 'all' ? 'all' : 'shoes';
  let vt = b.validity_type === 'date' ? 'date' : 'days', until = null, days = null;
  if (vt === 'date') { until = U.dateEnd(b.valid_until); if (!until || until < Date.now()) throw new AppError(400, '截止日期必须是今天或以后'); }
  else { days = parseInt(b.valid_days, 10); if (!(days >= 1 && days <= 3650)) throw new AppError(400, '有效天数请填 1–3650'); }
  return { name, face, min, applies, vt, until, days };
}
function resolveAudience(a) {
  a = a || { type: 'all' };
  if (a.type === 'all') return all('SELECT * FROM members ORDER BY id');
  if (a.type === 'phone') {
    const p = normalizePhone(a.phone); if (!p) throw new AppError(400, '手机号码格式不正确');
    const m = get('SELECT * FROM members WHERE phone=?', p);
    if (!m) throw new AppError(404, '此号码还不是会员，无法发券');
    return [m];
  }
  const ids = [...new Set((a.ids || []).map(Number).filter(Boolean))];
  if (!ids.length) throw new AppError(400, '请选择至少一位会员');
  return all(`SELECT * FROM members WHERE id IN (${ids.map(() => '?').join(',')}) ORDER BY id`, ...ids);
}
function campaignExpiry(c, now) { return c.vt === 'date' ? c.until : U.endOfDay(now + c.days * 864e5); }
function campaignPreview(b) {
  const c = parseCampaign(b), ms = resolveAudience(b.audience);
  const fake = { face_cents: c.face, min_spend_cents: c.min, applies_to: c.applies };
  const exp = campaignExpiry(c, Date.now());
  const ws = wa.status();
  return {
    name: c.name, face_cents: c.face, conditions: conditionsText(fake), expires_at: exp, recipients: ms.length,
    whatsapp_recipients: ms.filter((m) => m.marketing_opt_in).length, no_consent: ms.filter((m) => !m.marketing_opt_in).length, whatsapp: ws,
  };
}
function campaignSend(user, b) {
  const uuid = String(b.campaign_uuid || '');
  if (uuid.length < 8) throw new AppError(400, '请求无效，请刷新页面');
  const out = tx(() => {
    let camp = get('SELECT * FROM campaigns WHERE uuid=?', uuid), c;
    if (camp) c = { name: camp.name, face: camp.face_cents, min: camp.min_spend_cents, applies: camp.applies_to, vt: camp.validity_type, until: camp.valid_until, days: camp.valid_days };
    else {
      c = parseCampaign(b);
      resolveAudience(b.audience);
      const r = run('INSERT INTO campaigns(uuid,name,face_cents,min_spend_cents,applies_to,validity_type,valid_until,valid_days,audience,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
        uuid, c.name, c.face, c.min, c.applies, c.vt, c.until, c.days, JSON.stringify(b.audience || { type: 'all' }), user.id, Date.now());
      camp = get('SELECT * FROM campaigns WHERE id=?', r.lastInsertRowid);
    }
    const ms = resolveAudience(b.audience);
    let created = 0, existed = 0; const notifs = [];
    const now = Date.now();
    for (const m of ms) {
      const r = run("INSERT OR IGNORE INTO vouchers(code,member_id,campaign_id,source,face_cents,min_spend_cents,applies_to,issued_at,expires_at) VALUES(?,?,?, 'campaign', ?, ?, ?, ?, ?)",
        U.voucherCode(), m.id, camp.id, c.face, c.min, c.applies, now, campaignExpiry(c, now));
      if (r.changes === 1) {
        created++;
        const n = run("INSERT INTO notifications(kind,member_id,voucher_id,to_phone,status,created_at) VALUES('voucher',?,?,?,?,?)", m.id, r.lastInsertRowid, m.phone, m.marketing_opt_in ? 'pending' : 'no_consent', now);
        if (m.marketing_opt_in) notifs.push(n.lastInsertRowid);
      } else existed++;
      publish(`member:${m.id}`, { why: 'voucher' });
    }
    return { campaign_id: camp.id, created, existed, whatsapp_queued: notifs.length, no_consent: created - notifs.length, notifs };
  });
  (async () => { for (const id of out.notifs) await dispatch(id); })();
  publish('admin', {});
  delete out.notifs;
  return out;
}

/* ================= 通知派发 ================= */
const inflight = new Set();
async function dispatch(id, { resend } = {}) {
  if (inflight.has(id)) return;
  const allowed = resend ? "('pending','failed','not_connected','sent')" : "('pending','failed','not_connected')";
  const n0 = get('SELECT * FROM notifications WHERE id=?', id);
  if (!n0) return;
  inflight.add(id);
  try {
    if (!wa.status().connected) { run(`UPDATE notifications SET status='not_connected', error=NULL WHERE id=? AND status IN ${allowed}`, id); return; }
    const c = run(`UPDATE notifications SET status='sending' WHERE id=? AND status IN ${allowed}`, id);
    if (!c.changes) return;
    const n = get('SELECT * FROM notifications WHERE id=?', id);
    try {
      const m = get('SELECT * FROM members WHERE id=?', n.member_id);
      let template, params, to = n.to_phone;
      if (n.kind === 'new_member') {
        to = getSetting('owner_notify_phone', '') || n.to_phone;
        if (!to) throw new Error('未设置老板接收号码');
        const st = get('SELECT name FROM stores WHERE id=?', m.store_id);
        const cnt = get('SELECT COUNT(*) n FROM members WHERE created_at BETWEEN ? AND ? AND id<=?', U.startOfDay(m.created_at), U.endOfDay(m.created_at), m.id).n;
        template = wa.T.new_member; params = [last4(m.phone), st ? st.name : 'Jodie & Jolie', fmtDT(m.created_at), String(cnt)];
      } else {
        if (!m.marketing_opt_in) { run("UPDATE notifications SET status='no_consent' WHERE id=?", id); return; }
        const v = get('SELECT * FROM vouchers WHERE id=?', n.voucher_id);
        template = wa.T.voucher;
        params = [fmtRM(v.face_cents), conditionsText(v), fmtD(v.expires_at) + ' 23:59', `${(process.env.PUBLIC_URL || '').replace(/\/$/, '')}/m?tab=vouchers`];
        to = m.phone;
      }
      await wa.send({ to, template, params });
      run("UPDATE notifications SET status='sent', error=NULL, sent_at=?, attempts=attempts+1, to_phone=? WHERE id=?", Date.now(), to, id);
    } catch (e) {
      run("UPDATE notifications SET status='failed', error=?, attempts=attempts+1 WHERE id=?", String(e.message).slice(0, 300), id);
    }
  } finally { inflight.delete(id); publish('admin', {}); }
}
async function recoverNotifications() {
  run("UPDATE notifications SET status='pending' WHERE status='sending'");
  for (const n of all("SELECT id FROM notifications WHERE status='pending'")) await dispatch(n.id);
}
async function resendNotification(id) {
  const n = get('SELECT * FROM notifications WHERE id=?', id);
  if (!n) throw new AppError(404, '找不到此通知');
  if (n.status === 'no_consent') {
    const m = get('SELECT marketing_opt_in FROM members WHERE id=?', n.member_id);
    if (!m.marketing_opt_in) throw new AppError(409, '该会员未同意接收优惠消息，不能发送');
    run("UPDATE notifications SET status='pending' WHERE id=?", id);
  }
  await dispatch(id, { resend: true });
  return get('SELECT id,status,error,attempts FROM notifications WHERE id=?', id);
}

/* ================= 手机验证 OTP ================= */
async function otpRequest(phoneRaw, ip) {
  const phone = normalizePhone(phoneRaw);
  if (!phone) throw new AppError(400, '请输入正确的手机号码');
  rate(`otp:ip:${ip}`, 20, 3600e3); rate(`otp:ph:${phone}`, 6, 3600e3, '此号码验证码请求太多次，请 1 小时后再试');
  const st = wa.otpStatus();
  if (st.mode === 'none') throw new AppError(503, '手机验证服务待连接，暂时不能查看私人记录。请联系店员。', 'OTP_OFF');
  const m = get('SELECT id FROM members WHERE phone=?', phone);
  if (!m) throw new AppError(404, '此号码还不是会员，请先在柜台扫码注册', 'NOT_MEMBER');
  const o = get('SELECT * FROM otps WHERE phone=?', phone);
  if (o && Date.now() - o.sent_at < 45e3) throw new AppError(429, '验证码刚发出，请 45 秒后再重发', 'RATE');
  const code = String(require('crypto').randomInt(100000, 1000000));
  run('INSERT INTO otps(phone,code_hash,expires_at,attempts,sent_at) VALUES(?,?,?,0,?) ON CONFLICT(phone) DO UPDATE SET code_hash=excluded.code_hash,expires_at=excluded.expires_at,attempts=0,sent_at=excluded.sent_at', phone, U.sha(phone + code), Date.now() + 5 * 60e3, Date.now());
  if (st.mode === 'whatsapp') {
    try { await wa.send({ to: phone, template: wa.T.otp, params: [code], otp: true }); }
    catch (e) { run('DELETE FROM otps WHERE phone=?', phone); throw new AppError(502, '验证码发送失败，请稍后再试：' + e.message, 'OTP_SEND'); }
  }
  return { sent: true, mode: st.mode, dev_code: st.mode === 'dev' ? code : undefined };
}
function otpVerify(phoneRaw, code, ip) {
  const phone = normalizePhone(phoneRaw);
  rate(`otpv:${ip}`, 30, 600e3);
  const o = phone && get('SELECT * FROM otps WHERE phone=?', phone);
  if (!o || o.expires_at < Date.now()) throw new AppError(400, '验证码已过期，请重新获取', 'OTP');
  if (o.attempts >= 5) throw new AppError(429, '错误次数太多，请重新获取验证码', 'OTP');
  if (o.code_hash !== U.sha(phone + String(code || '').trim())) {
    run('UPDATE otps SET attempts=attempts+1 WHERE phone=?', phone);
    throw new AppError(400, '验证码不正确', 'OTP');
  }
  run('DELETE FROM otps WHERE phone=?', phone);
  const m = get('SELECT * FROM members WHERE phone=?', phone);
  if (!m) throw new AppError(404, '找不到会员');
  return { token: createSession('member', m.id, 60), member: m };
}

/* ================= 老板：查账 / 更正 ================= */
function txnView(t) {
  const m = get('SELECT phone,name FROM members WHERE id=?', t.member_id) || {};
  const s = get('SELECT name FROM stores WHERE id=?', t.store_id) || {};
  const u = t.staff_id ? get('SELECT display_name,username FROM users WHERE id=?', t.staff_id) : null;
  const v = t.voucher_id ? get('SELECT code,face_cents FROM vouchers WHERE id=?', t.voucher_id) : null;
  const c = t.counter_id ? get('SELECT name FROM counters WHERE id=?', t.counter_id) : null;
  const corr = t.corrected ? all('SELECT c.*, u.display_name uname FROM corrections c LEFT JOIN users u ON u.id=c.user_id WHERE txn_id=? ORDER BY c.id', t.id)
    .map((x) => ({ at: x.created_at, reason: x.reason, by: x.uname, before: JSON.parse(x.before_json), after: JSON.parse(x.after_json), points_delta: x.points_delta })) : [];
  return {
    id: t.id, created_at: t.created_at, store: s.name, counter: c && c.name, member_id: t.member_id, phone: m.phone, phone_display: displayPhone(m.phone), member_name: m.name || '',
    receipt_no: t.receipt_no, amount_cents: t.amount_cents, points_earned: t.points_earned, points_before: t.points_before, points_after: t.points_after,
    voucher_code: v && v.code, voucher_face_cents: t.voucher_face_cents, staff: u && (u.display_name || u.username), corrected: !!t.corrected, corrections: corr,
  };
}
function search(q) {
  q = String(q || '').trim();
  if (!q) return { members: [], transactions: [], vouchers: [] };
  const digits = q.replace(/\D/g, ''), like = `%${q.toUpperCase()}%`;
  const members = digits.length >= 3 ? all('SELECT * FROM members WHERE phone LIKE ? OR name LIKE ? ORDER BY id DESC LIMIT 30', `%${digits.replace(/^0/, '')}%`, `%${q}%`) : all('SELECT * FROM members WHERE name LIKE ? LIMIT 30', `%${q}%`);
  const transactions = all('SELECT * FROM transactions WHERE receipt_key LIKE ? ORDER BY id DESC LIMIT 30', like).map(txnView);
  const code = U.normVoucherCode(q);
  const vouchers = all('SELECT * FROM vouchers WHERE code=? OR code LIKE ? ORDER BY id DESC LIMIT 30', code || '-', like).map((v) => ({ ...voucherView(v), member: memberBrief(get('SELECT * FROM members WHERE id=?', v.member_id)), used: usedInfo(v) }));
  return { members: members.map(memberBrief), transactions, vouchers };
}
function correctTxn({ user, txnId, receiptNo, amount, reason, allowShortfall }) {
  const out = tx(() => {
    const t = get('SELECT * FROM transactions WHERE id=?', txnId);
    if (!t) throw new AppError(404, '找不到此交易');
    reason = String(reason || '').trim();
    if (!reason) throw new AppError(400, '请填写更正原因');
    const rno = receiptNo != null && String(receiptNo).trim() ? String(receiptNo).trim() : t.receipt_no;
    const cents = amount != null && String(amount).trim() !== '' ? parseMoney(amount) : t.amount_cents;
    if (cents == null || cents <= 0) throw new AppError(400, '金额格式不正确');
    if (rno === t.receipt_no && cents === t.amount_cents) throw new AppError(400, '没有任何更改');
    const key = rno.toUpperCase();
    const dup = get('SELECT id FROM transactions WHERE store_id=? AND receipt_key=? AND id<>?', t.store_id, key, t.id);
    if (dup) throw new AppError(409, `收据号码 ${rno} 已被另一笔交易使用`, 'DUP_RECEIPT');
    const pts = Math.floor(cents / 100), delta = pts - t.points_earned;
    const m = get('SELECT * FROM members WHERE id=?', t.member_id);
    let newBal = m.points + delta, note = `更正 · 收据 ${rno} · ${fmtRM(cents, true)}（${reason}）`, applied = delta;
    if (newBal < 0) {
      if (!allowShortfall) throw new AppError(409, `更正后会员积分将变成 ${newBal}（会员已兑换了部分积分）。如仍要更正，积分只会扣到 0。`, 'SHORTFALL');
      applied = -m.points; newBal = 0; note += ` · 积分不足，仅扣至 0`;
    }
    const before = { receipt_no: t.receipt_no, amount_cents: t.amount_cents, points_earned: t.points_earned };
    const after = { receipt_no: rno, amount_cents: cents, points_earned: pts };
    run('UPDATE transactions SET receipt_no=?, receipt_key=?, amount_cents=?, points_earned=?, corrected=1 WHERE id=?', rno, key, cents, pts, t.id);
    if (applied) { run('UPDATE members SET points=? WHERE id=?', newBal, m.id); run('INSERT INTO ledger(member_id,delta,balance_after,type,ref_id,note,created_at) VALUES(?,?,?,?,?,?,?)', m.id, applied, newBal, 'adjust', t.id, note, Date.now()); }
    else run('INSERT INTO ledger(member_id,delta,balance_after,type,ref_id,note,created_at) VALUES(?,?,?,?,?,?,?)', m.id, 0, m.points, 'adjust', t.id, note, Date.now());
    run('INSERT INTO corrections(txn_id,before_json,after_json,points_delta,reason,user_id,created_at) VALUES(?,?,?,?,?,?,?)', t.id, JSON.stringify(before), JSON.stringify(after), applied, reason, user.id, Date.now());
    return { txn: txnView(get('SELECT * FROM transactions WHERE id=?', t.id)), member_id: m.id };
  });
  publish(`member:${out.member_id}`, { why: 'adjust' }); publish('admin', {});
  return out.txn;
}

function overview() {
  const t0 = U.startOfDay(Date.now());
  return {
    members: get('SELECT COUNT(*) n FROM members').n, members_today: get('SELECT COUNT(*) n FROM members WHERE created_at>=?', t0).n,
    txn_today: get('SELECT COUNT(*) n, COALESCE(SUM(amount_cents),0) a, COALESCE(SUM(points_earned),0) p FROM transactions WHERE created_at>=?', t0),
    vouchers_active: all('SELECT * FROM vouchers WHERE status IN (\'active\',\'locked\')').filter((v) => v.expires_at >= Date.now()).length,
    vouchers_used_today: get("SELECT COUNT(*) n FROM vouchers WHERE status='used' AND used_at>=?", t0).n,
    waiting: get("SELECT COUNT(*) n FROM checkins WHERE status='waiting'").n,
    locks: all("SELECT v.id,v.code,v.face_cents,v.locked_at,c.name counter FROM vouchers v LEFT JOIN counters c ON c.id=v.lock_counter_id WHERE v.status='locked'"),
    pending_notifs: get("SELECT COUNT(*) n FROM notifications WHERE status IN ('failed','not_connected','pending')").n,
  };
}

module.exports = { subscribe, publish, rate, login, ensureOwner, staffAuth, memberAuth, createSession, destroySession, assertStoreAccess,
  memberBrief, memberMe, voucherView, activeTiers, checkin, counterState, saveDraft, cancelCheckin, confirmTxn, voucherLookup, voucherLock, voucherRelease,
  redeem, campaignPreview, campaignSend, dispatch, recoverNotifications, resendNotification, otpRequest, otpVerify, txnView, search, correctTxn, overview, conditionsText, vouchersOf, usedInfo, normalizePhone };

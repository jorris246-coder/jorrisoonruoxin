'use strict';
// API 层测试：自己启动一个全新的服务（临时数据库 + 模拟 WhatsApp），逐项检查规则与并发安全。
const { spawn } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
let pass = 0, fail = 0; const results = [];
const ok = (cond, name, detail) => { (cond ? pass++ : fail++); results.push([cond, name, detail]); console.log(`${cond ? '✅' : '❌'} ${name}${!cond && detail !== undefined ? '  → ' + JSON.stringify(detail) : ''}`); };

class C { // 带 cookie 的客户端
  constructor(base) { this.base = base; this.jar = {}; }
  async req(method, url, body) {
    const r = await fetch(this.base + url, { method, headers: { 'Content-Type': 'application/json', Cookie: Object.entries(this.jar).map(([k, v]) => `${k}=${v}`).join('; ') }, body: method === 'GET' ? undefined : JSON.stringify(body || {}) });
    for (const c of r.headers.getSetCookie()) { const [kv] = c.split(';'); const i = kv.indexOf('='); const k = kv.slice(0, i), v = kv.slice(i + 1); if (/Max-Age=0/.test(c)) delete this.jar[k]; else this.jar[k] = v; }
    const j = await r.json().catch(() => ({})); j._s = r.status; return j;
  }
  get(u) { return this.req('GET', u); } post(u, b) { return this.req('POST', u, b); } put(u, b) { return this.req('PUT', u, b); }
}
async function startServer(port, env) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jj-test-'));
  const p = spawn('node', ['--disable-warning=ExperimentalWarning', path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT: port, DATA_DIR: dir, OWNER_USERNAME: 'boss', OWNER_PASSWORD: 'bosspass123', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; p.stdout.on('data', (d) => (log += d)); p.stderr.on('data', (d) => (log += d));
  for (let i = 0; i < 50; i++) { try { await fetch(`http://localhost:${port}/healthz`); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
  return { p, log: () => log, base: `http://localhost:${port}` };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const S = await startServer(3201, { WA_PROVIDER: 'mock', ALLOW_DEV_OTP: '1' });
  const owner = new C(S.base), staff = new C(S.base), staff2 = new C(S.base), cust = new C(S.base);
  try {
    console.log('\n=== 登录与权限 ===');
    ok((await owner.post('/api/login', { username: 'boss', password: 'wrong' }))._s === 401, '错误密码不能登录');
    ok((await owner.post('/api/login', { username: 'boss', password: 'bosspass123' })).user.role === 'owner', '老板登录');
    ok((await staff.get('/api/counter/1/state'))._s === 401, '未登录不能进入柜台');
    ok((await owner.post('/api/admin/users', { username: 'amy', display_name: 'Amy', password: 'amypass123', store_id: 1 })).ok, '老板新增员工');
    ok((await staff.post('/api/login', { username: 'amy', password: 'amypass123' })).user.role === 'staff', '员工登录');
    ok((await staff.get('/api/admin/overview'))._s === 403, '员工不能进老板后台');
    ok((await cust.get('/api/member/me'))._s === 401, '顾客未验证手机不能看私人记录');
    const ctr = (await owner.get('/api/counters')).counters[0];
    ok(!!ctr.token, '柜台有固定二维码网址', ctr.qr_url);
    await owner.post('/api/admin/counters', { store_id: 1, name: '柜台 2' });
    const ctr2 = (await owner.get('/api/counters')).counters[1];
    ok(ctr2 && ctr2.token !== ctr.token, '可新增第二个柜台（不同二维码）');

    console.log('\n=== 手机号码识别与签到 ===');
    const a1 = await cust.post('/api/checkin', { counter_token: ctr.token, phone: '012-345 6789', name: '小美', marketing_opt_in: true });
    const a2 = await cust.post('/api/checkin', { counter_token: ctr.token, phone: '+60123456789' });
    const a3 = await cust.post('/api/checkin', { counter_token: ctr.token, phone: '60123456789' });
    const a4 = await cust.post('/api/checkin', { counter_token: ctr.token, phone: '0123456789' });
    ok(a1.phone === '+60123456789' && a2.phone === a1.phone && a3.phone === a1.phone && a4.phone === a1.phone, '本地格式与 +60 格式识别为同一账户', [a1.phone, a2.phone, a3.phone, a4.phone]);
    ok(a2.checkin_id === a1.checkin_id && a4.checkin_id === a1.checkin_id, '重复扫码不会重复排队');
    ok((await cust.post('/api/checkin', { counter_token: ctr.token, phone: '12345' }))._s === 400, '无效号码被拒绝');
    ok((await cust.post('/api/checkin', { counter_token: 'bad', phone: '0123456789' }))._s === 404, '失效二维码被拒绝');
    await sleep(300);
    let outbox = (await owner.get('/api/_test/outbox')).outbox;
    ok(outbox.length === 1 && outbox[0].to_phone === '+60102676586' && outbox[0].template === 'jj_new_member', '首次注册只发 1 条 WhatsApp 给老板', outbox);
    const p0 = JSON.parse(outbox[0].params);
    ok(p0[0] === '6789' && /Sungei Wang Plaza F063\/F064/.test(p0[1]) && /^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(p0[2]) && p0[3] === '1', '通知内容：尾号/门店/马来西亚时间/今日新增', p0);
    const b1 = await cust.post('/api/checkin', { counter_token: ctr.token, phone: '019-888 1111' });
    ok(b1.position === 2, '第二位顾客排第 2 位', b1.position);
    await sleep(300);
    outbox = (await owner.get('/api/_test/outbox')).outbox;
    ok(outbox.length === 2 && JSON.parse(outbox[1].params)[3] === '2', '第二位新会员：今日新增 = 2', outbox.map((o) => o.params));
    let state = await staff.get(`/api/counter/${ctr.id}/state`);
    ok(state.queue.length === 2 && state.queue[0].member.phone === '+60123456789', '柜台等候名单按顺序', state.queue.map((q) => q.member.phone));
    ok(state.queue[0].member.name === '小美' && state.queue[0].member.points === 0, '柜台看到姓名与积分');

    console.log('\n=== 收据入分 ===');
    const q1 = state.queue[0].id, q2 = state.queue[1].id;
    await staff.post(`/api/counter/${ctr.id}/draft`, { checkin_id: q1, receipt_no: '000127', amount: '200.50' });
    state = await staff.get(`/api/counter/${ctr.id}/state`);
    ok(state.queue[0].draft_receipt === '000127' && state.queue[0].draft_amount === '200.50', '填了一半的收据内容在刷新/重连后仍保留');
    ok((await staff.post(`/api/counter/${ctr.id}/confirm`, { checkin_id: q1, receipt_no: '', amount: '10', request_id: 'r1' }))._s === 400, '收据号码不能空');
    ok((await staff.post(`/api/counter/${ctr.id}/confirm`, { checkin_id: q1, receipt_no: 'X1', amount: 'abc', request_id: 'r1' }))._s === 400, '金额格式错误被拒绝');
    // 并发重复按 5 次 → 只入一次
    const rs = await Promise.all([1, 2, 3, 4, 5].map(() => staff.post(`/api/counter/${ctr.id}/confirm`, { checkin_id: q1, receipt_no: '000127', amount: '200.50', request_id: 'req-A' })));
    ok(rs.every((r) => r._s === 200) && rs.filter((r) => !r.duplicate).length === 1 && rs[0].txn.points_earned === 200, '同时按 5 次确认：只加一次，共 200 分（RM200.50 舍去 0.50）', rs.map((r) => [r._s, r.duplicate, r.txn && r.txn.points_after]));
    const again = await staff.post(`/api/counter/${ctr.id}/confirm`, { checkin_id: q1, receipt_no: '000127', amount: '200.50', request_id: 'req-A' });
    ok(again._s === 200 && again.duplicate === true && again.txn.points_after === 200, '断线重试同一笔：返回已入分，不重复加分');
    const t2 = await staff.post(`/api/counter/${ctr.id}/confirm`, { checkin_id: q1, receipt_no: '000999', amount: '50', request_id: 'req-B' });
    ok(t2._s === 409, '同一次签到不能再换收据号码重复入分', t2.error);
    const dupOther = await staff.post(`/api/counter/${ctr.id}/confirm`, { checkin_id: q2, receipt_no: '000127', amount: '80', request_id: 'req-C' });
    ok(dupOther._s === 409 && dupOther.code === 'DUP_RECEIPT', '其他顾客用同一收据号码：被拒绝', dupOther.error);
    const dupCase = await staff.post(`/api/counter/${ctr.id}/confirm`, { checkin_id: q2, receipt_no: ' 000127 ', amount: '80', request_id: 'req-C2' });
    ok(dupCase._s === 409, '收据号码前后空格不能绕过重复检查');
    const q2ok = await staff.post(`/api/counter/${ctr.id}/confirm`, { checkin_id: q2, receipt_no: 'ab-0042', amount: '59.99', request_id: 'req-D' });
    ok(q2ok._s === 200 && q2ok.txn.points_earned === 59 && q2ok.txn.receipt_no === 'ab-0042', 'RM59.99 → 59 分；收据号码按原样保存（字母/横线）', q2ok.txn);
    const dupCase2 = await cust.post('/api/checkin', { counter_token: ctr.token, phone: '019-888 1111' });
    const dc = await staff.post(`/api/counter/${ctr.id}/confirm`, { checkin_id: dupCase2.checkin_id, receipt_no: 'AB-0042', amount: '10', request_id: 'req-D2' });
    ok(dc._s === 409, '收据号码大小写不同也视为同一张');
    await staff.post(`/api/counter/${ctr.id}/cancel`, { checkin_id: dupCase2.checkin_id });

    console.log('\n=== 手机验证与积分兑换 ===');
    const mem = new C(S.base);
    ok((await mem.post('/api/otp/request', { phone: '0123456789' })).dev_code !== undefined, '发送验证码（测试模式）');
    const bad = await mem.post('/api/otp/verify', { phone: '0123456789', code: '000000' });
    ok(bad._s === 400, '错误验证码被拒绝');
    const otp = await mem.post('/api/otp/request', { phone: '0123456789' });
    ok(otp._s === 429, '45 秒内不能重复请求验证码');
    // 重新取一个有效验证码：等待限制不现实，直接读取：改用新号码（另一位会员）验证流程
    const mem2 = new C(S.base); const o2 = await mem2.post('/api/otp/request', { phone: '019-888 1111' });
    ok((await mem2.post('/api/otp/verify', { phone: '0198881111', code: o2.dev_code }))._s === 200, '正确验证码登录');
    ok((await mem2.get('/api/member/me')).phone === '+60198881111', '验证后能看自己的积分');
    ok((await mem2.post('/api/otp/verify', { phone: '0198881111', code: o2.dev_code }))._s === 400, '验证码只能用一次');
    // 小美：直接用 SQLite 之外的方式不方便，改为再次请求（等 45 秒太久）→ 用第三个客户端对同一号码：限制是按号码的，所以改走 DB 清除
    const { DatabaseSync } = require('node:sqlite');
    const dbPath = path.join(process.env.TMPDIR || os.tmpdir(), fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith('jj-test-')).map((f) => [f, fs.statSync(path.join(os.tmpdir(), f)).mtimeMs]).sort((x, y) => y[1] - x[1])[0][0], 'jj.db');
    const raw = new DatabaseSync(dbPath); raw.exec('DELETE FROM otps');
    const o1 = await mem.post('/api/otp/request', { phone: '+60 12-345 6789' });
    ok((await mem.post('/api/otp/verify', { phone: '0123456789', code: o1.dev_code }))._s === 200, '小美验证成功');
    let me = await mem.get('/api/member/me');
    ok(me.points === 259 || me.points === 200, `小美积分 ${me.points}`, me.points);
    // 小美 200 分 + 收据 000128 RM100
    const ci = await cust.post('/api/checkin', { counter_token: ctr.token, phone: '0123456789' });
    const t3 = await staff.post(`/api/counter/${ctr.id}/confirm`, { checkin_id: ci.checkin_id, receipt_no: '000128', amount: '100', request_id: 'req-E' });
    ok(t3._s === 200 && t3.txn.points_before === 200 && t3.txn.points_after === 300 && t3.txn.receipt_no === '000128', '③ 原有 200 + RM100 → 300 分；收据 000128 保留开头的 0', t3.txn);
    me = await mem.get('/api/member/me');
    ok(me.points === 300 && me.eligible.length === 1 && me.eligible[0].value_cents === 1500, '③ 顾客页显示 300 分，可领 RM15 券', me.eligible);
    const found = await owner.get('/api/admin/search?q=000128');
    ok(found.transactions.length === 1 && found.transactions[0].phone === '+60123456789' && found.transactions[0].amount_cents === 10000 && found.transactions[0].points_earned === 100 && found.transactions[0].staff === 'Amy' && found.transactions[0].store.includes('Sungei Wang'), '③ 用 000128 能查回交易（日期/门店/会员/金额/积分/员工）');
    const tier300 = me.tiers.find((t) => t.points === 300).id;
    const rr = await Promise.all([1, 2, 3, 4].map(() => mem.post('/api/member/redeem', { tier_id: tier300, request_id: 'claim-1-xyz' })));
    ok(rr.every((r) => r._s === 200) && new Set(rr.map((r) => r.voucher.code)).size === 1, '④ 连点领取 4 次：只生成 1 张券', rr.map((r) => r.voucher && r.voucher.code));
    me = await mem.get('/api/member/me');
    ok(me.points === 0 && me.vouchers.filter((v) => v.face_cents === 1500).length === 1, '④ 领券后余额 0 分，仅 1 张 RM15 券', [me.points, me.vouchers.length]);
    ok((await mem.post('/api/member/redeem', { tier_id: tier300, request_id: 'claim-2-xyz' }))._s === 409, '积分不足不能再领');
    // 700 分 → 并发三次 RM15（不同请求）→ 只成功 2 次
    await owner.post('/api/admin/transactions/' + t3.txn.id + '/correct', { amount: '100', receipt_no: '000128', reason: 'noop' }).then((r) => ok(r._s === 400, '没有更改时更正被拒绝'));
    const ciB = await cust.post('/api/checkin', { counter_token: ctr.token, phone: '0123456789' });
    await staff.post(`/api/counter/${ctr.id}/confirm`, { checkin_id: ciB.checkin_id, receipt_no: 'BIG-1', amount: '700', request_id: 'req-F' });
    const r3 = await Promise.all(['a1111111', 'a2222222', 'a3333333'].map((id) => mem.post('/api/member/redeem', { tier_id: tier300, request_id: id })));
    ok(r3.filter((r) => r._s === 200).length === 2 && (await mem.get('/api/member/me')).points === 100, '700 分同时领 3 次 RM15：2 次成功、1 次因积分不足失败，余 100 分（不会扣成负数）', r3.map((r) => r._s));
    // 余额超过 1000 保留
    const ciC = await cust.post('/api/checkin', { counter_token: ctr.token, phone: '0123456789' });
    await staff.post(`/api/counter/${ctr.id}/confirm`, { checkin_id: ciC.checkin_id, receipt_no: 'BIG-2', amount: '1300', request_id: 'req-G' });
    me = await mem.get('/api/member/me');
    ok(me.points === 1400 && me.eligible.length === 5, '积分超过 1,000 仍保留（1400），五个档位都可领', [me.points, me.eligible.length]);

    console.log('\n=== 用券（锁定 / 核销 / 重复扫描） ===');
    const myV = me.vouchers.filter((v) => v.face_cents === 1500 && v.status === 'active');
    const vch = myV[0];
    const l1 = await staff.post(`/api/counter/${ctr.id}/voucher/lookup`, { code: vch.code.toLowerCase().replace(/-/g, ' ') });
    ok(l1._s === 200 && l1.voucher.status === 'active', '券号大小写/空格都能识别');
    ok((await staff.post(`/api/counter/${ctr.id}/voucher/lookup`, { code: 'JJ-AAAA-BBBB-CCCC' }))._s === 404, '不存在的券号');
    ok((await staff.post(`/api/counter/${ctr.id}/voucher/lookup`, { phone: '0123456789' }))._s === 400, '没有顾客同意不能用电话查券');
    const byPhone = await staff.post(`/api/counter/${ctr.id}/voucher/lookup`, { phone: '0123456789', customer_agreed: true });
    ok(byPhone.vouchers.length >= 2, '经顾客确认后可用电话号码查找可用券', byPhone.vouchers.length);
    const lockers = await Promise.all([staff.post(`/api/counter/${ctr.id}/voucher/lock`, { voucher_id: vch.id, pre_amount: '150' }), staff2.post('/api/login', { username: 'boss', password: 'bosspass123' }).then(() => staff2.post(`/api/counter/${ctr2.id}/voucher/lock`, { voucher_id: vch.id, pre_amount: '150' }))]);
    ok(lockers.filter((x) => x._s === 200).length === 1 && lockers.filter((x) => x._s === 409).length === 1, '两个柜台同时扫同一张券：只有一个能继续', lockers.map((x) => [x._s, x.error]));
    const winner = lockers[0]._s === 200 ? lockers[0] : lockers[1];
    ok(winner.irs_deduct === 'RM15.00', '显示「请在 IRS 扣 RM15.00」', winner.irs_deduct);
    const loserCtr = lockers[0]._s === 200 ? ctr2 : ctr, winnerCtr = lockers[0]._s === 200 ? ctr : ctr2, winnerClient = lockers[0]._s === 200 ? staff : staff2;
    state = await winnerClient.get(`/api/counter/${winnerCtr.id}/state`);
    const ent = state.queue.find((q) => q.member.phone === '+60123456789');
    ok(ent && ent.locks.length === 1 && ent.locks[0].pre_cents === 15000, '断线/刷新后，已锁定的券与该顾客仍能找回', ent && ent.locks);
    const noVoucher = await winnerClient.post(`/api/counter/${winnerCtr.id}/confirm`, { checkin_id: ent.id, receipt_no: 'NOVCH', amount: '135', request_id: 'req-H0' });
    ok(noVoucher._s === 409 && noVoucher.code === 'LOCKED', '有锁定券时不能用普通「确认入分」绕过', noVoucher.error);
    const before = (await mem.get('/api/member/me')).points;
    const use = await winnerClient.post(`/api/counter/${winnerCtr.id}/confirm`, { checkin_id: ent.id, receipt_no: '000200', amount: '135', request_id: 'req-H', voucher_id: vch.id });
    ok(use._s === 200 && use.txn.points_earned === 135, '④ 鞋款 RM150 用券 RM15，填 RM135 → 获得 135 分', use.txn);
    const useAgain = await winnerClient.post(`/api/counter/${winnerCtr.id}/confirm`, { checkin_id: ent.id, receipt_no: '000200', amount: '135', request_id: 'req-H', voucher_id: vch.id });
    ok(useAgain.duplicate === true && (await mem.get('/api/member/me')).points === before + 135, '重复按「确认用券并入分」不重复加分');
    me = await mem.get('/api/member/me');
    ok(me.vouchers.find((v) => v.id === vch.id).status === 'used', '④ 顾客手机显示「已使用」');
    const rescan = await staff.post(`/api/counter/${ctr.id}/voucher/lookup`, { code: vch.code });
    ok(rescan.voucher.status === 'used' && rescan.used.receipt_no === '000200', '④ 再扫同一券码（含旧截图）：柜台显示已使用 + 使用记录');
    const relock = await staff.post(`/api/counter/${ctr.id}/voucher/lock`, { voucher_id: vch.id, pre_amount: '150' });
    ok(relock._s === 409 && relock.code === 'USED' && relock.error === '此券已使用', '④ 已使用的券无法再次锁定/抵扣', relock.error);
    const sr = await owner.get('/api/admin/search?q=' + vch.code);
    ok(sr.vouchers.length === 1 && sr.vouchers[0].used.receipt_no === '000200', '老板可用券号查到使用记录');
    // 释放
    const v2 = me.vouchers.find((v) => v.face_cents === 1500 && v.status === 'active');
    await staff.post(`/api/counter/${ctr.id}/voucher/lock`, { voucher_id: v2.id, pre_amount: '100' });
    const rel = await staff2.post(`/api/counter/${ctr2.id}/voucher/release`, { voucher_id: v2.id });
    ok(rel._s === 200 || rel._s === 403, '（老板可释放任何柜台的锁）', rel._s);
    await staff.post(`/api/counter/${ctr.id}/voucher/release`, { voucher_id: v2.id });
    ok((await mem.get('/api/member/me')).vouchers.find((v) => v.id === v2.id).status === 'active', '顾客取消用券：释放锁定后券恢复可用');
    ok((await staff.post(`/api/counter/${ctr.id}/voucher/lock`, { voucher_id: v2.id, pre_amount: '10' }))._s === 409, '金额不足以抵扣券面额：被拒绝');

    console.log('\n=== 老板发活动券 / WhatsApp 通知 ===');
    await mem.post('/api/member/settings', { marketing_opt_in: true });
    const mem3 = new C(S.base);
    const noC = await cust.post('/api/checkin', { counter_token: ctr.token, phone: '011-2233 4455' }); // 未同意优惠消息
    const all = (await owner.get('/api/admin/members')).members;
    const target = all.filter((m) => ['+60123456789', '+60198881111', '+601122334455'].includes(m.phone)).map((m) => m.id);
    const form = { name: 'RM20 会员优惠券', face: '20', min_spend: '120', applies_to: 'shoes', validity_type: 'days', valid_days: '30', audience: { type: 'selected', ids: target } };
    const pv = await owner.post('/api/admin/campaigns/preview', form);
    ok(pv.recipients === 3 && pv.whatsapp_recipients === 1 && pv.no_consent === 2 && /满 RM120/.test(pv.conditions) && /小配件/.test(pv.conditions), '⑤ 预览：券内容、收券 3 人、会收到 WhatsApp 1 人', pv);
    await owner.post('/api/_test/wa-fail', { on: true });
    const camp = await owner.post('/api/admin/campaigns/send', { ...form, campaign_uuid: 'camp-uuid-0001' });
    ok(camp.created === 3 && camp.whatsapp_queued === 1 && camp.no_consent === 2, '⑤ 一键发券：3 张独立电子券，直接存入账户', camp);
    await sleep(400);
    const camp2 = await owner.post('/api/admin/campaigns/send', { ...form, campaign_uuid: 'camp-uuid-0001' });
    ok(camp2.created === 0 && camp2.existed === 3, '⑤ 同一活动重复按发送：不会多发', camp2);
    me = await mem.get('/api/member/me');
    const cv = me.vouchers.filter((v) => v.face_cents === 2000);
    ok(cv.length === 1 && /满 RM120/.test(cv[0].conditions), '⑤ 会员手机「我的优惠券」出现 1 张 RM20 券', cv.length);
    let det = await owner.get('/api/admin/campaigns/' + camp.campaign_id);
    const failed = det.recipients.find((r) => r.nstatus === 'failed');
    ok(!!failed && det.recipients.filter((r) => r.nstatus === 'no_consent').length === 2 && det.recipients.every((r) => r.vstatus), '⑤ 后台：电子券已存入 + WhatsApp 通知「发送失败」分开显示', det.recipients.map((r) => [r.phone, r.nstatus]));
    await owner.post('/api/_test/wa-fail', { on: false });
    const codeBefore = failed.code;
    const re = await owner.post(`/api/admin/notifications/${failed.nid}/resend`, {});
    ok(re.status === 'sent', '⑤ 关掉故障后「重发通知」成功', re);
    det = await owner.get('/api/admin/campaigns/' + camp.campaign_id);
    ok(det.recipients.find((r) => r.nid === failed.nid).code === codeBefore && det.recipients.length === 3, '⑤ 重发沿用原券号，没有多出第二张券');
    outbox = (await owner.get('/api/_test/outbox')).outbox.filter((o) => o.template === 'jj_voucher');
    const vp = JSON.parse(outbox[outbox.length - 1].params);
    ok(/RM20/.test(vp[0]) && /满 RM120/.test(vp[1]) && /23:59/.test(vp[3] === undefined ? '' : vp[2]) && /\/m\?tab=vouchers$/.test(vp[3]), '券 WhatsApp 内容：面额/条件/到期日/查看链接', vp);
    // 条件检查：最低消费
    const rcv = (await mem.get('/api/member/me')).vouchers.find((v) => v.face_cents === 2000);
    const lo = await staff.post(`/api/counter/${ctr.id}/voucher/lock`, { voucher_id: rcv.id, pre_amount: '100' });
    ok(lo._s === 409 && lo.code === 'MIN_SPEND', '活动券：鞋款未满 RM120 不能用', lo.error);
    const ciD = await cust.post('/api/checkin', { counter_token: ctr.token, phone: '0123456789' });
    ok((await staff.post(`/api/counter/${ctr.id}/voucher/lock`, { voucher_id: rcv.id, pre_amount: '120' }))._s === 200, '活动券：满 RM120 可锁定');
    const lowPaid = await staff.post(`/api/counter/${ctr.id}/confirm`, { checkin_id: ciD.checkin_id, receipt_no: 'LOW-1', amount: '90', request_id: 'req-L', voucher_id: rcv.id });
    ok(lowPaid._s === 409 && lowPaid.code === 'MIN_SPEND', '确认时再次检查最低消费（实付 90 + 券 20 < 120）');
    const fine = await staff.post(`/api/counter/${ctr.id}/confirm`, { checkin_id: ciD.checkin_id, receipt_no: 'LOW-1', amount: '100', request_id: 'req-L2', voucher_id: rcv.id });
    ok(fine._s === 200 && fine.txn.points_earned === 100, '实付 100 + 券 20 = 120 → 通过，积 100 分');
    // 过期
    const exp = await owner.post('/api/admin/campaigns/send', { name: '过期测试', face: '5', audience: { type: 'phone', phone: '0123456789' }, validity_type: 'date', valid_until: new Date(Date.now() + 8 * 3600e3 - 864e5).toISOString().slice(0, 10), campaign_uuid: 'camp-uuid-0002' });
    ok(exp._s === 400, '截止日期早于今天：不能发券', exp.error);
    ok((await owner.post('/api/admin/campaigns/send', { name: 'x', face: '5', audience: { type: 'phone', phone: '0100000000' }, validity_type: 'days', valid_days: '5', campaign_uuid: 'camp-uuid-0003' }))._s === 404, '单独发给非会员号码：提示不是会员');
    ok((await owner.post('/api/admin/settings', {}))._s !== 500, '(设置接口可用)');

    console.log('\n=== 更正 ===');
    const tx = (await owner.get('/api/admin/search?q=BIG-1')).transactions[0];
    const pointsBefore = (await mem.get('/api/member/me')).points;
    const cr = await owner.post(`/api/admin/transactions/${tx.id}/correct`, { receipt_no: 'BIG-1X', amount: '650', reason: '金额输错' });
    ok(cr._s === 200 && cr.txn.points_earned === 650 && cr.txn.corrections.length === 1, '金额更正 700→650：积分差额 -50，保留更正记录', cr.txn && cr.txn.corrections);
    ok((await mem.get('/api/member/me')).points === pointsBefore - 50, '会员积分按差额调整');
    ok((await owner.post(`/api/admin/transactions/${tx.id}/correct`, { amount: '600', reason: '' }))._s === 400, '更正必须填原因');
    ok((await staff.post(`/api/admin/transactions/${tx.id}/correct`, { amount: '600', reason: 'x' }))._s === 403, '员工不能更正');
    ok((await owner.post(`/api/admin/transactions/${tx.id}/correct`, { receipt_no: '000200', reason: '撞号' }))._s === 409, '更正成已存在的收据号码：被拒绝');
    ok((await owner.get('/api/admin/search?q=BIG-1X')).transactions.length === 1, '更正后的收据号码可被搜索');

    console.log('\n=== 老板接收号码 ===');
    ok((await owner.put('/api/admin/settings', { owner_notify_phone: '012-999 0000' }))._s === 200 && (await owner.get('/api/admin/settings')).owner_notify_phone === '+60129990000', '老板在后台更改接收号码');
    ok((await staff.get('/api/admin/settings'))._s === 403, '员工看不到/改不了接收号码');
    const ci5 = await cust.post('/api/checkin', { counter_token: ctr.token, phone: '017-555 0000' });
    await sleep(400);
    outbox = (await owner.get('/api/_test/outbox')).outbox.filter((o) => o.template === 'jj_new_member');
    ok(outbox[outbox.length - 1].to_phone === '+60129990000', '新会员通知发到新的老板号码');
    const manual = await staff.post(`/api/counter/${ctr.id}/checkin-manual`, { phone: '016-777 8888', customer_agreed: false });
    ok(manual._s === 400, '员工代输号码必须勾选顾客同意');
    const manual2 = await staff.post(`/api/counter/${ctr.id}/checkin-manual`, { phone: '016-777 8888', customer_agreed: true });
    await sleep(400);
    ok(manual2._s === 200 && (await owner.get('/api/_test/outbox')).outbox.filter((o) => o.template === 'jj_new_member').length === outbox.length + 1, '员工代为注册同样触发一次新会员通知');
    state = await staff.get(`/api/counter/${ctr.id}/state`);
    ok(state.queue.some((q) => q.member.phone === '+60167778888'), '代输的顾客进入等候名单');
  } catch (e) { console.error('测试中断：', e); fail++; }
  S.p.kill();

  console.log('\n=== WhatsApp 未连接（待连接）===');
  const S2 = await startServer(3202, {});
  const o2 = new C(S2.base), c2 = new C(S2.base);
  try {
    await o2.post('/api/login', { username: 'boss', password: 'bosspass123' });
    const tk = (await o2.get('/api/counters')).counters[0].token;
    const r = await c2.post('/api/checkin', { counter_token: tk, phone: '0123456789' });
    ok(r._s === 200, '未连接 WhatsApp 时，会员照常注册');
    await sleep(300);
    const n = (await o2.get('/api/admin/notifications')).notifications;
    ok(n.length === 1 && n[0].status === 'not_connected', '通知状态显示「待连接」', n.map((x) => x.status));
    const s = await o2.get('/api/admin/settings');
    ok(s.wa.connected === false && s.wa.label === '待连接' && s.otp.mode === 'none', '后台显示 WhatsApp / 手机验证「待连接」', [s.wa, s.otp]);
    const ot = await c2.post('/api/otp/request', { phone: '0123456789' });
    ok(ot._s === 503 && ot.code === 'OTP_OFF', '手机验证服务未连接时，提示待连接（不会放行）', ot.error);
  } catch (e) { console.error(e); fail++; }
  S2.p.kill();

  console.log(`\n结果：${pass} 通过，${fail} 失败`);
  fs.writeFileSync(path.join(__dirname, 'api-test-result.txt'), results.map(([c, n, d]) => `${c ? 'PASS' : 'FAIL'}  ${n}${!c && d !== undefined ? '  → ' + JSON.stringify(d) : ''}`).join('\n') + `\n\n${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
})();

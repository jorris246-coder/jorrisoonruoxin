'use strict';
let user = null, counters = [], cid = null, st = null, focusId = null, stopLive = null, conn = false;
let drafts = {}; try { drafts = JSON.parse(ls.get('jj_drafts') || '{}'); } catch {}
const saveDrafts = () => ls.set('jj_drafts', JSON.stringify(drafts));
let seen = new Set(), freshIds = new Set(), custSig = '', vstate = { code: '', result: null, pre: '', err: '', busy: false };
const titleBase = document.title;

/* ---------- 登录 ---------- */
window.addEventListener('auth-required', () => showLogin('登录已过期，请重新登录。已填写的内容会保留。'));
function showLogin(note) { $('#login').classList.remove('hidden'); $('#lnote').textContent = note || ''; setTimeout(() => $('#lu').focus(), 50); }
$('#lf').onsubmit = async (e) => {
  e.preventDefault(); const er = $('#lerr'); er.classList.add('hidden');
  try { const r = await api('/api/login', { method: 'POST', body: { username: $('#lu').value, password: $('#lp').value } }); user = r.user; $('#lp').value = ''; $('#login').classList.add('hidden'); await init(); beep(); }
  catch (x) { er.textContent = x.message; er.classList.remove('hidden'); }
};
$('#logout').onclick = async () => { await api('/api/logout', { method: 'POST' }).catch(() => {}); stopLive && stopLive(); location.reload(); };

async function boot() {
  const s = await api('/api/session').catch(() => ({}));
  if (s.user) { user = s.user; await init(); } else showLogin();
}
async function init() {
  const r = await api('/api/counters'); counters = r.counters;
  $('#app').classList.remove('hidden');
  $('#who').textContent = `${user.display_name || user.username}${user.role === 'owner' ? '（老板）' : ''}`;
  if (user.role === 'owner') $('#toadmin').classList.remove('hidden');
  const q = new URLSearchParams(location.search).get('c');
  const byTok = q && counters.find((c) => c.token === q);
  const saved = +ls.get('jj_counter');
  cid = (byTok && byTok.id) || (counters.find((c) => c.id === saved) && saved) || (counters[0] && counters[0].id);
  $('#csel').innerHTML = counters.map((c) => `<option value="${c.id}">${esc(c.store)} · ${esc(c.name)}</option>`).join('');
  $('#csel').value = cid; $('#csel').onchange = () => { cid = +$('#csel').value; ls.set('jj_counter', cid); startLive(); };
  if (!cid) { $('#cust').innerHTML = '<div class="card alert bad">没有可用的柜台，请联系老板。</div>'; return; }
  startLive(); renderV();
}
function startLive() {
  stopLive && stopLive(); st = null; focusId = null; seen = new Set(); custSig = '';
  stopLive = live(`/api/counter/${cid}/stream`, () => refresh(), (ok) => { conn = ok; $('#dot').className = 'dot ' + (ok ? 'on' : 'off'); $('#dott').textContent = ok ? '已连线 · 实时同步' : '重新连线中…'; $('#offline').classList.toggle('hidden', ok); });
}
let refreshing = false, again = false;
async function refresh() {
  if (refreshing) { again = true; return; } refreshing = true;
  try {
    const s = await api(`/api/counter/${cid}/state`);
    const first = !st; st = s;
    const ids = s.queue.map((q) => q.id);
    const fresh = ids.filter((i) => !seen.has(i));
    if (!first && fresh.length) {
      fresh.forEach((i) => freshIds.add(i)); setTimeout(() => { freshIds.clear(); renderQueue(); }, 3000);
      const e = s.queue.find((q) => q.id === fresh[0]);
      beep(); toast(`新顾客 ${e.member.phone_display}${e.is_new ? '（新会员）' : ''} 已加入等候名单`, 'ok');
      if (document.hidden) document.title = '🔔 新顾客 · ' + titleBase;
    }
    ids.forEach((i) => seen.add(i));
    if (!ids.includes(focusId)) focusId = ids[0] || null;
    if (first && !ids.length === false) {}
    render();
  } catch (e) { if (!e.network && e.status !== 401) toast(e.message, 'bad'); }
  finally { refreshing = false; if (again) { again = false; refresh(); } }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) document.title = titleBase; });

/* ---------- 渲染 ---------- */
function render() { renderQueue(); renderCust(); renderRecent(); }
function renderQueue() {
  if (!st) return;
  $('#qn').textContent = st.queue.length;
  $('#queue').innerHTML = st.queue.length ? st.queue.map((q, i) => `<div class="q-item ${q.id === focusId ? 'on' : ''} ${freshIds.has(q.id) ? 'fresh' : ''}" data-q="${q.id}">
    <div class="no">${i + 1}</div><div class="grow"><div><b>${esc(q.member.phone_display)}</b> ${q.is_new ? '<span class="badge ok">新会员</span>' : ''}</div>
    <div class="small mute">${esc(q.member.name || '—')} · ${q.member.points} 分 · ${fdt(q.at).slice(11)}${q.locks.length ? ' · 🔒用券中' : ''}</div></div></div>`).join('')
    : '<div class="card center mute small">暂无等候的顾客<br>顾客扫码后会自动出现在这里</div>';
  $$('[data-q]').forEach((el) => el.onclick = () => { focusId = +el.dataset.q; custSig = ''; render(); });
}
function renderRecent() {
  if (!st) return;
  $('#recent').innerHTML = st.recent.length ? st.recent.map((t) => `<div style="padding:6px 0;border-bottom:1px solid #f3e8e5"><b>${esc(t.receipt_no)}</b> · ${rm(t.amount_cents, true)} · +${t.points_earned} 分${t.voucher_face_cents ? ` · 用券 ${rm(t.voucher_face_cents)}` : ''}<div class="mute">${esc(t.phone_display)} · ${fdt(t.created_at)}</div></div>`).join('') : '<span class="mute">今天还没有记录</span>';
}
const parseCents = (s) => { s = String(s || '').replace(/RM/gi, '').replace(/[,\s]/g, ''); if (!/^\d{1,7}(\.\d{1,2})?$/.test(s)) return null; const [a, b = ''] = s.split('.'); return +a * 100 + +(b + '00').slice(0, 2); };
const cur = () => st && st.queue.find((q) => q.id === focusId);

function renderCust() {
  const box = $('#cust'), e = cur();
  if (!e) {
    custSig = ''; box.innerHTML = `<div class="card center" style="padding:48px 20px"><div style="font-size:42px">🛍️</div><h2>等待顾客扫码…</h2><div class="mute">顾客用手机扫柜台二维码并提交号码后，会员资料和金额输入框会自动弹出。</div></div>`; return;
  }
  const sig = JSON.stringify([e.id, e.member, e.vouchers, e.locks, e.is_new]);
  if (sig === custSig) return; custSig = sig;
  const d = drafts[e.id] || (drafts[e.id] = { receipt: e.draft_receipt || '', amount: e.draft_amount || '', rid: uuid() });
  const lock = e.locks[0];
  const hadFocus = document.activeElement && ['rcpt', 'amt'].includes(document.activeElement.id) ? document.activeElement.id : null;
  const caret = hadFocus ? document.activeElement.selectionStart : null;
  const vlist = e.vouchers.filter((v) => !lock || v.id !== lock.id);
  box.innerHTML = `<div class="card cust stack" style="border:2px solid var(--wine)">
    <div class="row" style="align-items:flex-start"><div class="grow"><div class="row">${e.is_new ? '<span class="badge ok">🎉 新会员</span>' : '<span class="badge">老会员</span>'}<span class="mute small">签到 ${fdt(e.at).slice(11)} · ${e.via === 'staff' ? '店员代输' : e.via === 'voucher' ? '扫券' : '扫码'}</span></div>
      <div class="ph" style="margin-top:6px">${esc(e.member.phone_display)}</div><div class="mute">${e.member.name ? esc(e.member.name) : '（未填姓名）'}</div></div>
      <div class="right"><div class="mute small">现有积分</div><div class="pts">${e.member.points}</div></div></div>
    <div><div class="small mute" style="margin-bottom:6px">可用优惠券（${vlist.length + (lock ? 1 : 0)}）</div>
      ${vlist.length || lock ? `<div class="stack" style="margin-top:0">${(lock ? [lock] : []).concat(vlist).map((v) => `<div class="vchip"><b style="color:var(--wine)">${rm(v.face_cents)}</b><span class="grow small mute">${esc(v.code)} · ${v.min_spend_cents ? '满 ' + rm(v.min_spend_cents) : '无低消'} · 至 ${fd(v.expires_at)}</span>${v.status === 'locked' ? (lock && v.id === lock.id ? '<span class="badge warn">已锁定本柜台</span>' : '<span class="badge warn">其他柜台使用中</span>') : `<button class="btn sm ghost" data-usev="${esc(v.code)}">使用此券</button>`}</div>`).join('')}</div>` : '<div class="mute small">暂无可用优惠券</div>'}</div>
    ${lock ? `<div class="lockbar"><div class="row"><div class="grow"><div class="small">已为本柜台锁定 <b>${rm(lock.face_cents)}</b> 券 ${esc(lock.code)}（折扣前 ${rm(lock.pre_cents, true)}）</div><div class="irs">请在 IRS 扣 ${rm(lock.face_cents, true)}</div><div class="small">IRS 扣完后，填下面的收据号码和<b>扣券后</b>的鞋款实付金额。</div></div><button class="btn danger sm" id="unlock">取消用券（释放锁定）</button></div></div>` : ''}
    <div class="ask">这位顾客今天消费了多少钱？</div>
    <div class="grid2"><div><label for="rcpt" style="margin-top:0">① IRS 收据号码（Receipt No.）</label><input id="rcpt" class="field-lg" autocomplete="off" autocapitalize="characters" spellcheck="false" value="${esc(d.receipt)}" placeholder="例如 000128"></div>
    <div><label for="amt" style="margin-top:0">② 合资格鞋款实付金额（RM）</label><input id="amt" class="field-lg" inputmode="decimal" autocomplete="off" value="${esc(d.amount)}" placeholder="0.00"></div></div>
    <div class="small mute">只填鞋款实付金额（小配件不计分${lock ? '；已用券的请填扣券后金额' : '；若用了券，请填扣券后金额'}）。每 RM1 积 1 分，不足 RM1 舍去。</div>
    <div class="calc" id="calc"></div><div id="cerr" class="alert bad hidden"></div>
    <div class="row"><button class="btn big grow ${lock ? 'ok' : ''}" id="go" style="flex:3">${lock ? '确认用券并入分' : '确认入分'}</button>
    <button class="btn ghost" id="clear">清空重填</button><button class="btn danger" id="skip">取消此顾客</button></div></div>`;
  updateCalc();
  const rc = $('#rcpt'), am = $('#amt');
  let t; const onIn = () => { d.receipt = rc.value; d.amount = am.value; saveDrafts(); updateCalc(); clearTimeout(t); t = setTimeout(() => api(`/api/counter/${cid}/draft`, { method: 'POST', body: { checkin_id: e.id, receipt_no: d.receipt, amount: d.amount } }).catch(() => {}), 500); };
  rc.oninput = onIn; am.oninput = onIn;
  [rc, am].forEach((el) => el.onkeydown = (k) => { if (k.key === 'Enter') { k.preventDefault(); if (el === rc) am.focus(); else $('#go').click(); } });
  $('#clear').onclick = () => { rc.value = ''; am.value = ''; onIn(); rc.focus(); };
  $('#go').onclick = () => confirmTxn(e, lock);
  $('#skip').onclick = async () => { if (!confirm('确定取消这位顾客的等候吗？（顾客需要重新扫码）')) return; try { await api(`/api/counter/${cid}/cancel`, { method: 'POST', body: { checkin_id: e.id } }); delete drafts[e.id]; saveDrafts(); custSig = ''; await refresh(); } catch (x) { toast(x.message, 'bad'); } };
  const ul = $('#unlock'); if (ul) ul.onclick = async () => { if (!confirm('确认顾客取消用券，且 IRS 尚未扣款？')) return; try { await api(`/api/counter/${cid}/voucher/release`, { method: 'POST', body: { voucher_id: lock.id } }); toast('已释放锁定，券恢复可用', 'ok'); await refresh(); } catch (x) { toast(x.message, 'bad'); } };
  $$('[data-usev]').forEach((b) => b.onclick = () => { vstate = { code: b.dataset.usev, result: null, pre: '', err: '', busy: false }; renderV(); lookup(); $('#vpanel').scrollIntoView({ behavior: 'smooth', block: 'center' }); });
  if (hadFocus) { const el = $('#' + hadFocus); el.focus(); try { el.setSelectionRange(caret, caret); } catch {} }
  else if (!lock && document.activeElement === document.body) rc.focus();
}
function updateCalc() {
  const e = cur(); if (!e) return; const d = drafts[e.id], c = parseCents(d.amount), lock = e.locks[0];
  const pts = c == null ? null : Math.floor(c / 100);
  let hint = '';
  if (lock && c != null && lock.min_spend_cents && lock.applies_to === 'shoes' && c + lock.face_cents < lock.min_spend_cents) hint = `<div class="alert bad small" style="flex-basis:100%">未达此券最低消费 ${rm(lock.min_spend_cents)}（折扣前 ${rm(c + lock.face_cents, true)}）</div>`;
  $('#calc').innerHTML = `<span>原有积分 <b>${e.member.points}</b></span><span>＋ 本次获得 <b>${pts == null ? '—' : pts}</b></span><span>＝ 最新积分 <b class="res">${pts == null ? '—' : e.member.points + pts}</b></span>${hint}`;
}
async function confirmTxn(e, lock) {
  const d = drafts[e.id], btn = $('#go'), er = $('#cerr'); er.classList.add('hidden');
  btn.disabled = true; const label = btn.textContent; btn.innerHTML = '<span class="spin"></span> 保存中…';
  try {
    const r = await api(`/api/counter/${cid}/confirm`, { method: 'POST', body: { checkin_id: e.id, receipt_no: d.receipt, amount: d.amount, request_id: d.rid, voucher_id: lock ? lock.id : null } });
    toast(`${r.duplicate ? '此收据已入分过，没有重复加分：' : '入分成功：'}${r.txn.receipt_no} · +${r.txn.points_earned} 分 → ${r.txn.points_after} 分`, 'ok', 5000);
    delete drafts[e.id]; saveDrafts(); custSig = ''; focusId = null; vstate = { code: '', result: null, pre: '', err: '', busy: false }; renderV();
    await refresh(); const rc = $('#rcpt'); rc && rc.focus();
  } catch (x) {
    // 保存失败：保留已填资料，可重试（同一个 request_id，不会重复加分）
    btn.disabled = false; btn.textContent = label;
    er.textContent = x.network ? '保存失败：网络中断。已填写的资料已保留，请检查网络后再按一次「' + label + '」（不会重复加分）。' : x.message;
    er.classList.remove('hidden');
    if (x.code === 'GONE' || x.code === 'DONE') refresh();
  }
}

/* ---------- 扫券 / 查券 ---------- */
function renderV() {
  const v = vstate, r = v.result, box = $('#vpanel');
  let res = '';
  if (v.err) res += `<div class="alert bad" style="font-size:16px;font-weight:600">${esc(v.err)}</div>`;
  if (r && r.voucher) {
    const x = r.voucher, live = x.status === 'active', here = r.locked_here;
    res += `<div class="card" style="margin-top:10px;background:var(--cream)"><div class="row"><div style="font-size:30px;font-weight:800;color:var(--wine)">${rm(x.face_cents)}</div><div>${statusBadge(x.status)}</div><div class="grow small mute right">${esc(r.member.phone_display)}${r.member.name ? ' · ' + esc(r.member.name) : ''}</div></div>
      <div class="small" style="margin:6px 0">${esc(x.code)} · ${esc(x.conditions)} · 有效期至 ${fd(x.expires_at)}</div>
      ${x.status === 'used' ? `<div class="alert bad" style="font-size:20px;font-weight:800;text-align:center">此券已使用</div>${r.used ? `<div class="small mute center" style="margin-top:6px">${fdt(r.used.at)} · ${esc(r.used.store)} · 收据 ${esc(r.used.receipt_no)}</div>` : ''}` : ''}
      ${x.status === 'expired' ? '<div class="alert bad" style="font-size:18px;font-weight:700;text-align:center">此券已过期，不能使用</div>' : ''}
      ${x.status === 'locked' && !here ? '<div class="alert warn" style="font-weight:700">此券正在其他柜台处理中，请稍后再试</div>' : ''}
      ${here ? '<div class="alert ok">此券已锁定在本柜台，请在顾客资料里完成「确认用券并入分」。</div>' : ''}
      ${live ? `<div class="grid2"><div><label style="margin-top:0" for="pre">${x.applies_to === 'all' ? '全单' : '鞋款'}折扣前金额（RM）</label><input id="pre" class="field-lg" inputmode="decimal" placeholder="例如 150" value="${esc(v.pre)}"></div>
        <div style="align-self:end"><button class="btn big" id="dolock" ${v.busy ? 'disabled' : ''}>检查并锁定此券</button></div></div><div class="small mute">先填折扣前金额，系统检查最低消费和有效期，通过后才锁定并告诉您在 IRS 扣多少。</div>` : ''}</div>`;
  }
  box.innerHTML = `<div class="row" style="justify-content:space-between"><b>扫券 / 输入券号</b><span class="small mute">券码二维码可用摄像头或扫码枪扫描</span></div>
    <div class="row" style="margin-top:8px;flex-wrap:nowrap"><input id="vcode" placeholder="券号 JJ-XXXX-XXXX-XXXX（扫码枪会自动输入）" value="${esc(v.code)}" autocomplete="off" style="flex:1">
    <button class="btn" id="vgo">查询</button><button class="btn ghost" id="vcam">📷 扫码</button><button class="btn ghost" id="vph">电话查找</button></div>${res}`;
  const vc = $('#vcode'); vc.oninput = () => { vstate.code = vc.value; }; vc.onkeydown = (k) => { if (k.key === 'Enter') { k.preventDefault(); lookup(); } };
  $('#vgo').onclick = lookup; $('#vcam').onclick = scanCam; $('#vph').onclick = phoneLookup;
  const pre = $('#pre'); if (pre) { pre.oninput = () => { vstate.pre = pre.value; }; pre.onkeydown = (k) => { if (k.key === 'Enter') { k.preventDefault(); $('#dolock').click(); } }; }
  const dl = $('#dolock'); if (dl) dl.onclick = lockIt;
}
async function lookup() {
  const code = vstate.code.trim(); if (!code) return;
  vstate.err = ''; vstate.result = null;
  try { vstate.result = await api(`/api/counter/${cid}/voucher/lookup`, { method: 'POST', body: { code } }); vstate.code = vstate.result.voucher.code; }
  catch (e) { vstate.err = e.message; }
  renderV(); const p = $('#pre'); if (p) p.focus();
}
async function lockIt() {
  const x = vstate.result.voucher; vstate.busy = true; vstate.err = ''; renderV();
  try {
    const r = await api(`/api/counter/${cid}/voucher/lock`, { method: 'POST', body: { voucher_id: x.id, pre_amount: vstate.pre } });
    vstate = { code: '', result: null, pre: '', err: '', busy: false };
    focusId = r.checkin_id; custSig = ''; await refresh(); focusId = r.checkin_id; custSig = ''; render(); renderV();
    modal(`<div class="center stack"><div style="font-size:15px" class="mute">已为本柜台锁定此券</div><div style="font-size:34px;font-weight:800;color:#7a4600">请在 IRS 扣 ${esc(r.irs_deduct)}</div><div class="mute">IRS 扣完后，回到顾客资料填收据号码和扣券后的鞋款实付金额，按「确认用券并入分」。</div><button class="btn big" id="okk">知道了</button></div>`).el.querySelector('#okk').onclick = (ev) => ev.target.closest('.overlay').remove();
  } catch (e) { vstate.busy = false; vstate.err = e.message; renderV(); if (e.code === 'USED' || e.code === 'LOCKED_ELSEWHERE') lookup(); }
}
function phoneLookup() {
  const mo = modal(`<h2>用电话号码查找优惠券</h2><div class="mute small">须经顾客确认同意后才可查找。</div><label for="lph">会员手机号码</label><input id="lph" inputmode="tel" placeholder="012-345 6789">
    <label class="chk"><input type="checkbox" id="lag"> 顾客已同意用其号码查找优惠券</label><div id="lres" style="margin-top:12px"></div><div class="row" style="margin-top:14px"><button class="btn" id="lgo">查找</button><button class="btn ghost" id="lx">关闭</button></div>`);
  $('#lx', mo.el).onclick = mo.close;
  $('#lgo', mo.el).onclick = async () => {
    const res = $('#lres', mo.el);
    try {
      const r = await api(`/api/counter/${cid}/voucher/lookup`, { method: 'POST', body: { phone: $('#lph', mo.el).value, customer_agreed: $('#lag', mo.el).checked } });
      res.innerHTML = r.vouchers.length ? r.vouchers.map((v) => `<div class="vchip" style="margin-bottom:6px"><b style="color:var(--wine)">${rm(v.face_cents)}</b><span class="grow small mute">${esc(v.code)} · 至 ${fd(v.expires_at)}</span>${statusBadge(v.status)}<button class="btn sm" data-pick="${esc(v.code)}">选用</button></div>`).join('') : '<div class="alert">此会员目前没有可用的优惠券</div>';
      $$('[data-pick]', res).forEach((b) => b.onclick = () => { mo.close(); vstate = { code: b.dataset.pick, result: null, pre: '', err: '', busy: false }; renderV(); lookup(); });
    } catch (e) { res.innerHTML = `<div class="alert bad">${esc(e.message)}</div>`; }
  };
}
async function scanCam() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { toast('此浏览器不支持摄像头扫码，请用扫码枪或手动输入券号', 'bad'); return; }
  const mo = modal(`<h2>扫描优惠券二维码</h2><video id="vid" playsinline muted style="width:100%;border-radius:12px;background:#000;max-height:60vh"></video><div class="mute small" id="vmsg" style="margin:8px 0">请把顾客手机上的券二维码对准镜头</div><button class="btn ghost" id="vx">关闭</button>`);
  let stream, on = true; const done = () => { on = false; stream && stream.getTracks().forEach((t) => t.stop()); mo.close(); };
  $('#vx', mo.el).onclick = done; mo.overlay.addEventListener('mousedown', (ev) => { if (ev.target === mo.overlay) done(); });
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    const vid = $('#vid', mo.el); vid.srcObject = stream; await vid.play();
    let det = null; if ('BarcodeDetector' in window) { try { det = new BarcodeDetector({ formats: ['qr_code'] }); } catch {} }
    if (!det && !window.jsQR) await new Promise((ok, no) => { const s = document.createElement('script'); s.src = '/js/vendor/jsQR.js'; s.onload = ok; s.onerror = no; document.head.appendChild(s); });
    const cv = document.createElement('canvas'), cx = cv.getContext('2d', { willReadFrequently: true });
    const tick = async () => {
      if (!on) return;
      let text = null;
      try {
        if (det) { const f = await det.detect(vid); if (f[0]) text = f[0].rawValue; }
        else if (vid.videoWidth) { cv.width = vid.videoWidth; cv.height = vid.videoHeight; cx.drawImage(vid, 0, 0); const im = cx.getImageData(0, 0, cv.width, cv.height); const q = window.jsQR(im.data, im.width, im.height); if (q) text = q.data; }
      } catch {}
      if (text) { done(); vstate = { code: text, result: null, pre: '', err: '', busy: false }; renderV(); lookup(); return; }
      setTimeout(tick, 200);
    };
    tick();
  } catch (e) { $('#vmsg', mo.el).textContent = '无法打开摄像头：' + e.message + '。请改用扫码枪或手动输入券号。'; }
}

/* ---------- 代输号码 ---------- */
$('#manual').onclick = () => {
  const mo = modal(`<h2>代顾客输入号码</h2><div class="mute small">仅限顾客在场并同意后，由店员代为输入。</div><label for="mp">手机号码</label><input id="mp" inputmode="tel" placeholder="012-345 6789"><label for="mn">姓名（选填）</label><input id="mn">
    <label class="chk"><input type="checkbox" id="mag"> <span>顾客已同意由店员代为输入手机号码</span></label><label class="chk"><input type="checkbox" id="mmk"> <span>顾客同意通过 WhatsApp 接收优惠消息（选填）</span></label>
    <div id="merr" class="alert bad hidden" style="margin-top:10px"></div><div class="row" style="margin-top:14px"><button class="btn" id="mgo">加入等候名单</button><button class="btn ghost" id="mx">取消</button></div>`);
  $('#mx', mo.el).onclick = mo.close; setTimeout(() => $('#mp', mo.el).focus(), 50);
  $('#mgo', mo.el).onclick = async () => {
    const b = $('#mgo', mo.el); b.disabled = true;
    try { const r = await api(`/api/counter/${cid}/checkin-manual`, { method: 'POST', body: { phone: $('#mp', mo.el).value, name: $('#mn', mo.el).value, customer_agreed: $('#mag', mo.el).checked, marketing_opt_in: $('#mmk', mo.el).checked } }); mo.close(); await refresh(); focusId = r.checkin_id; custSig = ''; render(); }
    catch (e) { const er = $('#merr', mo.el); er.textContent = e.message; er.classList.remove('hidden'); b.disabled = false; }
  };
};
boot();

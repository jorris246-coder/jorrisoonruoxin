'use strict';
const params = new URLSearchParams(location.search);
const m = /^\/c\/([^/]+)/.exec(location.pathname);
const counterToken = m ? decodeURIComponent(m[1]) : null;
let me = null, tab = params.get('tab') === 'vouchers' ? 'vouchers' : 'points', stop = null;
let counterInfo = null, checkedIn = null, otpState = { phone: ls.get('jj_phone') || '', sent: false, dev: null }, collectModal = null;
const reqIds = new Map();

const main = $('#main');

async function boot() {
  if (counterToken) {
    try { counterInfo = await api('/api/public/counter/' + encodeURIComponent(counterToken)); $('#where').textContent = `${counterInfo.store} · ${counterInfo.counter}`; }
    catch (e) { main.innerHTML = `<div class="card alert bad center">${esc(e.message)}</div>`; return; }
  }
  await loadMe();
  render();
  if (me) startLive();
}
async function loadMe(prev) {
  try {
    const d = await api('/api/member/me'); const old = me; me = d;
    if (old && me.points > old.points) {
      toast(`积分更新：+${me.points - old.points} 分，现有 ${me.points} 分`, 'ok');
      if (me.eligible.length) setTimeout(openCollect, 400);
    }
    return true;
  } catch (e) { if (e.status === 401) { me = null; } return false; }
}
function startLive() {
  if (stop) return;
  stop = live('/api/member/stream', async () => { const had = !!me; await loadMe(); if (me) render(); else if (had) { stop && stop(); stop = null; render(); } }, null);
}
function sig() { return me ? JSON.stringify([me.points, me.vouchers.map((v) => v.id + v.status), tab, checkedIn && checkedIn.id]) : 'x'; }
let lastSig = '';
function render() {
  const s = sig() + '|' + (me ? '' : JSON.stringify([otpState, checkedIn]));
  if (s === lastSig && !render.force) return; lastSig = s; render.force = false;
  const active = document.activeElement && document.activeElement.id, val = active && document.activeElement.value;
  main.innerHTML = (counterToken ? checkinCard() : '') + (me ? dashboard() : verifyCard());
  bind();
  if (active && $('#' + active) && val != null) { const el = $('#' + active); if (el.value !== val && !el.dataset.keep) el.value = val; el.focus(); }
  if (me && me.eligible.length && !sessionStorage.getItem('jj_pop_seen')) { sessionStorage.setItem('jj_pop_seen', '1'); setTimeout(openCollect, 300); }
}

/* ---------- 签到 ---------- */
function checkinCard() {
  if (checkedIn) return `<div class="card stack" style="margin-bottom:16px;border-color:#b9e0c6;background:var(--ok-bg)">
    <div style="font-size:18px;font-weight:700;color:#1e5b38">✓ 已通知柜台</div>
    <div>${esc(checkedIn.phone_display)}　排在第 <b>${checkedIn.position}</b> 位，请稍候，店员马上为您服务。</div>
    <button class="btn ghost sm" id="again">用其他号码签到</button></div>`;
  return `<form class="card stack" id="ci" style="margin-bottom:16px" autocomplete="on">
    <h2 style="font-size:20px">会员签到</h2>
    <div class="mute small">新顾客输入手机号码即可注册；老会员输入号码直接签到。</div>
    <div><label for="ph" style="margin-top:0">手机号码</label><input id="ph" name="tel" type="tel" inputmode="tel" autocomplete="tel" placeholder="例如 012-345 6789" value="${esc(otpState.phone)}" required></div>
    <div><label for="nm">姓名（选填）</label><input id="nm" autocomplete="name" placeholder="选填"></div>
    <label class="chk"><input type="checkbox" id="mk"> <span>我同意通过 WhatsApp 接收 Jodie &amp; Jolie 的优惠消息（可随时在手机上更改）</span></label>
    <div class="mute small">提交即表示同意 Jodie &amp; Jolie 为会员积分与优惠券用途处理您的手机号码（PDPA）。</div>
    <button class="btn big" id="ci-btn">签到</button></form>`;
}

/* ---------- 验证 ---------- */
function verifyCard() {
  const o = otpState;
  return `<div class="card stack" id="vcard">
    <h2 style="font-size:19px">验证手机号码</h2>
    <div class="mute small">为保护您的积分和优惠券，查看私人记录前需要验证手机号码。</div>
    <div><label style="margin-top:0" for="vph">手机号码</label><input id="vph" type="tel" inputmode="tel" autocomplete="tel" value="${esc(o.phone)}" placeholder="012-345 6789"></div>
    ${o.sent ? `<div><label for="vcode">验证码（6 位）</label><input id="vcode" inputmode="numeric" maxlength="6" autocomplete="one-time-code" placeholder="••••••"></div>` : ''}
    ${o.dev ? `<div class="alert warn" id="devcode">测试模式：验证码是 <b>${esc(o.dev)}</b>（正式启用手机验证服务后不会显示）</div>` : ''}
    <div id="verr" class="alert bad hidden"></div>
    ${o.sent ? `<button class="btn big" id="vgo">验证</button><button class="btn ghost" id="vre">重新发送验证码</button>` : `<button class="btn big" id="vsend">发送验证码</button>`}
  </div>`;
}

/* ---------- 会员主页 ---------- */
function nextTier() { const t = me.tiers.find((x) => x.points > me.points); return t; }
function dashboard() {
  const nt = nextTier(), top = me.tiers[me.tiers.length - 1];
  const pct = nt ? Math.min(100, Math.round(me.points / nt.points * 100)) : 100;
  const hint = nt ? `距离 ${rm(nt.value_cents)} 券还差 <b>${nt.points - me.points}</b> 分` : '已达最高档，可继续累积';
  const elig = me.eligible.length ? `<div class="alert ok row" style="margin-top:12px;justify-content:space-between"><span>🎉 您有 ${me.eligible.length} 个档位可以领券</span><button class="btn sm ok" id="open-collect">领取优惠券</button></div>` : '';
  const avail = me.vouchers.filter((v) => v.status === 'active' || v.status === 'locked').length;
  return `<div class="points-card"><div class="lbl">我的积分 · ${esc(me.phone_display)}${me.name ? ' · ' + esc(me.name) : ''}</div>
    <div class="n" id="pts">${me.points}</div><div class="bar"><i style="width:${pct}%"></i></div><div class="lbl">${hint}</div></div>${elig}
    <div class="tabs">${[['points', '积分档位'], ['vouchers', `我的优惠券${avail ? ` (${avail})` : ''}`], ['history', '消费记录'], ['me', '设置']].map(([k, t]) => `<button data-tab="${k}" class="${tab === k ? 'on' : ''}">${t}</button>`).join('')}</div>
    <div id="tabbody">${tabBody()}</div>`;
}
function tabBody() {
  if (tab === 'points') return `<div class="card"><div class="mute small" style="margin-bottom:6px">每消费 RM1 鞋款实付金额积 1 分（小配件不计分）。积分可累积，满 300 分即可兑换。</div>
    ${me.tiers.map((t) => `<div class="tier"><div class="grow"><b>${t.points} 分</b> <span class="mute">→</span> <b style="color:var(--wine)">${rm(t.value_cents)}</b> 电子券</div>
    ${me.points >= t.points ? `<button class="btn sm" data-collect="${t.id}">领取</button>` : `<span class="mute small">差 ${t.points - me.points} 分</span>`}</div>`).join('')}</div>`;
  if (tab === 'vouchers') {
    if (!me.vouchers.length) return '<div class="card center mute">还没有优惠券。积分满 300 分即可兑换，店里也会不定期发送活动券。</div>';
    return me.vouchers.map(voucherCard).join('');
  }
  if (tab === 'history') {
    if (!me.history.length) return '<div class="card center mute">还没有记录</div>';
    return `<div class="card">${me.history.map((h) => `<div class="hist"><div><div>${esc(h.note || '')}</div><div class="mute small">${fdt(h.at)}</div></div><div style="text-align:right"><div class="d ${h.delta > 0 ? 'plus' : 'minus'}">${h.delta > 0 ? '+' : ''}${h.delta}</div><div class="mute small">余 ${h.balance}</div></div></div>`).join('')}</div>`;
  }
  return `<div class="card stack"><div><label style="margin-top:0" for="sn">姓名</label><input id="sn" value="${esc(me.name)}" placeholder="选填"></div>
    <label class="chk"><input type="checkbox" id="smk" ${me.marketing_opt_in ? 'checked' : ''}> <span>通过 WhatsApp 接收优惠消息</span></label>
    <button class="btn" id="ssave">保存</button><hr style="border:0;border-top:1px solid var(--line);width:100%"><button class="btn ghost" id="logout">退出登录</button></div>`;
}
function voucherCard(v) {
  const live = v.status === 'active' || v.status === 'locked';
  const url = location.origin + '/v/' + v.code;
  return `<div class="voucher ${live ? '' : 'dead'}"><div class="top"><div><div class="amt">${rm(v.face_cents)}</div><div class="small mute" style="margin-top:4px">${esc(v.title)}</div></div><div class="grow"></div><div>${statusBadge(v.status)}</div></div>
    ${v.status === 'used' ? '<div class="stamp">已使用</div>' : ''}
    <div class="body">${live ? `<img class="qr" alt="券二维码" src="/api/qr?text=${encodeURIComponent(url)}">` : ''}
    <div class="code" style="margin-top:${live ? 0 : 12}px">${esc(v.code)}</div>
    ${v.status === 'locked' ? '<div class="alert warn small" style="margin-top:8px">柜台正在为您处理这张券</div>' : ''}
    <div class="small" style="margin-top:10px">${esc(v.conditions)}</div>
    <div class="small mute" style="margin-top:6px">有效期至 ${fd(v.expires_at)} 23:59（马来西亚时间）${v.status === 'used' ? ` · 使用于 ${fdt(v.used_at)}` : ''}</div></div></div>`;
}

/* ---------- 领券弹窗 ---------- */
function openCollect() {
  if (!me || !me.eligible.length) return;
  if (collectModal) { collectModal.close(); }
  const body = () => `<h2>🎉 恭喜！您可以领取优惠券</h2><div class="mute small" style="margin-bottom:8px">目前 <b>${me.points}</b> 分。只有点击领取成功才会扣分，也可以先关闭继续存分。</div>
    <div id="cl">${me.eligible.map((t) => `<div class="tier"><div class="grow"><div style="font-size:20px;font-weight:800;color:var(--wine)">${rm(t.value_cents)} 电子券</div><div class="mute small">扣 ${t.points} 分 → 剩 ${me.points - t.points} 分</div></div>
    <button class="btn" data-claim="${t.id}">领取优惠券<br><span style="font-size:12px;font-weight:500">Collect Voucher</span></button></div>`).join('')}</div>
    <button class="btn ghost big" id="cl-close" style="margin-top:14px;font-size:16px;min-height:46px">稍后再说，继续存分</button>`;
  collectModal = modal(body(), { onClose: () => { collectModal = null; } });
  const wire = () => {
    $('#cl-close', collectModal.el).onclick = () => collectModal.close();
    $$('[data-claim]', collectModal.el).forEach((b) => { b.onclick = () => claim(+b.dataset.claim, b); });
  };
  wire(); collectModal.rewire = () => { collectModal.el.innerHTML = body(); wire(); };
}
async function claim(tierId, btn) {
  if (btn.disabled) return; // 重复点击只处理一次（服务器也有幂等保护）
  btn.disabled = true;
  if (!reqIds.has(tierId)) reqIds.set(tierId, uuid());
  try {
    const r = await api('/api/member/redeem', { method: 'POST', body: { tier_id: tierId, request_id: reqIds.get(tierId) } });
    reqIds.delete(tierId);
    await loadMe(); render.force = true; render();
    const v = r.voucher;
    if (collectModal) {
      collectModal.el.innerHTML = `<div class="center stack"><div style="font-size:46px">✅</div><h2>已领取 ${rm(v.face_cents)} 电子券</h2><div class="code" style="font-family:ui-monospace,monospace;font-weight:700;font-size:18px">${esc(v.code)}</div>
      <div class="mute small">现有积分 ${me.points} 分。下次消费时出示券的二维码即可。</div>
      <button class="btn big" id="see">查看我的优惠券</button>${me.eligible.length ? '<button class="btn ghost" id="more">继续领取其他券</button>' : ''}<button class="btn ghost" id="x">关闭</button></div>`;
      $('#see', collectModal.el).onclick = () => { collectModal.close(); tab = 'vouchers'; render.force = true; render(); window.scrollTo(0, 0); };
      $('#x', collectModal.el).onclick = () => collectModal.close();
      const mo = $('#more', collectModal.el); if (mo) mo.onclick = () => { collectModal.rewire(); };
    }
  } catch (e) { btn.disabled = false; toast(e.message, 'bad'); if (e.status === 409 || e.status === 404) { await loadMe(); render.force = true; render(); collectModal && (me.eligible.length ? collectModal.rewire() : collectModal.close()); } }
}

/* ---------- 事件绑定 ---------- */
function bind() {
  const f = $('#ci');
  if (f) f.onsubmit = async (e) => {
    e.preventDefault(); const b = $('#ci-btn'); b.disabled = true; b.innerHTML = '<span class="spin"></span>';
    try {
      const r = await api('/api/checkin', { method: 'POST', body: { counter_token: counterToken, phone: $('#ph').value, name: $('#nm').value, marketing_opt_in: $('#mk').checked } });
      checkedIn = { id: r.checkin_id, position: r.position, phone_display: r.phone_display };
      otpState.phone = r.phone; ls.set('jj_phone', r.phone);
      if (r.verified) { await loadMe(); startLive(); } else if (me) { me = null; stop && stop(); stop = null; }
      render.force = true; render();
    } catch (er) { toast(er.message, 'bad'); b.disabled = false; b.textContent = '签到'; }
  };
  const ag = $('#again'); if (ag) ag.onclick = () => { checkedIn = null; render.force = true; render(); };
  $$('[data-tab]').forEach((b) => b.onclick = () => { tab = b.dataset.tab; render.force = true; render(); });
  const oc = $('#open-collect'); if (oc) oc.onclick = openCollect;
  $$('[data-collect]').forEach((b) => b.onclick = openCollect);
  const vs = $('#vsend'), vre = $('#vre'), vgo = $('#vgo');
  const err = (t) => { const e = $('#verr'); if (e) { e.textContent = t; e.classList.remove('hidden'); } };
  const send = async (btn) => {
    otpState.phone = $('#vph').value; btn.disabled = true;
    try { const r = await api('/api/otp/request', { method: 'POST', body: { phone: otpState.phone } }); otpState.sent = true; otpState.dev = r.dev_code || null; render.force = true; render(); setTimeout(() => { const c = $('#vcode'); c && c.focus(); }, 50); }
    catch (e) { err(e.message); btn.disabled = false; }
  };
  if (vs) vs.onclick = () => send(vs);
  if (vre) vre.onclick = () => send(vre);
  if (vgo) vgo.onclick = async () => {
    vgo.disabled = true;
    try { await api('/api/otp/verify', { method: 'POST', body: { phone: otpState.phone, code: $('#vcode').value } }); ls.set('jj_phone', otpState.phone); await loadMe(); startLive(); render.force = true; render(); }
    catch (e) { err(e.message); vgo.disabled = false; }
  };
  const ss = $('#ssave'); if (ss) ss.onclick = async () => { await api('/api/member/settings', { method: 'POST', body: { name: $('#sn').value, marketing_opt_in: $('#smk').checked } }); toast('已保存', 'ok'); await loadMe(); };
  const lo = $('#logout'); if (lo) lo.onclick = async () => { await api('/api/member/logout', { method: 'POST' }); me = null; stop && stop(); stop = null; location.reload(); };
}
boot();

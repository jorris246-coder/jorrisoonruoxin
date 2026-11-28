'use strict';
let user = null, tab = ls.get('jj_admtab') || 'home', stopLive = null;
const TABS = [['home', '总览'], ['members', '会员'], ['txns', '收据与交易'], ['camps', '活动券与通知'], ['rules', '积分规则'], ['staff', '员工与门店'], ['settings', '通知与连接']];
const view = $('#view');
const pbadge = (c) => c ? '<span class="badge ok">已连接</span>' : '<span class="badge warn">待连接</span>';

/* ---------- 登录 ---------- */
window.addEventListener('auth-required', () => { $('#login').classList.remove('hidden'); });
$('#lf').onsubmit = async (e) => {
  e.preventDefault(); const er = $('#lerr'); er.classList.add('hidden');
  try { const r = await api('/api/login', { method: 'POST', body: { username: $('#lu').value, password: $('#lp').value } }); if (r.user.role !== 'owner') { await api('/api/logout', { method: 'POST' }); throw new Error('此页面只有老板账号可以登录。员工请到「员工柜台」。'); } user = r.user; $('#lp').value = ''; $('#login').classList.add('hidden'); start(); }
  catch (x) { er.textContent = x.message; er.classList.remove('hidden'); }
};
$('#logout').onclick = async () => { await api('/api/logout', { method: 'POST' }).catch(() => {}); location.reload(); };
(async () => { const s = await api('/api/session').catch(() => ({})); if (s.user && s.user.role === 'owner') { user = s.user; start(); } else $('#login').classList.remove('hidden'); })();

function start() {
  $('#app').classList.remove('hidden');
  $('#nav').innerHTML = TABS.map(([k, t]) => `<button data-tab="${k}" class="${k === tab ? 'on' : ''}">${t}</button>`).join('');
  $$('#nav button').forEach((b) => b.onclick = () => go(b.dataset.tab));
  go(tab);
  stopLive && stopLive();
  let tm; stopLive = live('/api/admin/stream', () => { clearTimeout(tm); tm = setTimeout(() => { if (['home', 'camps'].includes(tab) && !document.querySelector('.overlay')) go(tab, true); }, 400); });
}
function go(t, quiet) { tab = t; ls.set('jj_admtab', t); $$('#nav button').forEach((b) => b.classList.toggle('on', b.dataset.tab === t)); (V[t] || V.home)(quiet); }
const guard = async (fn) => { try { return await fn(); } catch (e) { if (e.status !== 401) toast(e.message, 'bad', 6000); } };

/* ---------- 全局搜索 ---------- */
let st;
$('#gs').oninput = (e) => { clearTimeout(st); const q = e.target.value.trim(); if (!q) { $('#sres').classList.add('hidden'); return; } st = setTimeout(() => doSearch(q), 300); };
async function doSearch(q) {
  const box = $('#sres'); box.classList.remove('hidden');
  await guard(async () => {
    const r = await api('/api/admin/search?q=' + encodeURIComponent(q));
    box.innerHTML = `<div class="card stack"><div class="row" style="justify-content:space-between"><b>搜索「${esc(q)}」</b><button class="btn ghost sm" id="sx">关闭</button></div>
      ${r.members.length ? `<div><div class="small mute">会员 ${r.members.length}</div>${memTable(r.members)}</div>` : ''}
      ${r.transactions.length ? `<div><div class="small mute">收据交易 ${r.transactions.length}</div>${txnTable(r.transactions)}</div>` : ''}
      ${r.vouchers.length ? `<div><div class="small mute">优惠券 ${r.vouchers.length}</div><div class="tbl"><table><tr><th>券号</th><th>面额</th><th>状态</th><th>会员</th><th>有效期至</th><th>使用记录</th></tr>${r.vouchers.map((v) => `<tr><td>${esc(v.code)}</td><td>${rm(v.face_cents)}</td><td>${statusBadge(v.status)}</td><td><a href="#" data-mem="${v.member.id}">${esc(v.member.phone_display)}</a></td><td>${fd(v.expires_at)}</td><td>${v.used ? `${fdt(v.used.at)} · 收据 ${esc(v.used.receipt_no)}` : '—'}</td></tr>`).join('')}</table></div></div>` : ''}
      ${!r.members.length && !r.transactions.length && !r.vouchers.length ? '<div class="mute">没有找到结果</div>' : ''}</div>`;
    $('#sx').onclick = () => { box.classList.add('hidden'); $('#gs').value = ''; };
  });
}
document.addEventListener('click', (e) => {
  const m = e.target.closest('[data-mem]'); if (m) { e.preventDefault(); memberDetail(+m.dataset.mem); }
  const c = e.target.closest('[data-corr]'); if (c) correct(+c.dataset.corr);
});

/* ---------- 表格片段 ---------- */
const memTable = (ms) => `<div class="tbl"><table><tr><th>电话</th><th>姓名</th><th>积分</th><th>优惠消息</th><th>加入时间</th>${ms[0] && ms[0].vouchers !== undefined ? '<th>可用券</th>' : ''}</tr>${ms.map((m) => `<tr><td><a href="#" data-mem="${m.id}">${esc(m.phone_display)}</a></td><td>${esc(m.name || '—')}</td><td><b>${m.points}</b></td><td>${m.marketing_opt_in ? '<span class="badge ok">同意</span>' : '<span class="badge gray">未同意</span>'}</td><td>${fdt(m.created_at)}</td>${m.vouchers !== undefined ? `<td>${m.vouchers}</td>` : ''}</tr>`).join('')}</table></div>`;
const txnTable = (ts) => `<div class="tbl"><table><tr><th>日期时间</th><th>门店 / 柜台</th><th>会员</th><th>收据号码</th><th>鞋款实付</th><th>本次积分</th><th>使用的券</th><th>经手员工</th><th></th></tr>${ts.map((t) => `<tr><td>${fdt(t.created_at)}</td><td>${esc(t.store)}<div class="mute small">${esc(t.counter || '')}</div></td><td><a href="#" data-mem="${t.member_id}">${esc(t.phone_display)}</a></td>
  <td><b>${esc(t.receipt_no)}</b>${t.corrected ? ' <span class="badge warn">已更正</span>' : ''}</td><td>${rm(t.amount_cents, true)}</td><td>+${t.points_earned}<div class="mute small">${t.points_before}→${t.points_after}</div></td>
  <td>${t.voucher_code ? `${rm(t.voucher_face_cents)}<div class="mute small">${esc(t.voucher_code)}</div>` : '—'}</td><td>${esc(t.staff || '—')}</td><td><button class="btn ghost sm" data-corr="${t.id}">更正</button></td></tr>
  ${t.corrections.length ? `<tr><td colspan="9" class="small" style="background:var(--warn-bg)">${t.corrections.map((c) => `${fdt(c.at)} ${esc(c.by || '')} 更正：收据 ${esc(c.before.receipt_no)} → ${esc(c.after.receipt_no)}，金额 ${rm(c.before.amount_cents, true)} → ${rm(c.after.amount_cents, true)}，积分 ${c.before.points_earned} → ${c.after.points_earned}（调整 ${c.points_delta > 0 ? '+' : ''}${c.points_delta}）· 原因：${esc(c.reason)}`).join('<br>')}</td></tr>` : ''}`).join('')}</table></div>`;

async function memberDetail(id) {
  await guard(async () => {
    const r = await api('/api/admin/members/' + id), m = r.member;
    const mo = modal(`<div class="row" style="justify-content:space-between"><h2>${esc(m.phone_display)} ${m.name ? '· ' + esc(m.name) : ''}</h2><button class="btn ghost sm" id="mx">关闭</button></div>
      <div class="row"><span style="font-size:34px;font-weight:800;color:var(--wine)">${m.points}</span><span class="mute">分</span> ${m.marketing_opt_in ? '<span class="badge ok">同意优惠消息</span>' : '<span class="badge gray">未同意优惠消息</span>'}<span class="mute small">加入 ${fdt(m.created_at)}</span></div>
      <h3 style="margin:16px 0 6px">优惠券</h3>${r.vouchers.length ? `<div class="tbl"><table><tr><th>券号</th><th>面额</th><th>来源</th><th>状态</th><th>有效期至</th><th>使用记录</th><th></th></tr>${r.vouchers.map((v) => `<tr><td>${esc(v.code)}</td><td>${rm(v.face_cents)}</td><td>${esc(v.title)}</td><td>${statusBadge(v.status)}</td><td>${fd(v.expires_at)}</td><td>${v.used ? `${fdt(v.used.at)} · ${esc(v.used.receipt_no)}` : '—'}</td><td>${v.status === 'locked' ? `<button class="btn danger sm" data-rel="${v.id}">释放锁定</button>` : ''}</td></tr>`).join('')}</table></div>` : '<div class="mute">无</div>'}
      <h3 style="margin:16px 0 6px">消费交易</h3>${r.transactions.length ? txnTable(r.transactions) : '<div class="mute">无</div>'}
      <h3 style="margin:16px 0 6px">积分流水</h3><div class="tbl"><table><tr><th>时间</th><th>说明</th><th>变动</th><th>余额</th></tr>${r.ledger.map((l) => `<tr><td>${fdt(l.created_at)}</td><td>${esc(l.note)}</td><td>${l.delta > 0 ? '+' : ''}${l.delta}</td><td>${l.balance_after}</td></tr>`).join('')}</table></div>`, { wide: true });
    $('#mx', mo.el).onclick = mo.close;
    $$('[data-rel]', mo.el).forEach((b) => b.onclick = async () => { if (!confirm('确定释放此券的锁定？（只在确认 IRS 尚未扣款时使用）')) return; await guard(() => api(`/api/admin/vouchers/${b.dataset.rel}/release`, { method: 'POST' })); mo.close(); memberDetail(id); });
  });
}
function correct(id) {
  const row = $$('[data-corr]').find((b) => +b.dataset.corr === id); if (!row) return;
  api('/api/admin/search?q=').catch(() => {});
  const tr = row.closest('tr').children; const rno = tr[3].querySelector('b').textContent, amt = tr[4].textContent.replace(/[^\d.]/g, '');
  const mo = modal(`<h2>更正交易</h2><div class="mute small">更正后，积分按差额自动调整；更正前后的资料、原因、操作人和时间都会保留。</div>
    <label for="cr">IRS 收据号码</label><input id="cr" value="${esc(rno)}"><label for="ca">鞋款实付金额（RM）</label><input id="ca" inputmode="decimal" value="${esc(amt)}">
    <label for="cw">更正原因（必填）</label><input id="cw" placeholder="例如：收据号码输错 / 金额输错"><div id="cmsg" class="alert bad hidden" style="margin-top:10px"></div>
    <div class="row" style="margin-top:14px"><button class="btn" id="cok">确认更正</button><button class="btn ghost" id="cx">取消</button></div>`);
  $('#cx', mo.el).onclick = mo.close;
  const go = async (short) => {
    try { await api(`/api/admin/transactions/${id}/correct`, { method: 'POST', body: { receipt_no: $('#cr', mo.el).value, amount: $('#ca', mo.el).value, reason: $('#cw', mo.el).value, allow_shortfall: short } }); mo.close(); toast('已更正', 'ok'); go2(); }
    catch (e) { const m = $('#cmsg', mo.el); m.textContent = e.message; m.classList.remove('hidden'); if (e.code === 'SHORTFALL') { m.insertAdjacentHTML('beforeend', '<div style="margin-top:8px"><button class="btn danger sm" id="cforce">仍要更正（积分扣到 0）</button></div>'); $('#cforce', mo.el).onclick = () => go(true); } }
  };
  const go2 = () => { go_(); };
  $('#cok', mo.el).onclick = () => go(false);
}
const go_ = () => { if (tab === 'txns') V.txns(); else if ($('#gs').value.trim()) doSearch($('#gs').value.trim()); };

/* ---------- 各分页 ---------- */
const V = {};
V.home = async () => guard(async () => {
  const [o, s] = await Promise.all([api('/api/admin/overview'), api('/api/admin/settings')]);
  view.innerHTML = `<div class="stats"><div class="stat"><div class="mute small">会员总数</div><div class="v">${o.members}</div><div class="small mute">今日新增 ${o.members_today}</div></div>
    <div class="stat"><div class="mute small">今日入分笔数</div><div class="v">${o.txn_today.n}</div><div class="small mute">鞋款实付 ${rm(o.txn_today.a, true)}</div></div>
    <div class="stat"><div class="mute small">今日发出积分</div><div class="v">${o.txn_today.p}</div></div>
    <div class="stat"><div class="mute small">未使用的电子券</div><div class="v">${o.vouchers_active}</div><div class="small mute">今日已用 ${o.vouchers_used_today}</div></div>
    <div class="stat"><div class="mute small">等候中的顾客</div><div class="v">${o.waiting}</div></div></div>
    <div class="grid2" style="margin-top:16px"><div class="card stack"><b>服务连接状态</b>
      <div class="row">WhatsApp 发信 ${pbadge(s.wa.connected)} <span class="small mute">${esc(s.wa.label)}</span></div>
      <div class="row">手机验证 ${pbadge(s.otp.mode === 'whatsapp')} <span class="small mute">${esc(s.otp.label)}</span></div>
      <div class="row">待发 / 失败通知 <b>${o.pending_notifs}</b> ${o.pending_notifs ? '<button class="btn sm" id="rs">全部重发</button>' : ''}</div>
      <a href="/print/qr" target="_blank" class="btn ghost sm">🖨 打印柜台二维码</a></div>
    <div class="card stack"><b>正在使用中的优惠券（已锁定）</b>${o.locks.length ? o.locks.map((l) => `<div class="row"><span>${rm(l.face_cents)} · ${esc(l.code)} · ${esc(l.counter || '')} · ${fdt(l.locked_at)}</span><button class="btn danger sm" data-rel="${l.id}">释放</button></div>`).join('') : '<span class="mute">没有</span>'}</div></div>`;
  const rs = $('#rs'); if (rs) rs.onclick = () => guard(async () => { rs.disabled = true; const r = await api('/api/admin/notifications/resend-pending', { method: 'POST' }); toast(`已处理 ${r.count} 条通知`, 'ok'); V.home(); });
  $$('[data-rel]', view).forEach((b) => b.onclick = () => guard(async () => { if (!confirm('确定释放此券的锁定？（只在确认 IRS 尚未扣款时使用）')) return; await api(`/api/admin/vouchers/${b.dataset.rel}/release`, { method: 'POST' }); V.home(); }));
});
V.members = () => guard(async () => {
  view.innerHTML = `<div class="row"><input id="mq" placeholder="按电话或姓名筛选" style="max-width:320px"><span class="mute small" id="mt"></span></div><div id="ml" style="margin-top:12px"></div>`;
  const load = async () => { const r = await api('/api/admin/members?q=' + encodeURIComponent($('#mq').value)); $('#mt').textContent = `共 ${r.total} 位会员`; $('#ml').innerHTML = `<div class="card">${r.members.length ? memTable(r.members) : '<div class="mute">没有会员</div>'}</div>`; };
  let t; $('#mq').oninput = () => { clearTimeout(t); t = setTimeout(() => guard(load), 250); }; await load();
});
V.txns = () => guard(async () => {
  view.innerHTML = `<div class="row"><input id="tq" placeholder="按 IRS 收据号码筛选" style="max-width:320px"></div><div id="tl" style="margin-top:12px"></div>`;
  const load = async () => { const r = await api('/api/admin/transactions?q=' + encodeURIComponent($('#tq').value)); $('#tl').innerHTML = `<div class="card">${r.transactions.length ? txnTable(r.transactions) : '<div class="mute">没有交易</div>'}</div>`; };
  let t; $('#tq').oninput = () => { clearTimeout(t); t = setTimeout(() => guard(load), 250); }; await load();
});
V.camps = () => guard(async () => {
  const r = await api('/api/admin/campaigns');
  view.innerHTML = `<div class="row" style="justify-content:space-between;margin-bottom:10px"><b>优惠券活动</b><button class="btn" id="rs">重发所有失败 / 待发通知</button></div><div class="card">${r.campaigns.length ? `<div class="tbl"><table><tr><th>活动</th><th>面额</th><th>最低消费</th><th>发出</th><th>已使用</th><th>WhatsApp 通知</th><th>发券时间</th><th></th></tr>${r.campaigns.map((c) => `<tr><td><b>${esc(c.name)}</b></td><td>${rm(c.face_cents)}</td><td>${c.min_spend_cents ? rm(c.min_spend_cents) : '无'}</td><td>${c.vouchers}<div class="small mute">电子券已存入会员账户</div></td><td>${c.used}</td>
    <td>${Object.entries(c.notif).map(([k, n]) => `${notifBadge(k)} ${n}`).join('<br>') || '—'}</td><td>${fdt(c.created_at)}</td><td><button class="btn ghost sm" data-camp="${c.id}">查看名单</button></td></tr>`).join('')}</table></div>` : '<div class="mute">还没有发过活动券。点右上角「发优惠券给会员」。</div>'}</div>`;
  $('#rs').onclick = () => guard(async () => { const x = await api('/api/admin/notifications/resend-pending', { method: 'POST' }); toast(`已处理 ${x.count} 条通知`, 'ok'); V.camps(); });
  $$('[data-camp]', view).forEach((b) => b.onclick = () => campDetail(+b.dataset.camp, b.closest('tr').children[0].textContent));
});
async function campDetail(id, name) {
  await guard(async () => {
    const r = await api('/api/admin/campaigns/' + id);
    const mo = modal(`<div class="row" style="justify-content:space-between"><h2>${esc(name)} · 收券名单</h2><button class="btn ghost sm" id="cx">关闭</button></div><div class="mute small">左边是电子券是否已存入会员账户，右边是 WhatsApp 通知状态，两者分开显示。</div>
      <div class="tbl" style="margin-top:8px"><table><tr><th>会员</th><th>券号</th><th>电子券</th><th>WhatsApp 通知</th><th></th></tr>${r.recipients.map((x) => `<tr><td>${esc(x.phone_display)}<div class="small mute">${esc(x.name || '')}</div></td><td>${esc(x.code)}</td><td><span class="badge ok">已存入账户</span> ${statusBadge(x.voucher_status)}</td>
      <td>${notifBadge(x.nstatus)}${x.error ? `<div class="small" style="color:var(--bad)">${esc(x.error)}</div>` : ''}${x.sent_at ? `<div class="small mute">${fdt(x.sent_at)}</div>` : ''}</td><td>${x.nstatus && x.nstatus !== 'no_consent' ? `<button class="btn ghost sm" data-re="${x.nid}">重发通知</button>` : ''}</td></tr>`).join('')}</table></div>`, { wide: true });
    $('#cx', mo.el).onclick = mo.close;
    $$('[data-re]', mo.el).forEach((b) => b.onclick = async () => { b.disabled = true; await guard(async () => { const n = await api(`/api/admin/notifications/${b.dataset.re}/resend`, { method: 'POST' }); toast(n.status === 'sent' ? '通知已发送' : (n.status === 'not_connected' ? 'WhatsApp 待连接，尚未发送' : '发送失败：' + (n.error || '')), n.status === 'sent' ? 'ok' : 'bad'); }); mo.close(); campDetail(id, name); });
  });
}
V.rules = () => guard(async () => {
  const r = await api('/api/admin/tiers');
  view.innerHTML = `<div class="card stack"><b>积分兑换档位</b><div class="mute small">每消费 RM1 鞋款实付金额积 1 分，不足 RM1 舍去。修改档位只影响以后的兑换，已领取的券和历史交易保留当时的金额。</div>
    <div class="tbl"><table><tr><th>所需积分</th><th>电子券面额（RM）</th><th>状态</th><th></th></tr>${r.tiers.map((t) => `<tr><td><b>${t.points}</b></td><td><input style="width:110px" data-tv="${t.id}" value="${t.value_cents / 100}"></td><td>${t.active ? '<span class="badge ok">开放</span>' : '<span class="badge gray">停用</span>'}</td><td><button class="btn sm ghost" data-ts="${t.id}">保存面额</button> <button class="btn sm ghost" data-ta="${t.id}" data-on="${t.active ? 0 : 1}">${t.active ? '停用' : '启用'}</button></td></tr>`).join('')}</table></div>
    <div class="row"><input id="np" placeholder="新档位积分" style="width:140px" inputmode="numeric"><input id="nv" placeholder="面额 RM" style="width:140px" inputmode="decimal"><button class="btn" id="nadd">新增档位</button></div></div>
    <div class="card stack" style="margin-top:14px"><b>积分券有效期</b><div class="row"><span>顾客领取后</span><input id="vd" style="width:90px" value="${r.voucher_days}" inputmode="numeric"><span>天内有效</span><button class="btn" id="vds">保存</button></div></div>`;
  $$('[data-ts]').forEach((b) => b.onclick = () => guard(async () => { await api('/api/admin/tiers/' + b.dataset.ts, { method: 'PUT', body: { value: $(`[data-tv="${b.dataset.ts}"]`).value } }); toast('已保存', 'ok'); }));
  $$('[data-ta]').forEach((b) => b.onclick = () => guard(async () => { await api('/api/admin/tiers/' + b.dataset.ta, { method: 'PUT', body: { active: b.dataset.on === '1' } }); V.rules(); }));
  $('#nadd').onclick = () => guard(async () => { await api('/api/admin/tiers', { method: 'POST', body: { points: $('#np').value, value: $('#nv').value } }); V.rules(); });
  $('#vds').onclick = () => guard(async () => { await api('/api/admin/settings', { method: 'PUT', body: { points_voucher_days: $('#vd').value } }); toast('已保存', 'ok'); });
});
V.staff = () => guard(async () => {
  const [u, s] = await Promise.all([api('/api/admin/users'), api('/api/admin/stores')]);
  view.innerHTML = `<div class="card stack"><b>员工账号</b><div class="tbl"><table><tr><th>账号</th><th>姓名</th><th>角色</th><th>门店</th><th>状态</th><th></th></tr>${u.users.map((x) => `<tr><td>${esc(x.username)}</td><td>${esc(x.display_name || '')}</td><td>${x.role === 'owner' ? '老板' : '员工'}</td><td>${esc(x.store || '全部')}</td><td>${x.active ? '<span class="badge ok">启用</span>' : '<span class="badge gray">停用</span>'}</td>
    <td>${x.role === 'staff' ? `<button class="btn ghost sm" data-pw="${x.id}">重设密码</button> <button class="btn ghost sm" data-ua="${x.id}" data-on="${x.active ? 0 : 1}">${x.active ? '停用' : '启用'}</button>` : `<button class="btn ghost sm" data-pw="${x.id}">改密码</button>`}</td></tr>`).join('')}</table></div>
    <div class="row"><input id="su" placeholder="新员工账号（英文）" style="width:170px"><input id="sn" placeholder="姓名" style="width:130px"><input id="sp" type="password" placeholder="密码（至少 8 位）" style="width:170px"><select id="ss" style="width:auto">${s.stores.map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join('')}</select><button class="btn" id="sadd">新增员工</button></div></div>
    <div class="card stack" style="margin-top:14px"><div class="row" style="justify-content:space-between"><b>门店与柜台二维码</b><a class="btn ghost sm" href="/print/qr" target="_blank">🖨 打印全部柜台二维码</a></div>
    <div class="mute small">二维码网址：${esc(s.base_url)}/c/…　每个柜台的二维码是固定的，印出后可长期使用。</div>
    ${s.stores.map((x) => `<div class="card" style="box-shadow:none"><div class="row"><b class="grow">${esc(x.name)} ${x.active ? '' : '<span class="badge gray">停用</span>'}</b><button class="btn ghost sm" data-sa="${x.id}" data-on="${x.active ? 0 : 1}">${x.active ? '停用门店' : '启用门店'}</button></div>
    ${x.counters.map((c) => `<div class="row" style="margin-top:6px"><span class="grow">${esc(c.name)} ${c.active ? '' : '<span class="badge gray">停用</span>'}<span class="mute small"> · ${esc(c.qr_url)}</span></span><a class="btn ghost sm" target="_blank" href="/print/qr?counter=${c.id}">打印二维码</a><button class="btn ghost sm" data-ca="${c.id}" data-on="${c.active ? 0 : 1}">${c.active ? '停用' : '启用'}</button></div>`).join('')}
    <div class="row" style="margin-top:8px"><input data-cn="${x.id}" placeholder="新柜台名称，例如 柜台 2" style="max-width:240px"><button class="btn sm" data-cadd="${x.id}">新增柜台</button></div></div>`).join('')}
    <div class="row"><input id="sname" placeholder="新门店名称" style="max-width:300px"><button class="btn" id="stadd">新增门店</button></div></div>`;
  $('#sadd').onclick = () => guard(async () => { await api('/api/admin/users', { method: 'POST', body: { username: $('#su').value, display_name: $('#sn').value, password: $('#sp').value, store_id: $('#ss').value } }); toast('已新增员工', 'ok'); V.staff(); });
  $$('[data-pw]').forEach((b) => b.onclick = () => guard(async () => { const p = prompt('请输入新密码（至少 8 位）'); if (!p) return; await api('/api/admin/users/' + b.dataset.pw, { method: 'PUT', body: { password: p } }); toast('密码已更新，该账号需重新登录', 'ok'); }));
  $$('[data-ua]').forEach((b) => b.onclick = () => guard(async () => { await api('/api/admin/users/' + b.dataset.ua, { method: 'PUT', body: { active: b.dataset.on === '1' } }); V.staff(); }));
  $$('[data-sa]').forEach((b) => b.onclick = () => guard(async () => { await api('/api/admin/stores/' + b.dataset.sa, { method: 'PUT', body: { active: b.dataset.on === '1' } }); V.staff(); }));
  $$('[data-ca]').forEach((b) => b.onclick = () => guard(async () => { await api('/api/admin/counters/' + b.dataset.ca, { method: 'PUT', body: { active: b.dataset.on === '1' } }); V.staff(); }));
  $$('[data-cadd]').forEach((b) => b.onclick = () => guard(async () => { await api('/api/admin/counters', { method: 'POST', body: { store_id: b.dataset.cadd, name: $(`[data-cn="${b.dataset.cadd}"]`).value } }); V.staff(); }));
  $('#stadd').onclick = () => guard(async () => { await api('/api/admin/stores', { method: 'POST', body: { name: $('#sname').value } }); V.staff(); });
});
V.settings = () => guard(async () => {
  const s = await api('/api/admin/settings');
  view.innerHTML = `<div class="card stack"><b>新会员通知（WhatsApp）</b><div class="mute small">每位新会员首次注册成功时，系统会发一条 WhatsApp 到下面的老板号码。此号码只有老板能看到，和系统「发信号码」是分开设置的。</div>
    <div class="row"><input id="op" style="max-width:260px" value="${esc(s.owner_notify_display)}" inputmode="tel"><button class="btn" id="ops">保存老板接收号码</button></div></div>
    <div class="card stack" style="margin-top:14px"><b>资料备份</b><div class="mute small">下载整个会员资料库的备份文件（建议每周下载一次，存放在安全的地方）。</div><div><a class="btn ghost" href="/api/admin/backup" download>⬇ 下载资料库备份</a></div></div>
    <div class="grid2" style="margin-top:14px"><div class="card stack"><b>WhatsApp 商家发信号码</b><div>${pbadge(s.wa.connected)} <span class="small mute">${esc(s.wa.label)}</span></div>${s.wa.mode === 'none' ? '<div class="alert warn small">尚未连接。会员照常注册，通知会记录为「待连接」，连接后可在「总览」按「全部重发」补发。连接步骤见《部署与上线手册》第 5 节。</div>' : ''}${s.wa.mode === 'mock' ? '<div class="alert warn small">目前是测试模式：只写入测试记录，不会真的发出 WhatsApp。</div>' : ''}</div>
    <div class="card stack"><b>手机验证服务</b><div>${pbadge(s.otp.mode === 'whatsapp')} <span class="small mute">${esc(s.otp.label)}</span></div>${s.otp.mode !== 'whatsapp' ? '<div class="alert warn small">尚未连接。顾客仍可扫码签到，但暂时无法验证手机号码来查看积分和优惠券。连接步骤见《部署与上线手册》第 6 节。</div>' : ''}</div></div>`;
  $('#ops').onclick = () => guard(async () => { await api('/api/admin/settings', { method: 'PUT', body: { owner_notify_phone: $('#op').value } }); toast('已保存。以后的新会员通知会发到新号码', 'ok'); V.settings(); });
});

/* ---------- 发优惠券给会员 ---------- */
$('#newc').onclick = () => openCampaign();
function openCampaign() {
  const uuidv = uuid(); let picked = new Set(), step = 1, preview = null, done = null;
  const today = new Date(Date.now() + 8 * 3600e3 + 30 * 864e5).toISOString().slice(0, 10);
  const mo = modal('', { wide: true });
  const form = { name: '', face: '', min: '', applies: 'shoes', vt: 'days', days: '30', until: today, aud: 'all', phone: '' };
  const body = () => {
    if (done) return `<div class="center stack"><div style="font-size:44px">${done.created ? '✅' : 'ℹ️'}</div><h2>${done.created ? '发券完成' : '没有新增发券'}</h2>
      <div class="card" style="text-align:left"><div>电子券已存入会员账户：<b>${done.created}</b> 张${done.existed ? `（<b>${done.existed}</b> 位会员已有此活动的券，没有重复发放）` : ''}</div><div>WhatsApp 通知：已排队发送 <b>${done.whatsapp_queued}</b> 位；未同意接收优惠消息、不发送 <b>${done.no_consent}</b> 位</div>
      <div class="small mute" style="margin-top:6px">发送结果请在「活动券与通知」查看；失败的可单独按「重发通知」，券号不变。</div></div><button class="btn big" id="cdone">完成</button></div>`;
    if (step === 2) { const p = preview; return `<h2>确认发券</h2><div class="card stack" style="background:var(--blush);box-shadow:none"><div style="font-size:30px;font-weight:800;color:var(--wine)">${rm(p.face_cents)} <span style="font-size:18px">${esc(p.name)}</span></div><div>${esc(p.conditions)}</div><div>有效期至：<b>${fdt(p.expires_at).slice(0, 10)} 23:59</b>（马来西亚时间）</div></div>
      <div class="stats" style="margin-top:12px"><div class="stat"><div class="mute small">收券会员</div><div class="v">${p.recipients}</div><div class="small mute">人（各 1 张独立电子券）</div></div><div class="stat"><div class="mute small">会收到 WhatsApp 通知</div><div class="v">${p.whatsapp_recipients}</div><div class="small mute">人（已同意接收优惠消息）</div></div><div class="stat"><div class="mute small">不会收到通知</div><div class="v">${p.no_consent}</div><div class="small mute">人（未同意；券仍存入账户）</div></div></div>
      ${!p.whatsapp.connected ? '<div class="alert warn" style="margin-top:12px">WhatsApp 目前「待连接」：电子券会照常存入会员账户，通知会标记为待连接，连接后可补发。</div>' : p.whatsapp.mode === 'mock' ? '<div class="alert warn" style="margin-top:12px">测试模式：通知不会真的发出。</div>' : ''}
      <div class="mute small" style="margin-top:10px">这是店里送的活动券，不扣会员积分。同一活动重复按发送，同一位会员只会收到一张。</div><div id="cerr" class="alert bad hidden" style="margin-top:10px"></div>
      <div class="row" style="margin-top:14px"><button class="btn big grow" id="csend" style="flex:2">确认发券</button><button class="btn ghost" id="cback">返回修改</button></div>`; }
    return `<div class="row" style="justify-content:space-between"><h2>🎁 发优惠券给会员</h2><button class="btn ghost sm" id="cx">关闭</button></div>
      <div class="grid2"><div><label for="f-name">活动名称</label><input id="f-name" value="${esc(form.name)}" placeholder="例如：RM20 会员优惠券"></div><div><label for="f-face">券面额（RM）</label><input id="f-face" inputmode="decimal" value="${esc(form.face)}" placeholder="20"></div>
      <div><label for="f-min">最低消费（RM，0 或留空＝不限）</label><input id="f-min" inputmode="decimal" value="${esc(form.min)}" placeholder="120"></div><div><label for="f-app">适用商品</label><select id="f-app"><option value="shoes" ${form.applies === 'shoes' ? 'selected' : ''}>仅限鞋款（小配件不计入最低消费，也不能用券抵扣）</option><option value="all" ${form.applies === 'all' ? 'selected' : ''}>全部商品（含小配件）</option></select></div></div>
      <label>有效期</label><div class="row"><label class="chk" style="margin:0"><input type="radio" name="vt" value="days" ${form.vt === 'days' ? 'checked' : ''}> 从发券日起</label><input id="f-days" style="width:80px" value="${esc(form.days)}" inputmode="numeric"> 天
      <label class="chk" style="margin:0 0 0 14px"><input type="radio" name="vt" value="date" ${form.vt === 'date' ? 'checked' : ''}> 指定截止日期</label><input id="f-until" type="date" style="width:170px" value="${esc(form.until)}"></div>
      <label>发给谁</label><div class="row"><label class="chk" style="margin:0"><input type="radio" name="aud" value="all" ${form.aud === 'all' ? 'checked' : ''}> 全部会员</label><label class="chk" style="margin:0 0 0 14px"><input type="radio" name="aud" value="selected" ${form.aud === 'selected' ? 'checked' : ''}> 指定会员</label><label class="chk" style="margin:0 0 0 14px"><input type="radio" name="aud" value="phone" ${form.aud === 'phone' ? 'checked' : ''}> 单独一个电话号码</label></div>
      <div id="aud-x" style="margin-top:8px"></div><div id="cerr" class="alert bad hidden" style="margin-top:10px"></div><div class="row" style="margin-top:14px"><button class="btn big grow" id="cprev">预览并确认</button></div>`;
  };
  const show = () => {
    mo.el.innerHTML = body(); const err = (t) => { const e = $('#cerr', mo.el); if (e) { e.textContent = t; e.classList.remove('hidden'); } };
    const x = $('#cx', mo.el); if (x) x.onclick = mo.close; const d = $('#cdone', mo.el); if (d) d.onclick = () => { mo.close(); go(tab === 'camps' ? 'camps' : 'camps'); };
    const sv = () => { form.name = $('#f-name').value; form.face = $('#f-face').value; form.min = $('#f-min').value; form.applies = $('#f-app').value; form.vt = $('input[name=vt]:checked', mo.el).value; form.days = $('#f-days').value; form.until = $('#f-until').value; form.aud = $('input[name=aud]:checked', mo.el).value; const p = $('#f-phone'); if (p) form.phone = p.value; };
    if (step === 1 && !done) {
      const ax = $('#aud-x', mo.el);
      const drawAud = async () => {
        if (form.aud === 'phone') ax.innerHTML = `<input id="f-phone" inputmode="tel" placeholder="会员手机号码，例如 012-345 6789" value="${esc(form.phone)}" style="max-width:300px">`;
        else if (form.aud === 'selected') {
          ax.innerHTML = '<input id="f-sq" placeholder="搜索会员电话 / 姓名" style="max-width:300px"><div id="f-sl" class="tbl" style="max-height:220px;margin-top:8px"></div><div class="small mute" id="f-sc"></div>';
          const load = async () => { const r = await api('/api/admin/members?q=' + encodeURIComponent($('#f-sq').value)); $('#f-sl').innerHTML = `<table>${r.members.map((m) => `<tr><td style="width:30px"><input type="checkbox" data-pm="${m.id}" ${picked.has(m.id) ? 'checked' : ''}></td><td>${esc(m.phone_display)}</td><td>${esc(m.name || '')}</td><td>${m.points} 分</td></tr>`).join('')}</table>`; $$('[data-pm]', ax).forEach((c) => c.onchange = () => { c.checked ? picked.add(+c.dataset.pm) : picked.delete(+c.dataset.pm); $('#f-sc').textContent = `已选 ${picked.size} 位`; }); $('#f-sc').textContent = `已选 ${picked.size} 位`; };
          let t; $('#f-sq').oninput = () => { clearTimeout(t); t = setTimeout(() => guard(load), 250); }; await guard(load);
        } else ax.innerHTML = '<div class="mute small">所有已注册的会员各收一张。</div>';
      };
      $$('input[name=aud]', mo.el).forEach((r) => r.onchange = () => { sv(); drawAud(); }); drawAud();
      $('#cprev', mo.el).onclick = async () => {
        sv();
        try { preview = await api('/api/admin/campaigns/preview', { method: 'POST', body: payload() }); step = 2; show(); } catch (e) { err(e.message); }
      };
    }
    if (step === 2 && !done) {
      $('#cback', mo.el).onclick = () => { step = 1; show(); };
      $('#csend', mo.el).onclick = async (ev) => {
        const b = ev.target; b.disabled = true; b.innerHTML = '<span class="spin"></span> 发送中…';
        try { done = await api('/api/admin/campaigns/send', { method: 'POST', body: { ...payload(), campaign_uuid: uuidv } }); show(); }
        catch (e) { err(e.message); b.disabled = false; b.textContent = '确认发券'; }
      };
    }
  };
  const payload = () => ({ name: form.name, face: form.face, min_spend: form.min, applies_to: form.applies, validity_type: form.vt, valid_days: form.days, valid_until: form.until, audience: form.aud === 'all' ? { type: 'all' } : form.aud === 'phone' ? { type: 'phone', phone: form.phone } : { type: 'selected', ids: [...picked] } });
  show();
}

'use strict';
// WhatsApp 发送适配层。
//  - WA_PROVIDER=cloud  : Meta WhatsApp Cloud API（真实发送，需要 WA_TOKEN / WA_PHONE_NUMBER_ID / 模板）
//  - WA_PROVIDER=mock   : 仅用于测试，写入 outbox 表，不会真的发送
//  - 其他/未设置        : 待连接
const { get, run, getSetting, setSetting } = require('./db');

const T = {
  new_member: process.env.WA_TEMPLATE_NEW_MEMBER || 'jj_new_member',
  voucher: process.env.WA_TEMPLATE_VOUCHER || 'jj_voucher',
  otp: process.env.WA_TEMPLATE_OTP || 'jj_otp',
};
const LANG = process.env.WA_LANG || 'zh_CN';
const provider = (process.env.WA_PROVIDER || '').toLowerCase();

function status() {
  if (provider === 'mock') return { connected: true, mode: 'mock', label: '测试模式（模拟发送，不会真的发出）' };
  if (provider === 'cloud' && process.env.WA_TOKEN && process.env.WA_PHONE_NUMBER_ID)
    return { connected: true, mode: 'cloud', label: 'WhatsApp 已连接' };
  return { connected: false, mode: 'none', label: '待连接' };
}
function otpStatus() {
  const s = status();
  if (s.mode === 'cloud' && process.env.WA_TEMPLATE_OTP_ENABLED !== '0' && process.env.WA_TEMPLATE_OTP)
    return { connected: true, mode: 'whatsapp', label: '手机验证：WhatsApp 验证码已连接' };
  if (process.env.ALLOW_DEV_OTP === '1') return { connected: false, mode: 'dev', label: '待连接（目前为测试验证码，页面直接显示，仅限测试）' };
  return { connected: false, mode: 'none', label: '待连接（顾客暂时无法验证手机号码）' };
}
const clean = (s) => String(s).replace(/[\r\n\t]+/g, ' ').replace(/ {5,}/g, '    ').trim().slice(0, 1000);

async function send({ to, template, params, otp }) {
  const s = status();
  const toDigits = String(to).replace(/\D/g, '');
  const ps = params.map(clean);
  if (!s.connected) { const e = new Error('WhatsApp 待连接'); e.code = 'NOT_CONNECTED'; throw e; }
  if (s.mode === 'mock') {
    const fail = getSetting('mock_fail', '0') === '1';
    run('INSERT INTO outbox(to_phone,template,params,ok,created_at) VALUES(?,?,?,?,?)', to, template, JSON.stringify(ps), fail ? 0 : 1, Date.now());
    if (fail) throw new Error('模拟发送失败');
    return { id: 'mock-' + Date.now() };
  }
  const components = [{ type: 'body', parameters: ps.map((t) => ({ type: 'text', text: t })) }];
  if (otp) components.push({ type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: ps[0] }] });
  const r = await fetch(`https://graph.facebook.com/${process.env.WA_API_VERSION || 'v21.0'}/${process.env.WA_PHONE_NUMBER_ID}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.WA_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', to: toDigits, type: 'template', template: { name: template, language: { code: LANG }, components } }),
    signal: AbortSignal.timeout(15000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j.error && (j.error.message || j.error.error_user_msg)) || `HTTP ${r.status}`);
  return { id: j.messages && j.messages[0] && j.messages[0].id };
}

module.exports = { send, status, otpStatus, T, setSetting, getSetting };

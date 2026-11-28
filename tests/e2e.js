'use strict';
// 浏览器端到端：真实 Chromium，一个"柜台电脑" + 一个"顾客手机" + 一个"老板电脑"，验证 ①–⑤。
const { chromium, devices } = require('playwright');
const { spawn } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const SHOTS = path.join(__dirname, 'screens'); fs.mkdirSync(SHOTS, { recursive: true });
const PORT = 3203, BASE = `http://localhost:${PORT}`;
const log = []; const R = (name, okk, detail = '') => { log.push([okk, name, detail]); console.log(`${okk ? '✅' : '❌'} ${name}${detail ? '  — ' + detail : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function jpost(url, body, cookie) { const r = await fetch(BASE + url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body || {}) }); const j = await r.json().catch(() => ({})); return { j, cookie: (r.headers.getSetCookie()[0] || '').split(';')[0], s: r.status }; }

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jj-e2e-'));
  const srv = spawn('node', ['--disable-warning=ExperimentalWarning', path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT, DATA_DIR: dir, OWNER_USERNAME: 'boss', OWNER_PASSWORD: 'bosspass123', WA_PROVIDER: 'mock', ALLOW_DEV_OTP: '1' }, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) { try { await fetch(BASE + '/healthz'); break; } catch { await sleep(100); } }
  const ow = await jpost('/api/login', { username: 'boss', password: 'bosspass123' }); const ock = ow.cookie;
  await jpost('/api/admin/users', { username: 'amy', display_name: 'Amy', password: 'amypass123', store_id: 1 }, ock);
  const ctr = (await (await fetch(BASE + '/api/counters', { headers: { Cookie: ock } })).json()).counters[0];
  const outbox = async () => (await (await fetch(BASE + '/api/_test/outbox', { headers: { Cookie: ock } })).json()).outbox;

  const browser = await chromium.launch();
  const desk = await browser.newContext({ viewport: { width: 1280, height: 820 } });
  const mob = await browser.newContext({ ...devices['iPhone 13'] });
  const boss = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const A = await desk.newPage(); A.on('dialog', (d) => d.accept()); const M = await mob.newPage(), B = await boss.newPage();
  const errs = []; for (const [n, p] of [['柜台', A], ['手机', M], ['老板', B]]) p.on('pageerror', (e) => errs.push(`${n}: ${e.message}`));

  try {
    // 柜台电脑登录并保持打开
    await A.goto(`${BASE}/counter?c=${ctr.token}`);
    await A.fill('#lu', 'amy'); await A.fill('#lp', 'amypass123'); await A.click('#lf button');
    await A.waitForSelector('text=等待顾客扫码');
    await A.waitForFunction(() => document.querySelector('#dott') && document.querySelector('#dott').textContent.includes('已连线'));
    R('柜台电脑登录，实时连线', true);

    /* ① 新顾客扫码注册 */
    await M.goto(`${BASE}/c/${ctr.token}`);
    await M.fill('#ph', '012-345 6789'); await M.fill('#nm', '小美'); await M.check('#mk');
    const t0 = Date.now(); await M.click('#ci-btn');
    await M.waitForSelector('text=已通知柜台');
    await A.waitForSelector('#cust .ph');
    const dt = Date.now() - t0;
    const phTxt = await A.textContent('#cust .ph'), ask = await A.textContent('.ask');
    const txt = await A.textContent('#cust');
    R('① 新顾客扫码后，柜台电脑自动弹出会员资料和金额输入框', phTxt.includes('+60 12-345 6789') && ask.includes('这位顾客今天消费了多少钱？') && txt.includes('小美') && txt.includes('现有积分') && !!(await A.$('#rcpt')) && !!(await A.$('#amt')), `手机按下签到 → 柜台弹出 ${dt} ms；${phTxt}；${ask}`);
    await sleep(800); await A.screenshot({ path: path.join(SHOTS, '1-counter-popup.png') }); await sleep(800); await M.screenshot({ path: path.join(SHOTS, '1-phone-checkin.png') });
    await sleep(500); let ob = await outbox();
    R('① 老板收到 1 条新会员 WhatsApp（模拟发送，真实发送待连接）', ob.length === 1 && ob[0].to_phone === '+60102676586', JSON.stringify(JSON.parse(ob[0].params)));

    // 顾客验证手机（测试模式验证码）
    await M.click('#vsend'); await M.waitForSelector('#devcode b'); const code = await M.textContent('#devcode b');
    await M.fill('#vcode', code); await M.click('#vgo'); await M.waitForSelector('#pts');
    R('顾客手机验证后看到积分页', (await M.textContent('#pts')) === '0');

    /* ② 同一顾客再扫码；刷新后等候名单还在；保留已填内容 */
    await A.fill('#rcpt', 'ZZ-0001'); await A.fill('#amt', '88');
    const M2 = await mob.newPage(); await M2.goto(`${BASE}/c/${ctr.token}`);
    await M2.fill('#ph', '0123456789'); await M2.click('#ci-btn'); await M2.waitForSelector('text=已通知柜台');
    const pos = await M2.textContent('#main');
    // 第二位新顾客
    const mob2 = await browser.newContext({ ...devices['Pixel 7'] }); const P2 = await mob2.newPage();
    await P2.goto(`${BASE}/c/${ctr.token}`); await P2.fill('#ph', '+60 19-888 1111'); await P2.click('#ci-btn'); await P2.waitForSelector('text=已通知柜台');
    await A.waitForFunction(() => document.querySelectorAll('.q-item').length === 2);
    R('② 同一顾客再次扫码：沿用原账户、不重复排队；第二位顾客排第 2', (await A.$$('.q-item')).length === 2 && /第\s*2\s*位/.test(await P2.textContent('#main')), '等候名单 2 人');
    R('② 员工填写第一位的收据时，第二位扫码不会清掉已填内容', (await A.inputValue('#rcpt')) === 'ZZ-0001' && (await A.inputValue('#amt')) === '88');
    await sleep(900); // 草稿同步到服务器
    await A.reload(); await A.waitForSelector('#cust .ph');
    R('② 柜台刷新后，等候名单和已填内容仍在', (await A.$$('.q-item')).length === 2 && (await A.inputValue('#rcpt')) === 'ZZ-0001' && (await A.inputValue('#amt')) === '88' && (await A.textContent('#cust .ph')).includes('12-345 6789'));
    ob = await outbox();
    R('② 老会员再次扫码，老板没有再收到新会员通知（共 2 条＝2 位新会员）', ob.length === 2, `outbox=${ob.length}`);
    await sleep(800); await A.screenshot({ path: path.join(SHOTS, '2-queue-after-reload.png') });
    // 取消第二位以便继续
    await A.click('.q-item:nth-child(2)'); await A.waitForFunction(() => document.querySelector('#cust .ph').textContent.includes('19-888 1111'));
    await A.click('#skip'); await A.waitForFunction(() => document.querySelectorAll('.q-item').length === 1);
    R('员工可取消等候中的顾客', true);

    /* ③ 原有 200 分，收据 000128 RM100 */
    await A.click('.q-item:nth-child(1)'); await A.fill('#rcpt', '000127'); await A.fill('#amt', '200');
    await A.click('#go'); await A.waitForSelector('text=入分成功'); await sleep(500);
    await M.waitForFunction(() => document.querySelector('#pts') && document.querySelector('#pts').textContent === '200');
    R('顾客手机即时更新到 200 分（无需刷新）', true);
    await M2.close();
    await M.bringToFront(); await M.reload(); await M.waitForSelector('#pts');
    // 新一次扫码
    const M3 = await mob.newPage(); await M3.goto(`${BASE}/c/${ctr.token}`); await M3.fill('#ph', '0123456789'); await M3.click('#ci-btn'); await M3.waitForSelector('text=已通知柜台');
    await A.waitForSelector('#cust .ph');
    await A.fill('#rcpt', '000128'); await A.fill('#amt', '100');
    const calc = (await A.textContent('#calc')).replace(/\s+/g, '');
    R('③ 输入金额后立即显示「原有积分＋本次获得＝最新积分」', calc.includes('原有积分200') && calc.includes('本次获得100') && calc.includes('最新积分300'), calc);
    await sleep(800); await A.screenshot({ path: path.join(SHOTS, '3-counter-calc.png') });
    await M.waitForSelector('#pts');
    await A.click('#go'); await A.waitForSelector('text=入分成功');
    await M.waitForFunction(() => document.querySelector('#pts') && document.querySelector('#pts').textContent === '300', null, { timeout: 8000 });
    R('③ 员工确认后，顾客手机马上显示 300 分', true);
    await M.waitForSelector('button[data-claim]');
    const popup = await M.textContent('.modal');
    R('③ 顾客手机自动弹出领券提示（RM15）', popup.includes('RM15') && popup.includes('Collect Voucher'), popup.replace(/\s+/g, ' ').slice(0, 80));
    await sleep(800); await M.screenshot({ path: path.join(SHOTS, '3-phone-collect-popup.png') });
    await B.goto(`${BASE}/admin`); await B.fill('#lu', 'boss'); await B.fill('#lp', 'bosspass123'); await B.click('#lf button'); await B.waitForSelector('#nav');
    await B.fill('#gs', '000128'); await B.waitForSelector('#sres table');
    const sr = (await B.textContent('#sres')).replace(/\s+/g, ' ');
    R('③ 老板后台用 000128 查回交易（日期/门店/会员/金额/积分/员工）', sr.includes('000128') && sr.includes('RM100.00') && sr.includes('+100') && sr.includes('Amy') && sr.includes('Sungei Wang Plaza F063/F064') && sr.includes('12-345 6789'), sr.slice(0, 200));
    await sleep(800); await B.screenshot({ path: path.join(SHOTS, '3-admin-search.png') });

    /* ④ 领券、用券 */
    await M.dblclick('button[data-claim]'); // 连点
    await M.waitForSelector('text=已领取 RM15 电子券');
    const bal = await M.evaluate(() => document.querySelector('#pts').textContent);
    R('④ 点「领取优惠券」（连点）后，余额变成 0 分、只生成 1 张券', bal === '0', `余额 ${bal}`);
    await M.click('#see'); await M.waitForSelector('.voucher');
    const vcount = (await M.$$('.voucher')).length; const vcode = (await M.textContent('.voucher .code')).trim();
    const vtxt = (await M.textContent('.voucher')).replace(/\s+/g, ' ');
    R('④ 我的优惠券：面额/独立券号/二维码/使用条件/有效期/状态', vcount === 1 && vtxt.includes('RM15') && /^JJ-/.test(vcode) && !!(await M.$('.voucher img.qr')) && vtxt.includes('有效期至') && vtxt.includes('可使用') && vtxt.includes('小配件'), vtxt.slice(0, 160));
    await sleep(800); await M.screenshot({ path: path.join(SHOTS, '4-phone-voucher.png'), fullPage: false });
    // 下次消费：扫券
    const M4 = await mob.newPage(); await M4.goto(`${BASE}/c/${ctr.token}`); await M4.fill('#ph', '0123456789'); await M4.click('#ci-btn'); await M4.waitForSelector('text=已通知柜台');
    await A.waitForSelector('#cust .ph');
    await A.fill('#vcode', vcode); await A.click('#vgo'); await A.waitForSelector('#pre');
    await A.fill('#pre', '150'); await A.click('#dolock'); await A.waitForSelector('text=请在 IRS 扣 RM15.00');
    R('④ 扫券 → 检查通过 → 锁定本柜台，显示「请在 IRS 扣 RM15.00」', true);
    await sleep(800); await A.screenshot({ path: path.join(SHOTS, '4-counter-lock.png') });
    await A.click('#okk');
    await M.waitForSelector('text=柜台处理中');
    R('④ 锁定期间顾客手机显示「柜台处理中」', true);
    // 断线重连：刷新柜台，锁还在
    await A.reload(); await A.waitForSelector('.lockbar');
    R('④ 员工刷新/重连后，能找回已锁定的这笔继续确认', (await A.textContent('.lockbar')).includes('请在 IRS 扣 RM15.00') && (await A.textContent('#go')).includes('确认用券并入分'));
    await A.fill('#rcpt', '000130'); await A.fill('#amt', '135');
    await A.click('#go'); await A.waitForSelector('text=入分成功');
    await M.waitForSelector('.voucher.dead', { timeout: 8000 });
    const used = (await M.textContent('.voucher')).replace(/\s+/g, ' ');
    R('④ 确认后顾客手机显示「已使用」', used.includes('已使用'), used.slice(0, 100));
    await A.fill('#vcode', vcode); await A.click('#vgo'); await A.waitForSelector('text=此券已使用');
    const ut = (await A.textContent('#vpanel')).replace(/\s+/g, ' ');
    R('④ 再扫同一券码：柜台显示「此券已使用」，没有可继续的按钮', ut.includes('此券已使用') && !(await A.$('#dolock')), ut.slice(ut.indexOf('此券已使用'), ut.indexOf('此券已使用') + 60));
    await sleep(800); await A.screenshot({ path: path.join(SHOTS, '4-counter-used.png') });
    const meAfter = await M.evaluate(() => document.querySelector('#pts').textContent);
    R('用券交易按扣券后金额入分（鞋款 RM150、用券 RM15，填 RM135 → +135 分）：0 + 135 = 135', meAfter === '135', `手机显示 ${meAfter}`);

    /* ⑤ 老板一键发活动券 */
    await jpost('/api/_test/wa-fail', { on: true }, ock);
    await B.fill('#gs', ''); await B.click('#newc');
    await B.fill('#f-name', 'RM20 会员优惠券'); await B.fill('#f-face', '20'); await B.fill('#f-min', '120'); await B.fill('#f-days', '30');
    await B.check('input[name=aud][value=selected]'); await B.waitForSelector('#f-sl input[data-pm]');
    const boxes = await B.$$('#f-sl input[data-pm]'); for (const b of boxes) await b.check();
    await B.click('#cprev'); await B.waitForSelector('#csend');
    const pvt = (await B.textContent('.modal')).replace(/\s+/g, ' ');
    R('⑤ 发送前预览：券内容、收券人数、会收 WhatsApp 的人数', pvt.includes('RM20') && pvt.includes('满 RM120') && pvt.includes('小配件') && /收券会员\s*2/.test(pvt) && /会收到 WhatsApp 通知\s*1/.test(pvt), pvt.slice(0, 180));
    await sleep(800); await B.screenshot({ path: path.join(SHOTS, '5-admin-preview.png') });
    await B.dblclick('#csend'); await B.waitForSelector('text=发券完成');
    const dn = (await B.textContent('.modal')).replace(/\s+/g, ' ');
    R('⑤ 按一次（连点）确认发券：每位 1 张，已存入账户', dn.includes('电子券已存入会员账户：2 张'), dn.slice(0, 160));
    await M.waitForFunction(() => [...document.querySelectorAll('.voucher .amt')].some((e) => e.textContent.includes('RM20')));
    R('⑤ 指定会员手机「我的优惠券」自动出现 1 张 RM20 券（无需刷新）', (await M.$$eval('.voucher .amt', (els) => els.filter((e) => e.textContent.includes('RM20')).length)) === 1);
    await P2.reload(); const o2 = await P2.evaluate(async () => (await fetch('/api/member/me')).status);
    await B.click('#cdone'); await B.waitForSelector('text=重发所有失败');
    await B.click('[data-camp]'); await B.waitForSelector('text=收券名单');
    await sleep(600);
    const detail = (await B.textContent('.modal')).replace(/\s+/g, ' ');
    R('⑤ 后台分开显示「电子券已存入账户」与 WhatsApp「发送失败」', detail.includes('已存入账户') && detail.includes('发送失败'), detail.slice(0, 200));
    await sleep(800); await B.screenshot({ path: path.join(SHOTS, '5-admin-failed.png') });
    await jpost('/api/_test/wa-fail', { on: false }, ock);
    await B.click('[data-re]'); await sleep(800);
    await B.waitForSelector('text=收券名单');
    const detail2 = (await B.textContent('.modal')).replace(/\s+/g, ' ');
    R('⑤ 按「重发通知」后状态变「已发送」', detail2.includes('已发送') && !detail2.includes('发送失败'), '');
    const mine = await M.evaluate(async () => (await (await fetch('/api/member/me')).json()).vouchers.filter((v) => v.face_cents === 2000).length);
    R('⑤ 重发后同一会员仍只有 1 张 RM20 券', mine === 1, `RM20 券数量 ${mine}`);
    await sleep(800); await B.screenshot({ path: path.join(SHOTS, '5-admin-resent.png') });

    /* 后台概览与二维码打印页 */
    await B.keyboard.press('Escape'); await B.goto(`${BASE}/admin`); await B.waitForSelector('#nav'); await B.click('[data-tab=home]'); await B.waitForSelector('.stats');
    await sleep(800); await B.screenshot({ path: path.join(SHOTS, '6-admin-home.png') });
    const PQ = await boss.newPage(); await PQ.goto(`${BASE}/print/qr`); await PQ.waitForSelector('.sheet img.qr'); await PQ.waitForTimeout(400);
    await sleep(800); await PQ.screenshot({ path: path.join(SHOTS, '7-print-qr.png') });
    await PQ.pdf({ path: path.join(SHOTS, 'counter-qr-sample.pdf'), width: '148mm', height: '210mm', printBackground: true });
    R('可打印的柜台二维码页（A5）', true);
    R('页面没有 JavaScript 报错', errs.length === 0, errs.join(' | '));
  } catch (e) { R('测试中断', false, e.message.split('\n')[0]); try { await sleep(800); await A.screenshot({ path: path.join(SHOTS, 'fail-counter.png') }); await sleep(800); await M.screenshot({ path: path.join(SHOTS, 'fail-phone.png') }); await sleep(800); await B.screenshot({ path: path.join(SHOTS, 'fail-admin.png') }); } catch {} }
  await browser.close(); srv.kill();
  const p = log.filter((x) => x[0]).length;
  console.log(`\n结果：${p} / ${log.length} 通过`);
  fs.writeFileSync(path.join(__dirname, 'e2e-test-result.txt'), log.map(([o, n, d]) => `${o ? 'PASS' : 'FAIL'}  ${n}${d ? '  — ' + d : ''}`).join('\n') + `\n\n${p}/${log.length} passed\n`);
  process.exit(p === log.length ? 0 : 1);
})();

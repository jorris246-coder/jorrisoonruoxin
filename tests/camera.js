'use strict';
// 摄像头扫券 + 二维码内容验证：用 ffmpeg 把券二维码做成"假摄像头画面"，让柜台页面真的用摄像头扫码。
const { chromium } = require('playwright');
const { spawn, execSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const QR = require('qrcode'); const jsQR = require('jsqr'); const { PNG } = (() => { try { return require('pngjs'); } catch { return {}; } })();
const PORT = 3204, BASE = `http://localhost:${PORT}`; const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = []; const R = (n, o, d = '') => { out.push([o, n, d]); console.log(`${o ? '✅' : '❌'} ${n}${d ? ' — ' + d : ''}`); };
const j = async (u, b, c) => { const r = await fetch(BASE + u, { method: b ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(c ? { Cookie: c } : {}) }, body: b ? JSON.stringify(b) : undefined }); return { j: await r.json().catch(() => ({})), c: (r.headers.getSetCookie()[0] || '').split(';')[0] }; };

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jj-cam-'));
  const srv = spawn('node', ['--disable-warning=ExperimentalWarning', path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT, DATA_DIR: dir, OWNER_USERNAME: 'boss', OWNER_PASSWORD: 'bosspass123', WA_PROVIDER: 'mock', ALLOW_DEV_OTP: '1', PUBLIC_URL: BASE }, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) { try { await fetch(BASE + '/healthz'); break; } catch { await sleep(100); } }
  try {
    const ock = (await j('/api/login', { username: 'boss', password: 'bosspass123' })).c;
    await j('/api/admin/users', { username: 'amy', display_name: 'Amy', password: 'amypass123', store_id: 1 }, ock);
    const ctr = (await j('/api/counters', null, ock)).j.counters[0];
    await j('/api/checkin', { counter_token: ctr.token, phone: '0123456789' });
    await j('/api/admin/campaigns/send', { campaign_uuid: 'cam-cam-0001', name: '摄像头测试券', face: '20', min_spend: '0', validity_type: 'days', valid_days: '10', audience: { type: 'phone', phone: '0123456789' } }, ock);
    const mem = (await j('/api/admin/members', null, ock)).j.members[0];
    const code = (await j('/api/admin/members/' + mem.id, null, ock)).j.vouchers[0].code;
    const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });

    // 1) 打印出来的柜台二维码、手机上的券二维码，用独立的二维码解码器读回内容
    const ctx0 = await browser.newContext({ viewport: { width: 900, height: 900 } }); const pg = await ctx0.newPage();
    const decode = async (url) => { await pg.goto(BASE + '/api/qr?text=' + encodeURIComponent(url)); const png = await pg.screenshot(); return png; };
    const decodeImg = async (text) => {
      const tmp = path.join(dir, 'q.png'); await QR.toFile(tmp, text, { width: 600, margin: 4 });
      const dec = await pg.evaluate(async (b64) => { const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode(); const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const x = c.getContext('2d'); x.drawImage(img, 0, 0); return { w: c.width, h: c.height, d: Array.from(x.getImageData(0, 0, c.width, c.height).data) }; }, fs.readFileSync(tmp).toString('base64'));
      const q = jsQR(Uint8ClampedArray.from(dec.d), dec.w, dec.h); return q && q.data;
    };
    // 直接从服务器返回的 SVG 渲染后解码
    const svgDecode = async (text) => {
      const svg = await (await fetch(BASE + '/api/qr?text=' + encodeURIComponent(text))).text();
      await pg.setContent(`<body style="margin:0;background:#fff"><div id=b style="width:600px;height:600px">${svg.replace('<svg ', '<svg width="600" height="600" ')}</div></body>`);
      const png = await (await pg.$('#b')).screenshot();
      const dec = await pg.evaluate(async (b64) => { const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode(); const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const x = c.getContext('2d'); x.drawImage(img, 0, 0); return { w: c.width, h: c.height, d: Array.from(x.getImageData(0, 0, c.width, c.height).data) }; }, png.toString('base64'));
      const q = jsQR(Uint8ClampedArray.from(dec.d), dec.w, dec.h); return q && q.data;
    };
    const d1 = await svgDecode(ctr.qr_url);
    R('柜台二维码（打印页同一张图）用独立解码器读回：网址正确', d1 === `${BASE}/c/${ctr.token}`, d1);
    const d2 = await svgDecode(`${BASE}/v/${code}`);
    R('电子券二维码读回：包含券号', d2 === `${BASE}/v/${code}`, d2);

    // 2) 柜台页面用（假）摄像头扫券
    const framePng = path.join(dir, 'frame.png'), y4m = path.join(dir, 'cam.y4m');
    await QR.toFile(framePng, `${BASE}/v/${code}`, { width: 360, margin: 3 });
    execSync(`ffmpeg -y -loglevel error -loop 1 -i ${framePng} -t 4 -r 15 -vf "scale=640:480:force_original_aspect_ratio=decrease,pad=640:480:(ow-iw)/2:(oh-ih)/2:white" -pix_fmt yuv420p ${y4m}`);
    await browser.close();
    const b2 = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${y4m}`] });
    const ctx = await b2.newContext({ viewport: { width: 1280, height: 820 }, permissions: ['camera'] }); const A = await ctx.newPage();
    await A.goto(`${BASE}/counter?c=${ctr.token}`); await A.fill('#lu', 'amy'); await A.fill('#lp', 'amypass123'); await A.click('#lf button');
    await A.waitForSelector('#vcam'); await A.click('#vcam');
    const hasBD = await A.evaluate(() => 'BarcodeDetector' in window);
    await A.waitForSelector('#pre', { timeout: 15000 });
    const shown = await A.inputValue('#vcode');
    R(`柜台页面用摄像头扫券成功（解码方式：${hasBD ? '浏览器 BarcodeDetector' : '内置 jsQR'}）`, shown === code, shown);
    await A.screenshot({ path: path.join(__dirname, 'screens', '4-camera-scan.png') });
    await b2.close();
    // 3) 券页面 /v/CODE
    const vp = await (await fetch(`${BASE}/v/${code}`)).text();
    R('券网址 /v/券号 显示状态页（不暴露会员资料）', vp.includes('可使用') && !vp.includes('0123456789') && vp.includes('RM20'));
  } catch (e) { R('测试中断', false, String(e.message).split('\n')[0]); }
  srv.kill();
  const p = out.filter((x) => x[0]).length; console.log(`\n结果：${p} / ${out.length}`);
  fs.writeFileSync(path.join(__dirname, 'camera-test-result.txt'), out.map(([o, n, d]) => `${o ? 'PASS' : 'FAIL'}  ${n}${d ? ' — ' + d : ''}`).join('\n') + `\n\n${p}/${out.length} passed\n`);
  process.exit(p === out.length ? 0 : 1);
})();

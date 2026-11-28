'use strict';
/* 中文 / English 切换（顾客页 + 员工柜台页）。
   原理：页面和服务器原文是简体中文；选 English 时，把出现在页面上的中文文字（含提示、弹窗、按钮、服务器报错）翻译成英文。
   选择保存在本机浏览器（jj_lang），切换后页面重新载入，已填的柜台草稿会保留。 */
(function () {
  const KEY = 'jj_lang';
  let lang = 'zh';
  try { lang = localStorage.getItem(KEY) || 'zh'; } catch {}
  if (lang !== 'en') lang = 'zh';
  window.JJ_LANG = lang;
  document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';

  const HAN = /[㐀-鿿＀-￯　-〿]/;
  const D = {
    // 通用 / 顾客页
    'Jodie & Jolie 会员': 'Jodie & Jolie Membership',
    '会员积分 · 电子优惠券': 'Member points · e-vouchers',
    '会员积分': 'Member points',
    '电子优惠券': 'E-vouchers',
    '会员签到': 'Member check-in',
    '新顾客输入手机号码即可注册；老会员输入号码直接签到。': 'New customers: enter your phone number to join. Members: enter your number to check in.',
    '手机号码': 'Phone number', '会员手机号码': 'Member phone number',
    '例如 012-345 6789': 'e.g. 012-345 6789',
    '姓名（选填）': 'Name (optional)', '姓名': 'Name', '选填': 'Optional',
    '我同意通过 WhatsApp 接收 Jodie & Jolie 的优惠消息（可随时在手机上更改）': 'I agree to receive Jodie & Jolie promotions via WhatsApp (you can change this anytime)',
    '提交即表示同意 Jodie & Jolie 为会员积分与优惠券用途处理您的手机号码（PDPA）。': 'By submitting, you agree that Jodie & Jolie may process your phone number for membership points and vouchers (PDPA).',
    '签到': 'Check in',
    '✓ 已通知柜台': '✓ Counter notified',
    '位，请稍候，店员马上为您服务。': 'in the queue. Please wait, our staff will be with you shortly.',
    '排在第': '· No.',
    '用其他号码签到': 'Check in with another number',
    '验证手机号码': 'Verify your phone number',
    '为保护您的积分和优惠券，查看私人记录前需要验证手机号码。': 'To protect your points and vouchers, please verify your phone number before viewing your records.',
    '验证码（6 位）': 'Verification code (6 digits)',
    '验证': 'Verify', '重新发送验证码': 'Resend code', '发送验证码': 'Send code',
    '积分档位': 'Reward tiers', '消费记录': 'History', '设置': 'Settings',
    '领取优惠券': 'Collect Voucher', '领取': 'Collect',
    '电子券': 'e-voucher',
    '每消费 RM1 鞋款实付金额积 1 分（小配件不计分）。积分可累积，满 300 分即可兑换。': 'Earn 1 point for every RM1 paid on shoes (accessories do not earn points). Points accumulate; redeem from 300 points.',
    '还没有优惠券。积分满 300 分即可兑换，店里也会不定期发送活动券。': 'No vouchers yet. Redeem from 300 points; the store also sends promotional vouchers from time to time.',
    '还没有记录': 'No records yet',
    '通过 WhatsApp 接收优惠消息': 'Receive promotions via WhatsApp',
    '保存': 'Save', '已保存': 'Saved', '退出登录': 'Log out', '退出': 'Log out',
    '已达最高档，可继续累积': 'Top tier reached. Keep collecting points!',
    '券二维码': 'Voucher QR code',
    '柜台正在为您处理这张券': 'The counter is processing this voucher',
    '🎉 恭喜！您可以领取优惠券': '🎉 Congratulations! You can collect a voucher',
    '稍后再说，继续存分': 'Not now, keep saving',
    '查看我的优惠券': 'View my vouchers',
    '继续领取其他券': 'Collect another voucher',
    '关闭': 'Close',
    // 状态
    '可使用': 'Available', '柜台处理中': 'Being processed', '使用中': 'In use', '已使用': 'Used', '此券已使用': 'This voucher has been used',
    '已过期': 'Expired', '已作废': 'Void',
    '积分兑换券': 'Points voucher', '会员优惠券': 'Member voucher',
    '已发送': 'Sent', '发送失败': 'Failed', '待连接': 'Not connected', '未同意接收，未发送': 'No consent, not sent', '等待发送': 'Waiting', '发送中': 'Sending',
    // 柜台页
    'Jodie & Jolie · 员工柜台': 'Jodie & Jolie · Staff Counter',
    '员工柜台登录': 'Staff counter login', '账号': 'Username', '密码': 'Password', '登录': 'Log in',
    '连线中…': 'Connecting…', '已连线 · 实时同步': 'Connected · live sync', '重新连线中…': 'Reconnecting…',
    '代顾客输入号码': 'Enter number for customer', '老板后台': 'Owner admin',
    '与服务器的连线中断，正在重新连线…已填写的内容不会丢失。': 'Connection lost. Reconnecting… what you have typed is kept.',
    '等候名单': 'Waiting list', '最近入分': 'Recent points',
    '暂无等候的顾客': 'No customers waiting', '顾客扫码后会自动出现在这里': 'Customers appear here automatically after scanning',
    '今天还没有记录': 'No records today',
    '等待顾客扫码…': 'Waiting for customers to scan…',
    '顾客用手机扫柜台二维码并提交号码后，会员资料和金额输入框会自动弹出。': 'When a customer scans the counter QR code and submits their number, their details and the amount boxes pop up here automatically.',
    '新会员': 'New member', '老会员': 'Returning member', '🎉 新会员': '🎉 New member', '（未填姓名）': '(no name)',
    '店员代输': 'Entered by staff', '扫券': 'Voucher scan', '扫码': 'QR scan', '用券中': 'Voucher in use',
    '现有积分': 'Current points', '暂无可用优惠券': 'No available vouchers',
    '这位顾客今天消费了多少钱？': 'How much did this customer spend today?',
    '① IRS 收据号码（Receipt No.）': '① IRS Receipt No.',
    '② 合资格鞋款实付金额（RM）': '② Eligible shoe amount paid (RM)',
    '例如 000128': 'e.g. 000128',
    '清空重填': 'Clear', '取消此顾客': 'Cancel this customer',
    '确认入分': 'Confirm points', '确认用券并入分': 'Confirm voucher & points',
    '保存中…': 'Saving…',
    '原有积分': 'Current points', '＋ 本次获得': '+ Earned now', '＝ 最新积分': '= New total',
    '已为本柜台锁定': 'Locked at this counter:',
    '取消用券（释放锁定）': 'Cancel voucher (release lock)', '取消用券': 'Cancel voucher',
    '确定取消这位顾客的等候吗？（顾客需要重新扫码）': 'Cancel this customer\'s wait? (They will need to scan again.)',
    '确认顾客取消用券，且 IRS 尚未扣款？': 'Confirm the customer cancelled the voucher and IRS has NOT been charged yet?',
    '已释放锁定，券恢复可用': 'Lock released, voucher is available again',
    '扫券 / 输入券号': 'Scan / enter voucher code', '券码二维码可用摄像头或扫码枪扫描': 'Scan the voucher QR with the camera or a scanner',
    '券号 JJ-XXXX-XXXX-XXXX（扫码枪会自动输入）': 'Voucher code JJ-XXXX-XXXX-XXXX (a scanner types it in)',
    '查询': 'Look up', '📷 扫码': '📷 Scan', '电话查找': 'Find by phone',
    '全单折扣前金额（RM）': 'Full bill before discount (RM)', '鞋款折扣前金额（RM）': 'Shoe amount before discount (RM)',
    '例如 150': 'e.g. 150',
    '检查并锁定此券': 'Check & lock voucher',
    '先填折扣前金额，系统检查最低消费和有效期，通过后才锁定并告诉您在 IRS 扣多少。': 'Enter the amount before discount. The system checks the minimum spend and expiry, then locks the voucher and tells you how much to deduct in IRS.',
    '此券已过期，不能使用': 'This voucher has expired and cannot be used',
    '此券正在其他柜台处理中，请稍后再试': 'This voucher is being processed at another counter. Please try again shortly.',
    '此券已锁定在本柜台，请在顾客资料里完成「确认用券并入分」。': 'This voucher is locked at this counter. Please finish with "Confirm voucher & points" in the customer panel.',
    '已为本柜台锁定此券': 'Voucher locked at this counter',
    'IRS 扣完后，回到顾客资料填收据号码和扣券后的鞋款实付金额，按「确认用券并入分」。': 'After deducting in IRS, go back to the customer panel, enter the receipt number and the shoe amount paid after the voucher, then press "Confirm voucher & points".',
    '知道了': 'Got it',
    '用电话号码查找优惠券': 'Find vouchers by phone number', '须经顾客确认同意后才可查找。': 'Only after the customer agrees.',
    '顾客已同意用其号码查找优惠券': 'Customer agrees to look up vouchers by their number',
    '查找': 'Search', '选用': 'Use', '此会员目前没有可用的优惠券': 'This member has no available vouchers',
    '此浏览器不支持摄像头扫码，请用扫码枪或手动输入券号': 'This browser does not support camera scanning. Use a scanner or type the code.',
    '扫描优惠券二维码': 'Scan voucher QR code', '请把顾客手机上的券二维码对准镜头': 'Point the camera at the voucher QR on the customer\'s phone',
    '仅限顾客在场并同意后，由店员代为输入。': 'Only with the customer present and agreeing.',
    '顾客已同意由店员代为输入手机号码': 'Customer agrees to staff entering their phone number',
    '顾客同意通过 WhatsApp 接收优惠消息（选填）': 'Customer agrees to receive promotions via WhatsApp (optional)',
    '加入等候名单': 'Add to waiting list', '取消': 'Cancel',
    '登录已过期，请重新登录。已填写的内容会保留。': 'Session expired. Please log in again. What you have typed is kept.',
    '没有可用的柜台，请联系老板。': 'No counter available. Please contact the owner.',
    '此券已使用 ': 'This voucher has been used',
    '网络连接失败，请检查网络后重试': 'Network error. Please check your connection and try again.',
    '（老板）': '(Owner)',
    // 服务器消息
    '请先登录': 'Please log in first', '账号或密码不正确': 'Incorrect username or password',
    '操作太频繁，请稍后再试': 'Too many attempts. Please try again later.',
    '登录尝试太多次，请 10 分钟后再试': 'Too many login attempts. Please try again in 10 minutes.',
    '没有此门店的权限': 'No permission for this store', '只有老板可以进行此操作': 'Owner only',
    '请先验证手机号码': 'Please verify your phone number first',
    '请输入正确的手机号码，例如 012-345 6789': 'Please enter a valid phone number, e.g. 012-345 6789',
    '此号码短时间内签到次数太多': 'Too many check-ins from this number in a short time',
    '找不到该顾客': 'Customer not found', '找不到柜台': 'Counter not found', '找不到会员': 'Member not found', '找不到此会员': 'Member not found',
    '该顾客有已锁定的优惠券，请先「取消用券」释放锁定': 'This customer has a locked voucher. Please "Cancel voucher" first to release it.',
    '找不到该顾客，请让顾客重新扫码': 'Customer not found. Please ask them to scan again.',
    '请输入 IRS 收据号码': 'Please enter the IRS receipt number', '收据号码太长': 'Receipt number is too long',
    '该顾客这一次已经入分完成，不能再次入分': 'Points were already added for this visit',
    '该顾客的等候已取消或过期，请让顾客重新扫码': 'This customer\'s wait was cancelled or expired. Please ask them to scan again.',
    '请输入正确的鞋款实付金额（RM），最多两位小数': 'Please enter a valid shoe amount paid (RM), up to 2 decimals',
    '金额必须大于 RM0': 'Amount must be more than RM0',
    '此券不属于当前顾客': 'This voucher does not belong to this customer',
    '该顾客有已锁定的优惠券，请按「确认用券并入分」，或先取消用券': 'This customer has a locked voucher. Press "Confirm voucher & points", or cancel the voucher first.',
    '此券状态已变化，请重新扫券': 'Voucher status has changed. Please scan it again.',
    '此券已作废': 'This voucher is void',
    '请先扫券并锁定此券': 'Please scan and lock the voucher first',
    '请先确认顾客同意用电话号码查找优惠券': 'Please confirm the customer agrees to a phone lookup first',
    '手机号码格式不正确': 'Invalid phone number format',
    '找不到此券号，请检查后再试': 'Voucher code not found. Please check and try again.',
    '找不到此券': 'Voucher not found',
    '此券刚被其他柜台锁定，请稍后再试': 'This voucher was just locked at another counter. Please try again shortly.',
    '只能释放本柜台锁定的券': 'You can only release vouchers locked at this counter',
    '请求无效，请刷新页面再试': 'Invalid request. Please refresh and try again.', '请求无效': 'Invalid request', '请求无效，请刷新页面': 'Invalid request. Please refresh.',
    '此兑换档位已不存在，请刷新页面': 'This tier no longer exists. Please refresh.',
    '此号码还不是会员，无法发券': 'This number is not a member yet',
    '手机验证服务待连接，暂时不能查看私人记录。请联系店员。': 'Phone verification is not connected yet, so private records cannot be shown. Please ask our staff.',
    '此号码还不是会员，请先在柜台扫码注册': 'This number is not a member yet. Please scan the counter QR code to register first.',
    '验证码刚发出，请 45 秒后再重发': 'Code just sent. Please wait 45 seconds before resending.',
    '验证码已过期，请重新获取': 'Code expired. Please request a new one.',
    '错误次数太多，请重新获取验证码': 'Too many wrong attempts. Please request a new code.',
    '验证码不正确': 'Incorrect verification code',
    '此二维码已失效，请向店员确认': 'This QR code is no longer valid. Please ask our staff.',
    '请先确认顾客同意由店员代为输入号码': 'Please confirm the customer agrees to staff entering their number',
    '请求太大': 'Request too large', '请求格式错误': 'Bad request format', '请求格式不支持': 'Unsupported request format',
    '找不到页面': 'Page not found', '系统出错了，请稍后再试': 'Something went wrong. Please try again later.',
    '该会员未同意接收优惠消息，不能发送': 'This member has not agreed to promotions, cannot send',
    // 券条件 / 账本
    '无最低消费': 'No minimum spend', '适用全部商品': 'Valid on all items',
    '仅限鞋款，小配件不计入最低消费，也不能用券抵扣': 'Shoes only; accessories do not count toward the minimum spend and cannot be discounted',
    '每张券限用一次': 'One use per voucher',
    '消费入分': 'Points earned', '无低消': 'no min', '使用此券': 'Use this voucher', '已锁定本柜台': 'Locked here', '其他柜台使用中': 'In use at another counter',
    '测试模式：验证码是': 'Test mode: your code is', '（正式启用手机验证服务后不会显示）': '(not shown once phone verification is live)',
  };

  const R = [
    [/^(RM[\d.,]+) 电子券$/, '$1 e-voucher'],
    [/^(\d+) 分$/, '$1 pts'], [/^\+(\d+) 分$/, '+$1 pts'], [/^分$/, 'pts to go'],
    [/^差 (\d+) 分$/, '$1 pts to go'],
    [/^余 (-?\d+)$/, 'Bal $1'],
    [/^距离 (RM[\d.,]+) 券还差$/, 'To your $1 voucher:'],
    [/^🎉 您有 (\d+) 个档位可以领券$/, '🎉 You can collect a voucher at $1 tier(s)'],
    [/^我的优惠券( \(\d+\))?$/, 'My vouchers$1'],
    [/^我的积分$/, 'My points'],
    [/^积分更新：\+(\d+) 分，现有 (\d+) 分$/, 'Points updated: +$1 pts, now $2 pts'],
    [/^目前$/, 'You have'],
    [/^分。只有点击领取成功才会扣分，也可以先关闭继续存分。$/, 'pts. Points are deducted only when collecting succeeds; you can also close this and keep saving.'],
    [/^扣 (\d+) 分 → 剩 (\d+) 分$/, 'Deduct $1 pts → $2 pts left'],
    [/^已领取 (RM[\d.,]+) 电子券$/, '$1 e-voucher collected'],
    [/^现有积分 (\d+) 分。下次消费时出示券的二维码即可。$/, 'You now have $1 pts. Show the voucher QR code on your next purchase.'],
    [/^有效期至 (.+?) 23:59（马来西亚时间）$/, 'Valid until $1 23:59 (Malaysia time)'],
    [/^使用于 ([^·]+)$/, 'Used on $1'],
    [/^(.+?)\s+排在第$/, '$1 · No.'],
    [/^有效期至 ([^·]+)$/, 'Valid until $1'],
    [/^至 ([^·]+)$/, 'until $1'],
    [/^满 ([^·]+)$/, 'min $1'],
    [/^(鞋款|全单)消费满 (RM[\d.,]+) 可用$/, (m, a, b) => `Spend ${b} or more on ${a === '全单' ? 'the full bill' : 'shoes'} to use`],
    [/^(全单|鞋款)折扣前金额（RM）$/, (m, a) => a === '全单' ? 'Full bill before discount (RM)' : 'Shoe amount before discount (RM)'],
    [/^(.*)（老板）$/, '$1 (Owner)'],
    [/^新顾客 (.+?)（新会员） 已加入等候名单$/, 'New customer $1 (new member) joined the waiting list'],
    [/^新顾客 (.+?) 已加入等候名单$/, 'New customer $1 joined the waiting list'],
    [/^🔔 新顾客$/, '🔔 New customer'],
    [/^签到 ([^·]+)$/, 'Check-in $1'],
    [/^可用优惠券（(\d+)）$/, 'Available vouchers ($1)'],
    [/^请在 IRS 扣 (.+)$/, 'Deduct $1 in IRS'],
    [/^券 (.+?)（折扣前 (.+)）$/, 'voucher $1 (before discount $2)'],
    [/^IRS 扣完后，填下面的收据号码和$/, 'After deducting in IRS, enter the receipt number below and the shoe amount paid'],
    [/^扣券后$/, 'after the voucher'],
    [/^的鞋款实付金额。$/, '.'],
    [/^只填鞋款实付金额（小配件不计分(；已用券的请填扣券后金额|；若用了券，请填扣券后金额)?）。每 RM1 积 1 分，不足 RM1 舍去。$/, (m, k) => 'Enter only the shoe amount paid (accessories earn no points' + (k ? '; if a voucher was used, enter the amount after the voucher' : '') + '). 1 point per RM1; amounts under RM1 are rounded down.'],
    [/^未达此券最低消费 (.+?)（折扣前 (.+)）$/, 'Minimum spend of $1 for this voucher not met (before discount $2)'],
    [/^(此收据已入分过，没有重复加分：|入分成功：)(.+) · \+(\d+) 分 → (\d+) 分$/, (m, a, r, p, t) => `${a.startsWith('此收据') ? 'Receipt already credited, no duplicate points: ' : 'Points added: '}${r} · +${p} pts → ${t} pts`],
    [/^保存失败：网络中断。已填写的资料已保留，请检查网络后再按一次「(.+)」（不会重复加分）。$/, 'Save failed: network lost. What you entered is kept. Please check your connection and press "$1" again (points will not be added twice).'],
    [/^无法打开摄像头：(.*)。请改用扫码枪或手动输入券号。$/, 'Cannot open the camera: $1. Please use a scanner or type the code.'],
    [/^此券已过期（(.+)）$/, 'This voucher expired on $1'],
    [/^此券正在其他柜台处理中（(.+)），请稍后再试$/, 'This voucher is being processed at another counter ($1). Please try again shortly.'],
    [/^收据 (.+) 已在本店入分（(.+)，会员尾号 (\d+)），不能重复入分$/, 'Receipt $1 was already credited at this store ($2, member ending $3). It cannot be credited twice.'],
    [/^未达到此券的最低消费 (.+?)（折扣前鞋款 (.+)）$/, 'Minimum spend of $1 for this voucher not met (shoes before discount $2)'],
    [/^未达到此券的最低消费 (.+?)（目前 (.+)）$/, 'Minimum spend of $1 for this voucher not met (currently $2)'],
    [/^金额不足以抵扣 (.+)$/, 'Amount is not enough to cover $1'],
    [/^请输入(全单|鞋款)折扣前金额（RM）$/, (m, a) => `Please enter the ${a === '全单' ? 'full bill' : 'shoe'} amount before discount (RM)`],
    [/^积分不足，兑换需要 (\d+) 分$/, 'Not enough points. This needs $1 pts.'],
    [/^验证码发送失败，请稍后再试：(.*)$/, 'Failed to send the code. Please try again later: $1'],
    [/^此号码验证码请求太多次，请 1 小时后再试$/, 'Too many code requests for this number. Please try again in 1 hour.'],
    [/^收据 ([^·]+)$/, 'Receipt $1'], [/^鞋款实付 ([^·]+)$/, 'Shoes paid $1'], [/^使用 (.+?) 券$/, 'Used $1 voucher'], [/^用券 ([^·]+)$/, 'voucher $1'], [/^柜台 ?(\d+)$/, 'Counter $1'],
    [/^兑换 (.+?) 电子券（(\d+) 分）$/, 'Redeemed $1 e-voucher ($2 pts)'],
    [/^更正$/, 'Correction'], [/^(RM[\d.,]+)（(.*)）$/, '$1 ($2)'], [/^积分不足，仅扣至 0$/, 'Not enough points, deducted down to 0 only'],
  ];
  // 排版要点：服务器/页面里被 <b> 切开的句子，按片段翻译，英文顺序仍然通顺
  Object.assign(D, { '位，请稍候，店员马上为您服务。': 'in the queue. Please wait, our staff will be with you shortly.' });

  function tr1(s) {
    if (D[s] !== undefined) return D[s];
    for (const [re, to] of R) { if (re.test(s)) return s.replace(re, to); }
    return null;
  }
  function trans(str) {
    if (lang !== 'en' || !str || !HAN.test(str)) return str;
    const m = str.match(/^(\s*)([\s\S]*?)(\s*)$/); const core = m[2];
    let out = tr1(core);
    if (out == null) {
      const emo = core.match(/^([🎉🔒📷🔔✓✅]\s?)([\s\S]+)$/u);
      if (emo) { const r = trans(emo[2]); if (r !== emo[2]) out = emo[1] + r; }
    }
    if (out == null) for (const sep of [' · ', '；', '，']) {
      if (core.includes(sep)) { const parts = core.split(sep); const t = parts.map((p) => trans(p)); if (t.some((x, i) => x !== parts[i])) { out = t.join(sep === '；' ? '; ' : sep === '，' ? ', ' : sep); break; } }
    }
    return out == null ? str : m[1] + out + m[3];
  }
  window.T = trans;

  if (lang === 'en') {
    const oc = window.confirm.bind(window); window.confirm = (s) => oc(trans(s));
    const oa = window.alert.bind(window); window.alert = (s) => oa(trans(s));
    const last = new WeakMap();
    const ATTR = ['placeholder', 'title', 'alt', 'aria-label'];
    const fixText = (n) => { const v = n.data; if (!HAN.test(v)) return; const o = trans(v); if (o !== v) { last.set(n, o); n.data = o; } };
    const walk = (root) => {
      if (root.nodeType === 3) { fixText(root); return; }
      if (root.nodeType !== 1) return;
      if (/^(SCRIPT|STYLE)$/.test(root.tagName)) return;
      const w = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
      const els = [root]; const texts = [];
      for (let n = w.nextNode(); n; n = w.nextNode()) (n.nodeType === 3 ? texts : els).push(n);
      texts.forEach((t) => { if (t.parentNode && !/^(SCRIPT|STYLE)$/.test(t.parentNode.tagName)) fixText(t); });
      els.forEach((e) => ATTR.forEach((a) => { const v = e.getAttribute && e.getAttribute(a); if (v && HAN.test(v)) { const o = trans(v); if (o !== v) e.setAttribute(a, o); } }));
    };
    const start = () => {
      walk(document.body); document.title = trans(document.title);
      new MutationObserver((ms) => {
        for (const m of ms) {
          if (m.type === 'characterData') { if (last.get(m.target) !== m.target.data) fixText(m.target); }
          else if (m.type === 'attributes') { const v = m.target.getAttribute(m.attributeName); if (v && HAN.test(v)) { const o = trans(v); if (o !== v) m.target.setAttribute(m.attributeName, o); } }
          else m.addedNodes.forEach(walk);
        }
        if (HAN.test(document.title)) document.title = trans(document.title);
      }).observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTR });
      const tt = document.querySelector('title');
      if (tt) new MutationObserver(() => { const v = document.title; if (HAN.test(v)) document.title = trans(v); }).observe(tt, { childList: true, characterData: true, subtree: true });
    };
    if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
  }

  // 语言切换按钮：放在页面里所有 [data-langsw] 位置
  function mountSwitch() {
    document.querySelectorAll('[data-langsw]').forEach((el) => {
      if (el.firstChild) return;
      const b = document.createElement('button'); b.type = 'button'; b.className = 'btn ghost sm langbtn';
      b.textContent = lang === 'en' ? '中文' : 'English'; b.title = lang === 'en' ? '切换为中文' : 'Switch to English';
      b.setAttribute('translate', 'no');
      b.addEventListener('click', () => { try { localStorage.setItem(KEY, lang === 'en' ? 'zh' : 'en'); } catch {} location.reload(); });
      el.appendChild(b);
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mountSwitch); else mountSwitch();
  // 切换按钮上的文字本身不应被翻译
  window.JJ_setLang = (l) => { try { localStorage.setItem(KEY, l); } catch {} location.reload(); };
})();

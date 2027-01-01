const policy = (typeof $argument === 'string' ? $argument : '').trim() || 'Proxy';
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
// 常见不支持地区（非完整名单）
const BLOCKED = ['CN', 'HK', 'MO', 'RU', 'BY', 'CU', 'IR', 'KP', 'SY'];

function get(url, extra) {
  return new Promise(resolve => {
    $httpClient.get(Object.assign({ url, policy, timeout: 8, headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en' } }, extra),
      (error, res, body) => resolve({ error, status: res ? res.status : 0, headers: res ? res.headers : {}, body: body || '' }));
  });
}

async function trace(host) {
  const r = await get(`https://${host}/cdn-cgi/trace`);
  const pick = k => (r.body.match(new RegExp('^' + k + '=(.+)$', 'm')) || [])[1];
  return { ip: pick('ip'), loc: pick('loc') };
}

function region(code) {
  if (!/^[A-Z]{2}$/.test(code || '')) return '未知';
  const flag = String.fromCodePoint(...[...code].map(c => 127397 + c.charCodeAt(0)));
  let name = code;
  try { name = new Intl.DisplayNames(['zh-CN'], { type: 'region' }).of(code); } catch (e) {}
  return `${flag} ${name}`;
}

// 版本 v3：读取策略组当前选中的节点（支持组套组）
function ask(name) {
  return new Promise(resolve => {
    setTimeout(() => resolve(null), 3000);
    try {
      $httpAPI('GET', '/v1/policy_groups/select?group_name=' + encodeURIComponent(name), null,
        r => resolve(r && r.policy));
    } catch (e) { resolve(null); }
  });
}

async function nodeName(name) {
  let d = {};
  try { d = $surge.selectGroupDetails().decisions || {}; } catch (e) {}
  for (let i = 0; i < 5; i++) {
    const next = d[name] || await ask(name);
    if (!next || next === name) break;
    name = next;
  }
  return name;
}

// Muse 只按出口地区判断（名单截至 2026-12，账号地区和年龄另算）
const MUSE = ('US CA MX BR GB CH NO IS LI JP KR SG HK TW AU NZ AE SA QA KW OM BH ' +
  'AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE').split(' ');

// 冒号后面显示成：SG🇸🇬大概率可用
function line(text, loc) {
  const m = text.match(/^(\w+): \S+ (.+) \[.*\]$/);
  if (!m) return text;
  const tag = /^[A-Z]{2}$/.test(loc || '') ? loc + region(loc).split(' ')[0] : '??';
  return `${m[1]}: ${tag}${m[2]}`;
}

async function chatgpt() {
  const [t, app] = await Promise.all([trace('chatgpt.com'), get('https://ios.chat.openai.com/')]);
  const loc = t.loc || '??';
  let s;
  if (/unsupported_country/i.test(app.body) || BLOCKED.includes(loc)) s = '❌ 地区不支持';
  else if (app.error || !t.loc) s = '⚠️ 请求失败';
  else if (/VPN/i.test(app.body)) s = '⚠️ IP 受限（App 可能不可用）';
  else s = '✅ 大概率可用';
  return { ok: s[0] === '✅', loc: t.loc, text: `ChatGPT: ${s} [${loc}]` };
}

async function claude() {
  const [t, r] = await Promise.all([trace('claude.ai'), get('https://claude.ai/', { 'auto-redirect': false })]);
  const loc = t.loc || '??';
  const to = r.headers.Location || r.headers.location || '';
  let s;
  if (/unavailable/i.test(to) || BLOCKED.includes(loc)) s = '❌ 地区不支持';
  else if (r.error || !t.loc) s = '⚠️ 请求失败';
  else if (r.status === 403) s = '⚠️ 地区支持，但被 CF 拦截/验证';
  else s = '✅ 大概率可用';
  return { ok: s[0] === '✅', loc: t.loc, text: `Claude: ${s} [${loc}]` };
}

async function gemini() {
  const r = await get('https://gemini.google.com/');
  const loc = (r.body.match(/,2,1,200,"([A-Z]{3})"/) || [])[1] || '??';
  let s;
  if (r.error || r.status !== 200) s = '⚠️ 请求失败';
  else if (r.body.includes('45631641,null,true')) s = '✅ 大概率可用';
  else s = '❌ 可能不支持';
  return { ok: s[0] === '✅', text: `Gemini: ${s} [${loc}]` };
}

Promise.all([chatgpt(), claude(), gemini(), nodeName(policy)]).then(all => {
  const node = all[3];
  const list = all.slice(0, 3);
  const ok = list.filter(x => x.ok).length + (MUSE.includes(list[0].loc || list[1].loc) ? 1 : 0);
  const loc = list[0].loc || list[1].loc;
  $done({
    title: `AI 解锁 · ${policy} · ${node === policy ? '未读到节点' : node}`,
    content: `出口地区: ${region(loc)}\n` +
      list.map(x => line(x.text, x.loc || loc))
        .concat(line(`Muse: - ${!loc ? '请求失败' : MUSE.includes(loc) ? '地区支持' : '地区不支持'} [x]`, loc))
        .join('\n'),
    icon: 'sparkles',
    'icon-color': ok === 4 ? '#34C759' : ok ? '#FF9500' : '#FF3B30'
  });
}).catch(e => $done({ title: 'AI 解锁检测出错', content: String(e) }));

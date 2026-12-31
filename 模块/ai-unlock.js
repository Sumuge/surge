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

// 读取策略组当前选中的节点（支持组套组）
function nodeName(name) {
  try {
    const d = $surge.selectGroupDetails().decisions;
    for (let i = 0; i < 5 && d[name]; i++) name = d[name];
  } catch (e) {}
  return name;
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

Promise.all([chatgpt(), claude(), gemini()]).then(list => {
  const ok = list.filter(x => x.ok).length;
  const loc = list[0].loc || list[1].loc;
  $done({
    title: `AI 解锁 · ${policy}` + (nodeName(policy) !== policy ? ` · ${nodeName(policy)}` : ''),
    content: list.map(x => x.text).join('\n') + `\n出口地区: ${region(loc)}`,
    icon: 'sparkles',
    'icon-color': ok === 3 ? '#34C759' : ok ? '#FF9500' : '#FF3B30'
  });
}).catch(e => $done({ title: 'AI 解锁检测出错', content: String(e) }));

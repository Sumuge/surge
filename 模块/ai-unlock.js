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

// MetaAI 只按出口地区判断：Meta 没有完整名单，这里只排除常见受限地区
const META_BLOCKED = ['CN', 'RU', 'BY', 'IR', 'CU', 'KP', 'SY'];

// 读不到 meta.ai 的标记时退回出口地区，并注明（按出口）
function metaLine(m, exitLoc) {
  const loc = m.loc || exitLoc;
  const guess = !loc ? '请求失败' : META_BLOCKED.includes(loc) ? '地区不支持' : '大概率可用';
  const status = m.allowed === true ? '大概率可用' : m.allowed === false ? '地区不支持' : guess;
  const note = m.loc ? '' : m.allowed === null ? '（按出口）' : '（地区按出口）';
  return line(`MetaAI: - ${status} [x]`, loc) + note;
}

// 冒号后面显示成：SG🇸🇬大概率可用
function line(text, loc) {
  const m = text.match(/^(\w+): \S+ (.+) \[.*\]$/);
  if (!m) return text;
  // 对照表里没有的三位码原样显示
  const tag = /^[A-Z]{2}$/.test(loc || '') ? loc + region(loc).split(' ')[0] : loc || '??';
  return `${m[1]}: ${tag}${m[2]}`;
}

// 直接读 meta.ai 首页的拦截页、isAllowed 和 tosRegion 标记
async function metaai() {
  const r = await get('https://www.meta.ai/', { headers: { 'User-Agent': UA, 'Accept': 'text/html', 'Accept-Language': 'en-US,en' } });
  const allowed = (r.body.match(/isAllowed\\?"?\s*:\s*(true|false)/) || [])[1];
  const loc = (r.body.match(/tosRegion\\?"?\s*:\s*\\?"([A-Z]{2})\b/) || [])[1];
  const blocked = r.body.includes('AbraGeoBlockedErrorRoot') || allowed === 'false';
  return { loc, allowed: blocked ? false : allowed === 'true' ? true : null };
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

// Gemini 返回三位地区码，转成两位
const ISO3 = {};
('USA:US CAN:CA MEX:MX BRA:BR ARG:AR CHL:CL GBR:GB IRL:IE DEU:DE FRA:FR NLD:NL BEL:BE LUX:LU CHE:CH AUT:AT ' +
 'ITA:IT ESP:ES PRT:PT SWE:SE NOR:NO FIN:FI DNK:DK ISL:IS POL:PL CZE:CZ SVK:SK HUN:HU ROU:RO BGR:BG GRC:GR ' +
 'EST:EE LVA:LV LTU:LT UKR:UA MDA:MD SRB:RS HRV:HR SVN:SI TUR:TR RUS:RU BLR:BY KAZ:KZ JPN:JP KOR:KR CHN:CN ' +
 'HKG:HK MAC:MO TWN:TW SGP:SG MYS:MY THA:TH VNM:VN PHL:PH IDN:ID KHM:KH IND:IN PAK:PK BGD:BD ARE:AE SAU:SA ' +
 'QAT:QA KWT:KW BHR:BH OMN:OM ISR:IL EGY:EG ZAF:ZA NGA:NG KEN:KE AUS:AU NZL:NZ COL:CO PER:PE')
  .split(' ').forEach(p => { const [a, b] = p.split(':'); ISO3[a] = b; });

async function gemini() {
  const r = await get('https://gemini.google.com/');
  const loc = (r.body.match(/,2,1,200,"([A-Z]{3})"/) || [])[1] || '??';
  let s;
  if (r.error || r.status !== 200) s = '⚠️ 请求失败';
  else if (r.body.includes('45631641,null,true')) s = '✅ 大概率可用';
  else s = '❌ 可能不支持';
  return { ok: s[0] === '✅', loc: ISO3[loc] || (loc === '??' ? undefined : loc), text: `Gemini: ${s} [${loc}]` };
}

Promise.all([chatgpt(), claude(), gemini(), nodeName(policy), metaai()]).then(all => {
  const node = all[3];
  const meta = all[4];
  const list = all.slice(0, 3);
  const ok = list.filter(x => x.ok).length + (metaLine(meta, list[0].loc || list[1].loc).includes('大概率可用') ? 1 : 0);
  const loc = list[0].loc || list[1].loc;
  $done({
    title: `AI 解锁 · ${policy} · ${node === policy ? '未读到节点' : node}`,
    content: `出口地区: ${region(loc)}\n` +
      list.map(x => line(x.text, x.loc || loc))
        .concat(metaLine(meta, loc))
        .join('\n'),
    icon: 'sparkles',
    'icon-color': ok === 4 ? '#34C759' : ok ? '#FF9500' : '#FF3B30'
  });
}).catch(e => $done({ title: 'AI 解锁检测出错', content: String(e) }));

const args = {};
String(typeof $argument === 'string' ? $argument : '').split('&').forEach(p => {
  const i = p.indexOf('=');
  if (i > 0) args[p.slice(0, i).trim()] = p.slice(i + 1).trim();
});
const group = args.group || 'VPS';

function api(path) {
  return new Promise(resolve => {
    setTimeout(() => resolve(null), 3000);
    try { $httpAPI('GET', path, null, resolve); } catch (e) { resolve(null); }
  });
}

// 策略组 → 当前选中的节点
async function nodeName(name) {
  let d = {};
  try { d = $surge.selectGroupDetails().decisions || {}; } catch (e) {}
  for (let i = 0; i < 5; i++) {
    let next = d[name];
    if (!next) {
      const r = await api('/v1/policy_groups/select?group_name=' + encodeURIComponent(name));
      next = r && r.policy;
    }
    if (!next || next === name) break;
    name = next;
  }
  return name;
}

// 从节点配置里读 underlying-proxy
async function underlying(node) {
  const r = await api('/v1/policies/detail?policy_name=' + encodeURIComponent(node));
  const m = JSON.stringify(r || {}).match(/underlying-proxy\s*=\s*([^,"\\]+)/);
  return m ? m[1].trim() : null;
}

// v2：从当前配置里找节点或策略组那一行的 underlying-proxy
async function fromProfile(names) {
  const r = await api('/v1/profiles/current?sensitive=0');
  const lines = String((r && r.profile) || '').split(/\r?\n/);
  for (const name of names) {
    for (const line of lines) {
      const i = line.indexOf('=');
      if (i < 0 || line.slice(0, i).trim().replace(/^"|"$/g, '') !== name) continue;
      const m = line.match(/underlying-proxy\s*=\s*"?([^,"]+)/);
      if (m) return m[1].trim();
    }
  }
  return null;
}

// 只保留 IP 第一段
function mask(j, icons = ['🌸', '🍀', '💎']) {
  if (!j || !j.query) return '查询失败';
  const sep = j.query.includes(':') ? ':' : '.';
  return [j.query.split(sep)[0], ...icons].join(sep);
}

// v5：依次尝试多个查询接口
const SOURCES = [
  ['http://ip-api.com/json/?lang=zh-CN', j => j.status === 'success' && j],
  ['https://ipwho.is/?lang=zh-CN', j => j.success && { query: j.ip, countryCode: j.country_code, country: j.country, regionName: j.region, city: j.city, isp: j.connection && j.connection.isp }],
  ['https://api.ip.sb/geoip', j => j.ip && { query: j.ip, countryCode: j.country_code, country: j.country, regionName: j.region, city: j.city, isp: j.isp }]
];
let lastError = '';

function request(url, parse, policy) {
  return new Promise(resolve => {
    $httpClient.get({ url, policy, timeout: 6, headers: { 'User-Agent': 'Mozilla/5.0' } }, (err, res, body) => {
      try {
        const j = parse(JSON.parse(body));
        if (j && j.countryCode) return resolve(j);
      } catch (e) {}
      lastError = String(err || `HTTP ${res && res.status}`);
      resolve(null);
    });
  });
}

async function lookup(policy) {
  for (const [url, parse] of SOURCES) {
    const j = await request(url, parse, policy);
    if (j) return j;
  }
  return null;
}

function place(j) {
  if (!j) return '查询失败';
  const flag = String.fromCodePoint(...[...j.countryCode].map(c => 127397 + c.charCodeAt(0)));
  return `${flag} ${j.city || j.regionName || j.country}`;
}

(async () => {
  const exit = await nodeName(group);
  let entry = args.entry && args.entry !== 'auto' ? args.entry : await underlying(exit) || await fromProfile([exit, group]);
  if (!entry) {
    return $done({ title: `代理链 · ${exit}`, content: '配置里没找到 underlying-proxy，请确认节点已设链式代理，或手动填 entry', icon: 'link', 'icon-color': '#FF9500' });
  }
  const via = entry;
  entry = await nodeName(via);
  // 读不到组内节点时，仍用组名发请求
  const from = via === entry ? via : `${via}（${entry}）`;
  const [a, b] = await Promise.all([lookup(entry), lookup(exit)]);
  $done({
    title: `代理链 · ${exit}`,
    content: (a ? '' : `入口错误: ${lastError}\n`) + `节点: ${from} ➜ ${b ? b.isp : '查询失败'}\nIP: ${mask(a)} ➜ ${mask(b, ['🌙', '⭐', '🔮'])}\n位置: ${place(a)} ➜ ${place(b)}\n运营商: ${a ? a.isp : '查询失败'} ➜ ${b ? b.isp : '查询失败'}`,
    icon: 'link',
    'icon-color': a && b ? '#34C759' : '#FF3B30'
  });
})().catch(e => $done({ title: '代理链检测出错', content: String(e) }));

import { pathToFileURL } from 'node:url';

const github = 'https://api.github.com';
const siteRepo = 'Malyshrush/kliker-blocks-site';
const projectRepo = 'Malyshrush/kliker-blocks';
const statePath = 'monitor/download-counts.json';
const assetPattern = /^KlikerBlocks-(Setup|Portable)-(\d+\.\d+\.\d+)-(x64|x86)\.(exe|zip)$/;

export function snapshot(releases) {
  const result = {};
  for (const release of releases) {
    if (release.draft || release.prerelease || !Array.isArray(release.assets)) continue;
    for (const asset of release.assets) {
      const match = assetPattern.exec(asset.name || '');
      if (!match || (match[1] === 'Setup' ? match[4] !== 'exe' : match[4] !== 'zip')) continue;
      if (!Number.isSafeInteger(asset.id) || !Number.isSafeInteger(asset.download_count) || asset.download_count < 0)
        throw new Error('Invalid public asset count');
      result[String(asset.id)] = { count: asset.download_count, name: asset.name };
    }
  }
  if (!Object.keys(result).length) throw new Error('No matching release assets');
  return result;
}

export function changes(previous, current) {
  const result = [];
  for (const [id, item] of Object.entries(current)) {
    const before = previous[id]?.count ?? 0;
    if (!Number.isSafeInteger(before) || before < 0) throw new Error('Invalid saved count');
    if (item.count > before) result.push({name:item.name, count:item.count-before});
  }
  return result;
}

export async function run({ env = process.env, request = fetch } = {}) {
  const token = env.TELEGRAM_BOT_TOKEN, chat = env.TELEGRAM_CHAT_ID, gh = env.GITHUB_TOKEN;
  if (!token || !chat) { console.log('Download notifications are not configured.'); return; }
  if (!gh || !/^\d{5,20}:[A-Za-z0-9_-]{20,}$/.test(token) || !/^(-?\d{1,20}|@[A-Za-z][A-Za-z0-9_]{4,31})$/.test(chat))
    throw new Error('Invalid monitor configuration');
  const headers = { 'User-Agent':'KlikerBlocks-download-monitor', 'Accept':'application/vnd.github+json', 'Authorization':`Bearer ${gh}` };
  const get = async url => {
    let response;
    try { response = await request(url, {headers, signal:AbortSignal.timeout(30000)}); }
    catch { throw new Error('GitHub request failed'); }
    if (!response.ok) throw new Error(`GitHub request failed (${response.status})`);
    return response.json();
  };
  const releases = [];
  for (let page=1; page<=10; page++) {
    const batch = await get(`${github}/repos/${projectRepo}/releases?per_page=100&page=${page}`);
    if (!Array.isArray(batch)) throw new Error('Invalid releases response');
    releases.push(...batch);
    if (batch.length < 100) break;
    if (page === 10) throw new Error('Release pagination limit reached');
  }
  const current = snapshot(releases);
  let stateResponse;
  try { stateResponse = await request(`${github}/repos/${siteRepo}/contents/${statePath}`, {headers,signal:AbortSignal.timeout(30000)}); }
  catch { throw new Error('GitHub state request failed'); }
  let previous = null, sha;
  if (stateResponse.status !== 404) {
    if (!stateResponse.ok) throw new Error('GitHub state request failed');
    const file = await stateResponse.json();
    sha = file.sha;
    try {
      const saved = JSON.parse(Buffer.from(file.content, 'base64').toString('utf8'));
      if (saved.version !== 1 || !saved.assets || typeof saved.assets !== 'object') throw new Error();
      previous = saved.assets;
    } catch { throw new Error('Saved monitor state is invalid'); }
  }
  const diff = previous ? changes(previous, current) : [];
  const total = Object.values(current).reduce((sum, item) => sum + item.count, 0);
  if (!previous || diff.length) {
    const text = previous
      ? 'Новые скачивания Kliker Blocks на GitHub (все источники): ' + diff.reduce((sum, item) => sum + item.count, 0) + '\n' + diff.map(item => `${item.name}: +${item.count}`).join('\n') + `\nВсего: ${total}`
      : `Уведомления о скачиваниях Kliker Blocks включены. Текущее число скачиваний файлов на GitHub: ${total}.`;
    let response;
    try { response = await request(`https://api.telegram.org/bot${token}/sendMessage`, {
      method:'POST', headers:{'Content-Type':'application/json'},
      body:JSON.stringify({chat_id:chat,text}), signal:AbortSignal.timeout(30000)
    }); } catch { throw new Error('Telegram notification request failed'); }
    let body;
    try { body = await response.json(); } catch { throw new Error('Telegram returned an invalid response'); }
    if (!response.ok || body.ok !== true) throw new Error('Telegram rejected the notification; check the bot and recipient permissions');
  }
  if (!previous || JSON.stringify(previous) !== JSON.stringify(current)) {
    const body = { message:'Update public download counters', content:Buffer.from(JSON.stringify({version:1,assets:current},null,2)+'\n').toString('base64'), branch:'main' };
    if (sha) body.sha = sha;
    let response;
    try { response = await request(`${github}/repos/${siteRepo}/contents/${statePath}`, {
      method:'PUT',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(30000)
    }); } catch { throw new Error('GitHub state update failed'); }
    if (!response.ok) throw new Error('GitHub state update failed');
  }
  console.log(previous ? `Download monitor checked ${Object.keys(current).length} files; changed: ${diff.length}.` : 'Download monitor baseline created.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  run().catch(() => { console.error('Download monitor failed. Check bot configuration and service availability.'); process.exitCode = 1; });

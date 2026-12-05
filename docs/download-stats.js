(() => {
  'use strict';
  const endpoint = 'https://api.github.com/repos/Malyshrush/kliker-blocks/releases/latest';
  let state = null;
  function render() {
    const ru = document.documentElement.lang !== 'en';
    for (const arch of ['x64', 'x86']) {
      const el = document.getElementById('download-count-' + arch);
      if (!el) continue;
      if (state === null) el.textContent = ru ? 'Получаем статистику GitHub…' : 'Loading GitHub download statistics…';
      else if (state === false) el.textContent = ru ? 'Статистика GitHub временно недоступна.' : 'GitHub download statistics are temporarily unavailable.';
      else {
        const n = new Intl.NumberFormat(ru ? 'ru' : 'en').format(state[arch]);
        el.textContent = ru ? `Скачиваний с GitHub: ${n} (все источники)` : `GitHub downloads: ${n} (all sources)`;
      }
    }
  }
  async function load() {
    try {
      const response = await fetch(endpoint, { headers: { Accept: 'application/vnd.github+json' } });
      if (!response.ok) throw new Error('GitHub API unavailable');
      const release = await response.json();
      const tag = release.tag_name;
      const link = document.getElementById('download-installer-x64');
      if (!/^v\d+\.\d+\.\d+$/.test(tag) || !link || !link.href.includes('/download/' + tag + '/')) throw new Error('Release mismatch');
      const counts = {};
      for (const arch of ['x64', 'x86']) {
        const names = [`KlikerBlocks-Setup-${tag.slice(1)}-${arch}.exe`, `KlikerBlocks-Portable-${tag.slice(1)}-${arch}.zip`];
        const assets = names.map(name => release.assets?.find(asset => asset.name === name));
        if (assets.some(asset => !asset || !Number.isSafeInteger(asset.download_count) || asset.download_count < 0)) throw new Error('Incomplete download counts');
        counts[arch] = assets.reduce((sum, asset) => sum + asset.download_count, 0);
      }
      state = counts;
    } catch { state = false; }
    render();
  }
  new MutationObserver(render).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
  render();
  load();
  setInterval(load, 5 * 60 * 1000);
})();

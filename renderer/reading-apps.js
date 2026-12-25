import { $, api, t, esc, icon, tool, dialog, actions, prefs, message } from './ui.js';

export function readerLabel({ name, bundleId }) {
  return `<span class="reader-icon" data-reader-icon="${esc(bundleId)}">${esc(Array.from(name)[0])}</span>
    <span class="reader-name"><strong>${esc(name)}</strong><small>${esc(bundleId)}</small></span>`;
}

// Resolve only icons visible in the picker. An unavailable icon leaves the initial.
export async function readerIcons(elements) {
  const nodes = [...elements];
  for (let start = 0; start < nodes.length; start += 16) {
    const batch = nodes.slice(start, start + 16).filter((node) => node.isConnected);
    if (!batch.length) continue;
    const images = await api.readerIcons(batch.map((node) => node.dataset.readerIcon)).catch(() => ({}));
    for (const node of batch) {
      const src = images?.[node.dataset.readerIcon];
      if (!node.isConnected || !src?.startsWith('data:image/png;base64,')) continue;
      const image = new Image();
      image.alt = '';
      image.src = src;
      node.replaceChildren(image);
    }
  }
}

export function readingAppPicker(ctx) {
  const added = new Set(prefs().visibleWordApps.map((app) => app.bundleId.toLowerCase()));
  const selected = new Map();
  const limit = 16 - added.size;
  const search = t('Search by name or bundle ID', '搜索应用名称或标识');
  const allow = t('Allow reading', '允许读取');
  dialog({
    title: t('Apps on this Mac', '此 Mac 上的应用'),
    className: 'reading-picker',
    body: `<div class="row">
      <label class="search-box">${icon('search')}<input type="search" id="readerSearch" aria-label="${search}" placeholder="${search}" autocomplete="off" spellcheck="false"></label>
      ${tool('refresh-cw', t('Rescan apps', '重新扫描应用'), 'id="rescanReaders"')}
    </div>
    <div class="spaced reader-summary"><span id="readerCount" role="status"></span>
      <button type="button" id="readerSelection" hidden></button>
    </div>
    <div id="installedReaders"></div>
    <p class="hint">${t('Only the selected foreground app can be read. Common browsers and sensitive apps are excluded.', '仅在所选应用位于前台时读取。已排除常见浏览器和敏感应用。')}</p>`,
    actions:
      `<button type="button" class="push" id="browseReader">${icon('folder')}${t('Browse…', '其他位置…')}</button>` +
      actions(allow),
    mount(modal) {
      const list = $('installedReaders'),
        query = $('readerSearch'),
        refresh = $('rescanReaders');
      const browse = $('browseReader'),
        status = $('readerCount'),
        filter = $('readerSelection');
      const ok = modal.querySelector('[type=submit]'),
        error = $('modalError');
      let apps = [],
        onlySelected = false,
        busy = false;
      const observer = new IntersectionObserver(
        (entries) => {
          const visible = entries.filter((entry) => entry.isIntersecting).map((entry) => entry.target);
          for (const node of visible) observer.unobserve(node);
          readerIcons(visible);
        },
        { root: list, rootMargin: '64px' },
      );
      modal.addEventListener(
        'close',
        () => {
          observer.disconnect();
          api.endReadingDiscovery().catch(() => {});
        },
        { once: true },
      );
      function sync() {
        const left = limit - selected.size;
        const shown = list.querySelectorAll('input').length;
        status.textContent = busy
          ? t('Scanning…', '正在扫描…')
          : onlySelected
            ? t(
                `${selected.size} selected from ${apps.length} apps`,
                `共 ${apps.length} 个应用，已选 ${selected.size} 个`,
              )
            : t(`${shown} available · Select up to ${limit}`, `可选 ${shown} 个 · 本次最多添加 ${limit} 个`);
        if (!left) status.textContent = t('16 app limit reached', '已达 16 个应用上限');
        ok.disabled = busy || !selected.size;
        ok.textContent = selected.size
          ? t(`Allow reading (${selected.size})`, `允许读取（${selected.size}）`)
          : allow;
        browse.disabled = busy || selected.size >= limit;
        refresh.disabled = busy;
        filter.hidden = !selected.size;
        filter.textContent = onlySelected
          ? t('Show all', '查看全部')
          : t(`${selected.size} selected`, `已选 ${selected.size} 个`);
        for (const field of list.querySelectorAll('input')) {
          field.disabled = busy || (!field.checked && selected.size >= limit);
        }
      }
      function render() {
        const term = query.value.trim().toLowerCase();
        const items = apps.filter(
          (app) =>
            (!onlySelected || selected.has(app.bundleId)) &&
            (app.name.toLowerCase().includes(term) || app.bundleId.toLowerCase().includes(term)),
        );
        observer.disconnect();
        list.classList.toggle('selected-only', onlySelected);
        list.innerHTML =
          items
            .map(
              (app) => `<label class="reader-app">
          ${readerLabel(app)}
          <input type="checkbox" data-install-id="${esc(app.bundleId)}" ${selected.has(app.bundleId) ? 'checked' : ''}>
        </label>`,
            )
            .join('') ||
          `<p class="reader-empty">${busy ? '' : term ? t('No matching apps', '没有匹配的应用') : t('No new apps found', '未找到可添加的应用')}</p>`;
        list.scrollTop = 0;
        list.querySelectorAll('[data-reader-icon]').forEach((node) => observer.observe(node));
        sync();
      }
      async function load(manual = false) {
        if (busy || modal.hasAttribute('aria-busy')) return;
        busy = true;
        error.hidden = true;
        if (!manual) {
          apps = [];
          render();
        } else sync();
        try {
          if (manual) {
            const app = await api.browseReadingApp();
            if (!app || !list.isConnected) return;
            if (added.has(app.bundleId.toLowerCase())) throw Error(t('App already added.', '已添加此应用。'));
            apps = [app, ...apps.filter((a) => a.bundleId !== app.bundleId)];
            selected.set(app.bundleId, app.name);
            query.value = '';
            onlySelected = false;
          } else {
            const result = await api.installedReadingApps();
            if (!list.isConnected) return;
            apps = result.filter((a) => !added.has(a.bundleId.toLowerCase()));
            for (const [id, name] of selected) {
              if (!apps.some((a) => a.bundleId === id && a.name === name)) selected.delete(id);
            }
          }
        } catch (e) {
          error.textContent = message(e);
          error.hidden = false;
          if (!manual) selected.clear();
        } finally {
          busy = false;
          if (!selected.size) onlySelected = false;
          if (list.isConnected) render();
        }
      }
      list.onchange = ({ target: field }) => {
        const id = field.dataset.installId;
        if (field.checked) selected.set(id, apps.find((a) => a.bundleId === id).name);
        else selected.delete(id);
        if (onlySelected) {
          if (!selected.size) onlySelected = false;
          render();
        } else sync();
      };
      filter.onclick = () => {
        onlySelected = !onlySelected;
        query.value = '';
        render();
      };
      query.oninput = render;
      refresh.onclick = () => load();
      browse.onclick = () => load(true);
      load();
    },
    async complete() {
      if (!selected.size) return false;
      const apps = await api.chooseReadingApp([...selected.keys()]);
      await ctx.save((s) => ({ visibleWordApps: [...s.visibleWordApps, ...apps] }));
    },
  });
}

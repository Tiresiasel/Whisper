import { randomUUID } from 'node:crypto';
import { activeSources, eligibleApp, validSources, permittedApps } from './visible-words.mjs';

// The native watcher may finish a read after a preference change. Rotate the
// generation before awaiting I/O, and recheck the current scope at ingestion.
export class ReadingSession {
  constructor(store, native, onChange = () => {}) {
    this.store = store;
    this.native = native;
    this.change = onChange;
    this.choices = new Map();
    this.installed = new Map();
    this.epoch = '';
    this.enabled = false;
    this.paused = false;
    this.failed = false;
  }
  access() {
    const readers = permittedApps(this.store.data.settings).map((app) => app.bundleId);
    return { readers };
  }
  // Only IDs and display names go to the picker. Scanning grants no access.
  candidate(app) {
    if (!eligibleApp(app) || typeof app.path !== 'string' || !app.path.startsWith('/')) return null;
    const id = app.bundleId.toLowerCase();
    if (!this.installed.has(id)) this.installed.set(id, app);
    const { name, bundleId } = this.installed.get(id);
    return { name, bundleId };
  }
  endDiscovery() {
    this.installed = new Map();
    this.choices.clear();
  }
  async discover() {
    this.endDiscovery();
    const current = this.installed;
    const { apps } = await this.native.request('installedReadingApps');
    if (current !== this.installed) return [];
    for (const app of apps) this.candidate(app);
    return [...current.values()]
      .map(({ name, bundleId }) => ({ name, bundleId }))
      .sort((a, b) => a.name.localeCompare(b.name) || a.bundleId.localeCompare(b.bundleId));
  }
  async browse(file) {
    const current = this.installed;
    const { apps } = await this.native.request('readingAppIdentities', { paths: [file] });
    return current === this.installed ? this.candidate(apps[0]) : null;
  }
  async select(ids) {
    if (!Array.isArray(ids) || !ids.length || ids.length > 16 || ids.some((id) => typeof id !== 'string'))
      return null;
    const current = this.installed;
    const found = ids.map((id) => current.get(id.toLowerCase()));
    if (!validSources(found)) return null;
    const { apps } = await this.native.request('readingAppIdentities', { paths: found.map((a) => a.path) });
    if (
      current !== this.installed ||
      !validSources(apps) ||
      apps.length !== found.length ||
      apps.some(
        (app, i) =>
          app.bundleId !== found[i].bundleId || app.name !== found[i].name || app.path !== found[i].path,
      )
    )
      return null;
    for (const app of apps) this.picked(app);
    return apps.map(({ name, bundleId }) => ({ name, bundleId }));
  }
  async icons(ids) {
    const saved = this.store.data.settings.visibleWordApps.map((app) => app.bundleId);
    const bundleIds = ids === undefined ? saved : ids;
    if (
      !Array.isArray(bundleIds) ||
      bundleIds.length > 16 ||
      bundleIds.some(
        (id) =>
          typeof id !== 'string' ||
          (!saved.includes(id) && this.installed.get(id.toLowerCase())?.bundleId !== id),
      )
    )
      return {};
    return bundleIds.length ? this.native.request('readerIcons', { bundleIds }) : {};
  }
  picked(app) {
    if (!eligibleApp(app)) return false;
    this.choices.set(app.bundleId, app.name);
    return true;
  }
  validate(next) {
    const apps = next.visibleWordApps;
    if (next.learnVisibleWords && this.store.reading.unavailable)
      throw Error('Reading cache unavailable. Check local storage and restart Whisper.');
    if (
      !validSources(apps) ||
      apps.some(
        (app) =>
          this.choices.get(app.bundleId) !== app.name &&
          !this.store.data.settings.visibleWordApps.some(
            (old) => old.bundleId === app.bundleId && old.name === app.name,
          ),
      )
    )
      throw Error('Select an eligible application.');
    if (next.learnVisibleWords && !apps.length) throw Error('Select an app before enabling reading.');
    next.visibleWordApps = apps.map(({ name, bundleId, enabled }) => ({
      name,
      bundleId,
      ...(enabled === false ? { enabled: false } : {}),
    }));
  }
  get status() {
    if (!activeSources(this.store.data.settings).length) return 'off';
    return this.paused ? 'paused' : this.failed || !this.enabled ? 'unavailable' : 'on';
  }
  stop() {
    clearTimeout(this.timer);
    this.enabled = false;
    this.epoch = '';
  }
  disconnected() {
    // Cleanup belongs to the local book and must survive helper restarts.
    this.epoch = '';
    this.enabled = false;
    this.store.reading.setPaused(true);
  }
  scheduleExpiry() {
    clearTimeout(this.timer);
    const expiry = this.store.reading.expiry;
    if (!Number.isFinite(expiry)) return;
    this.timer = setTimeout(
      async () => {
        try {
          await this.store.reading.sync();
          this.scheduleExpiry();
          this.change();
        } catch {
          this.failed = true;
          this.change();
        }
      },
      Math.max(1000, expiry - Date.now() + 1),
    );
    this.timer.unref();
  }
  async configure({ clear = false } = {}) {
    const wasWatching = !!this.epoch;
    this.stop();
    this.choices.clear();
    const sources = activeSources(this.store.data.settings);
    if (!sources.length) this.paused = false;
    // A cached word is eligible only while the current native watch is confirmed.
    this.store.reading.setPaused(this.paused || sources.length > 0);
    const apps = this.paused ? [] : sources.map((item) => item.bundleId);
    this.failed = false;
    const epoch = randomUUID();
    if (apps.length) this.epoch = epoch;
    try {
      const native =
        apps.length || wasWatching
          ? this.native.request('readingSources', {
              apps,
              epoch,
              until: this.store.data.settings.readingReviewUntil || 0,
            })
          : null;
      const cleanup = clear ? this.store.reading.clear() : this.store.reading.sync();
      const [result] = await Promise.all([native, cleanup]);
      if (this.epoch === epoch) {
        this.enabled = result?.enabled === true;
        this.store.reading.setPaused(!this.enabled);
      }
    } catch (error) {
      if (this.epoch === epoch || !apps.length) this.failed = true;
      throw error;
    } finally {
      this.scheduleExpiry();
    }
  }
  async setPaused(value) {
    this.paused = !!value;
    await this.configure();
    this.change();
  }
  async clear() {
    await this.configure({ clear: true });
    this.change();
  }
  async receive(event) {
    if (!this.enabled || !this.epoch || event.epoch !== this.epoch) return;
    try {
      const changed = await this.store.reading.observe(event);
      this.scheduleExpiry();
      if (changed && event.epoch === this.epoch) this.change();
    } catch {
      this.failed = true;
      await this.setPaused(true).catch(() => {
        this.change();
      });
    }
  }
}

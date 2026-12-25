import path from 'node:path';
import fs from 'node:fs/promises';
import { appKey, cleanProfile } from './writing-styles.mjs';

// Independent from history writes. Only explicit saves create or change this file.
// An absent app follows General dynamically, never a copied default.
export class WritingBook {
  constructor(dir, write) {
    this.file = path.join(dir, 'writing-prompts.json');
    this.write = write;
    this.queue = Promise.resolve();
    this.data = { version: 1, general: null, apps: {} };
    this.available = false;
    this.persisted = false;
  }

  async load(settings) {
    let stored;
    this.available = false;
    this.persisted = false;
    try {
      stored = JSON.parse(await fs.readFile(this.file, 'utf8'));
      this.persisted = true;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      const legacy = (prompt) =>
        typeof prompt === 'string' && prompt.trim() ? { type: 'legacy', prompt } : null;
      stored = {
        version: 1,
        general: legacy(settings.style),
        apps: Object.fromEntries(
          Object.entries(settings.appStyles || {})
            .filter(([id]) => appKey(id))
            .map(([id, value]) => [id, legacy(value)]),
        ),
      };
    }
    if (
      stored?.version !== 1 ||
      !stored.apps ||
      typeof stored.apps !== 'object' ||
      Array.isArray(stored.apps)
    )
      throw Error('Unknown writing preferences.');
    const apps = {};
    for (const [id, value] of Object.entries(stored.apps)) {
      const key = appKey(id);
      if (!key || Object.hasOwn(apps, key)) throw Error('Invalid writing app.');
      if (value !== null) apps[key] = cleanProfile(value, { loading: true });
    }
    this.data = { version: 1, general: cleanProfile(stored.general, { loading: true }), apps };
    this.available = true;
  }

  profiles() {
    if (!this.available) throw Error('Writing preferences unavailable.');
    return structuredClone(this.data);
  }

  resolve(bundleId) {
    if (!this.available) return null;
    const key = appKey(bundleId);
    return Object.hasOwn(this.data.apps, key) ? this.data.apps[key] : this.data.general;
  }

  legacyFor(bundleId) {
    // Until the first explicit save, the original local settings remain authoritative.
    if (!this.persisted || !this.available) return undefined;
    const selected = this.resolve(bundleId);
    return selected?.type === 'legacy' ? selected.prompt : '';
  }

  save(id, value) {
    const task = this.queue.then(async () => {
      const key = appKey(id);
      if (!key && id !== '') throw Error('Invalid writing app.');
      const next = this.profiles();
      const profile = cleanProfile(value);
      if (!key) next.general = profile;
      else if (profile) next.apps[key] = profile;
      else delete next.apps[key];
      await this.write(this.file, next);
      this.data = next;
      this.persisted = true;
      return this.profiles();
    });
    this.queue = task.catch(() => {});
    return task;
  }
}

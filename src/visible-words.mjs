import fs from 'node:fs/promises';
import path from 'node:path';
import { sensitive } from './lexicon.mjs';
import { wordID } from './vocabulary.mjs';
import { vocabularyScope } from './writing-context.mjs';

const limit = 384,
  day = 86400000,
  spacing = 300000;
const blocked =
  /whisperdesk|password|keychain|bitwarden|keepass|lastpass|dashlane|agilebits|protonpass|1password|vault|authenticator|wallet|banking|apple\.(?:security|systempreferences|loginwindow|terminal|finder|screencapture)|terminal|iterm|wezterm|alacritty|ghostty|remotedesktop|screen.?sharing|teamviewer|anydesk|vncviewer|safari|chrome|chromium|firefox|browser|vivaldi|brave|opera\.|microsoft\.edge|mozilla\.|orion|duckduckgo/i;
export function eligibleApp(app) {
  return (
    !!app &&
    (app.enabled === undefined || typeof app.enabled === 'boolean') &&
    typeof app.bundleId === 'string' &&
    /^(?=.{3,120}$)[a-z0-9_-]+(?:\.[a-z0-9_-]+)+$/i.test(app.bundleId) &&
    typeof app.name === 'string' &&
    app.name.length <= 64 &&
    !!app.name.trim() &&
    !/[<>\p{Cc}\p{Cf}]/u.test(app.name) &&
    !blocked.test(app.bundleId + ' ' + app.name) &&
    !/密码|钥匙串|银行|钱包|终端|浏览器|远程桌面/.test(app.name) &&
    !!vocabularyScope(app)
  );
}
export function validSources(apps) {
  return (
    Array.isArray(apps) &&
    apps.length <= 16 &&
    apps.every(eligibleApp) &&
    new Set(apps.map(vocabularyScope)).size === apps.length
  );
}
// App permission is independent of the three feature switches. Missing,
// malformed and empty lists grant no access.
export function permittedApps(settings) {
  return validSources(settings.visibleWordApps)
    ? settings.visibleWordApps.filter((app) => app.enabled !== false)
    : [];
}
export function mayRead(settings, context) {
  return (
    typeof context?.reader === 'string' &&
    !!context.reader &&
    permittedApps(settings).some((app) => app.bundleId.toLowerCase() === context.reader.toLowerCase())
  );
}
function savedSources(settings) {
  return settings.learnVisibleWords === true &&
    settings.learnFrequentWords === true &&
    settings.retentionDays !== -1 &&
    validSources(settings.visibleWordApps)
    ? settings.visibleWordApps
    : [];
}
export function activeSources(settings, now = Date.now()) {
  if (settings.readingReviewUntil && now >= settings.readingReviewUntil) return [];
  return savedSources(settings).filter((app) => app.enabled !== false);
}
function safeTerm(term) {
  if (
    typeof term !== 'string' ||
    term.length > 32 ||
    sensitive.test(term) ||
    /(?:token|key|secret|passwd|bearer|password|passcode|auth|credential|cookie|session|cipher|vault|login|email|otp|proxy|recovery|验证码|口令|助记词|密码|安全码|银行|证件|身份证|邮箱|地址|电话)/i.test(
      term,
    )
  )
    return false;
  return (
    /^(?:[\u3400-\u9fff]{2,8}|[A-Z]{2,10}|[A-Za-z][a-zA-Z]{2,22}(?: [A-Z][a-z]{1,14})?)$/u.test(term) &&
    !/^(?:https?|www|token|auth|secret|session|signin|logout|keychain|account|login|config|localhost|javascript|undefined|security|email|private|settings|cancel|copy|paste|search|delete|default|home|open|close|view|save|submit|new|file|edit|window|tools|help|more|password|设置|搜索|复制|取消|关闭|登录|退出)$/i.test(
      term,
    )
  );
}

// Keep only compact counts. No source text, window title, screenshot, or
// view fingerprint goes to disk. Pending spellings are represented by hashes.
export class ReadingBook {
  constructor(dir, data, write) {
    this.file = path.join(dir, 'reading-words.json');
    this.data = data;
    this.write = write;
    this.rows = new Map();
    this.views = new Map();
    this.queue = Promise.resolve();
    this.version = 0;
    this.dirty = false;
    this.expiry = Infinity;
  }
  sources(retain = false, now = Date.now()) {
    const { settings } = this.data();
    const apps = retain ? savedSources(settings) : activeSources(settings, now);
    return new Map(apps.map((a) => [vocabularyScope(a), a.name]));
  }
  age() {
    const days = this.data().settings.retentionDays;
    return (days > 0 ? Math.min(14, days) : 14) * day;
  }
  async load() {
    if (!this.sources(true).size) {
      await fs.rm(this.file, { force: true });
      return;
    }
    try {
      const stats = await fs.lstat(this.file);
      if (!stats.isFile()) throw Error('Unavailable reading cache');
      if (stats.size > 192 * 1024) throw new SyntaxError('Oversized reading cache');
      const rows = JSON.parse(await fs.readFile(this.file, 'utf8'));
      if (!Array.isArray(rows) || rows.length > limit) throw new SyntaxError('Invalid reading cache');
      for (const row of rows) {
        if (
          !row ||
          !/^freq-[0-9a-f]{64}$/.test(row.id) ||
          !Array.isArray(row.times) ||
          (row.term !== undefined && (!safeTerm(row.term) || wordID(row.term) !== row.id))
        ) {
          this.dirty = true;
          continue;
        }
        this.rows.set(row.scope + '/' + row.id, {
          scope: row.scope,
          id: row.id,
          times: row.times,
          term: row.term,
        });
      }
    } catch (error) {
      if (error.code === 'ENOENT') return;
      if (!(error instanceof SyntaxError)) throw error;
      this.rows.clear();
      this.dirty = true;
    }
    await this.sync();
  }
  trim(now = Date.now()) {
    const allowed = this.sources(true),
      age = this.age(),
      forgotten = new Set(this.data().forgottenWords);
    this.expiry = Infinity;
    for (const scope of this.views.keys()) if (!allowed.has(scope)) this.views.delete(scope);
    for (const [key, row] of this.rows) {
      const valid = [];
      for (const stamp of row.times) {
        if (
          Number.isSafeInteger(stamp) &&
          stamp > now - age &&
          stamp <= now &&
          (!valid.length || stamp - valid.at(-1) >= spacing)
        )
          valid.push(stamp);
      }
      if (!allowed.has(row.scope) || !valid.length || forgotten.has(row.id)) {
        this.rows.delete(key);
        this.dirty = true;
        continue;
      }
      if (valid.length !== row.times.length || valid.length > 8) {
        row.times = valid.slice(-8);
        this.dirty = true;
      }
      if (row.times.length < 3 && row.term) {
        delete row.term;
        this.dirty = true;
      }
      this.expiry = Math.min(this.expiry, row.times[0] + age);
    }
    if (this.dirty) this.version++;
  }
  persist() {
    if (!this.dirty) return this.queue;
    this.dirty = false;
    const snapshot = structuredClone([...this.rows.values()]);
    this.queue = this.queue
      .catch(() => {})
      .then(() => (snapshot.length ? this.write(this.file, snapshot, 0) : fs.rm(this.file, { force: true })))
      .catch((error) => {
        this.dirty = true;
        throw error;
      });
    return this.queue;
  }
  async sync(now = Date.now()) {
    this.trim(now);
    await this.persist();
  }
  async clear() {
    this.rows.clear();
    this.views.clear();
    this.dirty = true;
    this.version++;
    this.expiry = Infinity;
    await this.persist();
  }
  setPaused(paused) {
    if (!!this.paused === !!paused) return;
    this.paused = paused;
    this.version++;
  }
  qualified(now = Date.now()) {
    if (this.expiry <= now) this.trim(now);
    if (this.paused || this.data().settings.readingReviewUntil) return [];
    const sources = this.sources();
    return [...this.rows.values()]
      .filter((row) => row.term && sources.has(row.scope))
      .map((row) => ({
        term: row.term,
        scope: row.scope,
        name: sources.get(row.scope),
        count: row.times.length,
        last: row.times.at(-1),
      }));
  }
  async observe(event, now = Date.now()) {
    if (
      this.paused ||
      typeof event?.bundleId !== 'string' ||
      typeof event.view !== 'string' ||
      !event.view ||
      event.view.length > 32 ||
      !Array.isArray(event.terms) ||
      !event.terms.length ||
      event.terms.length > 24
    )
      return false;
    const scope = vocabularyScope(event);
    if (!this.sources(false, now).has(scope)) return false;
    const views = this.views.get(scope) || [];
    if (views.includes(event.view)) return false;
    this.views.set(scope, [...views.slice(-23), event.view]);
    this.trim(now);
    const forgotten = new Set(this.data().forgottenWords);
    let changed = false;
    for (const term of event.terms) {
      if (!safeTerm(term)) continue;
      const id = wordID(term);
      if (forgotten.has(id)) continue;
      const key = scope + '/' + id;
      const row = this.rows.get(key) || { scope, id, times: [] };
      if (row.times.length && now - row.times.at(-1) < spacing) continue;
      row.times = [...row.times.slice(-7), now];
      if (row.times.length >= 3) {
        row.term = term;
        changed = true;
      }
      this.rows.set(key, row);
      this.expiry = Math.min(this.expiry, row.times[0] + this.age());
      this.dirty = true;
    }
    if (this.rows.size > limit) {
      // A long sequence of equally new terms must not evict every previous
      // candidate just before its next sighting. Tie-break stably within a day.
      const oldest = [...this.rows.entries()].sort(
        ([, a], [, b]) =>
          a.times.length - b.times.length ||
          Math.floor(a.times.at(-1) / day) - Math.floor(b.times.at(-1) / day) ||
          a.id.localeCompare(b.id),
      );
      for (const [key] of oldest.slice(0, this.rows.size - limit)) {
        if (this.rows.get(key).term) changed = true;
        this.rows.delete(key);
      }
    }
    if (changed) this.version++;
    await this.persist();
    return changed;
  }
}

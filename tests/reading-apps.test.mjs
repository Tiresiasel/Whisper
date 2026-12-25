import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/core.mjs';
import { ReadingSession } from '../src/reading-session.mjs';

const a = { name: 'Books', bundleId: 'org.example.Book', path: '/Applications/Books.app' };
const b = { name: 'Reader', bundleId: 'org.example.Read', path: '/Other/Reader.app' };
const project = ({ name, bundleId }) => ({ name, bundleId });
function setup(installed) {
  const store = new Store('unused');
  const n = {
    installed,
    async request(command, payload) {
      if (command === 'installedReadingApps') return { apps: this.installed };
      if (command === 'readingAppIdentities')
        return {
          apps: payload.paths.map((path) => this.installed.find((x) => x.path === path)).filter(Boolean),
        };
      if (command === 'readerIcons') return { requested: payload.bundleIds };
      throw Error('Discovery should not read content or start an observer');
    },
  };
  return { store, n, session: new ReadingSession(store, n) };
}

test('discovery is local, case-insensitive, deduplicated, private and separate from consent', async () => {
  const { session, store } = setup([
    b,
    a,
    { ...a, bundleId: a.bundleId.toLowerCase(), name: 'Second Copy' },
    { ...b, name: 'Password Manager' },
    { ...a, bundleId: 'com.apple.Safari' },
    { ...a, name: '<script>' },
    { ...a, path: undefined },
  ]);
  assert.deepEqual(await session.discover(), [project(a), project(b)]);
  assert.deepEqual(session.access().readers, []);
  assert.deepEqual(store.data.settings.visibleWordApps, []);
  assert.throws(() => session.validate({ visibleWordApps: [project(a)] }));
  assert.equal(await session.select([a.bundleId, a.bundleId.toLowerCase()]), null);
  assert.equal(await session.select(['org.example.unknown']), null);
  assert.deepEqual(await session.icons(['org.example.unknown']), {});
  assert.deepEqual(await session.icons([b.bundleId]), { requested: [b.bundleId] });
  const apps = await session.select([b.bundleId, a.bundleId]);
  assert.deepEqual(apps, [project(b), project(a)]);
  assert.deepEqual(session.access().readers, []);
  const settings = { ...store.data.settings, visibleWordApps: apps };
  session.validate(settings);
  store.data.settings = settings;
  session.endDiscovery();
  assert.deepEqual(session.access().readers, [b.bundleId, a.bundleId]);
  assert.equal(session.installed.size, 0);
  assert.equal(await session.select([b.bundleId]), null);
  assert.deepEqual(await session.icons([a.bundleId]), { requested: [a.bundleId] });
});

test('stale selections, changed bundles, and partially missing batches cannot grant access', async () => {
  const { session, n } = setup([a, b]);
  await session.discover();
  n.installed = [a];
  assert.equal(await session.select([a.bundleId, b.bundleId]), null);
  assert.throws(() => session.validate({ visibleWordApps: [project(a)] }));
  n.installed = [{ ...a, name: 'Different' }];
  assert.equal(await session.select([a.bundleId]), null);
  n.installed = [{ ...a, bundleId: 'org.example.New' }];
  assert.equal(await session.select([a.bundleId]), null);
  assert.deepEqual(await session.discover(), n.installed.map(project));
  assert.deepEqual(session.access().readers, []);
  n.installed = [b];
  assert.deepEqual(await session.browse(b.path), project(b));
  assert.equal(await session.browse(a.path), null);
  assert.equal(await session.select([a.bundleId]), null);
  assert.deepEqual(await session.select([b.bundleId]), [project(b)]);
  assert.throws(() => session.validate({ visibleWordApps: [{ ...project(b), name: 'Forged name' }] }));
});

test('closing the picker invalidates an unfinished scan and pending selection', async () => {
  const { session, n } = setup([a]);
  const scan = session.discover();
  session.endDiscovery();
  assert.deepEqual(await scan, []);
  assert.equal(session.installed.size, 0);
  await session.discover();
  const select = session.select([a.bundleId]);
  session.endDiscovery();
  assert.equal(await select, null);
  assert.throws(() => session.validate({ visibleWordApps: [project(a)] }));
  n.installed = [b];
  assert.deepEqual(await session.discover(), [project(b)]);
});

test('the number of installed apps is independent of the number of allowed apps', async () => {
  const apps = Array.from({ length: 64 }, (_, i) => ({
    name: 'Example ' + i,
    bundleId: 'org.example.App' + i,
    path: '/Applications/Example' + i + '.app',
  }));
  const { session } = setup(apps);
  assert.equal((await session.discover()).length, 64);
  assert.equal(await session.select(apps.slice(0, 17).map((a) => a.bundleId)), null);
  assert.deepEqual(await session.select([apps.at(-1).bundleId]), [project(apps.at(-1))]);
  assert.deepEqual(session.access().readers, []);
});

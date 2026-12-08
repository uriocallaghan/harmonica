const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function setup() {
  const handlers = {};
  const entries = new Map();
  const base = 'https://example.test/instrument/';
  let online = true;
  let hang = false;
  let requests = 0;
  const pending = [];
  const key = request => new URL(typeof request === 'string' ? request : request.url, base).href;
  const cache = {
    match: async request => entries.get(key(request)),
    put: async (request, response) => { entries.set(key(request), response); },
    addAll: async files => { for (const file of files) entries.set(key(file), { body: `installed ${file.url}`, reload: file.cache === 'reload' }); }
  };
  const self = {
    registration: { scope: base },
    addEventListener: (type, handler) => { handlers[type] = handler; }
  };
  self.skipWaiting = () => {};
  vm.runInNewContext(fs.readFileSync('sw.js', 'utf8'), {
    self, URL, console,
    Request: class { constructor(url, options = {}) { this.url = url; this.cache = options.cache; } },
    caches: { open: async () => cache },
    fetch: async request => {
      requests++;
      if (hang) return new Promise(() => {});
      if (!online) throw new Error('offline');
      return { ok: true, body: `fresh ${request.url}`, clone() { return { ...this }; } };
    }
  });
  async function fetchThroughWorker(path, mode = 'same-origin') {
    let response;
    handlers.fetch({
      request: { url: new URL(path, base).href, mode, method: 'GET' },
      respondWith: promise => { response = promise; },
      waitUntil: promise => { pending.push(promise); }
    });
    return response && await response;
  }
  async function install() {
    let done;
    handlers.install({ waitUntil: promise => { done = promise; } });
    await done;
  }
  const settle = () => Promise.all(pending.splice(0));
  return { entries, key, fetchThroughWorker, install, settle, setOnline: value => { online = value; }, setHang: value => { hang = value; }, requests: () => requests };
}

test('cached files are served at once, even when the network hangs', async () => {
  const app = setup();
  await app.install();
  app.setHang(true);
  for (const file of ['./app.js', './reed-processor.js', './style.css']) {
    const response = await Promise.race([
      app.fetchThroughWorker(file),
      new Promise(resolve => setTimeout(() => resolve('timed out'), 50))
    ]);
    assert.equal(response.body, `installed ${file}`);
  }
  const page = await app.fetchThroughWorker('./', 'navigate');
  assert.equal(page.body, 'installed ./index.html');
});

test('served files are refreshed in the background for the next launch', async () => {
  const app = setup();
  await app.install();
  assert.equal((await app.fetchThroughWorker('./app.js')).body, 'installed ./app.js');
  await app.settle();
  assert.equal(app.entries.get(app.key('./app.js')).body, 'fresh https://example.test/instrument/app.js');
  assert.equal((await app.fetchThroughWorker('./app.js')).body, 'fresh https://example.test/instrument/app.js');
});

test('files that are not cached yet come from the network', async () => {
  const app = setup();
  assert.equal((await app.fetchThroughWorker('./app.js')).body, 'fresh https://example.test/instrument/app.js');
  app.setOnline(false);
  assert.equal((await app.fetchThroughWorker('./app.js')).body, 'fresh https://example.test/instrument/app.js');
});

test('offline navigation with a query uses the cached page', async () => {
  const app = setup();
  app.entries.set(app.key('./index.html'), { body: 'page' });
  app.setOnline(false);
  assert.equal((await app.fetchThroughWorker('./?installed', 'navigate')).body, 'page');
});

test('installing downloads every file fresh, the reed engine included', async () => {
  const app = setup();
  await app.install();
  for (const file of ['./index.html', './app.js', './reed-processor.js', './style.css']) {
    assert.ok(app.entries.get(app.key(file))?.reload, `${file} bypasses the HTTP cache`);
  }
  assert.ok([...app.entries.keys()].every(url => !url.includes('/samples/')));
  app.setOnline(false);
  assert.equal((await app.fetchThroughWorker('./reed-processor.js')).body, 'installed ./reed-processor.js');
});

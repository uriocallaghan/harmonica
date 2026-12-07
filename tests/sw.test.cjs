const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function setup() {
  const handlers = {};
  const entries = new Map();
  const base = 'https://example.test/instrument/';
  let online = true;
  let requests = 0;
  const key = request => new URL(typeof request === 'string' ? request : request.url, base).href;
  const cache = {
    match: async request => entries.get(key(request)),
    put: async (request, response) => { entries.set(key(request), response); },
    addAll: async files => { for (const file of files) entries.set(key(file), { body: `installed ${file}` }); }
  };
  const self = {
    registration: { scope: base },
    addEventListener: (type, handler) => { handlers[type] = handler; }
  };
  self.skipWaiting = () => {};
  vm.runInNewContext(fs.readFileSync('sw.js', 'utf8'), {
    self, URL, console,
    caches: { open: async () => cache },
    fetch: async request => {
      requests++;
      if (!online) throw new Error('offline');
      return { ok: true, body: `fresh ${request.url}`, clone() { return { ...this }; } };
    }
  });
  async function fetchThroughWorker(path, mode = 'same-origin') {
    let response;
    handlers.fetch({
      request: { url: new URL(path, base).href, mode, method: 'GET' },
      respondWith: promise => { response = promise; }
    });
    return response && await response;
  }
  async function install() {
    let done;
    handlers.install({ waitUntil: promise => { done = promise; } });
    await done;
  }
  return { entries, key, fetchThroughWorker, install, setOnline: value => { online = value; }, requests: () => requests };
}

test('interface files refresh online and fall back to the updated offline copy', async () => {
  const app = setup();
  app.entries.set(app.key('./app.js'), { body: 'old' });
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

test('installing caches the reed engine so the instrument plays offline', async () => {
  const app = setup();
  await app.install();
  assert.ok(app.entries.has(app.key('./reed-processor.js')));
  assert.ok([...app.entries.keys()].every(url => !url.includes('/samples/')));
  app.setOnline(false);
  assert.equal((await app.fetchThroughWorker('./reed-processor.js')).body, 'installed ./reed-processor.js');
});

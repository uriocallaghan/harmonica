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
    put: async (request, response) => { entries.set(key(request), response); }
  };
  const self = {
    registration: { scope: base },
    addEventListener: (type, handler) => { handlers[type] = handler; }
  };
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
  return { entries, key, fetchThroughWorker, setOnline: value => { online = value; }, requests: () => requests };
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

test('cached samples play without a network request', async () => {
  const app = setup();
  app.entries.set(app.key('./samples/A3.mp3'), { body: 'sample' });
  assert.equal((await app.fetchThroughWorker('./samples/A3.mp3')).body, 'sample');
  assert.equal(app.requests(), 0);
});

// Apache-2.0
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { exportPKCS8, generateKeyPair, jwtVerify } from 'jose';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';
import { browser, clientHost, until } from './fixtures/client-browser.js';

const origin = 'https://flo-ari-prombee-feedback.prombee-fixture.workers.dev';
const target = '/repos/Flo-Ari/Prombee/issues/27';
const endpoint = '/v2/apps/prombee/feedback';
const id = 'a'.repeat(32);
const body = '  设置建议 😃\nrepo=elsewhere&issue=99\n末行  \n';
const repositoryId = 1447940903;
const token = 'ghs_installation_fixture';
const { privateKey, publicKey } = await generateKeyPair('RS256', { extractable: true });
const script = (await build({
  stdin: {
    contents: `
      export { default, FeedbackLedger } from './build/index.js';
      import { FeedbackLedger } from './build/index.js';
      import { DurableObject } from 'cloudflare:workers';
      export class TestLedger extends DurableObject {
        constructor(ctx, env) {
          super(ctx, env);
          this.storage = ctx.storage.kv;
          this.ledger = new FeedbackLedger(ctx, env);
        }
        fetch(request) { return this.ledger.fetch(request); }
        read(key) { return JSON.stringify(this.storage.get(key)); }
        put(key, value) { this.storage.put(key, value); }
      }
    `,
    resolveDir: fileURLToPath(new URL('.', import.meta.url)),
  },
  bundle: true, format: 'esm', write: false, external: ['cloudflare:workers', '*.wasm'],
})).outputFiles[0].text;
const bindings = {
  GITHUB_APP_CLIENT_ID: 'Iv1.fixture',
  GITHUB_APP_PRIVATE_KEY: await exportPKCS8(privateKey),
  GITHUB_INSTALLATION_ID: '23',
  FEEDBACK_ORIGIN: origin,
  FEEDBACK_ANONYMOUS_ENABLED: 'true',
};

async function fixture(t, { post = () => new Response(null, { status: 201 }), list = () => Response.json([]),
  mintStatus = () => 201, config = {}, direct = false } = {}) {
  const persistence = await mkdtemp(join(tmpdir(), 'prombee-feedback-test-'));
  const upstreamErrors = [];
  const calls = [];
  let mf;
  function start() {
    mf = new Miniflare(convertV4MiniflareOptions({
      name: 'fixture-worker', modules: [
        { type: 'ESModule', path: 'build/fixture.js', contents: script },
        { type: 'CompiledWasm', path: 'build/index_bg.wasm' },
      ], compatibilityDate: '2026-12-01',
      durableObjects: { FEEDBACK: { className: direct ? 'FeedbackLedger' : 'TestLedger', useSQLite: true } },
      resourcePersistencePath: persistence,
      ratelimits: { FEEDBACK_REQUESTS: { namespace_id: String(repositoryId), simple: { limit: 12, period: 60 } } },
      bindings: { ...bindings, ...config },
      outboundService: async request => {
        const authorization = request.headers.get('Authorization');
        const url = new URL(request.url);
        try {
          assert.equal(url.origin, 'https://api.github.com');
          assert.equal(request.headers.get('X-GitHub-Api-Version'), '2026-03-10');
          if (url.pathname === '/app/installations/23/access_tokens') {
            assert.equal(request.method, 'POST');
            await jwtVerify(authorization.slice('Bearer '.length), publicKey, { issuer: 'Iv1.fixture', algorithms: ['RS256'] });
            assert.deepEqual(await request.json(), { repository_ids: [repositoryId], permissions: { issues: 'write' } });
            calls.push({ kind: 'mint' });
            return Response.json({ token }, { status: mintStatus() });
          }
          assert.equal(url.pathname, target + '/comments');
          assert.equal(authorization, 'Bearer ' + token);
          if (request.method === 'GET') {
            calls.push({ kind: 'list' });
            assert.equal(url.searchParams.get('per_page'), '100');
            assert.ok(Number.isFinite(Date.parse(url.searchParams.get('since'))));
            return await list(url);
          }
          assert.equal(request.method, 'POST');
          assert.equal(url.search, '');
          const payload = await request.json();
          assert.deepEqual(Object.keys(payload), ['body']);
          assert.match(payload.body, /^<!-- prombee-feedback-v2:[0-9a-f-]{36} -->\n\n/);
          calls.push({ kind: 'post', text: payload.body.split('\n\n').slice(1).join('\n\n') });
          return await post(payload.body);
        } catch (error) {
          upstreamErrors.push(error);
          return new Response(null, { status: 500 });
        }
      },
    }));
  }
  start();
  t.after(async () => {
    await mf.dispose();
    await rm(persistence, { recursive: true, force: true });
    assert.deepEqual(upstreamErrors, []);
  });
  const dispatch = (path, init) => mf.dispatchFetch(new URL(path, origin), init);
  return {
    calls, dispatch,
    async restart() { await mf.dispose(); start(); },
    async read(key) {
      const ns = await mf.getDurableObjectNamespace('FEEDBACK');
      return JSON.parse(await ns.getByName(target).read(key));
    },
    async put(key, value) {
      const ns = await mf.getDurableObjectNamespace('FEEDBACK');
      await ns.getByName(target).put(key, value);
    },
    send({ path = endpoint, key = id, payload = JSON.stringify({ body }), headers = {} } = {}) {
      return dispatch(path, { method: 'POST', body: payload, duplex: 'half',
        headers: { 'Idempotency-Key': key, 'Content-Type': 'application/json', ...headers } });
    },
  };
}

async function check(result, code, status, submissionId = id) {
  const response = await result;
  assert.equal(response.status, code, await response.clone().text());
  assert.deepEqual(await response.json(), { submissionId, status });
  return response;
}

test('installation identity posts unchanged text with a hidden receipt and deduplicates across restart', async t => {
  const f = await fixture(t);
  await f.put('operation:' + id, { actor: 41, hash: 'legacy-hash', status: 'sent' });
  assert.equal((await f.dispatch('/v2/healthz')).status, 200);
  await check(f.send(), 201, 'sent');
  await f.restart();
  await check(f.send(), 200, 'sent');
  await check(f.send({ payload: JSON.stringify({ body: 'changed' }) }), 409, 'conflict');
  assert.deepEqual(f.calls, [{ kind: 'mint' }, { kind: 'post', text: body }]);
});

test('rejects forged routing, old OAuth protocol, credentials and over-limit requests', async t => {
  const f = await fixture(t);
  for (const path of ['/v1/apps/prombee/feedback', '/v1/apps/prombee/auth/start', '/v1/apps/prombee/auth/session',
    '/v1/auth/github?code=fixture', '/healthz', '/v2/apps/bookee/feedback', endpoint + '?issue=27',
    'https://flo-ari-bookee-feedback.prombee-fixture.workers.dev' + endpoint]) {
    assert.equal((await f.send({ path })).status, 404, path);
  }
  assert.equal((await f.send({ headers: { Authorization: 'Bearer old-session' } })).status, 400);
  for (const field of ['issue', 'repo', 'url', 'application', 'installationId']) {
    assert.equal((await f.send({ payload: JSON.stringify({ body, [field]: 'other' }) })).status, 400);
  }
  assert.equal((await f.send({ key: 'invalid' })).status, 400);
  assert.equal((await f.send({ payload: JSON.stringify({ body: '中'.repeat(5462) }) })).status, 413);
  assert.equal((await f.send({ payload: '{"body":"abc"}' + ' '.repeat(100_000) })).status, 413);
  const stream = new ReadableStream({ start(controller) {
    controller.enqueue(new Uint8Array(100_001));
    controller.close();
  } });
  assert.equal((await f.send({ payload: stream })).status, 413);
  assert.equal((await f.send({ payload: '{"body":"\\ud800"}' })).status, 400);
  assert.deepEqual(f.calls, []);
});

test('requires a production-shaped configured origin, valid installation settings and an explicit switch', async t => {
  for (const config of [{ FEEDBACK_ORIGIN: 'https://another-worker.example.com' }, { GITHUB_INSTALLATION_ID: 'bad' },
    { GITHUB_APP_PRIVATE_KEY: '' }, { FEEDBACK_ANONYMOUS_ENABLED: 'false' }]) {
    const f = await fixture(t, { config });
    assert.equal((await f.dispatch('/v2/healthz')).status, 503);
    assert.equal((await f.send()).status, 503);
    assert.deepEqual(f.calls, []);
  }
});

test('parallel submissions with the same ID cannot launch a second write', async t => {
  const posted = Promise.withResolvers();
  const release = Promise.withResolvers();
  const f = await fixture(t, { post: async () => {
    posted.resolve();
    await release.promise;
    return new Response(null, { status: 201 });
  } });
  const first = f.send();
  await posted.promise;
  try {
    await check(f.send(), 202, 'retry');
    await check(f.send({ payload: JSON.stringify({ body: 'different' }) }), 409, 'conflict');
  } finally {
    release.resolve();
  }
  await check(first, 201, 'sent');
  await check(f.send(), 200, 'sent');
  assert.equal(f.calls.filter(call => call.kind === 'post').length, 1);
});

test('lost GitHub receipt reconciles via paginated reads after restart, with no second write', async t => {
  let comment;
  const f = await fixture(t, {
    post: text => {
      comment = text;
      return new Response(null, { status: 502 });
    },
    list: url => url.searchParams.get('page') === '1'
      ? Response.json([{ body: 'unrelated' }], { headers: { Link: '<https://api.github.com/fixed>; rel="next"' } })
      : Response.json([{ body: comment }]),
  });
  await check(f.send(), 202, 'retry');
  await f.restart();
  await check(f.send(), 202, 'retry');
  await check(f.send(), 202, 'retry'); // Cooldown prevents a new GitHub read.
  await new Promise(resolve => setTimeout(resolve, 5100));
  await check(f.send(), 200, 'sent');
  await check(f.send(), 200, 'sent');
  assert.deepEqual(f.calls.map(call => call.kind), ['mint', 'post', 'mint', 'list', 'mint', 'list']);
});

test('an absent comment or an unreadable upstream response leaves the write unconfirmed', async t => {
  const f = await fixture(t, { post: () => new Response(null, { status: 503 }) });
  await check(f.send(), 202, 'retry');
  await check(f.send(), 202, 'retry');
  assert.deepEqual(f.calls.map(call => call.kind), ['mint', 'post', 'mint', 'list']);
});

test('known non-writes allow retries and terminal rejects remain stable', async t => {
  let status = 401;
  let mint = 503;
  const f = await fixture(t, { mintStatus: () => mint, post: () => new Response(null, { status }) });
  await check(f.send(), 503, 'retry');
  mint = 201;
  await check(f.send(), 503, 'retry');
  status = 422;
  await check(f.send(), 422, 'rejected');
  await check(f.send(), 422, 'rejected');
  assert.deepEqual(f.calls.map(call => call.kind), ['mint', 'mint', 'post', 'mint', 'post']);
});

test('GitHub backoff applies to new submissions and a capped day still serves stored receipts', async t => {
  let status = 201;
  const f = await fixture(t, { post: () => new Response(null, { status, headers: { 'Retry-After': '90' } }) });
  await check(f.send(), 201, 'sent');
  status = 403;
  assert.equal((await f.send({ key: 'b'.repeat(32) })).headers.get('Retry-After'), '90');
  assert.equal((await f.send({ key: 'c'.repeat(32) })).status, 429);
  await f.put('v2:github-retry-after', 0);
  await f.put('v2:rate:day', { bucket: Math.floor(Date.now() / 86_400_000), count: 60 });
  await f.restart();
  await check(f.send(), 200, 'sent');
  assert.equal((await f.send({ key: 'd'.repeat(32) })).status, 429);
  assert.equal(f.calls.filter(call => call.kind === 'post').length, 2);
});

test('enforces the global burst budget under parallel requests from different IPs', async t => {
  const f = await fixture(t);
  const results = await Promise.all(Array.from({ length: 15 }, (_, i) => f.send({
    key: (i + 1).toString(16).padStart(32, '0'), headers: { 'CF-Connecting-IP': '192.0.2.' + (i + 1) },
  })));
  assert.equal(results.filter(response => response.status === 201).length, 12);
  assert.equal(results.filter(response => response.status === 429).length, 3);
  assert.equal(f.calls.filter(call => call.kind === 'post').length, 12);
});

test('limits repeated requests from the same connecting IP independently of the write budget', async t => {
  const f = await fixture(t);
  const request = { payload: '{}', headers: { 'CF-Connecting-IP': '192.0.2.43' } };
  for (let count = 0; count < 12; count++) {
    assert.equal((await f.send(request)).status, 400);
  }
  assert.equal((await f.send(request)).status, 429);
  await check(f.send({ headers: { 'CF-Connecting-IP': '192.0.2.44' } }), 201, 'sent');
  assert.equal(f.calls.filter(call => call.kind === 'post').length, 1);
});


test('fresh desktop and mobile clients send to the Worker and recover lost receipts', {
  skip: !process.env.PROMBEE_FEEDBACK_E2E, timeout: 90_000,
}, async t => {
  const posts = [];
  const requests = [];
  let dropWorkerReply = false;
  const f = await fixture(t, {
    post: text => {
      posts.push(text);
      return new Response(null, { status: posts.length === 1 ? 502 : 201 });
    },
    list: () => Response.json(posts.map(body => ({ body }))),
  });
  const bridge = createServer(async (request, response) => {
    try {
      assert.equal(request.url, endpoint);
      assert.equal(request.method, 'POST');
      assert.equal(request.headers.authorization, undefined);
      assert.equal(request.headers.cookie, undefined);
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const raw = Buffer.concat(chunks);
      const payload = JSON.parse(raw);
      assert.deepEqual(Object.keys(payload), ['body']);
      const key = request.headers['idempotency-key'];
      assert.match(key, /^[a-f0-9]{32}$/);
      requests.push({ key, body: payload.body });
      const upstream = await f.send({ key, payload: raw });
      if (dropWorkerReply && upstream.status === 201) {
        dropWorkerReply = false;
        response.destroy();
        return;
      }
      response.writeHead(upstream.status, Object.fromEntries(upstream.headers));
      response.end(await upstream.text());
    } catch (error) {
      response.writeHead(500);
      response.end(String(error));
    }
  });
  const androidEndpoint = process.env.PROMBEE_FEEDBACK_ANDROID_CDP;
  await new Promise((resolve, reject) => {
    bridge.once('error', reject);
    bridge.listen(androidEndpoint ? 48727 : 0, '127.0.0.1', resolve);
  });
  t.after(() => new Promise(resolve => bridge.close(resolve)));

  for (const mode of ['desktop', 'mobile']) await t.test(mode, async scenario => {
    const mobile = mode === 'mobile';
    const native = mobile && androidEndpoint;
    const url = native ? null : await clientHost(scenario, mode, bridge.address().port);
    const page = await browser(scenario, mobile, native);
    if (url) await page.navigate(url);
    const $ = id => `document.getElementById('${id}')`;
    const openFeedback = async () => {
      await until(() => page.eval('!!window.prombeeReady'));
      await page.eval(`
        if (document.body.dataset.page !== 'feedback') {
          if (${$('feedbackTab')}.getBoundingClientRect().width === 0) ${$('settingsTab')}.click();
          ${$('feedbackTab')}.click();
        }
      `);
      await until(() => page.eval(`${$('feedbackTarget')}.textContent.includes('Flo-Ari/Prombee #27')`));
      assert.equal(await page.eval(`${$('feedbackDraft')}.placeholder`), '请编辑您使用本应用的意见和建议，我会尽快更新');
      assert.equal(await page.eval(`!!${$('authorizeFeedback')}`), false);
      assert.equal(await page.eval(`${$('feedbackDraft')}.getBoundingClientRect().right <= innerWidth`), true);
    };
    await openFeedback();
    const original = `  ${mode} 建议 😃\n\n保留原文  \n`;
    await page.eval(`
      ${$('feedbackDraft')}.value = ${JSON.stringify(original)};
      ${$('feedbackDraft')}.dispatchEvent(new Event('input', { bubbles: true }));
    `);
    assert.equal(requests.length, mobile ? 2 : 0);
    if (mobile) dropWorkerReply = true;
    await page.eval(`${$('sendFeedback')}.click()`);
    await until(() => page.eval(`${$('feedbackStatus')}.textContent === '发送结果未确认，可重试'`));
    await page.reload();
    await openFeedback();
    assert.equal(await page.eval(`${$('feedbackDraft')}.value`), original);
    assert.equal(await page.eval(`${$('feedbackDraft')}.readOnly`), true);
    await page.eval(`${$('sendFeedback')}.click()`);
    await until(() => page.eval(`${$('feedbackStatus')}.textContent === '已公开发送'`));
    assert.equal(await page.eval(`${$('feedbackDraft')}.value`), '');
    const [first, retry] = requests.slice(-2);
    assert.deepEqual(first, retry);
    assert.equal(first.body, original);
    assert.equal(posts.filter(text => text.endsWith(original)).length, 1);
    if (!native) {
      await page.navigate('about:blank');
      await until(() => page.eval("location.href === 'about:blank'"));
    }
  });
  assert.deepEqual(f.calls.map(call => call.kind), ['mint', 'post', 'mint', 'list', 'mint', 'post']);
});

test('generated production class preserves leading BOM in the submitted text', async t => {
  const f = await fixture(t, { direct: true });
  const text = '\ufeff' + body;
  await check(f.send({ payload: JSON.stringify({ body: text }) }), 201, 'sent');
  assert.equal(f.calls.at(-1).text, text);
});

test('reads JS pending records and writes plain v2 receipts without a new POST', async t => {
  const marker = crypto.randomUUID();
  const hash = createHash('sha256').update(body).digest('hex');
  const key = 'v2:operation:' + id;
  const f = await fixture(t, {
    list: () => Response.json([{ body: `<!-- prombee-feedback-v2:${marker} -->\n\n${body}` }]),
  });
  await f.put(key, { hash, marker, started: Date.now(), status: 'pending', page: 1 });
  await f.restart();
  await check(f.send(), 200, 'sent');
  assert.deepEqual(await f.read(key), { hash, status: 'sent' });
  assert.equal((await f.read('v2:rate:lookup')).count, 1);
  assert.deepEqual(f.calls.map(call => call.kind), ['mint', 'list']);
});

test('rejects cookies, unsupported content types and wrong methods before minting', async t => {
  const f = await fixture(t);
  assert.equal((await f.send({ headers: { Cookie: 'session=fixture' } })).status, 400);
  assert.equal((await f.send({ headers: { 'Content-Type': 'text/plain' } })).status, 415);
  assert.equal((await f.dispatch(endpoint)).status, 405);
  assert.deepEqual(f.calls, []);
});

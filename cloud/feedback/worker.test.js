// Apache-2.0
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { exportPKCS8, generateKeyPair, jwtVerify } from 'jose';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';

const productionFixture = 'https://flo-ari-prombee-feedback.prombee-fixture.workers.dev';
const body = '  设置建议 😃\nrepo=elsewhere&issue=99\n末行  \n';
const id = 'a'.repeat(32);
const targetUrl = 'https://api.github.com/repos/Flo-Ari/Prombee/issues/27/comments';
const repositoryId = 1447940903;
const appPath = (app, suffix) => `/v1/apps/${app}/${suffix}`;
const { privateKey, publicKey } = await generateKeyPair('RS256', { extractable: true });
const script = (await build({
  entryPoints: [fileURLToPath(new URL('worker.js', import.meta.url))],
  bundle: true, format: 'esm', write: false,
})).outputFiles[0].text;
const bindings = {
  GITHUB_APP_CLIENT_ID: 'Iv1.fixture',
  GITHUB_APP_CLIENT_SECRET: 'fixture-client-secret',
  GITHUB_APP_PRIVATE_KEY: await exportPKCS8(privateKey),
  GITHUB_INSTALLATION_ID: '23',
};

async function fixture(t, { post = () => new Response(null, { status: 201 }),
  origin = productionFixture, configurationOrigin = origin, configured = true } = {}) {
  const callback = `${origin}/v1/auth/github`;
  const persistence = await mkdtemp(join(tmpdir(), 'prombee-feedback-test-'));
  const upstreamErrors = [];
  const calls = [];
  const challenges = new Map();
  let mf;
  function start() {
    mf = new Miniflare(convertV4MiniflareOptions({
      name: 'fixture-worker', modules: true, script, compatibilityDate: '2026-12-01',
      durableObjects: { FEEDBACK: { className: 'FeedbackLedger', useSQLite: true } },
      resourcePersistencePath: persistence,
      ratelimits: { FEEDBACK_REQUESTS: { namespace_id: String(repositoryId), simple: { limit: 12, period: 60 } } },
      bindings: { ...(configured ? bindings : {}), FEEDBACK_ORIGIN: configurationOrigin },
      outboundService: async request => {
        const authorization = request.headers.get('Authorization');
        calls.push(request.url);
        try {
          switch (request.url) {
            case 'https://github.com/login/oauth/access_token': {
              assert.equal(request.method, 'POST');
              const parameters = new URLSearchParams(await request.text());
              assert.equal(parameters.get('client_id'), 'Iv1.fixture');
              assert.equal(parameters.get('client_secret'), 'fixture-client-secret');
              assert.equal(parameters.get('redirect_uri'), callback);
              const code = parameters.get('code');
              const [app, actor] = code.split('-');
              assert.equal(app, 'prombee');
              assert.equal(parameters.get('repository_id'), String(repositoryId));
              const verifier = parameters.get('code_verifier');
              assert.equal(createHash('sha256').update(verifier).digest('base64url'), challenges.get(code));
              return Response.json({ access_token: `ghu_fixture000000000000000${actor}`, refresh_token: 'unused' });
            }
            case 'https://api.github.com/user':
              assert.equal(request.method, 'GET');
              assert.match(authorization, /^Bearer ghu_fixture000000000000000\d+$/);
              return Response.json({ id: Number(authorization.split('ghu_fixture000000000000000')[1]) });
            case 'https://api.github.com/app/installations/23/access_tokens': {
              assert.equal(request.method, 'POST');
              await jwtVerify(authorization.slice('Bearer '.length), publicKey, { issuer: 'Iv1.fixture', algorithms: ['RS256'] });
              const payload = await request.json();
              assert.deepEqual(payload, { repository_ids: [repositoryId], permissions: { issues: 'write' } });
              return Response.json({ token: `ghs_${repositoryId}_fixture.stateless.token` }, { status: 201 });
            }
            case targetUrl: {
              assert.equal(request.method, 'POST');
              assert.equal(request.headers.get('X-GitHub-Api-Version'), '2026-03-10');
              assert.equal(authorization, `Bearer ghs_${repositoryId}_fixture.stateless.token`);
              assert.deepEqual(await request.json(), { body });
              return await post();
            }
            default: assert.fail(`Unexpected upstream request ${request.method} ${request.url}`);
          }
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

  const fetch = (path, init) => mf.dispatchFetch(new URL(path, origin), init);
  const statusFor = (app, secret) => fetch(appPath(app, 'auth/session'), {
    method: 'POST', headers: { Authorization: `Bearer ${secret}` },
  });
  async function begin() {
    const app = 'prombee';
    const initial = await fetch(appPath(app, 'auth/start'), { method: 'POST' });
    assert.equal(initial.status, 201);
    const { secret, authorizationUrl, expiresIn } = await initial.json();
    const url = new URL(authorizationUrl);
    assert.match(secret, /^[a-f0-9]{64}$/);
    assert.notEqual(secret, url.searchParams.get('state'));
    assert.ok(!authorizationUrl.includes(secret));
    assert.match(url.searchParams.get('state'), new RegExp(`^${app}\\.[a-f0-9]{64}$`));
    assert.equal(expiresIn, 600);
    assert.equal(url.origin + url.pathname, 'https://github.com/login/oauth/authorize');
    assert.equal(url.searchParams.get('redirect_uri'), callback);
    assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(url.searchParams.get('prompt'), 'select_account');
    const status = () => statusFor(app, secret);
    assert.equal((await status()).status, 202);
    return { secret, url, status };
  }
  async function login(actor = 41) {
    const { secret, url, status } = await begin();
    const code = `prombee-${actor}`;
    challenges.set(code, url.searchParams.get('code_challenge'));
    const returned = `/v1/auth/github?state=${url.searchParams.get('state')}&code=${code}`;
    const accepted = await fetch(returned);
    assert.equal(accepted.status, 200, `OAuth upstream calls: ${calls.join(', ')}`);
    assert.equal(accepted.headers.get('Referrer-Policy'), 'no-referrer');
    assert.equal((await fetch(returned)).status, 400);
    const session = await status();
    assert.equal(session.status, 200);
    const { expiresIn, ...extras } = await session.json();
    assert.ok(expiresIn > 0 && expiresIn <= 3600);
    assert.deepEqual(extras, {});
    return secret;
  }
  return {
    calls, begin, login, fetch, statusFor,
    async restart() { await mf.dispose(); start(); },
    send(secret, { app = 'prombee', path = appPath(app, 'feedback'), key = id, payload = { body } } = {}) {
      return fetch(path, {
        method: 'POST', body: JSON.stringify(payload),
        headers: { Authorization: `Bearer ${secret}`, 'Idempotency-Key': key, 'Content-Type': 'application/json' },
      });
    },
    comments: () => calls.filter(url => url.endsWith('/comments')).length,
  };
}

test('PKCE login alone never posts and Prombee sends exact text only to Issue #27', async t => {
  const f = await fixture(t);
  const secret = await f.login();
  assert.equal(f.comments(), 0);
  const initial = await f.send(secret);
  assert.equal(initial.status, 201);
  assert.deepEqual(await initial.json(), { status: 'sent', submissionId: id });
  assert.deepEqual(f.calls.filter(url => url.endsWith('/comments')), [targetUrl]);
  await f.restart();
  assert.equal((await f.send(secret)).status, 200);
  const reauthorized = await f.login();
  assert.equal((await f.send(reauthorized)).status, 200);
  assert.equal((await f.send(reauthorized, { payload: { body: `edited ${body}` } })).status, 409);
  const wrongAccount = await f.send(await f.login(42));
  assert.equal(wrongAccount.status, 409);
  assert.deepEqual(await wrongAccount.json(), { submissionId: id, status: 'wrong_account' });
  assert.equal(f.comments(), 1);
});

test('blocks alternate routing, unknown sessions, callbacks with wrong state, and cancelled logins', async t => {
  const f = await fixture(t);
  const started = await f.begin();
  assert.equal((await f.fetch(`/v1/auth/github?state=${'0'.repeat(64)}&code=41`)).status, 400);
  const swappedState = started.url.searchParams.get('state').replace(/^prombee\./, 'fittee.');
  assert.equal((await f.fetch(`/v1/auth/github?state=${swappedState}&code=prombee-41`)).status, 400);
  const validState = started.url.searchParams.get('state');
  assert.equal((await f.fetch(`/v1/auth/github?state=${validState}&state=${swappedState}&code=prombee-41`)).status, 400);
  assert.equal((await started.status()).status, 202);
  assert.equal((await f.send(started.secret)).status, 401);
  assert.equal((await f.fetch(`/v1/auth/github?state=${started.url.searchParams.get('state')}&error=access_denied`)).status, 400);
  assert.equal((await started.status()).status, 401);
  assert.equal((await f.send('ghu_untrustedUserFixtureToken')).status, 401);
  assert.equal((await f.send('0'.repeat(64))).status, 401);
  assert.deepEqual(f.calls, []);
  const secret = await f.login();
  for (const app of ['bookee', 'fittee']) {
    assert.equal((await f.statusFor(app, secret)).status, 404);
    assert.equal((await f.send(secret, { app })).status, 404);
    assert.equal((await f.fetch(appPath(app, 'auth/start'), { method: 'POST' })).status, 404);
  }
  const health = await f.fetch('/healthz');
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { status: 'ok' });
  assert.equal((await f.send(secret, { path: 'https://other.example.test/v1/apps/prombee/feedback' })).status, 404);
  assert.equal((await f.send(secret, { path: '/v1/apps/prombee/feedback?issue=99' })).status, 404);
  assert.equal((await f.send(secret, { path: '/v1/apps/prombee/feedback/99' })).status, 404);
  assert.equal((await f.send(secret, { path: '/v1/feedback' })).status, 404);
  assert.equal((await f.send(secret, { app: 'unknown' })).status, 404);
  assert.equal((await f.fetch(appPath('prombee', 'auth/start'), { method: 'POST', body: '{"app":"fittee"}' })).status, 400);
  assert.equal((await f.fetch(appPath('prombee', 'auth/start'), { method: 'POST', headers: { Authorization: `Bearer ${secret}` } })).status, 400);
  assert.equal((await f.send(secret, { key: '../other-issue' })).status, 400);
  for (const payload of [{ body, issue: 99 }, { body, repo: 'Flo-Ari/fittee' }, { body, app: 'fittee' }, { body: ' '.repeat(300) }, { body: '中'.repeat(6000) }]) {
    assert.equal((await f.send(secret, { payload })).status, 400);
  }
  assert.equal(f.calls.length, 2);
});

test('coalesces parallel retries and retains an ambiguous upstream result across restarts', async t => {
  const { promise: started, resolve: start } = Promise.withResolvers();
  const { promise: gate, resolve: finish } = Promise.withResolvers();
  const f = await fixture(t, { post: async () => {
    start();
    await gate;
    return new Response(null, { status: 502 });
  } });
  const secret = await f.login();
  const first = f.send(secret);
  await Promise.race([started, first.then(() => assert.fail('POST did not reach GitHub fixture'))]);
  try {
    assert.equal((await f.send(secret)).status, 202);
  } finally {
    finish();
  }
  assert.equal((await first).status, 202);
  await f.restart();
  assert.equal((await f.send(secret)).status, 202);
  assert.equal(f.comments(), 1);
});

test('permits same-ID retry after an expired installation token and replays a definite rejection', async t => {
  let attempts = 0;
  const f = await fixture(t, { post: () => new Response(null, { status: attempts++ === 0 ? 401 : 422 }) });
  const secret = await f.login();
  assert.equal((await f.send(secret)).status, 503);
  const rejected = await f.send(secret);
  assert.equal(rejected.status, 422);
  assert.deepEqual(await rejected.json(), { status: 'rejected', submissionId: id });
  assert.equal((await f.send(secret)).status, 422);
  assert.equal(f.comments(), 2);
});

test('respects upstream cooldown and never follows comment redirects', async t => {
  const throttled = await fixture(t, { post: () => new Response(null, { status: 429, headers: { 'Retry-After': '300' } }) });
  const secret = await throttled.login();
  assert.equal((await throttled.send(secret)).status, 429);
  await throttled.restart();
  assert.equal((await throttled.send(secret)).status, 429);
  assert.equal(throttled.comments(), 1);

  const redirected = await fixture(t, { post: () => Response.redirect('https://another.example.test/issues/99/comments') });
  assert.equal((await redirected.send(await redirected.login())).status, 202);
  assert.equal(redirected.comments(), 1);
});

test('limits new operations per account across reauthorization', async t => {
  const f = await fixture(t);
  const first = await f.login();
  const refreshed = await f.login();
  const other = await f.login(42);
  const responses = await Promise.all([
    f.send(first, { key: '1'.repeat(32) }),
    f.send(refreshed, { key: '2'.repeat(32) }),
    f.send(first, { key: '3'.repeat(32) }),
    f.send(other),
  ]);
  assert.deepEqual(responses.map(response => response.status).sort(), [201, 201, 201, 429]);
  assert.equal(f.comments(), 3);
});

test('the health endpoint accepts only the configured Prombee workers.dev host and performs no upstream calls', async t => {
  const f = await fixture(t);
  for (const host of ['https://flo-ari-feedback.prombee-fixture.workers.dev',
    'https://flo-ari-prombee-feedback.other-fixture.workers.dev']) {
    assert.equal((await f.fetch(`${host}/healthz`)).status, 404);
  }
  assert.equal((await f.fetch('/healthz', { method: 'POST' })).status, 405);
  const health = await f.fetch('/healthz');
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { status: 'ok' });
  assert.deepEqual(f.calls, []);

  const shared = 'https://flo-ari-feedback.prombee-fixture.workers.dev';
  const wrong = await fixture(t, { origin: shared });
  assert.equal((await wrong.fetch('/healthz')).status, 503);
  assert.deepEqual(wrong.calls, []);
});

test('a staged deployment reports its HTTPS host with authorization and feedback disabled', async t => {
  const f = await fixture(t, { configured: false });
  const health = await f.fetch('/healthz');
  assert.equal(health.status, 503);
  assert.deepEqual(await health.json(), { status: 'unconfigured' });
  assert.equal((await f.fetch(appPath('prombee', 'auth/start'), { method: 'POST' })).status, 503);
  assert.equal((await f.send('a'.repeat(64))).status, 503);
  assert.deepEqual(f.calls, []);
});

test('a second deployment cannot reuse the first deployment’s login or receipt', async t => {
  const first = await fixture(t);
  const second = await fixture(t, { origin: 'https://flo-ari-prombee-feedback.other-fixture.workers.dev' });
  const firstSession = await first.login();
  assert.equal((await first.send(firstSession)).status, 201);
  assert.equal((await second.statusFor('prombee', firstSession)).status, 401);
  assert.equal((await second.send(firstSession)).status, 401);
  assert.deepEqual(second.calls, []);
  assert.equal((await second.send(await second.login())).status, 201);
  assert.equal(first.comments(), 1);
  assert.equal(second.comments(), 1);
});

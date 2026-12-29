// Apache-2.0
import { importPKCS8, SignJWT } from 'jose';
import { bearer, browserResult, FeedbackLogin, hash, json, prombeeOAuthState } from './authorization.js';

const api = 'https://api.github.com';
const issue = '/repos/Flo-Ari/Prombee/issues/27';
const repositoryId = 1447940903;
const productionOrigin = /^https:\/\/flo-ari-prombee-feedback\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.workers\.dev$/;
const actions = new Map([
  ['/v1/apps/prombee/auth/start', 'auth/start'],
  ['/v1/apps/prombee/auth/session', 'auth/session'],
  ['/v1/apps/prombee/feedback', 'feedback'],
  ['/healthz', 'health'],
]);
const idPattern = /^[a-f0-9]{32}$/;
const encoder = new TextEncoder();
const receipt = (code, submissionId, status) => json(code, { submissionId, status });

function route(url) {
  if (url.pathname === '/v1/auth/github') return 'callback';
  return url.search ? undefined : actions.get(url.pathname);
}

function github(path, authorization, payload) {
  return fetch(api + path, {
    method: 'POST',
    redirect: 'manual',
    signal: AbortSignal.timeout(10_000),
    headers: {
      Authorization: authorization,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'User-Agent': 'Prombee-Feedback/1.0',
      'X-GitHub-Api-Version': '2026-03-10',
    },
    body: JSON.stringify(payload),
  });
}

async function readBody(request) {
  const limit = 100_000;
  if (!request.body || Number(request.headers.get('Content-Length')) > limit) return null;
  const buffer = new Uint8Array(limit);
  const reader = request.body.getReader();
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.length > limit) {
        await reader.cancel();
        return null;
      }
      buffer.set(value, size);
      size += value.length;
    }
    const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, size)));
    if (!value || typeof value.body !== 'string' || Object.keys(value).length !== 1) return null;
    const { body } = value;
    return body.isWellFormed() && body.trim() && encoder.encode(body).length <= 16_384 ? body : null;
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

async function hasBody(request) {
  if (!request.body) return false;
  const reader = request.body.getReader();
  try {
    const { done } = await reader.read();
    if (!done) await reader.cancel();
    return !done;
  } finally {
    reader.releaseLock();
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const action = route(url);
    const health = action === 'health';
    const callback = action === 'callback';
    if (!action) return json(404);
    if (request.method !== (health || callback ? 'GET' : 'POST')) return json(405);
    if (!productionOrigin.test(env.FEEDBACK_ORIGIN ?? '')) return json(503);
    if (url.protocol !== 'https:' || url.origin !== env.FEEDBACK_ORIGIN) return json(404);
    const configured = /^[A-Za-z0-9._-]+$/.test(env.GITHUB_APP_CLIENT_ID ?? '') &&
      env.GITHUB_APP_CLIENT_SECRET && env.GITHUB_APP_PRIVATE_KEY && /^[1-9]\d*$/.test(env.GITHUB_INSTALLATION_ID ?? '');
    if (!configured) return json(503, health ? { status: 'unconfigured' } : {});
    if (health) return json(200, { status: 'ok' });
    if (callback && !prombeeOAuthState(url)) return browserResult(false);
    try {
      if (action === 'auth/start' || action === 'feedback') {
        const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown';
        const key = `${action}:${ip}`;
        if (!(await env.FEEDBACK_REQUESTS.limit({ key })).success) return json(429);
      }
      return await env.FEEDBACK.getByName(issue).fetch(request);
    } catch {
      return json(503);
    }
  },
};

export class FeedbackLedger {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.storage = ctx.storage.kv;
    this.env = env;
    this.preparing = new Set();
  }

  async installationToken() {
    const env = this.env;
    const key = await importPKCS8(env.GITHUB_APP_PRIVATE_KEY, 'RS256');
    const now = Math.floor(Date.now() / 1000);
    const assertion = await new SignJWT({})
      .setProtectedHeader({ alg: 'RS256' })
      .setIssuer(env.GITHUB_APP_CLIENT_ID)
      .setIssuedAt(now - 60)
      .setExpirationTime(now + 540)
      .sign(key);
    const response = await github(`/app/installations/${env.GITHUB_INSTALLATION_ID}/access_tokens`,
      `Bearer ${assertion}`, { repository_ids: [repositoryId], permissions: { issues: 'write' } });
    if (response.status !== 201) throw new Error('Installation authorization unavailable');
    const { token } = await response.json();
    if (typeof token !== 'string' || !token.startsWith('ghs_')) throw new Error('Invalid installation token');
    return token;
  }

  async fetch(request) {
    const url = new URL(request.url);
    const action = route(url);
    if (!action || action === 'health' || issue !== this.ctx.id.name) return json(404);
    this.login ??= new FeedbackLogin(this.ctx.storage.sql, this.env, repositoryId);
    if (action === 'callback') return this.login.callback(url);
    if (action !== 'feedback' && await hasBody(request)) return json(400);
    if (action === 'auth/start') {
      if (request.headers.has('Authorization')) return json(400);
      return this.login.start();
    }
    const secret = bearer(request);
    if (!secret) return json(401);
    if (action === 'auth/session') return this.login.status(secret);
    const actor = (await this.login.session(secret))?.actor;
    if (!actor) return json(401);
    const id = request.headers.get('Idempotency-Key');
    if (!idPattern.test(id ?? '') || !/^application\/json(?:;|$)/i.test(request.headers.get('Content-Type') ?? '')) return json(400);
    const body = await readBody(request);
    if (body === null) return json(400, { code: 'invalid_body' });
    return this.submit(actor, id, body);
  }

  async submit(actor, id, body) {
    const bodyHash = await hash(body);
    const key = `operation:${id}`;
    const existing = this.storage.get(key);
    if (existing) {
      if (existing.actor !== actor) return receipt(409, id, 'wrong_account');
      if (existing.hash !== bodyHash) return json(409);
      if (existing.status === 'sent') return receipt(200, id, 'sent');
      if (existing.status === 'rejected') return receipt(422, id, 'rejected');
      return json(202);
    }
    if (this.preparing.has(id)) return json(202);

    const now = Date.now();
    if (now < (this.storage.get('rate:retry-after') ?? 0)) return json(429);
    const minute = Math.floor(now / 60_000);
    const actorRateKey = 'rate:actors';
    const actorRates = this.storage.get(actorRateKey);
    const accounts = actorRates?.minute === minute ? actorRates.accounts : {};
    const globalRate = this.storage.get('rate:global');
    const attempts = rate => rate?.minute === minute ? rate.attempts : 0;
    if ((accounts[actor] ?? 0) >= 2 || attempts(globalRate) >= 12) return json(429);
    accounts[actor] = (accounts[actor] ?? 0) + 1;
    this.storage.put(actorRateKey, { minute, accounts });
    this.storage.put('rate:global', { minute, attempts: attempts(globalRate) + 1 });

    this.preparing.add(id);
    let token;
    try {
      token = await this.installationToken();
    } catch {
      return json(503);
    } finally {
      this.preparing.delete(id);
    }
    // Commit the reservation before the outbound write through the output gate.
    const operation = { actor, hash: bodyHash, status: 'pending' };
    this.storage.put(key, operation);
    try {
      const result = await github(`${issue}/comments`, `Bearer ${token}`, { body });
      if (result.status === 201) {
        this.storage.put(key, { ...operation, status: 'sent' });
        return receipt(201, id, 'sent');
      }
      const retryAfter = Number(result.headers.get('Retry-After'));
      const primaryLimit = result.headers.get('X-RateLimit-Remaining') === '0';
      if (result.status === 429 || (result.status === 403 && (retryAfter > 0 || primaryLimit))) {
        const now = Date.now();
        const reset = primaryLimit ? Number(result.headers.get('X-RateLimit-Reset')) * 1000 : 0;
        const current = this.storage.get('rate:retry-after') ?? 0;
        this.storage.put('rate:retry-after', Math.max(now + (retryAfter || 60) * 1000, reset || 0, current));
        this.storage.delete(key);
        return json(429);
      }
      if (result.status === 401) {
        // GitHub declined the token before writing the comment; try a fresh token later.
        this.storage.delete(key);
        return json(503);
      }
      if ([400, 403, 404, 410, 422].includes(result.status)) {
        this.storage.put(key, { ...operation, status: 'rejected' });
        return receipt(422, id, 'rejected');
      }
    } catch {
      // A network error after dispatch may have created a public comment.
    }
    return json(202);
  }
}

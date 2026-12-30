// Apache-2.0
import { DurableObject } from 'cloudflare:workers';
import { importPKCS8, SignJWT } from 'jose';

const api = 'https://api.github.com';
const issue = '/repos/Flo-Ari/Prombee/issues/27';
const comments = issue + '/comments';
const repositoryId = 1447940903;
const feedbackPath = '/v2/apps/prombee/feedback';
const healthPath = '/v2/healthz';
const productionOrigin = /^https:\/\/flo-ari-prombee-feedback\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.workers\.dev$/;
const idPattern = /^[a-f0-9]{32}$/;
const encoder = new TextEncoder();
const requestLimit = 100_000; // Includes the worst-case JSON escaping of 16 KiB of text.
const bodyLimit = 16_384;
const minute = 60_000;
const day = 86_400_000;

function json(code, body = {}, headers = {}) {
  return Response.json(body, { status: code, headers: { 'Cache-Control': 'no-store', ...headers } });
}

function receipt(code, submissionId, status) {
  return json(code, { submissionId, status });
}

function limited(until) {
  return json(429, { status: 'rate-limited' }, { 'Retry-After': String(Math.max(1, Math.ceil((until - Date.now()) / 1000))) });
}

function github(path, authorization, payload) {
  return fetch(api + path, {
    method: payload === undefined ? 'GET' : 'POST',
    redirect: 'manual',
    signal: AbortSignal.timeout(10_000),
    headers: {
      Authorization: authorization,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'User-Agent': 'Prombee-Feedback/2.0',
      'X-GitHub-Api-Version': '2026-03-10',
    },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
}

async function readBody(request) {
  if (Number(request.headers.get('Content-Length')) > requestLimit) return json(413);
  if (!request.body) return json(400);
  const buffer = new Uint8Array(requestLimit);
  const reader = request.body.getReader();
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.length > requestLimit) {
        await reader.cancel();
        return json(413);
      }
      buffer.set(value, size);
      size += value.length;
    }
    const payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, size)));
    if (!payload || typeof payload.body !== 'string' || Object.keys(payload).length !== 1) return json(400);
    const { body } = payload;
    if (!body.isWellFormed() || !body.trim() || body.includes('\0')) return json(400);
    return encoder.encode(body).length > bodyLimit ? json(413) : body;
  } catch {
    return json(400);
  } finally {
    reader.releaseLock();
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const health = url.pathname === healthPath;
    if (url.search || (!health && url.pathname !== feedbackPath)) return json(404);
    if (request.method !== (health ? 'GET' : 'POST')) return json(405);
    if (!productionOrigin.test(env.FEEDBACK_ORIGIN ?? '')) return json(503);
    if (url.origin !== env.FEEDBACK_ORIGIN) return json(404);
    if (env.FEEDBACK_ANONYMOUS_ENABLED !== 'true' || !/^[A-Za-z0-9._-]+$/.test(env.GITHUB_APP_CLIENT_ID ?? '') ||
        !env.GITHUB_APP_PRIVATE_KEY || !/^[1-9]\d*$/.test(env.GITHUB_INSTALLATION_ID ?? '')) {
      return json(503, { status: 'unavailable' });
    }
    if (health) return json(200, { status: 'ok' });
    if (request.headers.has('Authorization') || request.headers.has('Cookie')) return json(400);
    const id = request.headers.get('Idempotency-Key');
    if (!idPattern.test(id ?? '')) return json(400);
    if (!/^application\/json(?:;|$)/i.test(request.headers.get('Content-Type') ?? '')) return json(415);
    try {
      // The Worker entrypoint sees Cloudflare's connecting IP. It is an abuse limit, not identity.
      const key = 'anonymous:' + (request.headers.get('CF-Connecting-IP') ?? 'unknown');
      if (!(await env.FEEDBACK_REQUESTS.limit({ key })).success) return limited(Date.now() + minute);
      const body = await readBody(request);
      if (typeof body !== 'string') return body;
      return await env.FEEDBACK.getByName(issue).submit(id, body);
    } catch {
      return json(503, { status: 'retry' });
    }
  },
};

export class FeedbackLedger extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.storage = ctx.storage.kv;
    this.inFlight = new Set();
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
    if (response.status !== 201) {
      this.githubBackoff(response);
      throw new Error('Installation authorization unavailable');
    }
    const { token } = await response.json();
    if (typeof token !== 'string' || !token.startsWith('ghs_')) throw new Error('Invalid installation token');
    return token;
  }

  reserve(key, operation, now, recovering) {
    const retryAfter = this.storage.get('v2:github-retry-after') ?? 0;
    if (now < retryAfter) return retryAfter;
    const limits = recovering ? [['lookup', minute, 12]] : [['minute', minute, 12], ['day', day, 60]];
    return this.ctx.storage.transactionSync(() => {
      const counters = limits.map(([name, duration, max]) => {
        const bucket = Math.floor(now / duration);
        const nameKey = 'v2:rate:' + name;
        const counter = this.storage.get(nameKey);
        const count = counter?.bucket === bucket ? counter.count : 0;
        return { nameKey, bucket, count, until: count >= max ? (bucket + 1) * duration : 0 };
      });
      const until = Math.max(...counters.map(counter => counter.until));
      if (until) return until;
      for (const { nameKey, bucket, count } of counters) this.storage.put(nameKey, { bucket, count: count + 1 });
      this.storage.put(key, operation);
      return 0;
    });
  }

  githubBackoff(response) {
    const remaining = response.headers.get('X-RateLimit-Remaining');
    const delay = Number(response.headers.get('Retry-After'));
    if (response.status !== 429 && response.status !== 403) return 0;
    const now = Date.now();
    const reset = remaining === '0' ? Number(response.headers.get('X-RateLimit-Reset')) * 1000 : 0;
    const until = Math.max(now + (delay > 0 ? delay * 1000 : minute), reset || 0,
      this.storage.get('v2:github-retry-after') ?? 0);
    this.storage.put('v2:github-retry-after', until);
    return until;
  }

  async submit(id, body) {
    if (this.ctx.id.name !== issue) return json(404);
    const key = 'v2:operation:' + id;
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(body))).toHex();
    const previous = this.storage.get(key);
    if (previous && previous.hash !== hash) return receipt(409, id, 'conflict');
    if (previous?.status === 'sent') return receipt(200, id, 'sent');
    if (previous?.status === 'rejected') return receipt(422, id, 'rejected');
    if (this.inFlight.has(id)) return receipt(202, id, 'retry');

    const now = Date.now();
    const recovering = previous?.status === 'pending';
    const operation = previous ?? { hash, status: 'ready', marker: crypto.randomUUID() };
    if (recovering && operation.nextCheck > now) return receipt(202, id, 'retry');
    if (recovering) operation.nextCheck = now + 5_000;
    const until = this.reserve(key, operation, now, recovering);
    if (until) return limited(until);

    this.inFlight.add(id);
    try {
      const token = await this.installationToken();
      if (recovering) return await this.reconcile(key, id, operation, token);
      const pending = { ...operation, status: 'pending', started: Date.now(), page: 1 };
      // Commit before calling GitHub. After a crash/reply loss, only a read may follow this record.
      this.storage.put(key, pending);
      const marker = this.marker(operation);
      const result = await github(comments, `Bearer ${token}`, { body: marker + '\n\n' + body });
      if (result.status === 201) return this.finish(key, id, operation, 201, 'sent');
      const retryAt = this.githubBackoff(result);
      if (retryAt || result.status === 401) {
        this.storage.put(key, operation); // GitHub refused the write; reusing this ID is safe.
        return retryAt ? limited(retryAt) : receipt(503, id, 'retry');
      }
      if ([400, 404, 410, 422].includes(result.status)) return this.finish(key, id, operation, 422, 'rejected');
      return receipt(202, id, 'retry');
    } catch {
      const retryAt = this.storage.get('v2:github-retry-after') ?? 0;
      if (retryAt > Date.now()) return limited(retryAt);
      const pending = this.storage.get(key)?.status === 'pending';
      return receipt(pending ? 202 : 503, id, 'retry');
    } finally {
      this.inFlight.delete(id);
    }
  }

  marker(operation) {
    return `<!-- prombee-feedback-v2:${operation.marker} -->`;
  }

  async reconcile(key, id, operation, token) {
    const since = new Date(operation.started - 5 * minute).toISOString().replace(/\.\d{3}Z$/, 'Z');
    const query = new URLSearchParams({ since, page: operation.page, per_page: 100 });
    const response = await github(comments + '?' + query, `Bearer ${token}`);
    const retryAt = this.githubBackoff(response);
    if (retryAt) return limited(retryAt);
    if (response.status !== 200) return receipt(202, id, 'retry');
    const results = await response.json();
    if (!Array.isArray(results)) return receipt(202, id, 'retry');
    const marker = this.marker(operation) + '\n\n';
    if (results.some(comment => typeof comment?.body === 'string' && comment.body.startsWith(marker))) {
      return this.finish(key, id, operation, 200, 'sent');
    }
    // GitHub does not provide a negative receipt. Cycle pages on subsequent explicit retries.
    const hasNext = /;\s*rel="next"/.test(response.headers.get('Link') ?? '');
    this.storage.put(key, { ...operation, page: hasNext ? operation.page + 1 : 1 });
    return receipt(202, id, 'retry');
  }

  finish(key, id, operation, code, status) {
    this.storage.put(key, { hash: operation.hash, status });
    return receipt(code, id, status);
  }
}

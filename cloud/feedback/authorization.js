// Apache-2.0
import { base64url } from 'jose';

const encoder = new TextEncoder();
const loginLifetime = 10 * 60_000;
const sessionLifetime = 60 * 60_000;
const statePattern = /^prombee\.[0-9a-f]{64}$/;
const randomSecret = () => hex(crypto.getRandomValues(new Uint8Array(32)));
const hex = bytes => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
const digest = async value => new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value)));
export const hash = async value => hex(await digest(value));
export const bearer = request => /^Bearer ([0-9a-f]{64})$/.exec(request.headers.get('Authorization') ?? '')?.[1];
export const json = (status, body = {}) => Response.json(body, {
  status, headers: { 'Cache-Control': 'no-store' },
});

export function prombeeOAuthState(url) {
  const states = url.searchParams.getAll('state');
  return states.length === 1 && statePattern.test(states[0]) ? states[0] : undefined;
}

export function browserResult(ok) {
  const message = ok ? 'GitHub 授权成功，请返回提示蜂。' : 'GitHub 授权未完成，请返回提示蜂重试。';
  return new Response(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>GitHub 授权</title><p>${message}</p></html>`, {
    status: ok ? 200 : 400,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
    },
  });
}

export class FeedbackLogin {
  constructor(sql, env, repositoryId) {
    this.sql = sql;
    this.env = env;
    this.repositoryId = repositoryId;
    this.redirectUri = `${env.FEEDBACK_ORIGIN}/v1/auth/github`;
    sql.exec(`CREATE TABLE IF NOT EXISTS feedback_login (
      secret_hash TEXT PRIMARY KEY, state TEXT UNIQUE, verifier TEXT, actor INTEGER, expires INTEGER NOT NULL
    )`);
    sql.exec('CREATE INDEX IF NOT EXISTS feedback_login_expires ON feedback_login(expires)');
  }

  async start() {
    const secret = randomSecret();
    const state = `prombee.${randomSecret()}`;
    const verifier = randomSecret();
    const [secretHash, challenge] = await Promise.all([hash(secret), digest(verifier)]);
    const now = Date.now();
    this.sql.exec('DELETE FROM feedback_login WHERE expires <= ?', now);
    this.sql.exec('INSERT INTO feedback_login VALUES (?, ?, ?, NULL, ?)', secretHash, state, verifier, now + loginLifetime);
    const url = new URL('https://github.com/login/oauth/authorize');
    url.search = new URLSearchParams({
      client_id: this.env.GITHUB_APP_CLIENT_ID,
      redirect_uri: this.redirectUri,
      scope: 'offline_access',
      prompt: 'select_account',
      state,
      code_challenge: base64url.encode(challenge),
      code_challenge_method: 'S256',
    }).toString();
    return json(201, { secret, authorizationUrl: url.href, expiresIn: loginLifetime / 1000 });
  }

  async callback(url) {
    const state = prombeeOAuthState(url);
    if (!state) return browserResult(false);
    const login = this.sql.exec(`UPDATE feedback_login SET state = NULL
      WHERE state = ? AND expires > ? RETURNING secret_hash, verifier`, state, Date.now()).toArray()[0];
    if (!login) return browserResult(false);
    try {
      const code = url.searchParams.get('code');
      if (!code || code.length > 512 || url.searchParams.has('error') || url.searchParams.getAll('code').length !== 1) {
        throw new Error('Authorization code unavailable');
      }
      const actor = await this.githubActor(code, login.verifier);
      const updated = this.sql.exec(`UPDATE feedback_login SET actor = ?, verifier = NULL, expires = ?
        WHERE secret_hash = ? AND expires > ? RETURNING actor`,
      actor, Date.now() + sessionLifetime, login.secret_hash, Date.now()).toArray()[0];
      return browserResult(updated?.actor === actor);
    } catch {
      this.sql.exec('DELETE FROM feedback_login WHERE secret_hash = ?', login.secret_hash);
      return browserResult(false);
    }
  }

  async githubActor(code, verifier) {
    const exchange = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(8_000),
      headers: { Accept: 'application/json' },
      body: new URLSearchParams({
        client_id: this.env.GITHUB_APP_CLIENT_ID,
        client_secret: this.env.GITHUB_APP_CLIENT_SECRET,
        redirect_uri: this.redirectUri,
        repository_id: String(this.repositoryId),
        code, code_verifier: verifier,
      }),
    });
    if (!exchange.ok) throw new Error('GitHub authorization unavailable');
    const { access_token: token } = await exchange.json();
    if (typeof token !== 'string' || !/^ghu_[A-Za-z0-9_]{20,512}$/.test(token)) throw new Error('Invalid GitHub user token');
    const user = await fetch('https://api.github.com/user', {
      redirect: 'manual', signal: AbortSignal.timeout(8_000),
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'Prombee-Feedback/1.0',
        'X-GitHub-Api-Version': '2026-03-10',
      },
    });
    if (!user.ok) throw new Error('GitHub identity unavailable');
    const { id } = await user.json();
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error('Invalid GitHub user ID');
    return id;
  }

  async session(secret) {
    return this.sql.exec('SELECT actor, expires FROM feedback_login WHERE secret_hash = ? AND expires > ?',
      await hash(secret), Date.now()).toArray()[0];
  }

  async status(secret) {
    const session = await this.session(secret);
    if (!session) return json(401);
    if (!session.actor) return json(202);
    return json(200, { expiresIn: Math.max(0, Math.floor((session.expires - Date.now()) / 1000)) });
  }
}

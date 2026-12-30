// Apache-2.0
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { setTimeout } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const testDir = fileURLToPath(new URL('.', import.meta.url));
const backend = fileURLToPath(new URL('../../../backend', import.meta.url));

export async function until(check) {
  for (let attempt = 0; attempt < 150; attempt++) {
    const result = await check();
    if (result) return result;
    await setTimeout(100);
  }
  throw new Error('Timed out waiting for feedback fixture');
}

export async function clientHost(t, mode, port) {
  const child = spawn(process.env.PROMBEE_PYTHON || 'python3', ['client-host.py', String(port), mode], {
    cwd: testDir, env: { ...process.env, PYTHONPATH: backend }, stdio: ['pipe', 'pipe', 'inherit'],
  });
  const done = new Promise(resolve => child.once('close', resolve));
  t.after(async () => { child.stdin.end(); await done; });
  const stdout = createInterface({ input: child.stdout });
  const { value } = await stdout[Symbol.asyncIterator]().next();
  assert.match(value, /^http:\/\/127\.0\.0\.1:/);
  return value;
}

export async function browser(t, mobile, androidEndpoint) {
  let port;
  if (!androidEndpoint) {
    const profile = await mkdtemp(join(tmpdir(), 'prombee-feedback-browser-'));
    const child = spawn(process.env.PROMBEE_CHROME || 'google-chrome', [
      '--headless', '--no-first-run', '--disable-background-networking', '--disable-sync',
      '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank',
    ], { stdio: 'ignore' });
    const done = new Promise(resolve => child.once('close', resolve));
    t.after(async () => { child.kill(); await done; await rm(profile, { recursive: true, force: true, maxRetries: 10 }); });
    port = await until(async () => {
      try { return (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]; }
      catch { return null; }
    });
  }
  const socketUrl = await until(async () => {
    const tabs = await (await fetch((androidEndpoint || 'http://127.0.0.1:' + port) + '/json/list')).json();
    return tabs.find(tab => tab.type === 'page')?.webSocketDebuggerUrl;
  });
  // Android WebView's target returns its socket URL without the forwarded host port.
  const target = new URL(socketUrl);
  if (androidEndpoint) target.host = new URL(androidEndpoint).host;
  const socket = new WebSocket(target);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  t.after(() => socket.close());
  let id = 0;
  const pending = new Map();
  socket.addEventListener('message', event => {
    const response = JSON.parse(event.data);
    pending.get(response.id)?.(response);
  });
  async function call(method, params) {
    const messageId = ++id;
    const response = await new Promise(resolve => {
      pending.set(messageId, resolve);
      socket.send(JSON.stringify({ id: messageId, method, params }));
    });
    pending.delete(messageId);
    if (response.error) throw Error(response.error.message);
    return response.result;
  }
  if (mobile && !androidEndpoint) {
    await call('Emulation.setDeviceMetricsOverride', { width: 390, height: 760, deviceScaleFactor: 1, mobile: true });
  }
  return {
    navigate: url => call('Page.navigate', { url }),
    reload: () => call('Page.reload'),
    async eval(expression) {
      const { result, exceptionDetails } = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (exceptionDetails) throw new Error(result.description || exceptionDetails.text);
      return result.value;
    },
  };
}

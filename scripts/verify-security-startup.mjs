import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { qaServerEnvironment } from './qa-env.mjs';

const config = qaServerEnvironment(3219);
const executable = './node_modules/next/dist/bin/next';
const cases = [
  ['missing', ['DATABASE_URL', 'AUTH_SECRET', 'APP_ENCRYPTION_KEY']],
  ['malformed', ['AUTH_SECRET', 'APP_ENCRYPTION_KEY']],
];
for (const [name, fields] of cases) {
  const env = { ...config };
  for (const field of fields) env[field] = name === 'missing' ? '' : 'x'.repeat(32);
  const child = spawn(process.execPath, [executable, 'start', '-H', '127.0.0.1', '-p', '3219'], {
    env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding('utf8').on('data', (chunk) => { output += chunk; });
  }
  const timeout = setTimeout(() => child.kill(), 15_000);
  try {
    const [code] = await once(child, 'close');
    assert.equal(typeof code, 'number', 'The invalid server must exit itself.');
    assert.notEqual(code, 0);
    assert.match(output, /Invalid server configuration:/);
    for (const field of fields) assert.ok(output.includes(field), `Missing error field ${field}`);
    assert.ok(!output.includes('x'.repeat(32)));
    assert.ok(!output.includes(config.AUTH_SECRET));
    assert.ok(!output.includes(config.APP_ENCRYPTION_KEY));
    assert.ok(!output.includes(config.DATABASE_URL));
    console.log(`PASS production startup rejected ${name} settings with field names only`);
  } finally {
    clearTimeout(timeout);
  }
}

const child = spawn(process.execPath, [executable, 'start', '-H', '127.0.0.1', '-p', '3219'], {
  env: config, windowsHide: true, stdio: 'ignore',
});
const base = 'http://127.0.0.1:3219';
try {
  let healthy = false;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      healthy = (await fetch(`${base}/api/health`)).ok;
      if (healthy) break;
    } catch {
      // The isolated server is starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  assert.ok(healthy, 'The configured server did not become healthy.');
  const status = await (await fetch(`${base}/api/auth/bootstrap`)).json();
  assert.equal(status.bootstrapAvailable, false);
  const denied = await fetch(`${base}/api/auth/bootstrap`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: base },
    body: JSON.stringify({ bootstrapSecret: randomBytes(32).toString('hex') }),
  });
  assert.equal(denied.status, 403);
  console.log('PASS healthy production-mode runtime with explicitly configured secrets and bootstrap disabled');
} finally {
  child.kill();
}

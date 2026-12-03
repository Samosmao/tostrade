#!/usr/bin/env node
/**
 * Recover a super admin account from the server, for when the email or password is forgotten.
 * It can only be run by someone who already has shell access to the server and the app's database user.
 *
 *   cd /opt/goldvision-ai
 *   sudo -u goldvision env PATH=/opt/goldvision-node24/bin:/usr/bin:/bin HOME=/tmp node scripts/admin-recover.mjs
 *
 * It lists the super admin accounts, lets you pick one, optionally change its email, and set a new
 * password typed twice without echo. The password is never printed, logged or passed on the command line.
 * All sessions of that account are signed out and the change is written to the audit log.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import readline from 'node:readline';
import { argon2id } from '@noble/hashes/argon2';

// Same parameters and PHC format as src/lib/security/password.ts, so the app verifies it as usual.
function hashPassword(plain) {
  const salt = new Uint8Array(randomBytes(16));
  const derived = argon2id(new TextEncoder().encode(plain), salt, { t: 2, m: 4096, p: 1, dkLen: 32 });
  return `$argon2id$v=19$m=4096,t=2,p=1$${Buffer.from(salt).toString('base64url')}$${Buffer.from(derived).toString('base64url')}`;
}

if (process.argv.includes('--selftest')) {
  const h = hashPassword('correct horse battery');
  console.log(/^\$argon2id\$v=19\$m=4096,t=2,p=1\$[\w-]{22}\$[\w-]{43}$/.test(h) ? 'selftest ok' : 'selftest FAILED');
  process.exit(0);
}

const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
let muted = false;
// While a password is typed nothing is echoed, not even stars (their count would leak the length).
rl._writeToOutput = (text) => { if (!muted) rl.output.write(text); };
const ask = (question) => new Promise((resolve) => rl.question(question, (answer) => resolve(answer.trim())));
async function askHidden(question) {
  process.stdout.write(question);
  muted = true;
  const answer = await new Promise((resolve) => rl.question('', resolve));
  muted = false;
  process.stdout.write('\n');
  return answer;
}

const { PrismaClient } = await import('@prisma/client');
const prisma = new PrismaClient();

try {
  const admins = await prisma.user.findMany({ where: { role: 'SUPER_ADMIN' }, orderBy: { createdAt: 'asc' }, select: { id: true, email: true, fullName: true, status: true, mfaEnabled: true, lastLoginAt: true } });
  if (!admins.length) { console.log('There is no super admin account in this database.'); process.exit(1); }
  console.log('\nSuper admin accounts:\n');
  admins.forEach((a, i) => console.log(`  ${i + 1}. ${a.email}   (${a.fullName}, ${a.status}${a.mfaEnabled ? ', MFA on' : ''}, last login ${a.lastLoginAt ? a.lastLoginAt.toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : 'never'})`));

  const pick = admins.length === 1 ? 1 : Number(await ask(`\nWhich account? (1-${admins.length}): `));
  const target = admins[pick - 1];
  if (!target) { console.log('No such account. Nothing was changed.'); process.exit(1); }

  const newEmailRaw = (await ask(`\nNew email for ${target.email} (press Enter to keep it): `)).toLowerCase();
  if (newEmailRaw && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmailRaw)) { console.log('That is not an email address. Nothing was changed.'); process.exit(1); }
  if (newEmailRaw && newEmailRaw !== target.email && (await prisma.user.findUnique({ where: { email: newEmailRaw } }))) { console.log('Another account already uses that email. Nothing was changed.'); process.exit(1); }

  const setPassword = (await ask('Set a new password too? (y/n): ')).toLowerCase().startsWith('y');
  let passwordHash;
  if (setPassword) {
    const first = await askHidden('New password (at least 10 characters, nothing is shown while you type): ');
    if (first.length < 10 || first.length > 128) { console.log('The password must be 10 to 128 characters. Nothing was changed.'); process.exit(1); }
    const second = await askHidden('Type it again: ');
    if (first !== second) { console.log('The two passwords are different. Nothing was changed.'); process.exit(1); }
    passwordHash = hashPassword(first);
  }
  if (!newEmailRaw && !passwordHash) { console.log('Nothing to change.'); process.exit(0); }

  const email = newEmailRaw || target.email;
  const confirm = await ask(`\nChange ${target.email}${newEmailRaw ? ` -> ${email}` : ''}${passwordHash ? ', set the new password' : ''}, and sign that account out everywhere? Type YES: `);
  if (confirm !== 'YES') { console.log('Cancelled. Nothing was changed.'); process.exit(0); }

  await prisma.$transaction([
    prisma.user.update({ where: { id: target.id }, data: { email, ...(passwordHash ? { passwordHash } : {}), failedLoginAttempts: 0, lockedUntil: null, status: 'ACTIVE' } }),
    prisma.session.updateMany({ where: { userId: target.id, revokedAt: null }, data: { revokedAt: new Date() } }),
    prisma.auditLog.create({ data: { actorUserId: target.id, actorEmail: email, actorRole: 'SUPER_ADMIN', action: 'SUPER_ADMIN_RECOVERED_FROM_SERVER', resource: 'USER', resourceId: target.id, outcome: 'SUCCESS', requestId: randomUUID(), metadataJson: JSON.stringify({ previousEmail: target.email, emailChanged: Boolean(newEmailRaw && newEmailRaw !== target.email), passwordChanged: Boolean(passwordHash) }) } }),
  ]);
  console.log(`\nDone. Sign in at /login with ${email}${passwordHash ? ' and the new password' : ''}.`);
  if (target.mfaEnabled) console.log('This account has MFA on: you still need its authenticator code to sign in.');
} catch (err) {
  console.error('Failed, nothing was changed:', err instanceof Error ? err.message.split('\n').at(-1) : err);
  process.exitCode = 1;
} finally {
  rl.close();
  await prisma.$disconnect();
}

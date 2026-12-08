#!/usr/bin/env node
// Founder and password setup, run on the server computer. No email is needed.
//   node --disable-warning=ExperimentalWarning server/cli.mjs founder <email> [full name]
//   node --disable-warning=ExperimentalWarning server/cli.mjs set-password <email>
//   node --disable-warning=ExperimentalWarning server/cli.mjs backup <new folder>
// The password is typed in hidden. For scripted setup, SITESPRING_PASSWORD may hold it instead.
import readline from 'node:readline';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as db from './db.mjs';
import { hashPassword } from './auth.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const dataDir = process.env.SITESPRING_DATA_DIR || path.join(HERE, 'data');
const USAGE = 'Usage:\n'
  + '  node server/cli.mjs founder <email> [full name]   create the Founder account, or make an account the Founder\n'
  + '  node server/cli.mjs set-password <email>          set a new password (ends that account\'s other sign-ins)\n'
  + '  node server/cli.mjs backup <new folder>           copy the database, files and signing key into a new folder';

function askPassword() {
  if (process.env.SITESPRING_PASSWORD) return Promise.resolve(process.env.SITESPRING_PASSWORD);
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const write = rl._writeToOutput;
    let hidden = false;
    rl._writeToOutput = function (s) {
      if (!hidden) write.call(this, s);
    };
    rl.question('New password (8 or more characters; typing is hidden): ', (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
    hidden = true;
  });
}

async function main() {
  const [command, rawEmail, ...rest] = process.argv.slice(2);
  if (command === 'backup' && rawEmail) {
    // Keep the new folder on another disk or computer; the server can keep running during the copy.
    db.open(dataDir);
    try {
      console.log(`Backup written to ${db.backup(path.resolve(rawEmail))}`);
    } finally {
      db.close();
    }
    return;
  }
  if (!command || !rawEmail || !['founder', 'set-password'].includes(command)) {
    console.log(USAGE);
    process.exitCode = 2;
    return;
  }
  const email = rawEmail.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Enter a valid email address.');
  db.open(dataDir);
  try {
    const password = await askPassword();
    if (typeof password !== 'string' || password.length < 8) throw new Error('The password must be at least 8 characters. Nothing was changed.');
    const existing = db.findUserByEmail(email);
    const passwordHash = hashPassword(password);
    if (command === 'founder') {
      if (existing) {
        db.setPassword(existing.id, passwordHash);
        db.setRole(existing.id, 'admin');
      } else {
        db.createUser({ email, passwordHash, fullName: rest.join(' ').trim() || 'Founder', role: 'admin' });
      }
      console.log(`Founder account ready: ${email}. Sign in at the workspace with this email and password.`);
    } else {
      if (!existing) throw new Error(`No account exists for ${email}.`);
      db.setPassword(existing.id, passwordHash);
      console.log(`Password updated for ${email}. Its other sign-ins have ended.`);
    }
  } finally {
    db.close();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});

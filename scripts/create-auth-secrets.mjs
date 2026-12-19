import { randomBytes } from 'node:crypto';
import { hashPassword, toBase64Url } from '../worker/auth.ts';

const MIN_PASSWORD_LENGTH = 12;

function stripTrailingNewline(value) {
  return value.replace(/\r?\n$/, '');
}

async function readFromPipe() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return stripTrailingNewline(Buffer.concat(chunks).toString('utf8'));
}

function promptHidden(label) {
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    process.stderr.write(label);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');

    let value = '';
    let escaped = false;

    const cleanup = () => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.removeListener('data', onData);
    };

    const onData = (chunk) => {
      for (const char of chunk) {
        if (char === '\u0003') {
          cleanup();
          process.stderr.write('\n');
          reject(new Error('Cancelled.'));
          return;
        }
        if (char === '\r' || char === '\n') {
          cleanup();
          process.stderr.write('\n');
          resolve(value);
          return;
        }
        if (escaped) {
          escaped = false;
          continue;
        }
        if (char === '\u001b') {
          escaped = true;
          continue;
        }
        if (char === '\u007f' || char === '\b') {
          if (value.length > 0) value = value.slice(0, -1);
          continue;
        }
        if (char >= ' ') value += char;
      }
    };

    stdin.on('data', onData);
  });
}

async function readPassword() {
  const fromEnv = process.env.REKHA_PASSWORD;
  if (typeof fromEnv === 'string' && fromEnv.length > 0) {
    return fromEnv;
  }

  if (!process.stdin.isTTY) {
    return readFromPipe();
  }

  const password = await promptHidden('New owner password: ');
  const confirmation = await promptHidden('Confirm password: ');
  if (password !== confirmation) {
    throw new Error('Passwords did not match.');
  }
  return password;
}

let password;
try {
  password = await readPassword();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}

if (password.length < MIN_PASSWORD_LENGTH) {
  console.error(`Use a password of at least ${MIN_PASSWORD_LENGTH} characters.`);
  process.exit(1);
}

const passwordHash = await hashPassword(password);
const secret = toBase64Url(randomBytes(32));

process.stdout.write(`AUTH_PASSWORD_HASH=${passwordHash}\n`);
process.stdout.write(`AUTH_SECRET=${secret}\n`);

process.stderr.write(
  [
    '',
    'Keep these values secret. Set them on the deployed Worker:',
    '  npx wrangler secret put AUTH_PASSWORD_HASH',
    '  npx wrangler secret put AUTH_SECRET',
    '',
    'Optional: set AUTH_OWNER to the email your Cloudflare Access app used if',
    'you want existing synced drawings and wishlist to stay visible.',
    '',
    'To test the login locally, put both values in .dev.vars and remove',
    'SYNC_DEV_USER; local dev bypasses login while the secrets are absent.',
    '',
  ].join('\n'),
);

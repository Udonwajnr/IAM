import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { text as readAll } from 'node:stream/consumers';

const silent = new Writable({ write: (_chunk, _encoding, done) => done() });

async function ask(prompt) {
  process.stderr.write(prompt);
  // Echoes to nowhere, so the password does not appear on screen.
  const prompts = createInterface({ input: process.stdin, output: silent, terminal: true });
  try {
    return await prompts.question('');
  } finally {
    prompts.close();
    process.stderr.write('\n');
  }
}

/**
 * Asks for a new password without showing it, or reads it from standard input
 * when that is not a terminal. Never an argument: those are visible to other
 * processes and kept in the shell's history.
 */
export async function readNewPassword() {
  if (!process.stdin.isTTY) return (await readAll(process.stdin)).replace(/\r?\n$/, '');

  const password = await ask('Password: ');
  if ((await ask('Repeat password: ')) !== password) throw new Error('The passwords differ.');
  return password;
}

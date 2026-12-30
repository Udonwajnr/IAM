import { Writable } from 'node:stream';
import { createLogger } from '../../src/lib/logger.js';

it('logs errors without the database row attached to them', () => {
  let output = '';
  const destination = new Writable({
    write(chunk, _encoding, done) {
      output += chunk;
      done();
    },
  });
  const err = Object.assign(new Error('violates check constraint'), {
    code: 'P2039',
    meta: { detail: 'Failing row contains (raw-token)' },
  });

  createLogger({ level: 'info' }, destination).error({ err }, 'Failed');

  expect(output).toContain('violates check constraint');
  expect(output).toContain('P2039');
  expect(output).not.toContain('raw-token');
});

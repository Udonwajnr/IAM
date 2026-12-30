/** @jest-environment node */
import { execFileSync } from 'node:child_process';
import {
  getApiExample,
  getIntrospectionExample,
  getRegisterExample,
  getSignInExample,
} from '@/components/developers/examples';

const checkSyntax = (code) =>
  execFileSync(process.execPath, ['--input-type=module', '--check'], {
    input: code,
    stdio: 'pipe',
  });

test.each([
  ['sign-in', getSignInExample],
  ['API', getApiExample],
])('the %s example is valid JavaScript for the issuer', (_, getExample) => {
  for (const issuer of ['http://localhost:4000/o/acme', 'https://id.example.com/o/acme']) {
    const code = getExample(issuer);
    expect(() => checkSyntax(code)).not.toThrow();
    expect(code).toContain(`'${issuer}`);
  }
});

test('plain http is allowed only where the issuer uses it', () => {
  expect(getSignInExample('http://localhost:4000')).toContain('allowInsecureRequests');
  expect(getSignInExample('https://id.example.com')).not.toContain('allowInsecureRequests');
});

test('the commands are complete and name no real secret', () => {
  for (const command of [
    getIntrospectionExample('https://id.example.com'),
    getRegisterExample('https://id.example.com'),
  ]) {
    expect(() => execFileSync('sh', ['-n'], { input: command, stdio: 'pipe' })).not.toThrow();
    expect(command).toMatch(/\$(CLIENT_SECRET|APPLICATION_ID)/);
  }
});

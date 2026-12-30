import { describeDevice } from '../../src/modules/sessions/device.js';
import { requireScope } from '../../src/modules/sessions/session-records.js';

it.each([
  [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36',
    { browser: 'Chrome', operatingSystem: 'Windows', type: 'desktop' },
  ],
  [
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
    { browser: 'Safari', operatingSystem: 'iOS', type: 'mobile' },
  ],
  [null, { browser: null, operatingSystem: null, type: null }],
  ['\u0000<script>', { browser: null, operatingSystem: null, type: null }],
])('describes the device of %j', (userAgent, device) => {
  expect(describeDevice(userAgent)).toEqual(device);
});

it.each([{}, { userId: undefined }, { organizationId: 'a', endUserId: '' }])(
  'refuses the scope %j, which would match the sessions of others',
  (scope) => {
    expect(() => requireScope(scope)).toThrow(TypeError);
  },
);

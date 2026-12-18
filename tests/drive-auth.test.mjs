import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const DriveAuth = require('../dist/drive-auth.js');

function makeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
    removeItem(k) { map.delete(k); }
  };
}

test('DriveAuth manages Client ID validation, storage, and missing-config errors', async () => {
  const storage = makeStorage();
  const auth = DriveAuth.create({
    config: {
      googleClientId: '',
      scopes: 'https://www.googleapis.com/auth/drive',
      tokenExpiryBufferSec: 120,
      clientIdStorageKey: 'test-client-id'
    },
    storage,
    loadGis: async () => { throw new Error('should not load GIS without client id'); }
  });

  assert.equal(auth.getState().configured, false);
  await assert.rejects(() => auth.signIn(), (err) => err.code === 'MISSING_CLIENT_ID');

  assert.throws(() => auth.setClientId('not-a-valid-id'), (err) => err.code === 'INVALID_CLIENT_ID');
  const saved = auth.setClientId('  123456-abc.apps.googleusercontent.com  ');
  assert.equal(saved, '123456-abc.apps.googleusercontent.com');
  assert.equal(auth.getClientId(), '123456-abc.apps.googleusercontent.com');
  assert.equal(auth.getState().configured, true);
  assert.equal(storage.getItem('test-client-id'), '123456-abc.apps.googleusercontent.com');
});

test('DriveAuth signs in via GIS token client, caches token until near expiry, and revokes on signOut', async () => {
  let now = 1_000_000;
  let tokenRequests = 0;
  let revokedToken = null;

  const fakeGoogle = {
    accounts: {
      oauth2: {
        initTokenClient(opts) {
          return {
            requestAccessToken() {
              tokenRequests++;
              opts.callback({
                access_token: `tok-${tokenRequests}`,
                expires_in: 3600
              });
            }
          };
        },
        revoke(token, cb) {
          revokedToken = token;
          cb();
        }
      }
    }
  };

  const auth = DriveAuth.create({
    config: {
      googleClientId: '999-test.apps.googleusercontent.com',
      scopes: 'https://www.googleapis.com/auth/drive',
      userinfoUrl: 'https://www.googleapis.com/oauth2/v3/userinfo',
      tokenExpiryBufferSec: 120
    },
    storage: makeStorage(),
    now: () => now,
    loadGis: async () => fakeGoogle,
    fetchImpl: async () => new Response(JSON.stringify({ email: 'user@example.com' }), { status: 200 })
  });

  const tok1 = await auth.signIn();
  assert.equal(tok1, 'tok-1');
  assert.equal(auth.getState().signedIn, true);
  assert.equal(auth.getState().email, 'user@example.com');

  // Reuses cached token while valid
  assert.equal(await auth.ensureToken(), 'tok-1');
  assert.equal(tokenRequests, 1);

  // Near expiry triggers refresh
  now += (3600 - 60) * 1000;
  assert.equal(await auth.ensureToken(), 'tok-2');
  assert.equal(tokenRequests, 2);

  await auth.signOut();
  assert.equal(revokedToken, 'tok-2');
  assert.equal(auth.getState().signedIn, false);
});

test('DriveAuth reports user cancellation and access_denied cleanly', async () => {
  const fakeGoogle = {
    accounts: {
      oauth2: {
        initTokenClient(opts) {
          return {
            requestAccessToken() {
              opts.error_callback({ type: 'popup_closed' });
            }
          };
        }
      }
    }
  };

  const auth = DriveAuth.create({
    config: { googleClientId: '999-test.apps.googleusercontent.com', scopes: 'https://www.googleapis.com/auth/drive' },
    storage: makeStorage(),
    loadGis: async () => fakeGoogle
  });

  await assert.rejects(() => auth.signIn(), (err) => err.code === 'AUTH_CANCELLED');
  assert.equal(auth.getState().signedIn, false);
});

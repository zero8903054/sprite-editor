/* Google Identity Services (GIS) OAuth 2.0 token manager for pure static apps. */
(function (root) {
  'use strict';

  var DEFAULT_GIS_URL = 'https://accounts.google.com/gsi/client';
  var DEFAULT_USERINFO_URL = 'https://www.googleapis.com/oauth2/v3/userinfo';
  var DEFAULT_SCOPES = 'https://www.googleapis.com/auth/drive https://www.googleapis.com/auth/userinfo.email';
  var DEFAULT_STORAGE_KEY = 'sprite-editor-drive-client-id-v1';
  var CLIENT_ID_PATTERN = /^[A-Za-z0-9._-]+\.apps\.googleusercontent\.com$/;

  function makeError(code, message) {
    var error = new Error(message);
    error.code = code;
    return error;
  }

  function defaultLoadGis(scriptUrl) {
    if (root.google && root.google.accounts && root.google.accounts.oauth2) {
      return Promise.resolve(root.google);
    }
    if (!root.document || !root.document.head) {
      return Promise.reject(makeError('GIS_UNAVAILABLE', '目前環境無法載入 Google 登入模組。'));
    }
    var existing = root.document.querySelector('script[data-drive-gis="1"]');
    if (existing) {
      return new Promise(function (resolve, reject) {
        existing.addEventListener('load', function () {
          if (root.google && root.google.accounts && root.google.accounts.oauth2) resolve(root.google);
          else reject(makeError('GIS_LOAD_FAILED', 'Google 登入腳本已載入但未初始化。'));
        }, { once: true });
        existing.addEventListener('error', function () {
          reject(makeError('GIS_LOAD_FAILED', '無法連線載入 Google 登入腳本，請檢查網路。'));
        }, { once: true });
      });
    }
    return new Promise(function (resolve, reject) {
      var script = root.document.createElement('script');
      script.src = scriptUrl || DEFAULT_GIS_URL;
      script.async = true;
      script.defer = true;
      script.dataset.driveGis = '1';
      script.onload = function () {
        if (root.google && root.google.accounts && root.google.accounts.oauth2) resolve(root.google);
        else reject(makeError('GIS_LOAD_FAILED', 'Google 登入腳本初始化失敗。'));
      };
      script.onerror = function () {
        script.remove();
        reject(makeError('GIS_LOAD_FAILED', '無法連線載入 Google 登入腳本，請檢查網路或瀏覽器阻擋設定。'));
      };
      root.document.head.appendChild(script);
    });
  }

  function create(options) {
    var opts = options || {};
    var config = Object.assign({
      googleClientId: '',
      gisScriptUrl: DEFAULT_GIS_URL,
      userinfoUrl: DEFAULT_USERINFO_URL,
      scopes: DEFAULT_SCOPES,
      tokenExpiryBufferSec: 120,
      clientIdStorageKey: DEFAULT_STORAGE_KEY
    }, opts.config || {});

    var storage = opts.storage || (typeof root.localStorage !== 'undefined' ? root.localStorage : null);
    var nowFn = opts.now || function () { return Date.now(); };
    var loadGis = opts.loadGis || function () { return defaultLoadGis(config.gisScriptUrl); };
    var fetchImpl = opts.fetchImpl || (typeof root.fetch === 'function' ? root.fetch.bind(root) : null);

    var accessToken = '';
    var expiresAt = 0;
    var email = '';
    var busy = false;
    var lastError = '';
    var googleRef = null;
    var listeners = new Set();

    function readStoredClientId() {
      if (!storage) return '';
      try { return (storage.getItem(config.clientIdStorageKey) || '').trim(); } catch (e) { return ''; }
    }

    function getClientId() {
      return readStoredClientId() || String(config.googleClientId || '').trim();
    }

    function isTokenValid() {
      if (!accessToken) return false;
      var bufferMs = (Number(config.tokenExpiryBufferSec) || 120) * 1000;
      return nowFn() + bufferMs < expiresAt;
    }

    function getState() {
      var clientId = getClientId();
      return {
        configured: Boolean(clientId),
        clientId: clientId,
        signedIn: isTokenValid(),
        expiresAt: expiresAt,
        email: email,
        busy: busy,
        error: lastError
      };
    }

    function emit() {
      var snapshot = getState();
      listeners.forEach(function (fn) {
        try { fn(snapshot); } catch (e) { /* ignore listener errors */ }
      });
    }

    function setClientId(rawValue) {
      var trimmed = String(rawValue || '').trim();
      if (!trimmed) {
        if (storage) {
          try { storage.removeItem(config.clientIdStorageKey); } catch (e) { /* ignore */ }
        }
        accessToken = '';
        expiresAt = 0;
        email = '';
        lastError = '';
        emit();
        return '';
      }
      if (!CLIENT_ID_PATTERN.test(trimmed)) {
        throw makeError('INVALID_CLIENT_ID', 'Client ID 格式應以 .apps.googleusercontent.com 結尾。');
      }
      if (storage) {
        try { storage.setItem(config.clientIdStorageKey, trimmed); } catch (e) { /* ignore */ }
      }
      if (trimmed !== getClientId()) {
        accessToken = '';
        expiresAt = 0;
        email = '';
      }
      lastError = '';
      emit();
      return trimmed;
    }

    async function fetchEmail(token) {
      if (!fetchImpl || !config.userinfoUrl) return '';
      try {
        var res = await fetchImpl(config.userinfoUrl, {
          headers: { Authorization: 'Bearer ' + token }
        });
        if (!res.ok) return '';
        var info = await res.json();
        return typeof info.email === 'string' ? info.email : '';
      } catch (e) {
        return '';
      }
    }

    async function signIn(signInOptions) {
      var clientId = getClientId();
      if (!clientId) {
        var missing = makeError('MISSING_CLIENT_ID', '請先在下方「Google Drive 設定」填入 OAuth 網頁用戶端 ID。');
        lastError = missing.message;
        emit();
        throw missing;
      }
      busy = true;
      lastError = '';
      emit();
      try {
        var googleObj = await loadGis();
        googleRef = googleObj;
        var tokenResponse = await new Promise(function (resolve, reject) {
          var settled = false;
          var client = googleObj.accounts.oauth2.initTokenClient({
            client_id: clientId,
            scope: config.scopes,
            callback: function (resp) {
              if (settled) return;
              settled = true;
              if (!resp || resp.error) {
                var code = resp && resp.error === 'access_denied' ? 'AUTH_CANCELLED' : 'AUTH_FAILED';
                var msg = code === 'AUTH_CANCELLED'
                  ? '已取消 Google Drive 授權，尚未寫入任何檔案。'
                  : 'Google Drive 授權失敗：' + ((resp && resp.error) || '未知錯誤');
                reject(makeError(code, msg));
                return;
              }
              resolve(resp);
            },
            error_callback: function (err) {
              if (settled) return;
              settled = true;
              var type = err && err.type;
              if (type === 'popup_closed') {
                reject(makeError('AUTH_CANCELLED', '已關閉 Google 登入視窗，尚未授權。'));
              } else if (type === 'popup_failed_to_open') {
                reject(makeError('POPUP_BLOCKED', '瀏覽器封鎖了 Google 登入視窗，請允許彈出視窗後再試。'));
              } else {
                reject(makeError('AUTH_FAILED', 'Google 登入未完成，請再試一次。'));
              }
            }
          });
          var promptValue = signInOptions && signInOptions.prompt !== undefined ? signInOptions.prompt : '';
          client.requestAccessToken({ prompt: promptValue });
        });

        accessToken = tokenResponse.access_token;
        var ttlSec = Number(tokenResponse.expires_in) || 3600;
        expiresAt = nowFn() + ttlSec * 1000;
        email = await fetchEmail(accessToken);
        lastError = '';
        return accessToken;
      } catch (error) {
        accessToken = '';
        expiresAt = 0;
        lastError = error.message || 'Google 登入失敗。';
        throw error;
      } finally {
        busy = false;
        emit();
      }
    }

    async function ensureToken() {
      if (isTokenValid()) return accessToken;
      return signIn({ prompt: '' });
    }

    function invalidateToken(message) {
      accessToken = '';
      expiresAt = 0;
      if (message) lastError = message;
      emit();
    }

    async function signOut() {
      var tokenToRevoke = accessToken;
      accessToken = '';
      expiresAt = 0;
      email = '';
      lastError = '';
      emit();
      if (tokenToRevoke && googleRef && googleRef.accounts && googleRef.accounts.oauth2 &&
          typeof googleRef.accounts.oauth2.revoke === 'function') {
        await new Promise(function (resolve) {
          try { googleRef.accounts.oauth2.revoke(tokenToRevoke, resolve); } catch (e) { resolve(); }
        });
      }
    }

    function onChange(listener) {
      listeners.add(listener);
      return function () { listeners.delete(listener); };
    }

    return Object.freeze({
      getClientId: getClientId,
      setClientId: setClientId,
      getState: getState,
      signIn: signIn,
      ensureToken: ensureToken,
      invalidateToken: invalidateToken,
      signOut: signOut,
      onChange: onChange
    });
  }

  var api = Object.freeze({ create: create });
  root.DriveAuth = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);

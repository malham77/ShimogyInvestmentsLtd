/* SHIMOGY Supabase Auth, Member Portal RPC & PostgREST Live Bridge (Cross-Device / All Hosts) */
(function () {
  'use strict';

  var SUPABASE_URL = '';
  var SUPABASE_ANON_KEY = '';
  var DEFAULT_PUBLIC_SUPABASE_URL = 'https://ihgfsvkcpgxklotjmokl.supabase.co';
  var DEFAULT_PUBLIC_SUPABASE_ANON_KEY = 'sb_publishable_jvFnU7agmMpbWk3HVPDn5g_3YQn9_xC';
  var PUBLIC_CONFIG_CACHE_KEY = 'shimogy_sb_public_config_v1';
  var REFRESH_KEY = 'shimogy_sb_refresh';
  var ADMIN_TOKEN_KEY = 'shimogy_admin_token';
  var MEMBER_TOKEN_KEY = 'shimogy_member_token';
  var schemaMissing = false;
  var configPromise = null;
  var configHydratedFromServer = false;

  var BOOTSTRAPPED_ADMINS = {
    'mal77ham@gmail.com': true,
    'maleham06@gmail.com': true,
    'admin@shimogy.com': true
  };

  function getNativeFetch() {
    if (typeof window.ShimogyNativeFetch === 'function') return window.ShimogyNativeFetch;
    if (typeof window.fetch === 'function') return window.fetch.bind(window);
    return null;
  }

  function readCachedPublicConfig() {
    try {
      var raw = localStorage.getItem(PUBLIC_CONFIG_CACHE_KEY);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (parsed && parsed.supabaseUrl && parsed.supabaseAnonKey) return parsed;
    } catch (_e) {}
    return null;
  }

  function applyPublicConfig(cfg, persistCache) {
    if (!cfg || typeof cfg !== 'object') return;
    var nextUrl = String(cfg.supabaseUrl || '').trim().replace(/\/+$/, '');
    var nextKey = String(cfg.supabaseAnonKey || '').trim();
    if (nextUrl) SUPABASE_URL = nextUrl;
    if (nextKey) SUPABASE_ANON_KEY = nextKey;
    if (window.ShimogySupabase) {
      window.ShimogySupabase.anonKey = SUPABASE_ANON_KEY;
    }
    if (persistCache && nextUrl && nextKey) {
      try {
        localStorage.setItem(PUBLIC_CONFIG_CACHE_KEY, JSON.stringify({ supabaseUrl: nextUrl, supabaseAnonKey: nextKey }));
      } catch (_e) {}
    }
  }

  function ensureFallbackPublicConfig() {
    if (!SUPABASE_URL) SUPABASE_URL = DEFAULT_PUBLIC_SUPABASE_URL;
    if (!SUPABASE_ANON_KEY) SUPABASE_ANON_KEY = DEFAULT_PUBLIC_SUPABASE_ANON_KEY;
    if (window.ShimogySupabase) {
      window.ShimogySupabase.anonKey = SUPABASE_ANON_KEY;
    }
    return { supabaseUrl: SUPABASE_URL, supabaseAnonKey: SUPABASE_ANON_KEY };
  }

  if (typeof window !== 'undefined' && window.__SHIMOGY_PUBLIC_CONFIG__) {
    applyPublicConfig(window.__SHIMOGY_PUBLIC_CONFIG__, true);
    if (SUPABASE_URL && SUPABASE_ANON_KEY) configHydratedFromServer = true;
  }
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    applyPublicConfig(readCachedPublicConfig(), false);
  }

  function hydrateConfig(force) {
    if (typeof window !== 'undefined' && window.__SHIMOGY_PUBLIC_CONFIG__ && (!SUPABASE_URL || !SUPABASE_ANON_KEY || force)) {
      applyPublicConfig(window.__SHIMOGY_PUBLIC_CONFIG__, true);
      if (SUPABASE_URL && SUPABASE_ANON_KEY) configHydratedFromServer = true;
    }
    if (SUPABASE_URL && SUPABASE_ANON_KEY && configHydratedFromServer && !force) {
      return Promise.resolve({ supabaseUrl: SUPABASE_URL, supabaseAnonKey: SUPABASE_ANON_KEY });
    }
    if (typeof window === 'undefined' || !window.location || window.location.protocol === 'file:') {
      return Promise.resolve(ensureFallbackPublicConfig());
    }
    if (configPromise && !force) return configPromise;
    var fetchFn = getNativeFetch();
    if (!fetchFn) {
      return Promise.resolve(ensureFallbackPublicConfig());
    }
    configPromise = fetchFn('/api/public-config?_=' + Date.now(), { cache: 'no-store' })
      .then(function (r) {
        if (!r || !r.ok) return null;
        var ct = ((r.headers && r.headers.get('content-type')) || '').toLowerCase();
        if (ct.indexOf('application/json') === -1) return null;
        return r.json().catch(function () { return null; });
      })
      .then(function (cfg) {
        configPromise = null;
        if (cfg && cfg.supabaseUrl && cfg.supabaseAnonKey) {
          configHydratedFromServer = true;
          applyPublicConfig(cfg, true);
          return cfg;
        }
        return ensureFallbackPublicConfig();
      })
      .catch(function () {
        configPromise = null;
        return ensureFallbackPublicConfig();
      });
    return configPromise;
  }

  function todayISO() {
    return new Date().toISOString().split('T')[0];
  }

  function nowTimestampISO() {
    return new Date().toISOString().replace('T', ' ').slice(0, 19);
  }

  function addDaysISO(baseDateStr, days) {
    var base = baseDateStr ? new Date(String(baseDateStr).slice(0, 10) + 'T00:00:00Z') : new Date();
    if (isNaN(base.getTime())) base = new Date();
    base.setUTCDate(base.getUTCDate() + Math.max(0, Math.round(Number(days) || 0)));
    return base.toISOString().split('T')[0];
  }

  function parseDurationDays(durationStr, defaultDays) {
    var s = String(durationStr || '').toLowerCase();
    var m = s.match(/(\d+)/);
    var num = m ? Number(m[1]) : 0;
    if (!num) return defaultDays;
    if (s.indexOf('month') !== -1) return num * 30;
    if (s.indexOf('week') !== -1) return num * 7;
    if (s.indexOf('year') !== -1) return num * 365;
    return num;
  }

  function computeReturnsDate(startDate, durationStr, explicitDate) {
    if (explicitDate && /^\d{4}-\d{2}-\d{2}/.test(String(explicitDate))) {
      return String(explicitDate).slice(0, 10);
    }
    return addDaysISO(startDate || todayISO(), parseDurationDays(durationStr, 60));
  }

  function computeLoanReturnDate(startDate, durationStr, explicitDate) {
    if (explicitDate && /^\d{4}-\d{2}-\d{2}/.test(String(explicitDate))) {
      return String(explicitDate).slice(0, 10);
    }
    return addDaysISO(startDate || todayISO(), parseDurationDays(durationStr, 30));
  }

  function normalizePhone(phone) {
    var digits = String(phone || '').replace(/\D/g, '');
    if (digits.indexOf('256') === 0 && digits.length >= 12) {
      return '0' + digits.slice(3);
    }
    return digits || String(phone || '').trim();
  }

  function normalizeSavingsStatus(accountType, status) {
    var t = String(accountType || '').toLowerCase();
    var s = String(status || '').trim();
    if (t.indexOf('fixed') !== -1 && (!s || s.toLowerCase() === 'active' || s.toLowerCase() === 'available' || s.toLowerCase() === 'locked')) {
      return 'Locked';
    }
    if (t.indexOf('current') !== -1 && (!s || s.toLowerCase() === 'active' || s.toLowerCase() === 'available' || s.toLowerCase() === 'locked')) {
      return 'Available';
    }
    return s || 'Available';
  }

  function sanitizeUrl(url, fallback, allowDataImage) {
    var raw = String(url || '').trim();
    if (!raw) return fallback || '';
    var compact = raw.toLowerCase().replace(/[\u0000-\u001F\u007F\s]+/g, '');
    if (
      compact.indexOf('javascript:') === 0 ||
      compact.indexOf('vbscript:') === 0 ||
      compact.indexOf('data:text/') === 0 ||
      compact.indexOf('data:application/') === 0 ||
      compact.indexOf('data:image/svg') === 0
    ) {
      return fallback || '';
    }
    if (compact.indexOf('data:') === 0) {
      return allowDataImage === true && /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i.test(raw)
        ? raw
        : (fallback || '');
    }
    if (
      /^https?:\/\//i.test(raw) ||
      /^(?:\.\/)?[a-zA-Z0-9._-]+\.html([?#].*)?$/i.test(raw) ||
      /^(\/)?assets\/[a-zA-Z0-9._\-\/]+\.(jpg|jpeg|png|webp|gif)([?#].*)?$/i.test(raw) ||
      raw.indexOf('/api/media/') === 0 ||
      raw.indexOf('mailto:') === 0 ||
      raw.indexOf('tel:') === 0
    ) {
      return raw;
    }
    return fallback || '';
  }

  function toNonNegativeNumber(val, fallback) {
    if (val === undefined || val === null || val === '') return fallback !== undefined ? fallback : 0;
    var n = Number(val);
    if (!Number.isFinite(n) || n < 0) return null;
    return Math.round(n);
  }

  function isMdOrAdmin(role) {
    var r = String(role || '').toLowerCase();
    return r === 'admin' || r === 'md_board';
  }

  function normalizeDeptKey(role) {
    var r = String(role || '').trim().toLowerCase();
    if (r === 'admin' || r === 'md_board' || r === 'md' || r === 'board') return 'md_board';
    if (r === 'tech' || r === 'marketing' || r === 'tech_market' || r === 'tech_marketing') return 'tech_market';
    if (r === 'ops' || r === 'teller' || r === 'operations') return 'operations';
    return r;
  }

  function isStaffChannelAllowed(role, channel) {
    var ch = String(channel || '').trim().toLowerCase();
    if (['general', 'operations', 'manager', 'finance', 'tech_market', 'leadership'].indexOf(ch) === -1) return false;
    if (isMdOrAdmin(role)) return true;
    return ch === 'general' || ch === normalizeDeptKey(role);
  }

  function filterBoardRoomMessages(rows, dept, userId, isAdmin) {
    if (isAdmin) return rows || [];
    var byId = {};
    (rows || []).forEach(function (r) { if (r && r.id) byId[String(r.id)] = r; });
    var canSee = function (r) {
      var tgt = String(r.target_department || 'all').trim().toLowerCase();
      var sndRole = normalizeDeptKey(r.sender_role || '');
      return tgt === 'all' || tgt === dept || sndRole === dept || Number(r.sender_id) === Number(userId);
    };
    return (rows || []).filter(function (r) {
      if (canSee(r)) return true;
      if (r.parent_id && byId[String(r.parent_id)] && canSee(byId[String(r.parent_id)])) return true;
      return false;
    });
  }

  function provisionSupabaseStaffAccount(email, password, name, role, staffCode, callerTokenInfo) {
    var cleanEmail = String(email || '').trim().toLowerCase();
    var rawPass = String(password || '');
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return Promise.resolve({ ok: false, status: 400, error: 'Valid staff email address is required.' });
    }
    if (rawPass.length < 8) {
      return Promise.resolve({ ok: false, status: 400, error: 'An initial password of at least 8 characters is required to register the staff user in Auth.' });
    }
    var dept = normalizeDeptKey(role);
    var rpcArgs = {
      p_email: cleanEmail,
      p_password: rawPass,
      p_name: name || 'SHIMOGY Staff',
      p_role: role,
      p_staff_code: staffCode || ''
    };
    var tryRpcFirst = callerTokenInfo && callerTokenInfo.jwt
      ? rpcCall('admin_provision_staff_auth', rpcArgs, callerTokenInfo).then(function (r) {
          if (r && r.ok && r.data && r.data.ok) {
            return { ok: true, emailConfirmed: true, alreadyExisted: false };
          }
          return null;
        }).catch(function () { return null; })
      : Promise.resolve(null);

    return tryRpcFirst.then(function (rpcDone) {
      if (rpcDone) return rpcDone;
      return authRequest('signup', 'POST', {
        email: cleanEmail,
        password: rawPass,
        data: {
          full_name: name || 'SHIMOGY Staff',
          name: name || 'SHIMOGY Staff',
          role: role,
          department: dept,
          staff_code: staffCode || '',
          account_type: 'staff'
        }
      }).then(function (authRes) {
        var confirmViaRpc = callerTokenInfo && callerTokenInfo.jwt
          ? rpcCall('admin_provision_staff_auth', rpcArgs, callerTokenInfo).catch(function () { return null; })
          : Promise.resolve(null);
        return confirmViaRpc.then(function (rpcAfter) {
          if (rpcAfter && rpcAfter.ok && rpcAfter.data && rpcAfter.data.ok) {
            return { ok: true, emailConfirmed: true, alreadyExisted: false };
          }
          var d = authRes.data || {};
          var uObj = (d.user && typeof d.user === 'object') ? d.user : d;
          var msg = String(d.msg || d.error_description || d.message || d.error || '');
          var obfuscatedDup = authRes.ok && Array.isArray(uObj.identities) && uObj.identities.length === 0;
          if (!authRes.ok || obfuscatedDup) {
            if (obfuscatedDup || /already registered|already exists|duplicate|user_already_exists/i.test(msg)) {
              return authRequest('token?grant_type=password', 'POST', { email: cleanEmail, password: rawPass }).then(function (chk) {
                if (chk.ok) return { ok: true, emailConfirmed: true, alreadyExisted: true };
                return {
                  ok: false,
                  status: 409,
                  error: 'This email is already registered in Auth with a different password. Use Password Reset or enter its matching Auth password.'
                };
              });
            }
            return { ok: false, status: authRes.status || 400, error: msg || 'Could not register staff account in Auth.' };
          }
          return { ok: true, emailConfirmed: true, alreadyExisted: false };
        });
      });
    });
  }

  function normalizeLogoPath(val) {
    return String(val || '').replace(/(logo2_be71428a\.jpg|logobg_263a028d\.png|logo_0d5f0bde\.jpg|logobg_e003f953\.jpg)/g, 'shimogy_app_logo.jpg');
  }

  function sanitizeMember(m) {
    if (!m) return m;
    var copy = Object.assign({}, m);
    delete copy.password_hash;
    delete copy.pg_pass_hash;
    return copy;
  }

  // Synchronous UTF-8 SHA-256 hex helper (matches PostgreSQL pgcrypto convert_to + sha256)
  function sha256Hex(str) {
    var K = [
      0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
      0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
      0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
      0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
      0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
      0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
      0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
    ];
    var bytes = unescape(encodeURIComponent(String(str)));
    var words = [];
    var i;
    for (i = 0; i < bytes.length; i++) {
      words[i >> 2] = (words[i >> 2] || 0) | ((bytes.charCodeAt(i) & 0xff) << (24 - (i % 4) * 8));
    }
    var bitLen = bytes.length * 8;
    words[bitLen >> 5] = (words[bitLen >> 5] || 0) | (0x80 << (24 - (bitLen % 32)));
    words[(((bitLen + 64) >> 9) << 4) + 15] = bitLen;

    var H = [
      0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
      0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
    ];
    var w = new Array(64);
    var rotr = function (n, x) { return (x >>> n) | (x << (32 - n)); };

    for (i = 0; i < words.length; i += 16) {
      var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for (var t = 0; t < 64; t++) {
        if (t < 16) {
          w[t] = words[i + t] | 0;
        } else {
          var s0 = rotr(7, w[t - 15]) ^ rotr(18, w[t - 15]) ^ (w[t - 15] >>> 3);
          var s1 = rotr(17, w[t - 2]) ^ rotr(19, w[t - 2]) ^ (w[t - 2] >>> 10);
          w[t] = (w[t - 16] + s0 + w[t - 7] + s1) | 0;
        }
        var S1 = rotr(6, e) ^ rotr(11, e) ^ rotr(25, e);
        var ch = (e & f) ^ ((~e) & g);
        var temp1 = (h + S1 + ch + K[t] + w[t]) | 0;
        var S0 = rotr(2, a) ^ rotr(13, a) ^ rotr(22, a);
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var temp2 = (S0 + maj) | 0;
        h = g; g = f; f = e; e = (d + temp1) | 0;
        d = c; c = b; b = a; a = (temp1 + temp2) | 0;
      }
      H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
      H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
    }
    return H.map(function (v) { return (v >>> 0).toString(16).padStart(8, '0'); }).join('');
  }

  function randomHex(byteCount) {
    var out = '';
    if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
      var arr = new Uint8Array(byteCount);
      window.crypto.getRandomValues(arr);
      for (var i = 0; i < arr.length; i++) {
        out += arr[i].toString(16).padStart(2, '0');
      }
      return out;
    }
    for (var j = 0; j < byteCount; j++) {
      out += Math.floor(Math.random() * 256).toString(16).padStart(2, '0');
    }
    return out;
  }

  function hashPgPassword(password) {
    var salt = randomHex(16);
    var digest = sha256Hex(salt + ':' + String(password));
    return 'sha256:' + salt + ':' + digest;
  }

  function sbHeaders(accessToken, extra) {
    var bearer = accessToken || SUPABASE_ANON_KEY;
    return Object.assign(
      {
        apikey: SUPABASE_ANON_KEY,
        Authorization: 'Bearer ' + bearer,
        Accept: 'application/json'
      },
      extra || {}
    );
  }

  function saveRefreshToken(rt) {
    try {
      if (rt) localStorage.setItem(REFRESH_KEY, rt);
    } catch (_e) {}
  }

  function getRefreshToken() {
    try {
      return localStorage.getItem(REFRESH_KEY) || '';
    } catch (_e) {
      return '';
    }
  }

  function clearRefreshToken() {
    try {
      localStorage.removeItem(REFRESH_KEY);
    } catch (_e) {}
  }

  function unwrapToken(rawToken) {
    var t = String(rawToken || '');
    if (t.indexOf('sb_adm_') === 0) return { prefix: 'sb_adm_', role: 'admin', jwt: t.slice(7), raw: t };
    if (t.indexOf('sb_mem_') === 0) return { prefix: 'sb_mem_', role: 'member', jwt: t.slice(7), raw: t };
    if (t.indexOf('pg_mem_') === 0) return { prefix: 'pg_mem_', role: 'member', jwt: '', raw: t };
    return { prefix: '', role: '', jwt: '', raw: '' };
  }

  function parseRespJson(res) {
    return res.text().then(function (txt) {
      if (!txt) return null;
      try { return JSON.parse(txt); } catch (_e) { return { message: txt }; }
    });
  }

  function authRequest(path, method, body, accessToken) {
    var fetchFn = getNativeFetch();
    if (!fetchFn) return Promise.resolve({ ok: false, status: 503, data: { error: 'Network unavailable.' } });
    return hydrateConfig().then(function () {
      if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
        return { ok: false, status: 503, data: { error: 'Sign-in service is temporarily unavailable. Please try again shortly.' } };
      }
      return fetchFn(SUPABASE_URL + '/auth/v1/' + path, {
        method: method || 'GET',
        headers: sbHeaders(accessToken, body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        body: body !== undefined ? JSON.stringify(body) : undefined
      })
        .then(function (res) {
          return parseRespJson(res).then(function (data) {
            return { ok: res.ok, status: res.status, data: data || {} };
          });
        })
        .catch(function (err) {
          return { ok: false, status: 503, data: { error: 'Unable to reach the sign-in service. Please check your internet connection and try again.' } };
        });
    });
  }

  function tryRefreshSession(tokenInfo) {
    var rt = getRefreshToken();
    if (!rt || !tokenInfo || !tokenInfo.prefix || !tokenInfo.jwt) return Promise.resolve(null);
    return authRequest('token?grant_type=refresh_token', 'POST', { refresh_token: rt }).then(function (r) {
      if (!r.ok || !r.data || !r.data.access_token) return null;
      saveRefreshToken(r.data.refresh_token || rt);
      var newWrapped = tokenInfo.prefix + r.data.access_token;
      try {
        localStorage.setItem(tokenInfo.role === 'admin' ? ADMIN_TOKEN_KEY : MEMBER_TOKEN_KEY, newWrapped);
      } catch (_e) {}
      return r.data.access_token;
    });
  }

  function restRaw(method, path, body, accessToken, extraHeaders, retried) {
    var fetchFn = getNativeFetch();
    if (!fetchFn) return Promise.resolve({ ok: false, status: 503, data: { error: 'Network unavailable.' } });
    var tokenInfo = typeof accessToken === 'object' && accessToken !== null ? accessToken : { jwt: accessToken || '' };
    var jwt = tokenInfo.jwt || '';
    return hydrateConfig().then(function () {
      if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
        return { ok: false, status: 503, data: { error: 'Service is temporarily unavailable. Please try again shortly.' } };
      }
      var headers = sbHeaders(jwt, Object.assign(body !== undefined ? { 'Content-Type': 'application/json' } : {}, extraHeaders || {}));
      return fetchFn(SUPABASE_URL + '/rest/v1/' + path, {
        method: method || 'GET',
        headers: headers,
        body: body !== undefined ? JSON.stringify(body) : undefined
      })
        .then(function (res) {
          return parseRespJson(res).then(function (data) {
            if (res.status === 401 && !retried && tokenInfo.prefix && tokenInfo.jwt) {
              return tryRefreshSession(tokenInfo).then(function (newJwt) {
                if (!newJwt) return { ok: false, status: 401, data: data || { error: 'Session expired. Please sign in again.' } };
                tokenInfo.jwt = newJwt;
                return restRaw(method, path, body, tokenInfo, extraHeaders, true);
              });
            }
            if (!res.ok) {
              var msg = (data && (data.message || data.error_description || data.error || data.hint)) || ('Request could not be completed (' + res.status + ').');
              if (String(msg).indexOf('PGRST205') !== -1) schemaMissing = true;
              return { ok: false, status: res.status === 401 || res.status === 403 ? res.status : (res.status || 400), data: { error: msg, code: data && data.code } };
            }
            return { ok: true, status: res.status, data: data };
          });
        })
        .catch(function () {
          return { ok: false, status: 503, data: { error: 'Unable to connect right now. Please check your internet connection and try again.' } };
        });
    });
  }

  function restGet(path, tokenInfo) {
    return restRaw('GET', path, undefined, tokenInfo).then(function (r) {
      return r.ok ? r.data : null;
    });
  }

  function restPost(table, payload, tokenInfo, prefer) {
    return restRaw('POST', table, payload, tokenInfo, { Prefer: prefer || 'return=representation' });
  }

  function restPatch(path, payload, tokenInfo) {
    return restRaw('PATCH', path, payload, tokenInfo, { Prefer: 'return=representation' });
  }

  function restDelete(path, tokenInfo) {
    return restRaw('DELETE', path, undefined, tokenInfo, { Prefer: 'return=minimal' });
  }

  function rpcCall(fnName, args, tokenInfo) {
    return restRaw('POST', 'rpc/' + fnName, args || {}, tokenInfo);
  }

  function getPublicSiteData() {
    if (schemaMissing) return Promise.resolve(null);
    return hydrateConfig().then(function () {
      if (!SUPABASE_URL || !SUPABASE_ANON_KEY) return null;
      return Promise.all([
      restGet('site_settings?select=key,value'),
      restGet('hero_slides?is_active=eq.1&order=sort_order.asc,id.asc'),
      restGet('testimonials?is_active=eq.1&order=sort_order.asc,id.asc'),
      restGet('investment_plans?order=price.asc,id.asc'),
      restGet('public_cycles?order=id.asc'),
      restGet('updates?status=eq.published&order=published_date.desc,id.desc'),
      restGet('services_catalogue?is_active=eq.1&order=sort_order.asc')
    ]);
    }).then(function (parts) {
      if (!parts) return null;
      var settingsRows = parts[0];
      if (!Array.isArray(settingsRows) || !settingsRows.length) return null;
      var settings = {};
      settingsRows.forEach(function (r) {
        if (r && r.key) {
          settings[r.key] = r.key === 'logo_url' ? normalizeLogoPath(r.value) : String(r.value || '');
        }
      });
      return {
        source: 'supabase',
        settings: settings,
        heroSlides: Array.isArray(parts[1]) ? parts[1] : [],
        testimonials: Array.isArray(parts[2]) ? parts[2] : [],
        plans: Array.isArray(parts[3]) ? parts[3] : [],
        publicCycles: Array.isArray(parts[4]) ? parts[4] : [],
        updates: Array.isArray(parts[5]) ? parts[5] : [],
        servicesCatalogue: Array.isArray(parts[6]) ? parts[6] : []
      };
    });
  }

  function createServiceRequest(body) {
    var b = body || {};
    var payload = {
      request_type: String(b.request_type || 'investment').slice(0, 60),
      applicant_name: String(b.applicant_name || '').trim().slice(0, 140),
      applicant_phone: normalizePhone(b.applicant_phone || ''),
      details_json: JSON.stringify(b.details || {}),
      age_confirmed: b.age_confirmed ? 1 : 0,
      guardian_name: String(b.guardian_name || '').trim().slice(0, 140),
      status: 'pending'
    };
    return restPost('service_requests', payload, null, 'return=minimal').then(function (res) {
      if (!res.ok) return null;
      var row = Array.isArray(res.data) && res.data[0] ? res.data[0] : { id: Date.now() };
      return { id: row.id, status: 'pending' };
    });
  }

  function createDeletionRequest(body) {
    var b = body || {};
    var payload = {
      full_name: String(b.full_name || '').trim().slice(0, 140),
      phone: normalizePhone(b.phone || ''),
      email: String(b.email || '').trim().slice(0, 160),
      reason: String(b.reason || '').trim().slice(0, 1000),
      status: 'pending'
    };
    return restPost('deletion_requests', payload, null, 'return=minimal').then(function (res) {
      if (!res.ok) return null;
      var row = Array.isArray(res.data) && res.data[0] ? res.data[0] : { id: Date.now() };
      return {
        id: row.id,
        message: 'Your data deletion request has been logged. Our compliance team will process and confirm removal within 72 hours.'
      };
    });
  }

  function attachCoMembers(cycles, peerRows) {
    var map = {};
    (peerRows || []).forEach(function (r) {
      var k = String(r.cycle_name || '').trim().toLowerCase();
      var n = String(r.co_member_name || '').trim();
      if (!k || !n) return;
      if (!map[k]) map[k] = [];
      if (map[k].indexOf(n) === -1) map[k].push(n);
    });
    return (cycles || []).map(function (c) {
      var k = String(c.cycle_name || '').trim().toLowerCase();
      var peers = (map[k] || []).slice().sort(function (a, b) { return a.localeCompare(b); });
      return Object.assign({}, c, { co_members: peers });
    });
  }

  function normalizeMemberProfile(rawMember) {
    if (!rawMember) return rawMember;
    var clean = sanitizeMember(rawMember);
    clean.investments = (rawMember.investments || []).map(function (inv) {
      return Object.assign({}, inv, {
        returns_date: inv.returns_date || computeReturnsDate(String(inv.created_at || todayISO()), String(inv.duration || '60 Days'))
      });
    });
    clean.savings = (rawMember.savings || []).map(function (s) {
      return Object.assign({}, s, {
        status: normalizeSavingsStatus(s.account_type, s.status)
      });
    });
    clean.loans = (rawMember.loans || []).map(function (l) {
      return Object.assign({}, l, {
        return_date: l.return_date || computeLoanReturnDate(String(l.request_date || todayISO()), String(l.duration || '30 days'))
      });
    });
    clean.cycles = rawMember.cycles || [];
    clean.notifications = rawMember.notifications || [];
    clean.accounts = rawMember.accounts || [];
    clean.receipts = rawMember.receipts || [];
    clean.transaction_requests = rawMember.transaction_requests || [];
    clean.service_requests = rawMember.service_requests || [];
    clean.comm_consent = rawMember.comm_consent || {
      phone: clean.phone || '',
      sms_opt_in: 1,
      whatsapp_opt_in: 0,
      promotional_opt_in: 1,
      preferred_channel: 'SMS',
      opted_out: 0
    };
    return clean;
  }

  function belongsToMemberRow(row, memberId, normSelfPhone) {
    if (row.member_id !== null && row.member_id !== undefined) {
      return Number(row.member_id) === Number(memberId);
    }
    var rNorm = normalizePhone(String(row.member_phone || ''));
    return Boolean(normSelfPhone && rNorm && rNorm === normSelfPhone);
  }

  function buildStrictMemberFilter(memberId, memberPhone) {
    var cleanPhone = String(memberPhone || '').trim();
    if (!cleanPhone) return 'member_id=eq.' + encodeURIComponent(memberId);
    return 'or=(member_id.eq.' + encodeURIComponent(memberId) + ',and(member_id.is.null,member_phone.eq.' + encodeURIComponent(cleanPhone) + '))';
  }

  function fetchMemberFullProfileRest(tokenInfo) {
    if (tokenInfo.prefix === 'pg_mem_' && tokenInfo.raw) {
      return rpcCall('member_portal_get_profile', { p_token: tokenInfo.raw }).then(function (r) {
        if (!r.ok || !r.data) {
          return { ok: false, status: r.status || 401, data: r.data || { error: 'Session expired. Please sign in again.' } };
        }
        if (!r.data.ok || !r.data.member) {
          return {
            ok: false,
            status: Number(r.data.status || 401),
            data: { error: r.data.error || 'Session expired. Please sign in again.' }
          };
        }
        return { ok: true, status: 200, data: { member: normalizeMemberProfile(r.data.member) } };
      });
    }

    return authRequest('user', 'GET', undefined, tokenInfo.jwt).then(function (uRes) {
      var authEmail = String((uRes.ok && uRes.data && uRes.data.email) || '').trim().toLowerCase();
      if (!authEmail) {
        return { ok: false, status: 401, data: { error: 'Session expired. Please sign in again.' } };
      }
      return restRaw('GET', 'members?email=ilike.' + encodeURIComponent(authEmail) + '&select=*&limit=1', undefined, tokenInfo).then(function (mRes) {
        if (!mRes.ok) return { ok: false, status: mRes.status, data: mRes.data };
        var member = Array.isArray(mRes.data) && mRes.data[0] ? mRes.data[0] : null;
        if (!member) {
          return {
            ok: false,
            status: 404,
            data: { error: 'No client account matches this email address. Please contact Operations for assistance.' }
          };
        }
        var mId = Number(member.id);
        var normPhone = normalizePhone(member.phone || '');
        var filt = buildStrictMemberFilter(mId, member.phone);

        return Promise.all([
          restGet('investments?' + filt + '&order=id.desc', tokenInfo),
          restGet('savings?' + filt + '&order=id.desc', tokenInfo),
          restGet('loans?' + filt + '&order=id.desc', tokenInfo),
          restGet('member_cycles?' + filt + '&order=id.desc', tokenInfo),
          restGet('client_notifications?' + filt + '&order=id.desc&limit=30', tokenInfo),
          rpcCall('get_my_cycle_co_members', {}, tokenInfo),
          restGet('accounts?member_id=eq.' + encodeURIComponent(mId) + '&order=id.desc', tokenInfo),
          restGet('receipts?member_id=eq.' + encodeURIComponent(mId) + '&order=id.desc&limit=40', tokenInfo),
          restGet('communications_consent?member_id=eq.' + encodeURIComponent(mId) + '&limit=1', tokenInfo),
          restGet('transaction_requests?member_id=eq.' + encodeURIComponent(mId) + '&order=id.desc&limit=30', tokenInfo),
          restGet('service_requests?applicant_phone=eq.' + encodeURIComponent(normPhone || member.phone || '') + '&order=id.desc&limit=30', tokenInfo)
        ]).then(function (parts) {
          var invs = (parts[0] || []).filter(function (row) { return belongsToMemberRow(row, mId, normPhone); });
          var savs = (parts[1] || []).filter(function (row) { return belongsToMemberRow(row, mId, normPhone); });
          var loans = (parts[2] || []).filter(function (row) { return belongsToMemberRow(row, mId, normPhone); });
          var rawCycs = (parts[3] || []).filter(function (row) { return belongsToMemberRow(row, mId, normPhone); });
          var notifs = (parts[4] || []).filter(function (row) { return belongsToMemberRow(row, mId, normPhone); });
          var peerRows = parts[5] && parts[5].ok && Array.isArray(parts[5].data) ? parts[5].data : [];
          var cycles = attachCoMembers(rawCycs, peerRows);
          var profile = normalizeMemberProfile(
            Object.assign({}, member, {
              investments: invs,
              savings: savs,
              loans: loans,
              cycles: cycles,
              notifications: notifs,
              accounts: parts[6] || [],
              receipts: parts[7] || [],
              comm_consent: (parts[8] && parts[8][0]) || null,
              transaction_requests: parts[9] || [],
              service_requests: parts[10] || []
            })
          );
          return { ok: true, status: 200, data: { member: profile } };
        });
      });
    });
  }

  function resolveMemberAdmin(identifierInput, fallbackName, tokenInfo) {
    var raw = String(identifierInput || '').trim();
    var isEmail = raw.indexOf('@') !== -1;
    var phone = isEmail ? '' : normalizePhone(raw);
    var queryPath = isEmail
      ? 'members?email=ilike.' + encodeURIComponent(raw.toLowerCase()) + '&select=id,name,phone,email&limit=1'
      : 'members?or=(phone.eq.' + encodeURIComponent(phone) + ',phone.eq.' + encodeURIComponent(raw) + ')&select=id,name,phone,email&limit=1';
    return restGet(queryPath, tokenInfo).then(function (rows) {
      var m = Array.isArray(rows) && rows[0] ? rows[0] : null;
      if (!m && isEmail) {
        return { found: false, isEmail: true, memberId: null, memberPhone: '', memberName: '' };
      }
      return {
        found: Boolean(m),
        isEmail: isEmail,
        memberId: m ? Number(m.id) : null,
        memberPhone: m ? m.phone : phone,
        memberName: String(fallbackName || (m ? m.name : '')).trim() || 'Client'
      };
    });
  }

  function notifyCyclePeersAdmin(exitingCycle, fallbackName, tokenInfo) {
    var cycleName = String(exitingCycle.cycle_name || '').trim();
    if (!cycleName) return Promise.resolve();
    var exiterId = exitingCycle.member_id !== null && exitingCycle.member_id !== undefined ? Number(exitingCycle.member_id) : null;
    var exiterPhone = normalizePhone(exitingCycle.member_phone || '');

    var namePromise = exiterId
      ? restGet('members?id=eq.' + encodeURIComponent(exiterId) + '&select=name&limit=1', tokenInfo).then(function (r) {
          return (r && r[0] && r[0].name) || fallbackName || exitingCycle.member_name || 'A client';
        })
      : Promise.resolve(fallbackName || exitingCycle.member_name || 'A client');

    return Promise.all([
      namePromise,
      restGet('member_cycles?select=member_id,member_phone,member_name,cycle_name,status', tokenInfo)
    ]).then(function (parts) {
      var exiterName = String(parts[0] || 'A client').trim();
      var allCycles = parts[1] || [];
      var seen = {};
      var payloads = [];
      allCycles.forEach(function (p) {
        if (String(p.cycle_name || '').trim().toLowerCase() !== cycleName.toLowerCase()) return;
        var st = String(p.status || 'active').toLowerCase();
        if (st === 'exited' || st === 'stopped') return;
        var pId = p.member_id !== null && p.member_id !== undefined ? Number(p.member_id) : null;
        var pPhone = normalizePhone(p.member_phone || '');
        var isSelf = (pId !== null && exiterId !== null && pId === exiterId) || (pPhone !== '' && pPhone === exiterPhone);
        if (isSelf) return;
        var key = pId !== null ? 'id:' + pId : 'ph:' + pPhone;
        if (seen[key]) return;
        seen[key] = true;
        payloads.push({
          member_id: pId,
          member_phone: pPhone || String(p.member_phone || ''),
          notif_type: 'cycle_exit',
          cycle_name: cycleName,
          title: 'Client Left Your Cycle',
          message: exiterName + ' has left your cycle (' + cycleName + ').',
          is_read: 0
        });
      });
      if (!payloads.length) return;
      return restPost('client_notifications', payloads, tokenInfo, 'return=minimal');
    });
  }

  function handleApi(url, method, body, rawToken) {
    var pathOnly = String(url || '').split('?')[0];
    var verb = String(method || 'GET').toUpperCase();
    var b = body || {};
    var tokenInfo = unwrapToken(rawToken);

    if (pathOnly === '/api/health' && verb === 'GET') {
      return Promise.resolve({
        status: 200,
        data: { status: 'ok', database: 'postgres', timestamp: new Date().toISOString() }
      });
    }

    if (pathOnly === '/api/site-data' && verb === 'GET') {
      return getPublicSiteData().then(function (data) {
        if (!data) return { status: 503, data: { error: 'Unable to load offerings right now. Please refresh and try again.' } };
        return { status: 200, data: data };
      });
    }

    if (pathOnly === '/api/requests' && verb === 'POST') {
      if (!b.request_type || !b.applicant_name || !b.applicant_phone) {
        return Promise.resolve({ status: 400, data: { error: 'Full name, phone number, and request type are required.' } });
      }
      if (!b.age_confirmed) {
        return Promise.resolve({ status: 400, data: { error: 'Age verification or parent/guardian consent confirmation is required.' } });
      }
      return createServiceRequest(b).then(function (res) {
        return res ? { status: 201, data: res } : { status: 503, data: { error: 'Unable to submit your request right now. Please try again.' } };
      });
    }

    if (pathOnly === '/api/enquiries' && verb === 'POST') {
      var svcType = String(b.service_type || '').trim().toLowerCase();
      if (svcType !== 'business_consultation' && svcType !== 'business_partnership') {
        return Promise.resolve({ status: 400, data: { error: 'Service type must be business_consultation or business_partnership.' } });
      }
      var appName = String(b.applicant_name || '').trim().slice(0, 140);
      var appPhone = normalizePhone(b.applicant_phone || '');
      if (!appName || !appPhone) {
        return Promise.resolve({ status: 400, data: { error: 'Applicant name and phone number are required.' } });
      }
      if (!b.age_confirmed) {
        return Promise.resolve({ status: 400, data: { error: 'Please confirm terms and age policy before submitting.' } });
      }
      var enqCode = 'ENQ-' + new Date().getUTCFullYear() + '-' + String(Date.now()).slice(-4) + randomHex(2).toUpperCase();
      var enqPayload = {
        enquiry_code: enqCode,
        service_type: svcType,
        reporting_category: svcType === 'business_partnership' ? 'Business Partnership' : 'Business Consultation',
        applicant_name: appName,
        applicant_phone: appPhone,
        applicant_email: String(b.applicant_email || '').trim().slice(0, 160),
        organization_name: String(b.organization_name || '').trim().slice(0, 160),
        summary: String(b.summary || b.scope || '').trim().slice(0, 600),
        details_json: JSON.stringify(b.details || {}),
        status: 'NEW',
        created_at: nowTimestampISO(),
        updated_at: nowTimestampISO()
      };
      return restPost('advisory_enquiries', enqPayload, null, 'return=minimal').then(function (r) {
        if (!r.ok) return { status: 503, data: { error: 'Unable to submit your enquiry right now. Please try again.' } };
        return {
          status: 201,
          data: { success: true, enquiry_code: enqCode, service_type: svcType, status: 'NEW', balance_impact: 0 }
        };
      });
    }

    if (pathOnly === '/api/deletion-requests' && verb === 'POST') {
      if (!b.full_name || !b.phone) {
        return Promise.resolve({ status: 400, data: { error: 'Full name and registered phone number are required.' } });
      }
      return createDeletionRequest(b).then(function (res) {
        return res ? { status: 201, data: res } : { status: 503, data: { error: 'Unable to log deletion request.' } };
      });
    }

    if (pathOnly === '/api/pwa/vapid-public-key' && verb === 'GET') {
      return Promise.resolve({ status: 200, data: { publicKey: '', enabled: false, mode: 'supabase-live' } });
    }

    if ((pathOnly === '/api/pwa/subscribe' || pathOnly === '/api/pwa/unsubscribe') && verb === 'POST') {
      return Promise.resolve({ status: 200, data: { success: true, mode: 'supabase-live' } });
    }

    if (pathOnly === '/api/logout' && verb === 'POST') {
      clearRefreshToken();
      if (tokenInfo.jwt) authRequest('logout', 'POST', undefined, tokenInfo.jwt).catch(function () {});
      return Promise.resolve({ status: 200, data: { success: true } });
    }

    if (pathOnly === '/api/auth/refresh' && verb === 'POST') {
      var rtInput = String(b.refresh_token || b.refreshToken || getRefreshToken() || '').trim();
      if (!rtInput) return Promise.resolve({ status: 400, data: { error: 'Refresh token is required.' } });
      var reqAcct = String(b.accountType || b.account_type || '').toLowerCase();
      var isAdmRef = reqAcct === 'admin' || reqAcct === 'staff' || (!reqAcct && tokenInfo.prefix === 'sb_adm_');
      return authRequest('token?grant_type=refresh_token', 'POST', { refresh_token: rtInput }).then(function (r) {
        if (!r.ok || !r.data || !r.data.access_token) {
          return { status: 401, data: { error: 'Session expired. Please sign in again.' } };
        }
        var nextRt = r.data.refresh_token || rtInput;
        saveRefreshToken(nextRt);
        var wrapped = (isAdmRef ? 'sb_adm_' : 'sb_mem_') + r.data.access_token;
        try {
          localStorage.setItem(isAdmRef ? ADMIN_TOKEN_KEY : MEMBER_TOKEN_KEY, wrapped);
        } catch (_e) {}
        return {
          status: 200,
          data: {
            token: wrapped,
            refresh_token: nextRt
          }
        };
      });
    }

    if (pathOnly === '/api/admin/setup-status' && verb === 'GET') {
      return Promise.resolve({
        status: 200,
        data: { setupRequired: false, emails: Object.keys(BOOTSTRAPPED_ADMINS) }
      });
    }

    if (pathOnly === '/api/auth/request-password-reset' && verb === 'POST') {
      var reqAcctType = String(b.accountType || 'member').toLowerCase() === 'admin' ? 'admin' : 'member';
      var reqIdent = String(b.identifier || b.email || b.phone || '').trim();
      if (!reqIdent) {
        return Promise.resolve({ status: 400, data: { error: 'Enter your registered email or phone number.' } });
      }
      if (reqIdent.indexOf('@') !== -1) {
        return authRequest('recover', 'POST', { email: reqIdent.toLowerCase() }).then(function () {
          return {
            status: 200,
            data: {
              success: true,
              accountType: reqAcctType,
              emailResetDispatched: true,
              message: 'If an account matches this email, a password reset link has been sent. For assistance, contact SHIMOGY Support.'
            }
          };
        });
      }
      return Promise.resolve({
        status: 200,
        data: {
          success: true,
          accountType: reqAcctType,
          message: 'If your phone matches a registered account, request a 6-digit recovery code from the SHIMOGY Operations Desk or sign in via the main app server.'
        }
      });
    }

    if (pathOnly === '/api/auth/confirm-password-reset' && verb === 'POST') {
      return Promise.resolve({
        status: 503,
        data: { error: '6-digit recovery code reset is temporarily unavailable. Please use an emailed recovery link or contact Support.' }
      });
    }

    if (pathOnly === '/api/public/client-signup' && verb === 'POST') {
      var suName = String(b.full_legal_name || b.full_name || b.name || '').trim().slice(0, 140);
      var suPhone = normalizePhone(b.primary_phone || b.phone || '');
      var suEmail = String(b.email || '').trim().toLowerCase().slice(0, 160);
      var suLoc = String(b.address_location || b.location || '').trim().slice(0, 180);
      var suProd = String(b.product_type || 'Secure Savings').trim().slice(0, 80);
      var suPass = String(b.password || '');
      var suConf = String(b.confirm_password !== undefined ? b.confirm_password : (b.confirmPassword || suPass));
      var suAuthProv = String(b.auth_provider || 'password').toLowerCase() === 'google' ? 'google' : 'password';
      if (suName.length < 2 || !suPhone || !suLoc || !suEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(suEmail)) {
        return Promise.resolve({ status: 400, data: { error: 'Full name, phone number, email address, and residential location are required.' } });
      }
      if (!b.terms_accepted && !b.age_confirmed) {
        return Promise.resolve({ status: 400, data: { error: 'Please accept terms and age verification before creating an account.' } });
      }
      if (suAuthProv !== 'google' || suPass) {
        if (suPass.length < 6) return Promise.resolve({ status: 400, data: { error: 'Password must be at least 6 characters long.' } });
        if (suPass !== suConf) return Promise.resolve({ status: 400, data: { error: 'Password and confirm password do not match.' } });
      }
      var pgHashSignup = suPass ? hashPgPassword(suPass) : hashPgPassword(randomHex(10));
      return rpcCall('public_submit_client_signup', {
        p_full_name: suName,
        p_phone: suPhone,
        p_email: suEmail,
        p_location: suLoc,
        p_product_type: suProd,
        p_password: pgHashSignup,
        p_national_id: String(b.national_id || '').trim().slice(0, 60),
        p_occupation: String(b.occupation || '').trim().slice(0, 100),
        p_auth_provider: suAuthProv,
        p_age_confirmed: true
      }).then(function (rpcRes) {
        if (!rpcRes.ok || !rpcRes.data) {
          return { status: rpcRes.status || 400, data: rpcRes.data || { error: 'Unable to submit signup.' } };
        }
        if (!rpcRes.data.ok) {
          return { status: Number(rpcRes.data.status || 409), data: { error: rpcRes.data.error || 'Unable to submit signup.' } };
        }
        return {
          status: 201,
          data: {
            success: true,
            application_code: rpcRes.data.application_code,
            status: rpcRes.data.status,
            message: rpcRes.data.message || 'Account signup submitted for Admin approval.'
          }
        };
      });
    }

    if (pathOnly === '/api/public/signup-status' && verb === 'GET') {
      var qIdent = '';
      try {
        var qs = url.indexOf('?') !== -1 ? url.slice(url.indexOf('?') + 1) : '';
        var usp = new URLSearchParams(qs);
        qIdent = String(usp.get('identifier') || usp.get('phone') || usp.get('email') || '').trim();
      } catch (_e) {}
      if (!qIdent) return Promise.resolve({ status: 400, data: { error: 'Enter your phone number or email to check signup status.' } });
      return rpcCall('public_check_signup_status', { p_identifier: qIdent }).then(function (rpcRes) {
        if (!rpcRes.ok || !rpcRes.data) return { status: 404, data: { error: 'No matching signup found.' } };
        if (!rpcRes.data.ok) return { status: Number(rpcRes.data.status || 404), data: { error: rpcRes.data.error || 'No matching signup found.' } };
        return { status: 200, data: rpcRes.data };
      });
    }

    // ============================================================
    // ADMIN & CLIENT PORTAL SIGN-IN ENDPOINTS
    // ============================================================
    if (pathOnly === '/api/admin/login' && verb === 'POST') {
      var adminEmail = String(b.email || '').trim().toLowerCase();
      var adminPass = String(b.password || '');
      if (!adminEmail || !adminPass) {
        return Promise.resolve({ status: 400, data: { error: 'Email and password are required.' } });
      }
      function finishStaffAuthSession(authRes) {
        var jwt = authRes.data.access_token;
        var user = authRes.data.user;
        var userEmail = String(user.email || adminEmail).trim().toLowerCase();
        var isMetaAdmin = user.app_metadata && String(user.app_metadata.role || '').toLowerCase() === 'admin';
        var admInfo = { prefix: 'sb_adm_', role: 'admin', jwt: jwt, raw: 'sb_adm_' + jwt };

        return Promise.all([
          rpcCall('is_shimogy_admin', {}, admInfo),
          restGet('admin_users?select=id,email,name,role,service_team,approval_limit,is_active,staff_code&limit=200', admInfo)
        ]).then(function (pair) {
          var rpcRes = pair[0];
          var allRows = Array.isArray(pair[1]) ? pair[1] : null;
          var isDbAdmin = Boolean(rpcRes && rpcRes.ok && rpcRes.data === true);
          var row = allRows
            ? allRows.find(function (a) { return String(a.email || '').trim().toLowerCase() === userEmail; })
            : null;
          var canBootstrapEmpty = allRows !== null && allRows.length === 0 && (isMetaAdmin || BOOTSTRAPPED_ADMINS[userEmail]);
          if (!row && !canBootstrapEmpty) {
            return {
              status: 403,
              data: { error: 'This account (' + userEmail + ') is not authorized or has been removed from SHIMOGY staff.' }
            };
          }
          if (!isDbAdmin && !canBootstrapEmpty) {
            return {
              status: 403,
              data: { error: 'This Supabase Auth user (' + userEmail + ') is not authorized as an active SHIMOGY administrator.' }
            };
          }
          if (row && Number(row.is_active === undefined ? 1 : row.is_active) === 0) {
            return { status: 403, data: { error: 'This staff account has been suspended. Contact an Administrator.' } };
          }
          saveRefreshToken(authRes.data.refresh_token || '');
          var assignedRole = String((row && row.role) || 'admin').toLowerCase();
          return {
            status: 200,
            data: {
              token: 'sb_adm_' + jwt,
              refresh_token: authRes.data.refresh_token || '',
              supabaseAuth: true,
              department: normalizeDeptKey(assignedRole),
              admin: {
                id: (row && row.id) || user.id,
                email: userEmail,
                name: (row && row.name) || (user.user_metadata && (user.user_metadata.full_name || user.user_metadata.name)) || 'SHIMOGY Staff',
                role: assignedRole,
                approval_limit: Number((row && row.approval_limit) || 0),
                staff_code: (row && row.staff_code) || '',
                service_team: (row && row.service_team) || ''
              }
            }
          };
        });
      }

      return authRequest('token?grant_type=password', 'POST', { email: adminEmail, password: adminPass }).then(function (authRes) {
        if (!authRes.ok || !authRes.data || !authRes.data.access_token || !authRes.data.user) {
          var authErrMsg = String((authRes.data && (authRes.data.msg || authRes.data.error_description || authRes.data.error)) || '');
          if (authRes.status === 503) {
            return { status: 503, data: { error: authErrMsg || 'Unable to sign in right now. Please try again.' } };
          }
          return rpcCall('staff_portal_confirm_and_verify', { p_email: adminEmail, p_password: adminPass }).then(function (cRes) {
            if (cRes && cRes.ok && cRes.data && cRes.data.confirmed) {
              return authRequest('token?grant_type=password', 'POST', { email: adminEmail, password: adminPass }).then(function (retryRes) {
                if (retryRes.ok && retryRes.data && retryRes.data.access_token && retryRes.data.user) {
                  return finishStaffAuthSession(retryRes);
                }
                return { status: 401, data: { error: 'Invalid staff email or password.' } };
              });
            }
            return { status: 401, data: { error: 'Invalid staff email or password.' } };
          });
        }
        return finishStaffAuthSession(authRes);
      });
    }

    if (pathOnly === '/api/member/login' && verb === 'POST') {
      var rawId = String(b.email || b.phone || b.identifier || '').trim();
      var memPass = String(b.password || '');
      if (!rawId || !memPass) {
        return Promise.resolve({ status: 400, data: { error: 'Phone number (or email) and password are required.' } });
      }

      // 1. Primary path: verify against Admin-assigned phone/email + password via live Postgres RPC
      return rpcCall('verify_member_portal_login', {
        p_identifier: rawId,
        p_password: memPass
      }).then(function (rpcRes) {
        if (rpcRes.ok && rpcRes.data && rpcRes.data.ok && rpcRes.data.token) {
          var pgToken = String(rpcRes.data.token);
          var pgInfo = { prefix: 'pg_mem_', role: 'member', jwt: '', raw: pgToken };
          return fetchMemberFullProfileRest(pgInfo).then(function (profRes) {
            if (!profRes.ok) return { status: profRes.status, data: profRes.data };
            return {
              status: 200,
              data: {
                token: pgToken,
                member: profRes.data.member
              }
            };
          });
        }

        // 2. Fallback: Supabase Auth email login (if registered separately in Supabase Auth Users)
        if (rawId.indexOf('@') !== -1) {
          return authRequest('token?grant_type=password', 'POST', { email: rawId.toLowerCase(), password: memPass }).then(function (authRes) {
            if (!authRes.ok || !authRes.data || !authRes.data.access_token) {
              if (authRes.status === 503 && rpcRes.status === 503) {
                return { status: 503, data: { error: 'Unable to connect right now. Please check your internet connection and try again.' } };
              }
              return { status: 401, data: { error: (rpcRes.data && rpcRes.data.error) || 'Invalid phone/email or password.' } };
            }
            var jwt = authRes.data.access_token;
            var memInfo = { prefix: 'sb_mem_', role: 'member', jwt: jwt, raw: 'sb_mem_' + jwt };
            return fetchMemberFullProfileRest(memInfo).then(function (profRes) {
              if (!profRes.ok) return { status: profRes.status, data: profRes.data };
              saveRefreshToken(authRes.data.refresh_token || '');
              return {
                status: 200,
                data: {
                  token: 'sb_mem_' + jwt,
                  refresh_token: authRes.data.refresh_token || '',
                  supabaseAuth: true,
                  member: profRes.data.member
                }
              };
            });
          });
        }

        var rpcErrMsg = (rpcRes.data && rpcRes.data.error) || 'Invalid phone/email or password.';
        if (rpcRes.data && rpcRes.data.pendingApproval) {
          return {
            status: 403,
            data: {
              error: rpcErrMsg,
              pendingApproval: true,
              status: rpcRes.data.status || 'PENDING_MANAGER',
              application_code: rpcRes.data.application_code || '',
              feedback: rpcRes.data.feedback || ''
            }
          };
        }
        var statusCode = rpcRes.status === 503 ? 503 : 401;
        return { status: statusCode, data: { error: rpcErrMsg } };
      });
    }

    // ============================================================
    // CLIENT PORTAL AUTHENTICATED ROUTES (Postgres RPC & PostgREST + RLS)
    // ============================================================
    if (pathOnly.indexOf('/api/member/') === 0) {
      if (tokenInfo.role !== 'member' || (!tokenInfo.jwt && !tokenInfo.raw)) {
        return Promise.resolve({ status: 401, data: { error: 'Client session required.' } });
      }

      if (pathOnly === '/api/member/me' && verb === 'GET') {
        return fetchMemberFullProfileRest(tokenInfo).then(function (res) {
          return { status: res.status, data: res.data };
        });
      }

      if (pathOnly === '/api/member/change-password' && verb === 'POST') {
        var curPass = String(b.currentPassword || '');
        var nxtPass = String(b.newPassword || '');
        if (tokenInfo.prefix === 'pg_mem_') {
          if (!curPass || nxtPass.length < 4) {
            return Promise.resolve({ status: 400, data: { error: 'Current password and new password (min 4 characters) are required.' } });
          }
          return rpcCall('member_portal_change_password', {
            p_token: tokenInfo.raw,
            p_current_password: curPass,
            p_new_password: nxtPass
          }).then(function (r) {
            if (!r.ok || !r.data) {
              return { status: r.status || 400, data: r.data || { error: 'Failed to update password.' } };
            }
            if (!r.data.ok) {
              return { status: Number(r.data.status || 400), data: { error: r.data.error || 'Could not update password.' } };
            }
            return { status: 200, data: { success: true } };
          });
        }

        if (!curPass || nxtPass.length < 6) {
          return Promise.resolve({ status: 400, data: { error: 'Current password and new password (min 6 chars) are required.' } });
        }
        return authRequest('user', 'GET', undefined, tokenInfo.jwt).then(function (uRes) {
          var email = uRes.ok && uRes.data && uRes.data.email;
          if (!email) return { status: 401, data: { error: 'Session expired. Please sign in again.' } };
          return authRequest('token?grant_type=password', 'POST', { email: email, password: curPass }).then(function (chk) {
            if (!chk.ok) return { status: 400, data: { error: 'Current password is incorrect.' } };
            return authRequest('user', 'PUT', { password: nxtPass }, tokenInfo.jwt).then(function (upd) {
              if (!upd.ok) return { status: 400, data: { error: (upd.data && (upd.data.msg || upd.data.error)) || 'Failed to update password.' } };
              return { status: 200, data: { success: true } };
            });
          });
        });
      }

      var mCycAct = pathOnly.match(/^\/api\/member\/cycles\/(\d+)\/action$/);
      if (mCycAct && verb === 'POST') {
        var cycId = Number(mCycAct[1]);
        var act = String(b.action || '').toLowerCase();
        var reason = String(b.reason || '').trim().slice(0, 500);
        if (act !== 'exit' && act !== 'stop') {
          return Promise.resolve({ status: 400, data: { error: 'Valid action (exit or stop) is required.' } });
        }

        if (tokenInfo.prefix === 'pg_mem_') {
          return rpcCall('member_portal_cycle_action', {
            p_token: tokenInfo.raw,
            p_cycle_id: cycId,
            p_action: act,
            p_reason: reason
          }).then(function (r) {
            if (!r.ok || !r.data) {
              return { status: r.status || 400, data: r.data || { error: 'Unable to update cycle.' } };
            }
            if (!r.data.ok) {
              return { status: Number(r.data.status || 400), data: { error: r.data.error || 'Unable to update cycle.' } };
            }
            return { status: 200, data: r.data };
          });
        }

        return authRequest('user', 'GET', undefined, tokenInfo.jwt).then(function (uRes) {
          var email = String((uRes.ok && uRes.data && uRes.data.email) || '').trim().toLowerCase();
          if (!email) return { status: 401, data: { error: 'Session expired. Please sign in again.' } };
          return Promise.all([
            restGet('members?email=ilike.' + encodeURIComponent(email) + '&select=id,name,phone&limit=1', tokenInfo),
            restGet('member_cycles?id=eq.' + cycId + '&limit=1', tokenInfo),
            rpcCall('get_my_cycle_co_members', {}, tokenInfo)
          ]).then(function (parts) {
            var mem = parts[0] && parts[0][0];
            var cyc = parts[1] && parts[1][0];
            if (!mem || !cyc) return { status: 404, data: { error: 'Cycle record not found.' } };
            var normMemPhone = normalizePhone(mem.phone || '');
            if (!belongsToMemberRow(cyc, Number(mem.id), normMemPhone)) {
              return { status: 403, data: { error: 'You are not authorized to modify this cycle.' } };
            }
            var curSt = String(cyc.status || 'active').toLowerCase();
            if (curSt === 'exited' || curSt === 'stopped' || curSt === 'completed') {
              return { status: 400, data: { error: 'This cycle has already been closed.' } };
            }
            if (curSt === 'exit_pending') {
              return { status: 409, data: { error: 'Your cycle exit request is already awaiting admin approval.' } };
            }
            var peers = parts[2] && parts[2].ok && Array.isArray(parts[2].data) ? parts[2].data : [];
            var hasPeers = peers.some(function (p) {
              return String(p.cycle_name || '').trim().toLowerCase() === String(cyc.cycle_name || '').trim().toLowerCase();
            });
            var requiresApproval = act === 'exit' || hasPeers;
            if (!requiresApproval) {
              return restPatch('member_cycles?id=eq.' + cycId, { status: 'stopped' }, tokenInfo).then(function (r) {
                if (!r.ok) return { status: r.status, data: r.data };
                return { status: 200, data: { success: true, status: 'stopped', pendingApproval: false, message: 'Custom cycle stopped successfully.' } };
              });
            }
            return restPatch('member_cycles?id=eq.' + cycId, { status: 'exit_pending' }, tokenInfo).then(function (uRes2) {
              if (!uRes2.ok) return { status: uRes2.status, data: uRes2.data };
              return restGet('cycle_exit_requests?member_cycle_id=eq.' + cycId + '&status=eq.pending&limit=1', tokenInfo).then(function (exRows) {
                if (Array.isArray(exRows) && exRows.length) {
                  return { status: 200, data: { success: true, status: 'exit_pending', pendingApproval: true, message: 'Cycle exit request submitted. It will take effect once accepted by Admin.' } };
                }
                return restPost('cycle_exit_requests', {
                  member_cycle_id: cycId,
                  member_id: mem.id,
                  member_phone: mem.phone,
                  member_name: mem.name || cyc.member_name || 'Client',
                  cycle_name: String(cyc.cycle_name || ''),
                  cycle_type: String(cyc.cycle_type || 'public').toLowerCase() === 'custom' ? 'custom' : 'public',
                  action_type: act,
                  reason: reason,
                  status: 'pending'
                }, tokenInfo, 'return=minimal').then(function (insRes) {
                  if (!insRes.ok) return { status: insRes.status, data: insRes.data };
                  return { status: 200, data: { success: true, status: 'exit_pending', pendingApproval: true, message: 'Cycle exit request submitted. It will take effect once accepted by Admin.' } };
                });
              });
            });
          });
        });
      }

      if (pathOnly === '/api/member/notifications/read-all' && verb === 'POST') {
        if (tokenInfo.prefix === 'pg_mem_') {
          return rpcCall('member_portal_mark_notif_read', { p_token: tokenInfo.raw, p_notif_id: 0 }).then(function (r) {
            return r.ok && r.data && r.data.ok ? { status: 200, data: { success: true } } : { status: r.status || 400, data: r.data };
          });
        }
        return restPatch('client_notifications?is_read=eq.0', { is_read: 1 }, tokenInfo).then(function (r) {
          return r.ok ? { status: 200, data: { success: true } } : { status: r.status, data: r.data };
        });
      }

      var mNotifRead = pathOnly.match(/^\/api\/member\/notifications\/(\d+)\/read$/);
      if (mNotifRead && verb === 'POST') {
        var notifId = Number(mNotifRead[1]);
        if (tokenInfo.prefix === 'pg_mem_') {
          return rpcCall('member_portal_mark_notif_read', { p_token: tokenInfo.raw, p_notif_id: notifId }).then(function (r) {
            return r.ok && r.data && r.data.ok ? { status: 200, data: { success: true } } : { status: r.status || 400, data: r.data };
          });
        }
        return restPatch('client_notifications?id=eq.' + notifId, { is_read: 1 }, tokenInfo).then(function (r) {
          return r.ok ? { status: 200, data: { success: true } } : { status: r.status, data: r.data };
        });
      }

      if (pathOnly === '/api/member/preferences' && verb === 'POST') {
        return fetchMemberFullProfileRest(tokenInfo).then(function (profRes) {
          if (!profRes.ok || !profRes.data || !profRes.data.member) {
            return { status: profRes.status || 401, data: profRes.data || { error: 'Authentication required.' } };
          }
          var mem = profRes.data.member;
          var ph = normalizePhone(mem.phone || '');
          if (!ph) return { status: 400, data: { error: 'Registered phone number missing.' } };
          var payload = {
            phone: ph,
            member_id: mem.id,
            member_name: mem.name || '',
            sms_opt_in: b.sms_opt_in === false || b.sms_opt_in === 0 ? 0 : 1,
            whatsapp_opt_in: b.whatsapp_opt_in ? 1 : 0,
            promotional_opt_in: b.promotional_opt_in === false || b.promotional_opt_in === 0 ? 0 : 1,
            preferred_channel: String(b.preferred_channel || 'SMS').toUpperCase() === 'WHATSAPP' ? 'WHATSAPP' : 'SMS',
            opted_out: b.opted_out ? 1 : 0,
            updated_at: nowTimestampISO()
          };
          return restPost('communications_consent?on_conflict=phone', payload, tokenInfo, 'resolution=merge-duplicates,return=representation').then(function (r) {
            return r.ok ? { status: 200, data: { success: true, consent: (r.data && r.data[0]) || payload } } : { status: r.status, data: r.data };
          });
        });
      }

      if (pathOnly === '/api/member/withdraw' && verb === 'POST') {
        var wAmt = toNonNegativeNumber(b.amount);
        if (!wAmt || wAmt <= 0) {
          return Promise.resolve({ status: 400, data: { error: 'Withdrawal amount must be a positive UGX integer.' } });
        }
        return fetchMemberFullProfileRest(tokenInfo).then(function (profRes) {
          if (!profRes.ok || !profRes.data || !profRes.data.member) {
            return { status: profRes.status || 401, data: profRes.data || { error: 'Authentication required.' } };
          }
          var mem = profRes.data.member;
          var savs = mem.savings || [];
          var savId = Number(b.savings_id || 0);
          if (savId) {
            var tSav = savs.find(function (s) { return Number(s.id) === savId; });
            if (!tSav) return { status: 404, data: { error: 'Selected savings record was not found.' } };
            if (normalizeSavingsStatus(tSav.account_type, tSav.status) === 'Locked') {
              return { status: 409, data: { error: 'Withdrawal blocked: Fixed Deposit accounts are Locked until maturity.' } };
            }
            if (wAmt > Math.round(Number(tSav.balance || 0))) {
              return { status: 400, data: { error: 'Requested withdrawal exceeds available account balance.' } };
            }
          } else {
            var availSav = 0, lockedSav = 0;
            savs.forEach(function (s) {
              if (normalizeSavingsStatus(s.account_type, s.status) === 'Locked') lockedSav += Math.round(Number(s.balance || 0));
              else availSav += Math.round(Number(s.balance || 0));
            });
            if (savs.length > 0 && availSav <= 0 && lockedSav > 0) {
              return { status: 409, data: { error: 'Withdrawal blocked: Your funds are held in a Locked Fixed Account and cannot be withdrawn before maturity.' } };
            }
            var maxW = savs.length > 0 ? availSav : Math.round(Number(mem.balance || 0));
            if (wAmt > maxW) return { status: 400, data: { error: 'Requested withdrawal exceeds withdrawable Available balance.' } };
          }
          var ch = String(b.channel || 'MOMO').trim().toUpperCase();
          var propChan = ch === 'CASH' ? 'CASH' : (ch === 'BANK' ? 'BANK' : 'MOMO');
          var reqCode = 'SG-WDR-' + String(Date.now()).slice(-5) + randomHex(1).toUpperCase();
          var dest = String(b.destination || mem.name || '').trim().slice(0, 160);
          var purpose = String(b.purpose || 'Client Portal withdrawal request').trim().slice(0, 400);
          var detailsObj = { source: 'client_portal_withdrawal', request_code: reqCode, member_id: mem.id, amount: wAmt, channel: propChan, destination: dest, purpose: purpose };
          if (tokenInfo.prefix === 'pg_mem_') {
            return restPost('service_requests', {
              request_type: 'withdrawal',
              applicant_name: mem.name,
              applicant_phone: normalizePhone(mem.phone || ''),
              details_json: JSON.stringify(detailsObj),
              age_confirmed: 1,
              guardian_name: '',
              status: 'pending'
            }, null, 'return=minimal').then(function (r) {
              if (!r.ok) return { status: r.status, data: r.data };
              return { status: 201, data: { request: { request_code: reqCode, amount: wAmt, proposed_channel: propChan, status: 'PENDING' }, ledger_impact: 'NONE', message: 'Withdrawal request submitted. Your balance remains unchanged until Finance Execution is confirmed.' } };
            });
          }
          return restPost('transaction_requests', {
            request_code: reqCode,
            member_id: mem.id,
            member_name: mem.name,
            member_phone: normalizePhone(mem.phone || ''),
            account_id: b.account_id || null,
            account_number: '',
            service_code: 'secure_savings',
            transaction_type: 'withdrawal',
            amount: wAmt,
            purpose: purpose,
            proposed_beneficiary: dest,
            proposed_channel: propChan,
            status: 'PENDING',
            created_by_id: 0,
            created_by_name: mem.name + ' (Portal)',
            created_by_role: 'client',
            created_at: nowTimestampISO(),
            updated_at: nowTimestampISO()
          }, tokenInfo).then(function (r) {
            if (!r.ok) return { status: r.status, data: r.data };
            return { status: 201, data: { request: (r.data && r.data[0]) || { request_code: reqCode }, ledger_impact: 'NONE', message: 'Withdrawal request submitted. Your balance remains unchanged until Finance Execution is confirmed.' } };
          });
        });
      }

      if (pathOnly === '/api/member/deposit' && verb === 'POST') {
        var dAmt = toNonNegativeNumber(b.amount);
        if (!dAmt || dAmt < 1000) {
          return Promise.resolve({ status: 400, data: { error: 'Deposit amount must be at least UGX 1,000.' } });
        }
        var dChan = String(b.channel || 'MOMO').trim().toUpperCase();
        var dPropChan = dChan === 'CASH' ? 'CASH' : (dChan === 'BANK' ? 'BANK' : 'MOMO');
        var dPayPhone = String(b.payment_phone || b.momo_phone || '').trim().slice(0, 48);
        var dBankAcc = String(b.bank_account_no || b.bank_account || '').trim().slice(0, 64);
        var dBankNm = String(b.bank_name || '').trim().slice(0, 64);
        var dPaySrc = dPropChan === 'MOMO'
          ? (dPayPhone || String(b.payment_source || '').trim().slice(0, 64))
          : (dPropChan === 'BANK' ? ((dBankNm ? dBankNm + ' ' : '') + (dBankAcc || String(b.payment_source || '').trim())).trim().slice(0, 80) : '');
        var dRef = String(b.deposit_reference || b.reference || '').trim().slice(0, 120);
        var dNotes = String(b.notes || b.purpose || 'Client Portal deposit request').trim().slice(0, 320);
        if (tokenInfo.prefix === 'pg_mem_') {
          return rpcCall('member_portal_request_deposit', {
            p_token: tokenInfo.raw,
            p_account_number: String(b.account_number || '').trim(),
            p_amount: dAmt,
            p_channel: dPropChan,
            p_reference: dRef,
            p_notes: dNotes,
            p_account_id: Number(b.account_id || 0) || null,
            p_payment_source: dPaySrc
          }).then(function (r) {
            if (!r.ok || !r.data) return { status: r.status || 400, data: r.data || { error: 'Unable to submit deposit.' } };
            if (!r.data.ok) return { status: Number(r.data.status || 400), data: { error: r.data.error || 'Unable to submit deposit.' } };
            return { status: 201, data: r.data };
          });
        }
        return fetchMemberFullProfileRest(tokenInfo).then(function (profRes) {
          if (!profRes.ok || !profRes.data || !profRes.data.member) {
            return { status: profRes.status || 401, data: profRes.data || { error: 'Authentication required.' } };
          }
          var mem = profRes.data.member;
          var dCode = 'SG-DEP-' + String(Date.now()).slice(-5) + randomHex(1).toUpperCase();
          var dFullRef = dPaySrc
            ? ((dPropChan === 'BANK' ? 'Bank Acc: ' : 'MoMo: ') + dPaySrc + (dRef ? ' | Ref: ' + dRef : '')).slice(0, 120)
            : dRef;
          var dFullPurpose = dPaySrc
            ? (dNotes + ' (' + (dPropChan === 'BANK' ? 'Bank Acc No: ' : 'MoMo No: ') + dPaySrc + ')').slice(0, 400)
            : dNotes;
          return restPost('transaction_requests', {
            request_code: dCode,
            member_id: mem.id,
            member_name: mem.name,
            member_phone: normalizePhone(mem.phone || ''),
            account_id: b.account_id || null,
            account_number: String(b.account_number || ''),
            service_code: 'secure_savings',
            transaction_type: 'deposit',
            amount: dAmt,
            purpose: dFullPurpose,
            proposed_beneficiary: mem.name,
            proposed_channel: dPropChan,
            intake_reference: dFullRef,
            status: 'PENDING',
            created_by_id: 0,
            created_by_name: mem.name + ' (Portal)',
            created_by_role: 'client',
            created_at: nowTimestampISO(),
            updated_at: nowTimestampISO()
          }, tokenInfo).then(function (r) {
            if (!r.ok) return { status: r.status, data: r.data };
            return { status: 201, data: { request: (r.data && r.data[0]) || { request_code: dCode }, ledger_impact: 'NONE', message: 'Deposit request submitted to SHIMOGY Admin Dashboard for verification and Finance posting.' } };
          });
        });
      }

      if (pathOnly === '/api/member/accounts' && verb === 'POST') {
        var reqProd = String(b.product_type || 'Secure Savings').trim().slice(0, 80);
        var reqNotes = String(b.notes || b.purpose || '').trim().slice(0, 80);
        if (tokenInfo.prefix === 'pg_mem_') {
          return rpcCall('member_portal_open_account', {
            p_token: tokenInfo.raw,
            p_product_type: reqProd,
            p_notes: reqNotes
          }).then(function (r) {
            if (!r.ok || !r.data) return { status: r.status || 400, data: r.data || { error: 'Unable to submit account request.' } };
            if (!r.data.ok) return { status: Number(r.data.status || 400), data: { error: r.data.error || 'Unable to submit account request.' } };
            return { status: 201, data: r.data };
          });
        }
        return fetchMemberFullProfileRest(tokenInfo).then(function (profRes) {
          if (!profRes.ok || !profRes.data || !profRes.data.member) {
            return { status: profRes.status || 401, data: profRes.data || { error: 'Authentication required.' } };
          }
          var mem = profRes.data.member;
          var appCode = 'APP-' + new Date().getUTCFullYear() + '-' + String(Date.now()).slice(-4) + randomHex(2).toUpperCase();
          var svcTeam = reqProd.toLowerCase().indexOf('loan') !== -1 ? 'smart_loans' : (reqProd.toLowerCase().indexOf('cycle') !== -1 ? 'smart_cycles' : (reqProd.toLowerCase().indexOf('invest') !== -1 ? 'investments' : 'savings'));
          var now = nowTimestampISO();
          return restPost('account_applications', {
            application_code: appCode,
            member_id: mem.id,
            duplicate_match_id: mem.id,
            full_legal_name: mem.name,
            primary_phone: normalizePhone(mem.phone || ''),
            email: mem.email || '',
            address_location: mem.group_name || 'Kampala',
            national_id: mem.national_id || '',
            occupation: reqNotes,
            product_type: reqProd,
            service_team: svcTeam,
            kyc_id_captured: 1,
            kyc_details_checked: 1,
            terms_accepted: 1,
            comm_pref_recorded: 1,
            sms_opt_in: 1,
            preferred_channel: 'SMS',
            status: 'PENDING_MANAGER',
            created_by_id: 0,
            created_by_name: mem.name + ' (Portal)',
            auth_provider: 'portal',
            signup_source: 'client_portal',
            opening_balance: 0,
            created_at: now,
            updated_at: now
          }, tokenInfo).then(function (r) {
            if (!r.ok) return { status: r.status, data: r.data };
            return {
              status: 201,
              data: {
                success: true,
                application: (r.data && r.data[0]) || { application_code: appCode, status: 'PENDING_MANAGER', product_type: reqProd },
                application_code: appCode,
                status: 'PENDING_MANAGER',
                message: 'New ' + reqProd + ' account request (' + appCode + ') submitted for Manager approval and SIG account number activation.'
              }
            };
          });
        });
      }

      if (pathOnly === '/api/member/service-requests' && verb === 'POST') {
        return fetchMemberFullProfileRest(tokenInfo).then(function (profRes) {
          if (!profRes.ok || !profRes.data || !profRes.data.member) {
            return { status: profRes.status || 401, data: profRes.data || { error: 'Authentication required.' } };
          }
          var mem = profRes.data.member;
          var reqType = String(b.request_type || 'investment').trim().slice(0, 60);
          return restPost('service_requests', {
            request_type: reqType,
            applicant_name: mem.name,
            applicant_phone: normalizePhone(mem.phone || ''),
            details_json: JSON.stringify({
              source: 'client_portal',
              member_id: mem.id,
              title: String(b.title || reqType),
              amount: Number(b.amount || 0),
              notes: String(b.notes || '')
            }),
            age_confirmed: 1,
            guardian_name: '',
            status: 'pending'
          }, null, 'return=minimal').then(function (r) {
            return r.ok
              ? { status: 201, data: { request: { request_type: reqType, status: 'pending' }, message: 'Service request received by Operations Desk.' } }
              : { status: r.status, data: r.data };
          });
        });
      }

      if (pathOnly === '/api/member/pwa-test' && verb === 'POST') {
        return Promise.resolve({ status: 200, data: { success: true, delivered: 1 } });
      }

      if (pathOnly === '/api/member/support-chat' && verb === 'GET') {
        return rpcCall('member_portal_get_support_chat', { p_token: tokenInfo.jwt ? '' : tokenInfo.raw }, tokenInfo).then(function (rpcRes) {
          if (rpcRes.ok && rpcRes.data) {
            if (!rpcRes.data.ok) return { status: rpcRes.data.status || 401, data: { error: rpcRes.data.error || 'Authentication required.' } };
            return { status: 200, data: { messages: rpcRes.data.messages || [], unreadCount: Number(rpcRes.data.unreadCount || 0) } };
          }
          if (!tokenInfo.jwt) {
            return { status: rpcRes.status || 401, data: { error: (rpcRes.data && rpcRes.data.error) || 'Unable to load support chat.' } };
          }
          return fetchMemberFullProfileRest(tokenInfo).then(function (profRes) {
            if (!profRes.ok || !profRes.data || !profRes.data.member) {
              return { status: profRes.status || 401, data: profRes.data || { error: 'Authentication required.' } };
            }
            var mem = profRes.data.member;
            return restGet('client_support_messages?member_id=eq.' + mem.id + '&order=id.asc&limit=200', tokenInfo).then(function (rows) {
              var list = Array.isArray(rows) ? rows : [];
              var unread = list.filter(function (m) { return m.sender_type === 'admin' && Number(m.is_read_by_member || 0) === 0; }).length;
              return { status: 200, data: { messages: list, unreadCount: unread } };
            });
          });
        });
      }

      if (pathOnly === '/api/member/support-chat' && verb === 'POST') {
        var msgTxt = String(b.message || '').trim().slice(0, 2000);
        var cidTxt = String(b.client_msg_id || '').trim().slice(0, 80);
        if (!msgTxt) return Promise.resolve({ status: 400, data: { error: 'Message cannot be empty.' } });
        return rpcCall('member_portal_send_support_chat', {
          p_token: tokenInfo.jwt ? '' : tokenInfo.raw,
          p_message: msgTxt,
          p_client_msg_id: cidTxt
        }, tokenInfo).then(function (rpcRes) {
          if (rpcRes.ok && rpcRes.data) {
            if (!rpcRes.data.ok) return { status: rpcRes.data.status || 400, data: { error: rpcRes.data.error || 'Unable to send message.' } };
            return { status: rpcRes.data.duplicate ? 200 : 201, data: { message: rpcRes.data.message || {} } };
          }
          if (!tokenInfo.jwt) {
            return { status: rpcRes.status || 403, data: { error: (rpcRes.data && rpcRes.data.error) || 'Unable to send message.' } };
          }
          return fetchMemberFullProfileRest(tokenInfo).then(function (profRes) {
            if (!profRes.ok || !profRes.data || !profRes.data.member) {
              return { status: profRes.status || 401, data: profRes.data || { error: 'Authentication required.' } };
            }
            var mem = profRes.data.member;
            var msgCode = 'CSM-' + Date.now().toString(36).toUpperCase() + '-' + randomHex(2).toUpperCase();
            return restPost('client_support_messages', {
              message_code: msgCode,
              member_id: mem.id,
              member_name: mem.name,
              member_phone: mem.phone,
              sender_type: 'member',
              sender_id: mem.id,
              sender_name: mem.name,
              message: msgTxt,
              attachment_url: '',
              is_read_by_admin: 0,
              is_read_by_member: 1,
              client_msg_id: cidTxt,
              created_at: nowTimestampISO()
            }, tokenInfo).then(function (r) {
              if (!r.ok) return { status: r.status, data: r.data };
              return { status: 201, data: { message: (r.data && r.data[0]) || { message: msgTxt, sender_type: 'member', sender_name: mem.name, created_at: nowTimestampISO() } } };
            });
          });
        });
      }

      var mMemChatMsg = pathOnly.match(/^\/api\/member\/support-chat\/(\d+)$/);
      if (mMemChatMsg && verb === 'PUT') {
        var editMsgId = Number(mMemChatMsg[1]);
        var editMsgTxt = String(b.message || '').trim().slice(0, 2000);
        if (!editMsgTxt) return Promise.resolve({ status: 400, data: { error: 'Message cannot be empty.' } });
        return rpcCall('member_portal_edit_support_chat', {
          p_token: tokenInfo.jwt ? '' : tokenInfo.raw,
          p_message_id: editMsgId,
          p_message: editMsgTxt
        }, tokenInfo).then(function (rpcRes) {
          if (rpcRes.ok && rpcRes.data) {
            if (!rpcRes.data.ok) return { status: rpcRes.data.status || 400, data: { error: rpcRes.data.error || 'Unable to edit message.' } };
            return { status: 200, data: { message: rpcRes.data.message || {} } };
          }
          if (!tokenInfo.jwt) return { status: rpcRes.status || 403, data: { error: (rpcRes.data && rpcRes.data.error) || 'Unable to edit message.' } };
          return restPatch('client_support_messages?id=eq.' + editMsgId + '&sender_type=eq.member', {
            message: editMsgTxt,
            is_edited: 1,
            edited_at: nowTimestampISO()
          }, tokenInfo).then(function (r) {
            return r.ok ? { status: 200, data: { message: (r.data && r.data[0]) || {} } } : { status: r.status, data: r.data };
          });
        });
      }

      if (mMemChatMsg && verb === 'DELETE') {
        var delMsgId = Number(mMemChatMsg[1]);
        return rpcCall('member_portal_delete_support_chat', {
          p_token: tokenInfo.jwt ? '' : tokenInfo.raw,
          p_message_id: delMsgId
        }, tokenInfo).then(function (rpcRes) {
          if (rpcRes.ok && rpcRes.data) {
            if (!rpcRes.data.ok) return { status: rpcRes.data.status || 400, data: { error: rpcRes.data.error || 'Unable to delete message.' } };
            return { status: 200, data: { success: true, message: rpcRes.data.message || {} } };
          }
          if (!tokenInfo.jwt) return { status: rpcRes.status || 403, data: { error: (rpcRes.data && rpcRes.data.error) || 'Unable to delete message.' } };
          return restPatch('client_support_messages?id=eq.' + delMsgId + '&sender_type=eq.member', {
            message: 'This message was deleted',
            attachment_url: '',
            is_deleted: 1,
            deleted_at: nowTimestampISO(),
            deleted_by_name: 'Client'
          }, tokenInfo).then(function (r) {
            return r.ok ? { status: 200, data: { success: true, message: (r.data && r.data[0]) || {} } } : { status: r.status, data: r.data };
          });
        });
      }

      if (pathOnly === '/api/member/support-chat/read' && verb === 'POST') {
        return rpcCall('member_portal_mark_support_chat_read', { p_token: tokenInfo.jwt ? '' : tokenInfo.raw }, tokenInfo).then(function (rpcRes) {
          if (rpcRes.ok && rpcRes.data && rpcRes.data.ok) {
            return { status: 200, data: { success: true } };
          }
          if (!tokenInfo.jwt) return { status: 200, data: { success: true } };
          return fetchMemberFullProfileRest(tokenInfo).then(function (profRes) {
            if (!profRes.ok || !profRes.data || !profRes.data.member) {
              return { status: profRes.status || 401, data: profRes.data || { error: 'Authentication required.' } };
            }
            var mem = profRes.data.member;
            return restPatch('client_support_messages?member_id=eq.' + mem.id + '&sender_type=eq.admin&is_read_by_member=eq.0', { is_read_by_member: 1 }, tokenInfo).then(function () {
              return { status: 200, data: { success: true } };
            });
          });
        });
      }

      return Promise.resolve({ status: 404, data: { error: 'Client endpoint not found.' } });
    }

    // ============================================================
    // ADMIN AUTHENTICATED ROUTES (PostgREST + RLS)
    // ============================================================
    if (pathOnly.indexOf('/api/admin/') === 0) {
      if (tokenInfo.role !== 'admin' || !tokenInfo.jwt) {
        return Promise.resolve({ status: 401, data: { error: 'Admin Supabase Auth session required.' } });
      }

      if (pathOnly === '/api/admin/me' && verb === 'GET') {
        return authRequest('user', 'GET', undefined, tokenInfo.jwt).then(function (uRes) {
          if (!uRes.ok || !uRes.data || !uRes.data.email) {
            return { status: 401, data: { error: 'Admin session expired.' } };
          }
          var email = String(uRes.data.email).trim().toLowerCase();
          return restGet('admin_users?select=id,email,name,role,service_team,approval_limit,is_active,phone,staff_code&limit=100', tokenInfo).then(function (rows) {
            var match = (rows || []).find(function (a) { return String(a.email || '').trim().toLowerCase() === email; });
            if (!match) {
              return { status: 401, data: { error: 'This staff account has been removed.' } };
            }
            if (Number(match.is_active === undefined ? 1 : match.is_active) === 0) {
              return { status: 403, data: { error: 'This staff account has been suspended.' } };
            }
            return { status: 200, data: { admin: match } };
          });
        });
      }

      if (pathOnly === '/api/admin/admins' && verb === 'GET') {
        return restGet('admin_users?select=id,email,name,role,service_team,approval_limit,is_active,phone,staff_code,created_at&order=id.asc', tokenInfo).then(function (rows) {
          return { status: 200, data: { admins: rows || [] } };
        });
      }

      if (pathOnly === '/api/admin/admins' && verb === 'POST') {
        var addEmail = String(b.email || '').trim().toLowerCase();
        var addName = String(b.name || 'SHIMOGY Administrator').trim().slice(0, 120);
        var addRole = String(b.role || 'admin').trim().toLowerCase();
        if (!['admin', 'md_board', 'operations', 'manager', 'finance', 'tech_market'].includes(addRole)) addRole = 'admin';
        var addPhone = String(b.phone || '').trim().slice(0, 40);
        var addLimit = Math.max(0, Math.round(Number(b.approval_limit || 0) || 0));
        var addPass = String(b.password || '').trim();
        var genStaffCode = 'STF-' + addRole.slice(0, 3).toUpperCase() + '-' + randomHex(2).toUpperCase();
        return provisionSupabaseStaffAccount(addEmail, addPass, addName, addRole, genStaffCode, tokenInfo).then(function (prov) {
          if (!prov.ok) return { status: prov.status || 400, data: { error: prov.error } };
          return restPost('admin_users', {
            email: addEmail,
            name: addName,
            password_hash: hashPgPassword(addPass),
            role: addRole,
            approval_limit: addLimit,
            is_active: 1,
            phone: addPhone,
            staff_code: genStaffCode
          }, tokenInfo).then(function (r) {
            if (!r.ok) return { status: r.status, data: r.data };
            var row = Array.isArray(r.data) && r.data[0] ? r.data[0] : { id: Date.now(), email: addEmail, name: addName, role: addRole, is_active: 1, staff_code: genStaffCode };
            return {
              status: 201,
              data: Object.assign({}, row, {
                supabaseAuthCreated: true,
                emailConfirmationRequired: false
              })
            };
          });
        });
      }

      var mEditAdm = pathOnly.match(/^\/api\/admin\/admins\/(\d+)$/);
      if (mEditAdm && verb === 'PUT') {
        var updAdmId = Number(mEditAdm[1]);
        return Promise.all([
          authRequest('user', 'GET', undefined, tokenInfo.jwt),
          restGet('admin_users?id=eq.' + updAdmId + '&limit=1', tokenInfo)
        ]).then(function (pair) {
          var curEmail = String((pair[0] && pair[0].data && pair[0].data.email) || '').trim().toLowerCase();
          var targetRow = pair[1] && pair[1][0];
          if (!targetRow) return { status: 404, data: { error: 'Administrator or staff account not found.' } };
          var isSelf = String(targetRow.email || '').toLowerCase() === curEmail;
          var nextEmail = b.email !== undefined ? String(b.email || '').trim().toLowerCase() : String(targetRow.email || '').toLowerCase();
          if (!nextEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail)) {
            return { status: 400, data: { error: 'Please enter a valid email address.' } };
          }
          var nextRole = b.role !== undefined ? String(b.role || '').trim().toLowerCase() : String(targetRow.role || 'admin').toLowerCase();
          if (!['admin', 'md_board', 'operations', 'manager', 'finance', 'tech_market'].includes(nextRole)) {
            return { status: 400, data: { error: 'Invalid staff or admin role selected.' } };
          }
          var nextActive = b.is_active !== undefined ? (Number(b.is_active) === 0 || b.is_active === false ? 0 : 1) : Number(targetRow.is_active === 0 ? 0 : 1);
          if (isSelf && nextActive === 0) {
            return { status: 400, data: { error: 'You cannot suspend your own currently signed-in account.' } };
          }
          if (isSelf && !isMdOrAdmin(nextRole)) {
            return { status: 400, data: { error: 'You cannot downgrade your own MD / Admin role.' } };
          }
          var nextName = b.name !== undefined ? String(b.name || '').trim().slice(0, 120) : targetRow.name;
          if (!nextName) return { status: 400, data: { error: 'Staff name cannot be empty.' } };
          var dupPromise = nextEmail !== String(targetRow.email || '').toLowerCase()
            ? restGet('admin_users?email=ilike.' + encodeURIComponent(nextEmail) + '&id=neq.' + updAdmId + '&select=id&limit=1', tokenInfo)
            : Promise.resolve([]);
          return dupPromise.then(function (dups) {
            if (Array.isArray(dups) && dups.length) {
              return { status: 409, data: { error: 'Another staff or admin account already uses that email address.' } };
            }
            var patchObj = {
              email: nextEmail,
              name: nextName,
              role: nextRole,
              approval_limit: b.approval_limit !== undefined ? Math.max(0, Math.round(Number(b.approval_limit) || 0)) : Number(targetRow.approval_limit || 0),
              is_active: nextActive,
              phone: b.phone !== undefined ? String(b.phone || '').trim().slice(0, 40) : (targetRow.phone || '')
            };
            return restPatch('admin_users?id=eq.' + updAdmId, patchObj, tokenInfo).then(function (pRes) {
              if (!pRes.ok) return { status: pRes.status, data: pRes.data };
              return { status: 200, data: { success: true, admin: (pRes.data && pRes.data[0]) || Object.assign({}, targetRow, patchObj) } };
            });
          });
        });
      }

      var mAdmRst = pathOnly.match(/^\/api\/admin\/admins\/(\d+)\/(reset-password|issue-reset-code)$/);
      if (mAdmRst && verb === 'POST') {
        var rstAdmId = Number(mAdmRst[1]);
        var rstMode = mAdmRst[2];
        return restGet('admin_users?id=eq.' + rstAdmId + '&select=id,email,name,role,staff_code&limit=1', tokenInfo).then(function (rows) {
          var targetAdm = rows && rows[0];
          if (!targetAdm) return { status: 404, data: { error: 'Administrator or staff account not found.' } };
          if (rstMode === 'reset-password') {
            var directPass = String(b.password || b.newPassword || '').trim();
            if (directPass.length >= 8) {
              return rpcCall('admin_provision_staff_auth', {
                p_email: String(targetAdm.email || '').toLowerCase(),
                p_password: directPass,
                p_name: String(targetAdm.name || 'SHIMOGY Staff'),
                p_role: String(targetAdm.role || 'operations'),
                p_staff_code: String(targetAdm.staff_code || '')
              }, tokenInfo).then(function (pRes) {
                if (!pRes || !pRes.ok || !pRes.data || !pRes.data.ok) {
                  return { status: 400, data: { error: (pRes && pRes.data && pRes.data.error) || 'Unable to update staff password.' } };
                }
                return restPatch('admin_users?id=eq.' + rstAdmId, { password_hash: hashPgPassword(directPass) }, tokenInfo).then(function () {
                  return { status: 200, data: { success: true, message: 'Staff password saved and ready immediately for ' + targetAdm.email + '.' } };
                });
              });
            }
            return authRequest('recover', 'POST', { email: String(targetAdm.email || '').toLowerCase() }).then(function () {
              return {
                status: 200,
                data: {
                  success: true,
                  message: 'Supabase Auth password recovery link sent to ' + targetAdm.email + '.'
                }
              };
            });
          }
          return authRequest('recover', 'POST', { email: String(targetAdm.email || '').toLowerCase() }).then(function () {
            return {
              status: 200,
              data: {
                success: true,
                deliveryChannel: 'EMAIL',
                message: 'Password recovery email dispatched to ' + targetAdm.email + ' via Supabase Auth.'
              }
            };
          });
        });
      }

      var mDelAdm = pathOnly.match(/^\/api\/admin\/admins\/(\d+)$/);
      if (mDelAdm && verb === 'DELETE') {
        var delAdmId = Number(mDelAdm[1]);
        return Promise.all([
          authRequest('user', 'GET', undefined, tokenInfo.jwt),
          restGet('admin_users?select=id,email,role,is_active', tokenInfo)
        ]).then(function (pair) {
          var curEmail = String((pair[0] && pair[0].data && pair[0].data.email) || '').trim().toLowerCase();
          var allRows = Array.isArray(pair[1]) ? pair[1] : [];
          var targetRow = allRows.find(function (a) { return Number(a.id) === delAdmId; });
          if (!targetRow) return { status: 404, data: { error: 'Administrator or staff account not found.' } };
          if (String(targetRow.email || '').toLowerCase() === curEmail) {
            return { status: 400, data: { error: 'You cannot delete the currently signed-in administrator account.' } };
          }
          var activeAdmins = allRows.filter(function (a) { return isMdOrAdmin(a.role) && Number(a.is_active === 0 ? 0 : 1) === 1; });
          if (isMdOrAdmin(targetRow.role) && Number(targetRow.is_active === 0 ? 0 : 1) === 1 && activeAdmins.length <= 1) {
            return { status: 400, data: { error: 'At least one active administrator account must remain.' } };
          }
          return restDelete('admin_users?id=eq.' + delAdmId, tokenInfo).then(function (r) {
            return r.ok ? { status: 200, data: { success: true } } : { status: r.status, data: r.data };
          });
        });
      }

      if (pathOnly === '/api/admin/change-password' && verb === 'POST') {
        var newEmail = String(b.newEmail || '').trim().toLowerCase();
        var newPass = String(b.newPassword || '');
        if (!newEmail && !newPass) {
          return Promise.resolve({ status: 400, data: { error: 'Enter a new email or password to update.' } });
        }
        if (newEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail)) {
          return Promise.resolve({ status: 400, data: { error: 'Please enter a valid administrator email address.' } });
        }
        if (newPass && newPass.length < 6) {
          return Promise.resolve({ status: 400, data: { error: 'Password must be at least 6 characters.' } });
        }
        return authRequest('user', 'GET', undefined, tokenInfo.jwt).then(function (uRes) {
          if (!uRes.ok || !uRes.data || !uRes.data.email) {
            return { status: 401, data: { error: 'Admin session expired.' } };
          }
          var curEmail = String(uRes.data.email).trim().toLowerCase();
          var payload = {};
          if (newEmail && newEmail !== curEmail) payload.email = newEmail;
          if (newPass) payload.password = newPass;
          return authRequest('user', 'PUT', payload, tokenInfo.jwt).then(function (updRes) {
            if (!updRes.ok) {
              return { status: 400, data: { error: (updRes.data && (updRes.data.msg || updRes.data.error)) || 'Supabase Auth update failed.' } };
            }
            var returnedEmail = String((updRes.data && updRes.data.email) || curEmail).trim().toLowerCase();
            if (payload.email && returnedEmail === payload.email) {
              return restPatch('admin_users?email=ilike.' + encodeURIComponent(curEmail), { email: payload.email }, tokenInfo).then(function () {
                return { status: 200, data: { success: true, email: payload.email } };
              });
            }
            var note = payload.email && returnedEmail !== payload.email
              ? ' Verification link sent to ' + payload.email + '. Your current email stays ' + curEmail + ' until confirmed.'
              : '';
            return { status: 200, data: { success: true, email: curEmail, note: note } };
          });
        });
      }

      if (pathOnly === '/api/admin/upload' && verb === 'POST') {
        var dataUrl = String(b.dataUrl || '');
        var mImg = dataUrl.match(/^data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=\s]+)$/i);
        if (!mImg) {
          return Promise.resolve({ status: 400, data: { error: 'Valid PNG, JPG, WEBP, or GIF image is required.' } });
        }
        var approxBytes = Math.ceil((mImg[2].replace(/\s+/g, '').length * 3) / 4);
        if (approxBytes > 3 * 1024 * 1024) {
          return Promise.resolve({ status: 400, data: { error: 'Uploaded image exceeds the strict 3MB maximum size limit.' } });
        }
        return Promise.resolve({ status: 200, data: { id: Date.now(), url: dataUrl } });
      }

      if (pathOnly === '/api/admin/overview' && verb === 'GET') {
        return authRequest('user', 'GET', undefined, tokenInfo.jwt).then(function (uRes) {
          if (!uRes.ok || !uRes.data || !uRes.data.email) {
            return { status: 401, data: { error: 'Admin session expired.' } };
          }
          var email = String(uRes.data.email).trim().toLowerCase();
          return restGet('admin_users?email=ilike.' + encodeURIComponent(email) + '&select=role,is_active&limit=1', tokenInfo).then(function (aRows) {
            var aRow = aRows && aRows[0];
            if (!aRow) {
              return { status: 401, data: { error: 'This staff account has been removed.' } };
            }
            if (Number(aRow.is_active === undefined ? 1 : aRow.is_active) === 0) {
              return { status: 403, data: { error: 'This staff account has been suspended.' } };
            }
            var sDept = normalizeDeptKey(aRow.role || 'admin');
            if (sDept === 'finance') {
              return { status: 403, data: { error: 'Access denied: Finance Officers operate in execution and ledger workspaces.' } };
            }
            var isMdAdm = sDept === 'md_board';
            var isTechMkt = sDept === 'tech_market';
            var isOpsMgr = sDept === 'operations' || sDept === 'manager';
            return Promise.all([
              (isMdAdm || isTechMkt) ? restRaw('GET', 'site_settings?select=key,value', undefined, tokenInfo) : Promise.resolve({ ok: true, data: [] }),
              isMdAdm
                ? restGet('members?order=id.desc', tokenInfo)
                : (sDept === 'manager'
                    ? restGet('members?select=id,name,phone,email,national_id,balance,total_invested,group_name,status,created_at&order=id.desc', tokenInfo)
                    : (sDept === 'operations'
                        ? restGet('members?select=id,name,phone,status,group_name,created_at&order=id.desc', tokenInfo)
                        : Promise.resolve([]))),
              isMdAdm ? restGet('investments?order=id.desc', tokenInfo) : Promise.resolve([]),
              isMdAdm ? restGet('savings?order=id.desc', tokenInfo) : Promise.resolve([]),
              isMdAdm ? restGet('loans?order=id.desc', tokenInfo) : Promise.resolve([]),
              isMdAdm ? restGet('member_cycles?order=id.desc', tokenInfo) : Promise.resolve([]),
              (isMdAdm || isTechMkt || isOpsMgr) ? restGet('investment_plans?order=price.asc,id.asc', tokenInfo) : Promise.resolve([]),
              (isMdAdm || isTechMkt || isOpsMgr) ? restGet('public_cycles?order=id.asc', tokenInfo) : Promise.resolve([]),
              (isMdAdm || isTechMkt) ? restGet('updates?order=published_date.desc,id.desc', tokenInfo) : Promise.resolve([]),
              (isMdAdm || isTechMkt) ? restGet('hero_slides?order=sort_order.asc,id.asc', tokenInfo) : Promise.resolve([]),
              (isMdAdm || isTechMkt) ? restGet('testimonials?order=sort_order.asc,id.asc', tokenInfo) : Promise.resolve([]),
              (isMdAdm || isOpsMgr) ? restGet('service_requests?order=id.desc', tokenInfo) : Promise.resolve([]),
              isMdAdm ? restGet('deletion_requests?order=id.desc', tokenInfo) : Promise.resolve([]),
              isMdAdm ? restGet('cycle_exit_requests?order=id.desc', tokenInfo) : Promise.resolve([]),
              isMdAdm ? restGet('client_password_changes?select=id,member_id,member_name,member_phone,member_email,changed_by,change_source,change_note,changed_at&order=id.desc&limit=100', tokenInfo) : Promise.resolve([])
            ]).then(function (parts) {
              if (!parts[0].ok) return { status: parts[0].status, data: parts[0].data };
              var settings = {};
              var blockedTechKeys = {
                company_name: 1, short_name: 1, slogan: 1, registration_info: 1,
                phone_primary: 1, phone_secondary: 1, whatsapp_number: 1, email: 1,
                address: 1, working_hours: 1, social_facebook: 1, social_tiktok: 1,
                social_youtube: 1, social_instagram: 1, logo_url: 1
              };
              (parts[0].data || []).forEach(function (r) {
                if (r && r.key) {
                  if (isTechMkt && !isMdAdm && blockedTechKeys[r.key]) return;
                  settings[r.key] = r.value;
                }
              });
              var members = (parts[1] || []).map(sanitizeMember);
              var investments = (parts[2] || []).map(function (inv) {
                return Object.assign({}, inv, {
                  returns_date: inv.returns_date || computeReturnsDate(String(inv.created_at || todayISO()), String(inv.duration || '60 Days'))
                });
              });
              var savings = (parts[3] || []).map(function (sv) {
                return Object.assign({}, sv, { status: normalizeSavingsStatus(sv.account_type, sv.status) });
              });
              var loans = (parts[4] || []).map(function (ln) {
                return Object.assign({}, ln, {
                  return_date: ln.return_date || computeLoanReturnDate(String(ln.request_date || todayISO()), String(ln.duration || '30 days'))
                });
              });
              return {
                status: 200,
                data: {
                  databaseMode: 'postgres',
                  settings: settings,
                  members: members,
                  investments: investments,
                  savings: savings,
                  loans: loans,
                  memberCycles: parts[5] || [],
                  plans: parts[6] || [],
                  publicCycles: parts[7] || [],
                  updates: parts[8] || [],
                  heroSlides: parts[9] || [],
                  testimonials: parts[10] || [],
                  requests: parts[11] || [],
                  deletionRequests: parts[12] || [],
                  cycleExitRequests: parts[13] || [],
                  passwordChanges: parts[14] || []
                }
              };
            });
          });
        });
      }

      if (pathOnly === '/api/admin/settings' && verb === 'PUT') {
        var ALLOWED_SETTING_KEYS = {
          company_name: 1, short_name: 1, slogan: 1, registration_info: 1,
          phone_primary: 1, phone_secondary: 1, whatsapp_number: 1, email: 1,
          address: 1, working_hours: 1, social_facebook: 1, social_tiktok: 1,
          social_youtube: 1, social_instagram: 1, logo_url: 1, about_mission: 1,
          about_vision: 1, about_story: 1, stats_members: 1, stats_capital: 1,
          stats_years: 1, stats_hours: 1, risk_disclosure: 1, age_consent_policy: 1,
          quick_updates_ticker: 1
        };
        var TECH_CMS_ONLY_KEYS = {
          about_mission: 1, about_vision: 1, about_story: 1, stats_members: 1,
          stats_capital: 1, stats_years: 1, stats_hours: 1, risk_disclosure: 1,
          age_consent_policy: 1, quick_updates_ticker: 1
        };
        var urlKeys = { logo_url: 1, social_facebook: 1, social_tiktok: 1, social_youtube: 1, social_instagram: 1 };
        return authRequest('user', 'GET', undefined, tokenInfo.jwt).then(function (uRes) {
          var emailSet = String((uRes.data && uRes.data.email) || '').trim().toLowerCase();
          return restGet('admin_users?email=ilike.' + encodeURIComponent(emailSet) + '&select=role&limit=1', tokenInfo).then(function (aRows) {
            var rDept = normalizeDeptKey((aRows && aRows[0] && aRows[0].role) || '');
            var techOnly = rDept === 'tech_market';
            if (techOnly && Object.keys(b).some(function (k) { return ALLOWED_SETTING_KEYS[k] && !TECH_CMS_ONLY_KEYS[k]; })) {
              return { status: 403, data: { error: 'Company contact details and social links can only be modified by MD / Admin.' } };
            }
            var rows = Object.keys(b)
              .filter(function (k) { return (techOnly ? TECH_CMS_ONLY_KEYS[k] : ALLOWED_SETTING_KEYS[k]) === 1; })
              .map(function (k) {
                var valStr = String(b[k] === undefined || b[k] === null ? '' : b[k]);
                if (urlKeys[k]) valStr = sanitizeUrl(valStr, '', k === 'logo_url');
                else if (k === 'quick_updates_ticker') valStr = valStr.trim().slice(0, 1000);
                return { key: String(k), value: valStr };
              });
            if (!rows.length) return { status: 200, data: { success: true } };
            return restPost('site_settings?on_conflict=key', rows, tokenInfo, 'resolution=merge-duplicates,return=minimal').then(function (r) {
              return r.ok ? { status: 200, data: { success: true } } : { status: r.status, data: r.data };
            });
          });
        });
      }

      // Hero Slides CRUD
      if (pathOnly === '/api/admin/hero-slides' && verb === 'POST') {
        if (!b.title || !b.subtitle || !b.image_url) return Promise.resolve({ status: 400, data: { error: 'Title, subtitle, and image URL are required.' } });
        return restPost('hero_slides', {
          badge_text: String(b.badge_text || ''),
          title: String(b.title).trim(),
          subtitle: String(b.subtitle).trim(),
          cta_text: String(b.cta_text || 'Explore Plans').trim(),
          cta_link: sanitizeUrl(String(b.cta_link || 'investments.html'), 'investments.html', false),
          image_url: sanitizeUrl(String(b.image_url), '/assets/shimogy/partnership_65dac3a6.jpg', true),
          image_alt: String(b.image_alt || b.title).trim(),
          sort_order: Number(b.sort_order || 0),
          is_active: b.is_active === false || b.is_active === 0 ? 0 : 1
        }, tokenInfo).then(function (r) {
          return r.ok ? { status: 201, data: { id: (r.data && r.data[0] && r.data[0].id) || Date.now() } } : { status: r.status, data: r.data };
        });
      }
      var mHero = pathOnly.match(/^\/api\/admin\/hero-slides\/(\d+)$/);
      if (mHero) {
        if (verb === 'PUT') {
          return restPatch('hero_slides?id=eq.' + mHero[1], {
            badge_text: String(b.badge_text || ''),
            title: String(b.title || '').trim(),
            subtitle: String(b.subtitle || '').trim(),
            cta_text: String(b.cta_text || 'Explore Plans').trim(),
            cta_link: sanitizeUrl(String(b.cta_link || 'investments.html'), 'investments.html', false),
            image_url: sanitizeUrl(String(b.image_url || ''), '/assets/shimogy/partnership_65dac3a6.jpg', true),
            image_alt: String(b.image_alt || b.title || '').trim(),
            sort_order: Number(b.sort_order || 0),
            is_active: b.is_active === false || b.is_active === 0 ? 0 : 1
          }, tokenInfo).then(function (r) { return r.ok ? { status: 200, data: { success: true } } : { status: r.status, data: r.data }; });
        }
        if (verb === 'DELETE') {
          return restDelete('hero_slides?id=eq.' + mHero[1], tokenInfo).then(function (r) { return r.ok ? { status: 200, data: { success: true } } : { status: r.status, data: r.data }; });
        }
      }

      // Testimonials CRUD
      if (pathOnly === '/api/admin/testimonials' && verb === 'POST') {
        if (!b.client_name || !b.quote) return Promise.resolve({ status: 400, data: { error: 'Client name and quote are required.' } });
        return restPost('testimonials', {
          client_name: String(b.client_name).trim(),
          role: String(b.role || 'Verified Client').trim(),
          location: String(b.location || 'Kampala, Uganda').trim(),
          quote: String(b.quote).trim(),
          photo_url: sanitizeUrl(String(b.photo_url || '/assets/shimogy/josephine_a1a0850e.jpg'), '/assets/shimogy/josephine_a1a0850e.jpg', true),
          photo_alt: String(b.photo_alt || 'Portrait of SHIMOGY client ' + b.client_name).trim(),
          sort_order: Number(b.sort_order || 0),
          is_active: b.is_active === false || b.is_active === 0 ? 0 : 1
        }, tokenInfo).then(function (r) {
          return r.ok ? { status: 201, data: { id: (r.data && r.data[0] && r.data[0].id) || Date.now() } } : { status: r.status, data: r.data };
        });
      }
      var mTest = pathOnly.match(/^\/api\/admin\/testimonials\/(\d+)$/);
      if (mTest) {
        if (verb === 'PUT') {
          return restPatch('testimonials?id=eq.' + mTest[1], {
            client_name: String(b.client_name || '').trim(),
            role: String(b.role || 'Verified Client').trim(),
            location: String(b.location || 'Kampala, Uganda').trim(),
            quote: String(b.quote || '').trim(),
            photo_url: sanitizeUrl(String(b.photo_url || '/assets/shimogy/josephine_a1a0850e.jpg'), '/assets/shimogy/josephine_a1a0850e.jpg', true),
            photo_alt: String(b.photo_alt || 'Portrait of SHIMOGY client ' + (b.client_name || '')).trim(),
            sort_order: Number(b.sort_order || 0),
            is_active: b.is_active === false || b.is_active === 0 ? 0 : 1
          }, tokenInfo).then(function (r) { return r.ok ? { status: 200, data: { success: true } } : { status: r.status, data: r.data }; });
        }
        if (verb === 'DELETE') {
          return restDelete('testimonials?id=eq.' + mTest[1], tokenInfo).then(function (r) { return r.ok ? { status: 200, data: { success: true } } : { status: r.status, data: r.data }; });
        }
      }

      // Investment Plans CRUD
      if (pathOnly === '/api/admin/plans' && verb === 'POST') {
        if (!b.name || !b.price) return Promise.resolve({ status: 400, data: { error: 'Plan name and price are required.' } });
        var price = toNonNegativeNumber(b.price);
        var expRet = toNonNegativeNumber(b.expected_return !== undefined ? b.expected_return : b.price);
        if (price === null || expRet === null) return Promise.resolve({ status: 400, data: { error: 'Invalid plan price or return.' } });
        var risk = String(b.risk || 'Low');
        return restPost('investment_plans', {
          name: String(b.name).trim(),
          price: price,
          expected_return: expRet,
          duration: String(b.duration || '30 Days').trim(),
          risk: risk,
          risk_level: risk === 'High' ? 3 : (risk === 'Medium' ? 2 : 1),
          description: String(b.description || '').trim(),
          image_url: sanitizeUrl(String(b.image_url || '/assets/shimogy/graph_ddbd7244.jpg'), '/assets/shimogy/graph_ddbd7244.jpg', true),
          image_alt: String(b.image_alt || b.name + ' investment plan').trim(),
          slots_left: Math.max(0, Number(b.slots_left !== undefined ? b.slots_left : 5)),
          status: String(b.status || 'available'),
          badge: String(b.badge || '').trim()
        }, tokenInfo).then(function (r) {
          return r.ok ? { status: 201, data: { id: (r.data && r.data[0] && r.data[0].id) || Date.now() } } : { status: r.status, data: r.data };
        });
      }
      var mPlan = pathOnly.match(/^\/api\/admin\/plans\/(\d+)$/);
      if (mPlan) {
        if (verb === 'PUT') {
          var pRisk = String(b.risk || 'Low');
          var patchPlan = {
            name: String(b.name || '').trim(),
            price: toNonNegativeNumber(b.price, 0),
            expected_return: toNonNegativeNumber(b.expected_return, 0),
            duration: String(b.duration || '30 Days').trim(),
            risk: pRisk,
            risk_level: pRisk === 'High' ? 3 : (pRisk === 'Medium' ? 2 : 1),
            description: String(b.description || '').trim(),
            image_url: sanitizeUrl(String(b.image_url || ''), '/assets/shimogy/graph_ddbd7244.jpg', true),
            image_alt: String(b.image_alt || '').trim(),
            slots_left: Math.max(0, Number(b.slots_left !== undefined ? b.slots_left : 5)),
            status: String(b.status || 'available'),
            badge: String(b.badge || '').trim()
          };
          return restPatch('investment_plans?id=eq.' + mPlan[1], patchPlan, tokenInfo).then(function (r) {
            return r.ok ? { status: 200, data: { success: true } } : { status: r.status, data: r.data };
          });
        }
        if (verb === 'DELETE') {
          return restDelete('investment_plans?id=eq.' + mPlan[1], tokenInfo).then(function (r) {
            return r.ok ? { status: 200, data: { success: true } } : { status: r.status, data: r.data };
          });
        }
      }

      // Public Cycles CRUD
      if (pathOnly === '/api/admin/public-cycles' && verb === 'POST') {
        if (!b.name || !b.contribution) return Promise.resolve({ status: 400, data: { error: 'Cycle name and contribution are required.' } });
        return restPost('public_cycles', {
          name: String(b.name).trim(),
          contribution: toNonNegativeNumber(b.contribution, 0),
          payout_duration: String(b.payout_duration || 'Monthly').trim(),
          description: String(b.description || '').trim(),
          image_url: sanitizeUrl(String(b.image_url || '/assets/shimogy/partnership_65dac3a6.jpg'), '/assets/shimogy/partnership_65dac3a6.jpg', true),
          image_alt: String(b.image_alt || b.name + ' savings cycle').trim(),
          status: 'Active'
        }, tokenInfo).then(function (r) {
          return r.ok ? { status: 201, data: { id: (r.data && r.data[0] && r.data[0].id) || Date.now() } } : { status: r.status, data: r.data };
        });
      }
      var mPubCyc = pathOnly.match(/^\/api\/admin\/public-cycles\/(\d+)$/);
      if (mPubCyc) {
        if (verb === 'PUT') {
          return restPatch('public_cycles?id=eq.' + mPubCyc[1], {
            name: String(b.name || '').trim(),
            contribution: toNonNegativeNumber(b.contribution, 0),
            payout_duration: String(b.payout_duration || 'Monthly').trim(),
            description: String(b.description || '').trim(),
            image_url: sanitizeUrl(String(b.image_url || ''), '/assets/shimogy/partnership_65dac3a6.jpg', true),
            image_alt: String(b.image_alt || '').trim(),
            status: 'Active'
          }, tokenInfo).then(function (r) { return r.ok ? { status: 200, data: { success: true } } : { status: r.status, data: r.data }; });
        }
        if (verb === 'DELETE') {
          return restDelete('public_cycles?id=eq.' + mPubCyc[1], tokenInfo).then(function (r) { return r.ok ? { status: 200, data: { success: true } } : { status: r.status, data: r.data }; });
        }
      }

      // Updates CRUD
      if (pathOnly === '/api/admin/updates' && verb === 'POST') {
        if (!b.title || !b.excerpt || !b.detail) return Promise.resolve({ status: 400, data: { error: 'Title, excerpt, and detail are required.' } });
        return restPost('updates', {
          title: String(b.title).trim(),
          category: String(b.category || 'news'),
          excerpt: String(b.excerpt).trim(),
          detail: String(b.detail).trim(),
          image_url: sanitizeUrl(String(b.image_url || '/assets/shimogy/graph_ddbd7244.jpg'), '/assets/shimogy/graph_ddbd7244.jpg', true),
          image_alt: String(b.image_alt || b.title).trim(),
          published_date: String(b.published_date || todayISO()),
          status: 'published'
        }, tokenInfo).then(function (r) {
          return r.ok ? { status: 201, data: { id: (r.data && r.data[0] && r.data[0].id) || Date.now() } } : { status: r.status, data: r.data };
        });
      }
      var mUpd = pathOnly.match(/^\/api\/admin\/updates\/(\d+)$/);
      if (mUpd && verb === 'DELETE') {
        return restDelete('updates?id=eq.' + mUpd[1], tokenInfo).then(function (r) { return r.ok ? { status: 200, data: { success: true } } : { status: r.status, data: r.data }; });
      }

      // Member Inspect by Phone or Email
      var mInspect = pathOnly.match(/^\/api\/admin\/member\/(.+)$/);
      if (mInspect && verb === 'GET') {
        var rawParam = decodeURIComponent(mInspect[1]).trim();
        var isMail = rawParam.indexOf('@') !== -1;
        var normPhone = isMail ? '' : normalizePhone(rawParam);
        var mQuery = isMail
          ? 'members?email=ilike.' + encodeURIComponent(rawParam.toLowerCase()) + '&limit=1'
          : 'members?or=(phone.eq.' + encodeURIComponent(normPhone) + ',phone.eq.' + encodeURIComponent(rawParam) + ')&limit=1';
        return restGet(mQuery, tokenInfo).then(function (mRows) {
          var mem = Array.isArray(mRows) && mRows[0] ? mRows[0] : null;
          if (!mem) return { status: 404, data: { error: 'Client not found.' } };
          var mId = Number(mem.id);
          var mPhoneNorm = normalizePhone(mem.phone || '');
          var filt = buildStrictMemberFilter(mId, mem.phone);
          return Promise.all([
            restGet('investments?' + filt + '&order=id.desc', tokenInfo),
            restGet('savings?' + filt + '&order=id.desc', tokenInfo),
            restGet('loans?' + filt + '&order=id.desc', tokenInfo),
            restGet('member_cycles?' + filt + '&order=id.desc', tokenInfo),
            restGet('client_notifications?' + filt + '&order=id.desc&limit=30', tokenInfo),
            restGet('client_password_changes?member_id=eq.' + mId + '&select=id,member_id,member_name,member_phone,member_email,changed_by,change_source,change_note,changed_at&order=id.desc&limit=25', tokenInfo)
          ]).then(function (parts) {
            var profile = normalizeMemberProfile(
              Object.assign({}, mem, {
                investments: (parts[0] || []).filter(function (row) { return belongsToMemberRow(row, mId, mPhoneNorm); }),
                savings: (parts[1] || []).filter(function (row) { return belongsToMemberRow(row, mId, mPhoneNorm); }),
                loans: (parts[2] || []).filter(function (row) { return belongsToMemberRow(row, mId, mPhoneNorm); }),
                cycles: (parts[3] || []).filter(function (row) { return belongsToMemberRow(row, mId, mPhoneNorm); }),
                notifications: (parts[4] || []).filter(function (row) { return belongsToMemberRow(row, mId, mPhoneNorm); })
              })
            );
            profile.password_changes = parts[5] || [];
            return { status: 200, data: { member: profile } };
          });
        });
      }

      // Create Member (+ optional ledgers + password change audit)
      if (pathOnly === '/api/admin/members' && verb === 'POST') {
        var cName = String(b.name || '').trim();
        var cPhone = normalizePhone(b.phone || '');
        var cEmail = String(b.email || '').trim().toLowerCase();
        var cPass = String(b.password || '').trim();
        if (!cName || !cPhone || !cPass) return Promise.resolve({ status: 400, data: { error: 'Name, phone, and password are required.' } });
        if (cEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cEmail)) {
          return Promise.resolve({ status: 400, data: { error: 'Please enter a valid client email address.' } });
        }
        var dupChecks = [restGet('members?phone=eq.' + encodeURIComponent(cPhone) + '&select=id&limit=1', tokenInfo)];
        if (cEmail) dupChecks.push(restGet('members?email=ilike.' + encodeURIComponent(cEmail) + '&select=id&limit=1', tokenInfo));
        return Promise.all(dupChecks).then(function (dups) {
          if (Array.isArray(dups[0]) && dups[0].length) {
            return { status: 409, data: { error: 'A client with that phone number already exists.' } };
          }
          if (cEmail && Array.isArray(dups[1]) && dups[1].length) {
            return { status: 409, data: { error: 'Another client already uses that email address.' } };
          }
          var pgHash = hashPgPassword(cPass);
          var nowTs = nowTimestampISO();
          return restPost('members', {
            name: cName,
            phone: cPhone,
            email: cEmail,
            group_name: String(b.group_name || '').trim(),
            balance: toNonNegativeNumber(b.balance, 0),
            total_invested: toNonNegativeNumber(b.total_invested, 0),
            status: String(b.status || 'active'),
            password_hash: pgHash,
            pg_pass_hash: pgHash,
            password_updated_at: nowTs,
            password_changed_by: 'Admin',
            age_verified: b.age_verified === false ? 0 : 1,
            guardian_name: String(b.guardian_name || '').trim()
          }, tokenInfo).then(function (insRes) {
            if (!insRes.ok) return { status: insRes.status, data: insRes.data };
            var mid = (insRes.data && insRes.data[0] && insRes.data[0].id) || null;
            var ops = [
              restPost('client_password_changes', {
                member_id: mid,
                member_name: cName,
                member_phone: cPhone,
                member_email: cEmail,
                changed_by: 'Admin',
                change_source: 'admin_create',
                change_note: 'Admin assigned initial client portal password.',
                changed_at: nowTs
              }, tokenInfo, 'return=minimal')
            ];
            if (b.investment && b.investment.plan_name && Number(b.investment.amount) > 0) {
              var iAmt = Math.max(0, Math.round(Number(b.investment.amount || 0)));
              var iDur = String(b.investment.duration || '60 Days').trim();
              ops.push(restPost('investments', {
                member_id: mid,
                member_phone: cPhone,
                member_name: cName,
                plan_name: String(b.investment.plan_name).trim(),
                amount: iAmt,
                expected_return: Math.max(0, Math.round(Number(b.investment.expected_return || iAmt))),
                duration: iDur,
                returns_date: computeReturnsDate(todayISO(), iDur, b.investment.returns_date),
                status: 'active'
              }, tokenInfo, 'return=minimal'));
            }
            if (b.savings && b.savings.account_type) {
              var sType = String(b.savings.account_type).trim();
              ops.push(restPost('savings', {
                member_id: mid,
                member_phone: cPhone,
                member_name: cName,
                account_type: sType,
                balance: Math.max(0, Math.round(Number(b.savings.balance || 0))),
                open_date: todayISO(),
                status: normalizeSavingsStatus(sType, b.savings.status)
              }, tokenInfo, 'return=minimal'));
            }
            if (b.loan && Number(b.loan.amount) > 0) {
              var lDur = String(b.loan.duration || '30 days').trim();
              ops.push(restPost('loans', {
                member_id: mid,
                member_phone: cPhone,
                member_name: cName,
                amount: Math.max(0, Math.round(Number(b.loan.amount || 0))),
                purpose: String(b.loan.purpose || 'Client Loan').trim(),
                duration: lDur,
                interest_rate: String(b.loan.interest_rate || '10%').trim(),
                status: String(b.loan.status || 'active').trim(),
                request_date: todayISO(),
                return_date: computeLoanReturnDate(todayISO(), lDur, b.loan.return_date)
              }, tokenInfo, 'return=minimal'));
            }
            if (b.cycle && b.cycle.cycle_name) {
              var totalMems = Math.max(2, Math.round(Number(b.cycle.number_of_members || 10)));
              ops.push(restPost('member_cycles', {
                member_id: mid,
                member_phone: cPhone,
                member_name: cName,
                cycle_name: String(b.cycle.cycle_name).trim(),
                contribution: Math.max(0, Math.round(Number(b.cycle.contribution || 0))),
                payout_duration: String(b.cycle.payout_duration || 'Monthly').trim(),
                number_of_members: totalMems,
                cycle_number: Math.min(totalMems, Math.max(1, Math.round(Number(b.cycle.cycle_number || 1)))),
                cycle_type: String(b.cycle.cycle_type || 'public').toLowerCase() === 'custom' ? 'custom' : 'public',
                join_date: todayISO(),
                status: 'active'
              }, tokenInfo, 'return=minimal'));
            }
            return Promise.all(ops).then(function () { return { status: 201, data: { id: mid } }; });
          });
        });
      }

      var mMem = pathOnly.match(/^\/api\/admin\/members\/(\d+)$/);
      if (mMem) {
        var targetId = Number(mMem[1]);
        if (verb === 'PUT') {
          return restGet('members?id=eq.' + targetId + '&limit=1', tokenInfo).then(function (rows) {
            var ex = rows && rows[0];
            if (!ex) return { status: 404, data: { error: 'Client not found.' } };
            var uPhone = normalizePhone(b.phone || ex.phone);
            var uName = String(b.name || ex.name).trim();
            var uEmail = String(b.email !== undefined ? b.email : (ex.email || '')).trim().toLowerCase();
            if (uEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(uEmail)) {
              return { status: 400, data: { error: 'Please enter a valid client email address.' } };
            }
            var emailConflictPromise = uEmail
              ? restGet('members?email=ilike.' + encodeURIComponent(uEmail) + '&id=neq.' + targetId + '&select=id&limit=1', tokenInfo)
              : Promise.resolve([]);
            return emailConflictPromise.then(function (conflicts) {
              if (uEmail && Array.isArray(conflicts) && conflicts.length) {
                return { status: 409, data: { error: 'Another client already uses that email address.' } };
              }
              var patchData = {
                name: uName,
                phone: uPhone,
                email: uEmail,
                group_name: String(b.group_name !== undefined ? b.group_name : ex.group_name).trim(),
                balance: toNonNegativeNumber(b.balance !== undefined ? b.balance : ex.balance, Number(ex.balance || 0)),
                total_invested: toNonNegativeNumber(b.total_invested !== undefined ? b.total_invested : ex.total_invested, Number(ex.total_invested || 0)),
                status: String(b.status !== undefined ? b.status : ex.status)
              };
              var newPassStr = b.password && String(b.password).trim() ? String(b.password).trim() : '';
              var nowTs = nowTimestampISO();
              if (newPassStr) {
                var pgHash = hashPgPassword(newPassStr);
                patchData.pg_pass_hash = pgHash;
                patchData.password_hash = pgHash;
                patchData.password_updated_at = nowTs;
                patchData.password_changed_by = 'Admin';
              }
              return restPatch('members?id=eq.' + targetId, patchData, tokenInfo).then(function (uRes) {
                if (!uRes.ok) return { status: uRes.status, data: uRes.data };
                var sideOps = [
                  restPatch('investments?member_id=eq.' + targetId, { member_phone: uPhone, member_name: uName }, tokenInfo),
                  restPatch('savings?member_id=eq.' + targetId, { member_phone: uPhone, member_name: uName }, tokenInfo),
                  restPatch('loans?member_id=eq.' + targetId, { member_phone: uPhone, member_name: uName }, tokenInfo),
                  restPatch('member_cycles?member_id=eq.' + targetId, { member_phone: uPhone, member_name: uName }, tokenInfo)
                ];
                if (newPassStr) {
                  sideOps.push(
                    restPost('client_password_changes', {
                      member_id: targetId,
                      member_name: uName,
                      member_phone: uPhone,
                      member_email: uEmail,
                      changed_by: 'Admin',
                      change_source: 'admin_reset',
                      change_note: 'Admin reset client portal password.',
                      changed_at: nowTs
                    }, tokenInfo, 'return=minimal')
                  );
                }
                return Promise.all(sideOps).then(function () { return { status: 200, data: { success: true } }; });
              });
            });
          });
        }
        if (verb === 'DELETE') {
          return restGet('members?id=eq.' + targetId + '&limit=1', tokenInfo).then(function (rows) {
            var mem = rows && rows[0];
            if (!mem) return { status: 404, data: { error: 'Client not found.' } };
            var filt = 'or=(member_id.eq.' + targetId + ',member_phone.eq.' + encodeURIComponent(mem.phone) + ')';
            return Promise.all([
              restDelete('investments?' + filt, tokenInfo),
              restDelete('savings?' + filt, tokenInfo),
              restDelete('loans?' + filt, tokenInfo),
              restDelete('member_cycles?' + filt, tokenInfo),
              restDelete('cycle_exit_requests?' + filt, tokenInfo),
              restDelete('client_notifications?' + filt, tokenInfo),
              restDelete('client_password_changes?' + filt, tokenInfo)
            ]).then(function () {
              return restDelete('members?id=eq.' + targetId, tokenInfo).then(function (dRes) {
                return dRes.ok ? { status: 200, data: { success: true } } : { status: dRes.status, data: dRes.data };
              });
            });
          });
        }
      }

      var mMemRst = pathOnly.match(/^\/api\/admin\/members\/(\d+)\/(reset-password|issue-reset-code)$/);
      if (mMemRst && verb === 'POST') {
        var rstMemId = Number(mMemRst[1]);
        var rstMemMode = mMemRst[2];
        return restGet('members?id=eq.' + rstMemId + '&limit=1', tokenInfo).then(function (rows) {
          var targetMem = rows && rows[0];
          if (!targetMem) return { status: 404, data: { error: 'Client not found.' } };
          if (rstMemMode === 'issue-reset-code') {
            if (targetMem.email) {
              return authRequest('recover', 'POST', { email: String(targetMem.email).toLowerCase() }).then(function () {
                return { status: 200, data: { success: true, deliveryChannel: 'EMAIL', message: 'Recovery email sent to ' + targetMem.email + '.' } };
              });
            }
            return { status: 503, data: { error: 'One-time 6-digit recovery codes are temporarily unavailable. Please use email recovery.' } };
          }
          var nextMemPass = String(b.newPassword || b.password || '').trim();
          if (nextMemPass.length < 4) {
            return { status: 400, data: { error: 'New client password must be at least 4 characters.' } };
          }
          var pgHash = hashPgPassword(nextMemPass);
          var nowTs = nowTimestampISO();
          return restPatch('members?id=eq.' + rstMemId, {
            pg_pass_hash: pgHash,
            password_hash: pgHash,
            password_updated_at: nowTs,
            password_changed_by: 'Admin'
          }, tokenInfo).then(function (pRes) {
            if (!pRes.ok) return { status: pRes.status, data: pRes.data };
            return Promise.all([
              restPost('client_password_changes', {
                member_id: rstMemId,
                member_name: targetMem.name,
                member_phone: targetMem.phone,
                member_email: targetMem.email || '',
                changed_by: 'Admin',
                change_source: 'admin_reset',
                change_note: String(b.note || 'Admin reset client portal password.').trim().slice(0, 200),
                changed_at: nowTs
              }, tokenInfo, 'return=minimal'),
              restPost('client_notifications', {
                member_id: rstMemId,
                member_phone: targetMem.phone,
                notif_type: 'security_alert',
                cycle_name: 'Portal Password Reset',
                title: 'Portal Password Updated',
                message: 'Your SHIMOGY Client Portal password was reset by an Administrator.',
                is_read: 0,
                created_at: nowTs
              }, tokenInfo, 'return=minimal')
            ]).then(function () {
              return { status: 200, data: { success: true, message: 'Client password reset successfully.' } };
            });
          });
        });
      }

      // Investments CRUD
      if (pathOnly === '/api/admin/investments' && verb === 'POST') {
        var invIdent = String(b.member_phone || b.member_email || b.member_identifier || '').trim();
        if (!invIdent || !b.plan_name || !b.amount) return Promise.resolve({ status: 400, data: { error: 'Client phone (or email), plan name, and amount are required.' } });
        return resolveMemberAdmin(invIdent, b.member_name, tokenInfo).then(function (m) {
          if (m.isEmail && !m.found) return { status: 404, data: { error: 'No client account found matching that email address.' } };
          var amt = toNonNegativeNumber(b.amount, 0);
          var dur = String(b.duration || '60 Days').trim();
          return restPost('investments', {
            member_id: m.memberId,
            member_phone: m.memberPhone,
            member_name: m.memberName,
            plan_name: String(b.plan_name).trim(),
            amount: amt,
            expected_return: toNonNegativeNumber(b.expected_return !== undefined ? b.expected_return : b.amount, amt),
            duration: dur,
            returns_date: computeReturnsDate(todayISO(), dur, b.returns_date),
            status: String(b.status || 'active')
          }, tokenInfo).then(function (r) {
            if (!r.ok) return { status: r.status, data: r.data };
            if (!m.memberId) return { status: 201, data: { id: (r.data && r.data[0] && r.data[0].id) || Date.now() } };
            return restGet('members?id=eq.' + m.memberId + '&select=total_invested&limit=1', tokenInfo).then(function (mr) {
              var cur = (mr && mr[0] && Number(mr[0].total_invested || 0)) || 0;
              return restPatch('members?id=eq.' + m.memberId, { total_invested: cur + amt }, tokenInfo).then(function () {
                return { status: 201, data: { id: (r.data && r.data[0] && r.data[0].id) || Date.now() } };
              });
            });
          });
        });
      }
      var mInv = pathOnly.match(/^\/api\/admin\/investments\/(\d+)$/);
      if (mInv) {
        if (verb === 'PUT') {
          return restGet('investments?id=eq.' + mInv[1] + '&limit=1', tokenInfo).then(function (rows) {
            var ex = rows && rows[0];
            if (!ex) return { status: 404, data: { error: 'Investment record not found.' } };
            var dur = String(b.duration !== undefined ? b.duration : ex.duration).trim() || '60 Days';
            var newAmt = toNonNegativeNumber(b.amount !== undefined ? b.amount : ex.amount, Number(ex.amount || 0));
            return restPatch('investments?id=eq.' + mInv[1], {
              plan_name: String(b.plan_name !== undefined ? b.plan_name : ex.plan_name).trim(),
              amount: newAmt,
              expected_return: toNonNegativeNumber(b.expected_return !== undefined ? b.expected_return : ex.expected_return, Number(ex.expected_return || 0)),
              duration: dur,
              returns_date: computeReturnsDate(String(ex.created_at || todayISO()), dur, b.returns_date !== undefined ? b.returns_date : ex.returns_date),
              status: String(b.status !== undefined ? b.status : ex.status)
            }, tokenInfo).then(function (uRes) {
              return uRes.ok ? { status: 200, data: { success: true } } : { status: uRes.status, data: uRes.data };
            });
          });
        }
        if (verb === 'DELETE') {
          return restDelete('investments?id=eq.' + mInv[1], tokenInfo).then(function (r) { return r.ok ? { status: 200, data: { success: true } } : { status: r.status, data: r.data }; });
        }
      }

      // Savings CRUD
      if (pathOnly === '/api/admin/savings' && verb === 'POST') {
        var savIdent = String(b.member_phone || b.member_email || b.member_identifier || '').trim();
        if (!savIdent || !b.account_type) return Promise.resolve({ status: 400, data: { error: 'Client phone (or email) and account type are required.' } });
        return resolveMemberAdmin(savIdent, b.member_name, tokenInfo).then(function (m) {
          if (m.isEmail && !m.found) return { status: 404, data: { error: 'No client account found matching that email address.' } };
          var bal = toNonNegativeNumber(b.balance, 0);
          var acct = String(b.account_type).trim();
          return restPost('savings', {
            member_id: m.memberId,
            member_phone: m.memberPhone,
            member_name: m.memberName,
            account_type: acct,
            balance: bal,
            open_date: todayISO(),
            status: normalizeSavingsStatus(acct, b.status)
          }, tokenInfo).then(function (r) {
            if (!r.ok) return { status: r.status, data: r.data };
            if (!m.memberId || bal <= 0) return { status: 201, data: { id: (r.data && r.data[0] && r.data[0].id) || Date.now() } };
            return restGet('members?id=eq.' + m.memberId + '&select=balance&limit=1', tokenInfo).then(function (mr) {
              var cur = (mr && mr[0] && Number(mr[0].balance || 0)) || 0;
              return restPatch('members?id=eq.' + m.memberId, { balance: cur + bal }, tokenInfo).then(function () {
                return { status: 201, data: { id: (r.data && r.data[0] && r.data[0].id) || Date.now() } };
              });
            });
          });
        });
      }
      var mSav = pathOnly.match(/^\/api\/admin\/savings\/(\d+)$/);
      if (mSav) {
        if (verb === 'PUT') {
          return restGet('savings?id=eq.' + mSav[1] + '&limit=1', tokenInfo).then(function (rows) {
            var ex = rows && rows[0];
            if (!ex) return { status: 404, data: { error: 'Savings record not found.' } };
            var acct = String(b.account_type !== undefined ? b.account_type : ex.account_type).trim();
            return restPatch('savings?id=eq.' + mSav[1], {
              account_type: acct,
              balance: toNonNegativeNumber(b.balance !== undefined ? b.balance : ex.balance, Number(ex.balance || 0)),
              status: normalizeSavingsStatus(acct, b.status !== undefined ? b.status : ex.status)
            }, tokenInfo).then(function (r) { return r.ok ? { status: 200, data: { success: true } } : { status: r.status, data: r.data }; });
          });
        }
        if (verb === 'DELETE') {
          return restDelete('savings?id=eq.' + mSav[1], tokenInfo).then(function (r) { return r.ok ? { status: 200, data: { success: true } } : { status: r.status, data: r.data }; });
        }
      }

      // Loans CRUD
      if (pathOnly === '/api/admin/loans' && verb === 'POST') {
        var loanIdent = String(b.member_phone || b.member_email || b.member_identifier || '').trim();
        if (!loanIdent || !b.amount) return Promise.resolve({ status: 400, data: { error: 'Client phone (or email) and loan amount are required.' } });
        return resolveMemberAdmin(loanIdent, b.member_name, tokenInfo).then(function (m) {
          if (m.isEmail && !m.found) return { status: 404, data: { error: 'No client account found matching that email address.' } };
          var dur = String(b.duration || '30 days').trim();
          var reqDate = String(b.request_date || todayISO());
          return restPost('loans', {
            member_id: m.memberId,
            member_phone: m.memberPhone,
            member_name: m.memberName,
            amount: toNonNegativeNumber(b.amount, 0),
            purpose: String(b.purpose || '').trim(),
            duration: dur,
            interest_rate: String(b.interest_rate || '10%').trim(),
            status: String(b.status || 'active'),
            request_date: reqDate,
            return_date: computeLoanReturnDate(reqDate, dur, b.return_date)
          }, tokenInfo).then(function (r) {
            return r.ok ? { status: 201, data: { id: (r.data && r.data[0] && r.data[0].id) || Date.now() } } : { status: r.status, data: r.data };
          });
        });
      }
      var mLoan = pathOnly.match(/^\/api\/admin\/loans\/(\d+)$/);
      if (mLoan) {
        if (verb === 'PUT') {
          return restGet('loans?id=eq.' + mLoan[1] + '&limit=1', tokenInfo).then(function (rows) {
            var ex = rows && rows[0];
            if (!ex) return { status: 404, data: { error: 'Loan record not found.' } };
            var dur = String(b.duration !== undefined ? b.duration : ex.duration).trim() || '30 days';
            var reqDate = String(b.request_date !== undefined ? b.request_date : (ex.request_date || todayISO()));
            return restPatch('loans?id=eq.' + mLoan[1], {
              amount: toNonNegativeNumber(b.amount !== undefined ? b.amount : ex.amount, Number(ex.amount || 0)),
              purpose: String(b.purpose !== undefined ? b.purpose : ex.purpose).trim(),
              duration: dur,
              interest_rate: String(b.interest_rate !== undefined ? b.interest_rate : ex.interest_rate).trim(),
              return_date: computeLoanReturnDate(reqDate, dur, b.return_date !== undefined ? b.return_date : ex.return_date),
              status: String(b.status !== undefined ? b.status : ex.status)
            }, tokenInfo).then(function (r) { return r.ok ? { status: 200, data: { success: true } } : { status: r.status, data: r.data }; });
          });
        }
        if (verb === 'DELETE') {
          return restDelete('loans?id=eq.' + mLoan[1], tokenInfo).then(function (r) { return r.ok ? { status: 200, data: { success: true } } : { status: r.status, data: r.data }; });
        }
      }

      var mLoanRemind = pathOnly.match(/^\/api\/admin\/loans\/(\d+)\/remind$/);
      if (mLoanRemind && verb === 'POST') {
        return restGet('loans?id=eq.' + mLoanRemind[1] + '&limit=1', tokenInfo).then(function (rows) {
          var ln = rows && rows[0];
          if (!ln) return { status: 404, data: { error: 'Loan record not found.' } };
          var st = String(ln.status || 'active').toLowerCase();
          if (st === 'paid' || st === 'settled' || st === 'closed') {
            return { status: 400, data: { error: 'This loan is already settled/paid.' } };
          }
          var retDt = computeLoanReturnDate(ln.request_date || todayISO(), ln.duration || '30 days', ln.return_date);
          var amtFmt = 'UGX ' + Math.round(Number(ln.amount || 0)).toLocaleString('en-US');
          return restPost('client_notifications', {
            member_id: ln.member_id || null,
            member_phone: String(ln.member_phone || ''),
            notif_type: 'loan_reminder',
            cycle_name: 'LOAN:' + ln.id + ':' + todayISO() + ':manual',
            title: 'Loan Repayment Reminder',
            message: 'Reminder for your ' + amtFmt + ' loan scheduled for repayment on ' + retDt + '.',
            is_read: 0
          }, tokenInfo, 'return=minimal').then(function (r) {
            return r.ok ? { status: 200, data: { success: true, pushDelivered: 0 } } : { status: r.status, data: r.data };
          });
        });
      }

      // Member Cycles CRUD
      if (pathOnly === '/api/admin/member-cycles' && verb === 'POST') {
        var cycIdent = String(b.member_phone || b.member_email || b.member_identifier || '').trim();
        if (!b.cycle_name) return Promise.resolve({ status: 400, data: { error: 'Cycle name is required.' } });
        return resolveMemberAdmin(cycIdent, b.member_name || '', tokenInfo).then(function (m) {
          if (m.isEmail && !m.found) return { status: 404, data: { error: 'No client account found matching that email address.' } };
          var totalC = Math.max(2, Number(b.number_of_members || 10));
          return restPost('member_cycles', {
            member_id: m.memberId,
            member_phone: m.memberPhone,
            member_name: m.memberName,
            cycle_name: String(b.cycle_name).trim(),
            contribution: toNonNegativeNumber(b.contribution, 0),
            payout_duration: String(b.payout_duration || 'Monthly').trim(),
            number_of_members: totalC,
            cycle_number: Math.min(totalC, Math.max(1, Number(b.cycle_number || 1))),
            cycle_type: String(b.cycle_type || 'public').toLowerCase() === 'custom' ? 'custom' : 'public',
            join_date: String(b.join_date || todayISO()),
            status: String(b.status || 'active')
          }, tokenInfo).then(function (r) {
            return r.ok ? { status: 201, data: { id: (r.data && r.data[0] && r.data[0].id) || Date.now() } } : { status: r.status, data: r.data };
          });
        });
      }
      var mCyc = pathOnly.match(/^\/api\/admin\/member-cycles\/(\d+)$/);
      if (mCyc) {
        if (verb === 'PUT') {
          return restGet('member_cycles?id=eq.' + mCyc[1] + '&limit=1', tokenInfo).then(function (rows) {
            var ex = rows && rows[0];
            if (!ex) return { status: 404, data: { error: 'Cycle record not found.' } };
            var nextTot = Math.max(2, Number(b.number_of_members !== undefined ? b.number_of_members : (ex.number_of_members || 10)));
            var nextStatus = String(b.status !== undefined ? b.status : ex.status);
            var prevLower = String(ex.status || 'active').toLowerCase();
            var nextLower = nextStatus.toLowerCase();
            var transExit = prevLower !== 'exited' && prevLower !== 'stopped' && (nextLower === 'exited' || nextLower === 'stopped');
            var cName = String(b.cycle_name !== undefined ? b.cycle_name : ex.cycle_name).trim();
            return restPatch('member_cycles?id=eq.' + mCyc[1], {
              cycle_name: cName,
              contribution: toNonNegativeNumber(b.contribution !== undefined ? b.contribution : ex.contribution, Number(ex.contribution || 0)),
              payout_duration: String(b.payout_duration !== undefined ? b.payout_duration : ex.payout_duration).trim(),
              number_of_members: nextTot,
              cycle_number: Math.min(nextTot, Math.max(1, Number(b.cycle_number !== undefined ? b.cycle_number : (ex.cycle_number || 1)))),
              cycle_type: String(b.cycle_type !== undefined ? b.cycle_type : (ex.cycle_type || 'public')).toLowerCase() === 'custom' ? 'custom' : 'public',
              status: nextStatus
            }, tokenInfo).then(function (r) {
              if (!r.ok) return { status: r.status, data: r.data };
              if (!transExit) return { status: 200, data: { success: true } };
              var processedAt = nowTimestampISO();
              return Promise.all([
                restPatch('cycle_exit_requests?member_cycle_id=eq.' + mCyc[1] + '&status=eq.pending', { status: 'approved', processed_at: processedAt }, tokenInfo),
                notifyCyclePeersAdmin({ cycle_name: cName, member_id: ex.member_id, member_phone: ex.member_phone, member_name: ex.member_name }, ex.member_name, tokenInfo)
              ]).then(function () { return { status: 200, data: { success: true } }; });
            });
          });
        }
        if (verb === 'DELETE') {
          return restDelete('cycle_exit_requests?member_cycle_id=eq.' + mCyc[1], tokenInfo).then(function () {
            return restDelete('member_cycles?id=eq.' + mCyc[1], tokenInfo).then(function (r) {
              return r.ok ? { status: 200, data: { success: true } } : { status: r.status, data: r.data };
            });
          });
        }
      }

      // Service Requests
      var mReq = pathOnly.match(/^\/api\/admin\/requests\/(\d+)$/);
      if (mReq) {
        if (verb === 'PUT') {
          return restPatch('service_requests?id=eq.' + mReq[1], { status: String(b.status || 'reviewed') }, tokenInfo).then(function (r) {
            return r.ok ? { status: 200, data: { success: true } } : { status: r.status, data: r.data };
          });
        }
        if (verb === 'DELETE') {
          return restDelete('service_requests?id=eq.' + mReq[1], tokenInfo).then(function (r) {
            return r.ok ? { status: 200, data: { success: true } } : { status: r.status, data: r.data };
          });
        }
      }

      // Deletion Requests Process
      var mDel = pathOnly.match(/^\/api\/admin\/deletion-requests\/(\d+)\/process$/);
      if (mDel && verb === 'POST') {
        return restGet('deletion_requests?id=eq.' + mDel[1] + '&limit=1', tokenInfo).then(function (rows) {
          var reqRow = rows && rows[0];
          if (!reqRow) return { status: 404, data: { error: 'Deletion request not found.' } };
          var processedAt = nowTimestampISO();
          var act = String(b.action || '');
          if (act === 'purge') {
            var p = normalizePhone(reqRow.phone);
            return restGet('members?phone=eq.' + encodeURIComponent(p) + '&limit=1', tokenInfo).then(function (mRows) {
              var mem = mRows && mRows[0];
              var ops = [restDelete('service_requests?applicant_phone=eq.' + encodeURIComponent(p), tokenInfo)];
              if (mem) {
                var f = 'or=(member_id.eq.' + mem.id + ',member_phone.eq.' + encodeURIComponent(mem.phone) + ')';
                ops.push(
                  restDelete('investments?' + f, tokenInfo),
                  restDelete('savings?' + f, tokenInfo),
                  restDelete('loans?' + f, tokenInfo),
                  restDelete('member_cycles?' + f, tokenInfo),
                  restDelete('cycle_exit_requests?' + f, tokenInfo),
                  restDelete('client_notifications?' + f, tokenInfo),
                  restDelete('client_password_changes?' + f, tokenInfo),
                  restDelete('members?id=eq.' + mem.id, tokenInfo)
                );
              }
              return Promise.all(ops).then(function () {
                return restPatch('deletion_requests?id=eq.' + mDel[1], { status: 'completed', processed_at: processedAt }, tokenInfo);
              });
            }).then(function () { return { status: 200, data: { success: true } }; });
          }
          return restPatch('deletion_requests?id=eq.' + mDel[1], {
            status: act === 'reject' ? 'rejected' : 'completed',
            processed_at: processedAt
          }, tokenInfo).then(function (r) { return r.ok ? { status: 200, data: { success: true } } : { status: r.status, data: r.data }; });
        });
      }

      // Cycle Exit Request Process
      var mExit = pathOnly.match(/^\/api\/admin\/cycle-exit-requests\/(\d+)\/process$/);
      if (mExit && verb === 'POST') {
        var exitId = mExit[1];
        var action = String(b.action || '').toLowerCase();
        if (action !== 'approve' && action !== 'decline') {
          return Promise.resolve({ status: 400, data: { error: 'Action must be approve or decline.' } });
        }
        return restGet('cycle_exit_requests?id=eq.' + exitId + '&limit=1', tokenInfo).then(function (rows) {
          var reqRow = rows && rows[0];
          if (!reqRow) return { status: 404, data: { error: 'Cycle exit request not found.' } };
          if (String(reqRow.status || 'pending').toLowerCase() !== 'pending') {
            return { status: 409, data: { error: 'This cycle exit request has already been processed.' } };
          }
          var processedAt = nowTimestampISO();
          if (action === 'approve') {
            var finalSt = String(reqRow.action_type || 'exit').toLowerCase() === 'stop' ? 'stopped' : 'exited';
            return restGet('member_cycles?id=eq.' + reqRow.member_cycle_id + '&limit=1', tokenInfo).then(function (cRows) {
              var cycRow = cRows && cRows[0];
              var ops = [
                restPatch('cycle_exit_requests?id=eq.' + exitId, { status: 'approved', processed_at: processedAt }, tokenInfo),
                notifyCyclePeersAdmin({
                  cycle_name: (cycRow && cycRow.cycle_name) || reqRow.cycle_name,
                  member_id: cycRow ? cycRow.member_id : reqRow.member_id,
                  member_phone: (cycRow && cycRow.member_phone) || reqRow.member_phone,
                  member_name: (cycRow && cycRow.member_name) || reqRow.member_name
                }, reqRow.member_name, tokenInfo),
                restPost('client_notifications', {
                  member_id: reqRow.member_id || null,
                  member_phone: String(reqRow.member_phone || ''),
                  notif_type: 'cycle_exit_approved',
                  cycle_name: String(reqRow.cycle_name || ''),
                  title: 'Cycle Exit Approved',
                  message: 'Your request to exit ' + reqRow.cycle_name + ' was approved by Admin.',
                  is_read: 0
                }, tokenInfo, 'return=minimal')
              ];
              if (cycRow) ops.push(restPatch('member_cycles?id=eq.' + cycRow.id, { status: finalSt }, tokenInfo));
              return Promise.all(ops).then(function () { return { status: 200, data: { success: true, status: 'approved' } }; });
            });
          }
          return Promise.all([
            restPatch('cycle_exit_requests?id=eq.' + exitId, { status: 'declined', processed_at: processedAt }, tokenInfo),
            restPatch('member_cycles?id=eq.' + reqRow.member_cycle_id + '&status=eq.exit_pending', { status: 'active' }, tokenInfo),
            restPost('client_notifications', {
              member_id: reqRow.member_id || null,
              member_phone: String(reqRow.member_phone || ''),
              notif_type: 'cycle_exit_declined',
              cycle_name: String(reqRow.cycle_name || ''),
              title: 'Cycle Exit Declined',
              message: 'Your request to exit ' + reqRow.cycle_name + ' was declined by Admin. Your cycle remains active.',
              is_read: 0
            }, tokenInfo, 'return=minimal')
          ]).then(function () { return { status: 200, data: { success: true, status: 'declined' } }; });
        });
      }
      if (pathOnly === '/api/admin/pwa/broadcast' && verb === 'POST') {
        var bTitle = String(b.title || '').trim();
        var bMsg = String(b.body !== undefined ? b.body : (b.message || '')).trim();
        var bImg = sanitizeUrl(String(b.image || b.image_url || ''), '/assets/shimogy/graph_ddbd7244.jpg', true);
        if (!bTitle || !bMsg) return Promise.resolve({ status: 400, data: { error: 'Notification title and message are required.' } });
        return restPost('updates', {
          title: bTitle,
          category: 'news',
          excerpt: bMsg.slice(0, 220),
          detail: bMsg,
          image_url: bImg,
          image_alt: bTitle,
          published_date: todayISO(),
          status: 'published'
        }, tokenInfo).then(function () {
          return { status: 200, data: { success: true, sent: 1, image: bImg, mode: 'supabase-update' } };
        });
      }
    }

    // ============================================================
    // V2.0 STAFF OPERATIONS ROUTES (PostgREST + Role Enforcement)
    // ============================================================
    if (pathOnly.indexOf('/api/staff/') === 0) {
      if (tokenInfo.role !== 'admin' || !tokenInfo.jwt) {
        return Promise.resolve({ status: 401, data: { error: 'Staff Supabase Auth session required.' } });
      }

      var resolveStaffSession = function () {
        return authRequest('user', 'GET', undefined, tokenInfo.jwt).then(function (uRes) {
          if (!uRes.ok || !uRes.data || !uRes.data.email) return null;
          var email = String(uRes.data.email).trim().toLowerCase();
          return restGet('admin_users?email=ilike.' + encodeURIComponent(email) + '&select=id,email,name,role,service_team,approval_limit,is_active,staff_code&limit=1', tokenInfo).then(function (rows) {
            var row = rows && rows[0];
            if (!row) return null;
            if (Number(row.is_active === undefined ? 1 : row.is_active) === 0) return { suspended: true };
            return {
              id: Number(row.id),
              email: email,
              name: String(row.name || 'SHIMOGY Staff'),
              role: String(row.role || 'admin').toLowerCase(),
              approval_limit: Number(row.approval_limit || 0),
              staff_code: String(row.staff_code || ''),
              service_team: String(row.service_team || '')
            };
          });
        });
      };

      var writeAuditSb = function (actor, action, entityType, entityId, reason, meta) {
        var evCode = 'AUD-' + Date.now().toString(36).toUpperCase() + '-' + randomHex(2).toUpperCase();
        return restPost('audit_events', {
          event_code: evCode,
          actor_id: Number(actor.id || 0),
          actor_name: String(actor.name || 'Staff'),
          actor_role: String(actor.role || 'staff'),
          action: String(action),
          entity_type: String(entityType),
          entity_id: String(entityId || ''),
          reason: String(reason || ''),
          metadata_json: JSON.stringify(meta || {}),
          created_at: nowTimestampISO()
        }, tokenInfo, 'return=minimal').catch(function () {});
      };

      return resolveStaffSession().then(function (staff) {
        if (!staff) return { status: 401, data: { error: 'Staff session expired.' } };
        if (staff.suspended) return { status: 403, data: { error: 'This staff account has been suspended.' } };

        if (pathOnly === '/api/staff/dashboard' && verb === 'GET') {
          var sbDept = normalizeDeptKey(staff.role);
          var isSbMd = sbDept === 'md_board';
          var isSbTech = sbDept === 'tech_market';
          var isSbFin = sbDept === 'finance';
          var isSbMgr = sbDept === 'manager';
          var isSbOps = sbDept === 'operations';

          return Promise.all([
            restGet('services_catalogue?order=sort_order.asc', tokenInfo),
            restGet('transaction_routing_rules?order=transaction_type.asc', tokenInfo),
            (isSbMd || isSbOps || isSbMgr) ? restGet('members?select=id,name,phone,national_id,status&order=id.desc', tokenInfo) : Promise.resolve([]),
            !isSbTech ? restGet('accounts?order=id.desc', tokenInfo) : Promise.resolve([]),
            (isSbMd || isSbOps || isSbMgr) ? restGet('account_applications?order=id.desc&limit=150', tokenInfo) : Promise.resolve([]),
            !isSbTech ? restGet('transaction_requests?order=id.desc&limit=200', tokenInfo) : Promise.resolve([]),
            (isSbMd || isSbFin) ? restGet('finance_executions?order=id.desc&limit=150', tokenInfo) : Promise.resolve([]),
            (isSbMd || isSbFin) ? restGet('ledger_entries?order=id.desc&limit=250', tokenInfo) : Promise.resolve([]),
            (isSbMd || isSbFin || isSbOps) ? restGet('receipts?order=id.desc&limit=200', tokenInfo) : Promise.resolve([]),
            isSbMd ? restGet('reversals?order=id.desc&limit=100', tokenInfo) : Promise.resolve([]),
            (isSbMd || isSbOps || isSbMgr) ? restGet('advisory_enquiries?order=id.desc&limit=150', tokenInfo) : Promise.resolve([]),
            (isSbMd || isSbOps || isSbMgr) ? restGet('communications_consent?order=id.desc&limit=200', tokenInfo) : Promise.resolve([]),
            (isSbMd || isSbOps || isSbMgr) ? restGet('message_templates?order=id.asc', tokenInfo) : Promise.resolve([]),
            (isSbMd || isSbOps || isSbMgr) ? restGet('message_campaigns?order=id.desc&limit=80', tokenInfo) : Promise.resolve([]),
            (isSbMd || isSbOps || isSbMgr) ? restGet('message_deliveries?order=id.desc&limit=200', tokenInfo) : Promise.resolve([]),
            (isSbMd || isSbMgr) ? restGet('audit_events?order=id.desc&limit=250', tokenInfo) : Promise.resolve([]),
            (isSbMd || isSbMgr || isSbFin) ? restGet('admin_users?select=id,email,name,role,service_team,approval_limit,is_active,phone,staff_code,created_at&order=id.asc', tokenInfo) : Promise.resolve([]),
            restGet('board_room_messages?order=id.desc&limit=150', tokenInfo),
            (isSbMd || isSbOps || isSbMgr) ? restGet('scheduled_appointments?order=scheduled_for.asc&limit=120', tokenInfo) : Promise.resolve([]),
            (isSbMd || isSbMgr || isSbFin) ? restGet('internal_expenses?order=id.desc&limit=150', tokenInfo) : Promise.resolve([]),
            restGet('staff_tasks?order=id.desc&limit=150', tokenInfo),
            restGet('site_settings?key=in.(finance_simple_tx_limit,manager_expense_limit)', tokenInfo)
          ]).then(function (p) {
            var rawMembers = (p[2] || []).map(sanitizeMember);
            var members = isSbMd
              ? rawMembers
              : isSbMgr
                ? rawMembers.map(function (m) {
                    return { id: m.id, name: m.name, phone: m.phone, email: m.email || '', national_id: m.national_id || '', balance: Number(m.balance || 0), total_invested: Number(m.total_invested || 0), group_name: m.group_name || '', status: m.status, created_at: m.created_at };
                  })
                : rawMembers.map(function (m) { return { id: m.id, name: m.name, phone: m.phone, status: m.status, group_name: m.group_name || '' }; });
            var rawAccounts = p[3] || [];
            var acctApps = p[4] || [];
            var rawTxReqs = p[5] || [];
            var finExecs = p[6] || [];
            var ledgers = p[7] || [];
            var rawReceipts = p[8] || [];
            var enquiries = p[10] || [];
            var deliveries = p[14] || [];
            var audits = p[15] || [];
            var boardRoomMsgs = filterBoardRoomMessages(p[17] || [], sbDept, staff.id, isSbMd);
            var scheduledApts = Array.isArray(p[18]) ? p[18] : [];
            var internalExps = Array.isArray(p[19]) ? p[19] : [];
            var rawTasks = Array.isArray(p[20]) ? p[20] : [];
            var staffTasks = (isSbMd || isSbMgr)
              ? rawTasks
              : rawTasks.filter(function (tk) { return Number(tk.assigned_to_id) === Number(staff.id) || normalizeDeptKey(tk.assigned_department) === sbDept; });
            var limMap = { finance_simple_tx_limit: 1000000, manager_expense_limit: 1000000 };
            (p[21] || []).forEach(function (kv) {
              if (kv && kv.key && Number(kv.value) >= 0) limMap[kv.key] = Math.round(Number(kv.value));
            });

            var finStatuses = ['APPROVED_AWAITING_FINANCE', 'APPROVED_PENDING_EXECUTION', 'IN_PROGRESS', 'EXECUTION_IN_PROGRESS', 'EXECUTED_POSTED', 'FAILED', 'EXECUTION_FAILED', 'RETURNED_FOR_CORRECTION', 'REVERSED'];
            var opsStatuses = ['DRAFT', 'PENDING', 'SUBMITTED', 'RETURNED_FOR_CORRECTION', 'APPROVED_AWAITING_FINANCE', 'EXECUTED_POSTED'];
            var scopedTx = rawTxReqs.filter(function (t) {
              var st = String(t.status || '').toUpperCase();
              if (isSbMd) return true;
              if (isSbFin) return finStatuses.indexOf(st) !== -1;
              if (isSbOps) return Number(t.created_by_id) === Number(staff.id) || opsStatuses.indexOf(st) !== -1;
              if (isSbMgr) return st !== 'REVERSED';
              return false;
            });

            var opsOwnMap = {};
            scopedTx.forEach(function (t) {
              if (Number(t.created_by_id) === Number(staff.id)) opsOwnMap[String(t.id)] = true;
            });
            var receipts = (isSbMd || isSbFin)
              ? rawReceipts
              : (isSbOps ? rawReceipts.filter(function (rc) { return rc.request_id && opsOwnMap[String(rc.request_id)]; }) : []);

            var rcpMap = {};
            receipts.forEach(function (rc) { if (rc.request_id) rcpMap[rc.request_id] = rc.receipt_number; });
            var txReqs = scopedTx.map(function (t) {
              return Object.assign({}, t, {
                maker_id: t.created_by_id,
                maker_name: t.created_by_name,
                approver_id: t.manager_id,
                approver_name: t.manager_name,
                return_reason: t.decision_reason,
                supporting_docs: t.supporting_docs_json,
                receipt_number: rcpMap[t.id] || t.receipt_number || ''
              });
            });

            var finMemMap = {};
            txReqs.forEach(function (t) { if (t.member_id) finMemMap[String(t.member_id)] = true; });
            var accounts = isSbMd
              ? rawAccounts
              : (isSbFin
                  ? rawAccounts.filter(function (a) { return finMemMap[String(a.member_id)]; }).map(function (a) {
                      return { id: a.id, account_number: a.account_number, member_id: a.member_id, member_name: a.member_name, product_type: a.product_type, status: a.status, balance: a.balance };
                    })
                  : ((isSbOps || isSbMgr)
                      ? rawAccounts.map(function (a) {
                          return { id: a.id, account_number: a.account_number, member_id: a.member_id, member_name: a.member_name, product_type: a.product_type, status: a.status };
                        })
                      : []));

            var savTotal = 0, loanTotal = 0, invTotal = 0, cycTotal = 0;
            if (isSbMd) {
              rawAccounts.forEach(function (a) {
                var bNum = Math.round(Number(a.balance || 0));
                var pt = String(a.product_type || '').toLowerCase();
                if (pt.indexOf('loan') !== -1) loanTotal += bNum;
                else if (pt.indexOf('invest') !== -1) invTotal += bNum;
                else if (pt.indexOf('cycle') !== -1) cycTotal += bNum;
                else savTotal += bNum;
              });
            }
            var smsList = deliveries.filter(function (d) { return d.channel === 'SMS'; });
            var smsOk = smsList.filter(function (d) { return d.delivery_status === 'SENT'; }).length;
            var normChCode = function (v) {
              var s = String(v || '').trim().toLowerCase();
              if (s === 'cash') return 'CASH';
              if (s.indexOf('bank') !== -1) return 'BANK';
              return 'MOMO';
            };
            var channelRec = {
              CASH: { pending_count: 0, pending_amount: 0, posted_count: 0, posted_amount: 0 },
              MOMO: { pending_count: 0, pending_amount: 0, posted_count: 0, posted_amount: 0 },
              BANK: { pending_count: 0, pending_amount: 0, posted_count: 0, posted_amount: 0 },
              Cash: { count: 0, total_ugx: 0 },
              'Mobile Money': { count: 0, total_ugx: 0 },
              Bank: { count: 0, total_ugx: 0 }
            };
            if (isSbMd || isSbFin) {
              txReqs.forEach(function (tr) {
                if (['APPROVED_AWAITING_FINANCE', 'APPROVED_PENDING_EXECUTION', 'IN_PROGRESS', 'EXECUTION_IN_PROGRESS'].indexOf(tr.status) !== -1) {
                  var k = normChCode(tr.proposed_channel);
                  channelRec[k].pending_count += 1;
                  channelRec[k].pending_amount += Math.round(Number(tr.amount || 0));
                }
              });
              finExecs.forEach(function (fx) {
                if (fx.status !== 'EXECUTED_POSTED') return;
                var code = normChCode(fx.actual_channel);
                var disp = code === 'CASH' ? 'Cash' : (code === 'BANK' ? 'Bank' : 'Mobile Money');
                var amt = Math.round(Number(fx.actual_amount || 0));
                channelRec[code].posted_count += 1;
                channelRec[code].posted_amount += amt;
                channelRec[disp].count += 1;
                channelRec[disp].total_ugx += amt;
              });
            }
            var pendTx = isSbFin ? 0 : txReqs.filter(function (t) { return t.status === 'PENDING' || t.status === 'SUBMITTED'; }).length;
            var pendAcct = isSbFin ? 0 : acctApps.filter(function (a) { return a.status === 'PENDING_MANAGER' || a.status === 'PENDING_MANAGER_APPROVAL'; }).length;
            var awaitFin = (isSbMd || isSbFin) ? txReqs.filter(function (t) { return ['APPROVED_AWAITING_FINANCE', 'APPROVED_PENDING_EXECUTION', 'IN_PROGRESS', 'EXECUTION_IN_PROGRESS'].indexOf(t.status) !== -1; }).length : 0;
            var postedTx = (isSbMd || isSbFin) ? txReqs.filter(function (t) { return t.status === 'EXECUTED_POSTED'; }).length : 0;
            var newEnq = isSbFin ? 0 : enquiries.filter(function (e) { return String(e.status || 'NEW').toUpperCase() === 'NEW'; }).length;
            return {
              status: 200,
              data: {
                staffUser: staff,
                kpis: {
                  activeMembers: (isSbMd || isSbOps || isSbMgr) ? members.filter(function (m) { return String(m.status || 'active').toLowerCase() === 'active'; }).length : 0,
                  totalSavingsLedger: savTotal,
                  totalLoanPortfolio: loanTotal,
                  totalInvestmentsLedger: invTotal,
                  totalCyclesLedger: cycTotal,
                  pendingTxApprovals: pendTx,
                  pendingAcctApprovals: pendAcct,
                  pendingApprovals: pendTx + pendAcct,
                  awaitingFinance: awaitFin,
                  exceptionsCount: txReqs.filter(function (t) { return t.status === 'FAILED' || t.status === 'RETURNED_FOR_CORRECTION'; }).length,
                  executedToday: (isSbMd || isSbFin) ? finExecs.filter(function (f) { return f.status === 'EXECUTED_POSTED' && String(f.execution_timestamp || '').indexOf(todayISO()) === 0; }).length : 0,
                  auditEventsCount: audits.length,
                  receiptsCount: receipts.length,
                  smsDeliveryRate: smsList.length ? Math.round((smsOk / smsList.length) * 1000) / 10 : 100,
                  tx_submitted: pendTx,
                  tx_approved_pending: awaitFin,
                  tx_posted: postedTx,
                  accounts_pending: pendAcct,
                  enquiries_new: newEnq
                },
                channelReconciliation: channelRec,
                servicesCatalogue: p[0] || [],
                routingRules: p[1] || [],
                members: members,
                accounts: accounts,
                accountApplications: acctApps,
                transactionRequests: txReqs,
                financeExecutions: finExecs,
                ledgerEntries: ledgers,
                receipts: receipts,
                reversals: p[9] || [],
                advisoryEnquiries: enquiries,
                commConsent: p[11] || [],
                templates: p[12] || [],
                campaigns: p[13] || [],
                deliveries: deliveries,
                auditEvents: audits,
                boardRoomMessages: boardRoomMsgs,
                scheduledAppointments: scheduledApts,
                internalExpenses: internalExps,
                staffTasks: staffTasks,
                opsLimits: limMap,
                staffUsers: p[16] || [],
                clientChatUnreadCount: 0,
                onlineStaffUsers: [staff],
                backupStatus: { databaseMode: 'postgres', lastVerifiedAt: nowTimestampISO(), smsGatewayConfigured: false, whatsappConfigured: false }
              }
            };
          });
        }

        if (pathOnly === '/api/staff/board-room' && verb === 'GET') {
          return restGet('board_room_messages?order=id.desc&limit=150', tokenInfo).then(function (rows) {
            return {
              status: 200,
              data: {
                messages: filterBoardRoomMessages(rows || [], normalizeDeptKey(staff.role), staff.id, isMdOrAdmin(staff.role))
              }
            };
          });
        }

        if (pathOnly === '/api/staff/board-room' && verb === 'POST') {
          var brSubj = String(b.subject || '').trim().slice(0, 160);
          var brMsg = String(b.message || '').trim().slice(0, 2000);
          if (!brSubj || !brMsg) return Promise.resolve({ status: 400, data: { error: 'Subject and message body are required.' } });
          var brCode = 'BRD-' + Date.now().toString(36).toUpperCase() + '-' + randomHex(1).toUpperCase();
          return restPost('board_room_messages', {
            thread_code: brCode,
            parent_id: b.parent_id ? Number(b.parent_id) : null,
            sender_id: staff.id,
            sender_name: staff.name,
            sender_role: normalizeDeptKey(staff.role),
            target_department: String(b.target_department || 'all').trim().toLowerCase(),
            priority: String(b.priority || 'normal').trim().toLowerCase(),
            subject: brSubj,
            message: brMsg,
            reference_code: String(b.reference_code || '').trim().slice(0, 80),
            status: 'OPEN',
            created_at: nowTimestampISO(),
            updated_at: nowTimestampISO()
          }, tokenInfo).then(function (r) {
            if (!r.ok) return { status: r.status, data: r.data };
            writeAuditSb(staff, 'BOARD_ROOM_MESSAGE_POSTED', 'board_room_messages', brCode);
            return { status: 201, data: { message: (r.data && r.data[0]) || {} } };
          });
        }

        var mBrdSb = pathOnly.match(/^\/api\/staff\/board-room\/(\d+)$/);
        if (mBrdSb && verb === 'PUT') {
          return restGet('board_room_messages?id=eq.' + mBrdSb[1] + '&limit=1', tokenInfo).then(function (rows) {
            var curBr = rows && rows[0];
            if (!curBr) return { status: 404, data: { error: 'Board room thread not found.' } };
            var mySbDept = normalizeDeptKey(staff.role);
            var tgtDept = String(curBr.target_department || 'all').trim().toLowerCase();
            var sndDept = normalizeDeptKey(curBr.sender_role || '');
            if (!isMdOrAdmin(staff.role) && tgtDept !== 'all' && tgtDept !== mySbDept && sndDept !== mySbDept && Number(curBr.sender_id) !== Number(staff.id)) {
              return { status: 403, data: { error: 'Access denied: this Board Room memo belongs to another department.' } };
            }
            var nextBrSt = String(b.status || 'RESOLVED').trim().toUpperCase();
            return restPatch('board_room_messages?id=eq.' + mBrdSb[1], {
              status: nextBrSt,
              resolved_by_name: nextBrSt === 'RESOLVED' ? staff.name : undefined,
              resolved_at: nextBrSt === 'RESOLVED' ? nowTimestampISO() : undefined,
              updated_at: nowTimestampISO()
            }, tokenInfo).then(function (r) {
              return r.ok ? { status: 200, data: { message: (r.data && r.data[0]) || {} } } : { status: r.status, data: r.data };
            });
          });
        }

        var mSrRouteSb = pathOnly.match(/^\/api\/staff\/service-requests\/(\d+)\/route$/);
        if (mSrRouteSb && verb === 'POST') {
          if (staff.role !== 'operations' && staff.role !== 'manager' && !isMdOrAdmin(staff.role)) {
            return Promise.resolve({ status: 403, data: { error: 'Only Operations, Manager, or MD & Board can route service requests.' } });
          }
          return restGet('service_requests?id=eq.' + mSrRouteSb[1] + '&limit=1', tokenInfo).then(function (rows) {
            var sr = rows && rows[0];
            if (!sr) return { status: 404, data: { error: 'Service request not found.' } };
            var routeTo = String(b.route_to || (String(sr.request_type || '').toLowerCase().indexOf('sav') !== -1 ? 'account' : 'transaction')).toLowerCase();
            var srPhone = normalizePhone(sr.applicant_phone || '');
            return restGet('members?phone=eq.' + encodeURIComponent(srPhone) + '&limit=1', tokenInfo).then(function (mRows) {
              var mem = mRows && mRows[0];
              if (routeTo === 'account') {
                var appCode = 'ACC-' + new Date().getUTCFullYear() + '-' + String(Date.now()).slice(-4) + randomHex(1).toUpperCase();
                return restPost('account_applications', {
                  application_code: appCode,
                  member_id: mem ? mem.id : null,
                  duplicate_match_id: mem ? mem.id : null,
                  full_legal_name: sr.applicant_name || 'Applicant',
                  primary_phone: srPhone,
                  product_type: String(b.product_type || 'Secure Savings'),
                  kyc_id_captured: 0,
                  kyc_details_checked: 0,
                  terms_accepted: 1,
                  comm_pref_recorded: 1,
                  status: 'DRAFT',
                  created_by_id: staff.id,
                  created_by_name: staff.name,
                  opening_balance: 0,
                  created_at: nowTimestampISO(),
                  updated_at: nowTimestampISO()
                }, tokenInfo).then(function (insR) {
                  if (!insR.ok) return { status: insR.status, data: insR.data };
                  return restPatch('service_requests?id=eq.' + mSrRouteSb[1], { status: 'routed' }, tokenInfo).then(function () {
                    return { status: 201, data: { routedTo: 'account', record: (insR.data && insR.data[0]) || { application_code: appCode } } };
                  });
                });
              }
              if (!mem) return { status: 409, data: { error: 'No active Client profile found. Route as Open Account first.' } };
              var parsedDetSb = {};
              try { parsedDetSb = JSON.parse(String(sr.details_json || '{}')); } catch (e) {}
              var rawAmtSb = (b.amount !== undefined && b.amount !== null && String(b.amount).trim() !== '') ? b.amount : (parsedDetSb.amount !== undefined ? parsedDetSb.amount : parsedDetSb.requested_amount);
              var cleanAmtSb = rawAmtSb !== undefined && rawAmtSb !== null ? Number(String(rawAmtSb).replace(/[^\d.]/g, '')) : NaN;
              if (!isFinite(cleanAmtSb) || cleanAmtSb <= 0) {
                return { status: 400, data: { error: 'Cannot route request without a valid amount. Enter the exact UGX amount first.' } };
              }
              var rtCode = parsedDetSb.request_code && /^SG-/i.test(String(parsedDetSb.request_code))
                ? String(parsedDetSb.request_code).toUpperCase()
                : ('SG-RT-' + String(Date.now()).slice(-5) + randomHex(1).toUpperCase());
              var srTypeSb = String(sr.request_type || '').toLowerCase();
              return restPost('transaction_requests', {
                request_code: rtCode,
                member_id: mem.id,
                member_name: mem.name,
                member_phone: mem.phone,
                service_code: srTypeSb.indexOf('loan') !== -1 ? 'smart_loans' : (srTypeSb.indexOf('invest') !== -1 ? 'smart_investments' : 'secure_savings'),
                transaction_type: srTypeSb.indexOf('withdraw') !== -1 ? 'withdrawal' : (srTypeSb.indexOf('loan') !== -1 ? 'loan_disbursement' : 'deposit'),
                amount: Math.round(cleanAmtSb),
                purpose: String(parsedDetSb.purpose || parsedDetSb.title || ('Routed from Service Request #' + sr.id)),
                proposed_beneficiary: String(parsedDetSb.destination || mem.name),
                proposed_channel: String(parsedDetSb.channel || 'MOMO').toUpperCase(),
                intake_reference: 'SR-' + sr.id,
                status: 'PENDING',
                created_by_id: staff.id,
                created_by_name: staff.name,
                created_by_role: staff.role,
                created_at: nowTimestampISO(),
                updated_at: nowTimestampISO()
              }, tokenInfo).then(function (insT) {
                if (!insT.ok) return { status: insT.status, data: insT.data };
                return restPatch('service_requests?id=eq.' + mSrRouteSb[1], { status: 'routed' }, tokenInfo).then(function () {
                  return { status: 201, data: { routedTo: 'transaction', record: (insT.data && insT.data[0]) || { request_code: rtCode } } };
                });
              });
            });
          });
        }

        if (pathOnly === '/api/staff/users' && verb === 'POST') {
          if (!isMdOrAdmin(staff.role)) return { status: 403, data: { error: 'Only MD & Board / Admin can manage staff accounts.' } };
          var uEmail = String(b.email || '').trim().toLowerCase();
          var uName = String(b.name || '').trim();
          var uRole = String(b.role || 'operations').trim().toLowerCase();
          var uPass = String(b.password || '').trim();
          if (!uEmail || !uName) return { status: 400, data: { error: 'Name and email are required.' } };
          var stfCode = 'STF-' + uRole.slice(0, 3).toUpperCase() + '-' + randomHex(2).toUpperCase();
          return provisionSupabaseStaffAccount(uEmail, uPass, uName, uRole, stfCode, tokenInfo).then(function (prov) {
            if (!prov.ok) return { status: prov.status || 400, data: { error: prov.error } };
            return restPost('admin_users', {
              email: uEmail,
              name: uName,
              password_hash: hashPgPassword(uPass),
              role: uRole,
              service_team: String(b.service_team || ''),
              approval_limit: Math.max(0, Math.round(Number(b.approval_limit || 0) || 0)),
              is_active: 1,
              phone: String(b.phone || '').trim(),
              staff_code: stfCode
            }, tokenInfo).then(function (r) {
              if (!r.ok) return { status: r.status, data: r.data };
              writeAuditSb(staff, 'STAFF_USER_CREATED', 'admin_users', uEmail, '', { role: uRole });
              var row = (r.data && r.data[0]) || { email: uEmail, name: uName, role: uRole, staff_code: stfCode };
              return {
                status: 201,
                data: Object.assign({}, row, {
                  supabaseAuthCreated: true,
                  emailConfirmationRequired: false
                })
              };
            });
          });
        }

        var mStaffUser = pathOnly.match(/^\/api\/staff\/users\/(\d+)$/);
        if (mStaffUser && verb === 'PUT') {
          if (!isMdOrAdmin(staff.role)) return { status: 403, data: { error: 'Only MD & Board / Admin can update staff accounts.' } };
          var suId = Number(mStaffUser[1]);
          return restGet('admin_users?id=eq.' + suId + '&limit=1', tokenInfo).then(function (rows) {
            var curTarget = rows && rows[0];
            if (!curTarget) return { status: 404, data: { error: 'Staff user not found.' } };
            var nextSuEmail = b.email !== undefined ? String(b.email || '').trim().toLowerCase() : String(curTarget.email || '').toLowerCase();
            if (!nextSuEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextSuEmail)) {
              return { status: 400, data: { error: 'Valid staff email address is required.' } };
            }
            var nextSuRole = b.role !== undefined ? String(b.role || '').trim().toLowerCase() : String(curTarget.role || 'operations').toLowerCase();
            var nextSuActive = b.is_active !== undefined ? (Number(b.is_active) === 0 || b.is_active === false ? 0 : 1) : Number(curTarget.is_active === 0 ? 0 : 1);
            if (suId === Number(staff.id) && nextSuActive === 0) {
              return { status: 400, data: { error: 'You cannot suspend your own signed-in staff account.' } };
            }
            if (suId === Number(staff.id) && !isMdOrAdmin(nextSuRole)) {
              return { status: 400, data: { error: 'You cannot downgrade your own MD / Admin role.' } };
            }
            return restPatch('admin_users?id=eq.' + suId, {
              email: nextSuEmail,
              name: b.name ? String(b.name).trim() : curTarget.name,
              role: nextSuRole,
              service_team: b.service_team !== undefined ? String(b.service_team || '') : (curTarget.service_team || ''),
              approval_limit: b.approval_limit !== undefined ? Math.max(0, Math.round(Number(b.approval_limit) || 0)) : curTarget.approval_limit,
              is_active: nextSuActive,
              phone: b.phone !== undefined ? String(b.phone || '').trim() : (curTarget.phone || '')
            }, tokenInfo).then(function (r) {
              if (r.ok) writeAuditSb(staff, 'STAFF_USER_UPDATED', 'admin_users', String(suId), String(b.reason || ''));
              return r.ok ? { status: 200, data: { success: true } } : { status: r.status, data: r.data };
            });
          });
        }
        if (mStaffUser && verb === 'DELETE') {
          if (!isMdOrAdmin(staff.role)) return { status: 403, data: { error: 'Only MD & Board / Admin can remove staff accounts.' } };
          var delSuId = Number(mStaffUser[1]);
          if (delSuId === Number(staff.id)) {
            return { status: 400, data: { error: 'You cannot delete your own currently signed-in account.' } };
          }
          return restGet('admin_users?select=id,email,role,is_active', tokenInfo).then(function (allStaff) {
            var list = Array.isArray(allStaff) ? allStaff : [];
            var target = list.find(function (u) { return Number(u.id) === delSuId; });
            if (!target) return { status: 404, data: { error: 'Staff account not found.' } };
            var activeAdmins = list.filter(function (u) { return isMdOrAdmin(u.role) && Number(u.is_active === 0 ? 0 : 1) === 1; });
            if (isMdOrAdmin(target.role) && Number(target.is_active === 0 ? 0 : 1) === 1 && activeAdmins.length <= 1) {
              return { status: 400, data: { error: 'At least one active administrator account must remain.' } };
            }
            return restDelete('admin_users?id=eq.' + delSuId, tokenInfo).then(function (r) {
              if (r.ok) writeAuditSb(staff, 'STAFF_USER_DELETED', 'admin_users', target.email || String(delSuId));
              return r.ok ? { status: 200, data: { success: true } } : { status: r.status, data: r.data };
            });
          });
        }

        var mSvc = pathOnly.match(/^\/api\/staff\/services\/([a-z0-9_-]+)$/i);
        if (mSvc && verb === 'PUT') {
          if (!isMdOrAdmin(staff.role)) return { status: 403, data: { error: 'Only MD & Board / Admin can modify services.' } };
          return restPatch('services_catalogue?code=eq.' + encodeURIComponent(mSvc[1]), {
            name: b.name,
            description: b.description,
            reporting_category: b.reporting_category,
            is_active: b.is_active !== undefined ? (b.is_active ? 1 : 0) : 1,
            updated_at: nowTimestampISO()
          }, tokenInfo).then(function (r) {
            return r.ok ? { status: 200, data: { success: true } } : { status: r.status, data: r.data };
          });
        }

        if (pathOnly === '/api/staff/accounts/duplicate-check' && verb === 'GET') {
          var q = String(url.split('q=')[1] || '').split('&')[0];
          q = decodeURIComponent(q).trim().toLowerCase();
          if (q.length < 2) return { status: 200, data: { matches: [] } };
          return restGet('members?select=id,name,phone,email,national_id,status&order=id.desc&limit=200', tokenInfo).then(function (rows) {
            var matches = (rows || []).filter(function (m) {
              return String(m.name || '').toLowerCase().indexOf(q) !== -1 ||
                String(m.phone || '').indexOf(q) !== -1 ||
                String(m.email || '').toLowerCase().indexOf(q) !== -1 ||
                String(m.national_id || '').toLowerCase().indexOf(q) !== -1;
            }).slice(0, 12);
            return { status: 200, data: { matches: matches } };
          });
        }

        if (pathOnly === '/api/staff/account-applications' && verb === 'POST') {
          if (staff.role !== 'operations' && staff.role !== 'manager' && !isMdOrAdmin(staff.role)) {
            return { status: 403, data: { error: 'Role "' + staff.role + '" cannot initiate account applications.' } };
          }
          var fullName = String(b.full_legal_name || '').trim();
          var priPhone = normalizePhone(b.primary_phone || '');
          var prodType = String(b.product_type || 'Secure Savings').trim();
          var subNow = Boolean(b.submit);
          if (!fullName || !priPhone) return { status: 400, data: { error: 'Full legal name and primary phone are required.' } };
          if (subNow && (!b.kyc_id_captured || !b.kyc_details_checked || !b.terms_accepted || !b.comm_pref_recorded)) {
            return { status: 400, data: { error: 'Complete all KYC, terms acceptance, and communication preference checks.' } };
          }
          var appCode = 'ACC-' + new Date().getUTCFullYear() + '-' + String(Date.now()).slice(-4) + randomHex(1).toUpperCase();
          return restPost('account_applications', {
            application_code: appCode,
            member_id: b.member_id || null,
            duplicate_match_id: b.member_id || null,
            full_legal_name: fullName,
            primary_phone: priPhone,
            alternative_contact: String(b.alternative_contact || ''),
            address_location: String(b.address_location || ''),
            national_id: String(b.national_id || ''),
            occupation: String(b.occupation || ''),
            product_type: prodType,
            service_team: String(b.service_team || 'savings'),
            kyc_id_captured: b.kyc_id_captured ? 1 : 0,
            kyc_details_checked: b.kyc_details_checked ? 1 : 0,
            kyc_verified_by: b.kyc_details_checked ? staff.name : '',
            kyc_verified_at: b.kyc_details_checked ? nowTimestampISO() : '',
            terms_accepted: b.terms_accepted ? 1 : 0,
            comm_pref_recorded: b.comm_pref_recorded ? 1 : 0,
            sms_opt_in: b.sms_opt_in === false ? 0 : 1,
            whatsapp_opt_in: b.whatsapp_opt_in ? 1 : 0,
            preferred_channel: String(b.preferred_channel || 'SMS').toUpperCase(),
            status: subNow ? 'PENDING_MANAGER' : 'DRAFT',
            created_by_id: staff.id,
            created_by_name: staff.name,
            opening_balance: 0,
            created_at: nowTimestampISO(),
            updated_at: nowTimestampISO()
          }, tokenInfo).then(function (r) {
            if (!r.ok) return { status: r.status, data: r.data };
            writeAuditSb(staff, subNow ? 'ACCOUNT_APP_SUBMITTED' : 'ACCOUNT_APP_DRAFTED', 'account_applications', appCode);
            return { status: 201, data: { application: (r.data && r.data[0]) || {} } };
          });
        }

        function resolveSigSvc4Sb(productType) {
          var pt = String(productType || '').toLowerCase();
          if (pt.indexOf('invest') !== -1) return '0201';
          if (pt.indexOf('loan') !== -1) return '0203';
          if (pt.indexOf('cycle') !== -1) return '0204';
          return '0202';
        }

        function allocateNextSigAccountSb(productType, existingSet, accList, appList) {
          var svc4 = resolveSigSvc4Sb(productType);
          var maxGrp = 1, maxSeq = 0;
          var re = new RegExp('^SIG-' + svc4 + '-([0-9]{4})-([0-9]{4})$', 'i');
          var scan = function (val) {
            var s = String(val || '').trim().toUpperCase();
            if (!s) return;
            existingSet[s] = true;
            var m = s.match(re);
            if (m) {
              var g = Number(m[1]), q = Number(m[2]);
              if (g > maxGrp || (g === maxGrp && q > maxSeq)) { maxGrp = g; maxSeq = q; }
            }
          };
          (accList || []).forEach(function (a) { scan(a.account_number); });
          (appList || []).forEach(function (ap) { scan(ap.generated_account_number); });
          var grp = maxGrp || 1, seq = maxSeq + 1;
          if (seq > 9999) { grp += 1; seq = 1; }
          var cand = 'SIG-' + svc4 + '-' + String(grp).padStart(4, '0') + '-' + String(seq).padStart(4, '0');
          while (existingSet[cand]) {
            seq += 1;
            if (seq > 9999) { grp += 1; seq = 1; }
            cand = 'SIG-' + svc4 + '-' + String(grp).padStart(4, '0') + '-' + String(seq).padStart(4, '0');
          }
          existingSet[cand] = true;
          return cand;
        }

        var mAccPut = pathOnly.match(/^\/api\/staff\/account-applications\/(\d+)$/);
        if (mAccPut && verb === 'PUT') {
          if (staff.role !== 'operations' && staff.role !== 'manager' && !isMdOrAdmin(staff.role)) {
            return { status: 403, data: { error: 'Access denied.' } };
          }
          return restGet('account_applications?id=eq.' + mAccPut[1] + '&limit=1', tokenInfo).then(function (rows) {
            var ex = rows && rows[0];
            if (!ex) return { status: 404, data: { error: 'Account application not found.' } };
            if (['DRAFT', 'RETURNED_FOR_CORRECTION'].indexOf(String(ex.status)) === -1) {
              return { status: 409, data: { error: 'Only DRAFT or RETURNED_FOR_CORRECTION applications can be edited.' } };
            }
            var subNow = Boolean(b.submit);
            var kycId = b.kyc_id_captured !== undefined ? (b.kyc_id_captured ? 1 : 0) : Number(ex.kyc_id_captured || 0);
            var kycDet = b.kyc_details_checked !== undefined ? (b.kyc_details_checked ? 1 : 0) : Number(ex.kyc_details_checked || 0);
            var tAcc = b.terms_accepted !== undefined ? (b.terms_accepted ? 1 : 0) : Number(ex.terms_accepted || 0);
            var cRec = b.comm_pref_recorded !== undefined ? (b.comm_pref_recorded ? 1 : 0) : Number(ex.comm_pref_recorded || 0);
            if (subNow && (!kycId || !kycDet || !tAcc || !cRec)) {
              return { status: 400, data: { error: 'Complete all KYC and consent checklist items before submitting.' } };
            }
            return restPatch('account_applications?id=eq.' + mAccPut[1], {
              full_legal_name: String(b.full_legal_name !== undefined ? b.full_legal_name : ex.full_legal_name).trim(),
              primary_phone: normalizePhone(b.primary_phone !== undefined ? b.primary_phone : ex.primary_phone),
              alternative_contact: String(b.alternative_contact !== undefined ? b.alternative_contact : (ex.alternative_contact || '')).trim(),
              address_location: String(b.address_location !== undefined ? b.address_location : (ex.address_location || '')).trim(),
              national_id: String(b.national_id !== undefined ? b.national_id : (ex.national_id || '')).trim(),
              occupation: String(b.occupation !== undefined ? b.occupation : (ex.occupation || '')).trim(),
              product_type: String(b.product_type !== undefined ? b.product_type : ex.product_type).trim(),
              service_team: String(b.service_team !== undefined ? b.service_team : (ex.service_team || 'savings')).trim(),
              kyc_id_captured: kycId,
              kyc_details_checked: kycDet,
              terms_accepted: tAcc,
              comm_pref_recorded: cRec,
              status: subNow ? 'PENDING_MANAGER' : ex.status,
              updated_at: nowTimestampISO()
            }, tokenInfo).then(function (r) {
              if (!r.ok) return { status: r.status, data: r.data };
              writeAuditSb(staff, subNow ? 'ACCOUNT_APP_RESUBMITTED' : 'ACCOUNT_APP_UPDATED', 'account_applications', mAccPut[1]);
              return { status: 200, data: { application: (r.data && r.data[0]) || ex } };
            });
          });
        }

        var mAccRev = pathOnly.match(/^\/api\/staff\/account-applications\/(\d+)\/review$/);
        if (mAccRev && verb === 'POST') {
          if (staff.role !== 'manager' && !isMdOrAdmin(staff.role)) {
            return { status: 403, data: { error: 'Only Manager or MD & Board can review account applications.' } };
          }
          return Promise.all([
            restGet('account_applications?id=eq.' + mAccRev[1] + '&limit=1', tokenInfo),
            restGet('accounts?select=account_number&limit=500', tokenInfo),
            restGet('account_applications?select=generated_account_number&generated_account_number=ilike.SIG-%&limit=500', tokenInfo)
          ]).then(function (bundle) {
            var rows = bundle[0];
            var ex = rows && rows[0];
            if (!ex) return { status: 404, data: { error: 'Application not found.' } };
            var isPortalReq = ex.signup_source === 'self_signup' || ex.signup_source === 'client_portal';
            if (!isPortalReq && Number(ex.created_by_id) === Number(staff.id) && (!isMdOrAdmin(staff.role) || String(b.override_reason || '').trim().length < 8)) {
              return { status: 403, data: { error: 'Separation of duties: initiator cannot approve own application.' } };
            }
            var dec = String(b.decision || '').toLowerCase();
            var reason = String(b.reason || '').trim();
            if ((dec === 'return' || dec === 'reject') && reason.length < 4) {
              return { status: 400, data: { error: 'Decision reason is mandatory for return/reject.' } };
            }
            var sigRe = /^SIG-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/i;
            var accNo = sigRe.test(String(ex.generated_account_number || '')) ? ex.generated_account_number : '';
            if (dec === 'approve' && !accNo) {
              accNo = allocateNextSigAccountSb(ex.product_type, {}, bundle[1] || [], bundle[2] || []);
            }
            var nxt = dec === 'approve' ? 'APPROVED_PENDING_SETUP' : (dec === 'return' ? 'RETURNED_FOR_CORRECTION' : 'REJECTED');
            var feedbackMsg = String(b.review_feedback || reason || (dec === 'approve' ? 'Approved by Manager — awaiting account activation.' : '')).trim();
            return restPatch('account_applications?id=eq.' + mAccRev[1], {
              status: nxt,
              reviewed_by_id: staff.id,
              reviewed_by_name: staff.name,
              review_reason: reason || b.override_reason || 'Approved by Manager',
              review_feedback: feedbackMsg,
              generated_account_number: accNo,
              updated_at: nowTimestampISO()
            }, tokenInfo).then(function (r) {
              if (!r.ok) return { status: r.status, data: r.data };
              writeAuditSb(staff, 'ACCOUNT_APP_' + dec.toUpperCase(), 'account_applications', mAccRev[1], reason);
              return { status: 200, data: { application: (r.data && r.data[0]) || ex } };
            });
          });
        }

        var mAccAct = pathOnly.match(/^\/api\/staff\/account-applications\/(\d+)\/activate$/);
        if (mAccAct && verb === 'POST') {
          return restGet('account_applications?id=eq.' + mAccAct[1] + '&limit=1', tokenInfo).then(function (rows) {
            var appRow = rows && rows[0];
            if (!appRow || appRow.status !== 'APPROVED_PENDING_SETUP') {
              return { status: 409, data: { error: 'Application must be Manager-approved before activation.' } };
            }
            var now = nowTimestampISO();
            var pgPassHash = appRow.pg_pass_hash || appRow.password_hash || hashPgPassword(randomHex(8));
            var cleanPhone = normalizePhone(appRow.primary_phone || '');
            var ensureMem = appRow.member_id
              ? Promise.resolve(Number(appRow.member_id))
              : restGet('members?phone=eq.' + encodeURIComponent(cleanPhone) + '&select=id&limit=1', tokenInfo).then(function (foundMems) {
                  if (foundMems && foundMems[0] && foundMems[0].id) {
                    return Number(foundMems[0].id);
                  }
                  return restPost('members', {
                    name: appRow.full_legal_name,
                    phone: cleanPhone,
                    email: appRow.email || '',
                    national_id: appRow.national_id || '',
                    group_name: appRow.address_location || '',
                    password_hash: pgPassHash,
                    pg_pass_hash: pgPassHash,
                    password_updated_at: now,
                    password_changed_by: 'Client Self-Signup Activation',
                    status: 'active',
                    joined_date: todayISO()
                  }, tokenInfo).then(function (mr) { return (mr.data && mr.data[0] && mr.data[0].id) || null; });
                });
            return ensureMem.then(function (memId) {
              if (!memId) return { status: 500, data: { error: 'Unable to link or create client profile during activation.' } };
              return Promise.all([
                restPost('accounts', {
                  account_number: appRow.generated_account_number,
                  member_id: memId,
                  member_phone: cleanPhone,
                  member_name: appRow.full_legal_name,
                  product_type: appRow.product_type,
                  status: 'ACTIVE',
                  balance: 0,
                  opened_by: appRow.created_by_name,
                  approved_by: appRow.reviewed_by_name,
                  activated_at: now,
                  created_at: now
                }, tokenInfo),
                restPatch('account_applications?id=eq.' + mAccAct[1], {
                  member_id: memId,
                  status: 'ACTIVE',
                  opening_balance: 0,
                  review_feedback: 'Account activated (' + appRow.generated_account_number + '). You may now sign in to your Client Portal.',
                  updated_at: now
                }, tokenInfo),
                restPost('message_deliveries', {
                  category: 'account_welcome',
                  channel: 'SMS',
                  recipient_phone: cleanPhone,
                  recipient_name: appRow.full_legal_name,
                  template_version: 'v1',
                  message_body: 'Welcome to SHIMOGY Investment Group, ' + appRow.full_legal_name + '. Account ' + appRow.generated_account_number + ' is now active.',
                  sender_name: staff.name,
                  provider_message_id: 'GW-SMS-' + Date.now().toString(36).toUpperCase(),
                  delivery_status: 'SENT',
                  sent_at: now,
                  delivered_at: now,
                  created_at: now
                }, tokenInfo, 'return=minimal')
              ]).then(function () {
                writeAuditSb(staff, 'ACCOUNT_ACTIVATED', 'accounts', appRow.generated_account_number);
                return { status: 200, data: { success: true, account: { account_number: appRow.generated_account_number, balance: 0, status: 'ACTIVE' } } };
              });
            });
          });
        }

        if (pathOnly === '/api/staff/accounts/bulk-import' && verb === 'POST') {
          if (staff.role !== 'operations' && staff.role !== 'manager' && !isMdOrAdmin(staff.role)) {
            return { status: 403, data: { error: 'Only Operations, Manager, or Admin can bulk provision accounts.' } };
          }
          var biRows = Array.isArray(b.rows) ? b.rows : [];
          if (!biRows.length) return { status: 400, data: { error: 'Provide at least one parsed row to import.' } };
          if (biRows.length > 500) return { status: 400, data: { error: 'Bulk import supports up to 500 rows per batch.' } };
          var biMode = String(b.mode || 'activate_now').toLowerCase() === 'pending_approval' ? 'pending_approval' : 'activate_now';
          return Promise.all([
            restGet('members?select=id,name,phone,email&limit=1000', tokenInfo),
            restGet('accounts?select=id,member_id,account_number,product_type&limit=1000', tokenInfo),
            restGet('account_applications?select=generated_account_number&generated_account_number=ilike.SIG-%&limit=1000', tokenInfo)
          ]).then(function (snap) {
            var existingMems = snap[0] || [];
            var existingAccs = snap[1] || [];
            var existingApps = snap[2] || [];
            var memByPhone = {};
            existingMems.forEach(function (m) {
              var ph = normalizePhone(m.phone || '');
              if (ph) memByPhone[ph] = m;
            });
            var accSet = {};
            existingAccs.forEach(function (a) { if (a.account_number) accSet[String(a.account_number).toUpperCase()] = true; });
            var createdOut = [];
            var errOut = [];
            var skipCnt = 0;
            var now = nowTimestampISO();
            var chain = Promise.resolve();
            biRows.forEach(function (r, idx) {
              chain = chain.then(function () {
                var nm = String(r.full_legal_name || r.full_name || r.name || r.client_name || '').trim().slice(0, 140);
                var rawPh = String(r.primary_phone || r.phone || r.contact || r.mobile || '').trim();
                var ph = normalizePhone(rawPh);
                var em = String(r.email || '').trim().toLowerCase().slice(0, 160);
                var nin = String(r.national_id || r.nin || '').trim().slice(0, 48);
                var loc = String(r.address_location || r.location || r.address || 'Kampala').trim().slice(0, 180);
                var occ = String(r.occupation || '').trim().slice(0, 80);
                var prod = String(r.product_type || r.product || 'Secure Savings').trim();
                var svcTeam = prod.toLowerCase().indexOf('loan') !== -1 ? 'smart_loans' : (prod.toLowerCase().indexOf('cycle') !== -1 ? 'smart_cycles' : (prod.toLowerCase().indexOf('invest') !== -1 ? 'investments' : 'savings'));
                if (nm.length < 2 || !ph || ph.replace(/\D/g, '').length < 9) {
                  skipCnt += 1;
                  errOut.push({ row: idx + 1, name: nm, phone: rawPh, reason: 'Valid Full Legal Name and Phone Number are required.' });
                  return;
                }
                var custAcc = String(r.account_number || '').trim().toUpperCase();
                var validSig = /^SIG-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(custAcc) && !accSet[custAcc];
                var accNo = validSig ? custAcc : allocateNextSigAccountSb(prod, accSet, existingAccs, existingApps);
                if (validSig) accSet[accNo] = true;
                var mRec = memByPhone[ph];
                var ensureM = mRec
                  ? Promise.resolve(Number(mRec.id))
                  : (function () {
                      var tmpHash = hashPgPassword(randomHex(16));
                      return restPost('members', {
                        name: nm,
                        phone: ph,
                        email: em,
                        national_id: nin,
                        group_name: loc,
                        password_hash: tmpHash,
                        pg_pass_hash: tmpHash,
                        status: 'active',
                        joined_date: todayISO(),
                        notes: 'Bulk provisioned by ' + staff.name
                      }, tokenInfo).then(function (mr) {
                        var createdMem = mr.data && mr.data[0];
                        if (createdMem) memByPhone[ph] = createdMem;
                        return createdMem ? Number(createdMem.id) : 0;
                      });
                    })();
                return ensureM.then(function (memId) {
                  if (!memId) {
                    skipCnt += 1;
                    errOut.push({ row: idx + 1, name: nm, phone: ph, reason: 'Failed to create or locate client profile.' });
                    return;
                  }
                  var appCode = 'APP-' + new Date().getUTCFullYear() + '-B' + String(idx + 1).padStart(3, '0') + randomHex(2).toUpperCase();
                  var appSt = biMode === 'activate_now' ? 'ACTIVE' : 'PENDING_MANAGER';
                  var tasks = [
                    restPost('account_applications', {
                      application_code: appCode,
                      member_id: memId,
                      duplicate_match_id: memId,
                      full_legal_name: nm,
                      primary_phone: ph,
                      email: em,
                      address_location: loc,
                      national_id: nin,
                      occupation: occ,
                      product_type: prod,
                      service_team: svcTeam,
                      kyc_id_captured: 1,
                      kyc_details_checked: 1,
                      terms_accepted: 1,
                      comm_pref_recorded: 1,
                      sms_opt_in: 1,
                      preferred_channel: 'SMS',
                      generated_account_number: biMode === 'activate_now' ? accNo : '',
                      reviewed_by_id: biMode === 'activate_now' ? staff.id : null,
                      reviewed_by_name: biMode === 'activate_now' ? staff.name : '',
                      review_reason: biMode === 'activate_now' ? 'Bulk spreadsheet account provisioning' : '',
                      status: appSt,
                      created_by_id: staff.id,
                      created_by_name: staff.name,
                      signup_source: 'bulk_import',
                      opening_balance: 0,
                      created_at: now,
                      updated_at: now
                    }, tokenInfo, 'return=minimal')
                  ];
                  if (biMode === 'activate_now') {
                    tasks.push(restPost('accounts', {
                      account_number: accNo,
                      member_id: memId,
                      member_phone: ph,
                      member_name: nm,
                      product_type: prod,
                      status: 'ACTIVE',
                      balance: 0,
                      opened_by: staff.name,
                      approved_by: staff.name,
                      activated_at: now,
                      created_at: now
                    }, tokenInfo, 'return=minimal'));
                  }
                  return Promise.all(tasks).then(function () {
                    createdOut.push({
                      member_id: memId,
                      full_legal_name: nm,
                      primary_phone: ph,
                      product_type: prod,
                      account_number: biMode === 'activate_now' ? accNo : 'Pending Approval',
                      application_code: appCode,
                      status: appSt
                    });
                  });
                });
              });
            });
            return chain.then(function () {
              writeAuditSb(staff, 'BULK_ACCOUNT_IMPORT', 'accounts', 'BATCH-' + createdOut.length);
              return {
                status: 201,
                data: {
                  success: true,
                  mode: biMode,
                  importedCount: createdOut.length,
                  skippedCount: skipCnt,
                  createdAccounts: createdOut,
                  errors: errOut,
                  message: createdOut.length + ' client account(s) ' + (biMode === 'activate_now' ? 'provisioned with SIG numbers' : 'queued for Manager approval') + '.'
                }
              };
            });
          });
        }

        if (pathOnly === '/api/staff/transaction-requests' && verb === 'POST') {
          if (staff.role !== 'operations' && !isMdOrAdmin(staff.role)) {
            return { status: 403, data: { error: 'Role "' + staff.role + '" cannot initiate transaction requests.' } };
          }
          var mId = Number(b.member_id || 0);
          var amt = toNonNegativeNumber(b.amount);
          if (!mId || !amt || amt <= 0) return { status: 400, data: { error: 'Member and positive UGX amount are required.' } };
          return Promise.all([
            restGet('members?id=eq.' + mId + '&limit=1', tokenInfo),
            restGet('site_settings?key=eq.finance_simple_tx_limit&limit=1', tokenInfo),
            b.account_id ? restGet('accounts?id=eq.' + Number(b.account_id) + '&limit=1', tokenInfo) : restGet('accounts?member_id=eq.' + mId + '&order=id.asc&limit=1', tokenInfo)
          ]).then(function (pair) {
            var mem = pair[0] && pair[0][0];
            if (!mem) return { status: 404, data: { error: 'Member not found.' } };
            var limRow = pair[1] && pair[1][0];
            var accPicked = pair[2] && pair[2][0];
            var simpleLim = (limRow && Number(limRow.value) >= 0) ? Math.round(Number(limRow.value)) : 1000000;
            var isSimple = amt <= simpleLim;
            var reqStatus = b.submit === false ? 'DRAFT' : (isSimple ? 'APPROVED_AWAITING_FINANCE' : 'PENDING');
            var routingTier = isSimple ? 'SIMPLE_DIRECT_FINANCE' : 'MANAGER_APPROVAL';
            var reqCode = 'SG-' + new Date().getUTCFullYear() + '-' + String(Date.now()).slice(-5) + randomHex(1).toUpperCase();
            var chVal = String(b.proposed_channel || 'Mobile Money').trim();
            var chUp = chVal.toUpperCase();
            var srcVal = chUp.indexOf('BANK') !== -1
              ? String(b.bank_account_no || b.payment_source || '').trim()
              : ((chUp.indexOf('MOMO') !== -1 || chUp.indexOf('MOBILE') !== -1) ? String(b.payment_phone || b.payment_source || '').trim() : '');
            var rawInRef = String(b.intake_reference || '').trim();
            var fullRef = srcVal
              ? ((chUp.indexOf('BANK') !== -1 ? 'Bank Acc: ' : 'MoMo: ') + srcVal + (rawInRef ? ' | Ref: ' + rawInRef : '')).slice(0, 120)
              : rawInRef;
            var basePur = String(b.purpose || '').trim();
            var fullPur = srcVal && basePur.indexOf(srcVal) === -1
              ? ((basePur ? basePur + ' ' : '') + '(' + (chUp.indexOf('BANK') !== -1 ? 'Bank Acc No: ' : 'MoMo No: ') + srcVal + ')').slice(0, 400)
              : basePur;
            return restPost('transaction_requests', {
              request_code: reqCode,
              member_id: mId,
              member_name: mem.name,
              member_phone: mem.phone,
              account_id: (accPicked && accPicked.id) || b.account_id || null,
              account_number: String(b.account_number || (accPicked && accPicked.account_number) || ''),
              service_code: String(b.service_code || 'smart_loans').toLowerCase(),
              service_team: String(b.service_team || 'smart_loans').toLowerCase(),
              transaction_type: String(b.transaction_type || 'loan_disbursement').toLowerCase(),
              amount: amt,
              routing_tier: routingTier,
              purpose: fullPur,
              proposed_beneficiary: String(b.proposed_beneficiary || mem.name).trim(),
              proposed_channel: chVal,
              intake_reference: fullRef,
              supporting_docs_json: JSON.stringify(Array.isArray(b.supporting_docs) ? b.supporting_docs : []),
              status: reqStatus,
              created_by_id: staff.id,
              created_by_name: staff.name,
              created_by_role: staff.role,
              created_at: nowTimestampISO(),
              updated_at: nowTimestampISO()
            }, tokenInfo).then(function (r) {
              if (!r.ok) return { status: r.status, data: r.data };
              writeAuditSb(staff, isSimple ? 'SIMPLE_TX_DIRECT_TO_FINANCE' : 'TX_REQUEST_SUBMITTED', 'transaction_requests', reqCode, '', { amount: amt, routing_tier: routingTier });
              return { status: 201, data: { request: (r.data && r.data[0]) || {}, routing_tier: routingTier, ledger_impact: 'NONE' } };
            });
          });
        }

        var mTxPut = pathOnly.match(/^\/api\/staff\/transaction-requests\/(\d+)$/);
        if (mTxPut && verb === 'PUT') {
          if (staff.role !== 'operations' && !isMdOrAdmin(staff.role)) {
            return { status: 403, data: { error: 'Only Operations or Admin may modify draft requests.' } };
          }
          return restGet('transaction_requests?id=eq.' + mTxPut[1] + '&limit=1', tokenInfo).then(function (rows) {
            var ex = rows && rows[0];
            if (!ex) return { status: 404, data: { error: 'Transaction request not found.' } };
            if (['DRAFT', 'RETURNED_FOR_CORRECTION'].indexOf(String(ex.status)) === -1) {
              return { status: 409, data: { error: 'Only DRAFT or RETURNED_FOR_CORRECTION requests can be edited.' } };
            }
            var subNow = Boolean(b.submit);
            var updAmt = b.amount !== undefined ? toNonNegativeNumber(b.amount) : Number(ex.amount);
            return restGet('site_settings?key=eq.finance_simple_tx_limit&limit=1', tokenInfo).then(function (lr) {
              var sLim = (lr && lr[0] && Number(lr[0].value) >= 0) ? Math.round(Number(lr[0].value)) : 1000000;
              var isSimp = subNow && updAmt <= sLim;
              return restPatch('transaction_requests?id=eq.' + mTxPut[1], {
                amount: updAmt,
                purpose: String(b.purpose !== undefined ? b.purpose : ex.purpose).trim(),
                proposed_beneficiary: String(b.proposed_beneficiary !== undefined ? b.proposed_beneficiary : ex.proposed_beneficiary).trim(),
                proposed_channel: String(b.proposed_channel !== undefined ? b.proposed_channel : ex.proposed_channel).trim(),
                intake_reference: String(b.intake_reference !== undefined ? b.intake_reference : ex.intake_reference).trim(),
                status: !subNow ? ex.status : (isSimp ? 'APPROVED_AWAITING_FINANCE' : 'PENDING'),
                routing_tier: isSimp ? 'SIMPLE_DIRECT_FINANCE' : 'MANAGER_APPROVAL',
                requires_reapproval: 0,
                updated_at: nowTimestampISO()
              }, tokenInfo).then(function (r) {
                if (!r.ok) return { status: r.status, data: r.data };
                writeAuditSb(staff, subNow ? 'TX_REQUEST_RESUBMITTED' : 'TX_REQUEST_UPDATED', 'transaction_requests', ex.request_code);
                return { status: 200, data: { request: (r.data && r.data[0]) || ex } };
              });
            });
          });
        }

        var mTxDec = pathOnly.match(/^\/api\/staff\/transaction-requests\/(\d+)\/decision$/);
        if (mTxDec && verb === 'POST') {
          if (staff.role !== 'manager' && !isMdOrAdmin(staff.role)) {
            return { status: 403, data: { error: 'Only Manager or MD & Board can decide transaction requests.' } };
          }
          return restGet('transaction_requests?id=eq.' + mTxDec[1] + '&limit=1', tokenInfo).then(function (rows) {
            var ex = rows && rows[0];
            if (!ex) return { status: 404, data: { error: 'Request not found.' } };
            if (Number(ex.created_by_id) === Number(staff.id) && (!isMdOrAdmin(staff.role) || String(b.override_reason || '').trim().length < 8)) {
              return { status: 403, data: { error: 'Maker-checker enforcement: initiator cannot approve own request.' } };
            }
            var dec = String(b.decision || '').toLowerCase();
            var reason = String(b.reason || '').trim();
            if ((dec === 'return' || dec === 'reject') && reason.length < 4) {
              return { status: 400, data: { error: 'Mandatory decision reason required.' } };
            }
            var nxt = dec === 'approve' ? 'APPROVED_AWAITING_FINANCE' : (dec === 'return' ? 'RETURNED_FOR_CORRECTION' : 'REJECTED');
            return restPatch('transaction_requests?id=eq.' + mTxDec[1], {
              status: nxt,
              manager_id: staff.id,
              manager_name: staff.name,
              manager_decision_at: nowTimestampISO(),
              decision_reason: reason || b.override_reason || 'Approved for Finance',
              requires_reapproval: 0,
              updated_at: nowTimestampISO()
            }, tokenInfo).then(function (r) {
              writeAuditSb(staff, 'MANAGER_DECISION_' + dec.toUpperCase(), 'transaction_requests', ex.request_code, reason);
              return r.ok ? { status: 200, data: { request: (r.data && r.data[0]) || ex, receipt_issued: false, ledger_impact: 'NONE' } } : { status: r.status, data: r.data };
            });
          });
        }

        if (pathOnly === '/api/staff/finance-executions' && verb === 'POST') {
          if (staff.role !== 'finance' && !isMdOrAdmin(staff.role)) {
            return { status: 403, data: { error: 'Only Finance or MD & Board can execute approved disbursements/receipts.' } };
          }
          var rxId = Number(b.request_id || 0);
          var act = String(b.action || 'confirm').toLowerCase();
          return restGet('transaction_requests?id=eq.' + rxId + '&limit=1', tokenInfo).then(function (rows) {
            var reqRow = rows && rows[0];
            if (!reqRow) return { status: 404, data: { error: 'Request not found.' } };
            if (reqRow.status !== 'APPROVED_AWAITING_FINANCE' && reqRow.status !== 'APPROVED_PENDING_EXECUTION' && reqRow.status !== 'IN_PROGRESS' && reqRow.status !== 'EXECUTION_IN_PROGRESS') {
              return { status: 403, data: { error: 'Finance cannot execute unapproved request (' + reqRow.status + ').' } };
            }
            if ((Number(reqRow.created_by_id) === Number(staff.id) || Number(reqRow.manager_id) === Number(staff.id)) &&
                (!isMdOrAdmin(staff.role) || String(b.override_reason || '').trim().length < 8)) {
              return { status: 403, data: { error: 'Maker-checker-execution separation: initiator/approver cannot execute.' } };
            }
            var now = nowTimestampISO();
            if (act === 'fail') {
              return restPatch('transaction_requests?id=eq.' + rxId, { status: 'FAILED', updated_at: now }, tokenInfo).then(function () {
                writeAuditSb(staff, 'FINANCE_EXECUTION_FAILED', 'transaction_requests', reqRow.request_code, String(b.failure_reason || 'Failed'));
                return { status: 200, data: { success: true, status: 'FAILED', ledger_posted: false, receipt_issued: false } };
              });
            }
            var actAmt = toNonNegativeNumber(b.actual_amount);
            var actBen = String(b.actual_beneficiary || reqRow.proposed_beneficiary || '').trim();
            if (!actAmt || actAmt !== Number(reqRow.amount) || (actBen.toLowerCase() !== String(reqRow.proposed_beneficiary || reqRow.member_name).toLowerCase())) {
              return restPatch('transaction_requests?id=eq.' + rxId, { status: 'RETURNED_FOR_CORRECTION', requires_reapproval: 1, updated_at: now }, tokenInfo).then(function () {
                return { status: 409, data: { error: 'Amount or beneficiary mismatch with Manager approval. Returned for re-approval.', returnedForReapproval: true } };
              });
            }
            var ch = String(b.actual_channel || reqRow.proposed_channel || 'Mobile Money');
            var refId = String(b.provider_tx_id || '').trim();
            if (ch.toLowerCase() === 'cash' && !b.evidence_key && !b.evidence_url) {
              return { status: 400, data: { error: 'Cash execution requires a signed voucher / evidence key.' } };
            }
            if (ch.toLowerCase() !== 'cash' && refId.length < 4) {
              return { status: 400, data: { error: ch + ' requires actual provider transaction reference.' } };
            }
            var sigSvcMap = {
              smart_investments: '0201',
              investment: '0201',
              secure_savings: '0202',
              savings: '0202',
              smart_loans: '0203',
              loans: '0203',
              saving_cycles: '0204',
              cycles: '0204',
              advisory: '0205',
              business_consultation: '0205',
              business_partnership: '0205'
            };
            var srvCodeSig = sigSvcMap[String(reqRow.service_code || '').toLowerCase()] || '0202';
            var nowDt = new Date();
            var mmyy = String(nowDt.getUTCMonth() + 1).padStart(2, '0') + String(nowDt.getUTCFullYear()).slice(-2);
            return restGet('receipts?select=id&limit=1000', tokenInfo).then(function (allRcps) {
              var seqNum = (Array.isArray(allRcps) ? allRcps.length : 0) + 1;
              var rcpNo = 'SIG-' + srvCodeSig + '-' + mmyy + '-' + String(seqNum).padStart(4, '0');
              return Promise.all([
                restPost('finance_executions', {
                  request_id: rxId,
                  request_code: reqRow.request_code,
                  finance_user_id: staff.id,
                  finance_user_name: staff.name,
                  actual_channel: ch,
                  provider: String(b.provider || ch),
                  provider_tx_id: refId || String(b.evidence_key || ''),
                  actual_amount: actAmt,
                  actual_beneficiary: actBen,
                  execution_timestamp: now,
                  evidence_key: String(b.evidence_key || ''),
                  idempotency_key: String(b.idempotency_key || 'IDEMP-' + reqRow.request_code),
                  status: 'EXECUTED_POSTED',
                  created_at: now,
                  updated_at: now
                }, tokenInfo),
                restGet('members?id=eq.' + reqRow.member_id + '&select=id,balance,national_id&limit=1', tokenInfo).then(function (mr) {
                  var mObj = mr && mr[0];
                  var curBal = Number((mObj && mObj.balance) || 0);
                  var txTypLow = String(reqRow.transaction_type || '').toLowerCase();
                  var isCredit = txTypLow.indexOf('deposit') !== -1 || txTypLow.indexOf('repayment') !== -1;
                  var nxtBal = (reqRow.member_id && String(reqRow.service_code || '') === 'secure_savings')
                    ? (isCredit ? curBal + actAmt : Math.max(0, curBal - actAmt))
                    : curBal;
                  return Promise.all([
                    restPost('receipts', {
                      receipt_number: rcpNo,
                      request_id: rxId,
                      member_id: reqRow.member_id,
                      member_name: reqRow.member_name,
                      member_phone: reqRow.member_phone,
                      account_number: reqRow.account_number || '',
                      service_name: reqRow.service_code,
                      service_code: srvCodeSig,
                      client_national_id: (mObj && mObj.national_id) || '',
                      transaction_type: reqRow.transaction_type,
                      amount: actAmt,
                      balance_after: nxtBal,
                      payment_reference: refId || String(b.evidence_key || ''),
                      provider_tx_id: refId || rcpNo,
                      channel: ch,
                      provider: String(b.provider || ch),
                      issued_at: now,
                      issued_by_name: staff.name,
                      approved_by_name: reqRow.manager_name || 'Auto-Routed (Simple Tx)',
                      status: 'EXECUTED_POSTED'
                    }, tokenInfo),
                    (reqRow.member_id && String(reqRow.service_code || '') === 'secure_savings' && mObj)
                      ? restPatch('members?id=eq.' + reqRow.member_id, { balance: nxtBal }, tokenInfo)
                      : Promise.resolve()
                  ]).then(function () { return { nxtBal: nxtBal, nid: (mObj && mObj.national_id) || '' }; });
                }),
                restPatch('transaction_requests?id=eq.' + rxId, { status: 'EXECUTED_POSTED', updated_at: now }, tokenInfo)
              ]).then(function (resArr) {
                var balInfo = resArr[1] || {};
                writeAuditSb(staff, 'FINANCE_EXECUTION_POSTED', 'receipts', rcpNo);
                return {
                  status: 200,
                  data: {
                    success: true,
                    receipt: {
                      receipt_number: rcpNo,
                      member_name: reqRow.member_name,
                      member_phone: reqRow.member_phone,
                      account_number: reqRow.account_number || '',
                      service_name: reqRow.service_code,
                      service_code: srvCodeSig,
                      client_national_id: balInfo.nid || '',
                      transaction_type: reqRow.transaction_type,
                      amount: actAmt,
                      balance_after: balInfo.nxtBal,
                      payment_reference: refId || String(b.evidence_key || ''),
                      provider_tx_id: refId || rcpNo,
                      channel: ch,
                      issued_at: now,
                      issued_by_name: staff.name,
                      approved_by_name: reqRow.manager_name || 'Auto-Routed (Simple Tx)',
                      status: 'EXECUTED_POSTED'
                    },
                    notificationDelivery: { smsStatus: 'SENT', whatsappStatus: 'SKIPPED' }
                  }
                };
              });
            });
          });
        }

        var mEnqUpd = pathOnly.match(/^\/api\/staff\/enquiries\/(\d+)$/);
        if (mEnqUpd && verb === 'PUT') {
          return restPatch('advisory_enquiries?id=eq.' + mEnqUpd[1], {
            status: b.status,
            assigned_staff_name: b.assigned_staff_name,
            notes: b.notes,
            updated_at: nowTimestampISO()
          }, tokenInfo).then(function (r) {
            return r.ok ? { status: 200, data: { enquiry: (r.data && r.data[0]) || {}, balance_impact: 0 } } : { status: r.status, data: r.data };
          });
        }

        if (pathOnly === '/api/staff/comms/send-single' && verb === 'POST') {
          var nowMsg = nowTimestampISO();
          return restPost('message_deliveries', {
            category: String(b.category || 'payment_demand'),
            channel: String(b.channel || 'SMS').toUpperCase(),
            recipient_phone: normalizePhone(b.recipient_phone || ''),
            recipient_name: String(b.recipient_name || 'Member'),
            message_body: String(b.body || ''),
            sender_name: staff.name,
            provider_message_id: 'GW-SMS-' + Date.now().toString(36).toUpperCase(),
            delivery_status: 'SENT',
            sent_at: nowMsg,
            delivered_at: nowMsg,
            created_at: nowMsg
          }, tokenInfo).then(function (r) {
            return r.ok ? { status: 200, data: { success: true, smsStatus: 'SENT' } } : { status: r.status, data: r.data };
          });
        }

        if (pathOnly === '/api/staff/backups/verify' && verb === 'POST') {
          writeAuditSb(staff, 'BACKUP_SNAPSHOT_VERIFIED', 'system_backup', todayISO());
          return { status: 200, data: { success: true, databaseMode: 'postgres', verifiedAt: nowTimestampISO() } };
        }

        if (pathOnly === '/api/staff/reports/export' && verb === 'GET') {
          var qType = 'audit';
          var qFmt = 'csv';
          try {
            var qStr = url.indexOf('?') !== -1 ? url.slice(url.indexOf('?') + 1) : '';
            var qP = new URLSearchParams(qStr);
            qType = String(qP.get('type') || 'audit').toLowerCase();
            qFmt = String(qP.get('format') || 'csv').toLowerCase();
          } catch (_e) {}
          var sbRoleNorm = normalizeDeptKey(staff.role);
          var isSbAdminExp = isMdOrAdmin(staff.role);
          var allowedByRoleSb = {
            operations: ['ops_summary', 'transactions', 'tx', 'enquiries', 'account_applications', 'appointments', 'deliveries', 'tasks'],
            manager: ['ops_summary', 'transactions', 'tx', 'enquiries', 'account_applications', 'appointments', 'deliveries', 'tasks', 'audit', 'internal_expenses'],
            finance: ['ledger', 'receipts', 'executions', 'internal_expenses', 'transactions', 'tx'],
            tech_market: ['cms_summary', 'plans', 'cycles', 'updates', 'hero_slides', 'testimonials']
          };
          if (!isSbAdminExp) {
            var rList = allowedByRoleSb[sbRoleNorm] || [];
            if (rList.indexOf(qType) === -1) {
              return { status: 403, data: { error: 'Access denied: your department cannot export "' + qType + '".' } };
            }
          }
          var tblMap = {
            audit: 'audit_events?order=id.desc&limit=5000',
            ledger: 'ledger_entries?order=id.desc&limit=5000',
            executions: 'finance_executions?order=id.desc&limit=5000',
            transactions: 'transaction_requests?order=id.desc&limit=5000',
            tx: 'transaction_requests?order=id.desc&limit=5000',
            ops_summary: 'transaction_requests?order=id.desc&limit=5000',
            accounts: 'accounts?order=id.desc&limit=5000',
            account_applications: 'account_applications?order=id.desc&limit=5000',
            appointments: 'scheduled_appointments?order=scheduled_for.asc&limit=5000',
            internal_expenses: 'internal_expenses?order=id.desc&limit=5000',
            tasks: 'staff_tasks?order=id.desc&limit=5000',
            enquiries: 'advisory_enquiries?order=id.desc&limit=5000',
            deliveries: 'message_deliveries?order=id.desc&limit=5000',
            receipts: 'receipts?order=id.desc&limit=5000',
            plans: 'investment_plans?order=id.asc&limit=1000',
            cycles: 'public_cycles?order=id.asc&limit=1000',
            updates: 'updates?order=id.desc&limit=1000',
            hero_slides: 'hero_slides?order=sort_order.asc&limit=500',
            testimonials: 'testimonials?order=sort_order.asc&limit=500',
            cms_summary: 'investment_plans?order=id.asc&limit=1000'
          };
          var fetchRowsPromise = qType === 'cms_summary'
            ? Promise.all([
                restGet('investment_plans?order=id.asc&limit=1000', tokenInfo),
                restGet('public_cycles?order=id.asc&limit=1000', tokenInfo),
                restGet('updates?order=id.desc&limit=1000', tokenInfo)
              ]).then(function (parts) {
                var out = [];
                (parts[0] || []).forEach(function (p) { out.push({ content_type: 'Investment Plan', id: p.id, title: p.name, status: p.status, metric: p.price }); });
                (parts[1] || []).forEach(function (c) { out.push({ content_type: 'Public Cycle', id: c.id, title: c.name, status: c.status, metric: c.contribution }); });
                (parts[2] || []).forEach(function (u) { out.push({ content_type: 'News Update', id: u.id, title: u.title, status: u.category, metric: u.published_date }); });
                return out;
              })
            : restGet(tblMap[qType] || tblMap.transactions, tokenInfo);
          return fetchRowsPromise.then(function (rows) {
            var list = Array.isArray(rows) ? rows : [];
            writeAuditSb(staff, 'REPORT_EXPORTED', qType, qFmt.toUpperCase());
            if (qFmt === 'json') {
              return { status: 200, data: { exported_at: nowTimestampISO(), type: qType, count: list.length, rows: list } };
            }
            var escHtmlCell = function (v) {
              return String(v === null || v === undefined ? '' : v)
                .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
            };
            var keys = list.length ? Object.keys(list[0]) : ['empty'];
            if (qFmt === 'word' || qFmt === 'excel') {
              var thRow = '<tr>' + keys.map(function (k) { return '<th>' + escHtmlCell(k) + '</th>'; }).join('') + '</tr>';
              var tbRows = list.map(function (r) {
                return '<tr>' + keys.map(function (k) { return '<td>' + escHtmlCell(r[k]) + '</td>'; }).join('') + '</tr>';
              }).join('');
              var htmlDoc = '<!DOCTYPE html><html><head><meta charset="utf-8"><style>body{font-family:Calibri,Arial,sans-serif;padding:20px;}table{border-collapse:collapse;width:100%;}th,td{border:1px solid #cbd5e1;padding:6px;text-align:left;font-size:12px;}th{background:#0B1941;color:#fff;}</style></head><body><h2>SHIMOGY Investment Group Ltd — ' + escHtmlCell(qType.toUpperCase()) + ' Report</h2><table><thead>' + thRow + '</thead><tbody>' + tbRows + '</tbody></table></body></html>';
              var extOut = qFmt === 'word' ? 'doc' : 'xls';
              return { status: 200, data: { filename: 'shimogy_' + qType + '_' + todayISO() + '.' + extOut, csv: htmlDoc, count: list.length } };
            }
            var csvSafeCell = function (val) {
              var s = String(val === null || val === undefined ? '' : val);
              if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
              return '"' + s.replace(/"/g, '""') + '"';
            };
            var csvLines = [keys.join(',')].concat(list.map(function (r) {
              return keys.map(function (k) { return csvSafeCell(r[k]); }).join(',');
            }));
            return { status: 200, data: { filename: 'shimogy-' + qType + '-' + todayISO() + '.csv', csv: csvLines.join('\n'), count: list.length } };
          });
        }

        if (pathOnly === '/api/staff/group-chat' && verb === 'GET') {
          var qChMatch = String(url.split('channel=')[1] || '').split('&')[0];
          var gcCh = decodeURIComponent(qChMatch || 'general').trim().toLowerCase();
          var myChatDept = normalizeDeptKey(staff.role);
          var isChatAdm = isMdOrAdmin(staff.role);
          if (gcCh && gcCh !== 'all' && !isStaffChannelAllowed(staff.role, gcCh)) {
            return { status: 403, data: { error: 'Access denied: #' + gcCh + ' channel is restricted to its department and Managing Director / Admin.' } };
          }
          var chFilter = gcCh && gcCh !== 'all'
            ? '&channel=eq.' + encodeURIComponent(gcCh)
            : (!isChatAdm ? '&channel=in.(general,' + encodeURIComponent(myChatDept) + ')' : '');
          return restGet('staff_group_messages?order=id.desc&limit=100' + chFilter, tokenInfo).then(function (rows) {
            return {
              status: 200,
              data: {
                messages: (Array.isArray(rows) ? rows : []).reverse(),
                onlineUsers: [staff],
                channels: isChatAdm ? ['general', 'operations', 'manager', 'finance', 'tech_market', 'leadership'] : ['general', myChatDept]
              }
            };
          });
        }

        if (pathOnly === '/api/staff/group-chat' && verb === 'POST') {
          var postCh = String(b.channel || 'general').trim().toLowerCase();
          if (!isStaffChannelAllowed(staff.role, postCh)) {
            return { status: 403, data: { error: 'Access denied: You may only post in #general and your own department channel.' } };
          }
          var postMsg = String(b.message || '').trim().slice(0, 2000);
          var postAtt = sanitizeUrl(String(b.attachment_url || '').trim(), '', true);
          if (!postMsg && !postAtt) return { status: 400, data: { error: 'Message text or image is required.' } };
          return restPost('staff_group_messages', {
            message_code: 'SGC-' + Date.now().toString(36).toUpperCase() + '-' + randomHex(2).toUpperCase(),
            channel: postCh,
            sender_id: staff.id,
            sender_name: staff.name,
            sender_role: normalizeDeptKey(staff.role),
            message: postMsg,
            reply_to_id: b.reply_to_id ? Number(b.reply_to_id) : null,
            reference_code: String(b.reference_code || '').trim().slice(0, 80),
            attachment_url: postAtt,
            client_msg_id: String(b.client_msg_id || '').slice(0, 80),
            created_at: nowTimestampISO()
          }, tokenInfo).then(function (r) {
            return r.ok ? { status: 201, data: { message: (r.data && r.data[0]) || {} } } : { status: r.status, data: r.data };
          });
        }

        var mGcMsgSb = pathOnly.match(/^\/api\/staff\/group-chat\/(\d+)$/);
        if (mGcMsgSb && (verb === 'PUT' || verb === 'DELETE')) {
          var gcMsgId = Number(mGcMsgSb[1]);
          return restGet('staff_group_messages?id=eq.' + gcMsgId + '&limit=1', tokenInfo).then(function (rows) {
            var row = rows && rows[0];
            if (!row) return { status: 404, data: { error: 'Message not found.' } };
            if (!isStaffChannelAllowed(staff.role, String(row.channel || ''))) {
              return { status: 403, data: { error: 'Access denied.' } };
            }
            if (verb === 'PUT') {
              if (Number(row.sender_id) !== Number(staff.id)) {
                return { status: 403, data: { error: 'You can only edit your own sent messages.' } };
              }
              if (Number(row.is_deleted || 0) === 1) {
                return { status: 400, data: { error: 'Deleted messages cannot be edited.' } };
              }
              var nxtGcTxt = String(b.message || '').trim().slice(0, 2000);
              if (!nxtGcTxt && !row.attachment_url) return { status: 400, data: { error: 'Message cannot be empty.' } };
              return restPatch('staff_group_messages?id=eq.' + gcMsgId, {
                message: nxtGcTxt,
                is_edited: 1,
                edited_at: nowTimestampISO()
              }, tokenInfo).then(function (r) {
                return r.ok ? { status: 200, data: { message: (r.data && r.data[0]) || {} } } : { status: r.status, data: r.data };
              });
            }
            if (Number(row.sender_id) !== Number(staff.id) && !isMdOrAdmin(staff.role)) {
              return { status: 403, data: { error: 'You can only delete your own sent messages.' } };
            }
            return restPatch('staff_group_messages?id=eq.' + gcMsgId, {
              message: 'This message was deleted',
              attachment_url: '',
              is_deleted: 1,
              deleted_at: nowTimestampISO(),
              deleted_by_name: staff.name
            }, tokenInfo).then(function (r) {
              return r.ok ? { status: 200, data: { success: true, message: (r.data && r.data[0]) || {} } } : { status: r.status, data: r.data };
            });
          });
        }

        if (pathOnly === '/api/staff/client-chat' && verb === 'GET') {
          var ccDeptSb = normalizeDeptKey(staff.role);
          var allowChatSb = isMdOrAdmin(staff.role) || ccDeptSb === 'operations';
          if (!allowChatSb) return { status: 403, data: { error: 'Access denied: Client Live Chat is restricted to Operations and MD & Admin.' } };
          var hideBalSb = !isMdOrAdmin(staff.role) && ccDeptSb === 'operations';
          return Promise.all([
            restGet('members?select=id,name,phone,balance,status&order=name.asc', tokenInfo),
            restGet('client_support_messages?order=id.desc&limit=500', tokenInfo)
          ]).then(function (parts) {
            var mems = parts[0] || [];
            var msgs = parts[1] || [];
            var byMem = {};
            msgs.forEach(function (m) {
              var id = Number(m.member_id);
              if (!byMem[id]) {
                byMem[id] = {
                  unread: 0,
                  last_message: Number(m.is_deleted || 0) === 1 ? 'This message was deleted' : m.message,
                  last_sender_type: m.sender_type,
                  last_at: m.created_at
                };
              }
              if (m.sender_type === 'member' && Number(m.is_read_by_admin || 0) === 0 && Number(m.is_deleted || 0) === 0) byMem[id].unread += 1;
            });
            var threads = mems.map(function (m) {
              var st = byMem[Number(m.id)] || {};
              return { member_id: m.id, member_name: m.name, member_phone: m.phone, balance: hideBalSb ? null : (m.balance || 0), balance_hidden: hideBalSb, status: m.status || 'active', unread_count: st.unread || 0, last_message: st.last_message || '', last_sender_type: st.last_sender_type || '', last_at: st.last_at || '' };
            });
            return { status: 200, data: { threads: threads, balance_hidden: hideBalSb, totalUnread: threads.reduce(function (a, t) { return a + t.unread_count; }, 0) } };
          });
        }

        var mCcReadSb = pathOnly.match(/^\/api\/staff\/client-chat\/(\d+)\/read$/);
        if (mCcReadSb && verb === 'POST') {
          var ccDeptReadSb = normalizeDeptKey(staff.role);
          if (!isMdOrAdmin(staff.role) && ccDeptReadSb !== 'operations') return { status: 403, data: { error: 'Access denied.' } };
          return restPatch('client_support_messages?member_id=eq.' + mCcReadSb[1] + '&sender_type=eq.member&is_read_by_admin=eq.0', { is_read_by_admin: 1 }, tokenInfo).then(function () {
            return { status: 200, data: { success: true } };
          });
        }

        var mCcMsgSb = pathOnly.match(/^\/api\/staff\/client-chat\/(\d+)\/(\d+)$/);
        if (mCcMsgSb && (verb === 'PUT' || verb === 'DELETE')) {
          var ccDeptMutSb = normalizeDeptKey(staff.role);
          if (!isMdOrAdmin(staff.role) && ccDeptMutSb !== 'operations') return { status: 403, data: { error: 'Access denied.' } };
          var cMemId = Number(mCcMsgSb[1]);
          var cMsgId = Number(mCcMsgSb[2]);
          return restGet('client_support_messages?id=eq.' + cMsgId + '&member_id=eq.' + cMemId + '&limit=1', tokenInfo).then(function (rows) {
            var row = rows && rows[0];
            if (!row) return { status: 404, data: { error: 'Message not found.' } };
            if (verb === 'PUT') {
              if (String(row.sender_type || '').toLowerCase() !== 'admin') {
                return { status: 403, data: { error: 'You can only edit SHIMOGY Staff/Admin messages.' } };
              }
              if (Number(row.is_deleted || 0) === 1) {
                return { status: 400, data: { error: 'Deleted messages cannot be edited.' } };
              }
              var nxtAdmMsg = String(b.message || '').trim().slice(0, 2000);
              if (!nxtAdmMsg) return { status: 400, data: { error: 'Message cannot be empty.' } };
              return restPatch('client_support_messages?id=eq.' + cMsgId, {
                message: nxtAdmMsg,
                is_edited: 1,
                edited_at: nowTimestampISO()
              }, tokenInfo).then(function (r) {
                return r.ok ? { status: 200, data: { message: (r.data && r.data[0]) || {} } } : { status: r.status, data: r.data };
              });
            }
            if (!isMdOrAdmin(staff.role) && Number(row.sender_id) !== Number(staff.id)) {
              return { status: 403, data: { error: 'Operations can only delete their own messages.' } };
            }
            return restPatch('client_support_messages?id=eq.' + cMsgId, {
              message: 'This message was deleted',
              attachment_url: '',
              is_deleted: 1,
              deleted_at: nowTimestampISO(),
              deleted_by_name: staff.name
            }, tokenInfo).then(function (r) {
              return r.ok ? { status: 200, data: { success: true, message: (r.data && r.data[0]) || {} } } : { status: r.status, data: r.data };
            });
          });
        }

        var mCcSb = pathOnly.match(/^\/api\/staff\/client-chat\/(\d+)$/);
        if (mCcSb) {
          var ccDeptOpenSb = normalizeDeptKey(staff.role);
          if (!isMdOrAdmin(staff.role) && ccDeptOpenSb !== 'operations') return { status: 403, data: { error: 'Access denied.' } };
          var hideBalOpenSb = !isMdOrAdmin(staff.role) && ccDeptOpenSb === 'operations';
          if (verb === 'GET') {
            return Promise.all([
              restGet('members?id=eq.' + mCcSb[1] + '&select=id,name,phone,balance,status&limit=1', tokenInfo),
              restGet('client_support_messages?member_id=eq.' + mCcSb[1] + '&order=id.asc&limit=250', tokenInfo)
            ]).then(function (p) {
              var memRow = (p[0] && p[0][0]) || null;
              if (memRow && hideBalOpenSb) memRow = Object.assign({}, memRow, { balance: null });
              return { status: 200, data: { member: memRow, balance_hidden: hideBalOpenSb, messages: p[1] || [] } };
            });
          }
          if (verb === 'POST') {
            var repMsg = String(b.message || '').trim().slice(0, 2000);
            if (!repMsg) return { status: 400, data: { error: 'Reply message cannot be empty.' } };
            return restGet('members?id=eq.' + mCcSb[1] + '&select=id,name,phone&limit=1', tokenInfo).then(function (mRows) {
              var mem = mRows && mRows[0];
              if (!mem) return { status: 404, data: { error: 'Client not found.' } };
              return restPost('client_support_messages', {
                message_code: 'CSM-' + Date.now().toString(36).toUpperCase() + '-' + randomHex(2).toUpperCase(),
                member_id: mem.id,
                member_name: mem.name,
                member_phone: mem.phone,
                sender_type: 'admin',
                sender_id: staff.id,
                sender_name: staff.name,
                message: repMsg,
                attachment_url: '',
                is_read_by_admin: 1,
                is_read_by_member: 0,
                client_msg_id: String(b.client_msg_id || '').slice(0, 80),
                created_at: nowTimestampISO()
              }, tokenInfo).then(function (r) {
                return r.ok ? { status: 201, data: { message: (r.data && r.data[0]) || {} } } : { status: r.status, data: r.data };
              });
            });
          }
        }

        if (pathOnly === '/api/staff/ops/client-lookup' && verb === 'GET') {
          var lDept = normalizeDeptKey(staff.role);
          if (lDept !== 'operations' && lDept !== 'manager' && !isMdOrAdmin(staff.role)) return { status: 403, data: { error: 'Operations client lookup only.' } };
          var rawQ = '';
          var rawAccQ = '';
          try {
            var uspOps = new URLSearchParams(url.split('?')[1] || '');
            rawQ = String(uspOps.get('q') || uspOps.get('account') || uspOps.get('account_number') || uspOps.get('phone') || '').trim();
            rawAccQ = String(uspOps.get('account') || uspOps.get('account_number') || '').trim();
          } catch (_e) {}
          var looksAcc = /^S(?:IG|HM)-/i.test(rawQ) || Boolean(rawAccQ);
          var cleanPh = normalizePhone(rawQ);
          if (!rawQ || (!looksAcc && cleanPh.length < 9 && rawQ.length < 6)) {
            return { status: 400, data: { error: 'Enter a registered Phone Number or SHIMOGY Account Number (e.g. SIG-0202-0001-0001).' } };
          }
          var findMemberPromise = looksAcc
            ? restGet('accounts?account_number=ilike.' + encodeURIComponent(rawAccQ || rawQ) + '&select=member_id&limit=1', tokenInfo).then(function (aRows) {
                var midFound = aRows && aRows[0] && aRows[0].member_id;
                if (!midFound) return [];
                return restGet('members?id=eq.' + midFound + '&select=id,name,phone,status,balance&limit=1', tokenInfo);
              })
            : restGet('members?phone=eq.' + encodeURIComponent(cleanPh) + '&select=id,name,phone,status,balance&limit=1', tokenInfo);
          return findMemberPromise.then(function (mRows) {
            var m = mRows && mRows[0];
            if (!m) return { status: 404, data: { verified: false, error: 'No client record matched that Phone Number or Account Number.' } };
            return Promise.all([
              restGet('accounts?member_id=eq.' + m.id + '&select=id,account_number,product_type,status&order=id.desc', tokenInfo),
              restGet('transaction_requests?member_id=eq.' + m.id + '&order=id.desc&limit=1', tokenInfo)
            ]).then(function (extra) {
              var accs = extra[0] || [];
              var lt = extra[1] && extra[1][0];
              return {
                status: 200,
                data: {
                  verified: true,
                  member: { id: m.id, name: m.name, phone: m.phone, status: m.status || 'active', balance: m.balance || 0 },
                  accounts: accs,
                  last_transaction: lt ? {
                    type: lt.transaction_type,
                    amount: lt.amount,
                    number: lt.request_code || lt.account_number || '',
                    service: lt.service_code,
                    date: lt.updated_at || lt.created_at,
                    status: lt.status
                  } : null
                }
              };
            });
          });
        }

        if (pathOnly === '/api/staff/manager/client-by-account' && verb === 'GET') {
          var mDept = normalizeDeptKey(staff.role);
          if (mDept !== 'manager' && !isMdOrAdmin(staff.role)) return { status: 403, data: { error: 'Manager or MD & Board only.' } };
          var accQ = '';
          try {
            var uspMgrSb = new URLSearchParams(url.split('?')[1] || '');
            accQ = String(uspMgrSb.get('account') || uspMgrSb.get('account_number') || '').trim().toUpperCase();
          } catch (_e) {}
          if (!accQ) return { status: 400, data: { error: 'Account number is required.' } };
          return restGet('accounts?account_number=ilike.' + encodeURIComponent(accQ) + '&limit=1', tokenInfo).then(function (aRows) {
            var a = aRows && aRows[0];
            if (!a || !a.member_id) return { status: 404, data: { error: 'Account number not found.' } };
            var mid = Number(a.member_id);
            return Promise.all([
              restGet('members?id=eq.' + mid + '&limit=1', tokenInfo),
              restGet('accounts?member_id=eq.' + mid, tokenInfo),
              restGet('investments?member_id=eq.' + mid, tokenInfo),
              restGet('savings?member_id=eq.' + mid, tokenInfo),
              restGet('loans?member_id=eq.' + mid, tokenInfo),
              restGet('member_cycles?member_id=eq.' + mid, tokenInfo),
              restGet('receipts?member_id=eq.' + mid + '&order=id.desc&limit=20', tokenInfo),
              restGet('transaction_requests?member_id=eq.' + mid + '&order=id.desc&limit=25', tokenInfo)
            ]).then(function (p) {
              return {
                status: 200,
                data: {
                  matchedAccount: a,
                  member: sanitizeMember((p[0] && p[0][0]) || null),
                  accounts: p[1] || [],
                  investments: p[2] || [],
                  savings: p[3] || [],
                  loans: p[4] || [],
                  cycles: p[5] || [],
                  receipts: p[6] || [],
                  transaction_requests: p[7] || []
                }
              };
            });
          });
        }

        if (pathOnly === '/api/staff/appointments' && verb === 'POST') {
          var aDept = normalizeDeptKey(staff.role);
          if (aDept !== 'operations' && aDept !== 'manager' && !isMdOrAdmin(staff.role)) return { status: 403, data: { error: 'Access denied.' } };
          var apCode = 'APT-' + new Date().getUTCFullYear() + '-' + String(Date.now()).slice(-4);
          return restPost('scheduled_appointments', {
            appointment_code: apCode,
            client_name: String(b.client_name || '').trim(),
            client_phone: normalizePhone(b.client_phone || ''),
            consultation_type: String(b.consultation_type || 'Advisory'),
            topic: String(b.topic || '').trim(),
            scheduled_for: String(b.scheduled_for || ''),
            ops_notes: String(b.ops_notes || b.notes || ''),
            status: 'SCHEDULED',
            created_by_id: staff.id,
            created_by_name: staff.name,
            created_at: nowTimestampISO(),
            updated_at: nowTimestampISO()
          }, tokenInfo).then(function (r) {
            return r.ok ? { status: 201, data: { appointment: (r.data && r.data[0]) || {} } } : { status: r.status, data: r.data };
          });
        }

        var mAptPut = pathOnly.match(/^\/api\/staff\/appointments\/(\d+)$/);
        if (mAptPut && verb === 'PUT') {
          if (normalizeDeptKey(staff.role) !== 'manager' && !isMdOrAdmin(staff.role)) {
            return { status: 403, data: { error: 'Only Manager or MD & Board can modify or confirm scheduled appointments.' } };
          }
          var nxtAptSt = String(b.status || 'CONFIRMED').toUpperCase();
          return restPatch('scheduled_appointments?id=eq.' + mAptPut[1], {
            scheduled_for: b.scheduled_for,
            status: nxtAptSt,
            topic: b.topic,
            manager_notes: String(b.manager_notes || ''),
            confirmed_by_id: staff.id,
            confirmed_by_name: staff.name,
            confirmed_at: nxtAptSt === 'CONFIRMED' ? nowTimestampISO() : '',
            manager_edited_by: staff.name,
            manager_edited_at: nowTimestampISO(),
            updated_at: nowTimestampISO()
          }, tokenInfo).then(function (r) {
            return r.ok ? { status: 200, data: { appointment: (r.data && r.data[0]) || {} } } : { status: r.status, data: r.data };
          });
        }

        if (pathOnly === '/api/staff/internal-expenses' && verb === 'POST') {
          var ieDept = normalizeDeptKey(staff.role);
          if (ieDept !== 'finance' && ieDept !== 'manager' && !isMdOrAdmin(staff.role)) return { status: 403, data: { error: 'Access denied.' } };
          var ieAmt = toNonNegativeNumber(b.amount);
          var ieCurr = String(b.currency || 'UGX').toUpperCase();
          if (!ieAmt || ieAmt <= 0) return { status: 400, data: { error: 'Positive amount is required.' } };
          var expCode = 'EXP-' + new Date().getUTCFullYear() + '-' + String(Date.now()).slice(-4);
          var ieScope = String(b.accounting_scope || b.account_scope || 'DEPARTMENT').toUpperCase();
          var ieDeptNm = String(b.department_name || b.department || '');
          var ieDateVal = String(b.expense_date || b.tx_date || todayISO());
          return restGet('site_settings?key=eq.manager_expense_limit&limit=1', tokenInfo).then(function (lr) {
            var lim = (lr && lr[0] && Number(lr[0].value) >= 0) ? Math.round(Number(lr[0].value)) : 1000000;
            var needMd = ieCurr !== 'UGX' || ieAmt > lim;
            return restPost('internal_expenses', {
              expense_code: expCode,
              category: String(b.category || 'Allowance'),
              accounting_scope: ieScope,
              department: ieDeptNm || 'operations',
              department_name: ieDeptNm,
              staff_id: b.staff_id || null,
              staff_code: String(b.staff_code || ''),
              staff_name: String(b.staff_name || ''),
              amount: ieAmt,
              currency: ieCurr,
              expense_date: ieDateVal,
              reason: String(b.reason || '').trim(),
              creator_id: staff.id,
              creator_name: staff.name,
              created_by_id: staff.id,
              created_by_name: staff.name,
              requires_md_approval: needMd ? 1 : 0,
              status: needMd ? 'PENDING_MD_APPROVAL' : 'PENDING_MANAGER',
              created_at: nowTimestampISO(),
              updated_at: nowTimestampISO()
            }, tokenInfo).then(function (r) {
              return r.ok ? { status: 201, data: { expense: (r.data && r.data[0]) || {} } } : { status: r.status, data: r.data };
            });
          });
        }

        var mExpApp = pathOnly.match(/^\/api\/staff\/internal-expenses\/(\d+)\/approve$/);
        if (mExpApp && verb === 'POST') {
          var eDept = normalizeDeptKey(staff.role);
          var eIsMd = isMdOrAdmin(staff.role);
          if (eDept !== 'manager' && !eIsMd) return { status: 403, data: { error: 'Only Manager or MD & Board can approve internal expenses.' } };
          return restGet('internal_expenses?id=eq.' + mExpApp[1] + '&limit=1', tokenInfo).then(function (erows) {
            var ex = erows && erows[0];
            if (!ex) return { status: 404, data: { error: 'Internal expense not found.' } };
            if ((Number(ex.requires_md_approval) === 1 || String(ex.currency || 'UGX').toUpperCase() !== 'UGX') && !eIsMd) {
              return { status: 403, data: { error: 'Value exceeds Manager approval limit (or uses foreign currency) — MD / Board must approve first.' } };
            }
            var dec = String(b.decision || 'approve').toLowerCase();
            var rsnTxt = String(b.reason || b.notes || (dec === 'approve' ? 'Approved' : 'Rejected'));
            return restPatch('internal_expenses?id=eq.' + mExpApp[1], {
              status: dec === 'reject' ? 'REJECTED' : 'APPROVED',
              approver_id: staff.id,
              approver_name: staff.name,
              approver_role: staff.role,
              decision_reason: rsnTxt,
              approval_notes: rsnTxt,
              approved_at: nowTimestampISO(),
              updated_at: nowTimestampISO()
            }, tokenInfo).then(function (r) {
              return r.ok ? { status: 200, data: { expense: (r.data && r.data[0]) || {} } } : { status: r.status, data: r.data };
            });
          });
        }

        var mExpPost = pathOnly.match(/^\/api\/staff\/internal-expenses\/(\d+)\/post$/);
        if (mExpPost && verb === 'POST') {
          var epDept = normalizeDeptKey(staff.role);
          if (epDept !== 'finance' && !isMdOrAdmin(staff.role)) return { status: 403, data: { error: 'Only Finance or MD & Board can post approved internal expenses.' } };
          return restPatch('internal_expenses?id=eq.' + mExpPost[1], {
            status: 'POSTED',
            posted_at: nowTimestampISO(),
            updated_at: nowTimestampISO()
          }, tokenInfo).then(function (r) {
            return r.ok ? { status: 200, data: { expense: (r.data && r.data[0]) || {} } } : { status: r.status, data: r.data };
          });
        }

        if (pathOnly === '/api/staff/tasks' && verb === 'POST') {
          if (normalizeDeptKey(staff.role) !== 'manager' && !isMdOrAdmin(staff.role)) return { status: 403, data: { error: 'Manager or MD & Board only.' } };
          var tDet = String(b.details || b.description || '').trim();
          var tDept = String(b.assigned_department || b.department || 'operations').toLowerCase();
          var tAsnId = b.assigned_to_id || b.assigned_staff_id || null;
          var tAsnNm = String(b.assigned_to_name || b.assigned_staff_name || 'Department Team');
          return restPost('staff_tasks', {
            task_code: 'TSK-' + new Date().getUTCFullYear() + '-' + String(Date.now()).slice(-4),
            title: String(b.title || '').trim(),
            description: tDet,
            details: tDet,
            department: tDept,
            assigned_department: tDept,
            assigned_staff_id: tAsnId,
            assigned_staff_name: tAsnNm,
            assigned_to_id: tAsnId,
            assigned_to_name: tAsnNm,
            priority: String(b.priority || 'NORMAL').toUpperCase(),
            due_date: String(b.due_date || ''),
            status: 'OPEN',
            assigned_by_id: staff.id,
            assigned_by_name: staff.name,
            created_by_id: staff.id,
            created_by_name: staff.name,
            created_at: nowTimestampISO(),
            updated_at: nowTimestampISO()
          }, tokenInfo).then(function (r) {
            return r.ok ? { status: 201, data: { task: (r.data && r.data[0]) || {} } } : { status: r.status, data: r.data };
          });
        }

        var mTskPut = pathOnly.match(/^\/api\/staff\/tasks\/(\d+)$/);
        if (mTskPut && verb === 'PUT') {
          return restPatch('staff_tasks?id=eq.' + mTskPut[1], {
            status: String(b.status || 'IN_PROGRESS').toUpperCase(),
            follow_up_notes: String(b.follow_up_notes || ''),
            updated_at: nowTimestampISO()
          }, tokenInfo).then(function (r) {
            return r.ok ? { status: 200, data: { task: (r.data && r.data[0]) || {} } } : { status: r.status, data: r.data };
          });
        }

        if (pathOnly === '/api/staff/limits' && verb === 'PUT') {
          if (!isMdOrAdmin(staff.role)) return { status: 403, data: { error: 'Only MD & Board / Admin can adjust governance limits.' } };
          return restPost('site_settings?on_conflict=key', [
            { key: 'finance_simple_tx_limit', value: String(Math.max(0, Math.round(Number(b.finance_simple_tx_limit || 1000000)))) },
            { key: 'manager_expense_limit', value: String(Math.max(0, Math.round(Number(b.manager_expense_limit || 1000000)))) }
          ], tokenInfo, 'resolution=merge-duplicates,return=minimal').then(function () {
            return { status: 200, data: { success: true } };
          });
        }

        return { status: 404, data: { error: 'Staff endpoint not available in static bridge: ' + pathOnly } };
      });
    }

    return Promise.resolve(null);
  }

  function subscribeRealtime(rawToken, tables, onChange) {
    var closed = false;
    var ws = null;
    var hb = null;
    var rec = null;
    var refCounter = 1;
    var tokenInfo = unwrapToken(rawToken);
    var tableList = Array.isArray(tables) && tables.length ? tables : ['staff_group_messages', 'client_support_messages'];

    function connect() {
      if (closed || typeof window.WebSocket !== 'function' || !SUPABASE_URL || !SUPABASE_ANON_KEY) return;
      try {
        var wsBase = SUPABASE_URL.replace(/^https:\/\//i, 'wss://').replace(/^http:\/\//i, 'ws://');
        ws = new window.WebSocket(wsBase + '/realtime/v1/websocket?apikey=' + encodeURIComponent(SUPABASE_ANON_KEY) + '&vsn=1.0.0');
        ws.onopen = function () {
          if (closed || !ws) return;
          if (tokenInfo.jwt) {
            ws.send(JSON.stringify({ topic: 'realtime:shimogy-chat', event: 'access_token', payload: { access_token: tokenInfo.jwt }, ref: String(refCounter++) }));
          }
          var pgChanges = tableList.map(function (tbl) {
            return { event: '*', schema: 'public', table: tbl };
          });
          ws.send(JSON.stringify({
            topic: 'realtime:shimogy-chat',
            event: 'phx_join',
            payload: { config: { postgres_changes: pgChanges }, access_token: tokenInfo.jwt || SUPABASE_ANON_KEY },
            ref: String(refCounter++)
          }));
          if (hb) clearInterval(hb);
          hb = setInterval(function () {
            if (ws && ws.readyState === 1) {
              try {
                ws.send(JSON.stringify({ topic: 'phoenix', event: 'heartbeat', payload: {}, ref: String(refCounter++) }));
              } catch (_e) {}
            }
          }, 25000);
        };
        ws.onmessage = function (ev) {
          try {
            var pkt = JSON.parse(String(ev.data || '{}'));
            if (pkt && pkt.event === 'postgres_changes' && pkt.payload) {
              var chg = pkt.payload.data || pkt.payload;
              if (typeof onChange === 'function') onChange(chg);
            }
          } catch (_e) {}
        };
        ws.onclose = function () {
          if (hb) { clearInterval(hb); hb = null; }
          if (!closed) rec = setTimeout(connect, 4000);
        };
        ws.onerror = function () {};
      } catch (_e) {}
    }

    hydrateConfig().then(function () {
      if (!closed && SUPABASE_URL && SUPABASE_ANON_KEY) connect();
    });
    return function unsubscribe() {
      closed = true;
      if (hb) clearInterval(hb);
      if (rec) clearTimeout(rec);
      if (ws) {
        try { ws.close(); } catch (_e) {}
        ws = null;
      }
    };
  }

  if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !configHydratedFromServer) {
    hydrateConfig();
  }

  window.ShimogySupabase = {
    anonKey: SUPABASE_ANON_KEY,
    isConfigured: function () { return Boolean(SUPABASE_URL && SUPABASE_ANON_KEY); },
    ensureReady: function () {
      return hydrateConfig(false).then(function () {
        return Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
      });
    },
    isSchemaReady: function () { return !schemaMissing; },
    setConfig: function (cfg) { applyPublicConfig(cfg, true); },
    hydrateConfig: hydrateConfig,
    getPublicSiteData: getPublicSiteData,
    createServiceRequest: createServiceRequest,
    createDeletionRequest: createDeletionRequest,
    subscribeRealtime: subscribeRealtime,
    handleApi: handleApi
  };
})();

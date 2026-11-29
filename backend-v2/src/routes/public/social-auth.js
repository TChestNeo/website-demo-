'use strict';

const { randomBytes, timingSafeEqual } = require('node:crypto');
const { HttpError, readJson, readRaw, sendJson } = require('../../http');
const { hashToken, readToken, createSession, sessionCookie } = require('../../middleware/auth');
const { ipOf } = require('../../middleware/ratelimit');
const { enforceTierExpiry } = require('../../tiers');
const { isRegistrationOpen, CLOSED_MESSAGE } = require('../../registration');
const { normalizeCountryCode } = require('../../countries');
const { verifyTurnstile } = require('../../turnstile');
const { recordLogin } = require('../../security');
const { createUser, randomCode, EMAIL_RE, normalizeEmail } = require('./auth');
const { authorizationUrl, configuredProviders, fetchIdentity } = require('../../social-providers');

const COOKIE = '__Host-mn-social-flow';
const PREVIEW_COOKIE = '__Host-mn-social-preview';
const TTL = 10 * 60 * 1000;
const BASE = '/api/auth/social';
const token = () => randomBytes(32).toString('base64url');
const digest = value => hashToken(String(value));
const flowCookie = (value, maxAge = TTL / 1000) =>
  COOKIE + '=' + value + '; Path=/; Secure; HttpOnly; SameSite=None; Max-Age=' + maxAge;

function ownProvider(providers, name) {
  return Object.hasOwn(providers, name) ? providers[name] : null;
}

function redirect(res, url) {
  res.writeHead(303, { Location: url, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  res.end();
}

function authPage(mode, status) {
  return '/signup-and-login?' + new URLSearchParams({ mode, social: status });
}

function registrationOpen(db) {
  if (!isRegistrationOpen(db)) throw new HttpError('REGISTRATION_CLOSED', CLOSED_MESSAGE);
}

function register(router, { db, config, limiter, mailer, fetchImpl }) {
  const { origin, providers = {}, previewOnly, previewKey, previewUntil } =
    config.socialAuth || configuredProviders(process.env);
  const byIdentity = db.prepare(`
    SELECT u.* FROM user_social_identities s JOIN users u ON u.id=s.user_id
    WHERE s.provider=? AND s.subject=?
  `);
  const byEmail = db.prepare('SELECT id FROM users WHERE email=?');
  const erase = db.prepare('DELETE FROM social_auth_flows WHERE state_hash=?');

  const previewProof = typeof previewKey === 'string' && /^[A-Za-z0-9_-]{32,128}$/.test(previewKey)
    ? digest('social-preview:' + previewKey) : '';
  const previewOpen = () => !!previewProof && Date.now() < previewUntil;
  function mayStart(req) {
    if (!previewOnly) return true;
    const proof = readToken(req, PREVIEW_COOKIE) || '';
    return previewOpen() && /^[a-f0-9]{64}$/.test(proof) &&
      timingSafeEqual(Buffer.from(proof), Buffer.from(previewProof));
  }

  function previewForm(res, rejected = false) {
    res.writeHead(rejected ? 403 : 200, {
      'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
      'Referrer-Policy': 'same-origin',
      'Content-Security-Policy': "default-src 'none'; form-action 'self'; frame-ancestors 'none'"
    });
    res.end('<!doctype html><html lang="zh"><meta charset="utf-8">' +
      '<meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<title>MNW 登录测试</title><main><h1>MNW 登录测试</h1>' +
      (rejected ? '<p role="alert">测试码无效，请重新输入。</p>' : '') +
      '<form method="post"><label>测试码 <input type="password" name="key" required maxlength="128" autocomplete="off"></label> ' +
      '<button type="submit">打开测试注册页</button></form></main></html>');
  }

  router.add('GET', BASE + '/preview', (req, res) => {
    if (!previewOnly || !previewOpen()) throw new HttpError('NOT_FOUND', 'Preview unavailable');
    if (mayStart(req)) return redirect(res, '/signup-and-login?mode=signup');
    previewForm(res);
  });

  router.add('POST', BASE + '/preview', async (req, res) => {
    if (!previewOnly || !previewOpen()) throw new HttpError('NOT_FOUND', 'Preview unavailable');
    if (req.headers.origin !== origin || !/^application\/x-www-form-urlencoded(?:;|$)/i.test(req.headers['content-type'] || '')) {
      throw new HttpError('FORBIDDEN', 'Invalid preview request');
    }
    if (!limiter('social:preview:' + ipOf(req), 8, TTL)) throw new HttpError('RATE_LIMITED', 'Please wait and try again');
    const value = new URLSearchParams(await readRaw(req, 2048)).get('key') || '';
    const submitted = digest('social-preview:' + value);
    if (!timingSafeEqual(Buffer.from(submitted), Buffer.from(previewProof))) return previewForm(res, true);
    const maxAge = Math.max(1, Math.min(3600, Math.floor((previewUntil - Date.now()) / 1000)));
    res.setHeader('Set-Cookie', PREVIEW_COOKIE + '=' + previewProof + '; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=' + maxAge);
    redirect(res, '/signup-and-login?mode=signup');
  });

  function checkRequest(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (!origin || req.headers.origin !== origin || !/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) {
      throw new HttpError('FORBIDDEN', 'Invalid social authentication request');
    }
  }

  function browserHash(req) {
    const value = readToken(req, COOKIE) || '';
    return /^[A-Za-z0-9_-]{43}$/.test(value) ? digest(value) : null;
  }

  function pending(req) {
    const browser = browserHash(req);
    if (!browser) return null;
    return db.prepare('SELECT * FROM social_auth_flows WHERE browser_hash=? AND subject IS NOT NULL AND expires_at>?')
      .get(browser, Date.now());
  }

  function issueSession(req, res, user) {
    if (user.status === 'banned' || user.status === 'deleted') throw new HttpError('ACCOUNT_BANNED', 'Account unavailable');
    if (user.status === 'delete_pending') {
      if (!require('../../privacy-service').restorePendingAccount(db, user.id)) {
        throw new HttpError('ACCOUNT_BANNED', 'Account unavailable');
      }
      user = db.prepare('SELECT * FROM users WHERE id=?').get(user.id);
    }
    user = enforceTierExpiry(db, config, user);
    const session = createSession(db, user.id, config.sessionTtlMs);
    db.prepare('UPDATE users SET last_active_at=? WHERE id=?').run(new Date().toISOString(), user.id);
    recordLogin(db, req, { actorType: 'user', actorId: user.id, email: user.email, result: 'success', sessionId: session });
    res.setHeader('Set-Cookie', [flowCookie('', 0), sessionCookie(session, config, Math.floor(config.sessionTtlMs / 1000))]);
  }

  const createSocialUser = db.transaction((flow, identity) => {
    registrationOpen(db);
    if (byEmail.get(identity.email) || byIdentity.get(flow.provider, identity.subject)) {
      throw new HttpError('CONFLICT', 'Sign in with your original method');
    }
    const user = createUser(db, { email: identity.email, displayName: identity.name, country: flow.country });
    db.prepare('UPDATE users SET country_public=0, reg_source=? WHERE id=?').run(flow.provider, user.id);
    db.prepare('INSERT INTO user_social_identities (provider, subject, user_id) VALUES (?, ?, ?)')
      .run(flow.provider, identity.subject, user.id);
    return user;
  });

  router.add('GET', BASE + '/providers', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    sendJson(res, 200, { providers: mayStart(req) ? Object.keys(providers) : [] });
  });

  router.add('POST', BASE + '/:provider/start', async (req, res) => {
    checkRequest(req, res);
    const name = req.params.provider;
    const provider = ownProvider(providers, name);
    if (!provider || !mayStart(req)) throw new HttpError('NOT_FOUND', 'Sign-in provider unavailable');
    if (!limiter('social:start:' + ipOf(req), 20, TTL)) throw new HttpError('RATE_LIMITED', 'Please wait and try again');
    const body = await readJson(req, 8192);
    if (body?.mode !== 'signup' && body?.mode !== 'login') throw new HttpError('VALIDATION', 'Invalid authentication mode');
    let country = null;
    if (body.mode === 'signup') {
      registrationOpen(db);
      country = normalizeCountryCode(body.country);
      if (!country || body.terms !== true) throw new HttpError('VALIDATION', 'Country and agreement are required');
      if (config.turnstile?.enabled) {
        const result = await verifyTurnstile(body.turnstileToken, config.turnstile, fetchImpl);
        if (!result.ok) throw new HttpError(result.code, 'Human verification failed');
        registrationOpen(db);
      }
    }
    const state = token(), browser = token(), nonce = token(), verifier = token();
    db.prepare('DELETE FROM social_auth_flows WHERE expires_at<=? OR browser_hash=?').run(Date.now(), browserHash(req));
    db.prepare(`INSERT INTO social_auth_flows (state_hash,browser_hash,provider,mode,expires_at,country,nonce,verifier)
      VALUES (?,?,?,?,?,?,?,?)`).run(digest(state), digest(browser), name, body.mode, Date.now() + TTL, country, nonce, verifier);
    res.setHeader('Set-Cookie', flowCookie(browser));
    sendJson(res, 200, { url: authorizationUrl(name, provider, state, nonce, verifier) });
  });

  async function callback(req, res) {
    const name = req.params.provider;
    const provider = ownProvider(providers, name);
    const browser = browserHash(req);
    let mode = 'signup';
    try {
      if (!provider || !browser || (name === 'apple') !== (req.method === 'POST')) return redirect(res, authPage(mode, 'failed'));
      if (req.method === 'POST' && !/^application\/x-www-form-urlencoded(?:;|$)/i.test(req.headers['content-type'] || '')) {
        return redirect(res, authPage(mode, 'failed'));
      }
      const params = req.method === 'POST' ? new URLSearchParams(await readRaw(req, 16384)) : new URL(req.url, origin).searchParams;
      const state = params.get('state') || '';
      if (!/^[A-Za-z0-9_-]{43}$/.test(state)) return redirect(res, authPage(mode, 'failed'));
      const flow = db.prepare(`DELETE FROM social_auth_flows
        WHERE state_hash=? AND browser_hash=? AND provider=? AND subject IS NULL AND expires_at>? RETURNING *`)
        .get(digest(state), browser, name, Date.now());
      if (!flow) return redirect(res, authPage(mode, 'failed'));
      res.setHeader('Set-Cookie', flowCookie('', 0));
      mode = flow.mode;
      const code = params.get('code');
      if (params.has('error')) return redirect(res, authPage(mode, 'cancelled'));
      if (!code || code.length > 4096) return redirect(res, authPage(mode, 'failed'));
      const identity = await fetchIdentity(fetchImpl, name, provider, flow, code);
      const existing = byIdentity.get(name, identity.subject);
      if (existing) {
        issueSession(req, res, existing);
        return redirect(res, '/');
      }
      if (mode === 'login') return redirect(res, authPage(mode, 'unlinked'));
      registrationOpen(db);
      identity.email = normalizeEmail(identity.email);
      if (!EMAIL_RE.test(identity.email) || identity.email.length > 254) return redirect(res, authPage(mode, 'email'));
      if (byEmail.get(identity.email)) return redirect(res, authPage(mode, 'existing'));
      if (name === 'apple' && params.has('user')) {
        try {
          const { firstName, lastName } = JSON.parse(params.get('user')).name || {};
          identity.name = [firstName, lastName].filter(v => typeof v === 'string').join(' ');
        } catch { /* Name is optional. */ }
      }
      if (identity.trustedEmail) {
        issueSession(req, res, createSocialUser.immediate(flow, identity));
        return redirect(res, '/');
      }
      db.prepare(`INSERT INTO social_auth_flows (state_hash,browser_hash,provider,mode,expires_at,country,subject,email,display_name)
        VALUES (?,?,?,?,?,?,?,?,?)`).run(flow.state_hash, browser, name, mode, Date.now() + TTL, flow.country,
        identity.subject, identity.email, typeof identity.name === 'string' ? identity.name.slice(0, 40) : null);
      res.setHeader('Set-Cookie', flowCookie(readToken(req, COOKIE)));
      return redirect(res, authPage(mode, 'verify'));
    } catch (error) {
      return redirect(res, authPage(mode, error.code === 'REGISTRATION_CLOSED' ? 'closed' : 'failed'));
    }
  }
  router.add('GET', BASE + '/:provider/callback', callback);
  router.add('POST', BASE + '/:provider/callback', callback);

  router.add('GET', BASE + '/pending', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    sendJson(res, 200, { pending: !!pending(req) && isRegistrationOpen(db) });
  });

  router.add('POST', BASE + '/pending', async (req, res) => {
    checkRequest(req, res);
    registrationOpen(db);
    const body = await readJson(req, 2048);
    const flow = pending(req);
    if (!flow || !ownProvider(providers, flow.provider)) throw new HttpError('NOT_FOUND', 'Sign-up expired');
    if (flow.attempts >= 5) throw new HttpError('RATE_LIMITED', 'Sign-up attempts exceeded');
    if (body?.action === 'send') {
      if (!limiter('social:email-ip:' + ipOf(req), 5, 3600000) || !limiter('ec:email:' + flow.email, 1, 60000)) {
        throw new HttpError('RATE_LIMITED', 'Please wait before resending');
      }
      const code = randomCode();
      const codeHash = digest(flow.state_hash + ':' + code);
      db.prepare('UPDATE social_auth_flows SET code_hash=?,code_expires_at=? WHERE state_hash=?')
        .run(codeHash, Math.min(flow.expires_at, Date.now() + config.emailCodeTtlMs), flow.state_hash);
      try {
        await mailer.sendCode(flow.email, code, { registered: false, purpose: 'login' });
      } catch {
        db.prepare('UPDATE social_auth_flows SET code_hash=NULL WHERE state_hash=? AND code_hash=?').run(flow.state_hash, codeHash);
        throw new HttpError('INTERNAL', 'Email service unavailable');
      }
      return sendJson(res, 200, { ok: true });
    }
    const code = typeof body?.code === 'string' ? body.code.trim() : '';
    if (body?.action !== 'finish' || !/^\d{6}$/.test(code) || !flow.code_hash || flow.code_expires_at <= Date.now()) {
      throw new HttpError('VALIDATION', 'Invalid or expired code');
    }
    if (flow.code_hash !== digest(flow.state_hash + ':' + code)) {
      db.prepare('UPDATE social_auth_flows SET attempts=attempts+1 WHERE state_hash=?').run(flow.state_hash);
      throw new HttpError('VALIDATION', 'Invalid or expired code');
    }
    const user = db.transaction(() => {
      const account = createSocialUser(flow, { subject: flow.subject, email: flow.email, name: flow.display_name });
      erase.run(flow.state_hash);
      return account;
    }).immediate();
    issueSession(req, res, user);
    return sendJson(res, 200, { ok: true });
  });
}

module.exports = { register };

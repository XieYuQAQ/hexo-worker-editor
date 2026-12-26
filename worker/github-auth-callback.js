// GitHub App 授权回调：用 code 换 user token，加密后写入 httpOnly cookie
// 必须在 GitHub App 的 Redirect URI 中登记本地址：/api/github/auth/callback
import { createHash, randomBytes, createCipheriv, timingSafeEqual } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { callbackAddress, editorReturn } from './lib/config.js';

// 与 github-api.js 保持一致：gh_token 只在 /api/github 下发送
const COOKIE_PATH = '/api/github';

function key(secret) {
  return createHash('sha256').update(String(secret || '')).digest();
}

/** 常量时间比较：先 sha256 归一化，长度不等也不会抛错 */
function safeEqual(a, b) {
  const ha = createHash('sha256').update(String(a || '')).digest();
  const hb = createHash('sha256').update(String(b || '')).digest();
  return timingSafeEqual(ha, hb);
}

/** AES-256-GCM 封装：iv(12) + tag(16) + ciphertext，base64url */
function seal(obj, secret) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(secret), iv);
  const enc = Buffer.concat([cipher.update(JSON.stringify(obj), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), enc]).toString('base64url');
}

function getCookie(header, name) {
  const m = new RegExp('(?:^|;\\s*)' + name + '=([^;]+)').exec(header || '');
  return m ? m[1] : '';
}

function back(env, reason) {
  const headers = new Headers({
    location: editorReturn(env, 'error', reason),
    'cache-control': 'no-store',
  });
  headers.append('set-cookie', 'gh_oauth_state=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0');
  return new Response(null, { status: 302, headers });
}

export async function handleAuthCallback(request, env) {
  const clientId = env.GITHUB_APP_CLIENT_ID;
  const clientSecret = env.GITHUB_APP_CLIENT_SECRET;
  const tokenSecret = env.GITHUB_TOKEN_SECRET;
  const callback = callbackAddress(env);

  if (!clientId || !clientSecret || !callback) return back(env, 'app_not_configured');
  if (!tokenSecret) return back(env, 'token_secret_missing');

  const q = new URL(request.url).searchParams;
  const code = q.get('code');
  if (!code) return back(env, 'no_code');

  const expected = getCookie(request.headers.get('cookie'), 'gh_oauth_state');
  const state = q.get('state');
  if (!state || !expected || !safeEqual(state, expected)) return back(env, 'state_mismatch');

  let data;
  try {
    const res = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        client_id: clientId,
        client_secret: clientSecret,
        code,
        redirect_uri: callback,
      }),
    });
    data = await res.json();
  } catch (e) {
    return back(env, 'exchange_failed');
  }

  if (!data || !data.access_token) return back(env, data && data.error ? data.error : 'no_token');

  const payload = {
    access_token: data.access_token,
    refresh_token: data.refresh_token || '',
    expires_at: Date.now() + (data.expires_in ? data.expires_in * 1000 : 8 * 3600 * 1000),
  };

  const maxAge = Math.max(600, Math.floor((payload.expires_at - Date.now()) / 1000));

  const headers = new Headers({
    location: editorReturn(env, 'ok'),
    'cache-control': 'no-store',
  });
  headers.append('set-cookie', `gh_token=${seal(payload, tokenSecret)}; Path=${COOKIE_PATH}; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`);
  // 清掉旧版 Path=/ 的残留，否则浏览器里会同时存在两条同名 Cookie
  headers.append('set-cookie', 'gh_token=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0');
  headers.append('set-cookie', 'gh_oauth_state=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0');

  return new Response(null, { status: 302, headers });
}

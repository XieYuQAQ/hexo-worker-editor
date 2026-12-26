// GitHub App 授权入口：跳转到 GitHub 授权页，并带一个 state 防 CSRF
// 前端入口：/api/github/auth/start（由 worker/index.js 分发）
import { randomBytes } from 'node:crypto';
import { callbackAddress, editorReturn } from './lib/config.js';

export function handleAuthStart(request, env) {
  const clientId = env.GITHUB_APP_CLIENT_ID;
  const callback = callbackAddress(env);

  if (!clientId || !callback) {
    return new Response(null, {
      status: 302,
      headers: { location: editorReturn(env, 'error', 'app_not_configured'), 'cache-control': 'no-store' },
    });
  }

  const state = randomBytes(16).toString('base64url');
  const authorize =
    'https://github.com/login/oauth/authorize?' +
    new URLSearchParams({
      client_id: clientId,
      redirect_uri: callback,
      state,
    }).toString();

  const headers = new Headers({
    location: authorize,
    'cache-control': 'no-store',
  });
  // 短有效期，只用于这一次回调校验
  headers.append('set-cookie', `gh_oauth_state=${state}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=600`);

  return new Response(null, { status: 302, headers });
}

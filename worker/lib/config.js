// 授权回调地址与回跳地址。
// Worker 没有模块级的 process.env 快照，env 必须在每次请求时传入。
// 独立版编辑器直接挂在站点根路径，默认回跳 '/'（如部署在子路径可改这里或设 GITHUB_AUTH_RETURN）。
const EDITOR_PATH = '';
// 只用来拼 pathname，不会真的发出去
const RETURN_BASE = 'https://editor.invalid';

function isLoopback(hostname) {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
}

function allowedCallbackUrl(value) {
  try {
    const url = new URL(value);
    if (url.username || url.password || url.hash) return null;
    // 生产环境必须是 https；本地 wrangler dev 的 http://localhost 单独放行
    if (url.protocol === 'https:') return url;
    if (url.protocol === 'http:' && isLoopback(url.hostname)) return url;
    return null;
  } catch {
    return null;
  }
}

/** 必须在 GitHub App 的 Callback URL 里登记同一个地址 */
export function callbackAddress(env) {
  const raw = (env.GITHUB_AUTH_CALLBACK || '').trim();
  return allowedCallbackUrl(raw) ? raw : '';
}

export function editorReturn(env, status, reason) {
  const configured = (env.GITHUB_AUTH_RETURN || '').trim();
  const path = /^\/(?!\/)[^\\\x00-\x20\x7f]*$/.test(configured) ? configured : EDITOR_PATH + '/';
  let url = new URL(path, RETURN_BASE);
  if (url.origin !== RETURN_BASE || url.pathname.startsWith('//')) {
    url = new URL(EDITOR_PATH + '/', RETURN_BASE);
  }
  url.searchParams.set('auth', status);
  if (reason) url.searchParams.set('reason', reason);
  else url.searchParams.delete('reason');
  return url.pathname + url.search + url.hash;
}

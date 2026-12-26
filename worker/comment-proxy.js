// Waline 评论服务代理：把 /comment/* 转发到 Waline 后端
// 同时接管根部 /api/comment：Waline 自带页面用 location.origin 拼地址，
// 挂在 /comment/ 子路径下会甩掉前缀打到根 /api/comment，不接管就是静态 404。
// 后端地址通过 WALINE_UPSTREAM 配置（wrangler.jsonc 的 vars 或 .dev.vars / 面板变量）

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'Content-Type, X-Waline-Token, Authorization',
  'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS',
};

// Waline 管理后台（/ui/）把接口前缀写死成 new URL('/api/', location.href)，
// 它自己的 fetch 是 `${serverURL}${'comment'|'user'|'token'}`，挂到 /comment 子路径后
// 会甩掉前缀打到主站根路径。这里只改页面里那一行，让请求走 <mount>/api/，地址栏留在本站。
const ADMIN_API_URL = /(new URL\()(['"])\/api\/\2(, location\.href\))/;

// Waline Worker 首页（/comment/）里写死了 serverURL: location.origin，登录按钮会按它拼
// /ui/login，跳到主站根路径直接 404；「Manage comments」链接也写死 /ui/。
// 这里把 serverURL 改回 <mount>/，并把后台链接指向 <mount>/ui/。
const WORKER_HOME_SERVER_URL = /serverURL\s*:\s*location\.origin\b/u;
const WORKER_HOME_ADMIN_LINK = /(<a\b[^>]*\bhref=)(["'])\/ui\/?\2/gu;

function isAdminPage(relativePath) {
  return relativePath === '/ui' || relativePath.startsWith('/ui/');
}

function isWorkerHome(mount, relativePath) {
  return mount === '/comment' && (relativePath === '' || relativePath === '/');
}

function rewriteWorkerHome(html, mount) {
  return html
    .replace(WORKER_HOME_SERVER_URL, `serverURL: new URL('${mount}/', location.href).href`)
    .replace(WORKER_HOME_ADMIN_LINK, (_match, head, quote) => `${head}${quote}${mount}/ui/${quote}`);
}

/** 上游地址统一出口：必须配置 WALINE_UPSTREAM，去掉尾部斜杠 */
export function upstreamBase(env) {
  return (env.WALINE_UPSTREAM || '').trim().replace(/\/+$/, '');
}

// mount 是本站要剥掉的前缀：/comment/* 传 '/comment'，根部 /api/comment 传 ''
export async function handleCommentProxy(request, env, mount = '/comment') {
  const url = new URL(request.url);
  const upstream = upstreamBase(env);

  // 处理 OPTIONS 预检
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS });
  }

  // 未配置评论上游时明确报错，而不是把请求打到不确定的地址
  if (!/^https?:\/\//i.test(upstream)) {
    return new Response(JSON.stringify({ error: 'WALINE_UPSTREAM 未配置' }), {
      status: 503,
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    });
  }

  const relativePath = url.pathname.slice(mount.length);
  const finalPath = relativePath || '/';
  const targetUrl = upstream + finalPath + url.search;

  // 只从 Cloudflare 入站头取 IP，避免把客户端传入的转发头作为访客 IP。
  const clientIP = request.headers.get('cf-connecting-ip');

  try {
    const forwarded = {
      'content-type': request.headers.get('content-type') || 'application/json',
      'x-waline-token': request.headers.get('x-waline-token') || '',
      'authorization': request.headers.get('authorization') || '',
      'user-agent': request.headers.get('user-agent') || 'Cloudflare-Worker-Proxy',
      'x-forwarded-proto': url.protocol.replace(':', ''),
      'x-forwarded-host': request.headers.get('host') || '',
      'referer': request.headers.get('referer') || '',
      'accept-language': request.headers.get('accept-language') || '',
    };

    if (clientIP) {
      forwarded['cf-connecting-ip'] = clientIP;
      forwarded['x-forwarded-for'] = clientIP;
      forwarded['x-real-ip'] = clientIP;
      forwarded['x-client-ip'] = clientIP;
    }

    const init = { method: request.method, headers: forwarded, redirect: 'manual' };

    if (!['GET', 'HEAD'].includes(request.method) && request.body) {
      init.body = request.body;
    }

    const response = await fetch(targetUrl, init);

    // 不把上游的 set-cookie 透传到本站：
    // Waline 的登录态走 Authorization / X-Waline-Token 请求头，不依赖本站 Cookie；
    // 透传等于允许上游往主站写任意 Cookie（包括伪造 gh_token 把管理员踢下线）。
    const responseHeaders = new Headers(CORS);
    const contentType = response.headers.get('content-type') || 'application/json';
    responseHeaders.set('content-type', contentType);
    responseHeaders.set('cache-control', 'no-store');

    // 管理后台页面只改 serverURL 那一行，其余原样返回；匹配不到就原封不动（行为等同改前）
    if (isAdminPage(relativePath) && contentType.includes('text/html')) {
      const html = await response.text();
      return new Response(
        html.replace(ADMIN_API_URL, (_match, head, quote, tail) =>
          `${head}${quote}${mount}/api/${quote}${tail}`),
        { status: response.status, headers: responseHeaders },
      );
    }

    // Waline Worker 首页：把写死的根路径改回 /comment 子路径，修复登录 404 与后台链接
    if (request.method === 'GET' && isWorkerHome(mount, relativePath) && contentType.includes('text/html')) {
      const html = await response.text();
      return new Response(rewriteWorkerHome(html, mount), { status: response.status, headers: responseHeaders });
    }

    return new Response(response.body, { status: response.status, headers: responseHeaders });
  } catch (error) {
    console.error('Proxy error:', error && error.message);
    return new Response(JSON.stringify({
      error: 'Proxy error',
      message: error.message,
    }), {
      status: 502,
      headers: { 'content-type': 'application/json' },
    });
  }
}

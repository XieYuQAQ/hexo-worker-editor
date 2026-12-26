// Cloudflare Workers 入口：只接管动态路径，其余交给静态资源层。
// 路径分工必须与 wrangler.jsonc 的 run_worker_first 保持一致。
import { handleGithubApi } from './github-api.js';
import { handleAuthStart } from './github-auth-start.js';
import { handleAuthCallback } from './github-auth-callback.js';
import { handleCommentProxy } from './comment-proxy.js';

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);

    // 授权入口必须排在 API 通配之前
    if (pathname === '/api/github/auth/start') return handleAuthStart(request, env);
    if (pathname === '/api/github/auth/callback') return handleAuthCallback(request, env);
    if (pathname === '/api/github' || pathname.startsWith('/api/github/')) return handleGithubApi(request, env);
    if (pathname === '/comment' || pathname.startsWith('/comment/')) return handleCommentProxy(request, env);
    // Waline 自带页面把地址拼成 location.origin + '/api/...'，这里原样转发给上游
    if (pathname === '/api/comment' || pathname.startsWith('/api/comment/')) return handleCommentProxy(request, env, '');

    return env.ASSETS.fetch(request);
  },
};

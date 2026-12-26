# Hexo 在线文章编辑器（Cloudflare Worker 版）

一个可以脱离博客站点单独运行的在线 Markdown 编辑器：浏览器里直接读写 GitHub 仓库中的 Hexo 文章（`source/_posts/*.md`）和图片（`source/images/**`），支持草稿分支、发布合并到 `main`、图片上传、评论管理等。

![编辑器界面](docs/screenshot.png)

项目由两部分组成：

- `public/`：纯静态前端（HTML + CSS + 原生 JS，无需构建）
- `worker/`：Cloudflare Worker，负责 GitHub App 授权、GitHub API 代理与写入白名单校验、Waline 评论代理

## 目录结构

```
hexo-online-editor/
├── public/
│   ├── index.html            # 编辑器页面
│   ├── 404.html
│   ├── _headers              # Cloudflare 静态资源响应头
│   └── assets/
│       ├── editor.css
│       ├── core.js           # 工具函数、Markdown 解析与校验
│       ├── github.js         # GitHub API 封装（走 /api/github/*）
│       ├── app.js            # 编辑器主逻辑
│       └── waline-admin.js   # 评论管理面板
├── worker/
│   ├── index.js              # Worker 入口与路由分发
│   ├── github-auth-start.js  # /api/github/auth/start   跳转 GitHub 授权
│   ├── github-auth-callback.js # /api/github/auth/callback 回调换 token
│   ├── github-api.js         # /api/github/repo/* GitHub API 代理
│   ├── comment-proxy.js      # /comment/* 与 /api/comment/* 评论代理
│   └── lib/
│       ├── config.js         # 回调地址与回跳地址校验
│       └── github-writes.js  # 写入策略：只允许文章与图片
├── wrangler.jsonc
├── package.json
├── .dev.vars.example
└── .gitignore
```

## 快速开始

需要 Node.js 18+（推荐 20+）。

```bash
npm install
cp .dev.vars.example .dev.vars   # Windows 可直接复制文件后重命名
# 编辑 .dev.vars 填入 GitHub App 的 Client ID / Client Secret / TOKEN_SECRET
npm run dev                      # 启动 http://localhost:8787
```

打开 `http://localhost:8787` 即可看到编辑器。首次打开会跳转 GitHub 授权，授权成功后回到编辑器并读取仓库文章。

## 配置说明

### wrangler.jsonc 的 vars

| 变量 | 说明 |
| --- | --- |
| `GITHUB_REPO` | 编辑器操作的仓库，格式 `owner/repo`，需改成你自己的 Hexo 博客仓库 |
| `GITHUB_AUTH_CALLBACK` | GitHub App 的 Callback URL，必须与 GitHub App 后台登记的完全一致，且与访问编辑器的域名同源 |
| `GITHUB_AUTH_RETURN` | 授权完成后的回跳路径，独立部署默认 `/` |
| `WALINE_UPSTREAM` | 可选，Waline 评论服务地址（如 `https://your-waline.example.com`）；不配置则评论相关接口返回 503，其余功能不受影响 |

### 机密变量（不要提交到仓库）

本地开发写在 `.dev.vars`，线上用 `npx wrangler secret put <名称>` 或 Cloudflare 面板配置：

| 变量 | 说明 |
| --- | --- |
| `GITHUB_APP_CLIENT_ID` | GitHub App 的 Client ID |
| `GITHUB_APP_CLIENT_SECRET` | GitHub App 的 Client Secret |
| `GITHUB_TOKEN_SECRET` | 用于 AES-256-GCM 加密 `gh_token` Cookie 的随机长字符串（必填） |

### GitHub App 设置

1. 创建一个 GitHub App（或 OAuth App），开启用户授权（User authorization）。
2. 在 **Callback URL** 中填写 `GITHUB_AUTH_CALLBACK` 的值，例如：
   - 本地：`http://localhost:8787/api/github/auth/callback`
   - 线上：`https://你的域名/api/github/auth/callback`
3. 给该 App 授予仓库 Contents 读写权限（用于读写分支、提交、合并草稿）。
4. 把 Client ID / Client Secret 填入变量，生成一个随机串填入 `GITHUB_TOKEN_SECRET`。

## 功能说明

- **文章列表**：读取 `main` 分支 `source/_posts` 下的 Markdown，支持搜索、排序、按标签筛选。
- **草稿**：点「编辑」基于 `main` 建立 `draft/<名字>` 分支，保存写入草稿分支；「发布」把草稿合并到 `main`。
- **新建 / 删除 / 撤销删除**：新建文章写入草稿分支，删除仅允许删除草稿分支或通过发布流程处理。
- **图片**：上传图片写入 `source/images/`，写入前校验文件头与扩展名一致。
- **评论管理**：配置 `WALINE_UPSTREAM` 后，可在左下角「评论」入口管理 Waline 评论（代理在 `/comment/*` 与 `/api/comment/*`）。
- **权限范围**：Worker 只接受白名单内的 GitHub 端点与 `source/_posts`、`source/images` 下的写入，且禁止强制推送 `main`。

## 部署到 Cloudflare

```bash
npx wrangler secret put GITHUB_APP_CLIENT_ID
npx wrangler secret put GITHUB_APP_CLIENT_SECRET
npx wrangler secret put GITHUB_TOKEN_SECRET
npm run deploy
```

部署前把 `wrangler.jsonc` 里的 `GITHUB_AUTH_CALLBACK` 改成线上域名地址，并在 GitHub App 的 Callback URL 中同步登记。

## 说明

- 编辑器封面/图片预览会优先从 GitHub 读取草稿分支图片；指向站点相对路径的图片是否可预览取决于你的站点是否提供对应静态资源。
- `public/_headers` 设置了 `X-Frame-Options: SAMEORIGIN`，默认不允许被其它域名 iframe 嵌入；需要嵌入时请自行调整。

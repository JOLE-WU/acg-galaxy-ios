# 次元动漫 · ACG Galaxy — 部署与 iOS 侧载指南

## 零、本次实际部署结果（2026-11-29）

| 项目 | 地址 / 值 |
|---|---|
| **在线 App** | `https://af9bd7c7835909822.app.workbuddy.host/?sharecode=M4WE5ADYQJ` |
| **GitHub 仓库** | `https://github.com/JOLE-WU/acg-galaxy-ios`（public） |
| **IPA 产物** | `次元动漫-unsigned.ipa`（未签名，约 848KB） |
| Bundle ID | `com.acggalaxy.anime` |
| Xcode 构建 | `** ARCHIVE SUCCEEDED **`（macos-latest / Xcode 26.6） |

首发版 IPA 采用**远程 URL 壳**（`capacitor.config.json` 的 `server.url` 指向上方在线地址）：App 本体只是 WebView 外壳，全部内容（含 AniList 代理、在线搜片解析后端、视频代理）都从线上加载。

> **重要**：因此内容更新只需重新发布线上版本即可，**无需重新打包 IPA**。只有当线上地址/sharecode 变化、或要改 App 名称/图标/Bundle ID 时才需重新触发构建。
>
> 若线上链接失效，改 `capacitor.config.json` 的 `server.url` 后 `git push` 即会自动重新构建 IPA。

sharecode 是访问凭据，分享链接时须完整保留 `?sharecode=M4WE5ADYQJ`。

## 一、当前状态

✅ **在线网页版已完成**，可直接部署到任意静态托管（Vercel / Netlify / GitHub Pages / 腾讯云 COS 等）。

- 数据源：AniList GraphQL（免费、无需密钥、CORS 友好）
- 播放：官方预告片（YouTube）+ 合法平台跳转 + 自定义播放源（m3u8/mp4）
- PWA：支持"添加到主屏幕"，全屏运行

## 二、在线部署（立即可用）

### 方式 A：Vercel（推荐，最快）
```bash
# 1. 安装 Vercel CLI
npm i -g vercel
# 2. 进入项目目录
cd anime-app
# 3. 部署
vercel --prod
```
按提示登录即可，得到一个 `https://xxx.vercel.app` 的网址。

### 方式 B：GitHub Pages
1. 把 `anime-app` 目录推送到 GitHub 仓库
2. Settings → Pages → Source 选择 `main` 分支根目录
3. 得到 `https://<用户名>.github.io/<仓库名>/`

> ⚠️ 注意：Jikan 已弃用，本项目直连 AniList，任何静态托管都能用。

## 二·五、在线播放源后端（自建解析服务）

网页版已接入 Animeko 聚合订阅源（70+ 源），但**在线看正片需要一个解析后端**。

### 后端组成
```
server/
├── sources.json    # 70 个源配置（来自 MajoSissi/animeko-source）
├── engine.js       # web-selector 解析引擎（搜索/详情/m3u8提取）
├── index.js        # Express 服务 + 视频代理（解决CORS/Referer）
└── package.json
```

### 本地运行
```bash
cd server
npm install
node index.js          # 监听 3001 端口
# 前端 www/js/api.js 里设置 window.__ACG_BACKEND = 'http://你的服务器:3001'
```

### 部署后端到公网（免费方案）
- **Render / Railway / Fly.io**：直接部署 `server/` 目录，Start Command 填 `node index.js`
- **云服务器**：`node index.js` 或用 pm2 守护，Nginx 反代 3001
- 部署后把地址填到 `www/js/api.js` 顶部的 `BACKEND` 常量（留空则前后端同源部署）

> ⚠️ 合规提醒：在线源来自第三方聚合站，版权状态因地而异。请遵守当地法律法规，建议仅个人学习研究使用，支持正版。

### 实测结果
- 63 个在线源 + 7 个 BT 源配置已加载
- 实测「追剧影院」源：搜索 → 详情（2 线路 12 集）→ m3u8 提取 → HLS 播放 **全流程通过**（1080P，流畅播放）
- 部分站点已失效或需特殊解析，属正常现象，切换其他源即可

## 三、iOS 侧载（等 GitHub Token 后执行）

### 前置条件
- 一个 GitHub 账号 + Personal Access Token（需要 `repo` 和 `workflow` 权限）
- 一台 iPhone（无需越狱）
- 一个**免费** Apple ID（用于 AltStore 签名）
- 一台电脑（Windows 或 Mac，用于 AltServer）

### 构建流程（GitHub Actions 自动完成）

我已准备好 `.github/workflows/build-ipa.yml`，它会：

1. 在 GitHub 的 macOS 云主机上 checkout 代码
2. 安装 Capacitor 并生成 iOS 原生项目
3. 用 `xcodebuild` 编译并导出 **unsigned IPA**
4. 把 IPA 作为 Artifact 提供下载

**你提供 Token 后，我会：**
1. 用 Token 创建 GitHub 仓库并推送全部代码
2. 触发 workflow 构建
3. 等待构建完成，下载 IPA 交付给你

### 侧载安装（IPA 到手后）

1. **电脑端**安装 AltServer：https://altstore.io
2. **iPhone** 通过 AltServer 安装 AltStore
3. 用数据线连接 iPhone 和电脑，AltServer 会把 AltStore 装到手机
4. 手机打开 AltStore → "My Apps" → 右上角 `+` → 选择下载的 IPA
5. 输入你的 Apple ID（免费）
6. 等待签名安装完成

> 免费 Apple ID 签名的 App **有效期 7 天**，到期后需在 AltStore 中点击 "Refresh" 续签（保持 AltServer 运行即可自动续签）。

### 替代方案：PWA（无需侧载，零门槛）

如果不想折腾侧载，直接用 iPhone Safari 打开部署好的网址 → 分享按钮 → "添加到主屏幕"，即可得到一个全屏运行的 App 图标，体验接近原生。

## 四、关于播放源的说明

经过实测：
- **Consumet 等公共播放源聚合 API 已全部关停/失效**，无法依赖。
- 因此本项目采用合规且可持续的方案：官方预告片 + 合法平台跳转 + 自定义源。

如需接入自己的播放源：
1. App 内："我的 → 播放源管理" → 添加 m3u8/mp4 直链
2. 或在 `www/js/api.js` 里扩展数据源（需自建后端解析服务，注意版权合规）

> 请遵守当地法律法规，支持正版内容。

## 五、项目结构

```
anime-app/
├── www/                    # 前端网页（Capacitor webDir + 后端静态目录）
│   ├── index.html          # 主页面
│   ├── css/style.css       # 样式（深色主题 + 玻璃拟态）
│   ├── js/
│   │   ├── api.js          # AniList API 封装（走同源 /api/gql 代理）
│   │   ├── store.js        # 本地存储（追番/记录/播放源）
│   │   └── app.js          # 主逻辑
│   ├── hls.js              # HLS 播放器（本地化，无 CDN 依赖）
│   ├── manifest.json       # PWA 配置
│   ├── sw.js               # Service Worker
│   └── icon.svg            # 应用图标
├── package.json            # Capacitor 依赖
├── capacitor.config.json   # Capacitor 配置（webDir: www）
├── server/                 # 在线播放源解析后端（同时 serve www 静态网页）
│   ├── sources.json        # 70 个源配置
│   ├── engine.js           # 解析引擎
│   ├── index.js            # Express 服务 + 网页 + AniList 代理 + 视频代理
│   └── package.json
└── .github/workflows/
    └── build-ipa.yml       # IPA 自动构建工作流
```

> iOS App 内的在线播放需要后端地址：打包前在 `www/js/api.js` 里把 `BACKEND` 设为你的公网后端地址（如 Render 提供的 `https://xxx.onrender.com`），IPA 打包时会自动包含。现在已改为同源代理：前后端同源部署时无需设置，留空即可。

# HuangBox

> 高颜值、插件化可扩展的全栈个人效率工具箱（React + Vite + Tailwind CSS + Express）。  
> 支持纯前端极速运行，同时内置 Node.js 后端服务以支撑跨域请求、图像增强解码及更多服务端工具扩展。

## 已内置工具

1. **超级 JSON 格式化 & 智能修复**
   - 容错引擎自动修复：单引号、未加引号的 Key、`//` / `/* */` / `#` 注释、尾随逗号、Python `True/False/None`、MongoDB `ObjectId`/`ISODate`、`NaN/Infinity`、双重转义 JSON 字符串、截断残缺 JSON、多行 NDJSON、以及带日志前缀的 JSON 片段。
   - 多视图切换：格式化代码（2/4 空格 / Tab / 键名排序 / 压缩）、交互式树形视图（高亮检索 + 一键复制 JSONPath）、路径查询、导出 TypeScript / Python / YAML。
2. **cURL 转 Python & 在线实测**
   - 兼容 Chrome DevTools 复制的 Bash 与 Windows CMD 格式。
   - 一键生成 `requests`、`httpx`、`httpx (async)`、`aiohttp`、`urllib` 代码。
   - 内置后端代理接口（`/api/curl/execute`），支持无跨域一键发送测试请求，并可将 JSON 响应直接发送到 JSON 工具查看。
3. **二维码编码 & 多引擎解码**
   - 生成：支持文本/链接、Wi-Fi 扫码连网模板、自定义前背景色、尺寸、留白、容错率、中心嵌入 Logo，导出 PNG / SVG。
   - 解码：支持拖拽上传、`Ctrl+V` 直接粘贴截图、设备摄像头实时扫码，以及服务端远程图片 URL 抓取 + 多策略灰度对比度增强解码（`/api/qr/decode-url`、`/api/qr/decode-base64`）。

## 快速启动

```bash
# 1. 安装依赖
npm install

# 2. 开发模式（同时启动前端 Vite :5173 与后端 Express :3001）
npm run dev

# 3. 生产构建并单进程启动（默认监听 :3001）
npm run build
npm start
```

## 目录结构与扩展指南

```text
huangbox/
├── server/                 # Node.js + Express 后端服务
│   ├── index.ts            # 服务入口（生产模式自动托管 dist/）
│   └── routes/
│       ├── index.ts        # 后端路由统一挂载点（含 /api/health）
│       ├── curlProxy.ts    # cURL 代理实测接口
│       └── qrRemote.ts     # 二维码远程抓取与增强解码接口
└── src/
    ├── components/         # 通用框架组件（侧边栏、命令面板、JSON 树、首页）
    ├── tools/
    │   ├── registry.ts     # 工具注册表（新增工具只需在这里加一项）
    │   ├── json-formatter/
    │   ├── curl-to-python/
    │   └── qr-codec/
    └── utils/              # 核心解析与转换引擎
```

### 如何新增一个工具？

1. 在 `src/tools/<your-tool>/` 下新建工具组件（接收 `ToolComponentProps`）。
2. 在 `src/tools/registry.ts` 的 `TOOLS_REGISTRY` 中注册元数据，侧边栏、首页卡片、收藏夹与 `Ctrl+K` 搜索会自动接入。
3. 如果新工具需要后端能力，在 `server/routes/` 新增一个路由文件并在 `server/routes/index.ts` 挂载即可。

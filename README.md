# HuangBox

自用全栈效率工具箱，React + Vite + Express，前后端一起跑，顺手把常用的小工具都收在一起。

## 功能列表

### 文本转换
- **JSON 格式化**：支持单引号、注释、尾随逗号、Python 字典、转义字符串等宽松格式；真正语法错误的地方会直接标红并定位，带树形查看、路径查询和 TS / Python / YAML 转换。
- **HTML 渲染**：左边贴源码右边实时渲染预览，支持桌面/平板/手机视口切换和自定义 Base URL。
- **JS 解混淆**：纯前端多轮 AST 解混淆，覆盖字面量、字符串数组、代理对象、常量映射、控制流平坦化与假分支清理；支持指定解码函数依赖切片、高频候选一键解码、超长串折叠、加密线索跳转，以及内置和自定义 AST 插件。

### 网络请求
- **cURL 转 Python**：兼容 Chrome 复制的 Bash 和 Windows CMD 格式，默认生成 `curl_cffi` + `Session` + `loguru`（可切换 `requests` / `print` / 协程），自动按 URL 摘要起方法名，支持一键转入 HTTP 请求。
- **HTTP 请求**：简易版 Postman，走后端代理不跨域，支持 Params / Headers / Body、原位 JSON 格式化与树形查看、HTML 响应直接渲染，切页不会丢数据。
- **HAR 转流程**：拖入 `.har` 文件，左侧按域名/方法/状态码筛选和全文搜索高亮；选中任意接口设为终点，自动倒推前置请求链路并画成横向交互流程图，直接生成可运行的 Python Class（`curl_cffi` + `Session` + `loguru`，支持代码折叠和 `Ctrl + 左键` 变量跳转）。

### 编码解码
- **二维码编解码**：支持文本/网址/Wi-Fi 生成自定义二维码（可加 Logo，导出 PNG/SVG）；解码支持拖拽、`Ctrl + V` 贴截图、摄像头扫码和服务端远程图片增强识别。

### 图片媒体
- **抖音无水印解析**：粘贴抖音分享文案或短链，后端免登录解析无水印视频/图文，支持多清晰度在线播放、直链复制与流式下载。

## 启动

```bash
npm install

# 开发模式（前端 :5173，后端 :3001）
npm run dev

# 生产构建并启动（默认 :3001）
npm run build
npm start
```

## 扩展新工具

- 前端页面放 `src/tools/`，在 `src/tools/registry.ts` 注册即可。
- 需要服务端接口就在 `server/routes/` 加一个路由，在 `server/routes/index.ts` 挂上去。

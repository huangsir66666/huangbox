import { Braces, FileCode, Wand2, Terminal, Send, Workflow, GitBranch, QrCode, Video, KeyRound } from 'lucide-react';
import type { ToolDefinition } from '../types/tool';
import { JsonFormatterTool } from './json-formatter/JsonFormatterTool';
import { TextCodecTool } from './text-codec/TextCodecTool';
import { HtmlPreviewTool } from './html-preview/HtmlPreviewTool';
import { JsDeobfuscatorTool } from './js-deobfuscator/JsDeobfuscatorTool';
import { CurlToPythonTool } from './curl-to-python/CurlToPythonTool';
import { HttpClientTool } from './http-client/HttpClientTool';
import { HarFlowTool } from './har-flow/HarFlowTool';
import { HarFlowDiagramPage } from './har-flow/HarFlowDiagramPage';
import { QrCodecTool } from './qr-codec/QrCodecTool';
import { DouyinDownloaderTool } from './douyin-downloader/DouyinDownloaderTool';

export const TOOLS_REGISTRY: ToolDefinition[] = [
  {
    id: 'json-formatter',
    name: 'JSON 格式化',
    shortName: 'JSON 格式化',
    description: '格式化、错误标红定位、树形查看与转换',
    category: 'text',
    icon: Braces,
    accentFrom: 'from-indigo-500',
    accentTo: 'to-violet-600',
    keywords: ['json', 'format', '格式化', '树形', 'typescript', 'yaml'],
    component: JsonFormatterTool,
  },
  {
    id: 'text-codec',
    name: '文本加解码',
    shortName: '文本加解码',
    description: '输入文本实时生成 Base64 / URL / Unicode / Hex / MD5 / SHA / HMAC，支持双向解码',
    category: 'text',
    icon: KeyRound,
    accentFrom: 'from-teal-500',
    accentTo: 'to-emerald-600',
    keywords: ['base64', 'urlencode', 'md5', 'sha256', 'sha1', 'sha512', 'hmac', 'unicode', 'hex', 'jwt', '加密', '编码', '解码'],
    component: TextCodecTool,
  },
  {
    id: 'html-preview',
    name: 'HTML 渲染',
    shortName: 'HTML 渲染',
    description: '实时渲染 HTML 源码，支持多尺寸视口预览',
    category: 'text',
    icon: FileCode,
    accentFrom: 'from-orange-500',
    accentTo: 'to-rose-500',
    keywords: ['html', 'preview', 'render', '渲染', '网页', '预览'],
    component: HtmlPreviewTool,
  },
  {
    id: 'js-deobfuscator',
    name: 'JS 解混淆',
    shortName: 'JS 解混淆',
    description: '纯前端 AST 通用解混淆，支持 OB/SoJSON 字符串还原、控制流与代理内联',
    category: 'text',
    icon: Wand2,
    accentFrom: 'from-fuchsia-500',
    accentTo: 'to-indigo-600',
    keywords: ['js', 'javascript', 'deobfuscate', 'ast', '解混淆', '反混淆', 'ob', 'sojson', '逆向'],
    component: JsDeobfuscatorTool,
  },
  {
    id: 'curl-to-python',
    name: 'cURL 转 Python',
    shortName: 'cURL 转 Python',
    description: '生成 curl_cffi / requests 同步或协程方法',
    category: 'network',
    icon: Terminal,
    accentFrom: 'from-cyan-500',
    accentTo: 'to-blue-600',
    keywords: ['curl', 'python', 'requests', 'curl_cffi', 'async', '协程'],
    component: CurlToPythonTool,
  },
  {
    id: 'http-client',
    name: 'HTTP 请求',
    shortName: 'HTTP 请求',
    description: '简易接口调试工具，支持 JSON 格式化与 HTML 渲染',
    category: 'network',
    icon: Send,
    accentFrom: 'from-blue-500',
    accentTo: 'to-indigo-600',
    keywords: ['http', 'postman', 'api', 'request', '接口', '调试', '网络请求'],
    hasServerFeature: true,
    component: HttpClientTool,
  },
  {
    id: 'har-flow',
    name: 'HAR 转流程',
    shortName: 'HAR 转流程',
    description: '导入 HAR 筛选请求、逆向参数依赖并生成 Python 类',
    category: 'network',
    icon: Workflow,
    accentFrom: 'from-violet-500',
    accentTo: 'to-indigo-600',
    keywords: ['har', 'flow', '流程', '依赖', '追踪', '抓包', '逆向'],
    component: HarFlowTool,
  },
  {
    id: 'har-flow-diagram',
    name: 'HAR 流程图',
    shortName: '流程图',
    description: '可视化步骤代码流程图与完整 Python Class 代码',
    category: 'network',
    parentId: 'har-flow',
    icon: GitBranch,
    accentFrom: 'from-indigo-500',
    accentTo: 'to-cyan-500',
    keywords: ['har', '流程图', 'class', 'python', '链路'],
    component: HarFlowDiagramPage,
  },
  {
    id: 'qr-codec',
    name: '二维码编解码',
    shortName: '二维码编解码',
    description: '生成定制二维码及图片/截图/扫码识别',
    category: 'codec',
    icon: QrCode,
    accentFrom: 'from-emerald-500',
    accentTo: 'to-teal-600',
    keywords: ['qr', 'qrcode', '二维码', '扫码', '编码', '解码'],
    hasServerFeature: true,
    component: QrCodecTool,
  },
  {
    id: 'douyin-downloader',
    name: '抖音无水印解析',
    shortName: '抖音解析',
    description: '粘贴抖音分享文案解析无水印视频/图文，支持在线播放与多清晰度下载',
    category: 'media',
    icon: Video,
    accentFrom: 'from-rose-500',
    accentTo: 'to-pink-600',
    keywords: ['douyin', '抖音', '无水印', '视频', '图文', '下载', '解析'],
    hasServerFeature: true,
    component: DouyinDownloaderTool,
  },
];

export function getToolById(id: string | null): ToolDefinition | undefined {
  if (!id) return undefined;
  return TOOLS_REGISTRY.find((t) => t.id === id);
}

import { Braces, FileCode, Terminal, Send, Workflow, GitBranch, QrCode } from 'lucide-react';
import type { ToolDefinition } from '../types/tool';
import { JsonFormatterTool } from './json-formatter/JsonFormatterTool';
import { HtmlPreviewTool } from './html-preview/HtmlPreviewTool';
import { CurlToPythonTool } from './curl-to-python/CurlToPythonTool';
import { HttpClientTool } from './http-client/HttpClientTool';
import { HarFlowTool } from './har-flow/HarFlowTool';
import { HarFlowDiagramPage } from './har-flow/HarFlowDiagramPage';
import { QrCodecTool } from './qr-codec/QrCodecTool';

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
];

export function getToolById(id: string | null): ToolDefinition | undefined {
  if (!id) return undefined;
  return TOOLS_REGISTRY.find((t) => t.id === id);
}

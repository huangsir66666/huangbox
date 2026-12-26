import { Braces, Terminal, Send, QrCode } from 'lucide-react';
import type { ToolDefinition } from '../types/tool';
import { JsonFormatterTool } from './json-formatter/JsonFormatterTool';
import { CurlToPythonTool } from './curl-to-python/CurlToPythonTool';
import { HttpClientTool } from './http-client/HttpClientTool';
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
    id: 'curl-to-python',
    name: 'cURL 转 Python',
    shortName: 'cURL 转 Python',
    description: '生成 requests / curl_cffi 同步或协程方法',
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
    description: '简易接口调试工具，支持 Params / Headers / Body',
    category: 'network',
    icon: Send,
    accentFrom: 'from-blue-500',
    accentTo: 'to-indigo-600',
    keywords: ['http', 'postman', 'api', 'request', '接口', '调试', '网络请求'],
    hasServerFeature: true,
    component: HttpClientTool,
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

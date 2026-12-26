import { Braces, Terminal, QrCode } from 'lucide-react';
import type { ToolDefinition } from '../types/tool';
import { JsonFormatterTool } from './json-formatter/JsonFormatterTool';
import { CurlToPythonTool } from './curl-to-python/CurlToPythonTool';
import { QrCodecTool } from './qr-codec/QrCodecTool';

export const TOOLS_REGISTRY: ToolDefinition[] = [
  {
    id: 'json-formatter',
    name: 'JSON 格式化',
    shortName: 'JSON 格式化',
    description: '格式化、错误标红定位、树形查看与转换',
    category: 'dev',
    icon: Braces,
    accentFrom: 'from-indigo-500',
    accentTo: 'to-violet-600',
    keywords: ['json', 'format', 'repair', '格式化', '树形', 'typescript', 'yaml'],
    component: JsonFormatterTool,
  },
  {
    id: 'curl-to-python',
    name: 'cURL 转 Python',
    shortName: 'cURL 转 Python',
    description: '生成 requests / httpx / aiohttp 代码并实测',
    category: 'network',
    icon: Terminal,
    accentFrom: 'from-cyan-500',
    accentTo: 'to-blue-600',
    keywords: ['curl', 'python', 'requests', 'httpx', 'aiohttp', 'http'],
    hasServerFeature: true,
    component: CurlToPythonTool,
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

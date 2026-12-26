import { Braces, Terminal, QrCode } from 'lucide-react';
import type { ToolDefinition } from '../types/tool';
import { JsonFormatterTool } from './json-formatter/JsonFormatterTool';
import { CurlToPythonTool } from './curl-to-python/CurlToPythonTool';
import { QrCodecTool } from './qr-codec/QrCodecTool';

/**
 * HuangBox 工具注册表
 * 新增工具只需在 src/tools/<tool-name>/ 创建组件并在此数组追加一项，
 * 侧边栏、首页卡片、收藏与 Ctrl+K 命令面板将自动同步显示。
 */
export const TOOLS_REGISTRY: ToolDefinition[] = [
  {
    id: 'json-formatter',
    name: '超级 JSON 格式化',
    shortName: 'JSON 格式化',
    description:
      '超强容错修复引擎：自动修复单引号、注释、尾随逗号、Python 字典、双重转义、截断 JSON 与 NDJSON；支持树形查看、路径查询与 TS/Python/YAML 转换。',
    category: 'dev',
    icon: Braces,
    accentFrom: 'from-indigo-500',
    accentTo: 'to-violet-600',
    keywords: ['json', 'format', 'repair', '格式化', '修复', '树形', 'typescript', 'yaml'],
    badge: '超强容错',
    component: JsonFormatterTool,
  },
  {
    id: 'curl-to-python',
    name: 'cURL 转 Python',
    shortName: 'cURL 转 Python',
    description:
      '一键将 Bash / Windows CMD cURL 命令转为 requests、httpx、aiohttp 或 urllib 代码，并内置服务端代理直接实测接口响应。',
    category: 'network',
    icon: Terminal,
    accentFrom: 'from-cyan-500',
    accentTo: 'to-blue-600',
    keywords: ['curl', 'python', 'requests', 'httpx', 'aiohttp', 'http', '接口', '抓包'],
    hasServerFeature: true,
    component: CurlToPythonTool,
  },
  {
    id: 'qr-codec',
    name: '二维码编解码',
    shortName: '二维码编解码',
    description:
      '高自由度生成定制颜色、Logo、Wi-Fi 二维码（PNG/SVG）；解码支持拖拽、Ctrl+V 截图、摄像头扫码及服务端远程图片增强识别。',
    category: 'codec',
    icon: QrCode,
    accentFrom: 'from-emerald-500',
    accentTo: 'to-teal-600',
    keywords: ['qr', 'qrcode', '二维码', '扫码', '编码', '解码', 'wifi'],
    hasServerFeature: true,
    component: QrCodecTool,
  },
];

export function getToolById(id: string | null): ToolDefinition | undefined {
  if (!id) return undefined;
  return TOOLS_REGISTRY.find((t) => t.id === id);
}

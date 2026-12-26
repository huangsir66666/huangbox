import type { ComponentType } from 'react';
import type { LucideIcon } from 'lucide-react';

export type ToolCategory = 'text' | 'network' | 'codec' | 'media' | 'utility';

export interface ToolHandoff {
  content: string;
  source?: string;
  timestamp: number;
}

export interface ToolComponentProps {
  handoff?: ToolHandoff | null;
  onConsumeHandoff?: () => void;
  onNavigateTool: (toolId: string, content?: string) => void;
  onNotify: (message: string, type?: 'success' | 'error' | 'info') => void;
  serverOnline: boolean;
}

export interface ToolDefinition {
  id: string;
  name: string;
  shortName: string;
  description: string;
  category: ToolCategory;
  parentId?: string;
  icon: LucideIcon;
  accentFrom: string;
  accentTo: string;
  keywords: string[];
  hasServerFeature?: boolean;
  badge?: string;
  component: ComponentType<ToolComponentProps>;
}

export const CATEGORY_META: Record<
  ToolCategory,
  { label: string; description: string }
> = {
  text: { label: '文本转换', description: 'JSON 与文本格式处理' },
  network: { label: '网络请求', description: 'cURL 转换与接口调试' },
  codec: { label: '编码解码', description: '二维码与编解码工具' },
  media: { label: '图片媒体', description: '图像处理与多媒体工具' },
  utility: { label: '效率日常', description: '高频效率小工具' },
};

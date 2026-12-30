import { useEffect, useMemo, useRef, useState } from 'react';
import {
  KeyRound,
  Copy,
  Check,
  Trash2,
  ClipboardPaste,
  ArrowLeft,
  Lock,
  Unlock,
  Search,
  X,
} from 'lucide-react';
import type { ToolComponentProps } from '../../types/tool';
import { useLocalStorageState } from '../../hooks/useLocalStorageState';
import { copyTextSafe, readClipboardTextSafe } from '../../utils/clipboard';
import {
  computeAllDecodings,
  computeAllEncodings,
  toUtf8Bytes,
  type CodecResultItem,
} from '../../utils/textCodecEngine';

type CodecMode = 'encode' | 'decode';
type EncodeFilter = 'all' | 'encoding' | 'hash' | 'hmac';

export function TextCodecTool({ handoff, onConsumeHandoff, onNotify }: ToolComponentProps) {
  const [input, setInput] = useLocalStorageState<string>('huangbox:textCodec:input', '');
  const [mode, setMode] = useLocalStorageState<CodecMode>('huangbox:textCodec:mode', 'encode');
  const [uppercaseHash, setUppercaseHash] = useLocalStorageState<boolean>(
    'huangbox:textCodec:uppercaseHash',
    false
  );
  const [hmacKey, setHmacKey] = useLocalStorageState<string>('huangbox:textCodec:hmacKey', '');
  const [filter, setFilter] = useLocalStorageState<EncodeFilter>('huangbox:textCodec:filter', 'all');
  const [searchQuery, setSearchQuery] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showFailedDecodes, setShowFailedDecodes] = useState(false);

  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (handoff?.content) {
      setInput(handoff.content);
      onConsumeHandoff?.();
    }
  }, [handoff, onConsumeHandoff, setInput]);

  const byteCount = useMemo(() => (input ? toUtf8Bytes(input).length : 0), [input]);

  const results = useMemo<CodecResultItem[]>(() => {
    if (!input) return [];
    if (mode === 'encode') {
      return computeAllEncodings(input, { uppercaseHash, hmacKey });
    }
    return computeAllDecodings(input);
  }, [input, mode, uppercaseHash, hmacKey]);

  const filteredResults = useMemo(() => {
    let list = results;
    if (mode === 'encode' && filter !== 'all') {
      list = list.filter((item) => item.category === filter);
    }
    if (mode === 'decode' && !showFailedDecodes) {
      const okOnly = list.filter((item) => item.ok);
      if (okOnly.length > 0) list = okOnly;
    }
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (item) =>
          item.label.toLowerCase().includes(q) ||
          item.id.toLowerCase().includes(q) ||
          (item.ok && item.value.toLowerCase().includes(q))
      );
    }
    return list;
  }, [results, mode, filter, showFailedDecodes, searchQuery]);

  const failedDecodeCount = useMemo(
    () => (mode === 'decode' ? results.filter((r) => !r.ok).length : 0),
    [mode, results]
  );

  const handleCopyItem = async (item: CodecResultItem) => {
    if (!item.ok || !item.value) return;
    const ok = await copyTextSafe(item.value);
    if (ok) {
      setCopiedId(item.id);
      window.setTimeout(() => {
        setCopiedId((curr) => (curr === item.id ? null : curr));
      }, 1200);
      onNotify(`已复制 ${item.label}`, 'success');
    } else {
      onNotify('复制失败', 'error');
    }
  };

  const handleQuickPaste = async () => {
    const res = await readClipboardTextSafe();
    if (!res.ok) {
      inputRef.current?.focus();
      inputRef.current?.select();
      onNotify('请直接按 Ctrl+V 或长按输入框粘贴', 'info');
      return;
    }
    if (!res.text) {
      onNotify('剪贴板为空', 'info');
      return;
    }
    setInput(res.text);
    onNotify('已粘贴剪贴板内容', 'success');
  };

  const handleSendBackToInput = (value: string, label: string) => {
    setInput(value);
    onNotify(`已将 ${label} 结果回填到输入区`, 'info');
  };

  const badgeStyle = (category: CodecResultItem['category']) => {
    switch (category) {
      case 'encoding':
        return 'bg-indigo-500/12 text-indigo-700 dark:text-indigo-300';
      case 'hash':
        return 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300';
      case 'hmac':
        return 'bg-amber-500/12 text-amber-700 dark:text-amber-300';
      case 'decode':
        return 'bg-cyan-500/12 text-cyan-700 dark:text-cyan-300';
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-3.5 p-4 sm:p-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-teal-500 to-emerald-600 text-white shadow-sm">
            <KeyRound className="h-4 w-4" />
          </div>
          <h1 className="text-base font-bold text-slate-900 dark:text-white">文本加解码</h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Encode / Decode Switch */}
          <div className="flex rounded-xl border border-slate-200 bg-slate-100 p-0.5 text-xs dark:border-slate-700 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => setMode('encode')}
              className={`inline-flex items-center gap-1 rounded-lg px-3 py-1 font-semibold transition ${
                mode === 'encode'
                  ? 'bg-white text-indigo-600 shadow-2xs dark:bg-slate-900 dark:text-indigo-300'
                  : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'
              }`}
            >
              <Lock className="h-3.5 w-3.5" />
              编码 / 加密
            </button>
            <button
              type="button"
              onClick={() => setMode('decode')}
              className={`inline-flex items-center gap-1 rounded-lg px-3 py-1 font-semibold transition ${
                mode === 'decode'
                  ? 'bg-white text-teal-600 shadow-2xs dark:bg-slate-900 dark:text-teal-300'
                  : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'
              }`}
            >
              <Unlock className="h-3.5 w-3.5" />
              解码 / 还原
            </button>
          </div>

          {mode === 'encode' && (
            <button
              type="button"
              onClick={() => setUppercaseHash((v) => !v)}
              className={`rounded-lg border px-2.5 py-1 font-mono text-xs font-semibold transition ${
                uppercaseHash
                  ? 'border-indigo-300 bg-indigo-50 text-indigo-700 dark:border-indigo-500/40 dark:bg-indigo-500/15 dark:text-indigo-300'
                  : 'border-slate-200 bg-white text-slate-600 hover:border-indigo-300 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
              }`}
              title="切换 MD5 / SHA / Hex 大小写"
            >
              {uppercaseHash ? 'UPPER' : 'lower'}
            </button>
          )}

          <button
            type="button"
            onClick={() => void handleQuickPaste()}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 transition hover:border-indigo-300 hover:text-indigo-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
          >
            <ClipboardPaste className="h-3.5 w-3.5" />
            粘贴
          </button>

          <button
            type="button"
            disabled={!input && !hmacKey}
            onClick={() => {
              setInput('');
              setHmacKey('');
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-500 transition hover:border-rose-300 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
          >
            <Trash2 className="h-3.5 w-3.5" />
            清空
          </button>
        </div>
      </div>

      {/* Main Split: Left Input | Right Auto Results */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left Input Panel */}
        <div className="flex min-h-[260px] flex-col overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900/90 lg:col-span-5">
          <div className="flex items-center justify-between border-b border-slate-100 px-3.5 py-2 text-xs dark:border-slate-800">
            <span className="font-semibold text-slate-700 dark:text-slate-200">
              {mode === 'encode' ? '输入原文' : '输入密文 / 编码文本'}
            </span>
            <span className="font-mono text-[11px] text-slate-400">
              {input.length} 字符 · {byteCount} B
            </span>
          </div>

          <textarea
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            spellCheck={false}
            placeholder={
              mode === 'encode'
                ? '在此输入任意文本，右侧自动实时生成 Base64 / URL / Unicode / Hex / MD5 / SHA 等结果...'
                : '在此粘贴 Base64 / URL 编码 / Unicode / Hex / HTML 实体 / JWT / 时间戳，右侧自动解码...'
            }
            className="code-scrollbar font-mono min-h-[180px] flex-1 resize-none bg-transparent p-3.5 text-[13px] leading-6 text-slate-800 outline-none placeholder:text-slate-400 dark:text-slate-100 dark:placeholder:text-slate-600"
          />

          {/* Optional HMAC Key bar in encode mode */}
          {mode === 'encode' && (
            <div className="flex items-center gap-2 border-t border-slate-100 bg-slate-50/70 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-950/40">
              <span className="shrink-0 text-xs font-medium text-slate-500 dark:text-slate-400">
                HMAC 密钥
              </span>
              <input
                value={hmacKey}
                onChange={(e) => setHmacKey(e.target.value)}
                placeholder="可选，填写后自动生成 HMAC-MD5 / SHA1 / SHA256 / SHA512"
                className="font-mono min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs outline-none focus:border-indigo-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
              {hmacKey && (
                <button
                  type="button"
                  onClick={() => setHmacKey('')}
                  className="rounded p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          )}
        </div>

        {/* Right Output Panel */}
        <div className="flex min-h-[300px] flex-col overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900/90 lg:col-span-7">
          {/* Output Filter & Search Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-3.5 py-2 dark:border-slate-800">
            {mode === 'encode' ? (
              <div className="flex items-center gap-1">
                {(
                  [
                    { id: 'all', label: '全部' },
                    { id: 'encoding', label: '编码' },
                    { id: 'hash', label: '哈希' },
                    ...(hmacKey ? [{ id: 'hmac' as const, label: 'HMAC' }] : []),
                  ] as Array<{ id: EncodeFilter; label: string }>
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setFilter(tab.id)}
                    className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                      filter === tab.id
                        ? 'bg-indigo-600 text-white'
                        : 'text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            ) : (
              <div className="flex items-center gap-2 text-xs">
                <span className="font-semibold text-slate-700 dark:text-slate-200">自动解码结果</span>
                {failedDecodeCount > 0 && (
                  <label className="flex cursor-pointer items-center gap-1 text-[11px] text-slate-400">
                    <input
                      type="checkbox"
                      checked={showFailedDecodes}
                      onChange={(e) => setShowFailedDecodes(e.target.checked)}
                      className="rounded border-slate-300 accent-indigo-600"
                    />
                    显示未命中 ({failedDecodeCount})
                  </label>
                )}
              </div>
            )}

            <div className="relative flex items-center">
              <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-400" />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="筛选算法..."
                className="w-36 rounded-lg border border-slate-200 bg-slate-50 py-1 pr-6 pl-7 text-xs outline-none focus:border-indigo-400 dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-1.5 text-slate-400 hover:text-slate-600"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          </div>

          {/* Result Cards List */}
          <div className="code-scrollbar min-h-0 flex-1 overflow-y-auto p-3.5">
            {!input ? (
              <div className="flex h-full flex-col items-center justify-center gap-2 text-xs text-slate-400">
                <KeyRound className="h-7 w-7 opacity-30" />
                <span>在左侧输入文本后自动实时生成</span>
              </div>
            ) : filteredResults.length === 0 ? (
              <div className="flex h-full items-center justify-center text-xs text-slate-400">
                无匹配结果
              </div>
            ) : (
              <div className="space-y-2.5">
                {filteredResults.map((item) => (
                  <div
                    key={item.id}
                    className={`rounded-xl border p-3 transition ${
                      item.ok
                        ? 'border-slate-200/80 bg-slate-50/60 hover:border-indigo-300/80 dark:border-slate-800 dark:bg-slate-950/40 dark:hover:border-indigo-500/40'
                        : 'border-slate-200/50 bg-slate-50/30 opacity-60 dark:border-slate-800/60 dark:bg-slate-950/20'
                    }`}
                  >
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                          {item.label}
                        </span>
                        {item.badge && (
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${badgeStyle(item.category)}`}
                          >
                            {item.badge}
                          </span>
                        )}
                      </div>

                      {item.ok && (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleSendBackToInput(item.value, item.label)}
                            title="回填到左侧输入框（便于链式编解码）"
                            className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-medium text-slate-500 transition hover:bg-white hover:text-indigo-600 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-indigo-300"
                          >
                            <ArrowLeft className="h-3 w-3" />
                            回填
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleCopyItem(item)}
                            className="inline-flex items-center gap-1 rounded-lg bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700 shadow-2xs ring-1 ring-slate-200/80 transition hover:text-indigo-600 dark:bg-slate-800 dark:text-slate-200 dark:ring-slate-700 dark:hover:text-indigo-300"
                          >
                            {copiedId === item.id ? (
                              <>
                                <Check className="h-3 w-3 text-emerald-500" />
                                已复制
                              </>
                            ) : (
                              <>
                                <Copy className="h-3 w-3" />
                                复制
                              </>
                            )}
                          </button>
                        </div>
                      )}
                    </div>

                    {item.ok ? (
                      <pre className="code-scrollbar max-h-40 overflow-auto whitespace-pre-wrap break-all font-mono text-xs leading-5 text-slate-700 select-text dark:text-slate-200">
                        {item.value}
                      </pre>
                    ) : (
                      <div className="text-[11px] text-slate-400">{item.error}</div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

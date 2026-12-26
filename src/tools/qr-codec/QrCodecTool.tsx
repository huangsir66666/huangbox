import { useCallback, useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import jsQR from 'jsqr';
import {
  QrCode,
  Download,
  Copy,
  Upload,
  Camera,
  CameraOff,
  Link2,
  Wifi,
  FileText,
  Image as ImageIcon,
  ExternalLink,
  Braces,
  Sparkles,
  Loader2,
  Trash2,
} from 'lucide-react';
import type { ToolComponentProps } from '../../types/tool';
import { useLocalStorageState } from '../../hooks/useLocalStorageState';

type QrMode = 'encode' | 'decode';
type ContentPreset = 'text' | 'wifi';
type EccLevel = 'L' | 'M' | 'Q' | 'H';

interface DecodeRecord {
  id: number;
  text: string;
  source: string;
  time: string;
}

export function QrCodecTool({
  onNavigateTool,
  onNotify,
  serverOnline,
}: ToolComponentProps) {
  const [mode, setMode] = useLocalStorageState<QrMode>('huangbox:qr:mode', 'encode');

  // Encode state
  const [preset, setPreset] = useLocalStorageState<ContentPreset>('huangbox:qr:preset', 'text');
  const [text, setText] = useLocalStorageState<string>('huangbox:qr:text', '');
  const [wifiSsid, setWifiSsid] = useLocalStorageState<string>('huangbox:qr:wifiSsid', '');
  const [wifiPass, setWifiPass] = useLocalStorageState<string>('huangbox:qr:wifiPass', '');
  const [wifiEnc, setWifiEnc] = useLocalStorageState<'WPA' | 'WEP' | 'nopass'>('huangbox:qr:wifiEnc', 'WPA');
  const [size, setSize] = useLocalStorageState<number>('huangbox:qr:size', 320);
  const [margin, setMargin] = useLocalStorageState<number>('huangbox:qr:margin', 2);
  const [ecc, setEcc] = useLocalStorageState<EccLevel>('huangbox:qr:ecc', 'M');
  const [fgColor, setFgColor] = useLocalStorageState<string>('huangbox:qr:fgColor', '#0f172a');
  const [bgColor, setBgColor] = useLocalStorageState<string>('huangbox:qr:bgColor', '#ffffff');
  const [logoDataUrl, setLogoDataUrl] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  // Decode state
  const [decodedText, setDecodedText] = useState('');
  const [decodeMeta, setDecodeMeta] = useState('');
  const [previewImg, setPreviewImg] = useState<string | null>(null);
  const [remoteUrl, setRemoteUrl] = useState('');
  const [decoding, setDecoding] = useState(false);
  const [history, setHistory] = useLocalStorageState<DecodeRecord[]>('huangbox:qr:history', []);
  const [cameraActive, setCameraActive] = useState(false);

  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const logoInputRef = useRef<HTMLInputElement>(null);

  const effectivePayload =
    preset === 'wifi'
      ? `WIFI:T:${wifiEnc};S:${wifiSsid};P:${wifiPass};;`
      : text;

  // Render QR code to canvas
  useEffect(() => {
    if (mode !== 'encode') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const content = effectivePayload.trim();
    if (!content) {
      const ctx = canvas.getContext('2d');
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }

    const effectiveEcc: EccLevel = logoDataUrl ? 'H' : ecc;

    QRCode.toCanvas(
      canvas,
      content,
      {
        width: size,
        margin,
        errorCorrectionLevel: effectiveEcc,
        color: { dark: fgColor, light: bgColor },
      },
      (err) => {
        if (err || !logoDataUrl) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        const img = new Image();
        img.onload = () => {
          const logoSize = Math.round(size * 0.22);
          const x = Math.round((size - logoSize) / 2);
          const y = Math.round((size - logoSize) / 2);
          const pad = 6;
          ctx.fillStyle = bgColor;
          ctx.beginPath();
          ctx.roundRect(x - pad, y - pad, logoSize + pad * 2, logoSize + pad * 2, 10);
          ctx.fill();
          ctx.drawImage(img, x, y, logoSize, logoSize);
        };
        img.src = logoDataUrl;
      }
    );
  }, [mode, effectivePayload, size, margin, ecc, fgColor, bgColor, logoDataUrl]);

  const recordDecode = useCallback(
    (result: string, source: string) => {
      setDecodedText(result);
      setDecodeMeta(source);
      setHistory((prev) => [
        {
          id: Date.now(),
          text: result,
          source,
          time: new Date().toLocaleTimeString(),
        },
        ...prev.slice(0, 9),
      ]);
      onNotify('二维码识别成功', 'success');
    },
    [onNotify]
  );

  // Decode local image dataUrl (client jsQR + optional server enhanced fallback)
  const decodeDataUrl = useCallback(
    async (dataUrl: string, label: string) => {
      setPreviewImg(dataUrl);
      setDecoding(true);
      try {
        const clientResult = await new Promise<string | null>((resolve) => {
          const img = new Image();
          img.onload = () => {
            const canvas = document.createElement('canvas');
            canvas.width = img.width;
            canvas.height = img.height;
            const ctx = canvas.getContext('2d');
            if (!ctx) return resolve(null);
            ctx.drawImage(img, 0, 0);
            const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const code = jsQR(imgData.data, imgData.width, imgData.height, {
              inversionAttempts: 'attemptBoth',
            });
            resolve(code?.data ?? null);
          };
          img.onerror = () => resolve(null);
          img.src = dataUrl;
        });

        if (clientResult) {
          recordDecode(clientResult, `${label} · 浏览器极速引擎`);
          return;
        }

        // Fallback to server multi-pass Jimp contrast/scale enhancer
        if (serverOnline) {
          const resp = await fetch('/api/qr/decode-base64', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ dataUrl }),
          });
          const json = (await resp.json()) as { ok: boolean; data?: string; strategy?: string; error?: string };
          if (json.ok && json.data) {
            recordDecode(json.data, `${label} · 服务端增强 (${json.strategy})`);
            return;
          }
        }

        setDecodedText('');
        setDecodeMeta('');
        onNotify('未在图片中检测到二维码，可尝试裁剪放大后重试', 'error');
      } finally {
        setDecoding(false);
      }
    },
    [recordDecode, serverOnline, onNotify]
  );

  const handleFile = useCallback(
    (file: File, label = '本地图片') => {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          void decodeDataUrl(reader.result, label);
        }
      };
      reader.readAsDataURL(file);
    },
    [decodeDataUrl]
  );

  // Global paste listener when in decode mode
  useEffect(() => {
    if (mode !== 'decode') return;
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            handleFile(file, '剪贴板截图');
            break;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [mode, handleFile]);

  // Camera cleanup
  const stopCamera = useCallback(() => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setCameraActive(false);
  }, []);

  useEffect(() => () => stopCamera(), [stopCamera]);

  const startCamera = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
      });
      streamRef.current = stream;
      setCameraActive(true);
      setTimeout(() => {
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        void video.play();

        const scanCanvas = document.createElement('canvas');
        const scan = () => {
          if (!videoRef.current || !streamRef.current) return;
          if (video.readyState === video.HAVE_ENOUGH_DATA) {
            scanCanvas.width = video.videoWidth;
            scanCanvas.height = video.videoHeight;
            const ctx = scanCanvas.getContext('2d');
            if (ctx) {
              ctx.drawImage(video, 0, 0, scanCanvas.width, scanCanvas.height);
              const imgData = ctx.getImageData(0, 0, scanCanvas.width, scanCanvas.height);
              const hit = jsQR(imgData.data, imgData.width, imgData.height);
              if (hit?.data) {
                recordDecode(hit.data, '摄像头实时扫码');
                stopCamera();
                return;
              }
            }
          }
          rafRef.current = requestAnimationFrame(scan);
        };
        rafRef.current = requestAnimationFrame(scan);
      }, 60);
    } catch {
      onNotify('无法打开摄像头，请检查浏览器权限', 'error');
    }
  };

  const handleDecodeRemoteUrl = async () => {
    if (!remoteUrl.trim()) return;
    if (!serverOnline) {
      onNotify('远程图片解码需要后端服务在线', 'error');
      return;
    }
    setDecoding(true);
    setPreviewImg(remoteUrl.trim());
    try {
      const resp = await fetch('/api/qr/decode-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageUrl: remoteUrl.trim() }),
      });
      const json = (await resp.json()) as { ok: boolean; data?: string; strategy?: string; error?: string };
      if (json.ok && json.data) {
        recordDecode(json.data, `远程图片 · 服务端 (${json.strategy})`);
      } else {
        onNotify(json.error || '未能识别远程图片中的二维码', 'error');
      }
    } catch {
      onNotify('调用后端解码接口失败', 'error');
    } finally {
      setDecoding(false);
    }
  };

  const handleDownloadPng = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png');
    a.download = 'huangbox-qrcode.png';
    a.click();
    onNotify('已下载 PNG 二维码', 'success');
  };

  const handleDownloadSvg = async () => {
    if (!effectivePayload.trim()) return;
    try {
      const svg = await QRCode.toString(effectivePayload, {
        type: 'svg',
        margin,
        errorCorrectionLevel: ecc,
        color: { dark: fgColor, light: bgColor },
      });
      const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'huangbox-qrcode.svg';
      a.click();
      URL.revokeObjectURL(url);
      onNotify('已下载 SVG 矢量二维码', 'success');
    } catch {
      onNotify('生成 SVG 失败', 'error');
    }
  };

  const handleCopyCanvasImage = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.toBlob(async (blob) => {
      if (!blob) return;
      try {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        onNotify('二维码图片已复制到剪贴板', 'success');
      } catch {
        onNotify('当前浏览器限制图片复制，请直接下载 PNG', 'info');
      }
    });
  };

  const isDecodedUrl = /^https?:\/\//i.test(decodedText.trim());
  const looksDecodedJson = (() => {
    const t = decodedText.trim();
    return (t.startsWith('{') && t.endsWith('}')) || (t.startsWith('[') && t.endsWith(']'));
  })();

  return (
    <div className="flex h-full flex-col gap-4 p-5">
      {/* Header & Mode Switch */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-500 to-teal-600 text-white shadow-sm">
            <QrCode className="h-4 w-4" />
          </div>
          <h1 className="text-base font-bold text-slate-900 dark:text-white">二维码编解码</h1>
        </div>

        <div className="flex rounded-xl border border-slate-200 bg-slate-100 p-1 dark:border-slate-700 dark:bg-slate-800">
          <button
            type="button"
            onClick={() => {
              stopCamera();
              setMode('encode');
            }}
            className={`rounded-lg px-4 py-1.5 text-xs font-semibold transition ${
              mode === 'encode'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-white'
                : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'
            }`}
          >
            生成二维码
          </button>
          <button
            type="button"
            onClick={() => setMode('decode')}
            className={`rounded-lg px-4 py-1.5 text-xs font-semibold transition ${
              mode === 'decode'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-white'
                : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'
            }`}
          >
            识别 / 解码
          </button>
        </div>
      </div>

      {mode === 'encode' ? (
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Left Config */}
          <div className="flex flex-col gap-4 rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs lg:col-span-7 dark:border-slate-800 dark:bg-slate-900/90">
            {/* Template Tabs */}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPreset('text')}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                  preset === 'text'
                    ? 'bg-indigo-600 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                }`}
              >
                <FileText className="h-3.5 w-3.5" />
                文本 / 链接
              </button>
              <button
                type="button"
                onClick={() => setPreset('wifi')}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                  preset === 'wifi'
                    ? 'bg-indigo-600 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                }`}
              >
                <Wifi className="h-3.5 w-3.5" />
                Wi-Fi 一键扫码连网
              </button>
            </div>

            {preset === 'text' ? (
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                  编码内容
                </label>
                <textarea
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  rows={5}
                  placeholder="输入任意文字、URL、JSON 或名片文本..."
                  className="font-mono w-full resize-none rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-sm outline-none focus:border-indigo-400 focus:bg-white dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100"
                />
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-500">Wi-Fi 名称 (SSID)</label>
                  <input
                    value={wifiSsid}
                    onChange={(e) => setWifiSsid(e.target.value)}
                    placeholder="例如 HuangBox_5G"
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none focus:border-indigo-400 dark:border-slate-700 dark:bg-slate-950/60"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-500">密码</label>
                  <input
                    value={wifiPass}
                    onChange={(e) => setWifiPass(e.target.value)}
                    placeholder="Wi-Fi 密码"
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none focus:border-indigo-400 dark:border-slate-700 dark:bg-slate-950/60"
                  />
                </div>
                <div className="space-y-1 sm:col-span-2">
                  <label className="text-xs font-medium text-slate-500">加密方式</label>
                  <select
                    value={wifiEnc}
                    onChange={(e) => setWifiEnc(e.target.value as 'WPA' | 'WEP' | 'nopass')}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none dark:border-slate-700 dark:bg-slate-950/60"
                  >
                    <option value="WPA">WPA / WPA2 / WPA3</option>
                    <option value="WEP">WEP</option>
                    <option value="nopass">无密码开放网络</option>
                  </select>
                </div>
              </div>
            )}

            {/* Styling controls */}
            <div className="grid gap-4 border-t border-slate-100 pt-4 sm:grid-cols-2 dark:border-slate-800">
              <div className="space-y-1.5">
                <div className="flex justify-between text-xs font-medium text-slate-600 dark:text-slate-300">
                  <span>尺寸大小</span>
                  <span className="font-mono text-indigo-600 dark:text-indigo-400">{size} px</span>
                </div>
                <input
                  type="range"
                  min={180}
                  max={480}
                  step={20}
                  value={size}
                  onChange={(e) => setSize(Number(e.target.value))}
                  className="w-full accent-indigo-600"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex justify-between text-xs font-medium text-slate-600 dark:text-slate-300">
                  <span>留白边距</span>
                  <span className="font-mono text-indigo-600 dark:text-indigo-400">{margin}</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={6}
                  value={margin}
                  onChange={(e) => setMargin(Number(e.target.value))}
                  className="w-full accent-indigo-600"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  容错级别（含 Logo 时自动升至 H）
                </label>
                <div className="grid grid-cols-4 gap-1.5">
                  {(['L', 'M', 'Q', 'H'] as EccLevel[]).map((lvl) => (
                    <button
                      key={lvl}
                      type="button"
                      onClick={() => setEcc(lvl)}
                      className={`rounded-lg py-1.5 text-xs font-semibold transition ${
                        (logoDataUrl ? 'H' : ecc) === lvl
                          ? 'bg-indigo-600 text-white'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      {lvl}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-600 dark:text-slate-300">前景色</label>
                  <div className="flex items-center gap-2 rounded-xl border border-slate-200 px-2.5 py-1.5 dark:border-slate-700">
                    <input
                      type="color"
                      value={fgColor}
                      onChange={(e) => setFgColor(e.target.value)}
                      className="h-6 w-6 cursor-pointer rounded border-0 bg-transparent"
                    />
                    <span className="font-mono text-xs">{fgColor}</span>
                  </div>
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-600 dark:text-slate-300">背景色</label>
                  <div className="flex items-center gap-2 rounded-xl border border-slate-200 px-2.5 py-1.5 dark:border-slate-700">
                    <input
                      type="color"
                      value={bgColor}
                      onChange={(e) => setBgColor(e.target.value)}
                      className="h-6 w-6 cursor-pointer rounded border-0 bg-transparent"
                    />
                    <span className="font-mono text-xs">{bgColor}</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Center Logo */}
            <div className="flex items-center justify-between rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-4 py-3 dark:border-slate-700 dark:bg-slate-800/40">
              <div className="flex items-center gap-2.5">
                <ImageIcon className="h-4 w-4 text-slate-400" />
                <div>
                  <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    中心嵌入式 Logo（可选）
                  </p>
                  <p className="text-[11px] text-slate-400">上传小图标自动居中叠加</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <input
                  ref={logoInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    const reader = new FileReader();
                    reader.onload = () => typeof reader.result === 'string' && setLogoDataUrl(reader.result);
                    reader.readAsDataURL(f);
                  }}
                />
                {logoDataUrl && (
                  <button
                    type="button"
                    onClick={() => setLogoDataUrl(null)}
                    className="rounded-lg px-2 py-1 text-xs text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/10"
                  >
                    移除
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => logoInputRef.current?.click()}
                  className="rounded-lg bg-white px-3 py-1.5 text-xs font-medium text-slate-700 shadow-2xs ring-1 ring-slate-200 hover:bg-slate-50 dark:bg-slate-800 dark:text-slate-200 dark:ring-slate-700"
                >
                  {logoDataUrl ? '更换 Logo' : '选择图片'}
                </button>
              </div>
            </div>
          </div>

          {/* Right Preview */}
          <div className="flex flex-col items-center justify-center gap-5 rounded-2xl border border-slate-200/90 bg-white p-6 shadow-xs lg:col-span-5 dark:border-slate-800 dark:bg-slate-900/90">
            <div className="relative flex min-h-[240px] min-w-[240px] items-center justify-center rounded-2xl border border-slate-200/80 bg-slate-50 p-4 shadow-inner dark:border-slate-700 dark:bg-slate-950/60">
              <canvas
                ref={canvasRef}
                className={`max-w-full rounded-xl ${effectivePayload.trim() ? '' : 'hidden'}`}
              />
              {!effectivePayload.trim() && (
                <div className="flex flex-col items-center gap-2 text-slate-400">
                  <QrCode className="h-10 w-10 opacity-30" />
                  <span className="text-xs">输入内容后自动生成二维码</span>
                </div>
              )}
            </div>

            <div className="flex flex-wrap justify-center gap-2">
              <button
                type="button"
                disabled={!effectivePayload.trim()}
                onClick={handleDownloadPng}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-40"
              >
                <Download className="h-3.5 w-3.5" />
                下载 PNG
              </button>
              <button
                type="button"
                disabled={!effectivePayload.trim()}
                onClick={handleDownloadSvg}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition hover:border-indigo-300 hover:text-indigo-600 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <Download className="h-3.5 w-3.5" />
                下载 SVG
              </button>
              <button
                type="button"
                disabled={!effectivePayload.trim()}
                onClick={handleCopyCanvasImage}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition hover:border-indigo-300 hover:text-indigo-600 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <Copy className="h-3.5 w-3.5" />
                复制图片
              </button>
            </div>
          </div>
        </div>
      ) : (
        /* DECODE MODE */
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Left: Dropzone + URL + Camera */}
          <div className="flex flex-col gap-4 lg:col-span-6">
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const file = e.dataTransfer.files?.[0];
                if (file) handleFile(file, '拖拽图片');
              }}
              onClick={() => !cameraActive && fileInputRef.current?.click()}
              className="relative flex min-h-[260px] flex-1 cursor-pointer flex-col items-center justify-center overflow-hidden rounded-2xl border-2 border-dashed border-slate-300 bg-white p-6 text-center transition hover:border-emerald-400 hover:bg-emerald-50/30 dark:border-slate-700 dark:bg-slate-900/90 dark:hover:border-emerald-500/60"
            >
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleFile(file, '上传图片');
                }}
              />

              {cameraActive ? (
                <div className="flex w-full flex-col items-center gap-3" onClick={(e) => e.stopPropagation()}>
                  <video
                    ref={videoRef}
                    className="max-h-64 w-full rounded-xl bg-black object-contain"
                    muted
                    playsInline
                  />
                  <button
                    type="button"
                    onClick={stopCamera}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700"
                  >
                    <CameraOff className="h-4 w-4" />
                    停止摄像头扫描
                  </button>
                </div>
              ) : previewImg ? (
                <div className="flex flex-col items-center gap-3">
                  <img
                    src={previewImg}
                    alt="QR preview"
                    className="max-h-52 rounded-xl border border-slate-200 object-contain shadow-xs dark:border-slate-700"
                  />
                  <p className="text-xs text-slate-400">
                    点击重新选择图片，或直接 <kbd className="rounded bg-slate-100 px-1.5 py-0.5 font-mono dark:bg-slate-800">Ctrl+V</kbd> 粘贴新截图
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400">
                    <Upload className="h-7 w-7" />
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                      拖拽二维码图片到这里，或点击上传
                    </p>
                    <p className="mt-1 text-xs text-slate-400">
                      直接按 <kbd className="rounded bg-slate-100 px-1.5 py-0.5 font-mono font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">Ctrl + V</kbd> 即可识别剪贴板里的截图！
                    </p>
                  </div>
                </div>
              )}

              {decoding && (
                <div className="absolute inset-0 flex items-center justify-center bg-white/80 backdrop-blur-xs dark:bg-slate-900/80">
                  <div className="flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    正在多引擎识别...
                  </div>
                </div>
              )}
            </div>

            {/* Remote URL & Camera bar */}
            <div className="flex flex-col gap-2.5 rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900/90">
              <div className="flex items-center gap-2">
                <Link2 className="h-4 w-4 shrink-0 text-slate-400" />
                <input
                  value={remoteUrl}
                  onChange={(e) => setRemoteUrl(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && void handleDecodeRemoteUrl()}
                  placeholder="粘贴网络图片 URL（通过服务端无跨域抓取并解码）"
                  className="flex-1 bg-transparent text-xs outline-none placeholder:text-slate-400"
                />
                <button
                  type="button"
                  disabled={decoding || !remoteUrl.trim()}
                  onClick={handleDecodeRemoteUrl}
                  className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-40"
                >
                  服务端解码
                </button>
              </div>
              <div className="flex items-center justify-between border-t border-slate-100 pt-2.5 dark:border-slate-800">
                <span className="text-[11px] text-slate-400">或直接使用设备摄像头实时扫码</span>
                <button
                  type="button"
                  onClick={cameraActive ? stopCamera : startCamera}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-emerald-400 hover:text-emerald-600 dark:border-slate-700 dark:text-slate-200"
                >
                  {cameraActive ? <CameraOff className="h-3.5 w-3.5" /> : <Camera className="h-3.5 w-3.5" />}
                  {cameraActive ? '关闭摄像头' : '打开摄像头扫码'}
                </button>
              </div>
            </div>
          </div>

          {/* Right: Decoded Output & History */}
          <div className="flex flex-col gap-4 lg:col-span-6">
            <div className="flex flex-1 flex-col rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900/90">
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-emerald-500" />
                  <span className="text-sm font-bold text-slate-800 dark:text-slate-100">解码结果</span>
                  {decodeMeta && (
                    <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                      {decodeMeta}
                    </span>
                  )}
                </div>

                {decodedText && (
                  <div className="flex items-center gap-1.5">
                    {isDecodedUrl && (
                      <a
                        href={decodedText.trim()}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg bg-cyan-50 px-2.5 py-1 text-xs font-semibold text-cyan-700 hover:bg-cyan-100 dark:bg-cyan-500/15 dark:text-cyan-300"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        打开链接
                      </a>
                    )}
                    {looksDecodedJson && (
                      <button
                        type="button"
                        onClick={() => onNavigateTool('json-formatter', decodedText)}
                        className="inline-flex items-center gap-1 rounded-lg bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 dark:bg-indigo-500/15 dark:text-indigo-300"
                      >
                        <Braces className="h-3.5 w-3.5" />
                        JSON 格式化
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={async () => {
                        await navigator.clipboard.writeText(decodedText);
                        onNotify('解码内容已复制', 'success');
                      }}
                      className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-indigo-600 hover:text-white dark:bg-slate-800 dark:text-slate-200"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      复制
                    </button>
                  </div>
                )}
              </div>

              <div className="font-mono flex-1 overflow-auto rounded-xl border border-slate-100 bg-slate-50/70 p-4 text-sm break-all text-slate-800 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-100">
                {decodedText || (
                  <span className="font-sans text-xs text-slate-400">
                    识别成功后，内容将展示在这里（自动识别网址、JSON 等结构化内容）
                  </span>
                )}
              </div>
            </div>

            {history.length > 0 && (
              <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900/90">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                    最近识别记录 ({history.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => setHistory([])}
                    className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-rose-500"
                  >
                    <Trash2 className="h-3 w-3" />
                    清空
                  </button>
                </div>
                <div className="max-h-36 space-y-1.5 overflow-y-auto">
                  {history.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setDecodedText(item.text);
                        setDecodeMeta(item.source);
                      }}
                      className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <span className="font-mono truncate text-slate-700 dark:text-slate-200">
                        {item.text}
                      </span>
                      <span className="shrink-0 text-[11px] text-slate-400">{item.time}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

import { Router } from 'express';
import { Jimp } from 'jimp';
import jsQRModule, { type QRCode } from 'jsqr';

type JsQRFn = (
  data: Uint8ClampedArray,
  width: number,
  height: number,
  options?: { inversionAttempts?: 'dontInvert' | 'onlyInvert' | 'attemptBoth' | 'invertFirst' }
) => QRCode | null;

const decodeQr: JsQRFn =
  typeof jsQRModule === 'function'
    ? (jsQRModule as unknown as JsQRFn)
    : (jsQRModule as unknown as { default: JsQRFn }).default;

export const qrRemoteRouter = Router();

interface BitmapHolder {
  bitmap: {
    data: Buffer | Uint8Array;
    width: number;
    height: number;
  };
}

async function decodeBufferWithMultiPass(buffer: Buffer): Promise<{
  data: string;
  width: number;
  height: number;
  strategy: string;
} | null> {
  const image = await Jimp.fromBuffer(buffer);
  const origWidth = image.width;
  const origHeight = image.height;

  const tryImage = (img: BitmapHolder, strategy: string) => {
    const { data, width, height } = img.bitmap;
    const result = decodeQr(new Uint8ClampedArray(data), width, height, {
      inversionAttempts: 'attemptBoth',
    });
    if (result?.data) {
      return { data: result.data, width: origWidth, height: origHeight, strategy };
    }
    return null;
  };

  // Pass 1: Original image
  const pass1 = tryImage(image, 'original');
  if (pass1) return pass1;

  // Pass 2: High-contrast grayscale
  const gray = image.clone().greyscale().contrast(0.35);
  const pass2 = tryImage(gray, 'grayscale-contrast');
  if (pass2) return pass2;

  // Pass 3: Resize large or small images to sweet spot
  const maxDim = Math.max(origWidth, origHeight);
  const scales = maxDim > 1200 ? [900, 600] : maxDim < 280 ? [520] : [800, 480];
  for (const target of scales) {
    const ratio = target / maxDim;
    const resized = image
      .clone()
      .resize({ w: Math.max(64, Math.round(origWidth * ratio)) })
      .greyscale()
      .contrast(0.3);
    const hit = tryImage(resized, `resized-${target}`);
    if (hit) return hit;
  }

  return null;
}

qrRemoteRouter.post('/decode-url', async (req, res) => {
  const { imageUrl } = (req.body || {}) as { imageUrl?: string };
  if (!imageUrl || !/^https?:\/\//i.test(imageUrl)) {
    res.status(400).json({ ok: false, error: '请提供有效的 http:// 或 https:// 图片地址' });
    return;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    const resp = await fetch(imageUrl, { signal: controller.signal });
    clearTimeout(timer);

    if (!resp.ok) {
      res.status(400).json({ ok: false, error: `图片拉取失败（HTTP ${resp.status}）` });
      return;
    }

    const arrayBuf = await resp.arrayBuffer();
    if (arrayBuf.byteLength > 10 * 1024 * 1024) {
      res.status(413).json({ ok: false, error: '图片超过 10MB 大小限制' });
      return;
    }

    const decoded = await decodeBufferWithMultiPass(Buffer.from(arrayBuf));
    if (!decoded) {
      res.status(422).json({ ok: false, error: '未能在图片中识别出二维码，请检查清晰度或裁剪区域' });
      return;
    }

    res.json({ ok: true, ...decoded });
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : '服务端解码失败',
    });
  }
});

qrRemoteRouter.post('/decode-base64', async (req, res) => {
  const { dataUrl } = (req.body || {}) as { dataUrl?: string };
  if (!dataUrl || typeof dataUrl !== 'string') {
    res.status(400).json({ ok: false, error: '缺少图片数据' });
    return;
  }

  try {
    const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
    const buffer = Buffer.from(base64, 'base64');
    const decoded = await decodeBufferWithMultiPass(buffer);

    if (!decoded) {
      res.status(422).json({ ok: false, error: '多策略增强解码后仍未识别出二维码' });
      return;
    }

    res.json({ ok: true, ...decoded });
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : '服务端增强解码失败',
    });
  }
});

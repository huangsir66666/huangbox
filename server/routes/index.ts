import { Router } from 'express';
import { curlProxyRouter } from './curlProxy.js';
import { qrRemoteRouter } from './qrRemote.js';
import { douyinRouter } from './douyin.js';

export const apiRouter = Router();

const startTime = Date.now();

apiRouter.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    app: 'huangbox',
    version: '1.0.0',
    uptimeSec: Math.floor((Date.now() - startTime) / 1000),
    nodeVersion: process.version,
    timestamp: new Date().toISOString(),
  });
});

// 注册各工具的服务端路由（新增需要后端的工具只需在这里挂载）
apiRouter.use('/curl', curlProxyRouter);
apiRouter.use('/qr', qrRemoteRouter);
apiRouter.use('/douyin', douyinRouter);

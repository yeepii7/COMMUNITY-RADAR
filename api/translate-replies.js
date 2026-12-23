import { applyCors, sendJSON, translatePlans } from '../server/routes.js';

export const maxDuration = 60;

export default async function handler(req, res) {
  applyCors(res);
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    return res.end();
  }
  if (req.method !== 'POST') {
    return sendJSON(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: '不支持的请求方法' } });
  }
  return translatePlans(req, res);
}

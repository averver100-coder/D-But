import process from 'node:process';

interface VercelRequestLike {
  method?: string;
  body?: unknown;
}

interface VercelResponseLike {
  setHeader(name: string, value: string): void;
  status(code: number): VercelResponseLike;
  json(body: unknown): void;
}

const ALLOWED_ACTIONS = new Set<string>(['getStudents']);
const UPSTREAM_TIMEOUT_MS = 25_000;

function parseRequestBody(rawBody: unknown): Record<string, unknown> | null {
  if (rawBody && typeof rawBody === 'object' && !Array.isArray(rawBody)) {
    return rawBody as Record<string, unknown>;
  }
  if (typeof rawBody === 'string') {
    const trimmed = rawBody.trim();
    if (!trimmed) return {};
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
      return null;
    } catch {
      return null;
    }
  }
  return null;
}

function isValidHttpsUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export default async function handler(
  req: VercelRequestLike,
  res: VercelResponseLike
): Promise<void> {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.status(405).json({
      ok: false,
      error: 'Method Not Allowed',
      message: 'POST 요청만 허용됩니다.',
    });
    return;
  }

  const gasUrl = (process.env.MASTER_DB_GAS_URL || '').trim();
  const secret = (process.env.MASTER_DB_SECRET || '').trim();

  if (!gasUrl || !secret) {
    res.status(500).json({
      ok: false,
      error:
        '서버 환경변수(MASTER_DB_GAS_URL, MASTER_DB_SECRET)가 설정되지 않았습니다. Vercel 프로젝트 환경변수를 확인해 주세요.',
    });
    return;
  }

  if (!isValidHttpsUrl(gasUrl)) {
    res.status(500).json({
      ok: false,
      error: '서버의 마스터 DB 연결 URL 형식이 올바르지 않습니다.',
    });
    return;
  }

  const body = parseRequestBody(req.body);
  if (!body) {
    res.status(400).json({
      ok: false,
      error: '올바른 JSON 요청 본문이 필요합니다.',
    });
    return;
  }

  const action = typeof body.action === 'string' ? body.action.trim() : '';
  if (!action || !ALLOWED_ACTIONS.has(action)) {
    res.status(400).json({
      ok: false,
      error: '허용되지 않은 action 요청입니다.',
    });
    return;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);

  try {
    const upstream = await fetch(gasUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        action,
        secret,
      }),
      redirect: 'follow',
      signal: controller.signal,
    });

    const rawText = await upstream.text();
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      res.status(502).json({
        ok: false,
        error:
          '마스터 DB 응답이 JSON 형식이 아닙니다. GAS 웹 앱 배포 설정을 확인해 주세요.',
      });
      return;
    }

    if (upstream.status === 401 || upstream.status === 403) {
      res.status(401).json(parsed);
      return;
    }
    if (upstream.status === 429) {
      res.status(429).json(parsed);
      return;
    }

    res.status(upstream.ok ? 200 : upstream.status).json(parsed);
  } catch (err) {
    const isAbort =
      err instanceof Error &&
      (err.name === 'AbortError' || err.message.toLowerCase().includes('abort'));
    if (isAbort) {
      res.status(504).json({
        ok: false,
        error: '마스터 DB 응답 시간이 초과되었습니다. 잠시 후 다시 시도해 주세요.',
      });
      return;
    }
    res.status(502).json({
      ok: false,
      error: '마스터 DB 서버에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.',
    });
  } finally {
    clearTimeout(timeoutId);
  }
}

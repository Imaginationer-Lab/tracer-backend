// 환경변수 → 설정. 값이 이상하면 서버를 띄우지 않고 바로 알린다.

export interface AppConfig {
  port: number;
  /** 없으면 GitHub 비인증 한도(IP당 시간당 60회)로 동작 */
  githubToken: string | null;
  databaseUrl: string;
  analyzerThreads: number;
  /** 대기열이 이보다 길면 새 분석을 받지 않는다 */
  analyzerQueue: number;
  analysisTimeoutMs: number;
  rateLimit: { burst: number; refillSeconds: number };
  /** 앞단 프록시를 믿을지 (X-Forwarded-For). Fastify trustProxy 값 그대로 */
  trustProxy: boolean | number | string;
  demoEventFile: string;
  /** 이보다 작은 저장소는 tarball 한 번에 받고, 크면 필요한 파일만 받는다 */
  maxTarballBytes: number;
  maxRepoFiles: number;
  /** 내용을 받을 파일(소스·매니페스트·설정)의 크기 합 상한 */
  maxSourceBytes: number;
  /** 브라우저에서 API를 부를 수 있는 출처 (프론트) */
  corsOrigins: string[];
  /** 외부 서비스 판정에 쓰는 Claude. 키가 없으면 저장된 판정만 쓴다 (처음 보는 후보가 있으면 DETECTION_UNAVAILABLE) */
  llm: { apiKey: string; model: string; timeoutMs: number; maxItems: number } | null;
  /** 테스트용 고정 판정 파일. 있으면 AI·DB 대신 이것만 쓴다 */
  clueFixtureFile: string | null;
  /** 서버 목록에 없는 서비스의 상태 페이지를 AI 웹 검색으로 찾는 하루 상한 */
  statusDiscoveryDaily: number;
  /** 대체 서비스 제안 모델 (스킬 문서를 읽고 판단, 답은 JSON 스키마) */
  alternativesModel: string;
  /** 코드에 주소가 없는 서비스의 대표 주소를 AI 웹 검색으로 찾는 모델. 하루 상한은 statusDiscoveryDaily와 같은 값을 따로 센다 */
  probeHostModel: string;
}

const DEFAULT_CORS_ORIGINS = ['http://localhost:9000', 'http://127.0.0.1:9000'];

function corsOrigins(raw: string | undefined): string[] {
  if (!raw) return DEFAULT_CORS_ORIGINS;
  const list = raw.split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean);
  for (const o of list) if (!/^https?:\/\/[^/\s]+$/.test(o)) throw new Error(`CORS_ORIGINS entry must be scheme://host[:port] (got "${o}")`);
  return list;
}

export const APP_CONFIG = Symbol('APP_CONFIG');

function int(env: NodeJS.ProcessEnv, key: string, fallback: number, min = 1): number {
  const raw = env[key];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min) throw new Error(`${key} must be an integer >= ${min} (got "${raw}")`);
  return n;
}

function trustProxy(raw: string | undefined): AppConfig['trustProxy'] {
  if (!raw || raw === 'false') return false;
  if (raw === 'true') return true;
  return /^\d+$/.test(raw) ? Number(raw) : raw; // 홉 수 또는 신뢰할 주소 목록
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const databaseUrl = env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL is required (postgres://user:pass@host:5432/db)');
  return {
    port: int(env, 'PORT', 3000),
    githubToken: env.GITHUB_TOKEN || null,
    databaseUrl,
    analyzerThreads: int(env, 'ANALYZER_THREADS', 2),
    analyzerQueue: int(env, 'ANALYZER_QUEUE', 20),
    analysisTimeoutMs: int(env, 'ANALYSIS_TIMEOUT_SECONDS', 120) * 1000,
    rateLimit: { burst: int(env, 'RATE_LIMIT_BURST', 3), refillSeconds: int(env, 'RATE_LIMIT_REFILL_SECONDS', 60) },
    trustProxy: trustProxy(env.TRUST_PROXY),
    demoEventFile: env.DEMO_EVENT_FILE || 'data/demo-event.json',
    maxTarballBytes: int(env, 'MAX_TARBALL_MB', 50) * 1024 * 1024,
    maxRepoFiles: int(env, 'MAX_REPO_FILES', 20000),
    maxSourceBytes: int(env, 'MAX_SOURCE_MB', 100) * 1024 * 1024,
    corsOrigins: corsOrigins(env.CORS_ORIGINS),
    llm: env.ANTHROPIC_API_KEY
      ? {
          apiKey: env.ANTHROPIC_API_KEY,
          model: env.CLAUDE_MODEL || 'claude-opus-5-5',
          timeoutMs: int(env, 'LLM_TIMEOUT_SECONDS', 90) * 1000,
          maxItems: int(env, 'LLM_MAX_ITEMS', 600),
        }
      : null,
    clueFixtureFile: env.CLUE_FIXTURE_FILE || null,
    statusDiscoveryDaily: int(env, 'STATUS_DISCOVERY_DAILY', 100, 0),
    alternativesModel: env.ALTERNATIVES_MODEL || 'claude-sonnet-5-5',
    probeHostModel: env.PROBE_HOST_MODEL || 'claude-sonnet-5-5',
  };
}

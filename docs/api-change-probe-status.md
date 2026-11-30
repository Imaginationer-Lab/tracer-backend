# API 변경: 공식 상태가 없는 서비스도 상태 응답 (2026-11-28)

> 2026-11-28 구현·배포함 (PR #10).

`GET /providers/:id/status`가 공식 상태 API가 없는 서비스에도 200을 준다. 공식 상태가 없으면 근거 패널의 `hosts`와 같은 주소에 직접 요청해 본 결과로 채운다.

## 변경

| 항목 | 내용 |
|---|---|
| 추가 | `GET /providers/:id/status`에 쿼리 `analysisId` (선택) |
| 추가 | `ProviderStatus.source` (`official` · `probe`) |
| 추가 | `ProviderStatus.label` (배지 라벨) |
| 추가 | `ProviderStatus.latencyMs`, `HostProbe.latencyMs` |
| 추가 | `HostProbe.label`에 `'응답 느림'` (`result`는 `ok`) |
| 바뀜 | 공식 상태가 없는 서비스도 200. `404 STATUS_NOT_SUPPORTED`는 확인할 주소가 없을 때만 |
| 바뀜 | 공식 상태 조회가 실패하면 직접 확인 결과로 응답 (`source: 'probe'`) |
| 그대로 | `state` 값, `ProviderSummary.statusSupport`(공식 상태가 있는지), 다른 엔드포인트 |

## 타입

```ts
export interface ProviderStatus {
  providerId: ProviderId;
  /** official: 공급자가 발표한 공식 상태 · probe: 우리 서버가 직접 요청해 본 결과 */
  source: 'official' | 'probe';
  /** official이면 Statuspage status.indicator 원래 값, probe면 'probe' */
  indicator: string;
  state: 'operational' | 'degraded' | 'outage' | 'maintenance' | 'unknown';
  /**
   * official: '정상' | '성능 저하' | '장애' | '점검 중' | '상태 확인 불가'
   * probe:    '응답 있음' | '응답 느림' | '응답 이상' | '확인 불가'
   */
  label: string;
  /** official: 공급자 문구 · probe: 한국어 설명 (예: 응답해요 · 0.6초) */
  description: string;
  /** probe일 때 가장 느린 주소의 응답 시간(ms). 아니면 null */
  latencyMs: number | null;
  fetchedAt: string;
}

export interface HostProbe {
  result: 'ok' | 'error' | 'unknown';
  /** '응답 있음' | '응답 느림' | '응답 이상' | '확인 불가' */
  label: string;
  httpStatus: number | null;
  /** 응답까지 걸린 시간(ms). 응답이 없으면 null */
  latencyMs: number | null;
  checkedAt: string;
}
```

## 직접 확인 판정 (`source: 'probe'`)

확인하는 주소: `analysisId`가 있으면 그 분석의 `hosts`와 같은 주소, 없거나 틀리면 서버가 아는 대표 주소 (Stripe `api.stripe.com`, Amazon S3 `s3.amazonaws.com`).

| 주소들의 결과 | `state` | `label` |
|---|---|---|
| 모두 2초 안에 응답 | `operational` | 응답 있음 |
| 하나라도 2초 넘음 | `degraded` | 응답 느림 |
| 일부가 5xx 또는 5초 시간 초과 | `degraded` | 응답 이상 |
| 모두 5xx 또는 5초 시간 초과 | `outage` | 응답 이상 |
| 모두 403·429이거나 우리 서버 네트워크 문제 | `unknown` | 확인 불가 |

401·404처럼 요청을 거절한 응답도 서버가 살아 있다는 뜻이라 "응답 있음"이다.

## 추가 (2026-11-30): 코드에 주소가 없는 서비스

| 항목 | 내용 |
|---|---|
| 바뀜 | 코드에 확인할 주소가 없는 서비스(SDK로만 부르거나 주소가 동적)는 서버가 AI로 대표 주소를 찾아 직접 확인한다. `404 STATUS_NOT_SUPPORTED`가 줄어든다 |
| 바뀜 | 그 서비스의 첫 상태 조회는 최대 40초 걸릴 수 있다 (분석 결과를 읽을 때 미리 찾기 시작하고, 찾은 뒤에는 바로 온다) |
| 바뀜 | 근거 패널 `hosts`에도 찾은 주소가 들어간다 (`files: []`). 찾기 전이면 `[]` |
| 그대로 | 응답 모양. 고객마다 주소가 다른 서비스(예: Azure OpenAI)는 찾지 못해 지금처럼 404 |

## 예시

```http
GET /api/providers/aws-s3/status?analysisId=an_1a2b3c4d5e6f7a8b
```

```json
{ "providerId": "aws-s3", "source": "probe", "indicator": "probe", "state": "operational", "label": "응답 있음", "description": "응답해요 · 0.6초", "latencyMs": 612, "fetchedAt": "2026-11-28T06:10:00.000Z" }
{ "providerId": "supabase", "source": "official", "indicator": "none", "state": "operational", "label": "정상", "description": "All Systems Operational", "latencyMs": null, "fetchedAt": "2026-11-28T06:10:00.000Z" }
```

# API 변경 예고: 공식 상태가 없는 서비스도 상태 배지 (2026-11-28)

지금은 공식 상태 API가 없는 서비스(Amazon S3, Stripe, AI가 찾은 서비스)가 목록에서 "실시간 연동 전"으로 나오고, 근거 패널에서는 "응답 있음"으로 나와서 서로 다르게 보인다. 이제 **`GET /providers/:id/status` 하나로 모든 서비스의 상태를 준다.** 공식 상태가 없으면 우리 서버가 그 서비스 주소에 직접 요청해 본 결과(근거 패널의 `hosts`와 같은 값)로 채운다.

## 프론트가 바꿀 것

| 항목 | 내용 |
|---|---|
| 바뀜 | `GET /providers/:id/status`에 쿼리 `analysisId` 추가 (선택). 공식 상태가 없는 서비스도 200 |
| 추가 | `ProviderStatus.source`, `ProviderStatus.label`, `ProviderStatus.latencyMs` |
| 추가 | `HostProbe.latencyMs`. `HostProbe.label`에 `'응답 느림'` 추가 (`result`는 그대로 `ok`) |
| 할 일 | 상태 API를 **`statusSupport`와 상관없이 모든 서비스에** 부른다: `/providers/{id}/status?analysisId={분석 id}` |
| 할 일 | 배지 문구는 `label`을 그대로 쓴다. `source: 'probe'`면 "공식 상태 · HH:mm 조회" 대신 "직접 확인 · HH:mm" |
| 없어짐 | "실시간 연동 전" 배지. `404 STATUS_NOT_SUPPORTED`는 확인할 주소가 하나도 없을 때만 온다 (드묾) |
| 그대로 | `state` 값 다섯 가지, `ProviderSummary.statusSupport`(공식 상태가 있는지), 다른 엔드포인트 |

## 타입

```ts
export interface ProviderStatus {
  providerId: ProviderId;
  /** official: 공급자가 발표한 공식 상태 · probe: 우리 서버가 직접 요청해 본 결과 */
  source: 'official' | 'probe';
  /** official이면 Statuspage status.indicator 원래 값, probe면 'probe' */
  indicator: string;
  /** 색을 정할 때 쓴다 */
  state: 'operational' | 'degraded' | 'outage' | 'maintenance' | 'unknown';
  /**
   * 배지에 그대로 쓰는 문구.
   * official: '정상' | '성능 저하' | '장애' | '점검 중' | '상태 확인 불가'
   * probe:    '응답 있음' | '응답 느림' | '응답 이상' | '확인 불가'
   */
  label: string;
  /** official: 공급자 문구 (예: All Systems Operational) · probe: 한국어 설명 (예: 주소 2개 모두 응답해요 · 0.4초, 주소가 하나면 응답해요 · 0.4초) */
  description: string;
  /** probe일 때 가장 느린 주소의 응답 시간(ms). official이거나 응답이 없으면 null */
  latencyMs: number | null;
  fetchedAt: string;
}

export interface HostProbe {
  result: 'ok' | 'error' | 'unknown';
  /** '응답 있음' | '응답 느림' | '응답 이상' | '확인 불가'. 느림은 result가 ok이고 2초를 넘었을 때 */
  label: string;
  httpStatus: number | null;
  /** 응답이 올 때까지 걸린 시간(ms). 응답이 없으면 null */
  latencyMs: number | null;
  checkedAt: string;
}
```

## 직접 확인 판정 (`source: 'probe'`)

확인하는 주소는 근거 패널의 `hosts`와 같다 (서비스당 최대 3개, 호스트당 60초 캐시). 그래서 배지와 근거 패널이 항상 같은 결과를 보여 준다.

| 주소들의 결과 | `state` | `label` |
|---|---|---|
| 응답한 주소가 모두 2초 안에 응답 | `operational` | 응답 있음 |
| 모두 응답했지만 하나라도 2초를 넘음 | `degraded` | 응답 느림 |
| 일부 주소가 5xx 또는 5초 시간 초과 | `degraded` | 응답 이상 |
| 확인한 주소가 모두 5xx 또는 5초 시간 초과 | `outage` | 응답 이상 |
| 모두 403·429이거나 우리 서버 네트워크 문제 | `unknown` | 확인 불가 |

- 응답 시간은 우리 서버(한국)에서 잰 값이다. 미국 서버까지 요청 한 번이 보통 0.5~1초라 2초를 기준으로 잡았다. 2초를 넘으면 사용자 쪽에서도 느릴 가능성이 크다.
- 401·404처럼 요청을 거절한 응답도 서버가 살아 있다는 뜻이라 "응답 있음"이다 (근거 패널과 같은 기준).

## 어느 쪽으로 판정하나

1. 공식 상태 API가 있는 서비스(`statusSupport: 'live'`)는 공식 상태. `source: 'official'`.
2. 공식 상태가 없거나, 있어도 조회에 실패하면 직접 확인. `source: 'probe'`. 확인할 주소는
   - `analysisId`가 있으면 그 분석에서 찾은 주소 (근거 패널의 `hosts`와 같음)
   - 없으면 서버가 아는 대표 주소 (Stripe: `api.stripe.com`, Amazon S3: `s3.amazonaws.com`)
3. 공식 상태도 없고 확인할 주소도 없으면 `404 STATUS_NOT_SUPPORTED`. 공식 상태 조회가 실패했는데 주소도 없으면 지금처럼 `502 STATUS_UNAVAILABLE`.

`analysisId`가 형식에 안 맞거나 없는 분석이면 무시하고 2-2로 간다 (오류를 내지 않는다).

## 예시

```http
GET /api/providers/aws-s3/status?analysisId=an_1a2b3c4d5e6f7a8b
```

```json
{
  "providerId": "aws-s3",
  "source": "probe",
  "indicator": "probe",
  "state": "operational",
  "label": "응답 있음",
  "description": "응답해요 · 0.6초",
  "latencyMs": 612,
  "fetchedAt": "2026-11-28T06:10:00.000Z"
}
```

공식 상태 (지금과 같고 필드만 늘어남):

```json
{
  "providerId": "supabase",
  "source": "official",
  "indicator": "none",
  "state": "operational",
  "label": "정상",
  "description": "All Systems Operational",
  "latencyMs": null,
  "fetchedAt": "2026-11-28T06:10:00.000Z"
}
```

화면 예:

```
Amazon S3  파일 업로드          ● 응답 있음
근거 파일 1개                    직접 확인 · 15:10

Supabase   로그인               ● 정상
근거 파일 1개                    공식 상태 · 15:10 조회
```

// FEAT-003 공급자 상태. 모든 서비스에 상태 배지를 준다.
//   - 공식 상태 API가 있으면 서버가 대신 불러서 60초 캐시한다 (브라우저 CORS 회피, 상태 API 부하 줄이기). source: 'official'
//   - 없거나 조회에 실패하면 근거 패널과 같은 주소에 직접 요청해 본 결과로 채운다 (host-probe, 호스트당 60초 캐시). source: 'probe'
//     주소는 analysisId가 있으면 그 분석에서 찾은 것, 없으면 서버가 아는 대표 주소, 그것도 없으면 AI가 찾은 대표 주소 (probe-hosts).
//     AI로 새로 찾는 건 analysisId의 분석 결과에 있는 서비스만. 찾는 중이면 최대 WAIT_MS 기다린다.
//   - 공식 상태도 확인할 주소도 없으면 STATUS_NOT_SUPPORTED. 공식 상태 조회가 실패했는데 주소도 없으면 STATUS_UNAVAILABLE.

import { Injectable } from '@nestjs/common';
import type { ProviderId, ProviderStatus } from '../../api/contract.js';
import { bareTargets, detailTargets, hostTargets, serviceInfo, type HostTarget } from '../../api/present.js';
import { SERVICE_ID } from '../../engine/rules.js';
import { AnalysisRepository } from '../db/analysis.repository.js';
import { ApiException } from '../errors.js';
import { HostProber, summarizeProbes } from './host-probe.js';
import { ProbeHostFinder, type ProbeService } from './probe-hosts.js';
import { StatusRegistry } from './status-registry.js';
import { readStatus } from './status-verify.js';

const CACHE_MS = 60_000;
const ANALYSIS_ID = /^an_[0-9a-f]{16}$/;
/** AI 웹 검색은 보통 10~20초. 이보다 오래 걸리면 확인할 주소 없음으로 답한다 (찾기는 뒤에서 계속돼 다음 조회에 쓴다) */
const WAIT_MS = 40_000;

const INDICATOR: Record<string, ProviderStatus['state']> = {
  none: 'operational',
  minor: 'degraded',
  major: 'outage',
  critical: 'outage',
  maintenance: 'maintenance',
};

const OFFICIAL_LABEL: Record<ProviderStatus['state'], string> = {
  operational: '정상',
  degraded: '성능 저하',
  outage: '장애',
  maintenance: '점검 중',
  unknown: '상태 확인 불가',
};

@Injectable()
export class StatusService {
  private readonly cache = new Map<ProviderId, { value: ProviderStatus; expires: number }>();

  constructor(
    private readonly registry: StatusRegistry,
    private readonly repo: AnalysisRepository,
    private readonly prober: HostProber,
    private readonly finder: ProbeHostFinder,
  ) {}

  async get(providerId: string, analysisId?: unknown): Promise<ProviderStatus> {
    if (!SERVICE_ID.test(providerId)) throw new ApiException('PROVIDER_NOT_FOUND');
    const id = providerId as ProviderId;
    // 서버 목록 또는 AI 웹 검색으로 찾아 검증한 상태 API가 있으면 공식 상태
    const official = this.registry.source(id) ? await this.official(id) : null;
    if (official) return official;

    const targets = await this.targets(id, analysisId);
    if (!targets.length) throw new ApiException(this.registry.source(id) ? 'STATUS_UNAVAILABLE' : 'STATUS_NOT_SUPPORTED');
    const probes = await Promise.all(targets.map((t) => this.prober.probe(t.host)));
    return { providerId: id, source: 'probe', indicator: 'probe', ...summarizeProbes(probes), fetchedAt: new Date().toISOString() };
  }

  /** 조회에 실패하면 null (직접 확인으로 넘어간다) */
  private async official(id: ProviderId): Promise<ProviderStatus | null> {
    const hit = this.cache.get(id);
    if (hit && hit.expires > Date.now()) return hit.value;
    const source = this.registry.source(id)!;
    // 주소 검사·크기 상한·모양 검사를 매번 다시 한다 (DB에 저장된 주소도 남이 찾아 온 것)
    const body = await readStatus(source.apiUrl);
    if (!body) return null;
    const state = INDICATOR[body.indicator] ?? 'unknown';
    const value: ProviderStatus = {
      providerId: id,
      source: 'official',
      indicator: body.indicator,
      state,
      label: OFFICIAL_LABEL[state],
      description: body.description,
      latencyMs: null,
      fetchedAt: new Date().toISOString(),
    };
    this.cache.set(id, { value, expires: Date.now() + CACHE_MS });
    return value;
  }

  /** 근거 패널의 hosts와 같은 주소. 분석이 없거나 그 서비스가 없으면 대표 주소, 그것도 없으면 AI가 찾은 주소 */
  private async targets(id: ProviderId, analysisId: unknown): Promise<HostTarget[]> {
    let service: ProbeService | null = null;
    let list: HostTarget[] = [];
    if (typeof analysisId === 'string' && ANALYSIS_ID.test(analysisId)) {
      const record = await this.repo.findById(analysisId);
      const detail = record?.details && Object.hasOwn(record.details, id) ? record.details[id] : undefined;
      const summary = record?.result?.providers.find((p) => p.id === id);
      if (summary) service = { id, name: summary.name, role: summary.role };
      if (detail) list = detailTargets(detail, id);
    }
    if (!list.length) list = hostTargets([], serviceInfo(id, new Map()));
    if (list.length) return list;
    // AI로 새로 찾는 건 분석 결과에 있는 서비스만 (아무 id로나 AI를 부르지 못하게). 아니면 찾아 둔 것만
    if (!service) return bareTargets(this.finder.known(id));
    let timer: NodeJS.Timeout | undefined;
    const hosts = await Promise.race([
      this.finder.resolve(service),
      new Promise<string[]>((r) => (timer = setTimeout(() => r([]), WAIT_MS))),
    ]).finally(() => clearTimeout(timer));
    return bareTargets(hosts);
  }
}

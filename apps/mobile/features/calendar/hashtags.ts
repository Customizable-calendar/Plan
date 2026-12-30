import type { SemanticLinkReason, SemanticTagLink } from './embeddingMath';

/**
 * Force-directed hashtag graph builder and layout engine.
 * - Velocity Verlet, phyllotaxis, link/repulsion/collide forces ported from `d3/d3-force` (ISC License).
 * - Cluster and ego-network graph model inspired by `jackyzha0/quartz` (MIT License).
 */
export type TagGraphItemKind = 'event' | 'task' | 'document';

export type TagGraphItem = {
  id: string;
  title: string;
  kind?: TagGraphItemKind;
  startAt?: string;
  endAt?: string;
  /** 세션 문서 등 일정 시각이 없는 항목의 최근 수정 시각(ISO) */
  updatedAt?: string;
  /** 세션 양식 이름 등 항목 출처 보조 설명 */
  subtitle?: string;
  /** 내부 태그 저장소, DB tags 컬럼, 자동 추출 알고리즘이 계산한 해시태그 목록이에요. */
  tags?: readonly string[];
};

export type CalendarTagItem = TagGraphItem;

export type GraphZoomTier = 'macro' | 'balanced' | 'detail';

export type GraphCameraState = {
  tx: number;
  ty: number;
  scale: number;
};

export type SemanticLinkMeta = {
  similarity: number;
  reason: SemanticLinkReason;
};

export type TagCategoryInput = {
  id: string;
  name: string;
  tags: readonly string[];
};

export type BuildHashtagGraphOptions = {
  semanticLinks?: readonly SemanticTagLink[];
  /** 사용자가 저장한 해시태그 카테고리. 같은 카테고리 태그는 우선 같은 군집으로 묶여요. */
  categories?: readonly TagCategoryInput[];
};

function normalizeProvidedTags(rawTags: readonly string[]): string[] {
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const raw of rawTags) {
    const clean = raw
      .trim()
      .replace(/^#+/, '')
      .replace(/#+$/g, '')
      .replace(/\s+/g, '_')
      .toLowerCase();
    if (!clean) continue;
    const tag = `#${clean}`;
    if (!seen.has(tag)) {
      seen.add(tag);
      normalized.push(tag);
    }
  }
  return normalized;
}
export type TagNode = {
  tag: string;
  items: CalendarTagItem[];
  links: Map<string, number>;
  semanticLinks?: Map<string, SemanticLinkMeta>;
  cluster: number;
  /** 저장된 사용자 카테고리에 속한 태그면 그 카테고리 이름을 기억해요. */
  categoryName?: string;
  weight: number;
};
export type TagEdge = {
  key: string;
  source: string;
  target: string;
  weight: number;
  kind?: 'cooccurrence' | 'semantic';
  similarity?: number;
  reason?: SemanticLinkReason;
};
export type PositionedTagNode = TagNode & {
  x: number;
  y: number;
  radius: number;
  hop: number;
  /** 속한 군집의 대표 허브 태그 여부 */
  isHub: boolean;
  /** 라벨 겹침 방지에 쓰는 추정 알약 너비(px) */
  labelWidth: number;
  /** 줌 배율(LOD)에 따라 자동으로 나타나기 시작하는 단계 */
  displayTier: GraphZoomTier;
};
export type PositionedTagEdge = TagEdge & {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  active: boolean;
  backbone: boolean;
  /** 같은 군집 내부 연결인지, 서로 다른 군집을 잇는 다리(bridge) 연결인지 */
  sameCluster: boolean;
  /** 선택 태그 기준 자동 연결 깊이 (0: 전체 조망, 1: 직접 1촌, 2: 간접 2촌, 3: 배경) */
  focusDepth: 0 | 1 | 2 | 3;
};
export type PositionedClusterRegion = {
  id: number;
  label: string;
  hubTag: string;
  categoryName?: string;
  x: number;
  y: number;
  rx: number;
  ry: number;
  count: number;
};
export type SelectVisibleTagNodesOptions = {
  focusTag?: string;
  maxNodes?: number;
  maxHops?: number;
  matchedTags?: ReadonlySet<string>;
  activeCluster?: number;
};
export type SelectedTagGraph = {
  nodes: TagNode[];
  totalCount: number;
  hiddenCount: number;
};
export type LayoutHashtagGraphOptions = {
  width: number;
  height: number;
  focusTag?: string;
  maxHops?: number;
  /** 한 번에 표시할 최대 노드 수. 초과 시 중심·이웃·군집 허브·중요도 순으로 추려요. */
  maxNodes?: number;
  matchedTags?: ReadonlySet<string>;
  /** 특정 군집만 집중해서 볼 때 군집 번호를 넘겨요. */
  activeCluster?: number;
  backboneOnly?: boolean;
};

const HASHTAG_RE = /(?:^|[^\p{L}\p{M}\p{N}_/#.-])#([\p{L}\p{N}][\p{L}\p{M}\p{N}_-]*)/gu;

export function extractHashtags(text: string): string[] {
  const tags = new Set<string>();
  for (const match of text.normalize('NFKC').matchAll(HASHTAG_RE))
    tags.add(`#${match[1].toLowerCase()}`);
  return [...tags];
}

function combinedNeighbors(node: TagNode): Map<string, number> {
  const combined = new Map<string, number>(node.links);
  if (node.semanticLinks) {
    for (const [nbTag, meta] of node.semanticLinks) {
      combined.set(nbTag, (combined.get(nbTag) ?? 0) + meta.similarity * 1.45);
    }
  }
  return combined;
}

const NPMI_THRESHOLD = 0.08;
const NPMI_SHRINKAGE_KAPPA = 0.5;
const LOUVAIN_GAMMA = 0.75;

interface WeightedAdjEdge {
  to: number;
  w: number;
}

/**
 * 군집 내부 BFS 연결성 정제(Leiden 스타일): 서로 단절된 하위 컴포넌트를 자동 분리해
 * 100% 연결된 군집만 남기면서 사용자 고정 카테고리 앵커는 보존해요.
 */
function refineConnectedCommunities(
  n: number,
  adj: readonly WeightedAdjEdge[][],
  comm: Int32Array,
  lockedAnchor: Int32Array,
): Int32Array {
  const membersByComm = new Map<number, number[]>();
  for (let i = 0; i < n; i += 1) {
    const c = comm[i];
    let list = membersByComm.get(c);
    if (!list) {
      list = [];
      membersByComm.set(c, list);
    }
    list.push(i);
  }

  const nextComm = new Int32Array(n);
  const visited = new Uint8Array(n);
  let nextId = 0;

  // 사용자 고정 카테고리가 속한 군집 ID는 원래 번호를 유지하도록 먼저 매핑해요.
  const lockedCommIds = new Set<number>();
  for (let i = 0; i < n; i += 1) {
    if (lockedAnchor[i] >= 0) lockedCommIds.add(lockedAnchor[i]);
  }
  for (const lid of lockedCommIds) {
    if (lid >= nextId) nextId = lid + 1;
  }

  for (const [cId, members] of membersByComm.entries()) {
    const memberSet = new Set(members);
    const components: number[][] = [];

    for (const start of members) {
      if (visited[start]) continue;
      const comp: number[] = [];
      const queue = [start];
      visited[start] = 1;
      for (let h = 0; h < queue.length; h += 1) {
        const u = queue[h];
        comp.push(u);
        for (const edge of adj[u]) {
          if (!visited[edge.to] && memberSet.has(edge.to)) {
            visited[edge.to] = 1;
            queue.push(edge.to);
          }
        }
      }
      components.push(comp);
    }

    // 고정 카테고리 앵커가 있는 컴포넌트(들)는 고정 카테고리 번호를 그대로 유지해요.
    const anchorTarget = members.find((u) => lockedAnchor[u] >= 0);
    const primaryId = anchorTarget !== undefined ? lockedAnchor[anchorTarget] : cId;
    let usedPrimary = false;
    components.sort((a, b) => b.length - a.length || a[0] - b[0]);

    for (const comp of components) {
      const compAnchor = comp.find((u) => lockedAnchor[u] >= 0);
      let assigned: number;
      if (compAnchor !== undefined) {
        assigned = lockedAnchor[compAnchor];
        if (assigned === primaryId) usedPrimary = true;
      } else if (!usedPrimary && anchorTarget === undefined) {
        assigned = nextId++;
        usedPrimary = true;
      } else {
        assigned = nextId++;
      }
      for (const u of comp) nextComm[u] = assigned;
    }
  }

  return nextComm;
}

/**
 * NPMI 허브 억제 + 반지도 Leiden-refined 가중 Louvain 모듈성(Q) 최적화로 해시태그 군집을 배정해요.
 * - 범용 허브 태그(#메모 등)의 우연한 동시 출현 쏠림을 NPMI로 억제해요.
 * - 사용자가 묶은 카테고리는 고정 앵커로 보존하면서 미분류 연결 태그와 자연스럽게 군집을 구성해요.
 * - 차수 0인 고립 노드는 기존 실군집에 섞지 않고 전용 슬롯으로 분리해요.
 */
function assignClusters(
  nodes: TagNode[],
  categories?: readonly TagCategoryInput[],
  totalItems = 0,
): void {
  const n = nodes.length;
  if (n === 0) return;

  const indexByTag = new Map<string, number>();
  for (let i = 0; i < n; i += 1) indexByTag.set(nodes[i].tag, i);

  const lockedAnchor = new Int32Array(n).fill(-1);
  let lockedGroupCount = 0;

  // 1) 사용자가 지정한 태그 카테고리는 고정 앵커 군집으로 보존해요.
  if (categories && categories.length > 0) {
    for (const category of categories) {
      const memberIndices = normalizeProvidedTags(category.tags)
        .map((tag) => indexByTag.get(tag))
        .filter((idx): idx is number => idx !== undefined && lockedAnchor[idx] < 0);
      if (memberIndices.length === 0) continue;
      const clusterId = lockedGroupCount++;
      for (const idx of memberIndices) {
        lockedAnchor[idx] = clusterId;
        nodes[idx].categoryName = category.name;
      }
    }
  }

  // 2) NPMI(정규화 점별 상호정보량) + 경험 베이즈 수축 가중 인접 리스트를 구성해요.
  let maxItemFreq = 1;
  for (let i = 0; i < n; i += 1) {
    if (nodes[i].items.length > maxItemFreq) maxItemFreq = nodes[i].items.length;
  }
  const nEff = Math.max(totalItems, maxItemFreq + 1, 4);

  const adj: WeightedAdjEdge[][] = Array.from({ length: n }, () => []);
  const degree = new Float64Array(n);
  let twoM = 0;

  for (let i = 0; i < n; i += 1) {
    const nodeA = nodes[i];
    const freqA = Math.max(1, nodeA.items.length);
    const candidateNeighborTags = new Set<string>([
      ...nodeA.links.keys(),
      ...(nodeA.semanticLinks?.keys() ?? []),
    ]);

    for (const nbTag of candidateNeighborTags) {
      const j = indexByTag.get(nbTag);
      if (j === undefined || j <= i) continue;
      const nodeB = nodes[j];
      const c = nodeA.links.get(nbTag) ?? 0;
      const sem = nodeA.semanticLinks?.get(nbTag)?.similarity ?? 0;

      let wCooc = 0;
      if (c > 0) {
        const freqB = Math.max(1, nodeB.items.length);
        const pA = Math.min(0.9999, freqA / nEff);
        const pB = Math.min(0.9999, freqB / nEff);
        const pAB = Math.min(0.9999, Math.min(c, freqA, freqB) / nEff);
        const denom = -Math.log(pAB);
        const npmi = denom > 1e-9 ? Math.log(pAB / (pA * pB)) / denom : 0;

        if (npmi > NPMI_THRESHOLD) {
          const e = (npmi - NPMI_THRESHOLD) / (1 - NPMI_THRESHOLD);
          wCooc =
            e *
            (0.65 + 0.35 * e) *
            (1 + Math.log(c)) *
            (c / (c + NPMI_SHRINKAGE_KAPPA)) *
            2.2;
        } else if (totalItems > 0 && totalItems <= 5) {
          // 아주 작은 그래프(문서 5건 이하)에서는 NPMI 표본 천장 왜곡을 완화해 실제 동시 출현을 살려요.
          wCooc = 0.45 * (1 + Math.log(c));
        }
      }

      const w = wCooc + 1.45 * sem;
      if (!Number.isFinite(w) || w <= 1e-6) continue;
      adj[i].push({ to: j, w });
      adj[j].push({ to: i, w });
      degree[i] += w;
      degree[j] += w;
      twoM += 2 * w;
    }
  }

  // 연결된 간선이 전혀 없는 경우: 고정 카테고리 외 고립 노드는 전용 슬롯으로 배치해요.
  if (twoM <= 1e-9) {
    const fallbackSlot = lockedGroupCount;
    for (let i = 0; i < n; i += 1) {
      nodes[i].cluster = lockedAnchor[i] >= 0 ? lockedAnchor[i] : fallbackSlot;
    }
    return;
  }

  // 3) 다단계 반지도 가중 Louvain + Leiden-style 연결성 정제
  let curN = n;
  let curAdj = adj;
  let curDeg = degree;
  let curLocked = new Int32Array(lockedAnchor);
  const nodeToSuper = new Int32Array(n);
  for (let i = 0; i < n; i += 1) nodeToSuper[i] = i;

  for (let level = 0; level < 6; level += 1) {
    const comm = new Int32Array(curN);
    const commTot = new Float64Array(curN + lockedGroupCount);
    const commAnchor = new Int32Array(curN + lockedGroupCount).fill(-1);
    let nextFreeComm = lockedGroupCount;

    for (let u = 0; u < curN; u += 1) {
      const c = curLocked[u] >= 0 ? curLocked[u] : nextFreeComm++;
      comm[u] = c;
      commTot[c] += curDeg[u];
      if (curLocked[u] >= 0) commAnchor[c] = curLocked[u];
    }

    let movedAny = false;
    const neighborWeightByComm = new Map<number, number>();

    for (let pass = 0; pass < 12; pass += 1) {
      let movedInPass = false;
      for (let u = 0; u < curN; u += 1) {
        if (curLocked[u] >= 0 || curDeg[u] <= 0) continue;
        const origComm = comm[u];
        const ku = curDeg[u];

        neighborWeightByComm.clear();
        for (const edge of curAdj[u]) {
          const nbComm = comm[edge.to];
          neighborWeightByComm.set(nbComm, (neighborWeightByComm.get(nbComm) ?? 0) + edge.w);
        }

        commTot[origComm] -= ku;
        const kiOrig = neighborWeightByComm.get(origComm) ?? 0;
        const baseScore = kiOrig - LOUVAIN_GAMMA * ((ku * commTot[origComm]) / twoM);

        let bestComm = origComm;
        let bestGain = 1e-9;

        for (const [candComm, kIn] of neighborWeightByComm.entries()) {
          if (candComm === origComm) continue;
          const gain = kIn - LOUVAIN_GAMMA * ((ku * commTot[candComm]) / twoM) - baseScore;
          if (gain > bestGain + 1e-12 || (Math.abs(gain - bestGain) <= 1e-12 && candComm < bestComm && gain > 1e-9)) {
            bestGain = gain;
            bestComm = candComm;
          }
        }

        comm[u] = bestComm;
        commTot[bestComm] += ku;
        if (bestComm !== origComm) {
          movedInPass = true;
          movedAny = true;
        }
      }
      if (!movedInPass) break;
    }

    // Leiden 스타일 연결성 정제: 군집 내 단절 컴포넌트를 분리해 100% 연결 군집을 보장해요.
    const refined = refineConnectedCommunities(curN, curAdj, comm, curLocked);

    // 압축된 슈퍼노드 ID 매핑
    const uniqueComms = new Map<number, number>();
    let superCount = 0;
    for (let u = 0; u < curN; u += 1) {
      const c = refined[u];
      if (!uniqueComms.has(c)) uniqueComms.set(c, superCount++);
    }

    for (let orig = 0; orig < n; orig += 1) {
      nodeToSuper[orig] = uniqueComms.get(refined[nodeToSuper[orig]])!;
    }

    if (!movedAny || superCount >= curN) break;

    // Phase 2: 슈퍼노드 그래프 집계 (서로 다른 고정 카테고리 앵커는 절대 병합되지 않아요)
    const nextLocked = new Int32Array(superCount).fill(-1);
    const nextDeg = new Float64Array(superCount);
    const superEdgeMaps: Map<number, number>[] = Array.from({ length: superCount }, () => new Map());

    for (let u = 0; u < curN; u += 1) {
      const su = uniqueComms.get(refined[u])!;
      if (curLocked[u] >= 0) nextLocked[su] = curLocked[u];
      nextDeg[su] += curDeg[u];
      for (const edge of curAdj[u]) {
        const sv = uniqueComms.get(refined[edge.to])!;
        if (su === sv) continue;
        superEdgeMaps[su].set(sv, (superEdgeMaps[su].get(sv) ?? 0) + edge.w);
      }
    }

    const nextAdj: WeightedAdjEdge[][] = Array.from({ length: superCount }, (_, su) =>
      [...superEdgeMaps[su].entries()].map(([to, w]) => ({ to, w })),
    );

    curN = superCount;
    curAdj = nextAdj;
    curDeg = nextDeg;
    curLocked = nextLocked;
  }

  // 4) 최종 연결성 보증 및 안정적 군집 번호 재부여 (고정 카테고리 우선 -> 크기순, 고립 노드 분리)
  const finalRefined = refineConnectedCommunities(n, adj, nodeToSuper, lockedAnchor);
  const groupMembers = new Map<number, number[]>();
  const isolatedIndices: number[] = [];

  for (let i = 0; i < n; i += 1) {
    if (lockedAnchor[i] < 0 && degree[i] <= 1e-9) {
      isolatedIndices.push(i);
      continue;
    }
    const c = finalRefined[i];
    let list = groupMembers.get(c);
    if (!list) {
      list = [];
      groupMembers.set(c, list);
    }
    list.push(i);
  }

  const orderedGroups = [...groupMembers.values()].sort((a, b) => {
    const aLock = a.find((i) => lockedAnchor[i] >= 0);
    const bLock = b.find((i) => lockedAnchor[i] >= 0);
    if (aLock !== undefined && bLock !== undefined) return lockedAnchor[aLock] - lockedAnchor[bLock];
    if (aLock !== undefined) return -1;
    if (bLock !== undefined) return 1;
    return b.length - a.length || a[0] - b[0];
  });

  let nextClusterId = 0;
  for (const members of orderedGroups) {
    const cid = nextClusterId++;
    for (const idx of members) nodes[idx].cluster = cid;
  }
  const isolatedSlot = nextClusterId;
  for (const idx of isolatedIndices) {
    nodes[idx].cluster = isolatedSlot;
  }
}

export function buildHashtagGraph(
  items: readonly CalendarTagItem[],
  options?: BuildHashtagGraphOptions,
): TagNode[] {
  const graph = new Map<string, TagNode>();
  for (const item of items) {
    const tags =
      item.tags && item.tags.length > 0
        ? normalizeProvidedTags(item.tags)
        : extractHashtags(item.title);
    for (const tag of tags) {
      const node = graph.get(tag) ?? {
        tag,
        items: [],
        links: new Map<string, number>(),
        semanticLinks: new Map<string, SemanticLinkMeta>(),
        cluster: -1,
        weight: 0,
      };
      node.items.push(item);
      for (const other of tags)
        if (other !== tag) node.links.set(other, (node.links.get(other) ?? 0) + 1);
      graph.set(tag, node);
    }
  }
  for (const link of options?.semanticLinks ?? []) {
    if (link.source === link.target) continue;
    const nodeA = graph.get(link.source);
    const nodeB = graph.get(link.target);
    if (!nodeA || !nodeB) continue;
    const prevA = nodeA.semanticLinks?.get(link.target);
    if (!prevA || link.similarity > prevA.similarity) {
      nodeA.semanticLinks?.set(link.target, { similarity: link.similarity, reason: link.reason });
    }
    const prevB = nodeB.semanticLinks?.get(link.source);
    if (!prevB || link.similarity > prevB.similarity) {
      nodeB.semanticLinks?.set(link.source, { similarity: link.similarity, reason: link.reason });
    }
  }
  for (const node of graph.values()) {
    let coSum = 0;
    for (const w of node.links.values()) coSum += w;
    // 다태그 문서 1건의 클릭(clique) 쏠림을 막기 위해 이웃 수가 많을수록 coSum 증가폭을 완화해요.
    const dampenedCoSum = coSum / Math.sqrt(Math.max(1, node.links.size / 3));
    let semSum = 0;
    for (const meta of node.semanticLinks?.values() ?? []) semSum += meta.similarity * 0.6;
    node.weight = node.items.length + (dampenedCoSum + semSum) * 0.5;
  }
  const sorted = [...graph.values()].sort(
    (a, b) =>
      b.items.length - a.items.length ||
      b.links.size - a.links.size ||
      (b.semanticLinks?.size ?? 0) - (a.semanticLinks?.size ?? 0) ||
      a.tag.localeCompare(b.tag, 'ko'),
  );
  assignClusters(sorted, options?.categories, items.length);
  return sorted;
}

export function buildHashtagEdges(nodes: readonly TagNode[]): TagEdge[] {
  const allowed = new Set(nodes.map((node) => node.tag));
  const edges = new Map<string, TagEdge>();
  for (const node of nodes) {
    for (const [other, weight] of node.links) {
      if (!allowed.has(other) || node.tag === other) continue;
      const [source, target] = node.tag < other ? [node.tag, other] : [other, node.tag];
      const key = `${source}:${target}`;
      if (!edges.has(key)) {
        const semantic = node.semanticLinks?.get(other);
        const combinedWeight = semantic
          ? Number((weight + semantic.similarity * 0.85).toFixed(2))
          : Number(weight.toFixed(2));
        edges.set(key, {
          key,
          source,
          target,
          weight: combinedWeight,
          kind: 'cooccurrence',
          ...(semantic ? { similarity: semantic.similarity, reason: semantic.reason } : {}),
        });
      }
    }
  }
  for (const node of nodes) {
    for (const [other, meta] of node.semanticLinks ?? []) {
      if (!allowed.has(other) || node.tag === other) continue;
      const [source, target] = node.tag < other ? [node.tag, other] : [other, node.tag];
      const key = `${source}:${target}`;
      if (!edges.has(key)) {
        edges.set(key, {
          key,
          source,
          target,
          weight: Math.max(0.6, Number((meta.similarity * 1.35).toFixed(2))),
          kind: 'semantic',
          similarity: meta.similarity,
          reason: meta.reason,
        });
      }
    }
  }
  return [...edges.values()].sort(
    (a, b) => a.weight - b.weight || a.key.localeCompare(b.key, 'ko'),
  );
}

export function computeHopDistances(
  nodes: readonly TagNode[],
  rootTag?: string,
): Map<string, number> {
  const dist = new Map(nodes.map((node) => [node.tag, Infinity]));
  if (!rootTag || !dist.has(rootTag)) return dist;
  const nodeMap = new Map(nodes.map((node) => [node.tag, node]));
  const queue = [rootTag];
  dist.set(rootTag, 0);
  for (let head = 0; head < queue.length; head++) {
    const cur = queue[head];
    const nextHop = (dist.get(cur) ?? Infinity) + 1;
    const node = nodeMap.get(cur);
    const neighbors = [...(node?.links.keys() ?? []), ...(node?.semanticLinks?.keys() ?? [])];
    for (const nb of neighbors) {
      if ((dist.get(nb) ?? Infinity) > nextHop) {
        dist.set(nb, nextHop);
        queue.push(nb);
      }
    }
  }
  return dist;
}

function estimateLabelWidth(tag: string): number {
  let width = 18;
  for (const ch of tag) {
    width += ch.charCodeAt(0) > 127 ? 10 : 6.4;
  }
  return Math.max(54, Math.min(118, Math.round(width)));
}

/**
 * 태그 수가 많을 때 한눈에 보기 쉬운 핵심 노드만 우선순위로 추려요.
 * 선택 태그(0촌) -> 검색 일치 -> 1촌 연결 이웃 -> 군집별 대표 허브 -> 중요도 순으로 채워요.
 */
export function selectVisibleTagNodes(
  nodes: readonly TagNode[],
  options: SelectVisibleTagNodesOptions = {},
): SelectedTagGraph {
  const { focusTag, maxNodes, maxHops, matchedTags, activeCluster } = options;
  if (nodes.length === 0) return { nodes: [], totalCount: 0, hiddenCount: 0 };

  const hops = computeHopDistances(nodes, focusTag);
  let pool = [...nodes];

  if (activeCluster !== undefined) {
    const inCluster = new Set(pool.filter((n) => n.cluster === activeCluster).map((n) => n.tag));
    const bridgeStrength = new Map<string, number>();
    for (const node of pool) {
      if (!inCluster.has(node.tag)) continue;
      for (const [nb, w] of node.links) {
        if (!inCluster.has(nb)) bridgeStrength.set(nb, (bridgeStrength.get(nb) ?? 0) + w);
      }
      for (const [nb, meta] of node.semanticLinks ?? []) {
        if (!inCluster.has(nb)) {
          bridgeStrength.set(nb, (bridgeStrength.get(nb) ?? 0) + meta.similarity * 1.2);
        }
      }
    }
    const bridgeCap =
      maxNodes !== undefined && Number.isFinite(maxNodes)
        ? Math.min(6, Math.max(2, Math.floor(maxNodes * 0.25)))
        : 6;
    const topBridgeTags = new Set(
      [...bridgeStrength.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ko'))
        .slice(0, bridgeCap)
        .map(([tag]) => tag),
    );
    pool = pool.filter(
      (n) => inCluster.has(n.tag) || topBridgeTags.has(n.tag) || (focusTag && n.tag === focusTag),
    );
  }

  if (focusTag && maxHops !== undefined && Number.isFinite(maxHops)) {
    pool = pool.filter((n) => (hops.get(n.tag) ?? Infinity) <= maxHops);
  }

  if (maxNodes === undefined || !Number.isFinite(maxNodes) || pool.length <= maxNodes) {
    return {
      nodes: pool,
      totalCount: nodes.length,
      hiddenCount: Math.max(0, nodes.length - pool.length),
    };
  }

  const limit = Math.max(1, Math.floor(maxNodes));
  const poolMap = new Map(pool.map((n) => [n.tag, n]));
  const picked = new Set<string>();
  const tryPick = (tag: string) => {
    if (picked.size < limit && poolMap.has(tag)) picked.add(tag);
  };

  // 1) 현재 선택한 중심 태그
  if (focusTag) tryPick(focusTag);

  // 2) 검색어에 일치한 태그
  if (matchedTags && matchedTags.size > 0) {
    const matchedSorted = pool
      .filter((n) => matchedTags.has(n.tag))
      .sort((a, b) => b.weight - a.weight || a.tag.localeCompare(b.tag, 'ko'));
    for (const node of matchedSorted) tryPick(node.tag);
  }

  // 3) 선택 태그와 직접 이어진 1촌 이웃 (연결 강도 순)
  if (focusTag) {
    const focusNode = poolMap.get(focusTag);
    if (focusNode) {
      const nbEntries = [...combinedNeighbors(focusNode).entries()].sort(([a, aw], [b, bw]) => {
        const na = poolMap.get(a);
        const nb = poolMap.get(b);
        return bw - aw || (nb?.weight ?? 0) - (na?.weight ?? 0) || a.localeCompare(b, 'ko');
      });
      for (const [nbTag] of nbEntries) tryPick(nbTag);
    }
  }

  // 4) 군집별 대표 허브 1개씩 보존해 전체 지도의 균형을 유지해요.
  const clusterHubs = new Map<number, TagNode>();
  for (const node of pool) {
    const prev = clusterHubs.get(node.cluster);
    if (!prev || node.weight > prev.weight) clusterHubs.set(node.cluster, node);
  }
  const hubList = [...clusterHubs.values()].sort(
    (a, b) => b.weight - a.weight || a.tag.localeCompare(b.tag, 'ko'),
  );
  for (const hub of hubList) tryPick(hub.tag);

  // 5) 남은 자리는 2촌 근접 보너스 + 가중치 순으로 채워요.
  const remaining = pool
    .filter((n) => !picked.has(n.tag))
    .sort((a, b) => {
      const aHop = hops.get(a.tag) ?? Infinity;
      const bHop = hops.get(b.tag) ?? Infinity;
      const aScore = a.weight + (aHop === 2 ? 1.5 : 0);
      const bScore = b.weight + (bHop === 2 ? 1.5 : 0);
      return bScore - aScore || b.items.length - a.items.length || a.tag.localeCompare(b.tag, 'ko');
    });
  for (const node of remaining) tryPick(node.tag);

  const selected = pool.filter((n) => picked.has(n.tag));
  return {
    nodes: selected,
    totalCount: nodes.length,
    hiddenCount: Math.max(0, nodes.length - selected.length),
  };
}

export const GRAPH_MIN_SCALE = 0.55;
export const GRAPH_MAX_SCALE = 2.2;

/**
 * 노드 수에 맞춰 과도하게 넓지 않은 가상 월드 크기를 sqrt(N) 비율로 계산해요.
 * 태그가 10개 이하이면 모바일 뷰포트에 거의 1:1로 들어맞아 초기 화면 밖 이탈을 방지해요.
 */
export function computeCompactGraphWorldSize(
  nodeCount: number,
  viewportWidth: number,
  viewportHeight: number,
): { worldWidth: number; worldHeight: number } {
  if (viewportWidth <= 0) return { worldWidth: 0, worldHeight: viewportHeight };
  if (nodeCount <= 10) {
    return {
      worldWidth: Math.max(viewportWidth, Math.round(viewportWidth * 1.04)),
      worldHeight: Math.max(viewportHeight, Math.round(viewportHeight * 1.04)),
    };
  }
  const extra = Math.sqrt(Math.max(0, nodeCount - 10));
  const worldWidth = Math.round(
    Math.min(1180, Math.max(viewportWidth * 1.08, viewportWidth * 1.04 + extra * 74)),
  );
  const worldHeight = Math.round(
    Math.min(920, Math.max(viewportHeight * 1.06, viewportHeight * 1.04 + extra * 52)),
  );
  return { worldWidth, worldHeight };
}

/** 현재 핀치/휠 확대 배율에 맞는 자동 상세 단계(LOD)를 결정해요. */
export function resolveGraphZoomTier(scale: number): GraphZoomTier {
  if (scale < 0.84) return 'macro';
  if (scale < 1.28) return 'balanced';
  return 'detail';
}

/**
 * 노드 좌표가 흔들리지 않게 각 태그의 자동 표시 단계(macro / balanced / detail)를 미리 배정해요.
 * - macro: 군집 대표 허브 + 상위 핵심 태그 (축소 시 별자리 조망)
 * - balanced: 기본 배율에서 한눈에 보기 적당한 핵심 태그들
 * - detail: 핀치로 확대하거나 관련 태그를 선택할 때 자연스럽게 열리는 세부 태그들
 */
export function computeNodeDisplayTiers(
  nodes: readonly TagNode[],
  options: { macroLimit?: number; balancedLimit?: number } = {},
): Map<string, GraphZoomTier> {
  const macroLimit = options.macroLimit ?? 18;
  const balancedLimit = Math.max(macroLimit, options.balancedLimit ?? 36);
  const tiers = new Map<string, GraphZoomTier>();
  if (nodes.length === 0) return tiers;

  const isConnected = (node: TagNode) =>
    node.links.size > 0 || (node.semanticLinks?.size ?? 0) > 0 || Boolean(node.categoryName);

  const clusterMembers = new Map<number, TagNode[]>();
  for (const node of nodes) {
    const list = clusterMembers.get(node.cluster) ?? [];
    list.push(node);
    clusterMembers.set(node.cluster, list);
  }

  const ranked = [...nodes].sort(
    (a, b) =>
      b.weight - a.weight ||
      b.items.length - a.items.length ||
      b.links.size - a.links.size ||
      a.tag.localeCompare(b.tag, 'ko'),
  );

  // 연결된 군집의 허브를 군집 크기→가중치 순으로 먼저 확보해 성단 전체 조망에서 고립 점 쏠림을 막아요.
  const connectedClusters = [...clusterMembers.entries()]
    .map(([cid, members]) => {
      const sorted = [...members].sort(
        (a, b) =>
          b.weight - a.weight ||
          b.items.length - a.items.length ||
          b.links.size - a.links.size ||
          a.tag.localeCompare(b.tag, 'ko'),
      );
      return { cid, members: sorted, hub: sorted[0] };
    })
    .filter((g) => g.members.some(isConnected))
    .sort(
      (a, b) =>
        b.members.length - a.members.length ||
        b.hub.weight - a.hub.weight ||
        a.cid - b.cid,
    );

  const macroSet = new Set<string>();
  const clusterByTag = new Map(nodes.map((n) => [n.tag, n.cluster]));

  if (connectedClusters.length > 0) {
    for (const group of connectedClusters) {
      if (options.macroLimit !== undefined && macroSet.size >= macroLimit) break;
      macroSet.add(group.hub.tag);
    }

    // 상위 다중 멤버 군집에 허브와 직접 연결된 대표 위성(교차 군집 다리 보유 우선) 1개씩 승격해요.
    for (const group of connectedClusters) {
      if (macroSet.size >= macroLimit) break;
      if (group.members.length < 2) continue;
      const hubTag = group.hub.tag;
      const satellite = group.members
        .slice(1)
        .filter((m) => !macroSet.has(m.tag) && (m.links.has(hubTag) || m.semanticLinks?.has(hubTag)))
        .sort((a, b) => {
          const crossBridge = (n: TagNode) => {
            for (const nb of n.links.keys()) {
              if (clusterByTag.get(nb) !== n.cluster) return 1;
            }
            return 0;
          };
          const bridgeDiff = crossBridge(b) - crossBridge(a);
          if (bridgeDiff !== 0) return bridgeDiff;
          const coDiff = (b.links.get(hubTag) ?? 0) - (a.links.get(hubTag) ?? 0);
          if (coDiff !== 0) return coDiff;
          return b.weight - a.weight || a.tag.localeCompare(b.tag, 'ko');
        })[0];
      if (satellite) macroSet.add(satellite.tag);
    }
  } else {
    for (const members of clusterMembers.values()) {
      const hub = [...members].sort((a, b) => b.weight - a.weight)[0];
      if (hub && (options.macroLimit === undefined || macroSet.size < macroLimit)) {
        macroSet.add(hub.tag);
      }
    }
  }

  const minMacroFloor =
    options.macroLimit !== undefined ? macroLimit : Math.min(macroLimit, 8);
  for (const node of ranked) {
    if (macroSet.size >= macroLimit) break;
    if (connectedClusters.length > 0 && !isConnected(node) && macroSet.size >= minMacroFloor) {
      continue;
    }
    macroSet.add(node.tag);
  }

  let shown = 0;
  for (const node of ranked) {
    if (macroSet.has(node.tag)) {
      tiers.set(node.tag, 'macro');
      shown += 1;
    }
  }
  for (const node of ranked) {
    if (tiers.has(node.tag)) continue;
    if (shown < balancedLimit) {
      tiers.set(node.tag, 'balanced');
      shown += 1;
    } else {
      tiers.set(node.tag, 'detail');
    }
  }
  return tiers;
}

export type GraphCameraSafeInsets = {
  top?: number;
  right?: number;
  bottom?: number;
  left?: number;
};

/** 상단 HUD·하단 줌 독 같은 안전 여백(safeInsets)을 보존하며 2D 그래프 카메라 좌표를 제한해요. */
export function clampCameraWithSafeInsets(
  tx: number,
  ty: number,
  scale: number,
  worldWidth: number,
  worldHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  safeInsets: GraphCameraSafeInsets = {},
  minScale = GRAPH_MIN_SCALE,
  maxScale = GRAPH_MAX_SCALE,
): GraphCameraState {
  if (viewportWidth <= 0 || viewportHeight <= 0 || worldWidth <= 0 || worldHeight <= 0) {
    return { tx: 0, ty: 0, scale: 1 };
  }
  const left = Math.max(0, safeInsets.left ?? 0);
  const rightInset = Math.max(0, safeInsets.right ?? 0);
  const top = Math.max(0, safeInsets.top ?? 0);
  const bottomInset = Math.max(0, safeInsets.bottom ?? 0);
  const right = Math.max(left + 1, viewportWidth - rightInset);
  const bottom = Math.max(top + 1, viewportHeight - bottomInset);
  const safeW = right - left;
  const safeH = bottom - top;

  const safeScale = Math.max(minScale, Math.min(maxScale, scale));
  const scaledW = worldWidth * safeScale;
  const scaledH = worldHeight * safeScale;
  const clampedX =
    scaledW <= safeW
      ? left + (safeW - scaledW) / 2
      : Math.max(right - scaledW, Math.min(left, tx));
  const clampedY =
    scaledH <= safeH
      ? top + (safeH - scaledH) / 2
      : Math.max(bottom - scaledH, Math.min(top, ty));
  return { tx: clampedX, ty: clampedY, scale: safeScale };
}

/** 안전 여백(상단 HUD, 하단 줌 독 등) 안에 그래프 전체가 가림 없이 들어오는 초기 카메라를 구해요. */
export function computeOverviewCamera(
  worldWidth: number,
  worldHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  safeInsets: GraphCameraSafeInsets = {},
  minScale = 0.35,
): GraphCameraState {
  if (viewportWidth <= 0 || viewportHeight <= 0 || worldWidth <= 0 || worldHeight <= 0) {
    return { tx: 0, ty: 0, scale: 1 };
  }
  const left = Math.max(0, safeInsets.left ?? 0);
  const rightInset = Math.max(0, safeInsets.right ?? 0);
  const top = Math.max(0, safeInsets.top ?? 0);
  const bottomInset = Math.max(0, safeInsets.bottom ?? 0);
  const safeW = Math.max(1, viewportWidth - left - rightInset);
  const safeH = Math.max(1, viewportHeight - top - bottomInset);
  const fit = Math.min(safeW / worldWidth, safeH / worldHeight);
  const effectiveMin = Math.max(0.35, Math.min(minScale, fit));
  const targetScale = Math.max(effectiveMin, Math.min(1, fit));
  return clampCameraWithSafeInsets(
    left + (safeW - worldWidth * targetScale) / 2,
    top + (safeH - worldHeight * targetScale) / 2,
    targetScale,
    worldWidth,
    worldHeight,
    viewportWidth,
    viewportHeight,
    safeInsets,
    effectiveMin,
  );
}

/** 카메라 배율(scale)에 반비례하는 노드·라벨 역스케일 보정값을 안전한 구간으로 클램프해요. */
export function computeInverseLabelScale(
  cameraScale: number,
  bounds: { min?: number; max?: number } = {},
): number {
  if (!Number.isFinite(cameraScale) || cameraScale <= 0) return 1;
  const min = bounds.min ?? 0.74;
  const max = bounds.max ?? 2.86;
  return Math.max(min, Math.min(max, 1 / cameraScale));
}

/** 렌즈·줌 단계·포커스·드래그 상태에 따라 그래프 간선 표시 여부를 결정해요. */
export function shouldShowGraphEdge(
  edge: Pick<PositionedTagEdge, 'backbone' | 'sameCluster' | 'kind'>,
  ctx: {
    lens: 'map' | 'orbit';
    zoomTier: GraphZoomTier;
    hasFocus: boolean;
    focusDepth: 0 | 1 | 2 | 3;
    isDragEdge: boolean;
  },
): boolean {
  if (ctx.lens === 'orbit') return true;
  if (ctx.isDragEdge || ctx.focusDepth === 1) return true;
  if (ctx.focusDepth === 2 && ctx.zoomTier !== 'macro') return true;
  if (ctx.zoomTier === 'detail' && (!ctx.hasFocus || edge.backbone)) return true;
  if (!ctx.hasFocus && ctx.zoomTier === 'balanced' && (edge.backbone || edge.sameCluster)) {
    return true;
  }
  if (!ctx.hasFocus && ctx.zoomTier === 'macro' && (edge.backbone || !edge.sameCluster)) {
    return true;
  }
  return false;
}

/** 군집 수채화 윤곽과 능선 라벨의 가시성 및 투명도를 결정해요(매크로 단일 허브 오라 포함). */
export function resolveClusterHullVisibility(
  cluster: {
    memberCount: number;
    totalClusterCount?: number;
    hasCategoryName: boolean;
    isFocusedCluster: boolean;
  },
  ctx: { lens: 'map' | 'orbit'; zoomTier: GraphZoomTier; hasFocus: boolean },
): {
  showHull: boolean;
  showCrestLabel: boolean;
  isSingleHub: boolean;
  bodyOpacity: number;
  crestOpacity: number;
} {
  if (ctx.lens === 'orbit') {
    return {
      showHull: false,
      showCrestLabel: false,
      isSingleHub: false,
      bodyOpacity: 0,
      crestOpacity: 0,
    };
  }
  const totalCount = cluster.totalClusterCount ?? cluster.memberCount;
  const isSingleHub = cluster.memberCount === 1;
  const showHull = cluster.memberCount >= 2 || totalCount >= 2 || cluster.hasCategoryName;
  const showCrestLabel = showHull && (!isSingleHub || cluster.hasCategoryName);
  const bodyOpacity = ctx.hasFocus
    ? cluster.isFocusedCluster
      ? 0.72
      : 0.2
    : isSingleHub
      ? 0.4
      : 0.62;
  const crestOpacity = ctx.hasFocus ? (cluster.isFocusedCluster ? 0.96 : 0.34) : 0.92;
  return { showHull, showCrestLabel, isSingleHub, bodyOpacity, crestOpacity };
}

/** 선택 태그 기준 연결선의 시각적 깊이(0: 전체 조망, 1: 1촌, 2: 2촌, 3: 배경)를 판정해요. */
export function resolveEdgeFocusDepth(
  sourceHop: number,
  targetHop: number,
  hasFocus: boolean,
): 0 | 1 | 2 | 3 {
  if (!hasFocus) return 0;
  if (sourceHop === 0 || targetHop === 0) return 1;
  if (Math.min(sourceHop, targetHop) === 1 && Math.max(sourceHop, targetHop) <= 2) return 2;
  return 3;
}

/** 확대 배율(scale)을 포함한 2D 그래프 카메라 좌표를 월드 경계 안으로 제한해요. */
export function clampScaledGraphCamera(
  tx: number,
  ty: number,
  scale: number,
  worldWidth: number,
  worldHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  minScale = GRAPH_MIN_SCALE,
  maxScale = GRAPH_MAX_SCALE,
): GraphCameraState {
  const safeScale = Math.max(minScale, Math.min(maxScale, scale));
  const scaledW = worldWidth * safeScale;
  const scaledH = worldHeight * safeScale;
  const clampedX =
    scaledW <= viewportWidth
      ? (viewportWidth - scaledW) / 2
      : Math.max(viewportWidth - scaledW, Math.min(0, tx));
  const clampedY =
    scaledH <= viewportHeight
      ? (viewportHeight - scaledH) / 2
      : Math.max(viewportHeight - scaledH, Math.min(0, ty));
  return { tx: clampedX, ty: clampedY, scale: safeScale };
}

/** 핀치 중심점이나 커서 좌표(focalX, focalY)를 고정한 채 부드럽게 확대·축소해요. */
export function zoomGraphCameraAtPoint(
  camera: GraphCameraState,
  focalX: number,
  focalY: number,
  nextScale: number,
  worldWidth: number,
  worldHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  minScale = GRAPH_MIN_SCALE,
  maxScale = GRAPH_MAX_SCALE,
): GraphCameraState {
  const targetScale = Math.max(minScale, Math.min(maxScale, nextScale));
  const curScale = Math.max(0.01, camera.scale);
  const worldX = (focalX - camera.tx) / curScale;
  const worldY = (focalY - camera.ty) / curScale;
  return clampScaledGraphCamera(
    focalX - worldX * targetScale,
    focalY - worldY * targetScale,
    targetScale,
    worldWidth,
    worldHeight,
    viewportWidth,
    viewportHeight,
    minScale,
    maxScale,
  );
}

/** 특정 노드가 현재 확대 배율에서 화면 정중앙에 오도록 카메라 목표를 계산해요. */
export function centerCameraOnNodeScaled(
  node: { x: number; y: number },
  scale: number,
  worldWidth: number,
  worldHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  minScale = GRAPH_MIN_SCALE,
): GraphCameraState {
  const safeScale = Math.max(minScale, Math.min(GRAPH_MAX_SCALE, scale));
  return clampScaledGraphCamera(
    viewportWidth / 2 - node.x * safeScale,
    viewportHeight / 2 - node.y * safeScale,
    safeScale,
    worldWidth,
    worldHeight,
    viewportWidth,
    viewportHeight,
    minScale,
  );
}

/** 좌상단 기준 카메라(tx, ty, scale)를 React Native 중앙 기준 transform 좌표로 변환해요. */
export function toCenterOriginTranslate(
  camera: GraphCameraState,
  worldWidth: number,
  worldHeight: number,
): { x: number; y: number; scale: number } {
  return {
    x: camera.tx - (worldWidth * (1 - camera.scale)) / 2,
    y: camera.ty - (worldHeight * (1 - camera.scale)) / 2,
    scale: camera.scale,
  };
}

/** 2D 그래프 캔버스 카메라 좌표를 가상 월드 경계 안으로 안전하게 제한해요. */
export function clampGraphCamera(
  rawX: number,
  rawY: number,
  worldWidth: number,
  worldHeight: number,
  viewportWidth: number,
  viewportHeight: number,
): { x: number; y: number } {
  const clamped = clampScaledGraphCamera(
    rawX,
    rawY,
    1,
    worldWidth,
    worldHeight,
    viewportWidth,
    viewportHeight,
  );
  return { x: clamped.tx, y: clamped.ty };
}

/** 특정 노드가 그래프 뷰포트 정중앙에 오도록 카메라 목표 좌표를 구해요. */
export function centerCameraOnNode(
  node: { x: number; y: number },
  worldWidth: number,
  worldHeight: number,
  viewportWidth: number,
  viewportHeight: number,
): { x: number; y: number } {
  const centered = centerCameraOnNodeScaled(
    node,
    1,
    worldWidth,
    worldHeight,
    viewportWidth,
    viewportHeight,
  );
  return { x: centered.tx, y: centered.ty };
}

export function layoutHashtagGraph(
  nodes: readonly TagNode[],
  options: LayoutHashtagGraphOptions,
): {
  nodes: PositionedTagNode[];
  edges: PositionedTagEdge[];
  clusters: PositionedClusterRegion[];
  totalCount: number;
  hiddenCount: number;
} {
  const {
    width,
    height,
    focusTag,
    maxHops,
    maxNodes,
    matchedTags,
    activeCluster,
    backboneOnly = false,
  } = options;
  if (!nodes.length || width <= 0 || height <= 0) {
    return { nodes: [], edges: [], clusters: [], totalCount: nodes.length, hiddenCount: 0 };
  }
  const hops = computeHopDistances(nodes, focusTag);
  const {
    nodes: visible,
    totalCount,
    hiddenCount,
  } = selectVisibleTagNodes(nodes, {
    focusTag,
    maxNodes,
    maxHops,
    matchedTags,
    activeCluster,
  });
  if (!visible.length) {
    return { nodes: [], edges: [], clusters: [], totalCount, hiddenCount };
  }

  const ordered = [...visible].sort((a, b) =>
    a.tag === focusTag
      ? -1
      : b.tag === focusTag
        ? 1
        : b.weight - a.weight ||
          b.items.length - a.items.length ||
          a.tag.localeCompare(b.tag, 'ko'),
  );

  // 군집별 멤버 수와 대표 허브 태그를 먼저 계산해 군집 크기 비례 배치를 준비해요.
  const clusterMembers = new Map<number, TagNode[]>();
  for (const node of ordered) {
    const list = clusterMembers.get(node.cluster) ?? [];
    list.push(node);
    clusterMembers.set(node.cluster, list);
  }
  const clusterHubTag = new Map<number, string>();
  for (const [cid, members] of clusterMembers) {
    const hasConnectedMember = members.some(
      (m) => m.links.size > 0 || (m.semanticLinks?.size ?? 0) > 0 || Boolean(m.categoryName),
    );
    if (!hasConnectedMember) continue;
    const hub = [...members].sort(
      (a, b) => b.weight - a.weight || b.items.length - a.items.length,
    )[0];
    if (hub) clusterHubTag.set(cid, hub.tag);
  }
  if (clusterHubTag.size === 0 && ordered[0]) {
    clusterHubTag.set(ordered[0].cluster, ordered[0].tag);
  }

  const [cx, cy, initAngle] = [width / 2, height / 2, Math.PI * (3 - Math.sqrt(5))];
  const distinctClusters = [...clusterMembers.entries()].sort((a, b) => {
    const aFocus = focusTag && a[1].some((n) => n.tag === focusTag) ? 1 : 0;
    const bFocus = focusTag && b[1].some((n) => n.tag === focusTag) ? 1 : 0;
    return bFocus - aFocus || b[1].length - a[1].length || a[0] - b[0];
  });
  const useCluster =
    distinctClusters.length >= 2 && (maxHops === undefined || !Number.isFinite(maxHops));

  const clusterTargets = new Map<number, { cx: number; cy: number; rx: number; ry: number }>();
  if (useCluster) {
    const ringClusters =
      distinctClusters.length >= 4 ? distinctClusters.slice(1) : distinctClusters;
    if (distinctClusters.length >= 4) {
      // 가장 큰(또는 선택된) 핵심 군집을 중앙에 두고, 나머지 군집을 외곽 별자리로 둘러 배치해요.
      clusterTargets.set(distinctClusters[0][0], {
        cx,
        cy,
        rx: width * 0.12,
        ry: height * 0.12,
      });
    }
    const baseAngle = ringClusters.length === 2 && width >= height ? Math.PI : -Math.PI / 2;
    ringClusters.forEach(([cid], idx) => {
      const angle = baseAngle + (idx / Math.max(1, ringClusters.length)) * 2 * Math.PI;
      const spreadX = distinctClusters.length >= 4 ? 0.32 : 0.27;
      const spreadY = distinctClusters.length >= 4 ? 0.3 : 0.25;
      clusterTargets.set(cid, {
        cx: cx + Math.cos(angle) * width * spreadX,
        cy: cy + Math.sin(angle) * height * spreadY,
        rx: width * 0.1,
        ry: height * 0.1,
      });
    });
  }

  const displayTiers = computeNodeDisplayTiers(ordered);

  type SimNode = PositionedTagNode & { vx: number; vy: number; deg: number; repel: number };
  const clusterSeenIdx = new Map<number, number>();
  const simNodes: SimNode[] = ordered.map((node, i) => {
    const linkTotal = node.links.size + (node.semanticLinks?.size ?? 0);
    const isHub = clusterHubTag.get(node.cluster) === node.tag;
    const radius = Math.min(
      20,
      9.5 +
        Math.sqrt(node.items.length) * 2.4 +
        Math.min(2.6, linkTotal * 0.35) +
        (isHub ? 1.5 : 0),
    );
    const labelWidth = estimateLabelWidth(node.tag);
    const target = clusterTargets.get(node.cluster);
    const memberIdx = clusterSeenIdx.get(node.cluster) ?? 0;
    clusterSeenIdx.set(node.cluster, memberIdx + 1);

    let x: number;
    let y: number;
    if (useCluster && target) {
      const orbitR = isHub ? 0 : 28 + 20 * Math.sqrt(memberIdx);
      const theta = memberIdx * initAngle;
      x = target.cx + orbitR * Math.cos(theta) * (width > height * 1.15 ? 1.18 : 1);
      y = target.cy + orbitR * Math.sin(theta);
    } else {
      const r = node.tag === focusTag ? 0 : 14 * Math.sqrt(0.5 + i);
      x = cx + r * Math.cos(i * initAngle) * (width > height * 1.2 ? 1.3 : 1);
      y = cy + r * Math.sin(i * initAngle);
    }
    return {
      ...node,
      radius,
      hop: hops.get(node.tag) ?? Infinity,
      isHub,
      labelWidth,
      displayTier: displayTiers.get(node.tag) ?? 'detail',
      x,
      y,
      vx: 0,
      vy: 0,
      deg: Math.max(1, linkTotal),
      repel: -270 * (1 + 0.08 * linkTotal),
    };
  });

  const simMap = new Map(simNodes.map((n) => [n.tag, n]));
  const edges = buildHashtagEdges(visible);
  const simLinks = edges.flatMap((edge) => {
    const source = simMap.get(edge.source),
      target = simMap.get(edge.target);
    if (!source || !target) return [];
    const sameCluster = source.cluster === target.cluster;
    const baseDist =
      edge.kind === 'semantic'
        ? Math.max(66, 118 - (edge.similarity ?? 0.65) * 44)
        : Math.max(70, 122 - edge.weight * 8);
    // 서로 다른 군집을 잇는 다리 간선은 길이를 넉넉히 두고 인력을 줄여 군집 헤일로가 늘어지지 않게 해요.
    const clusterFactor = useCluster && !sameCluster ? 1.55 : 0.92;
    const bridgeStrengthScale = useCluster && !sameCluster ? 0.24 : 1;
    return [
      {
        source,
        target,
        bias: source.deg / (source.deg + target.deg),
        strength:
          Math.min(
            1,
            (1 / Math.min(source.deg, target.deg)) * (1 + Math.min(1.5, (edge.weight - 1) * 0.25)),
          ) * bridgeStrengthScale,
        distance: baseDist * clusterFactor * Math.min(1.3, Math.max(0.82, width / 480)),
      },
    ];
  });

  const [padX, padTop, padBottom] = [
    Math.min(width / 2 - 4, 66),
    Math.min(height / 2 - 4, 48),
    Math.min(height / 2 - 4, 58),
  ];
  const [usableW, usableH] = [
    Math.max(1, width - padX * 2),
    Math.max(1, height - padTop - padBottom),
  ];
  const spaceScale = Math.min(
    1.15,
    Math.max(0.68, Math.sqrt((usableW * usableH) / (simNodes.length * 6400))),
  );
  const [extraX, extraY] = [14 * spaceScale, 30 * spaceScale];
  let seed = 1337;
  const jiggle = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff - 0.5) * 1e-4;
  };
  const resolveCollisions = (strength: number) => {
    for (let i = 0; i < simNodes.length; i++)
      for (let j = i + 1; j < simNodes.length; j++) {
        const a = simNodes[i],
          b = simNodes[j];
        const dx = a.x + a.vx - (b.x + b.vx) || jiggle(),
          dy = a.y + a.vy - (b.y + b.vy) || jiggle();
        // 라벨 너비를 반영해 한글 해시태그 알약끼리 겹치지 않게 밀어내요.
        const minDx =
          Math.max(a.radius + b.radius + 26, (a.labelWidth + b.labelWidth) / 2) + extraX;
        const minDy = a.radius + b.radius + extraY;
        const norm = (dx * dx) / (minDx * minDx) + (dy * dy) / (minDy * minDy);
        if (norm < 1) {
          const push = ((1 - Math.sqrt(norm)) / (Math.sqrt(norm) || 1e-6)) * strength;
          const rA = a.radius * a.radius,
            rB = b.radius * b.radius,
            share = rB / (rA + rB);
          a.vx += dx * push * share;
          a.vy += dy * push * share;
          b.vx -= dx * push * (1 - share);
          b.vy -= dy * push * (1 - share);
        }
      }
  };

  let alpha = 1;
  const alphaDecay = 1 - Math.pow(0.001, 1 / 160);
  for (let iter = 0; iter < 160; iter++) {
    alpha += (0 - alpha) * alphaDecay;
    for (let i = 0; i < simNodes.length; i++)
      for (let j = i + 1; j < simNodes.length; j++) {
        const a = simNodes[i],
          b = simNodes[j];
        const dx = b.x - a.x || jiggle(),
          dy = b.y - a.y || jiggle(),
          inv = alpha / Math.max(30, dx * dx + dy * dy);
        // 서로 다른 군집 노드 간 반발력을 조금 더 높여 군집 경계를 선명하게 만들어요.
        const crossBoost = useCluster && a.cluster !== b.cluster ? 1.35 : 1;
        const wA = b.repel * crossBoost * inv,
          wB = a.repel * crossBoost * inv;
        a.vx += dx * wA;
        a.vy += dy * wA;
        b.vx -= dx * wB;
        b.vy -= dy * wB;
      }
    for (const { source, target, bias, strength, distance } of simLinks) {
      const dx = target.x + target.vx - source.x - source.vx || jiggle(),
        dy = target.y + target.vy - source.y - source.vy || jiggle();
      const dist = Math.hypot(dx, dy) || 1e-6,
        f = ((dist - distance) / dist) * alpha * strength;
      target.vx -= dx * f * bias;
      target.vy -= dy * f * bias;
      source.vx += dx * f * (1 - bias);
      source.vy += dy * f * (1 - bias);
    }
    for (const node of simNodes) {
      const target = useCluster ? clusterTargets.get(node.cluster) : undefined;
      if (target) {
        const anchorPull = node.isHub ? 0.17 : 0.14;
        node.vx += (target.cx - node.x) * anchorPull * alpha;
        node.vy += (target.cy - node.y) * anchorPull * alpha;
      } else {
        const pull = node.tag === focusTag ? 2.2 : node.hop === Infinity ? 1.5 : 1;
        node.vx += (cx - node.x) * (width > height * 1.2 ? 0.025 : 0.075) * pull * alpha;
        node.vy += (cy - node.y) * (height > width ? 0.045 : 0.08) * pull * alpha;
      }
      if (node.x < padX) node.vx += (padX - node.x) * 0.25;
      else if (node.x > width - padX) node.vx += (width - padX - node.x) * 0.25;
      if (node.y < padTop) node.vy += (padTop - node.y) * 0.25;
      else if (node.y > height - padBottom) node.vy += (height - padBottom - node.y) * 0.25;
    }
    resolveCollisions(0.68);
    for (const n of simNodes) {
      n.vx *= 0.6;
      n.vy *= 0.6;
      n.x += n.vx;
      n.y += n.vy;
    }
  }

  const xs = simNodes.map((n) => n.x),
    ys = simNodes.map((n) => n.y);
  const [minX, maxX, minY, maxY] = [
    Math.min(...xs),
    Math.max(...xs),
    Math.min(...ys),
    Math.max(...ys),
  ];
  const fitScale =
    simNodes.length === 1
      ? 1
      : Math.min(1, usableW / Math.max(1, maxX - minX), usableH / Math.max(1, maxY - minY));
  for (const n of simNodes) {
    n.x = cx + (n.x - (minX + maxX) / 2) * fitScale;
    n.y = padTop + usableH / 2 + (n.y - (minY + maxY) / 2) * fitScale;
    n.vx = 0;
    n.vy = 0;
  }
  for (let pass = 0; pass < 40; pass++) {
    resolveCollisions(0.48);
    for (const n of simNodes) {
      n.vx *= 0.5;
      n.vy *= 0.5;
      n.x = Math.max(padX, Math.min(width - padX, n.x + n.vx));
      n.y = Math.max(padTop, Math.min(height - padBottom, n.y + n.vy));
    }
  }

  const positionedNodes: PositionedTagNode[] = simNodes.map(
    ({ vx: _vx, vy: _vy, deg: _deg, repel: _repel, ...rest }) => rest,
  );
  const finalMap = new Map(positionedNodes.map((n) => [n.tag, n]));

  // 각 군집의 실제 노드 좌표로 배경 영역(별자리 헤일로)과 대표 라벨을 계산해요.
  const clusterGroups = new Map<number, PositionedTagNode[]>();
  for (const node of positionedNodes) {
    if (node.links.size === 0 && (node.semanticLinks?.size ?? 0) === 0 && !node.categoryName) {
      continue;
    }
    const list = clusterGroups.get(node.cluster) ?? [];
    list.push(node);
    clusterGroups.set(node.cluster, list);
  }
  const clusters: PositionedClusterRegion[] = [...clusterGroups.entries()]
    .map(([cid, members]) => {
      const hub = members.find((n) => n.isHub) ?? members[0];
      const categoryName = members.find((n) => n.categoryName)?.categoryName;
      const cMinX = Math.min(...members.map((n) => n.x - n.labelWidth / 2));
      const cMaxX = Math.max(...members.map((n) => n.x + n.labelWidth / 2));
      const cMinY = Math.min(...members.map((n) => n.y - n.radius - 10));
      const cMaxY = Math.max(...members.map((n) => n.y + n.radius + 26));
      return {
        id: cid,
        label: categoryName ?? hub.tag,
        hubTag: hub.tag,
        ...(categoryName ? { categoryName } : {}),
        x: (cMinX + cMaxX) / 2,
        y: (cMinY + cMaxY) / 2,
        rx: Math.max(60, (cMaxX - cMinX) / 2 + 22),
        ry: Math.max(50, (cMaxY - cMinY) / 2 + 22),
        count: members.length,
      };
    })
    .sort((a, b) => b.count - a.count || a.id - b.id);

  const topEdge = new Map<string, string>(),
    bestScore = new Map<string, number>();
  for (const edge of edges) {
    const s = finalMap.get(edge.source),
      t = finalMap.get(edge.target);
    if (!s || !t) continue;
    if (edge.weight * 1000 + t.items.length > (bestScore.get(edge.source) ?? -1)) {
      bestScore.set(edge.source, edge.weight * 1000 + t.items.length);
      topEdge.set(edge.source, edge.key);
    }
    if (edge.weight * 1000 + s.items.length > (bestScore.get(edge.target) ?? -1)) {
      bestScore.set(edge.target, edge.weight * 1000 + s.items.length);
      topEdge.set(edge.target, edge.key);
    }
  }
  const hasFocus = Boolean(focusTag && finalMap.has(focusTag));
  const positionedEdges = edges.flatMap((edge) => {
    const s = finalMap.get(edge.source),
      t = finalMap.get(edge.target);
    if (!s || !t) return [];
    const active = Boolean(focusTag && (edge.source === focusTag || edge.target === focusTag));
    const sameCluster = s.cluster === t.cluster;
    const focusDepth = resolveEdgeFocusDepth(s.hop, t.hop, hasFocus);
    const backbone =
      active ||
      edge.weight >= 1.6 ||
      (edge.kind === 'semantic' && (edge.similarity ?? 0) >= 0.84) ||
      topEdge.get(edge.source) === edge.key ||
      topEdge.get(edge.target) === edge.key;
    return !backboneOnly || backbone
      ? [{ ...edge, x1: s.x, y1: s.y, x2: t.x, y2: t.y, active, backbone, sameCluster, focusDepth }]
      : [];
  });
  return { nodes: positionedNodes, edges: positionedEdges, clusters, totalCount, hiddenCount };
}

export type NodePositionMap = Readonly<Record<string, { x: number; y: number }>>;

/** 실기기 한 손 엄지 탭의 미세 흔들림(3~7px)과 의도된 노드 드래그를 구분하는 화면 픽셀 임계값이에요. */
export const NODE_DRAG_SLOP = 8;

/** 캔버스 배경 탭/더블탭과 1손 팬 드래그를 구분하는 화면 픽셀 임계값이에요. */
export const CANVAS_PAN_SLOP = 8;

/** 노드 드래그 좌표를 캔버스 안전 여백 안으로 보정해요. */
export function clampNodePosition(
  x: number,
  y: number,
  bounds: {
    worldWidth: number;
    worldHeight: number;
    labelWidth: number;
    radius: number;
    padX?: number;
    padY?: number;
  },
): { x: number; y: number } {
  const rawPadX = bounds.padX ?? Math.max(48, bounds.labelWidth / 2 + 12);
  const rawPadY = bounds.padY ?? Math.max(44, bounds.radius + 26);
  const padX = Math.min(bounds.worldWidth / 2, rawPadX);
  const padY = Math.min(bounds.worldHeight / 2, rawPadY);
  return {
    x: bounds.worldWidth > 0 ? Math.max(padX, Math.min(bounds.worldWidth - padX, x)) : x,
    y: bounds.worldHeight > 0 ? Math.max(padY, Math.min(bounds.worldHeight - padY, y)) : y,
  };
}

/**
 * 노드 터치 이동이 임계값(NODE_DRAG_SLOP)을 넘었을 때만 드래그로 승격하고
 * 현재 줌 배율(scale)과 월드 경계를 반영한 다음 좌표를 계산해요.
 */
export function resolveNodeDragUpdate(
  start: { x: number; y: number },
  delta: { dx: number; dy: number },
  scale: number,
  alreadyDragging: boolean,
  bounds: {
    worldWidth: number;
    worldHeight: number;
    labelWidth: number;
    radius: number;
    padX?: number;
    padY?: number;
  },
  slop = NODE_DRAG_SLOP,
): { isDragging: boolean; position: { x: number; y: number } | null } {
  if (!alreadyDragging && Math.hypot(delta.dx, delta.dy) < slop) {
    return { isDragging: false, position: null };
  }
  const safeScale = Math.max(0.1, scale);
  const next = clampNodePosition(start.x + delta.dx / safeScale, start.y + delta.dy / safeScale, bounds);
  return { isDragging: true, position: next };
}

/** 사용자가 드래그해 옮긴 노드 좌표를 경계 안으로 보정하고, 변경되지 않은 노드·간선 참조를 보존해요. */
export function applyNodePositionOverrides(
  nodes: readonly PositionedTagNode[],
  edges: readonly PositionedTagEdge[],
  overrides: NodePositionMap,
  width: number,
  height: number,
  padByTag?: ReadonlyMap<string, { padX: number; padY: number }>,
): { nodes: PositionedTagNode[]; edges: PositionedTagEdge[] } {
  const overrideKeys = Object.keys(overrides);
  if (overrideKeys.length === 0) {
    return { nodes: nodes as PositionedTagNode[], edges: edges as PositionedTagEdge[] };
  }

  let anyNodeChanged = false;
  const nextNodes = nodes.map((node) => {
    const custom = overrides[node.tag];
    if (!custom) return node;
    const customPad = padByTag?.get(node.tag);
    const clamped = clampNodePosition(custom.x, custom.y, {
      worldWidth: width,
      worldHeight: height,
      labelWidth: node.labelWidth,
      radius: node.radius,
      padX: customPad?.padX,
      padY: customPad?.padY,
    });
    if (clamped.x === node.x && clamped.y === node.y) return node;
    anyNodeChanged = true;
    return { ...node, x: clamped.x, y: clamped.y };
  });

  if (!anyNodeChanged) {
    return { nodes: nodes as PositionedTagNode[], edges: edges as PositionedTagEdge[] };
  }

  const nodeMap = new Map(nextNodes.map((n) => [n.tag, n]));
  const nextEdges = edges.map((edge) => {
    const s = nodeMap.get(edge.source);
    const t = nodeMap.get(edge.target);
    if (!s || !t) return edge;
    if (edge.x1 === s.x && edge.y1 === s.y && edge.x2 === t.x && edge.y2 === t.y) return edge;
    return { ...edge, x1: s.x, y1: s.y, x2: t.x, y2: t.y };
  });

  return { nodes: nextNodes, edges: nextEdges };
}

/** 60fps 단일 노드 드래그 중 이동한 1개 노드와 연결 간선만 새 객체로 만들고 나머지 N-1개 참조를 보존해요. */
export function applySingleNodeOverride(
  nodes: readonly PositionedTagNode[],
  edges: readonly PositionedTagEdge[],
  tag: string,
  x: number,
  y: number,
  width: number,
  height: number,
): { nodes: PositionedTagNode[]; edges: PositionedTagEdge[] } {
  let movedNode: PositionedTagNode | null = null;
  let nodeChanged = false;
  const nextNodes = nodes.map((node) => {
    if (node.tag !== tag) return node;
    const clamped = clampNodePosition(x, y, {
      worldWidth: width,
      worldHeight: height,
      labelWidth: node.labelWidth,
      radius: node.radius,
    });
    if (clamped.x === node.x && clamped.y === node.y) {
      movedNode = node;
      return node;
    }
    nodeChanged = true;
    movedNode = { ...node, x: clamped.x, y: clamped.y };
    return movedNode;
  });

  if (!nodeChanged || !movedNode) {
    return { nodes: nodes as PositionedTagNode[], edges: edges as PositionedTagEdge[] };
  }

  const target: PositionedTagNode = movedNode;
  const nextEdges = edges.map((edge) => {
    if (edge.source === tag) {
      return edge.x1 === target.x && edge.y1 === target.y
        ? edge
        : { ...edge, x1: target.x, y1: target.y };
    }
    if (edge.target === tag) {
      return edge.x2 === target.x && edge.y2 === target.y
        ? edge
        : { ...edge, x2: target.x, y2: target.y };
    }
    return edge;
  });

  return { nodes: nextNodes, edges: nextEdges };
}

export type DomainArcSegment = {
  kind: TagGraphItemKind;
  count: number;
  ratio: number;
  startDeg: number;
  endDeg: number;
};

export type DomainArcBreakdown = {
  eventCount: number;
  taskCount: number;
  docCount: number;
  totalCount: number;
  isCrossDomain: boolean;
  segments: readonly DomainArcSegment[];
};

/**
 * 하나의 해시태그에 연결된 항목을 일정(event), 할 일(task), 세션 문서(document) 비율로 분해해
 * Dual-Arc 도넛 링의 시작/끝 각도(12시 기준 시계 방향)를 계산해요.
 */
export function computeDomainArcBreakdown(
  items: readonly CalendarTagItem[],
  options?: { gapDeg?: number; minSweep?: number },
): DomainArcBreakdown {
  let eventCount = 0;
  let taskCount = 0;
  let docCount = 0;
  for (const item of items) {
    if (item.kind === 'document') docCount += 1;
    else if (item.kind === 'task') taskCount += 1;
    else eventCount += 1;
  }
  const totalCount = eventCount + taskCount + docCount;
  const isCrossDomain = eventCount + taskCount > 0 && docCount > 0;
  if (totalCount === 0) {
    return { eventCount, taskCount, docCount, totalCount, isCrossDomain, segments: [] };
  }

  const active: { kind: TagGraphItemKind; count: number }[] = [];
  if (eventCount > 0) active.push({ kind: 'event', count: eventCount });
  if (taskCount > 0) active.push({ kind: 'task', count: taskCount });
  if (docCount > 0) active.push({ kind: 'document', count: docCount });

  if (active.length === 1) {
    return {
      eventCount,
      taskCount,
      docCount,
      totalCount,
      isCrossDomain,
      segments: [
        {
          kind: active[0].kind,
          count: active[0].count,
          ratio: 1,
          startDeg: 0,
          endDeg: 360,
        },
      ],
    };
  }

  const gapDeg = options?.gapDeg ?? 14;
  const minSweep = options?.minSweep ?? 18;
  const available = 360 - gapDeg * active.length;
  const rawSweeps = active.map((entry) => Math.max(minSweep, (entry.count / totalCount) * available));
  const rawTotal = rawSweeps.reduce((acc, v) => acc + v, 0);
  const scale = rawTotal > 0 ? available / rawTotal : 1;

  // 12시 교차 다이아몬드 노치가 깔끔한 여백 위에 놓이도록 gapDeg/2에서 시작해요.
  let cursor = gapDeg / 2;
  const segments: DomainArcSegment[] = active.map((entry, idx) => {
    const sweep = rawSweeps[idx] * scale;
    const startDeg = Number(cursor.toFixed(2));
    const endDeg = Number((cursor + sweep).toFixed(2));
    cursor += sweep + gapDeg;
    return {
      kind: entry.kind,
      count: entry.count,
      ratio: entry.count / totalCount,
      startDeg,
      endDeg,
    };
  });

  return { eventCount, taskCount, docCount, totalCount, isCrossDomain, segments };
}

function roundCoord(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * 12시(0도) 시계 방향 기준으로 명시적 SVG 원호 경로(`M ... A ...`)를 생성해요.
 * Android Skia의 음수 strokeDashoffset 및 rotate(-90) 호환성 문제를 피하기 위해 직접 삼각함수로 그려요.
 */
export function buildSvgArcPath(
  cx: number,
  cy: number,
  radius: number,
  startDeg: number,
  endDeg: number,
): string {
  if (
    !Number.isFinite(cx) ||
    !Number.isFinite(cy) ||
    !Number.isFinite(radius) ||
    radius <= 0 ||
    !Number.isFinite(startDeg) ||
    !Number.isFinite(endDeg) ||
    endDeg <= startDeg
  ) {
    return '';
  }
  const sweep = Math.min(359.5, endDeg - startDeg);
  const startRad = ((startDeg - 90) * Math.PI) / 180;
  const endRad = ((startDeg + sweep - 90) * Math.PI) / 180;
  const x1 = roundCoord(cx + radius * Math.cos(startRad));
  const y1 = roundCoord(cy + radius * Math.sin(startRad));
  const x2 = roundCoord(cx + radius * Math.cos(endRad));
  const y2 = roundCoord(cy + radius * Math.sin(endRad));
  const largeArc = sweep > 180 ? 1 : 0;
  const r = roundCoord(radius);
  return `M ${x1} ${y1} A ${r} ${r} 0 ${largeArc} 1 ${x2} ${y2}`;
}

// 유기적 군집 윤곽 샘플링용 12방위 사전 계산 삼각함수 테이블(렌더당 cos/sin 호출 0회)
const HULL_SAMPLE_COUNT = 12;
const HULL_COS_LUT = Float64Array.from({ length: HULL_SAMPLE_COUNT }, (_, i) =>
  Math.cos((i / HULL_SAMPLE_COUNT) * Math.PI * 2),
);
const HULL_SIN_LUT = Float64Array.from({ length: HULL_SAMPLE_COUNT }, (_, i) =>
  Math.sin((i / HULL_SAMPLE_COUNT) * Math.PI * 2),
);

export type OrganicHullMember = {
  x: number;
  y: number;
  radius: number;
  labelWidth: number;
};

export type OrganicClusterHull = {
  path: string;
  auraPath: string;
  cx: number;
  cy: number;
  topAnchor: { x: number; y: number };
};

type Point2D = { x: number; y: number };

function cross2D(o: Point2D, a: Point2D, b: Point2D): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

function monotoneConvexHull(points: readonly Point2D[]): Point2D[] {
  if (points.length <= 3) return [...points];
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const lower: Point2D[] = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross2D(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper: Point2D[] = [];
  for (let i = sorted.length - 1; i >= 0; i -= 1) {
    const p = sorted[i];
    while (upper.length >= 2 && cross2D(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return [...lower, ...upper];
}

function closedCatmullRomToSvgPath(pts: readonly Point2D[], tension: number): string {
  const n = pts.length;
  if (n < 3) return '';
  const k = tension / 6;
  const parts: string[] = [`M ${roundCoord(pts[0].x)} ${roundCoord(pts[0].y)}`];
  for (let i = 0; i < n; i += 1) {
    const p0 = pts[(i - 1 + n) % n];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % n];
    const p3 = pts[(i + 2) % n];
    const cp1x = p1.x + (p2.x - p0.x) * k;
    const cp1y = p1.y + (p2.y - p0.y) * k;
    const cp2x = p2.x - (p3.x - p1.x) * k;
    const cp2y = p2.y - (p3.y - p1.y) * k;
    parts.push(
      `C ${roundCoord(cp1x)} ${roundCoord(cp1y)} ${roundCoord(cp2x)} ${roundCoord(cp2y)} ${roundCoord(p2.x)} ${roundCoord(p2.y)}`,
    );
  }
  parts.push('Z');
  return parts.join(' ');
}

function buildSmoothedHullLoop(
  members: readonly OrganicHullMember[],
  padX: number,
  padY: number,
  extraExpand: number,
): Point2D[] {
  const cloud: Point2D[] = [];
  for (const m of members) {
    const rx = Math.max(m.radius + padX, m.labelWidth / 2 + 12) + extraExpand;
    const ryTop = m.radius + padY + extraExpand;
    const ryBottom = m.radius + 22 + padY * 0.65 + extraExpand;
    for (let k = 0; k < HULL_SAMPLE_COUNT; k += 1) {
      const sinV = HULL_SIN_LUT[k];
      cloud.push({
        x: m.x + rx * HULL_COS_LUT[k],
        y: m.y + (sinV < 0 ? ryTop : ryBottom) * sinV,
      });
    }
  }

  let hull = monotoneConvexHull(cloud);
  if (hull.length < 3) return hull;

  // 긴 변의 중점을 바깥쪽으로 살짝 부풀려 유기적 수채화 섬 형태를 만들어요.
  let cx = 0;
  let cy = 0;
  for (const p of hull) {
    cx += p.x;
    cy += p.y;
  }
  cx /= hull.length;
  cy /= hull.length;

  const subdivided: Point2D[] = [];
  for (let i = 0; i < hull.length; i += 1) {
    const a = hull[i];
    const b = hull[(i + 1) % hull.length];
    subdivided.push(a);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len > 48) {
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      // 외향 법선 방향 판정 (중심에서 바깥으로)
      let nx = dy / len;
      let ny = -dx / len;
      if (nx * (mx - cx) + ny * (my - cy) < 0) {
        nx = -nx;
        ny = -ny;
      }
      const bow = Math.min(9, len * 0.075);
      subdivided.push({ x: mx + nx * bow, y: my + ny * bow });
    }
  }
  hull = subdivided;

  // 2회 라플라시안 스무딩으로 각진 모서리를 부드럽게 다듬어요.
  for (let pass = 0; pass < 2; pass += 1) {
    const n = hull.length;
    const next: Point2D[] = new Array(n);
    for (let i = 0; i < n; i += 1) {
      const prev = hull[(i - 1 + n) % n];
      const curr = hull[i];
      const after = hull[(i + 1) % n];
      next[i] = {
        x: prev.x * 0.2 + curr.x * 0.6 + after.x * 0.2,
        y: prev.y * 0.2 + curr.y * 0.6 + after.y * 0.2,
      };
    }
    hull = next;
  }
  return hull;
}

/**
 * 군집 소속 노드 좌표와 라벨 폭을 바탕으로 닫힌 Catmull-Rom 유기적 영역(본체 + 외곽 오라)과
 * 상단 군집 이름 앵커(`topAnchor`)를 계산해요.
 */
export function buildOrganicClusterHullPath(
  members: readonly OrganicHullMember[],
  options: { padX?: number; padY?: number; extraExpand?: number; tension?: number } = {},
): OrganicClusterHull {
  if (members.length === 0) {
    return { path: '', auraPath: '', cx: 0, cy: 0, topAnchor: { x: 0, y: 0 } };
  }
  const padX = options.padX ?? 24;
  const padY = options.padY ?? 26;
  const baseExpand = options.extraExpand ?? 0;
  const tension = options.tension ?? 1.0;

  let cx = 0;
  let cy = 0;
  for (const m of members) {
    cx += m.x;
    cy += m.y;
  }
  cx /= members.length;
  cy /= members.length;

  const innerLoop = buildSmoothedHullLoop(members, padX, padY, baseExpand);
  const outerLoop = buildSmoothedHullLoop(members, padX, padY, baseExpand + 7);
  const path = closedCatmullRomToSvgPath(innerLoop, tension);
  const auraPath = closedCatmullRomToSvgPath(outerLoop, tension);

  // 최상단 능선 지점(topAnchor)을 찾되 군집 중심 X쪽으로 부드럽게 끌어 라벨 이탈을 방지해요.
  let topPoint = innerLoop[0] ?? { x: cx, y: cy };
  for (const p of innerLoop) {
    if (p.y < topPoint.y) topPoint = p;
  }
  const topAnchor = {
    x: roundCoord(topPoint.x * 0.65 + cx * 0.35),
    y: roundCoord(topPoint.y),
  };

  return {
    path,
    auraPath,
    cx: roundCoord(cx),
    cy: roundCoord(cy),
    topAnchor,
  };
}

/**
 * 두 노드를 잇는 부드러운 2차 베지어 곡선(`M x1 y1 Q qx qy x2 y2`)을 생성해요.
 * 같은 군집 내부 선은 군집 중심쪽으로 살짝 모이고, 교차·의미 선은 완만한 호를 그려요.
 */
export function buildCurvedEdgePath(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  options: {
    centroid?: { x: number; y: number };
    sameCluster?: boolean;
    isSemantic?: boolean;
    edgeIndex?: number;
  } = {},
): string {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const dist = Math.hypot(dx, dy);
  if (!Number.isFinite(dist) || dist < 1e-3) return '';

  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2;
  const nx = -dy / dist;
  const ny = dx / dist;
  const sign = (options.edgeIndex ?? 0) % 2 === 0 ? 1 : -1;

  let qx: number;
  let qy: number;
  if (options.sameCluster && options.centroid) {
    const vx = options.centroid.x - mx;
    const vy = options.centroid.y - my;
    const perpMag = Math.abs(vx * nx + vy * ny);
    if (perpMag < 6) {
      const fallbackBow = Math.min(12, dist * 0.1) * sign;
      qx = mx + nx * fallbackBow;
      qy = my + ny * fallbackBow;
    } else {
      const pull = 0.24;
      const maxOffset = Math.min(36, dist * 0.34);
      const rawOx = vx * pull;
      const rawOy = vy * pull;
      const rawLen = Math.hypot(rawOx, rawOy);
      const scale = rawLen > maxOffset ? maxOffset / rawLen : 1;
      qx = mx + rawOx * scale;
      qy = my + rawOy * scale;
    }
  } else {
    const ratio = options.isSemantic ? 0.16 : 0.13;
    const bow = Math.min(26, Math.max(8, dist * ratio)) * sign;
    qx = mx + nx * bow;
    qy = my + ny * bow;
  }

  return `M ${roundCoord(x1)} ${roundCoord(y1)} Q ${roundCoord(qx)} ${roundCoord(qy)} ${roundCoord(x2)} ${roundCoord(y2)}`;
}

export type EgoOrbitLayout = {
  nodes: PositionedTagNode[];
  edges: PositionedTagEdge[];
  rings: { cx: number; cy: number; r1: number; r2: number };
  centerTag: string;
  ring1Count: number;
  ring2Count: number;
  hiddenRing1Count: number;
  hiddenRing2Count: number;
};

function normalizeAngleDeg(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

/**
 * 선택한 태그를 중심(0촌)으로 1촌(직접 연결)과 2촌(간접·의미 연결)을 동심원 궤도에
 * 겹침 없이 결정적으로 배치하는 Ego-Orbit 포커스 레이아웃이에요.
 */
export function layoutEgoOrbit(
  nodes: readonly TagNode[],
  centerTag: string,
  options: { width: number; height: number; maxRing1?: number; maxRing2?: number },
): EgoOrbitLayout {
  const { width, height, maxRing1 = 8, maxRing2 = 10 } = options;
  const cx = width / 2;
  const cy = height / 2;
  const maxSafeR2 = Math.max(108, Math.min(width / 2 - 46, height / 2 - 40));
  const r2 = Math.round(Math.min(198, maxSafeR2));
  const r1 = Math.round(Math.max(70, r2 * 0.57));
  // 좁은 모바일 화면에서도 1촌·2촌 한글 알약 라벨이 서로 겹치지 않게 궤도 둘레에 맞춰 표시 상한을 보정해요.
  const effectiveMaxRing1 = r1 < 96 ? Math.min(maxRing1, 6) : maxRing1;
  const effectiveMaxRing2 = r2 < 160 ? Math.min(maxRing2, 8) : maxRing2;

  const empty: EgoOrbitLayout = {
    nodes: [],
    edges: [],
    rings: { cx, cy, r1, r2 },
    centerTag,
    ring1Count: 0,
    ring2Count: 0,
    hiddenRing1Count: 0,
    hiddenRing2Count: 0,
  };
  if (width <= 0 || height <= 0 || nodes.length === 0) return empty;

  const nodeMap = new Map(nodes.map((n) => [n.tag, n]));
  const centerNode = nodeMap.get(centerTag);
  if (!centerNode) return empty;

  // 1촌 이웃 수집 및 강도순 정렬
  const ring1Candidates: { node: TagNode; strength: number; direct: boolean }[] = [];
  const centerCombined = combinedNeighbors(centerNode);
  for (const [nbTag, strength] of centerCombined.entries()) {
    const nb = nodeMap.get(nbTag);
    if (!nb || nb.tag === centerTag) continue;
    ring1Candidates.push({
      node: nb,
      strength,
      direct: centerNode.links.has(nbTag),
    });
  }
  ring1Candidates.sort(
    (a, b) =>
      Number(b.direct) - Number(a.direct) ||
      b.strength - a.strength ||
      b.node.weight - a.node.weight ||
      a.node.tag.localeCompare(b.node.tag, 'ko'),
  );

  const ring1Selected = ring1Candidates.slice(0, effectiveMaxRing1);
  const hiddenRing1Count = Math.max(0, ring1Candidates.length - ring1Selected.length);
  const ring1Set = new Set(ring1Selected.map((c) => c.node.tag));

  // 2촌 이웃 수집 (1촌에 연결된 노드 중 중심·1촌 제외)
  const ring2ScoreMap = new Map<string, { node: TagNode; score: number; parents: string[] }>();
  for (const { node: r1Node } of ring1Selected) {
    for (const [nbTag, w] of combinedNeighbors(r1Node).entries()) {
      if (nbTag === centerTag || ring1Set.has(nbTag)) continue;
      const nb = nodeMap.get(nbTag);
      if (!nb) continue;
      const existing = ring2ScoreMap.get(nbTag);
      if (existing) {
        existing.score += w;
        existing.parents.push(r1Node.tag);
      } else {
        ring2ScoreMap.set(nbTag, {
          node: nb,
          score: w + nb.weight * 0.25,
          parents: [r1Node.tag],
        });
      }
    }
  }
  const ring2Candidates = [...ring2ScoreMap.values()].sort(
    (a, b) =>
      b.parents.length - a.parents.length ||
      b.score - a.score ||
      b.node.weight - a.node.weight ||
      a.node.tag.localeCompare(b.node.tag, 'ko'),
  );
  const ring2Selected = ring2Candidates.slice(0, effectiveMaxRing2);
  const hiddenRing2Count = Math.max(0, ring2Candidates.length - ring2Selected.length);

  // 각 1촌 노드에 매달린 2촌 자식 수로 1촌 섹터 비중을 계산해요.
  const childCountByRing1 = new Map<string, number>();
  for (const r2Item of ring2Selected) {
    for (const pTag of r2Item.parents) {
      childCountByRing1.set(pTag, (childCountByRing1.get(pTag) ?? 0) + 1);
    }
  }

  // 군집끼리 인접하게 묶어 1촌 각도 배정 (12시 캡션 구간 -108°..-72°는 비워 둠)
  const orderedRing1 = [...ring1Selected].sort(
    (a, b) =>
      a.node.cluster - b.node.cluster ||
      (childCountByRing1.get(b.node.tag) ?? 0) - (childCountByRing1.get(a.node.tag) ?? 0) ||
      b.strength - a.strength ||
      a.node.tag.localeCompare(b.node.tag, 'ko'),
  );

  const ring1AngleDeg = new Map<string, number>();
  if (orderedRing1.length === 1) {
    ring1AngleDeg.set(orderedRing1[0].node.tag, 0);
  } else if (orderedRing1.length === 2) {
    ring1AngleDeg.set(orderedRing1[0].node.tag, -18);
    ring1AngleDeg.set(orderedRing1[1].node.tag, 198);
  } else if (orderedRing1.length > 2) {
    const startDeg = -54;
    const totalSpan = 308; // -54° -> +254° (12시 -90° 기준 좌우 26°씩 52° 캡션 공간 보존)
    const weights = orderedRing1.map((c) => 1 + 0.35 * (childCountByRing1.get(c.node.tag) ?? 0));
    const totalWeight = weights.reduce((acc, v) => acc + v, 0);
    let cursor = startDeg;
    orderedRing1.forEach((c, idx) => {
      const span = (weights[idx] / totalWeight) * totalSpan;
      ring1AngleDeg.set(c.node.tag, cursor + span / 2);
      cursor += span;
    });
  }

  // 2촌 초기 각도(부모 1촌 각도의 원형 평균)를 12시 캡션 보호 구역(270°±24°) 밖의
  // 연속 구간 [0, 312°]에 매핑한 뒤, Pool-Adjacent-Violators(PAV) 정사영으로
  // 모든 2촌 쌍 간 최소 간격(>= minAngularGap)과 부모 방향 근접성을 수학적으로 보장해요.
  const topCaptionHalfDeg = 24;
  const arcStartDeg = 270 + topCaptionHalfDeg; // 294° (12시 오른쪽 끝)
  const usableArcSpan = 360 - topCaptionHalfDeg * 2; // 312°

  const ring2CandidatesWithPref = ring2Selected.map((item, idx) => {
    let sinSum = 0;
    let cosSum = 0;
    for (const pTag of item.parents) {
      const deg = ring1AngleDeg.get(pTag) ?? 0;
      const rad = (deg * Math.PI) / 180;
      sinSum += Math.sin(rad);
      cosSum += Math.cos(rad);
    }
    const rawPref =
      Math.hypot(cosSum, sinSum) > 1e-6
        ? (Math.atan2(sinSum, cosSum) * 180) / Math.PI
        : -50 + (idx / Math.max(1, ring2Selected.length)) * 300;
    const normPref = normalizeAngleDeg(rawPref);
    // 12시 보호 구역(246°..294°) 안에 들어온 선호 각도는 가까운 쪽 경계로 투영해요.
    let uPref = normalizeAngleDeg(normPref - arcStartDeg);
    if (uPref > usableArcSpan) {
      uPref = uPref - usableArcSpan < (360 - usableArcSpan) / 2 ? usableArcSpan : 0;
    }
    return { item, idx, uPref };
  });

  ring2CandidatesWithPref.sort((a, b) => a.uPref - b.uPref || a.idx - b.idx);

  const n2 = ring2CandidatesWithPref.length;
  const edgePad = n2 > 1 ? 4 : 0;
  const minAngularGap =
    n2 <= 1 ? 0 : Math.min(34, Math.floor((usableArcSpan - edgePad * 2) / (n2 - 1)));
  const maxBase = Math.max(edgePad, usableArcSpan - edgePad - Math.max(0, n2 - 1) * minAngularGap);

  // L2-최적 단조 제약 정사영 (PAV): u[i+1] - u[i] >= minAngularGap 및 [edgePad, usableArcSpan - edgePad] 엄격 보장
  const pavBlocks: { start: number; end: number; sum: number; count: number }[] = [];
  for (let i = 0; i < n2; i += 1) {
    const shifted = ring2CandidatesWithPref[i].uPref - i * minAngularGap;
    pavBlocks.push({ start: i, end: i, sum: shifted, count: 1 });
    while (pavBlocks.length >= 2) {
      const b = pavBlocks[pavBlocks.length - 1];
      const a = pavBlocks[pavBlocks.length - 2];
      if (a.sum / a.count > b.sum / b.count) {
        a.end = b.end;
        a.sum += b.sum;
        a.count += b.count;
        pavBlocks.pop();
      } else {
        break;
      }
    }
  }

  const ring2State: { item: (typeof ring2Selected)[number]; deg: number }[] = new Array(n2);
  for (const block of pavBlocks) {
    const mean = Math.max(edgePad, Math.min(maxBase, block.sum / block.count));
    for (let i = block.start; i <= block.end; i += 1) {
      const u = mean + i * minAngularGap;
      ring2State[i] = {
        item: ring2CandidatesWithPref[i].item,
        deg: normalizeAngleDeg(arcStartDeg + u),
      };
    }
  }

  const computeOrbitRadius = (node: TagNode, hop: number) => {
    const base = Math.min(18, 9.5 + Math.sqrt(node.items.length) * 2.1);
    if (hop === 0) return Math.min(23, Math.max(17, base + 4));
    if (hop === 1) return Math.min(18, Math.max(13, base + 1));
    return Math.min(14.5, Math.max(11, base - 0.5));
  };

  const positionedNodes: PositionedTagNode[] = [
    {
      ...centerNode,
      x: roundCoord(cx),
      y: roundCoord(cy),
      radius: computeOrbitRadius(centerNode, 0),
      hop: 0,
      isHub: true,
      labelWidth: estimateLabelWidth(centerNode.tag),
      displayTier: 'macro',
    },
  ];

  for (const { node } of orderedRing1) {
    const deg = ring1AngleDeg.get(node.tag) ?? 0;
    const rad = (deg * Math.PI) / 180;
    positionedNodes.push({
      ...node,
      x: roundCoord(cx + r1 * Math.cos(rad)),
      y: roundCoord(cy + r1 * Math.sin(rad)),
      radius: computeOrbitRadius(node, 1),
      hop: 1,
      isHub: false,
      labelWidth: estimateLabelWidth(node.tag),
      displayTier: 'macro',
    });
  }

  for (const s of ring2State) {
    const rad = (s.deg * Math.PI) / 180;
    positionedNodes.push({
      ...s.item.node,
      x: roundCoord(cx + r2 * Math.cos(rad)),
      y: roundCoord(cy + r2 * Math.sin(rad)),
      radius: computeOrbitRadius(s.item.node, 2),
      hop: 2,
      isHub: false,
      labelWidth: estimateLabelWidth(s.item.node.tag),
      displayTier: 'balanced',
    });
  }

  const orbitMap = new Map(positionedNodes.map((n) => [n.tag, n]));
  const rawEdges = buildHashtagEdges(positionedNodes);
  const positionedEdges: PositionedTagEdge[] = rawEdges.flatMap((edge) => {
    const s = orbitMap.get(edge.source);
    const t = orbitMap.get(edge.target);
    if (!s || !t) return [];
    // 2촌끼리의 가로지르는 간선은 오빗 가독성을 위해 생략하고 0-1, 1-1, 1-2 연결만 그려요.
    if (s.hop === 2 && t.hop === 2) return [];
    const focusDepth = resolveEdgeFocusDepth(s.hop, t.hop, true);
    return [
      {
        ...edge,
        x1: s.x,
        y1: s.y,
        x2: t.x,
        y2: t.y,
        active: focusDepth === 1,
        backbone: true,
        sameCluster: s.cluster === t.cluster,
        focusDepth,
      },
    ];
  });

  return {
    nodes: positionedNodes,
    edges: positionedEdges,
    rings: { cx: roundCoord(cx), cy: roundCoord(cy), r1, r2 },
    centerTag,
    ring1Count: orderedRing1.length,
    ring2Count: ring2State.length,
    hiddenRing1Count,
    hiddenRing2Count,
  };
}

export type ActiveEdgeTransform = {
  mx: number;
  my: number;
  scaleX: number;
  angleDeg: number;
  visible: boolean;
};

/**
 * 드래그 중인 노드의 연결선을 `<Svg>` 재래스터화 없이 네이티브 `Animated.View` 변환(translate/rotate/scaleX)으로
 * 60fps 갱신하기 위한 중심 좌표·회전 각도·길이 배율을 계산해요.
 */
export function computeActiveEdgeTransform(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  baseLength = 100,
): ActiveEdgeTransform {
  if (
    !Number.isFinite(x1) ||
    !Number.isFinite(y1) ||
    !Number.isFinite(x2) ||
    !Number.isFinite(y2) ||
    !Number.isFinite(baseLength) ||
    baseLength <= 0
  ) {
    return { mx: 0, my: 0, scaleX: 0.001, angleDeg: 0, visible: false };
  }
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len < 0.5) {
    return { mx: x1, my: y1, scaleX: 0.001, angleDeg: 0, visible: false };
  }
  return {
    mx: (x1 + x2) * 0.5,
    my: (y1 + y2) * 0.5,
    scaleX: Math.max(0.001, len / baseLength),
    angleDeg: (Math.atan2(dy, dx) * 180) / Math.PI,
    visible: true,
  };
}

/**
 * 첫 화면 지도가 고립된 1건짜리 태그들로 채워지지 않도록, 빈도가 높은 핵심 허브 태그들과
 * 그와 직접 연결된 이웃 태그들을 우선 묶어 상위 `maxNodes`개를 선별해요.
 */
export function selectConnectedTopTagNodes(
  nodes: readonly TagNode[],
  maxNodes = 14,
): TagNode[] {
  if (nodes.length <= maxNodes) return [...nodes];
  const byTag = new Map(nodes.map((n) => [n.tag, n]));
  const degreeOf = (n: TagNode) => n.links.size + (n.semanticLinks?.size ?? 0);

  const ranked = [...nodes].sort((a, b) => {
    const aConn = degreeOf(a) > 0 ? 1 : 0;
    const bConn = degreeOf(b) > 0 ? 1 : 0;
    if (bConn !== aConn) return bConn - aConn;
    return (
      b.items.length - a.items.length ||
      b.weight - a.weight ||
      degreeOf(b) - degreeOf(a) ||
      a.tag.localeCompare(b.tag, 'ko')
    );
  });

  const selected: TagNode[] = [];
  const chosen = new Set<string>();
  const add = (node: TagNode | undefined) => {
    if (!node || chosen.has(node.tag) || selected.length >= maxNodes) return false;
    chosen.add(node.tag);
    selected.push(node);
    return true;
  };

  // 상위 허브 4~5개를 고르고, 각 허브와 가장 강하게 연결된 이웃을 2개씩 함께 데려와 연결망 구조를 살려요.
  const hubSeeds = ranked.filter((n) => degreeOf(n) > 0).slice(0, Math.min(5, Math.ceil(maxNodes / 3)));
  for (const hub of hubSeeds) {
    add(hub);
  }

  for (const hub of hubSeeds) {
    if (selected.length >= maxNodes) break;
    const neighbors: { node: TagNode; score: number }[] = [];
    for (const [nbTag, w] of hub.links.entries()) {
      const nb = byTag.get(nbTag);
      if (nb && !chosen.has(nb.tag)) neighbors.push({ node: nb, score: w * 10 + nb.items.length });
    }
    if (hub.semanticLinks) {
      for (const [nbTag, meta] of hub.semanticLinks.entries()) {
        const nb = byTag.get(nbTag);
        if (nb && !chosen.has(nb.tag) && !neighbors.some((e) => e.node.tag === nb.tag)) {
          neighbors.push({ node: nb, score: meta.similarity * 5 + nb.items.length });
        }
      }
    }
    neighbors.sort((a, b) => b.score - a.score || a.node.tag.localeCompare(b.node.tag, 'ko'));
    let addedForHub = 0;
    for (const entry of neighbors) {
      if (addedForHub >= 2 || selected.length >= maxNodes) break;
      if (add(entry.node)) addedForHub += 1;
    }
  }

  // 남은 자리는 이미 선택된 태그와 연결된 후보 우선, 그다음 전체 상위 빈도 순으로 채워요.
  const connectedCandidates = ranked
    .filter((n) => !chosen.has(n.tag))
    .sort((a, b) => {
      const aLinksChosen = [...a.links.keys()].some((t) => chosen.has(t)) ? 1 : 0;
      const bLinksChosen = [...b.links.keys()].some((t) => chosen.has(t)) ? 1 : 0;
      if (bLinksChosen !== aLinksChosen) return bLinksChosen - aLinksChosen;
      return b.items.length - a.items.length || b.weight - a.weight;
    });
  for (const node of connectedCandidates) {
    if (selected.length >= maxNodes) break;
    add(node);
  }

  return selected;
}

/**
 * 실제 태그 필(pill) 가로·세로 박스 크기를 기준으로 겹침을 밀어내어
 * 초기 지도에서 태그 필끼리 겹치지 않게 보장해요(14~18노드 기준 < 0.2ms).
 */
export function separatePillCollisions(
  nodes: readonly PositionedTagNode[],
  edges: readonly PositionedTagEdge[],
  worldWidth: number,
  worldHeight: number,
  options: { pillHeight?: number; gap?: number; extraWidth?: number; iterations?: number } = {},
): { nodes: PositionedTagNode[]; edges: PositionedTagEdge[] } {
  if (nodes.length <= 1 || worldWidth <= 0 || worldHeight <= 0) {
    return { nodes: nodes as PositionedTagNode[], edges: edges as PositionedTagEdge[] };
  }
  const pillH = options.pillHeight ?? 40;
  const gap = options.gap ?? 10;
  const extraW = options.extraWidth ?? 42;
  const iterations = options.iterations ?? 28;

  const boxes = nodes.map((node) => ({
    node,
    x: node.x,
    y: node.y,
    halfW: Math.max(44, Math.min(78, Math.ceil(node.labelWidth) / 2 + extraW / 2)),
    halfH: pillH / 2,
  }));

  const margin = 12;
  for (let iter = 0; iter < iterations; iter += 1) {
    let moved = false;
    for (let i = 0; i < boxes.length; i += 1) {
      const a = boxes[i];
      for (let j = i + 1; j < boxes.length; j += 1) {
        const b = boxes[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const minDx = a.halfW + b.halfW + gap;
        const minDy = a.halfH + b.halfH + gap;
        const overlapX = minDx - Math.abs(dx);
        const overlapY = minDy - Math.abs(dy);
        if (overlapX > 0 && overlapY > 0) {
          moved = true;
          if (overlapX < overlapY) {
            const sign = dx === 0 ? (i % 2 === 0 ? 1 : -1) : Math.sign(dx);
            const push = overlapX * 0.52;
            a.x -= sign * push;
            b.x += sign * push;
          } else {
            const sign = dy === 0 ? (j % 2 === 0 ? 1 : -1) : Math.sign(dy);
            const push = overlapY * 0.52;
            a.y -= sign * push;
            b.y += sign * push;
          }
        }
      }
    }
    for (const box of boxes) {
      box.x = Math.max(
        box.halfW + margin,
        Math.min(worldWidth - box.halfW - margin, box.x),
      );
      box.y = Math.max(
        box.halfH + margin,
        Math.min(worldHeight - box.halfH - margin, box.y),
      );
    }
    if (!moved) break;
  }

  const nextNodes = boxes.map((box) => ({
    ...box.node,
    x: roundCoord(box.x),
    y: roundCoord(box.y),
  }));
  const nodeMap = new Map(nextNodes.map((n) => [n.tag, n]));
  const nextEdges = edges.map((edge) => {
    const s = nodeMap.get(edge.source);
    const t = nodeMap.get(edge.target);
    if (!s || !t) return edge;
    return { ...edge, x1: s.x, y1: s.y, x2: t.x, y2: t.y };
  });
  return { nodes: nextNodes, edges: nextEdges };
}

/**
 * KICK 수채화 군집 연출을 위해 여러 연결 군집에서 허브와 핵심 이웃을 균형 있게 뽑아요.
 * 각 군집이 3~4개 이상 멤버를 갖도록 구성해 풍성한 수채화 섬과 곡선 별자리를 만들어요.
 */
export function selectClusterBalancedNodes(
  nodes: readonly TagNode[],
  maxNodes = 20,
): TagNode[] {
  if (nodes.length <= maxNodes) return [...nodes];
  const byTag = new Map(nodes.map((n) => [n.tag, n]));
  const degreeOf = (n: TagNode) => n.links.size + (n.semanticLinks?.size ?? 0);

  const byCluster = new Map<number, TagNode[]>();
  for (const node of nodes) {
    const list = byCluster.get(node.cluster) ?? [];
    list.push(node);
    byCluster.set(node.cluster, list);
  }

  const connectedGroups = [...byCluster.entries()]
    .map(([cid, members]) => {
      const sorted = [...members].sort(
        (a, b) =>
          b.items.length - a.items.length ||
          b.weight - a.weight ||
          degreeOf(b) - degreeOf(a) ||
          a.tag.localeCompare(b.tag, 'ko'),
      );
      const totalItems = sorted.reduce((acc, n) => acc + n.items.length, 0);
      return { cid, members: sorted, hub: sorted[0], totalItems };
    })
    .filter((g) => g.members.length >= 2 && g.members.some((m) => degreeOf(m) > 0))
    .sort(
      (a, b) =>
        b.members.length - a.members.length ||
        b.totalItems - a.totalItems ||
        b.hub.weight - a.hub.weight ||
        a.cid - b.cid,
    );

  const selected: TagNode[] = [];
  const chosen = new Set<string>();
  const add = (node: TagNode | undefined) => {
    if (!node || chosen.has(node.tag) || selected.length >= maxNodes) return false;
    chosen.add(node.tag);
    selected.push(node);
    return true;
  };

  // 상위 5개 연결 군집의 대표 허브를 먼저 확보해요.
  const topGroups = connectedGroups.slice(0, Math.min(5, Math.max(2, Math.floor(maxNodes / 4))));
  for (const g of topGroups) {
    add(g.hub);
  }

  // 각 군집마다 허브와 연결된 같은 군집 핵심 이웃 2~3개씩을 라운드로빈으로 채워 수채화 섬을 구성해요.
  for (let round = 0; round < 3 && selected.length < maxNodes; round += 1) {
    for (const g of topGroups) {
      if (selected.length >= maxNodes) break;
      const candidate = g.members
        .filter((m) => !chosen.has(m.tag))
        .sort((a, b) => {
          const aHubLink = (a.links.get(g.hub.tag) ?? 0) + (a.semanticLinks?.has(g.hub.tag) ? 0.5 : 0);
          const bHubLink = (b.links.get(g.hub.tag) ?? 0) + (b.semanticLinks?.has(g.hub.tag) ? 0.5 : 0);
          if (bHubLink !== aHubLink) return bHubLink - aHubLink;
          const aChosenLink = [...a.links.keys()].some((t) => chosen.has(t)) ? 1 : 0;
          const bChosenLink = [...b.links.keys()].some((t) => chosen.has(t)) ? 1 : 0;
          if (bChosenLink !== aChosenLink) return bChosenLink - aChosenLink;
          return b.items.length - a.items.length || b.weight - a.weight;
        })[0];
      if (candidate) add(candidate);
    }
  }

  // 남은 자리는 선택된 노드들과 연결된 다리/이웃 우선, 그다음 전체 상위 빈도 순으로 채워요.
  const remaining = [...nodes]
    .filter((n) => !chosen.has(n.tag))
    .sort((a, b) => {
      const aLinksChosen = [...a.links.keys()].filter((t) => chosen.has(t)).length;
      const bLinksChosen = [...b.links.keys()].filter((t) => chosen.has(t)).length;
      if (bLinksChosen !== aLinksChosen) return bLinksChosen - aLinksChosen;
      const aConn = degreeOf(a) > 0 ? 1 : 0;
      const bConn = degreeOf(b) > 0 ? 1 : 0;
      if (bConn !== aConn) return bConn - aConn;
      return b.items.length - a.items.length || b.weight - a.weight || a.tag.localeCompare(b.tag, 'ko');
    });

  for (const node of remaining) {
    if (selected.length >= maxNodes) break;
    // 이미 연결된 노드의 이웃을 우선 포함하고, byTag 맵 활용으로 타입 일관성을 유지해요.
    add(byTag.get(node.tag));
  }

  return selected;
}

/**
 * KICK Dual-Arc 도넛 노드(상단 12시 교차 다이아몬드 + 하단 `#태그` 필)의 비대칭 크기를 반영해
 * 노드 간 겹침을 밀어내어 라벨이 아래 노드의 도넛·다이아몬드를 가리지 않게 해요.
 */
export function separateDonutNodeCollisions(
  nodes: readonly PositionedTagNode[],
  edges: readonly PositionedTagEdge[],
  worldWidth: number,
  worldHeight: number,
  options: { gap?: number; iterations?: number } = {},
): { nodes: PositionedTagNode[]; edges: PositionedTagEdge[] } {
  if (nodes.length <= 1 || worldWidth <= 0 || worldHeight <= 0) {
    return { nodes: nodes as PositionedTagNode[], edges: edges as PositionedTagEdge[] };
  }
  const gap = options.gap ?? 10;
  const iterations = options.iterations ?? 32;

  const boxes = nodes.map((node) => {
    const ringR = node.radius + 1.5;
    const breakdown = computeDomainArcBreakdown(node.items);
    const halfW = Math.max(ringR + 10, Math.ceil(node.labelWidth) / 2 + 15);
    const extentTop = ringR + (breakdown.isCrossDomain ? 11 : 6);
    const extentBottom = ringR + (breakdown.isCrossDomain ? 9 : 6) + 24;
    return { node, x: node.x, y: node.y, halfW, extentTop, extentBottom };
  });

  const marginX = 14;
  const marginTop = 22;
  const marginBottom = 14;

  for (let iter = 0; iter < iterations; iter += 1) {
    let moved = false;
    for (let i = 0; i < boxes.length; i += 1) {
      const a = boxes[i];
      for (let j = i + 1; j < boxes.length; j += 1) {
        const b = boxes[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const minDx = a.halfW + b.halfW + gap;
        const minDy = (dy >= 0 ? a.extentBottom + b.extentTop : b.extentBottom + a.extentTop) + gap;
        const overlapX = minDx - Math.abs(dx);
        const overlapY = minDy - Math.abs(dy);
        if (overlapX > 0 && overlapY > 0) {
          moved = true;
          if (overlapX < overlapY) {
            const sign = dx === 0 ? (i % 2 === 0 ? 1 : -1) : Math.sign(dx);
            const push = overlapX * 0.52;
            a.x -= sign * push;
            b.x += sign * push;
          } else {
            const sign = dy === 0 ? (j % 2 === 0 ? 1 : -1) : Math.sign(dy);
            const push = overlapY * 0.52;
            a.y -= sign * push;
            b.y += sign * push;
          }
        }
      }
    }
    for (const box of boxes) {
      box.x = Math.max(
        box.halfW + marginX,
        Math.min(worldWidth - box.halfW - marginX, box.x),
      );
      box.y = Math.max(
        box.extentTop + marginTop,
        Math.min(worldHeight - box.extentBottom - marginBottom, box.y),
      );
    }
    if (!moved) break;
  }

  const nextNodes = boxes.map((box) => ({
    ...box.node,
    x: roundCoord(box.x),
    y: roundCoord(box.y),
  }));
  const nodeMap = new Map(nextNodes.map((n) => [n.tag, n]));
  const nextEdges = edges.map((edge) => {
    const s = nodeMap.get(edge.source);
    const t = nodeMap.get(edge.target);
    if (!s || !t) return edge;
    return { ...edge, x1: s.x, y1: s.y, x2: t.x, y2: t.y };
  });
  return { nodes: nextNodes, edges: nextEdges };
}

/** KICK 수채화 군집 지도의 컴팩트 월드 크기를 계산해요(안드로이드 배경 SVG 비트맵 ~9MB 이내 유지). */
export function computeKickMapWorldSize(
  nodeCount: number,
  viewportWidth: number,
  viewportHeight: number,
): { worldWidth: number; worldHeight: number } {
  if (viewportWidth <= 0) return { worldWidth: 0, worldHeight: viewportHeight };
  if (nodeCount <= 8) {
    return {
      worldWidth: Math.round(viewportWidth * 1.04),
      worldHeight: Math.round(viewportHeight * 1.04),
    };
  }
  const extra = Math.sqrt(Math.max(0, nodeCount - 8));
  return {
    worldWidth: Math.round(
      Math.min(580, Math.max(viewportWidth * 1.12, viewportWidth + extra * 52)),
    ),
    worldHeight: Math.round(
      Math.min(520, Math.max(viewportHeight * 1.06, viewportHeight + extra * 20)),
    ),
  };
}

// ---------------------------------------------------------------------------
// KICK 2.0 ("Kinetic Nebula") 순수 레이아웃 · 주제 행성 · 경계 없는 성운 워시 헬퍼
// ---------------------------------------------------------------------------

export type TopicPlanet = {
  clusterId: number;
  label: string;
  hubTag: string;
  tags: readonly string[];
  tagCount: number;
  items: readonly CalendarTagItem[];
  itemCount: number;
  breakdown: DomainArcBreakdown;
  crossLinks: ReadonlyMap<number, number>;
  weight: number;
};

export type PositionedTopicPlanet = TopicPlanet & {
  x: number;
  y: number;
  radius: number;
};

export type TopicPlanetEdge = {
  key: string;
  sourceClusterId: number;
  targetClusterId: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  weight: number;
};

export type AmbientNebulaWashStep = {
  rx: number;
  ry: number;
  offsetX: number;
  offsetY: number;
  rotationDeg: number;
  tier: 'outer' | 'mid' | 'inner';
};

export type AmbientNebulaWash = {
  id: number;
  clusterId: number;
  cx: number;
  cy: number;
  steps: readonly [AmbientNebulaWashStep, AmbientNebulaWashStep, AmbientNebulaWashStep];
};

export type GoldenConstellationNode = PositionedTagNode & {
  role: 'hero' | 'satellite';
  angleRad: number;
  boxWidth: number;
  boxHeight: number;
  linkKind: 'hero' | 'direct' | 'semantic' | 'sibling';
  isCrossTopicBridge: boolean;
};

function evenCeilInt(value: number): number {
  return Math.ceil(value / 2) * 2;
}

/** 연결(동시 출현·의미 유사)과 사용자 카테고리가 모두 없는 0차수 고립 태그 여부예요. */
export function isIsolatedTagNode(node: TagNode): boolean {
  return node.links.size === 0 && (node.semanticLinks?.size ?? 0) === 0 && !node.categoryName;
}

/**
 * 해시태그 그래프를 '전체' 은하 뷰 및 엄지 주제 레일용 Topic Planet 목록으로 집계해요.
 * - 항목은 `${item.kind ?? 'event'}:${item.id}` 복합 키로 중복 제거해 일정·문서 간 ID 충돌과
 *   다중 태그 중복 집계를 모두 막아요.
 * - `assignClusters`가 공용 `isolatedSlot`에 모아 둔 0차수 고립 태그는 가짜 주제로 합치지 않고 제외해요.
 */
export function aggregateTopicPlanets(
  nodes: readonly TagNode[],
  options: {
    maxPlanets?: number;
    minClusterSize?: number;
    isBadLabel?: (tag: string) => boolean;
  } = {},
): TopicPlanet[] {
  if (nodes.length === 0) return [];
  const maxPlanets = options.maxPlanets ?? 6;
  const minClusterSize = options.minClusterSize ?? 2;
  const isBadLabel = options.isBadLabel;

  const byCluster = new Map<number, TagNode[]>();
  const clusterOfTag = new Map<string, number>();
  for (const node of nodes) {
    if (isIsolatedTagNode(node)) continue;
    clusterOfTag.set(node.tag, node.cluster);
    const list = byCluster.get(node.cluster) ?? [];
    list.push(node);
    byCluster.set(node.cluster, list);
  }

  const pickRepresentative = (members: readonly TagNode[]): TagNode => {
    const sorted = [...members].sort((a, b) => {
      if (isBadLabel) {
        const aBad = isBadLabel(a.tag);
        const bBad = isBadLabel(b.tag);
        if (aBad !== bBad) return aBad ? 1 : -1;
      }
      const aDeg = a.links.size + (a.semanticLinks?.size ?? 0);
      const bDeg = b.links.size + (b.semanticLinks?.size ?? 0);
      return (
        b.items.length - a.items.length ||
        b.weight - a.weight ||
        bDeg - aDeg ||
        a.tag.localeCompare(b.tag, 'ko')
      );
    });
    return sorted[0];
  };

  const buildPlanet = (clusterId: number, members: readonly TagNode[]): TopicPlanet => {
    const sortedMembers = [...members].sort(
      (a, b) =>
        b.items.length - a.items.length ||
        b.weight - a.weight ||
        a.tag.localeCompare(b.tag, 'ko'),
    );
    const rep = pickRepresentative(sortedMembers);
    const dedupItems = new Map<string, CalendarTagItem>();
    let totalWeight = 0;
    let categoryName: string | undefined;

    for (const member of sortedMembers) {
      totalWeight += member.weight;
      if (!categoryName && member.categoryName) categoryName = member.categoryName;
      for (const item of member.items) {
        const key = `${item.kind ?? 'event'}:${item.id}`;
        if (!dedupItems.has(key)) dedupItems.set(key, item);
      }
    }

    const crossLinks = new Map<number, number>();
    for (const member of sortedMembers) {
      for (const [peerTag, strength] of member.links.entries()) {
        const peerCluster = clusterOfTag.get(peerTag);
        if (peerCluster !== undefined && peerCluster !== clusterId) {
          crossLinks.set(peerCluster, (crossLinks.get(peerCluster) ?? 0) + strength);
        }
      }
      if (member.semanticLinks) {
        for (const [peerTag, meta] of member.semanticLinks.entries()) {
          const peerCluster = clusterOfTag.get(peerTag);
          if (peerCluster !== undefined && peerCluster !== clusterId) {
            crossLinks.set(
              peerCluster,
              (crossLinks.get(peerCluster) ?? 0) + meta.similarity * 0.85,
            );
          }
        }
      }
    }

    const uniqueItems = [...dedupItems.values()];
    const rawLabel = categoryName ?? rep.tag.replace(/^#/, '');
    const label = rawLabel.replace(/^#/, '').trim() || rep.tag.replace(/^#/, '');

    return {
      clusterId,
      label,
      hubTag: rep.tag,
      tags: sortedMembers.map((m) => m.tag),
      tagCount: sortedMembers.length,
      items: uniqueItems,
      itemCount: uniqueItems.length,
      breakdown: computeDomainArcBreakdown(uniqueItems),
      crossLinks,
      weight: roundCoord(totalWeight),
    };
  };

  const allConnectedEntries = [...byCluster.entries()];
  const multiEntries = allConnectedEntries.filter(([, members]) => members.length >= minClusterSize);
  const chosenEntries: [number, TagNode[]][] =
    multiEntries.length > 0
      ? multiEntries
      : allConnectedEntries.length > 0
        ? allConnectedEntries
        : // 그래프 전체가 0차수 고립 태그뿐일 때만 개별 단독 태그 단위로 안전 폴백해요(무관한 태그 병합 금지).
          [...nodes]
            .sort(
              (a, b) =>
                b.items.length - a.items.length ||
                b.weight - a.weight ||
                a.tag.localeCompare(b.tag, 'ko'),
            )
            .slice(0, maxPlanets)
            .map((node, idx) => [idx, [node]]);

  return chosenEntries
    .map(([cid, members]) => buildPlanet(cid, members))
    .sort(
      (a, b) =>
        b.itemCount - a.itemCount ||
        b.tagCount - a.tagCount ||
        b.weight - a.weight ||
        a.clusterId - b.clusterId,
    )
    .slice(0, maxPlanets);
}

/**
 * 경계선(`stroke="none"`) 없는 3단계 비대칭 수채화 성운 워시를 계산해요.
 * - `'concentric-lens'`: 활성 주제의 히어로 태양 뒤로 부드럽게 번지는 3겹 비대칭 수채화 구름
 * - `'cluster-cloud'`: 은하 뷰의 각 주제 행성 뒤로 스며드는 수채화 성운
 */
export function computeAmbientNebulaWashes(
  nodes: readonly Pick<PositionedTagNode, 'x' | 'y' | 'radius' | 'cluster'>[],
  bounds: { width: number; height: number; pad?: number },
  options: {
    mode?: 'cluster-cloud' | 'concentric-lens';
    center?: { x: number; y: number };
    clusterId?: number;
  } = {},
): AmbientNebulaWash[] {
  if (bounds.width <= 0 || bounds.height <= 0) return [];
  const mode = options.mode ?? 'cluster-cloud';

  if (mode === 'concentric-lens') {
    const cx = roundCoord(options.center?.x ?? bounds.width / 2);
    const cy = roundCoord(options.center?.y ?? bounds.height / 2);
    const cid = options.clusterId ?? nodes[0]?.cluster ?? 0;
    const outerRx = roundCoord(Math.max(72, bounds.width * 0.45));
    const outerRy = roundCoord(Math.max(68, bounds.height * 0.44));
    const midRx = roundCoord(Math.max(52, bounds.width * 0.31));
    const midRy = roundCoord(Math.max(48, bounds.height * 0.3));
    const innerR = roundCoord(Math.max(36, Math.min(bounds.width, bounds.height) * 0.18));
    return [
      {
        id: cid,
        clusterId: cid,
        cx,
        cy,
        steps: [
          { rx: outerRx, ry: outerRy, offsetX: -10, offsetY: -6, rotationDeg: -14, tier: 'outer' },
          { rx: midRx, ry: midRy, offsetX: 12, offsetY: 8, rotationDeg: 18, tier: 'mid' },
          { rx: innerR, ry: innerR, offsetX: 0, offsetY: 0, rotationDeg: 0, tier: 'inner' },
        ],
      },
    ];
  }

  if (nodes.length === 0) return [];
  const groups = new Map<number, Pick<PositionedTagNode, 'x' | 'y' | 'radius' | 'cluster'>[]>();
  for (const node of nodes) {
    const list = groups.get(node.cluster) ?? [];
    list.push(node);
    groups.set(node.cluster, list);
  }

  const maxRx = bounds.width * 0.42;
  const maxRy = bounds.height * 0.42;

  return [...groups.entries()]
    .sort(([a], [b]) => a - b)
    .map(([cid, members], idx) => {
      let sumX = 0;
      let sumY = 0;
      let maxR = 24;
      for (const m of members) {
        sumX += m.x;
        sumY += m.y;
        if (m.radius > maxR) maxR = m.radius;
      }
      const cx = roundCoord(sumX / members.length);
      const cy = roundCoord(sumY / members.length);
      let spreadX = maxR;
      let spreadY = maxR;
      for (const m of members) {
        spreadX = Math.max(spreadX, Math.abs(m.x - cx) + m.radius);
        spreadY = Math.max(spreadY, Math.abs(m.y - cy) + m.radius);
      }

      const outerRx = roundCoord(Math.min(maxRx, Math.max(54, spreadX * 1.48 + 18)));
      const outerRy = roundCoord(Math.min(maxRy, Math.max(50, spreadY * 1.4 + 14)));
      const midRx = roundCoord(Math.min(outerRx - 8, Math.max(38, spreadX * 1.08 + 12)));
      const midRy = roundCoord(Math.min(outerRy - 8, Math.max(36, spreadY * 1.04 + 10)));
      const innerRx = roundCoord(Math.min(midRx - 6, Math.max(24, maxR * 0.98 + 8)));
      const innerRy = roundCoord(Math.min(midRy - 6, Math.max(24, maxR * 0.96 + 8)));
      const rot = ((idx * 29) % 44) - 22;

      return {
        id: cid,
        clusterId: cid,
        cx,
        cy,
        steps: [
          { rx: outerRx, ry: outerRy, offsetX: -5, offsetY: -4, rotationDeg: rot, tier: 'outer' },
          { rx: midRx, ry: midRy, offsetX: 5, offsetY: 4, rotationDeg: -rot * 0.6, tier: 'mid' },
          { rx: innerRx, ry: innerRy, offsetX: 0, offsetY: 0, rotationDeg: 0, tier: 'inner' },
        ],
      };
    });
}

/**
 * '전체' 은하 뷰용 주제 행성(3~6개)을 결정론적 비겹침 원형 이완 알고리즘으로 배치해요.
 */
export function layoutTopicPlanets(
  planets: readonly TopicPlanet[],
  options: {
    width: number;
    height: number;
    minRadius?: number;
    maxRadius?: number;
    gap?: number;
    padX?: number;
    padY?: number;
    maxEdges?: number;
  },
): {
  planets: PositionedTopicPlanet[];
  edges: TopicPlanetEdge[];
  washes: AmbientNebulaWash[];
} {
  const { width, height } = options;
  if (planets.length === 0 || width <= 0 || height <= 0) {
    return { planets: [], edges: [], washes: [] };
  }

  const gap = options.gap ?? 18;
  const padX = options.padX ?? 16;
  const padY = options.padY ?? 16;
  const maxEdges = options.maxEdges ?? 7;

  const compactScale = width < 340 || planets.length >= 7 ? 0.88 : 1;
  const minR = Math.round((options.minRadius ?? 31) * compactScale);
  const maxR = Math.round((options.maxRadius ?? 42) * compactScale);

  const maxCount = Math.max(1, ...planets.map((p) => p.itemCount));
  const minCount = Math.min(...planets.map((p) => p.itemCount));
  const span = Math.max(1, maxCount - minCount);

  const cx = width / 2;
  const cy = height / 2;
  const n = planets.length;

  const placed = planets.map((planet, idx) => {
    const ratio = maxCount === minCount ? 0.55 : (planet.itemCount - minCount) / span;
    const radius = roundCoord(minR + Math.sqrt(Math.max(0, ratio)) * (maxR - minR));
    let x = cx;
    let y = cy;

    if (n === 2) {
      x = idx === 0 ? width * 0.31 : width * 0.69;
      y = idx === 0 ? height * 0.44 : height * 0.56;
    } else if (n === 3) {
      const anchors: readonly [number, number][] = [
        [0.5, 0.28],
        [0.26, 0.7],
        [0.74, 0.68],
      ];
      x = width * anchors[idx][0];
      y = height * anchors[idx][1];
    } else if (n >= 4) {
      if (idx === 0) {
        x = cx - 4;
        y = cy - 2;
      } else {
        const ringCount = n - 1;
        const angle = -Math.PI / 2 + ((idx - 1) * Math.PI * 2) / ringCount + 0.26;
        const rx = Math.max(70, width * 0.34);
        const ry = Math.max(66, height * 0.33);
        x = cx + Math.cos(angle) * rx;
        y = cy + Math.sin(angle) * ry;
      }
    }

    return { planet, x, y, radius };
  });

  // 28회 결정론적 원-원 충돌 분리 + 스테이지 안전 여백 보정
  for (let iter = 0; iter < 28; iter += 1) {
    let moved = false;
    for (let i = 0; i < placed.length; i += 1) {
      const a = placed[i];
      for (let j = i + 1; j < placed.length; j += 1) {
        const b = placed[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy);
        const minDist = a.radius + b.radius + gap;
        if (dist < minDist) {
          moved = true;
          const nx = dist > 0.001 ? dx / dist : Math.cos((i + j) * 1.1);
          const ny = dist > 0.001 ? dy / dist : Math.sin((i + j) * 1.1);
          const push = (minDist - dist) * 0.54;
          a.x -= nx * push;
          a.y -= ny * push;
          b.x += nx * push;
          b.y += ny * push;
        }
      }
    }
    for (const p of placed) {
      const limitX = Math.min(width / 2, p.radius + padX);
      const limitY = Math.min(height / 2, p.radius + padY);
      p.x = Math.max(limitX, Math.min(width - limitX, p.x));
      p.y = Math.max(limitY, Math.min(height - limitY, p.y));
    }
    if (!moved) break;
  }

  const positioned: PositionedTopicPlanet[] = placed.map((entry) => ({
    ...entry.planet,
    x: roundCoord(entry.x),
    y: roundCoord(entry.y),
    radius: entry.radius,
  }));

  const planetByCluster = new Map(positioned.map((p) => [p.clusterId, p]));
  const seenPairs = new Set<string>();
  const rawEdges: TopicPlanetEdge[] = [];

  for (const planet of positioned) {
    for (const [peerClusterId, weight] of planet.crossLinks.entries()) {
      const peer = planetByCluster.get(peerClusterId);
      if (!peer) continue;
      const a = Math.min(planet.clusterId, peerClusterId);
      const b = Math.max(planet.clusterId, peerClusterId);
      const key = `${a}<->${b}`;
      if (seenPairs.has(key)) continue;
      seenPairs.add(key);
      const reverseWeight = peer.crossLinks.get(planet.clusterId) ?? 0;
      rawEdges.push({
        key,
        sourceClusterId: planet.clusterId,
        targetClusterId: peer.clusterId,
        x1: planet.x,
        y1: planet.y,
        x2: peer.x,
        y2: peer.y,
        weight: roundCoord(Math.max(weight, reverseWeight)),
      });
    }
  }

  const edges = rawEdges
    .sort((a, b) => b.weight - a.weight || a.key.localeCompare(b.key))
    .slice(0, maxEdges);

  const washes = computeAmbientNebulaWashes(
    positioned.map((p) => ({ x: p.x, y: p.y, radius: p.radius, cluster: p.clusterId })),
    { width, height },
    { mode: 'cluster-cloud' },
  );

  return { planets: positioned, edges, washes };
}

/** 위성 주얼 캡슐(`[22px 미니 링] #태그 N`)의 결정론적 짝수 가로폭을 계산해요. */
export function estimateJewelCapsuleWidth(tag: string, itemCount: number): number {
  let textW = 0;
  for (const ch of tag) {
    textW += /[가-힣]/.test(ch) ? 11.4 : 7.0;
  }
  const countW = String(itemCount).length * 7.6;
  const raw = 22 + 8 + textW + 8 + countW + 22;
  return evenCeilInt(Math.max(88, Math.min(138, raw)));
}

const CONSTELLATION_POCKETS: Readonly<Record<number, readonly (readonly [number, number])[]>> = {
  1: [[0.73, 0.27]],
  2: [
    [0.24, 0.24],
    [0.76, 0.76],
  ],
  3: [
    [0.25, 0.22],
    [0.77, 0.28],
    [0.5, 0.84],
  ],
  4: [
    [0.24, 0.2],
    [0.76, 0.26],
    [0.24, 0.78],
    [0.76, 0.82],
  ],
  5: [
    [0.25, 0.18],
    [0.75, 0.22],
    [0.81, 0.56],
    [0.23, 0.79],
    [0.73, 0.85],
  ],
  6: [
    [0.25, 0.16],
    [0.75, 0.19],
    [0.19, 0.46],
    [0.81, 0.55],
    [0.26, 0.82],
    [0.74, 0.85],
  ],
  7: [
    [0.5, 0.13],
    [0.19, 0.28],
    [0.81, 0.3],
    [0.18, 0.6],
    [0.82, 0.63],
    [0.28, 0.86],
    [0.73, 0.86],
  ],
};

export type ConstellationNeighborEntry = {
  node: TagNode;
  linkKind: 'direct' | 'semantic' | 'sibling';
  strength: number;
};

/**
 * KICK 2.0 별자리 스테이지 위성(최대 maxSatellites개)과 하단 '더 연결된 태그' 목록을
 * 동일한 정렬 기준(previousHeroTag 우선 -> direct > semantic > sibling -> strength -> items.length -> 사전순)으로
 * 상호 배타적으로 분할해 중복·누락을 막아요.
 */
export function partitionConstellationNeighbors(
  nodes: readonly TagNode[],
  heroRaw: TagNode,
  options: {
    previousHeroTag?: string;
    maxSatellites?: number;
    maxOverflow?: number;
  } = {},
): {
  stageSatellites: ConstellationNeighborEntry[];
  overflowNeighbors: { tag: string; isSemantic: boolean }[];
  totalDirectAndSemantic: number;
  hiddenCount: number;
} {
  const maxSatellites = Math.max(1, Math.min(7, options.maxSatellites ?? 6));
  const maxOverflow = Math.max(0, options.maxOverflow ?? 12);
  const byTag = new Map(nodes.map((n) => [n.tag, n]));
  const heroCluster = heroRaw.cluster;
  const candidatePool: ConstellationNeighborEntry[] = [];
  const added = new Set<string>([heroRaw.tag]);

  for (const [peerTag, strength] of heroRaw.links.entries()) {
    const peer = byTag.get(peerTag);
    if (!peer || added.has(peer.tag)) continue;
    added.add(peer.tag);
    candidatePool.push({ node: peer, linkKind: 'direct', strength });
  }
  if (heroRaw.semanticLinks) {
    for (const [peerTag, meta] of heroRaw.semanticLinks.entries()) {
      const peer = byTag.get(peerTag);
      if (!peer || added.has(peer.tag)) continue;
      added.add(peer.tag);
      candidatePool.push({ node: peer, linkKind: 'semantic', strength: meta.similarity });
    }
  }
  const totalDirectAndSemantic = candidatePool.length;

  // 0차수 고립 히어로가 아닐 때만 같은 실제 군집의 비고립 태그를 보강해요.
  if (!isIsolatedTagNode(heroRaw) && candidatePool.length < maxSatellites) {
    const siblings = nodes
      .filter((n) => !added.has(n.tag) && !isIsolatedTagNode(n) && n.cluster === heroCluster)
      .sort(
        (a, b) =>
          b.items.length - a.items.length ||
          b.weight - a.weight ||
          a.tag.localeCompare(b.tag, 'ko'),
      );
    for (const sib of siblings) {
      added.add(sib.tag);
      candidatePool.push({ node: sib, linkKind: 'sibling', strength: sib.weight * 0.2 });
    }
  }

  candidatePool.sort((a, b) => {
    const aPrev = options.previousHeroTag && a.node.tag === options.previousHeroTag ? 1 : 0;
    const bPrev = options.previousHeroTag && b.node.tag === options.previousHeroTag ? 1 : 0;
    if (aPrev !== bPrev) return bPrev - aPrev;
    const rankOf = (kind: 'direct' | 'semantic' | 'sibling') =>
      kind === 'direct' ? 3 : kind === 'semantic' ? 2 : 1;
    if (rankOf(a.linkKind) !== rankOf(b.linkKind)) return rankOf(b.linkKind) - rankOf(a.linkKind);
    if (b.strength !== a.strength) return b.strength - a.strength;
    return (
      b.node.items.length - a.node.items.length ||
      a.node.tag.localeCompare(b.node.tag, 'ko')
    );
  });

  const stageSatellites = candidatePool.slice(0, maxSatellites);
  const overflowNeighbors = candidatePool
    .slice(maxSatellites)
    .filter((entry) => entry.linkKind !== 'sibling')
    .slice(0, maxOverflow)
    .map((entry) => ({
      tag: entry.node.tag,
      isSemantic: entry.linkKind === 'semantic',
    }));

  return {
    stageSatellites,
    overflowNeighbors,
    totalDirectAndSemantic,
    hiddenCount: Math.max(0, candidatePool.length - stageSatellites.length),
  };
}

/**
 * KICK 2.0 1:1 별자리 스테이지 레이아웃:
 * - 중앙에 통합 타이포그래피 히어로 태양 1개(`R = 38px`)를 두고,
 * - 주변에 최대 6~7개의 일체형 주얼 캡슐을 비대칭 별자리 포켓에 배치해
 *   구 오빗 레이더의 기계적 원형 느낌과 버섯형 라벨 충돌을 모두 제거해요.
 */
export function layoutGoldenConstellation(
  nodes: readonly TagNode[],
  options: {
    width: number;
    height: number;
    heroTag?: string;
    previousHeroTag?: string;
    activeCluster?: number;
    maxSatellites?: number;
    heroRadius?: number;
    rx?: number;
    ry?: number;
    satelliteShape?: 'orb-collar' | 'jewel-capsule';
  },
): {
  hero: GoldenConstellationNode | null;
  nodes: GoldenConstellationNode[];
  edges: PositionedTagEdge[];
  ellipse: { cx: number; cy: number; rx: number; ry: number };
  washes: AmbientNebulaWash[];
  hiddenCount: number;
} {
  const { width, height } = options;
  const cx = roundCoord(width / 2);
  const cy = roundCoord(height / 2);
  const rx = roundCoord(options.rx ?? Math.max(88, Math.min(126, width / 2 - 54)));
  const ry = roundCoord(options.ry ?? Math.max(82, Math.min(116, height / 2 - 46)));

  if (nodes.length === 0 || width <= 0 || height <= 0) {
    return {
      hero: null,
      nodes: [],
      edges: [],
      ellipse: { cx, cy, rx, ry },
      washes: [],
      hiddenCount: 0,
    };
  }

  const maxSatellites = Math.max(1, Math.min(7, options.maxSatellites ?? 6));
  const heroRadius = options.heroRadius ?? 38;
  const satelliteShape = options.satelliteShape ?? 'jewel-capsule';
  const byTag = new Map(nodes.map((n) => [n.tag, n]));

  // 히어로 선택: 명시된 heroTag -> activeCluster 최상위 -> 연결 노드 우선 최상위 허브
  let heroRaw: TagNode | undefined = options.heroTag ? byTag.get(options.heroTag) : undefined;
  if (!heroRaw) {
    const pool =
      options.activeCluster !== undefined
        ? nodes.filter((n) => n.cluster === options.activeCluster && !isIsolatedTagNode(n))
        : nodes.filter((n) => !isIsolatedTagNode(n));
    const candidates = pool.length > 0 ? pool : nodes;
    heroRaw = [...candidates].sort((a, b) => {
      const aDeg = a.links.size + (a.semanticLinks?.size ?? 0);
      const bDeg = b.links.size + (b.semanticLinks?.size ?? 0);
      return (
        b.items.length - a.items.length ||
        bDeg - aDeg ||
        b.weight - a.weight ||
        a.tag.localeCompare(b.tag, 'ko')
      );
    })[0];
  }

  if (!heroRaw) {
    return {
      hero: null,
      nodes: [],
      edges: [],
      ellipse: { cx, cy, rx, ry },
      washes: [],
      hiddenCount: 0,
    };
  }

  const heroCluster = heroRaw.cluster;
  const { stageSatellites: chosen, hiddenCount } = partitionConstellationNeighbors(nodes, heroRaw, {
    previousHeroTag: options.previousHeroTag,
    maxSatellites,
  });
  const heroBoxSize = evenCeilInt((heroRadius + 10) * 2);

  const heroNode: GoldenConstellationNode = {
    ...heroRaw,
    x: cx,
    y: cy,
    radius: heroRadius,
    isHub: true,
    labelWidth: Math.min(82, Math.max(52, heroRaw.tag.length * 10)),
    displayTier: 'macro',
    hop: 0,
    role: 'hero',
    angleRad: 0,
    boxWidth: heroBoxSize,
    boxHeight: heroBoxSize,
    linkKind: 'hero',
    isCrossTopicBridge: false,
  };

  const pockets = CONSTELLATION_POCKETS[chosen.length] ?? CONSTELLATION_POCKETS[6];
  // 6개 별자리에서 가로가 넓은 태그(>118px)는 상·하 넓은 포켓(0,1,4,5)에 우선 배정해 중앙 적도 충돌을 원천 방지해요.
  const measuredEntries = chosen.map((entry) => {
    const boxWidth =
      satelliteShape === 'jewel-capsule'
        ? estimateJewelCapsuleWidth(entry.node.tag, entry.node.items.length)
        : evenCeilInt(Math.max(66, Math.min(100, entry.node.tag.length * 9.5 + 24)));
    const boxHeight = satelliteShape === 'jewel-capsule' ? 36 : 64;
    return { entry, boxWidth, boxHeight };
  });

  const pocketOrder =
    chosen.length === 6
      ? (() => {
          const indices = measuredEntries.map((_, i) => i);
          const sortedByWidthDesc = [...indices].sort(
            (a, b) => measuredEntries[b].boxWidth - measuredEntries[a].boxWidth || a - b,
          );
          const slotPriority = [0, 1, 4, 5, 2, 3]; // 넓은 상하 4포켓 우선, 좁은 적도 2포켓은 짧은 태그에 배정
          const assign = new Array<number>(6);
          for (let k = 0; k < 6; k += 1) {
            assign[sortedByWidthDesc[k]] = slotPriority[k];
          }
          return assign;
        })()
      : measuredEntries.map((_, i) => i);

  const satBoxes = measuredEntries.map((m, idx) => {
    const pocket = pockets[pocketOrder[idx]] ?? [0.5, 0.2];
    let x = width * pocket[0];
    let y = height * pocket[1];
    // 강한 연결일수록 히어로 태양에 미세하게 가까이 끌어당겨 시각적 위계를 만들어요.
    if (m.entry.linkKind === 'direct' && m.entry.strength >= 2) {
      x = cx + (x - cx) * 0.94;
      y = cy + (y - cy) * 0.94;
    }
    return { entry: m.entry, x, y, boxWidth: m.boxWidth, boxHeight: m.boxHeight };
  });

  // 40회 결정론적 AABB-vs-AABB + AABB-vs-히어로원 분리로 0.0px 겹침을 보장해요.
  const marginX = 10;
  const marginY = 12;
  const gap = 8;
  const heroClearR = heroRadius + 14;

  for (let iter = 0; iter < 40; iter += 1) {
    let moved = false;

    for (let i = 0; i < satBoxes.length; i += 1) {
      const box = satBoxes[i];
      const halfW = box.boxWidth / 2;
      const halfH = box.boxHeight / 2;
      // 히어로 원(cx, cy, heroClearR)과 캡슐 AABB의 최근접점 거리 검사
      const closestX = Math.max(box.x - halfW, Math.min(cx, box.x + halfW));
      const closestY = Math.max(box.y - halfH, Math.min(cy, box.y + halfH));
      const dx = closestX - cx;
      const dy = closestY - cy;
      const dist = Math.hypot(dx, dy);
      if (dist < heroClearR) {
        moved = true;
        const hitHorizontalWall =
          (box.x <= halfW + marginX + 2 && dx <= 0) ||
          (box.x >= width - halfW - marginX - 2 && dx >= 0);
        const push = heroClearR - dist + 2;
        if (hitHorizontalWall) {
          // 좌우 벽에 닿아 더 못 물러날 때는 적도 위/아래로 부드럽게 비켜나 겹침 0px를 유지해요.
          const ySign = box.y < cy ? -1 : box.y > cy ? 1 : i % 2 === 0 ? -1 : 1;
          box.y += ySign * push;
        } else {
          const dirX = dist > 0.001 ? dx / dist : box.x >= cx ? 1 : -1;
          const dirY = dist > 0.001 ? dy / dist : box.y >= cy ? 1 : -1;
          box.x += dirX * push;
          box.y += dirY * push;
        }
      }
    }

    for (let i = 0; i < satBoxes.length; i += 1) {
      const a = satBoxes[i];
      for (let j = i + 1; j < satBoxes.length; j += 1) {
        const b = satBoxes[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const minDx = a.boxWidth / 2 + b.boxWidth / 2 + gap;
        const minDy = a.boxHeight / 2 + b.boxHeight / 2 + gap;
        const overlapX = minDx - Math.abs(dx);
        const overlapY = minDy - Math.abs(dy);
        if (overlapX > 0 && overlapY > 0) {
          moved = true;
          if (overlapX < overlapY) {
            const sign = dx === 0 ? (i % 2 === 0 ? 1 : -1) : Math.sign(dx);
            const push = overlapX * 0.54;
            a.x -= sign * push;
            b.x += sign * push;
          } else {
            const sign = dy === 0 ? (j % 2 === 0 ? 1 : -1) : Math.sign(dy);
            const push = overlapY * 0.54;
            a.y -= sign * push;
            b.y += sign * push;
          }
        }
      }
    }

    for (const box of satBoxes) {
      const halfW = box.boxWidth / 2;
      const halfH = box.boxHeight / 2;
      box.x = Math.max(halfW + marginX, Math.min(width - halfW - marginX, box.x));
      box.y = Math.max(halfH + marginY, Math.min(height - halfH - marginY, box.y));
    }

    if (!moved) break;
  }

  const satelliteNodes: GoldenConstellationNode[] = satBoxes.map((box) => ({
    ...box.entry.node,
    x: roundCoord(box.x),
    y: roundCoord(box.y),
    radius: satelliteShape === 'jewel-capsule' ? 18 : 20,
    isHub: false,
    labelWidth: box.boxWidth - 26,
    displayTier: 'balanced',
    hop: 1,
    role: 'satellite',
    angleRad: roundCoord(Math.atan2(box.y - cy, box.x - cx)),
    boxWidth: box.boxWidth,
    boxHeight: box.boxHeight,
    linkKind: box.entry.linkKind,
    isCrossTopicBridge: box.entry.node.cluster !== heroCluster,
  }));

  const allNodes: GoldenConstellationNode[] = [heroNode, ...satelliteNodes];
  const edges: PositionedTagEdge[] = [];

  // 1) 히어로 <-> 위성 리본 간선 (최대 6~7개)
  for (const sat of satelliteNodes) {
    if (sat.linkKind === 'sibling') continue;
    const isSemantic = sat.linkKind === 'semantic';
    const weight = isSemantic
      ? (heroRaw.semanticLinks?.get(sat.tag)?.similarity ?? 0.6)
      : (heroRaw.links.get(sat.tag) ?? 1);
    edges.push({
      key: `${heroNode.tag}<->${sat.tag}`,
      source: heroNode.tag,
      target: sat.tag,
      weight,
      kind: isSemantic ? 'semantic' : 'cooccurrence',
      similarity: isSemantic ? weight : undefined,
      x1: heroNode.x,
      y1: heroNode.y,
      x2: sat.x,
      y2: sat.y,
      active: true,
      backbone: true,
      sameCluster: !sat.isCrossTopicBridge,
      focusDepth: 1,
    });
  }

  // 2) 위성 <-> 위성 은은한 별자리 보조 연결선 최대 3개 (거미줄 방지)
  const siblingEdges: PositionedTagEdge[] = [];
  for (let i = 0; i < satelliteNodes.length; i += 1) {
    const a = satelliteNodes[i];
    for (let j = i + 1; j < satelliteNodes.length; j += 1) {
      const b = satelliteNodes[j];
      const directW = a.links.get(b.tag) ?? 0;
      if (directW <= 0) continue;
      siblingEdges.push({
        key: `${a.tag}<->${b.tag}`,
        source: a.tag,
        target: b.tag,
        weight: directW,
        kind: 'cooccurrence',
        x1: a.x,
        y1: a.y,
        x2: b.x,
        y2: b.y,
        active: false,
        backbone: false,
        sameCluster: a.cluster === b.cluster,
        focusDepth: 2,
      });
    }
  }
  siblingEdges
    .sort((a, b) => b.weight - a.weight || a.key.localeCompare(b.key))
    .slice(0, 3)
    .forEach((edge) => edges.push(edge));

  const washes = computeAmbientNebulaWashes(
    allNodes.map((n) => ({ x: n.x, y: n.y, radius: n.radius, cluster: n.cluster })),
    { width, height },
    { mode: 'concentric-lens', center: { x: cx, y: cy }, clusterId: heroCluster },
  );

  // 교차 주제 다리 위성이 있으면 해당 사분면에 상대 주제 색감의 부드러운 수채화 블러시를 1개 더해줘요.
  const primaryBridge = satelliteNodes.find((s) => s.isCrossTopicBridge);
  if (primaryBridge) {
    washes.push({
      id: 1000 + primaryBridge.cluster,
      clusterId: primaryBridge.cluster,
      cx: primaryBridge.x,
      cy: primaryBridge.y,
      steps: [
        { rx: 84, ry: 68, offsetX: 0, offsetY: 0, rotationDeg: 14, tier: 'outer' },
        { rx: 56, ry: 44, offsetX: 0, offsetY: 0, rotationDeg: -8, tier: 'mid' },
        { rx: 32, ry: 26, offsetX: 0, offsetY: 0, rotationDeg: 0, tier: 'inner' },
      ],
    });
  }

  return {
    hero: heroNode,
    nodes: allNodes,
    edges,
    ellipse: { cx, cy, rx, ry },
    washes,
    hiddenCount,
  };
}

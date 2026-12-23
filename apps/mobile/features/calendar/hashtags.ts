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
  const macroLimit = options.macroLimit ?? 10;
  const balancedLimit = options.balancedLimit ?? 20;
  const tiers = new Map<string, GraphZoomTier>();
  if (nodes.length === 0) return tiers;

  const clusterHub = new Map<number, TagNode>();
  for (const node of nodes) {
    const prev = clusterHub.get(node.cluster);
    if (!prev || node.weight > prev.weight) clusterHub.set(node.cluster, node);
  }
  const ranked = [...nodes].sort(
    (a, b) =>
      b.weight - a.weight ||
      b.items.length - a.items.length ||
      b.links.size - a.links.size ||
      a.tag.localeCompare(b.tag, 'ko'),
  );

  const macroSet = new Set<string>();
  for (const hub of clusterHub.values()) macroSet.add(hub.tag);
  for (const node of ranked) {
    if (macroSet.size >= macroLimit) break;
    macroSet.add(node.tag);
  }

  let shown = 0;
  for (const node of ranked) {
    if (macroSet.has(node.tag)) {
      tiers.set(node.tag, 'macro');
      shown += 1;
    } else if (shown < balancedLimit) {
      tiers.set(node.tag, 'balanced');
      shown += 1;
    } else {
      tiers.set(node.tag, 'detail');
    }
  }
  return tiers;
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
    const hub = [...members].sort(
      (a, b) => b.weight - a.weight || b.items.length - a.items.length,
    )[0];
    if (hub) clusterHubTag.set(cid, hub.tag);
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
  bounds: { worldWidth: number; worldHeight: number; labelWidth: number; radius: number },
): { x: number; y: number } {
  const padX = Math.min(bounds.worldWidth / 2, Math.max(48, bounds.labelWidth / 2 + 12));
  const padY = Math.min(bounds.worldHeight / 2, Math.max(44, bounds.radius + 26));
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
  bounds: { worldWidth: number; worldHeight: number; labelWidth: number; radius: number },
  slop = NODE_DRAG_SLOP,
): { isDragging: boolean; position: { x: number; y: number } | null } {
  if (!alreadyDragging && Math.hypot(delta.dx, delta.dy) < slop) {
    return { isDragging: false, position: null };
  }
  const safeScale = Math.max(0.1, scale);
  const next = clampNodePosition(start.x + delta.dx / safeScale, start.y + delta.dy / safeScale, bounds);
  return { isDragging: true, position: next };
}

/** 사용자가 드래그해 옮긴 노드 좌표를 경계 안으로 보정하고, 연결선 끝점 좌표를 함께 다시 계산해요. */
export function applyNodePositionOverrides(
  nodes: readonly PositionedTagNode[],
  edges: readonly PositionedTagEdge[],
  overrides: NodePositionMap,
  width: number,
  height: number,
): { nodes: PositionedTagNode[]; edges: PositionedTagEdge[] } {
  const overrideKeys = Object.keys(overrides);
  if (overrideKeys.length === 0) {
    return { nodes: [...nodes], edges: [...edges] };
  }

  const nextNodes = nodes.map((node) => {
    const custom = overrides[node.tag];
    if (!custom) return node;
    const clamped = clampNodePosition(custom.x, custom.y, {
      worldWidth: width,
      worldHeight: height,
      labelWidth: node.labelWidth,
      radius: node.radius,
    });
    return { ...node, x: clamped.x, y: clamped.y };
  });

  const nodeMap = new Map(nextNodes.map((n) => [n.tag, n]));
  const nextEdges = edges.map((edge) => {
    const s = nodeMap.get(edge.source);
    const t = nodeMap.get(edge.target);
    if (!s || !t) return edge;
    return { ...edge, x1: s.x, y1: s.y, x2: t.x, y2: t.y };
  });

  return { nodes: nextNodes, edges: nextEdges };
}

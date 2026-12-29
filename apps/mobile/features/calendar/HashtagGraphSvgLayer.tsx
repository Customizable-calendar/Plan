import { memo, useMemo } from 'react';
import { StyleSheet } from 'react-native';
import Svg, { Circle, G, Line, Path } from 'react-native-svg';

import { useThemeColors } from '@/lib/theme';

import {
  buildCurvedEdgePath,
  buildSvgArcPath,
  computeDomainArcBreakdown,
  type GraphZoomTier,
  type OrganicClusterHull,
  type PositionedTagEdge,
  type PositionedTagNode,
} from './hashtags';

export type SvgClusterHullEntry = {
  id: number;
  label: string;
  count: number;
  isSingleHub?: boolean;
  hull: OrganicClusterHull;
};

export type SvgVisibleEdge = PositionedTagEdge & {
  isDragEdge: boolean;
  isMacroBridge?: boolean;
};

export type SvgOrbitRings = {
  cx: number;
  cy: number;
  r1: number;
  r2: number;
};

export type HashtagGraphSvgLayerProps = {
  worldWidth: number;
  worldHeight: number;
  mode: 'map' | 'orbit';
  zoomTier?: GraphZoomTier;
  orbitRings?: SvgOrbitRings;
  clusterHulls: readonly SvgClusterHullEntry[];
  edges: readonly SvgVisibleEdge[];
  nodes: readonly PositionedTagNode[];
  hops: ReadonlyMap<string, number>;
  focusedTag?: string;
  focusedCluster?: number;
  draggingTag: string | null;
  dragNeighbors: ReadonlySet<string> | null;
  matchedTags?: ReadonlySet<string>;
};

/**
 * 해시태그 연결망의 1층(유기적 수채화 군집 / 오빗 레이더), 2층(곡선 베지어 간선),
 * 3층(일정·할 일·세션 Dual-Arc 도넛 링 + 교차 허브 다이아몬드)을 단일 `<Svg>`로 통합 렌더링해요.
 * - RN 0.88 Fabric / Android Hermes 60fps 보장을 위해 `<filter>`, `<RadialGradient>`, `useAnimatedProps`를 쓰지 않아요.
 * - 모든 색은 `@noteapp/ui` 테마 토큰(`useThemeColors()`)에서만 가져와요.
 */
export const HashtagGraphSvgLayer = memo(function HashtagGraphSvgLayer({
  worldWidth,
  worldHeight,
  mode,
  zoomTier = 'balanced',
  orbitRings,
  clusterHulls,
  edges,
  nodes,
  hops,
  focusedTag,
  focusedCluster,
  draggingTag,
  dragNeighbors,
  matchedTags,
}: HashtagGraphSvgLayerProps) {
  const { colors, dark } = useThemeColors();

  const clusterPalette = useMemo(
    () => [
      { accent: colors.primary, soft: colors.primarySoft },
      { accent: colors.cal1, soft: colors.cal1Soft },
      { accent: colors.cal2, soft: colors.cal2Soft },
      { accent: colors.event, soft: colors.eventSoft },
      { accent: colors.person, soft: colors.personSoft },
      { accent: colors.idea, soft: colors.ideaSoft },
    ],
    [colors],
  );

  const hasFocus = Boolean(focusedTag && nodes.some((n) => n.tag === focusedTag));

  const clusterCentroidById = useMemo(() => {
    const map = new Map<number, { x: number; y: number }>();
    for (const entry of clusterHulls) {
      map.set(entry.id, { x: entry.hull.cx, y: entry.hull.cy });
    }
    return map;
  }, [clusterHulls]);

  const nodeClusterByTag = useMemo(() => {
    const map = new Map<string, number>();
    for (const n of nodes) map.set(n.tag, n.cluster);
    return map;
  }, [nodes]);

  const activeAccent = useMemo(() => {
    if (draggingTag) {
      const c = nodeClusterByTag.get(draggingTag);
      if (c !== undefined) return clusterPalette[c % clusterPalette.length].accent;
    }
    if (focusedCluster !== undefined) {
      return clusterPalette[focusedCluster % clusterPalette.length].accent;
    }
    return colors.primary;
  }, [clusterPalette, colors.primary, draggingTag, focusedCluster, nodeClusterByTag]);

  // 배경 노드 먼저, 중심·선택·드래그 노드를 가장 위에 그려 겹침 시각 위계를 깔끔히 유지해요.
  const orderedNodes = useMemo(() => {
    return [...nodes].sort((a, b) => {
      const rank = (n: PositionedTagNode) => {
        if (draggingTag === n.tag) return 5;
        if (focusedTag === n.tag) return 4;
        const hop = hops.get(n.tag) ?? Infinity;
        if (hop === 1) return 3;
        if (n.isHub) return 2;
        return 1;
      };
      return rank(a) - rank(b);
    });
  }, [draggingTag, focusedTag, hops, nodes]);

  if (worldWidth <= 0 || worldHeight <= 0) return null;

  return (
    <Svg
      width={worldWidth}
      height={worldHeight}
      pointerEvents="none"
      style={StyleSheet.absoluteFill}
    >
      {/* 1층: 오빗 동심원 레이더 또는 유기적 수채화 군집 영역 */}
      {mode === 'orbit' && orbitRings ? (
        <G>
          <Line
            x1={orbitRings.cx - orbitRings.r2 - 18}
            y1={orbitRings.cy}
            x2={orbitRings.cx + orbitRings.r2 + 18}
            y2={orbitRings.cy}
            stroke={colors.border}
            strokeOpacity={0.6}
            strokeWidth={1}
            strokeDasharray="2 6"
          />
          <Line
            x1={orbitRings.cx}
            y1={orbitRings.cy - orbitRings.r2 - 18}
            x2={orbitRings.cx}
            y2={orbitRings.cy + orbitRings.r2 + 18}
            stroke={colors.border}
            strokeOpacity={0.6}
            strokeWidth={1}
            strokeDasharray="2 6"
          />
          <Circle
            cx={orbitRings.cx}
            cy={orbitRings.cy}
            r={orbitRings.r2}
            fill="none"
            stroke={colors.border}
            strokeOpacity={0.95}
            strokeWidth={1.15}
            strokeDasharray="3.5 5"
          />
          <Circle
            cx={orbitRings.cx}
            cy={orbitRings.cy}
            r={orbitRings.r1}
            fill={colors.primarySoft}
            fillOpacity={dark ? 0.24 : 0.18}
            stroke={colors.primary}
            strokeOpacity={dark ? 0.5 : 0.34}
            strokeWidth={1.25}
            strokeDasharray="4.5 4"
          />
          {/* 중심 허브 주변 이중 플랫 오라 (필터와 그라디언트 없이 부드러운 깊이감 제공) */}
          <Circle
            cx={orbitRings.cx}
            cy={orbitRings.cy}
            r={44}
            fill={colors.primarySoft}
            fillOpacity={0.38}
          />
          <Circle
            cx={orbitRings.cx}
            cy={orbitRings.cy}
            r={31}
            fill={colors.primarySoft}
            fillOpacity={0.68}
          />
        </G>
      ) : (
        <G>
          {clusterHulls.map((entry) => {
            if (!entry.hull.path) return null;
            const tone = clusterPalette[entry.id % clusterPalette.length];
            const isFocusedGroup = focusedCluster === entry.id;
            const auraOpacity = entry.isSingleHub
              ? dark
                ? 0.2
                : 0.26
              : hasFocus
                ? isFocusedGroup
                  ? 0.38
                  : 0.09
                : dark
                  ? 0.24
                  : 0.34;
            const bodyOpacity = entry.isSingleHub
              ? dark
                ? 0.28
                : 0.42
              : hasFocus
                ? isFocusedGroup
                  ? 0.72
                  : 0.2
                : dark
                  ? 0.42
                  : 0.62;
            const strokeOpacity = entry.isSingleHub
              ? dark
                ? 0.42
                : 0.34
              : hasFocus
                ? isFocusedGroup
                  ? 0.48
                  : 0.12
                : dark
                  ? 0.42
                  : 0.3;
            return (
              <G key={`hull-${entry.id}`}>
                {entry.hull.auraPath ? (
                  <Path d={entry.hull.auraPath} fill={tone.soft} fillOpacity={auraOpacity} />
                ) : null}
                <Path
                  d={entry.hull.path}
                  fill={tone.soft}
                  fillOpacity={bodyOpacity}
                  stroke={tone.accent}
                  strokeOpacity={strokeOpacity}
                  strokeWidth={entry.isSingleHub ? 1.35 : 1.15}
                  strokeDasharray={entry.isSingleHub ? '4.5 4' : undefined}
                />
              </G>
            );
          })}
        </G>
      )}

      {/* 2층: 곡선 베지어 연결선 + 활성 1촌 이중 스트로크 글로우 + 의미 유사 실점선 */}
      <G>
        {edges.map((edge, idx) => {
          const isSemantic = edge.kind === 'semantic';
          const sourceCluster = nodeClusterByTag.get(edge.source);
          const centroid =
            mode === 'map' && edge.sameCluster && sourceCluster !== undefined
              ? clusterCentroidById.get(sourceCluster)
              : undefined;
          const d = buildCurvedEdgePath(edge.x1, edge.y1, edge.x2, edge.y2, {
            centroid,
            sameCluster: mode === 'map' && edge.sameCluster,
            isSemantic,
            edgeIndex: idx,
          });
          if (!d) return null;

          const isMacroOverview = mode === 'map' && !hasFocus && zoomTier === 'macro';

          const strokeW =
            edge.focusDepth === 1 || edge.isDragEdge
              ? 2.2 + Math.min(1.8, edge.weight * 0.42)
              : isMacroOverview
                ? edge.sameCluster
                  ? 2.1 + Math.min(1.2, edge.weight * 0.3)
                  : 1.9 + Math.min(1.4, edge.weight * 0.32)
                : edge.focusDepth === 2
                  ? 1.5
                  : edge.sameCluster
                    ? 1.45
                    : 1.15;

          const opacity = draggingTag
            ? edge.isDragEdge
              ? 0.94
              : 0.14
            : mode === 'orbit'
              ? edge.focusDepth === 1
                ? 0.88
                : 0.48
              : edge.focusDepth === 1
                ? 0.92
                : edge.focusDepth === 2
                  ? 0.56
                  : hasFocus
                    ? 0.16
                    : isMacroOverview
                      ? isSemantic
                        ? dark
                          ? 0.62
                          : 0.56
                        : edge.sameCluster
                          ? dark
                            ? 0.66
                            : 0.56
                          : dark
                            ? 0.58
                            : 0.48
                      : isSemantic
                        ? 0.52
                        : edge.sameCluster
                          ? 0.42
                          : 0.26;

          const sourceAccent =
            sourceCluster !== undefined
              ? clusterPalette[sourceCluster % clusterPalette.length].accent
              : colors.primary;

          const strokeColor = isSemantic
            ? colors.ai
            : edge.focusDepth === 1 || edge.isDragEdge
              ? mode === 'orbit'
                ? colors.primary
                : activeAccent
              : isMacroOverview && edge.sameCluster
                ? sourceAccent
                : !edge.sameCluster && !hasFocus
                  ? colors.primary
                  : colors.mutedForeground;

          const showUnderlayGlow =
            edge.isDragEdge ||
            edge.focusDepth === 1 ||
            (!hasFocus && (isMacroOverview || !edge.sameCluster) && mode === 'map');

          return (
            <G key={edge.key}>
              {showUnderlayGlow ? (
                <Path
                  d={d}
                  fill="none"
                  stroke={strokeColor}
                  strokeWidth={strokeW + (isMacroOverview ? 6 : 5)}
                  strokeOpacity={
                    edge.focusDepth === 1 || edge.isDragEdge
                      ? 0.16
                      : isMacroOverview
                        ? dark
                          ? 0.14
                          : 0.09
                        : 0.08
                  }
                  strokeLinecap="round"
                />
              ) : null}
              <Path
                d={d}
                fill="none"
                stroke={strokeColor}
                strokeWidth={strokeW}
                strokeOpacity={opacity}
                strokeDasharray={
                  isSemantic ? (isMacroOverview ? '6 4.5' : '4.5 3.5') : undefined
                }
                strokeLinecap="round"
              />
            </G>
          );
        })}
      </G>

      {/* 3층a: Dual-Arc 도넛 링 (일정/할 일/세션 비율) + 교차 허브 고리 및 다이아몬드 노치 */}
      <G>
        {orderedNodes.map((node) => {
          const hop = hops.get(node.tag) ?? Infinity;
          const isDraggingNode = draggingTag === node.tag;
          const isSelected = hasFocus && (mode === 'orbit' ? node.hop === 0 : hop === 0);
          const isDirect = hasFocus && (mode === 'orbit' ? node.hop === 1 : hop === 1);
          const isSecondHop = hasFocus && (mode === 'orbit' ? node.hop === 2 : hop === 2);
          const isSearchMatch = Boolean(matchedTags?.has(node.tag));
          const isDragHighlighted = Boolean(dragNeighbors?.has(node.tag));

          const nodeOpacity = dragNeighbors
            ? isDragHighlighted
              ? 1
              : 0.34
            : matchedTags
              ? isSearchMatch || isSelected
                ? 1
                : 0.32
              : mode === 'orbit'
                ? isSelected || isDirect
                  ? 1
                  : 0.9
                : hasFocus
                  ? isSelected || isDirect
                    ? 1
                    : isSecondHop
                      ? 0.82
                      : 0.36
                  : node.isHub
                    ? 1
                    : 0.94;

          const breakdown = computeDomainArcBreakdown(node.items);
          const ringR = node.radius + (isDraggingNode ? 2.5 : 1.5);
          const ringW = isSelected || isDraggingNode ? 4.2 : isDirect || node.isHub ? 3.5 : 3.0;
          const crossHaloR = ringR + 4.4;
          const notchY = node.y - crossHaloR;

          const domainColor = (kind: 'event' | 'task' | 'document') => {
            if (kind === 'document') return colors.idea;
            if (kind === 'task') return colors.task;
            return colors.event;
          };

          return (
            <G key={`ring-${node.tag}`} opacity={nodeOpacity}>
              {/* 선택 또는 드래그 포커스 점선 레티클 */}
              {isSelected || isDraggingNode ? (
                <Circle
                  cx={node.x}
                  cy={node.y}
                  r={ringR + 7.5}
                  fill={colors.primarySoft}
                  fillOpacity={0.42}
                  stroke={colors.primary}
                  strokeWidth={1.5}
                  strokeOpacity={0.72}
                  strokeDasharray="3.5 3"
                />
              ) : null}

              {/* 캘린더 + 세션 교차 허브 시그니처 고리 및 12시 다이아몬드 노치 */}
              {breakdown.isCrossDomain ? (
                <G>
                  <Circle
                    cx={node.x}
                    cy={node.y}
                    r={crossHaloR}
                    fill={colors.primarySoft}
                    fillOpacity={dark ? 0.42 : 0.32}
                    stroke={colors.primary}
                    strokeWidth={1.25}
                    strokeOpacity={dark ? 0.62 : 0.46}
                  />
                  <Path
                    d={`M ${node.x} ${notchY - 3.6} L ${node.x + 3.6} ${notchY} L ${node.x} ${notchY + 3.6} L ${node.x - 3.6} ${notchY} Z`}
                    fill={colors.primary}
                    stroke={colors.card}
                    strokeWidth={1.1}
                  />
                </G>
              ) : null}

              {/* 중앙 흰 배경 + 은은한 도넛 트랙 */}
              <Circle
                cx={node.x}
                cy={node.y}
                r={ringR}
                fill={colors.card}
                stroke={colors.muted}
                strokeWidth={ringW}
              />

              {/* 도메인 비율별 Dual-Arc 원호 (단일 도메인은 완전한 Circle로 360도 붕괴 방지) */}
              {breakdown.segments.length === 1 ? (
                <Circle
                  cx={node.x}
                  cy={node.y}
                  r={ringR}
                  fill="none"
                  stroke={domainColor(breakdown.segments[0].kind)}
                  strokeWidth={ringW}
                />
              ) : (
                breakdown.segments.map((seg) => {
                  const arcD = buildSvgArcPath(
                    node.x,
                    node.y,
                    ringR,
                    seg.startDeg,
                    seg.endDeg,
                  );
                  if (!arcD) return null;
                  return (
                    <Path
                      key={`${node.tag}-${seg.kind}`}
                      d={arcD}
                      fill="none"
                      stroke={domainColor(seg.kind)}
                      strokeWidth={ringW}
                      strokeLinecap="round"
                    />
                  );
                })
              )}
            </G>
          );
        })}
      </G>
    </Svg>
  );
});

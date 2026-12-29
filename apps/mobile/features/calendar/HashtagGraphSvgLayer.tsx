import { memo, useMemo } from 'react';
import { StyleSheet } from 'react-native';
import Svg, { Circle, G, Line, Path } from 'react-native-svg';

import { useThemeColors } from '@/lib/theme';

import {
  buildCurvedEdgePath,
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
  orbitRings?: SvgOrbitRings;
  clusterHulls: readonly SvgClusterHullEntry[];
  edges: readonly PositionedTagEdge[];
  nodes: readonly PositionedTagNode[];
  focusedTag?: string;
  focusedCluster?: number;
  hiddenTag?: string | null;
};

/**
 * KICK 정적 배경 레이어(1층: 유기적 수채화 군집 블롭 / 오빗 레이더, 2층: 곡선 베지어 별자리 간선 + 글로우).
 * - 노드 Dual-Arc 도넛 링은 각 `DraggableKickNode` 내부 미니 `<Svg>`로 분리해,
 *   드래그 이동 프레임 동안 이 배경 `<Svg>`는 리렌더 0회 · Android 비트맵 재할당 0회로 동결돼요.
 * - `hiddenTag`는 `.map()` 내부에서 건너뛰어 `edgeIndex` 패리티가 바뀌지 않고, 다른 곡선이 뒤집히지 않아요.
 */
export const HashtagGraphSvgLayer = memo(function HashtagGraphSvgLayer({
  worldWidth,
  worldHeight,
  mode,
  orbitRings,
  clusterHulls,
  edges,
  nodes,
  focusedTag,
  focusedCluster,
  hiddenTag,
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
    if (focusedCluster !== undefined) {
      return clusterPalette[focusedCluster % clusterPalette.length].accent;
    }
    return colors.primary;
  }, [clusterPalette, colors.primary, focusedCluster]);

  if (worldWidth <= 0 || worldHeight <= 0) return null;

  return (
    <Svg
      width={worldWidth}
      height={worldHeight}
      pointerEvents="none"
      style={StyleSheet.absoluteFill}
    >
      {/* 1층: 오빗 동심원 레이더 또는 유기적 수채화 군집 섬 */}
      {mode === 'orbit' && orbitRings ? (
        <G>
          <Line
            x1={orbitRings.cx - orbitRings.r2 - 18}
            y1={orbitRings.cy}
            x2={orbitRings.cx + orbitRings.r2 + 18}
            y2={orbitRings.cy}
            stroke={colors.border}
            strokeOpacity={dark ? 0.65 : 0.55}
            strokeWidth={1}
            strokeDasharray="2 6"
          />
          <Line
            x1={orbitRings.cx}
            y1={orbitRings.cy - orbitRings.r2 - 18}
            x2={orbitRings.cx}
            y2={orbitRings.cy + orbitRings.r2 + 18}
            stroke={colors.border}
            strokeOpacity={dark ? 0.65 : 0.55}
            strokeWidth={1}
            strokeDasharray="2 6"
          />
          <Circle
            cx={orbitRings.cx}
            cy={orbitRings.cy}
            r={orbitRings.r2}
            fill="none"
            stroke={colors.border}
            strokeOpacity={dark ? 0.9 : 0.95}
            strokeWidth={1.15}
            strokeDasharray="3.5 5"
          />
          <Circle
            cx={orbitRings.cx}
            cy={orbitRings.cy}
            r={orbitRings.r1}
            fill={colors.primarySoft}
            fillOpacity={dark ? 0.28 : 0.18}
            stroke={colors.primary}
            strokeOpacity={dark ? 0.52 : 0.36}
            strokeWidth={1.25}
            strokeDasharray="4.5 4"
          />
          {/* 중심 허브 주변 이중 플랫 오라 (필터·그라디언트 없이 부드러운 깊이감) */}
          <Circle
            cx={orbitRings.cx}
            cy={orbitRings.cy}
            r={42}
            fill={colors.primarySoft}
            fillOpacity={dark ? 0.42 : 0.34}
          />
          <Circle
            cx={orbitRings.cx}
            cy={orbitRings.cy}
            r={29}
            fill={colors.primarySoft}
            fillOpacity={dark ? 0.68 : 0.6}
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
                ? 0.22
                : 0.24
              : hasFocus
                ? isFocusedGroup
                  ? dark
                    ? 0.46
                    : 0.42
                  : dark
                    ? 0.1
                    : 0.08
                : 0.34;
            const bodyOpacity = entry.isSingleHub
              ? dark
                ? 0.32
                : 0.38
              : hasFocus
                ? isFocusedGroup
                  ? 0.78
                  : dark
                    ? 0.2
                    : 0.18
                : dark
                  ? 0.62
                  : 0.64;
            const strokeOpacity = entry.isSingleHub
              ? dark
                ? 0.44
                : 0.34
              : hasFocus
                ? isFocusedGroup
                  ? dark
                    ? 0.62
                    : 0.5
                  : dark
                    ? 0.16
                    : 0.12
                : dark
                  ? 0.44
                  : 0.32;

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
                  strokeWidth={entry.isSingleHub ? 1.25 : 1.15}
                  strokeDasharray={entry.isSingleHub ? '4 4' : undefined}
                />
              </G>
            );
          })}
        </G>
      )}

      {/* 2층: 곡선 베지어 별자리 간선 + 활성/교차 글로우 + 의미 유사 실점선 */}
      <G>
        {edges.map((edge, idx) => {
          // 반드시 .map() 안에서 건너뛰어 edgeIndex 패리티를 보존해요.
          if (hiddenTag && (edge.source === hiddenTag || edge.target === hiddenTag)) {
            return null;
          }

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

          const isDirectFocus =
            hasFocus && (edge.source === focusedTag || edge.target === focusedTag);
          const isFocusDepth2 = !isDirectFocus && edge.focusDepth === 2;

          const strokeW = isDirectFocus
            ? 2.3 + Math.min(1.5, edge.weight * 0.35)
            : isFocusDepth2
              ? 1.5
              : !edge.sameCluster
                ? 1.75 + Math.min(1.0, edge.weight * 0.28)
                : 1.45;

          const baseOpacity =
            mode === 'orbit'
              ? isDirectFocus
                ? dark
                  ? 0.92
                  : 0.88
                : dark
                  ? 0.56
                  : 0.48
              : isDirectFocus
                ? dark
                  ? 0.94
                  : 0.9
                : isFocusDepth2
                  ? dark
                    ? 0.56
                    : 0.52
                  : hasFocus
                    ? dark
                      ? 0.18
                      : 0.13
                    : isSemantic
                      ? dark
                        ? 0.64
                        : 0.54
                      : !edge.sameCluster
                        ? dark
                          ? 0.62
                          : 0.52
                        : dark
                          ? 0.54
                          : 0.44;

          const opacity = hiddenTag ? baseOpacity * 0.38 : baseOpacity;

          const sourceAccent =
            sourceCluster !== undefined
              ? clusterPalette[sourceCluster % clusterPalette.length].accent
              : colors.primary;

          const strokeColor = isSemantic
            ? colors.ai
            : isDirectFocus
              ? mode === 'orbit'
                ? colors.primary
                : activeAccent
              : !edge.sameCluster && !hasFocus
                ? colors.primary
                : edge.sameCluster && !hasFocus
                  ? sourceAccent
                  : colors.mutedForeground;

          const showUnderlayGlow =
            !hiddenTag &&
            (isDirectFocus || (!hasFocus && !edge.sameCluster && mode === 'map'));

          return (
            <G key={edge.key}>
              {showUnderlayGlow ? (
                <Path
                  d={d}
                  fill="none"
                  stroke={strokeColor}
                  strokeWidth={strokeW + 5.5}
                  strokeOpacity={
                    isDirectFocus ? (dark ? 0.24 : 0.17) : dark ? 0.16 : 0.1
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
                strokeDasharray={isSemantic ? '4.5 3.5' : undefined}
                strokeLinecap="round"
              />
            </G>
          );
        })}
      </G>
    </Svg>
  );
});

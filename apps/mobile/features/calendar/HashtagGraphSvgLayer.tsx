import { memo, useMemo } from 'react';
import { StyleSheet } from 'react-native';
import Svg, { Ellipse, G, Path } from 'react-native-svg';

import { useThemeColors } from '@/lib/theme';

import {
  type AmbientNebulaWash,
  buildCurvedEdgePath,
  type PositionedTagEdge,
} from './hashtags';

export type KickStageMode = 'constellation' | 'galaxy';

export type HashtagGraphSvgLayerProps = {
  worldWidth: number;
  worldHeight: number;
  mode: KickStageMode;
  washes: readonly AmbientNebulaWash[];
  edges: readonly PositionedTagEdge[];
  activeCluster?: number;
  hiddenTag?: string | null;
};

const STARFIELD_COORDS: readonly (readonly [number, number])[] = [
  [0.08, 0.14],
  [0.19, 0.31],
  [0.34, 0.11],
  [0.47, 0.24],
  [0.63, 0.12],
  [0.84, 0.16],
  [0.92, 0.33],
  [0.11, 0.64],
  [0.29, 0.56],
  [0.71, 0.43],
  [0.89, 0.69],
  [0.14, 0.87],
  [0.38, 0.91],
  [0.58, 0.78],
  [0.79, 0.9],
  [0.93, 0.84],
];

const ACCENT_STAR_COORDS: readonly (readonly [number, number])[] = [
  [0.24, 0.12],
  [0.78, 0.24],
  [0.14, 0.44],
  [0.86, 0.52],
  [0.32, 0.86],
  [0.68, 0.88],
];

function buildDotFieldPath(
  coords: readonly (readonly [number, number])[],
  width: number,
  height: number,
): string {
  if (width <= 0 || height <= 0) return '';
  let d = '';
  for (const [nx, ny] of coords) {
    const x = Math.round(nx * width * 10) / 10;
    const y = Math.round(ny * height * 10) / 10;
    d += `M ${x} ${y} l 0.1 0 `;
  }
  return d.trim();
}

/**
 * KICK 2.0 ("Kinetic Nebula") 정적 배경 SVG 레이어예요.
 * - 1층: 경계선(`stroke="none"`) 없는 3단계 비대칭 수채화 성운 워시 + 단일 `<Path>` 미세 별빛
 * - 2층: 글로우 언더레이를 품은 곡선 베지어 리본 간선(별자리 <= 9개, 은하 <= 7개)
 * - 드래그 이동 프레임 동안 React 리렌더 0회 · Android `SvgView` 비트맵 재할당 0회로 동결돼요.
 * - `hiddenTag`는 반드시 `.map()` 내부에서 건너뛰어 `edgeIndex` 패리티가 뒤집히지 않아요.
 */
export const HashtagGraphSvgLayer = memo(function HashtagGraphSvgLayer({
  worldWidth,
  worldHeight,
  mode,
  washes,
  edges,
  activeCluster,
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

  const activeAccent = useMemo(() => {
    if (activeCluster !== undefined) {
      return clusterPalette[Math.abs(activeCluster) % clusterPalette.length].accent;
    }
    return colors.primary;
  }, [activeCluster, clusterPalette, colors.primary]);

  const starFieldPath = useMemo(
    () => buildDotFieldPath(STARFIELD_COORDS, worldWidth, worldHeight),
    [worldHeight, worldWidth],
  );

  const accentStarPath = useMemo(
    () => buildDotFieldPath(ACCENT_STAR_COORDS, worldWidth, worldHeight),
    [worldHeight, worldWidth],
  );

  if (worldWidth <= 0 || worldHeight <= 0) return null;

  return (
    <Svg
      width={worldWidth}
      height={worldHeight}
      pointerEvents="none"
      style={StyleSheet.absoluteFill}
    >
      {/* 1층: 경계선 없는 3단계 비대칭 수채화 성운 워시 (필터·그라디언트 0개) */}
      <G>
        {washes.map((wash) => {
          const tone = clusterPalette[Math.abs(wash.clusterId) % clusterPalette.length];
          const isSecondaryBridgeBlush = wash.id >= 1000;

          return (
            <G key={`nebula-${wash.id}`}>
              {wash.steps.map((step) => {
                const ex = Math.round((wash.cx + step.offsetX) * 10) / 10;
                const ey = Math.round((wash.cy + step.offsetY) * 10) / 10;
                const fill = step.tier === 'inner' ? tone.accent : tone.soft;
                let fillOpacity: number;
                if (isSecondaryBridgeBlush) {
                  fillOpacity =
                    step.tier === 'outer'
                      ? dark
                        ? 0.28
                        : 0.44
                      : step.tier === 'mid'
                        ? dark
                          ? 0.4
                          : 0.62
                        : dark
                          ? 0.08
                          : 0.05;
                } else if (mode === 'galaxy') {
                  fillOpacity =
                    step.tier === 'outer'
                      ? dark
                        ? 0.42
                        : 0.62
                      : step.tier === 'mid'
                        ? dark
                          ? 0.62
                          : 0.82
                        : dark
                          ? 0.12
                          : 0.08;
                } else {
                  fillOpacity =
                    step.tier === 'outer'
                      ? dark
                        ? 0.48
                        : 0.78
                      : step.tier === 'mid'
                        ? dark
                          ? 0.72
                          : 0.94
                        : dark
                          ? 0.14
                          : 0.085;
                }

                return (
                  <Ellipse
                    key={`nebula-${wash.id}-${step.tier}`}
                    cx={ex}
                    cy={ey}
                    rx={step.rx}
                    ry={step.ry}
                    transform={
                      step.rotationDeg !== 0
                        ? `rotate(${step.rotationDeg} ${ex} ${ey})`
                        : undefined
                    }
                    fill={fill}
                    fillOpacity={fillOpacity}
                  />
                );
              })}
            </G>
          );
        })}
      </G>

      {/* 1b층: 단일 <Path> 미세 별빛 텍스처 (Fabric 노드 2개만 사용) */}
      <G>
        {starFieldPath ? (
          <Path
            d={starFieldPath}
            fill="none"
            stroke={dark ? colors.mutedForeground : colors.border}
            strokeOpacity={dark ? 0.3 : 0.68}
            strokeWidth={2.2}
            strokeLinecap="round"
          />
        ) : null}
        {accentStarPath ? (
          <Path
            d={accentStarPath}
            fill="none"
            stroke={activeAccent}
            strokeOpacity={dark ? 0.36 : 0.24}
            strokeWidth={2.6}
            strokeLinecap="round"
          />
        ) : null}
      </G>

      {/* 2층: 글로우 곡선 베지어 별자리 리본 + 은하 다리 */}
      <G>
        {edges.map((edge, idx) => {
          // 반드시 .map() 안에서 건너뛰어 edgeIndex 곡률 패리티를 유지해요.
          if (hiddenTag && (edge.source === hiddenTag || edge.target === hiddenTag)) {
            return null;
          }

          const isSemantic = edge.kind === 'semantic';
          const isSiblingChord = mode === 'constellation' && edge.focusDepth === 2;
          const d = buildCurvedEdgePath(edge.x1, edge.y1, edge.x2, edge.y2, {
            sameCluster: edge.sameCluster,
            isSemantic,
            edgeIndex: idx,
          });
          if (!d) return null;

          const dimFactor = hiddenTag ? 0.36 : 1;

          if (isSiblingChord) {
            return (
              <Path
                key={edge.key}
                d={d}
                fill="none"
                stroke={activeAccent}
                strokeWidth={1.15}
                strokeOpacity={(dark ? 0.28 : 0.22) * dimFactor}
                strokeLinecap="round"
              />
            );
          }

          const strokeColor = isSemantic
            ? colors.ai
            : mode === 'galaxy'
              ? colors.primary
              : !edge.sameCluster
                ? colors.primary
                : activeAccent;

          const coreWidth = isSemantic
            ? 1.85
            : mode === 'galaxy'
              ? 1.9 + Math.min(1.5, edge.weight * 0.32)
              : 2.1 + Math.min(1.1, edge.weight * 0.26);

          const coreOpacity = isSemantic
            ? (dark ? 0.72 : 0.58) * dimFactor
            : mode === 'galaxy'
              ? (dark ? 0.78 : 0.64) * dimFactor
              : (dark ? 0.9 : 0.8) * dimFactor;

          const glowOpacity = isSemantic
            ? (dark ? 0.13 : 0.08) * dimFactor
            : (dark ? 0.22 : 0.14) * dimFactor;

          return (
            <G key={edge.key}>
              {!hiddenTag ? (
                <Path
                  d={d}
                  fill="none"
                  stroke={strokeColor}
                  strokeWidth={coreWidth + 6.5}
                  strokeOpacity={glowOpacity}
                  strokeLinecap="round"
                />
              ) : null}
              <Path
                d={d}
                fill="none"
                stroke={strokeColor}
                strokeWidth={coreWidth}
                strokeOpacity={coreOpacity}
                strokeDasharray={isSemantic ? '4.5 4' : undefined}
                strokeLinecap="round"
              />
            </G>
          );
        })}
      </G>
    </Svg>
  );
});

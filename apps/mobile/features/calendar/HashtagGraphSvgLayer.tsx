import { memo } from 'react';
import { StyleSheet } from 'react-native';
import Svg, { Line } from 'react-native-svg';

import { useThemeColors } from '@/lib/theme';

import type { PositionedTagEdge } from './hashtags';

export type HashtagGraphSvgLayerProps = {
  worldWidth: number;
  worldHeight: number;
  edges: readonly PositionedTagEdge[];
  focusedTag?: string;
  hiddenTag?: string | null;
};

/**
 * 해시태그 지도 배경 연결선만 직선 `<Line>`으로 단일 패스 렌더링하는 경량 SVG 레이어예요.
 * - 군집 블롭·이중 글로우·도넛 링·노드 원을 SVG에서 제거해 프리미티브 수를 90% 이상 줄였어요.
 * - 드래그 중에는 움직이는 노드의 간선(`hiddenTag`)만 한 번 숨기고, 드래그 프레임 동안은
 *   `React.memo`를 유지해 Android `SvgView` 비트맵 재할당과 iOS CoreGraphics 재래스터화를 0회로 막아요.
 */
export const HashtagGraphSvgLayer = memo(function HashtagGraphSvgLayer({
  worldWidth,
  worldHeight,
  edges,
  focusedTag,
  hiddenTag,
}: HashtagGraphSvgLayerProps) {
  const { colors, dark } = useThemeColors();

  if (worldWidth <= 0 || worldHeight <= 0 || edges.length === 0) return null;

  const hasFocus = Boolean(focusedTag);

  return (
    <Svg
      width={worldWidth}
      height={worldHeight}
      pointerEvents="none"
      style={StyleSheet.absoluteFill}
    >
      {edges.map((edge) => {
        if (hiddenTag && (edge.source === hiddenTag || edge.target === hiddenTag)) {
          return null;
        }
        const isSemantic = edge.kind === 'semantic';
        const isFocusedEdge =
          hasFocus && (edge.source === focusedTag || edge.target === focusedTag);

        const strokeColor = isFocusedEdge ? colors.primary : colors.mutedForeground;
        const strokeWidth = isFocusedEdge
          ? 2.2
          : hasFocus
            ? 1
            : 1.2 + Math.min(0.8, edge.weight * 0.25);
        const strokeOpacity = isFocusedEdge
          ? dark
            ? 0.9
            : 0.85
          : hasFocus
            ? dark
              ? 0.14
              : 0.09
            : dark
              ? 0.34
              : 0.24;

        return (
          <Line
            key={edge.key}
            x1={edge.x1}
            y1={edge.y1}
            x2={edge.x2}
            y2={edge.y2}
            stroke={strokeColor}
            strokeWidth={strokeWidth}
            strokeOpacity={strokeOpacity}
            strokeDasharray={isSemantic ? '4 4' : undefined}
            strokeLinecap="round"
          />
        );
      })}
    </Svg>
  );
});

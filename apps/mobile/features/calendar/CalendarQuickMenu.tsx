import { Icon, Scrim, Text, cn } from '@noteapp/ui';
import type { LucideIcon } from 'lucide-react-native';
import { type ComponentRef, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type LayoutChangeEvent, Modal, Pressable, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { computeQuickMenuLayout, type QuickMenuAnchor } from './model';

export interface QuickMenuAction {
  icon: LucideIcon;
  label: string;
  ai?: boolean;
  onPress: () => void;
}

const BADGE_SIZE = 36;
const ESTIMATED_ACTION_WIDTH = 52;
const ACTION_GAP = 10;
const ESTIMATED_ACTIONS_HEIGHT = 96;

/** 날짜를 길게 눌렀을 때 누른 날짜 위치에 뜨는 부채꼴 빠른 메뉴. 디자인 시스템 QuickActionMenu 규격을 따라요. */
export function CalendarQuickMenu({
  dateLabel,
  actions,
  anchor,
  onClose,
}: {
  dateLabel: string;
  actions: readonly QuickMenuAction[];
  anchor?: QuickMenuAnchor;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const windowSize = useWindowDimensions();
  const overlayRef = useRef<ComponentRef<typeof View>>(null);
  const [overlayBox, setOverlayBox] = useState({
    x: 0,
    y: 0,
    width: windowSize.width,
    height: windowSize.height,
  });
  const [actionsSize, setActionsSize] = useState(() => ({
    width: actions.length * ESTIMATED_ACTION_WIDTH + Math.max(0, actions.length - 1) * ACTION_GAP,
    height: ESTIMATED_ACTIONS_HEIGHT,
  }));

  const measureOverlay = useCallback(() => {
    const node = overlayRef.current;
    if (!node || typeof node.measureInWindow !== 'function') return;
    node.measureInWindow((x, y, width, height) => {
      if (width > 0 && height > 0) {
        setOverlayBox((prev) =>
          prev.x === x && prev.y === y && prev.width === width && prev.height === height
            ? prev
            : { x, y, width, height },
        );
      }
    });
  }, []);

  useEffect(() => {
    measureOverlay();
  }, [anchor, measureOverlay, windowSize.height, windowSize.width]);

  const handleOverlayLayout = useCallback(
    (e: LayoutChangeEvent) => {
      const { width, height } = e.nativeEvent.layout;
      if (width > 0 && height > 0) {
        setOverlayBox((prev) =>
          prev.width === width && prev.height === height ? prev : { ...prev, width, height },
        );
      }
      measureOverlay();
    },
    [measureOverlay],
  );

  const handleActionsLayout = useCallback((e: LayoutChangeEvent) => {
    const width = Math.round(e.nativeEvent.layout.width);
    const height = Math.round(e.nativeEvent.layout.height);
    if (width > 0 && height > 0) {
      setActionsSize((prev) =>
        prev.width === width && prev.height === height ? prev : { width, height },
      );
    }
  }, []);

  const layout = useMemo(() => {
    if (!anchor) return null;
    const localAnchor: QuickMenuAnchor = {
      x: anchor.x - overlayBox.x,
      y: anchor.y - overlayBox.y,
    };
    return computeQuickMenuLayout({
      anchor: localAnchor,
      overlayWidth: overlayBox.width > 0 ? overlayBox.width : windowSize.width,
      overlayHeight: overlayBox.height > 0 ? overlayBox.height : windowSize.height,
      actionsWidth: actionsSize.width,
      actionsHeight: actionsSize.height,
      badgeSize: BADGE_SIZE,
      topInset: insets.top + 8,
      bottomInset: insets.bottom + 8,
    });
  }, [
    actionsSize.height,
    actionsSize.width,
    anchor,
    insets.bottom,
    insets.top,
    overlayBox,
    windowSize.height,
    windowSize.width,
  ]);

  const mid = (actions.length - 1) / 2;
  const openBelow = layout?.placement === 'below';

  const actionRow = (
    <View
      onLayout={handleActionsLayout}
      className={cn('flex-row gap-2.5', openBelow ? 'items-start' : 'items-end')}
    >
      {actions.map((action, index) => {
        // 누른 날짜를 감싸는 부채꼴 배치를 만들어요. 상단 공간이 좁으면 아래쪽으로 반전해요.
        const lift = (mid - Math.abs(index - mid)) * 14;
        return (
          <Pressable
            key={action.label}
            accessibilityRole="button"
            accessibilityLabel={`${dateLabel}일 ${action.label}`}
            onPress={action.onPress}
            className="items-center gap-1"
            style={openBelow ? { marginTop: lift } : { marginBottom: lift }}
          >
            <View
              className={cn(
                'h-12 w-12 items-center justify-center rounded-full shadow-lg shadow-black/20',
                action.ai ? 'bg-ai' : 'border border-border bg-popover',
              )}
            >
              <Icon
                as={action.icon}
                size={20}
                className={action.ai ? 'text-ai-foreground' : 'text-popover-foreground'}
              />
            </View>
            <View className="rounded-full bg-foreground px-2 py-0.5">
              <Text className="text-[11px] font-bold text-background">{action.label}</Text>
            </View>
          </Pressable>
        );
      })}
    </View>
  );

  const dateBadge = (
    <View className="h-9 w-9 items-center justify-center rounded-full border-2 border-primary bg-primary-soft">
      <Text className="text-[13px] font-bold text-primary-soft-foreground">{dateLabel}</Text>
    </View>
  );

  return (
    <Modal visible transparent statusBarTranslucent animationType="fade" onRequestClose={onClose}>
      <View
        ref={overlayRef}
        collapsable={false}
        onLayout={handleOverlayLayout}
        className={cn('flex-1', !layout && 'items-center justify-center px-6')}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="빠른 메뉴 닫기"
          onPress={onClose}
          className="absolute inset-0"
        >
          <Scrim />
        </Pressable>

        {layout ? (
          <>
            <View
              pointerEvents="none"
              style={{
                position: 'absolute',
                left: layout.badgeCenterX - BADGE_SIZE / 2,
                top: layout.badgeCenterY - BADGE_SIZE / 2,
              }}
            >
              {dateBadge}
            </View>
            <View
              style={{
                position: 'absolute',
                left: layout.actionsLeft,
                top: layout.actionsTop,
              }}
            >
              {actionRow}
            </View>
          </>
        ) : (
          <View className="items-center gap-2">
            {actionRow}
            {dateBadge}
          </View>
        )}
      </View>
    </Modal>
  );
}

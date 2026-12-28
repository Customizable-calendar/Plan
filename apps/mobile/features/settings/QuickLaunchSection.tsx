import { BottomSheet, Button, Icon, Input, Scrim, Text } from '@noteapp/ui';
import { router } from 'expo-router';
import { MicIcon, PenLineIcon, SearchIcon, XIcon } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { AppState, Modal, Platform, Pressable, Share, Switch, View } from 'react-native';

import { findCardsFromMemo } from '@/features/cards';
import { saveNote } from '@/features/notes';
import { useThemeColors } from '@/lib/theme';
import {
  ASSIST_ACTION_OPTIONS,
  type AssistAction,
  canDrawOverlay,
  getAssistAction,
  hasAssistOverlaySupport,
  hasOverlaySupport,
  hasQuickLaunchSupport,
  isDefaultAssistant,
  isQuickLauncherEnabled,
  openAssistantSettings,
  openAssistOverlayPreview,
  openSideButtonSettings,
  requestDefaultAssistant,
  requestOverlayPermission,
  setAssistAction,
  setKeepAliveOverlay,
  setQuickLauncherEnabled,
} from '@/modules/stt-native';

// 전원(측면) 버튼 길게 누르기(디지털 어시스턴트 오버레이), 측면 버튼 두 번 누르기,
// 녹음 중 화면 위 플로팅 아이콘을 한곳에서 설정해요.
// - Android: 기본 디지털 어시스턴트(ROLE_ASSISTANT)로 등록하면 빅스비나 제미나이처럼
//   전원 버튼을 길게 눌러 홈 화면이나 다른 앱 위에서 바로 빠른 메모와 녹음을 열 수 있어요.
// - iPhone: 단축어 앱에서 URL 열기(noteapp://...)를 만들어 동작 버튼이나 뒷면 두 번 탭에 연결해요.

const MEMO_LINK = 'noteapp://cards?focus=memo';
const RECORD_LINK = 'noteapp://stt?start=1';

export function QuickLaunchSection() {
  const { colors } = useThemeColors();
  const assistSupported = hasAssistOverlaySupport();
  const quickSupported = hasQuickLaunchSupport();
  const overlaySupported = hasOverlaySupport();

  const [defaultAssistant, setDefaultAssistant] = useState(() =>
    assistSupported ? isDefaultAssistant() : false,
  );
  const [assistAction, setAssistActionState] = useState<AssistAction>(() =>
    assistSupported ? getAssistAction() : 'overlay',
  );
  const [memoLauncher, setMemoLauncher] = useState(() =>
    quickSupported ? isQuickLauncherEnabled('memo') : false,
  );
  const [recordLauncher, setRecordLauncher] = useState(() =>
    quickSupported ? isQuickLauncherEnabled('record') : false,
  );
  const [overlayPermitted, setOverlayPermitted] = useState(() =>
    overlaySupported ? canDrawOverlay() : false,
  );
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewDraft, setPreviewDraft] = useState('');
  const [previewSaving, setPreviewSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!assistSupported && !quickSupported && !overlaySupported) return;
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      if (assistSupported) {
        setDefaultAssistant(isDefaultAssistant());
        setAssistActionState(getAssistAction());
      }
      if (quickSupported) {
        setMemoLauncher(isQuickLauncherEnabled('memo'));
        setRecordLauncher(isQuickLauncherEnabled('record'));
      }
      if (overlaySupported) {
        const ok = canDrawOverlay();
        setOverlayPermitted(ok);
        setKeepAliveOverlay(ok);
      }
    });
    return () => sub.remove();
  }, [assistSupported, quickSupported, overlaySupported]);

  const handleSelectAssistAction = (next: AssistAction) => {
    setAssistActionState(next);
    if (assistSupported) {
      setAssistAction(next);
    }
    const label = ASSIST_ACTION_OPTIONS.find((opt) => opt.value === next)?.label ?? next;
    setNotice(`전원 버튼 길게 누르기 기본 동작을 ${label}로 맞췄어요.`);
  };

  const handleRequestAssistant = async () => {
    if (!assistSupported) return;
    const held = await requestDefaultAssistant();
    const active = held || isDefaultAssistant();
    setDefaultAssistant(active);
    setNotice(
      active
        ? 'noteApp이 기본 디지털 어시스턴트로 연결됐어요. 이제 전원 버튼을 길게 누르면 바로 열려요.'
        : '기기 설정의 기본 디지털 어시스턴트 앱 목록에서 noteApp을 선택해 주세요.',
    );
  };

  const handleOpenPreview = () => {
    if (assistSupported) {
      openAssistOverlayPreview();
      return;
    }
    setPreviewOpen(true);
  };

  const handlePreviewSaveMemo = async () => {
    const trimmed = previewDraft.trim();
    if (!trimmed || previewSaving) return;
    setPreviewSaving(true);
    try {
      await saveNote({ text: trimmed });
      void findCardsFromMemo(trimmed);
      setPreviewDraft('');
      setPreviewOpen(false);
      setNotice('빠른 메모를 저장했어요. 메모 목록과 카드 추출에 바로 반영돼요.');
    } catch {
      setNotice('메모를 저장하지 못했어요. 다시 시도해 주세요.');
    } finally {
      setPreviewSaving(false);
    }
  };

  const handlePreviewJump = async (href: '/stt?start=1' | '/cards?focus=memo' | '/search') => {
    const trimmed = previewDraft.trim();
    if (trimmed) {
      try {
        await saveNote({ text: trimmed });
        void findCardsFromMemo(trimmed);
      } catch {
        // 이동을 막지 않아요.
      }
      setPreviewDraft('');
    }
    setPreviewOpen(false);
    router.push(href);
  };

  const toggleMemoLauncher = (next: boolean) => {
    if (setQuickLauncherEnabled('memo', next)) {
      setMemoLauncher(next);
      setNotice(
        next
          ? '막쓰기 바로가기 아이콘을 켰어요. 아래 버튼을 눌러 측면 버튼 두 번 누르기에 연결해 보세요.'
          : '막쓰기 바로가기 아이콘을 숨겼어요.',
      );
    }
  };

  const toggleRecordLauncher = (next: boolean) => {
    if (setQuickLauncherEnabled('record', next)) {
      setRecordLauncher(next);
      setNotice(
        next
          ? '바로 녹음 아이콘을 켰어요. 측면 버튼 두 번 누르기 앱 열기에서 고를 수 있어요.'
          : '바로 녹음 아이콘을 숨겼어요.',
      );
    }
  };

  const shareDeepLink = async (label: string, url: string) => {
    if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard) {
      try {
        await navigator.clipboard.writeText(url);
        setNotice(`${label} 링크(${url})를 복사했어요.`);
        return;
      } catch {
        // 권한이 없으면 공유로 넘겨요.
      }
    }
    try {
      await Share.share({ message: url, title: label });
    } catch {
      setNotice(`${label} 링크: ${url}`);
    }
  };

  return (
    <View className="gap-4 rounded-xl bg-card p-4">
      <View className="gap-1">
        <Text className="text-[13px] font-semibold text-primary">빠른 실행</Text>
        <Text className="text-[13px] leading-5 text-muted-foreground">
          {assistSupported || quickSupported
            ? '전원(측면) 버튼을 길게 눌러 홈 화면이나 다른 앱 위에서 빠른 메모와 녹음을 바로 띄우고, 두 번 누르기와 녹음 중 플로팅 아이콘도 함께 설정할 수 있어요.'
            : '안드로이드 앱에서는 전원 버튼 길게 누르기 디지털 어시스턴트 오버레이를 지원해요. 아이폰 단축어나 웹에서는 아래 빠른 링크와 오버레이 미리보기를 쓸 수 있어요.'}
        </Text>
      </View>

      {/* 전원 버튼 길게 누르기 (Android 기본 디지털 어시스턴트 오버레이) */}
      <View className="gap-3 rounded-xl border border-border bg-muted/40 p-3.5">
        <View className="flex-row items-center justify-between gap-2">
          <View className="flex-1 gap-0.5">
            <Text className="text-[15px] font-semibold text-foreground">
              전원 버튼 길게 누르기 오버레이
            </Text>
            <Text className="text-[12px] leading-4 text-muted-foreground">
              빅스비, 제미나이처럼 기본 디지털 어시스턴트로 연결해 화면 위에서 바로 기록해요
            </Text>
          </View>
          <View
            className={`rounded-full px-2.5 py-1 ${
              defaultAssistant ? 'bg-primary-soft' : 'bg-muted'
            }`}
          >
            <Text
              className={`text-[11px] font-semibold ${
                defaultAssistant ? 'text-primary-soft-foreground' : 'text-muted-foreground'
              }`}
            >
              {assistSupported
                ? defaultAssistant
                  ? '연결됨'
                  : '미연결'
                : Platform.OS === 'android'
                  ? 'APK 업데이트 필요'
                  : 'Android 지원'}
            </Text>
          </View>
        </View>

        {Platform.OS === 'android' && !assistSupported ? (
          <View className="rounded-lg border border-primary/30 bg-primary-soft/60 px-3 py-2.5">
            <Text className="text-[12px] leading-4 text-primary-soft-foreground">
              현재 설치된 APK는 이전 버전이라 전원 버튼 플로팅 오버레이가 포함되지 않았어요. 최신
              stage APK를 설치한 뒤 기본 어시스턴트로 연결하면 앱 전체 화면 대신 플로팅 카드로
              떠요.
            </Text>
          </View>
        ) : null}

        <View className="gap-2">
          <Text className="text-[12px] font-semibold text-muted-foreground">
            길게 눌렀을 때 열릴 동작
          </Text>
          <View className="flex-row gap-1.5">
            {ASSIST_ACTION_OPTIONS.map((opt) => {
              const selected = assistAction === opt.value;
              return (
                <Pressable
                  key={opt.value}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onPress={() => handleSelectAssistAction(opt.value)}
                  className={`flex-1 items-center justify-center rounded-lg border px-2 py-2.5 ${
                    selected
                      ? 'border-primary bg-primary-soft'
                      : 'border-border bg-card active:bg-muted'
                  }`}
                >
                  <Text
                    className={`text-[12px] font-semibold ${
                      selected ? 'text-primary-soft-foreground' : 'text-foreground'
                    }`}
                  >
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <Text className="text-[12px] leading-4 text-muted-foreground">
            {ASSIST_ACTION_OPTIONS.find((opt) => opt.value === assistAction)?.description}
          </Text>
        </View>

        <View className="gap-2">
          {assistSupported ? (
            <View className="flex-row gap-2">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="기본 디지털 어시스턴트 앱으로 설정"
                onPress={() => void handleRequestAssistant()}
                className="flex-1 items-center justify-center rounded-lg bg-primary px-3 py-3 active:opacity-85"
              >
                <Text className="text-[13px] font-semibold text-primary-foreground">
                  {defaultAssistant ? '기본 어시스턴트 변경' : '기본 어시스턴트로 설정'}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="어시스턴트 시스템 설정 열기"
                onPress={() => openAssistantSettings()}
                className="items-center justify-center rounded-lg border border-border bg-card px-3 py-3 active:bg-muted"
              >
                <Text className="text-[13px] font-semibold text-foreground">시스템 설정</Text>
              </Pressable>
            </View>
          ) : null}

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="빠른 기록 오버레이 미리보기"
            onPress={handleOpenPreview}
            className="items-center justify-center rounded-lg bg-primary-soft px-4 py-3 active:opacity-80"
          >
            <Text className="text-[13px] font-semibold text-primary-soft-foreground">
              오버레이 미리보기 열기
            </Text>
          </Pressable>

          <Text className="text-[12px] leading-4 text-muted-foreground">
            갤럭시에서는 기기 설정, 유용한 기능, 측면 버튼, 길게 누르기에서 디지털 어시스턴트를
            고른 뒤 기본 디지털 어시스턴트 앱을 noteApp으로 지정하면 전원 버튼을 길게 눌러 바로
            열려요.
          </Text>
        </View>
      </View>

      {quickSupported ? (
        <>
          <View className="h-px bg-border" />
          <View className="flex-row items-center justify-between gap-3">
            <View className="flex-1 gap-1">
              <Text className="text-[15px] font-semibold text-foreground">
                측면 버튼 두 번 누르기 막쓰기 아이콘
              </Text>
              <Text className="text-[13px] leading-5 text-muted-foreground">
                켜면 갤럭시 설정, 유용한 기능, 측면 버튼, 두 번 누르기, 앱 열기에서 막쓰기를 고를 수
                있어요.
              </Text>
            </View>
            <Switch
              accessibilityLabel="측면 버튼 두 번 누르기 막쓰기 아이콘"
              value={memoLauncher}
              onValueChange={toggleMemoLauncher}
              trackColor={{ false: colors.muted, true: colors.primary }}
              thumbColor={colors.background}
            />
          </View>

          <View className="h-px bg-border" />

          <View className="flex-row items-center justify-between gap-3">
            <View className="flex-1 gap-1">
              <Text className="text-[15px] font-semibold text-foreground">
                측면 버튼 두 번 누르기 바로 녹음 아이콘
              </Text>
              <Text className="text-[13px] leading-5 text-muted-foreground">
                켜면 측면 버튼 두 번 누르기로 바로 받아쓰기 녹음을 시작할 수 있어요.
              </Text>
            </View>
            <Switch
              accessibilityLabel="측면 버튼 두 번 누르기 바로 녹음 아이콘"
              value={recordLauncher}
              onValueChange={toggleRecordLauncher}
              trackColor={{ false: colors.muted, true: colors.primary }}
              thumbColor={colors.background}
            />
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="기기 측면 버튼 설정 열기"
            onPress={() => openSideButtonSettings()}
            className="items-center rounded-lg border border-border bg-muted/60 px-4 py-3 active:opacity-80"
          >
            <Text className="text-[14px] font-semibold text-foreground">
              기기 측면 버튼 설정 열기
            </Text>
          </Pressable>
        </>
      ) : (
        <View className="gap-2">
          <Pressable
            accessibilityRole="button"
            onPress={() => void shareDeepLink('막쓰기', MEMO_LINK)}
            className="flex-row items-center justify-between rounded-lg bg-muted/60 px-3.5 py-3 active:bg-muted"
          >
            <View className="flex-1 gap-0.5">
              <Text className="text-[14px] font-semibold text-foreground">
                막쓰기 바로 열기 링크
              </Text>
              <Text className="text-[12px] text-muted-foreground">{MEMO_LINK}</Text>
            </View>
            <Text className="text-[13px] font-bold text-primary">
              {Platform.OS === 'web' ? '복사' : '공유'}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => void shareDeepLink('바로 녹음', RECORD_LINK)}
            className="flex-row items-center justify-between rounded-lg bg-muted/60 px-3.5 py-3 active:bg-muted"
          >
            <View className="flex-1 gap-0.5">
              <Text className="text-[14px] font-semibold text-foreground">바로 녹음 시작 링크</Text>
              <Text className="text-[12px] text-muted-foreground">{RECORD_LINK}</Text>
            </View>
            <Text className="text-[13px] font-bold text-primary">
              {Platform.OS === 'web' ? '복사' : '공유'}
            </Text>
          </Pressable>
        </View>
      )}

      {overlaySupported ? (
        <>
          <View className="h-px bg-border" />
          <View className="flex-row items-center justify-between gap-3">
            <View className="flex-1 gap-1">
              <Text className="text-[15px] font-semibold text-foreground">
                녹음 중 화면 위 플로팅 아이콘
              </Text>
              <Text className="text-[13px] leading-5 text-muted-foreground">
                {overlayPermitted
                  ? '다른 앱 위에 표시 권한이 켜져 있어요. 녹음할 때 작은 아이콘으로 멈춤, 끝내기, 취소를 바로 눌러요.'
                  : '권한을 허용하면 녹음 중 다른 앱 위에도 작은 녹음 아이콘이 떠요.'}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="다른 앱 위에 표시 권한 설정"
              onPress={() => requestOverlayPermission()}
              className="rounded-lg bg-muted px-3 py-2 active:opacity-80"
            >
              <Text className="text-[13px] font-semibold text-foreground">
                {overlayPermitted ? '허용됨' : '권한 열기'}
              </Text>
            </Pressable>
          </View>
        </>
      ) : null}

      {notice ? (
        <Text className="text-[13px] font-medium text-primary" accessibilityLiveRegion="polite">
          {notice}
        </Text>
      ) : null}

      {/* 웹·iOS 및 비네이티브 환경에서 동일한 빠른 기록 오버레이 흐름을 체험·검증하는 미리보기 시트 */}
      <Modal
        visible={previewOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setPreviewOpen(false)}
      >
        <View className="flex-1 justify-end">
          <Scrim />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="오버레이 닫기"
            onPress={() => setPreviewOpen(false)}
            className="flex-1"
          />
          <BottomSheet className="mx-3 mb-3 gap-3.5 rounded-3xl border pb-5">
            <View className="flex-row items-center justify-between gap-2">
              <View className="flex-1 gap-0.5">
                <Text className="text-[17px] font-bold text-popover-foreground">
                  noteApp 빠른 기록
                </Text>
                <Text className="text-[12px] text-muted-foreground">
                  화면 위에 바로 메모를 남기거나 녹음을 시작해요
                </Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="닫기"
                hitSlop={6}
                onPress={() => setPreviewOpen(false)}
                className="h-9 w-9 items-center justify-center rounded-full bg-muted active:opacity-80"
              >
                <Icon as={XIcon} size={18} className="text-foreground" />
              </Pressable>
            </View>

            <View className="gap-2 rounded-xl border border-border bg-muted/60 p-3">
              <Input
                accessibilityLabel="빠른 메모 입력"
                value={previewDraft}
                onChangeText={setPreviewDraft}
                multiline
                placeholder="생각나는 대로 빠르게 적어 보세요"
                className="min-h-16 border-0 bg-transparent px-0 py-0 text-[15px]"
              />
              <View className="flex-row items-center justify-between gap-2">
                <Text className="flex-1 text-[11px] text-muted-foreground">
                  저장하면 노트앱 메모와 카드 추출에 바로 반영돼요
                </Text>
                <Button
                  size="sm"
                  disabled={!previewDraft.trim() || previewSaving}
                  onPress={() => void handlePreviewSaveMemo()}
                >
                  <Text>{previewSaving ? '저장 중' : '바로 저장'}</Text>
                </Button>
              </View>
            </View>

            <View className="flex-row gap-2">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="바로 녹음 시작"
                onPress={() => void handlePreviewJump('/stt?start=1')}
                className="min-h-12 flex-1 flex-row items-center justify-center gap-1.5 rounded-xl bg-primary px-3 py-3 active:opacity-85"
              >
                <Icon as={MicIcon} size={16} className="text-primary-foreground" />
                <Text className="text-[14px] font-bold text-primary-foreground">바로 녹음</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="막쓰기 화면 열기"
                onPress={() => void handlePreviewJump('/cards?focus=memo')}
                className="min-h-12 flex-1 flex-row items-center justify-center gap-1.5 rounded-xl bg-primary-soft px-3 py-3 active:opacity-85"
              >
                <Icon as={PenLineIcon} size={16} className="text-primary-soft-foreground" />
                <Text className="text-[14px] font-bold text-primary-soft-foreground">
                  막쓰기 열기
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="검색 열기"
                onPress={() => void handlePreviewJump('/search')}
                className="min-h-12 items-center justify-center rounded-xl bg-muted px-3.5 py-3 active:opacity-80"
              >
                <Icon as={SearchIcon} size={16} className="text-foreground" />
              </Pressable>
            </View>
          </BottomSheet>
        </View>
      </Modal>
    </View>
  );
}

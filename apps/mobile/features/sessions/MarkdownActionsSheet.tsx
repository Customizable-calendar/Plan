import { documentToSrt } from '@noteapp/extractor';
import { Icon, Text } from '@noteapp/ui';
import {
  CaptionsIcon,
  FileDownIcon,
  FileTextIcon,
  FolderOutputIcon,
  Trash2Icon,
  type LucideIcon,
} from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Modal, Platform, Pressable, Switch, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  type BatchExportFormat,
  exportDocumentsToFolder,
  exportDocumentSrtAsFile,
  exportMarkdownAsFile,
  exportPlainTextAsFile,
  saveMarkdownToFolder,
} from '@/lib/markdown-io';

import type { DocumentItem } from './data';

// 세션 목록에서 문서를 길게 눌렀을 때 여는 동작 시트(.md, .txt, .srt 내보내기, 폴더 저장, 삭제)와
// 자료함 전체 문서를 한 번에 .md 또는 .txt 파일로 내보내는 시트예요.

interface DocumentSheetProps {
  item: DocumentItem | null;
  onClose: () => void;
  onDelete: (item: DocumentItem) => void;
}

export function DocumentActionsSheet({ item, onClose, onDelete }: DocumentSheetProps) {
  const insets = useSafeAreaInsets();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; tone: 'ok' | 'error' } | null>(null);
  const web = Platform.OS === 'web';
  const hasTimedLines = useMemo(
    () => (item ? documentToSrt(item.document.body) !== null : false),
    [item],
  );

  function close() {
    if (busy) return;
    setNotice(null);
    onClose();
  }

  async function exportOne() {
    if (!item || busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const result = await exportMarkdownAsFile(item.document, {
        includeFrontmatter: true,
        templateName: item.template?.name,
      });
      if (result.method === 'download') {
        setNotice({ text: `${result.filename} 파일을 내려받았어요.`, tone: 'ok' });
      } else {
        setBusy(false);
        setNotice(null);
        onClose();
      }
    } catch {
      setNotice({ text: '마크다운 파일을 내보내지 못했어요.', tone: 'error' });
    } finally {
      setBusy(false);
    }
  }

  async function exportOneTxt() {
    if (!item || busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const result = await exportPlainTextAsFile(item.document);
      if (result.method === 'download') {
        setNotice({ text: `${result.filename} 파일을 내려받았어요.`, tone: 'ok' });
      } else {
        setBusy(false);
        setNotice(null);
        onClose();
      }
    } catch {
      setNotice({ text: '텍스트 파일을 내보내지 못했어요.', tone: 'error' });
    } finally {
      setBusy(false);
    }
  }

  async function exportOneSrt() {
    if (!item || busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const result = await exportDocumentSrtAsFile(item.document);
      if (!result) {
        setNotice({ text: '시각이 붙은 받아쓰기 줄이 없어요.', tone: 'error' });
        return;
      }
      if (result.method === 'download') {
        setNotice({ text: `${result.filename} 자막 파일을 내려받았어요.`, tone: 'ok' });
      } else {
        setBusy(false);
        setNotice(null);
        onClose();
      }
    } catch {
      setNotice({ text: '자막 파일을 내보내지 못했어요.', tone: 'error' });
    } finally {
      setBusy(false);
    }
  }

  async function saveOne() {
    if (!item || busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const result = await saveMarkdownToFolder(item.document, {
        includeFrontmatter: true,
        templateName: item.template?.name,
      });
      if (result.canceled) return;
      setNotice({
        text: `${result.filename ?? '문서.md'} 파일을 고른 폴더에 저장했어요.`,
        tone: 'ok',
      });
    } catch {
      setNotice({
        text: '고른 폴더에 저장하지 못했어요. 쓰기 가능한 하위 폴더를 골라 주세요.',
        tone: 'error',
      });
    } finally {
      setBusy(false);
    }
  }

  function requestDelete() {
    if (!item || busy) return;
    const target = item;
    setNotice(null);
    onClose();
    onDelete(target);
  }

  return (
    <Modal visible={item !== null} transparent animationType="slide" onRequestClose={close}>
      <Pressable className="flex-1 bg-foreground/30" onPress={close} accessibilityLabel="닫기" />
      <View className="rounded-t-2xl bg-popover px-5" style={{ paddingBottom: insets.bottom + 16 }}>
        <View className="items-center py-2">
          <View className="h-1 w-10 rounded-full bg-border" />
        </View>
        <View className="flex-row items-center justify-between gap-3 pb-3">
          <Text className="flex-1 text-lg font-bold text-popover-foreground" numberOfLines={1}>
            {item?.document.title ?? '문서'}
          </Text>
          <Pressable onPress={close} accessibilityRole="button" hitSlop={8}>
            <Text className="text-sm text-muted-foreground">닫기</Text>
          </Pressable>
        </View>

        <View className="gap-2">
          <SheetRow
            icon={FileDownIcon}
            disabled={busy}
            label={web ? '.md 파일 내려받기' : '.md 파일로 내보내기'}
            hint="Obsidian 등 다른 마크다운 앱에서도 바로 열 수 있어요."
            onPress={() => void exportOne()}
          />
          <SheetRow
            icon={FileTextIcon}
            disabled={busy}
            label={web ? '.txt 파일 내려받기' : '.txt 파일로 내보내기'}
            hint="마크다운 기호 없는 일반 텍스트 파일로 저장해요."
            onPress={() => void exportOneTxt()}
          />
          {hasTimedLines ? (
            <SheetRow
              icon={CaptionsIcon}
              disabled={busy}
              label={web ? '.srt 자막 내려받기' : '.srt 자막으로 내보내기'}
              hint="받아쓰기 시각 줄을 동영상 자막 파일로 내보내요."
              onPress={() => void exportOneSrt()}
            />
          ) : null}
          {!web ? (
            <SheetRow
              icon={FolderOutputIcon}
              disabled={busy}
              label="기기 폴더에 .md 저장"
              hint="폴더를 골라 .md 파일로 직접 저장해요."
              onPress={() => void saveOne()}
            />
          ) : null}
          <SheetRow
            icon={Trash2Icon}
            danger
            disabled={busy}
            label="문서 삭제"
            hint="목록에서 영구히 지워요."
            onPress={requestDelete}
          />
        </View>

        {notice ? (
          <Text
            className={`pt-3 text-sm font-medium ${notice.tone === 'error' ? 'text-destructive' : 'text-primary'}`}
            accessibilityLiveRegion="polite"
          >
            {notice.text}
          </Text>
        ) : null}
      </View>
    </Modal>
  );
}

interface BatchExportSheetProps {
  visible: boolean;
  items: DocumentItem[];
  onClose: () => void;
}

export function BatchMarkdownExportSheet({ visible, items, onClose }: BatchExportSheetProps) {
  const insets = useSafeAreaInsets();
  const [format, setFormat] = useState<BatchExportFormat>('md');
  const [includeFrontmatter, setIncludeFrontmatter] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; tone: 'ok' | 'error' } | null>(null);
  const web = Platform.OS === 'web';
  const extLabel = format === 'txt' ? '.txt' : '.md';

  function close() {
    if (busy) return;
    setNotice(null);
    onClose();
  }

  async function exportAll() {
    if (busy || items.length === 0) return;
    setBusy(true);
    setNotice(null);
    try {
      const templateNames = new Map(
        items
          .filter((item) => item.template)
          .map((item) => [item.document.templateId, item.template!.name]),
      );
      const result = await exportDocumentsToFolder(
        items.map((item) => item.document),
        {
          format,
          includeFrontmatter,
          templateNameOf: (templateId) => templateNames.get(templateId),
        },
      );
      if (result.canceled) return;
      if (result.count === 0) {
        setNotice({
          text: '문서를 저장하지 못했어요. 쓰기 가능한 폴더를 다시 골라 주세요.',
          tone: 'error',
        });
        return;
      }
      const failSuffix = result.failed > 0 ? ` (${result.failed}개는 건너뛰었어요)` : '';
      setNotice({
        text: web
          ? `문서 ${result.count}개를 ${extLabel} 파일로 내려받았어요.${failSuffix}`
          : `문서 ${result.count}개를 고른 폴더에 ${extLabel}로 저장했어요.${failSuffix}`,
        tone: 'ok',
      });
    } catch {
      setNotice({
        text: '폴더에 내보내지 못했어요. 다운로드 안의 하위 폴더를 골라 다시 해 볼까요?',
        tone: 'error',
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={close}>
      <Pressable className="flex-1 bg-foreground/30" onPress={close} accessibilityLabel="닫기" />
      <View className="rounded-t-2xl bg-popover px-5" style={{ paddingBottom: insets.bottom + 16 }}>
        <View className="items-center py-2">
          <View className="h-1 w-10 rounded-full bg-border" />
        </View>
        <View className="flex-row items-center justify-between pb-3">
          <Text className="text-lg font-bold text-popover-foreground">전체 문서 내보내기</Text>
          <Pressable onPress={close} accessibilityRole="button" hitSlop={8}>
            <Text className="text-sm text-muted-foreground">닫기</Text>
          </Pressable>
        </View>

        <Text className="pb-3 text-sm text-muted-foreground">
          {web
            ? `현재 목록의 문서 ${items.length}개를 각각 ${extLabel} 파일로 내려받아요.`
            : `현재 목록의 문서 ${items.length}개를 고른 폴더에 ${extLabel} 파일로 한꺼번에 저장해요.`}
        </Text>

        <View className="mb-3 flex-row gap-2">
          {(['md', 'txt'] as const).map((option) => {
            const active = format === option;
            return (
              <Pressable
                key={option}
                accessibilityRole="button"
                accessibilityState={{ selected: active, disabled: busy }}
                disabled={busy}
                onPress={() => setFormat(option)}
                className={`flex-1 items-center rounded-xl border py-2.5 ${
                  active ? 'border-primary bg-primary-soft/60' : 'border-border bg-card'
                }`}
              >
                <Text
                  className={`text-sm font-semibold ${active ? 'text-primary' : 'text-foreground'}`}
                >
                  {option === 'md' ? '마크다운 (.md)' : '텍스트 (.txt)'}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {format === 'md' ? (
          <View className="flex-row items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3">
            <View className="flex-1">
              <Text className="text-sm font-semibold text-foreground">
                문서 정보(Frontmatter) 포함
              </Text>
              <Text className="mt-0.5 text-xs text-muted-foreground">
                다시 가져오거나 Obsidian에서 열 때 제목과 양식을 유지해요.
              </Text>
            </View>
            <Switch
              value={includeFrontmatter}
              onValueChange={setIncludeFrontmatter}
              disabled={busy}
              accessibilityLabel="문서 정보 Frontmatter 포함"
            />
          </View>
        ) : null}

        {notice ? (
          <Text
            className={`pt-3 text-sm font-medium ${notice.tone === 'error' ? 'text-destructive' : 'text-primary'}`}
            accessibilityLiveRegion="polite"
          >
            {notice.text}
          </Text>
        ) : null}

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`전체 문서 ${extLabel}로 내보내기`}
          accessibilityState={{ disabled: busy || items.length === 0 }}
          disabled={busy || items.length === 0}
          onPress={() => void exportAll()}
          className={`mt-4 items-center rounded-xl py-3 ${
            busy || items.length === 0 ? 'bg-muted' : 'bg-primary active:opacity-80'
          }`}
        >
          <Text
            className={`text-base font-semibold ${
              busy || items.length === 0 ? 'text-muted-foreground' : 'text-primary-foreground'
            }`}
          >
            {busy
              ? '내보내는 중'
              : web
                ? `문서 ${items.length}개 ${extLabel} 내려받기`
                : `폴더 골라 ${items.length}개 저장`}
          </Text>
        </Pressable>
      </View>
    </Modal>
  );
}

function SheetRow(props: {
  icon: LucideIcon;
  label: string;
  hint: string;
  danger?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: props.disabled }}
      disabled={props.disabled}
      onPress={props.onPress}
      className="flex-row items-start gap-3 rounded-xl border border-border bg-card px-4 py-3 active:bg-muted"
    >
      <View className="mt-0.5">
        <Icon
          as={props.icon}
          size={19}
          className={props.danger ? 'text-destructive' : 'text-muted-foreground'}
        />
      </View>
      <View className="flex-1">
        <Text
          className={`text-base font-semibold ${props.danger ? 'text-destructive' : 'text-foreground'}`}
        >
          {props.label}
        </Text>
        <Text className="mt-0.5 text-sm text-muted-foreground">{props.hint}</Text>
      </View>
    </Pressable>
  );
}

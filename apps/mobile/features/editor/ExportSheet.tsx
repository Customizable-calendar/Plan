import { documentToSrt } from '@noteapp/extractor';
import type { Document, Template } from '@noteapp/shared';
import { Icon, Text } from '@noteapp/ui';
import {
  CaptionsIcon,
  FileDownIcon,
  FileTextIcon,
  FolderOutputIcon,
  Share2Icon,
  type LucideIcon,
} from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Modal, Platform, Pressable, ScrollView, Share, Switch, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  exportDocumentSrtAsFile,
  exportMarkdownAsFile,
  exportPlainTextAsFile,
  saveMarkdownToFolder,
} from '@/lib/markdown-io';

import { type ExportKind, exportText } from './exportText';

// 문서 내보내기 시트: 모든 문서에서 .md, .txt 파일 내보내기, 폴더 저장, 텍스트 공유를 제공하고,
// 받아쓰기 시각 줄이 있는 문서는 .srt 자막 내보내기, 블로그 양식은 블로그와 인스타 변환도 함께 보여줘요.

interface Props {
  visible: boolean;
  document: Document;
  template?: Template;
  onClose: () => void;
}

const BLOG_CHOICES: { kind: ExportKind; label: string; hint: string; copied: string }[] = [
  {
    kind: 'blog',
    label: '블로그용 글',
    hint: '마크다운 기호 없이 소제목과 문단으로 정리하고, 사진 넣을 곳을 표시해요.',
    copied: '블로그용 글을 복사했어요. 네이버 블로그 글쓰기에 붙여 넣으면 돼요.',
  },
  {
    kind: 'instagram',
    label: '인스타 캡션',
    hint: '짧은 글과 정보 줄 뒤에 점 세 줄을 띄우고 해시태그를 붙여요.',
    copied: '인스타 캡션을 복사했어요. 게시물 문구에 붙여 넣으면 돼요.',
  },
];

export function ExportSheet({ visible, document, template, onClose }: Props) {
  const insets = useSafeAreaInsets();
  const [includeFrontmatter, setIncludeFrontmatter] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; tone: 'ok' | 'error' } | null>(null);
  const web = Platform.OS === 'web';
  const isBlog = template?.category === 'blog';
  const hasTimedLines = useMemo(() => documentToSrt(document.body) !== null, [document.body]);

  function close() {
    if (busy) return;
    setNotice(null);
    onClose();
  }

  async function runExportMd() {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const result = await exportMarkdownAsFile(document, {
        includeFrontmatter,
        templateName: template?.name,
      });
      if (result.method === 'download') {
        setNotice({ text: `${result.filename} 파일을 내려받았어요.`, tone: 'ok' });
      } else {
        setBusy(false);
        setNotice(null);
        onClose();
        return;
      }
    } catch {
      setNotice({ text: '마크다운 파일을 내보내지 못했어요. 다시 해 볼까요?', tone: 'error' });
    } finally {
      setBusy(false);
    }
  }

  async function runExportTxt() {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const result = await exportPlainTextAsFile(document);
      if (result.method === 'download') {
        setNotice({ text: `${result.filename} 파일을 내려받았어요.`, tone: 'ok' });
      } else {
        setBusy(false);
        setNotice(null);
        onClose();
        return;
      }
    } catch {
      setNotice({ text: '텍스트 파일을 내보내지 못했어요. 다시 해 볼까요?', tone: 'error' });
    } finally {
      setBusy(false);
    }
  }

  async function runExportSrt() {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const result = await exportDocumentSrtAsFile(document);
      if (!result) {
        setNotice({
          text: '시각이 붙은 받아쓰기 줄이 없어 자막을 만들지 못했어요.',
          tone: 'error',
        });
        return;
      }
      if (result.method === 'download') {
        setNotice({ text: `${result.filename} 자막 파일을 내려받았어요.`, tone: 'ok' });
      } else {
        setBusy(false);
        setNotice(null);
        onClose();
        return;
      }
    } catch {
      setNotice({ text: '자막 파일을 내보내지 못했어요. 다시 해 볼까요?', tone: 'error' });
    } finally {
      setBusy(false);
    }
  }

  async function runSaveFolder() {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const result = await saveMarkdownToFolder(document, {
        includeFrontmatter,
        templateName: template?.name,
      });
      if (result.canceled) return;
      setNotice({
        text: `${result.filename ?? '문서.md'} 파일을 고른 폴더에 저장했어요.`,
        tone: 'ok',
      });
    } catch {
      setNotice({
        text: '고른 폴더에 저장하지 못했어요. 다운로드 안의 하위 폴더처럼 쓰기 가능한 폴더를 골라 주세요.',
        tone: 'error',
      });
    } finally {
      setBusy(false);
    }
  }

  async function runTextShare(kind: ExportKind | 'raw', copiedMessage: string) {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const text =
        kind === 'raw'
          ? `${document.title}\n\n${document.body}`
          : exportText(kind, document.title, document.body, template?.defaultContent);
      if (web && navigator.clipboard) {
        try {
          await navigator.clipboard.writeText(text);
          setNotice({ text: copiedMessage, tone: 'ok' });
          return;
        } catch {
          // 권한이 없으면 아래 공유로 넘겨요.
        }
      }
      await Share.share({ title: document.title, message: text });
      setBusy(false);
      setNotice(null);
      onClose();
    } catch {
      setNotice({ text: '공유하지 못했어요. 다시 해 볼까요?', tone: 'error' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={close}>
      <Pressable className="flex-1 bg-foreground/30" onPress={close} accessibilityLabel="닫기" />
      <View
        className="max-h-[85%] rounded-t-2xl bg-popover px-5"
        style={{ paddingBottom: insets.bottom + 16 }}
      >
        <View className="items-center py-2">
          <View className="h-1 w-10 rounded-full bg-border" />
        </View>
        <View className="flex-row items-center justify-between pb-3">
          <Text className="text-lg font-bold text-popover-foreground">문서 내보내기</Text>
          <Pressable onPress={close} accessibilityRole="button" hitSlop={8}>
            <Text className="text-sm text-muted-foreground">닫기</Text>
          </Pressable>
        </View>

        <ScrollView showsVerticalScrollIndicator={false}>
          <View className="gap-2">
            <OptionCard
              icon={FileDownIcon}
              highlight
              disabled={busy}
              label={web ? '.md 파일 내려받기' : '.md 파일로 내보내기'}
              hint={
                web
                  ? '표준 마크다운(.md) 파일로 바로 내려받아요.'
                  : '표준 마크다운(.md) 파일로 만들어 다른 앱으로 보내요.'
              }
              onPress={() => void runExportMd()}
            />

            <OptionCard
              icon={FileTextIcon}
              disabled={busy}
              label={web ? '.txt 파일 내려받기' : '.txt 파일로 내보내기'}
              hint="마크다운 기호를 걷어낸 일반 텍스트(.txt) 파일로 저장해요."
              onPress={() => void runExportTxt()}
            />

            {hasTimedLines ? (
              <OptionCard
                icon={CaptionsIcon}
                disabled={busy}
                label={web ? '.srt 자막 내려받기' : '.srt 자막으로 내보내기'}
                hint="받아쓰기 시각 줄을 동영상 자막(.srt) 파일로 내보내요."
                onPress={() => void runExportSrt()}
              />
            ) : null}

            {!web ? (
              <OptionCard
                icon={FolderOutputIcon}
                disabled={busy}
                label="기기 폴더에 .md 저장"
                hint="Obsidian 볼트나 내 파일 폴더를 골라 .md로 바로 저장해요."
                onPress={() => void runSaveFolder()}
              />
            ) : null}

            <View className="flex-row items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-2.5">
              <View className="flex-1">
                <Text className="text-sm font-semibold text-foreground">
                  문서 정보(Frontmatter) 포함
                </Text>
                <Text className="mt-0.5 text-xs text-muted-foreground">
                  제목, 양식, 작성 시각을 YAML 헤더로 함께 저장해요.
                </Text>
              </View>
              <Switch
                value={includeFrontmatter}
                onValueChange={setIncludeFrontmatter}
                disabled={busy}
                accessibilityLabel="문서 정보 Frontmatter 포함"
              />
            </View>

            {isBlog
              ? BLOG_CHOICES.map((c) => (
                  <OptionCard
                    key={c.kind}
                    icon={FileTextIcon}
                    disabled={busy}
                    label={c.label}
                    hint={c.hint}
                    onPress={() => void runTextShare(c.kind, c.copied)}
                  />
                ))
              : null}

            <OptionCard
              icon={Share2Icon}
              disabled={busy}
              label={web ? '마크다운 글 복사' : '텍스트로 바로 공유'}
              hint="파일 없이 본문 글만 빠르게 복사하거나 공유해요."
              onPress={() => void runTextShare('raw', '쓴 글을 그대로 복사했어요.')}
            />
          </View>
        </ScrollView>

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

function OptionCard(props: {
  icon: LucideIcon;
  label: string;
  hint: string;
  highlight?: boolean;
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
      className={`flex-row items-start gap-3 rounded-xl border px-4 py-3 active:bg-muted ${
        props.highlight ? 'border-primary/40 bg-primary-soft/50' : 'border-border bg-card'
      }`}
    >
      <View className="mt-0.5">
        <Icon
          as={props.icon}
          size={19}
          className={props.highlight ? 'text-primary' : 'text-muted-foreground'}
        />
      </View>
      <View className="flex-1">
        <Text className="text-base font-semibold text-foreground">{props.label}</Text>
        <Text className="mt-0.5 text-sm text-muted-foreground">{props.hint}</Text>
      </View>
    </Pressable>
  );
}

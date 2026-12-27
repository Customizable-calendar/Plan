import { Button, Checkbox, Icon, Progress } from '@noteapp/ui';
import { CheckIcon, CopyIcon, XIcon } from 'lucide-react-native';
import { useState } from 'react';
import { Platform, Pressable, Share, Text, View } from 'react-native';

import { BLOG_STATUSES, goalState, keywordScore, parseBlog, setField, type BlogGoal } from './blog';
import { GlanceBox, GlanceStats } from './GlanceBox';
import { toggleCheck } from './worklog';

// 블로그 "발행 준비" 보기. md를 읽어서 상태 단계, 키워드와 분량 자동 점검, 발행 전 체크리스트,
// 여러 곳에 올릴 글을 보여줘요. 상태와 체크만 md에 다시 써요. 글은 「쓰기」에서 고쳐요.

interface Props {
  title: string;
  body: string;
  onChange: (body: string) => void;
}

const KEYWORD_SPOTS = [
  { key: 'title', label: '제목' },
  { key: 'firstParagraph', label: '첫 문단' },
  { key: 'subheading', label: '소제목' },
  { key: 'lastParagraph', label: '마지막 문단' },
] as const;

export function BlogPrepView({ title, body, onChange }: Props) {
  const prep = parseBlog(title, body);
  const [copied, setCopied] = useState<string | null>(null);
  const score = keywordScore(prep);
  const checklistDone = prep.checklist.filter((c) => c.done).length;

  /** 웹에서는 클립보드에, 폰에서는 공유 시트로 보내요(내보내기 시트와 같은 방식). */
  async function copy(key: string, text: string) {
    if (Platform.OS === 'web' && navigator.clipboard) {
      await navigator.clipboard.writeText(text);
      setCopied(key);
    } else {
      await Share.share({ message: text });
    }
  }

  return (
    <View className="gap-3">
      <GlanceBox title="발행 상태" count={prep.platform || undefined}>
        <View className="flex-row gap-1.5">
          {BLOG_STATUSES.map((s, i) => {
            const passed = i <= prep.statusIndex;
            return (
              <Pressable
                key={s}
                onPress={() => onChange(setField(body, '상태', s))}
                accessibilityRole="button"
                accessibilityState={{ selected: i === prep.statusIndex }}
                accessibilityLabel={`상태를 ${s}(으)로`}
                className={`h-9 flex-1 items-center justify-center rounded-md ${
                  passed ? 'bg-primary' : 'bg-muted'
                }`}
              >
                <Text
                  className={`text-xs font-semibold ${
                    passed ? 'text-primary-foreground' : 'text-muted-foreground'
                  }`}
                >
                  {s}
                </Text>
              </Pressable>
            );
          })}
        </View>
        {prep.url ? (
          <Text className="mt-2 text-xs text-muted-foreground" numberOfLines={1}>
            {prep.url}
          </Text>
        ) : null}
      </GlanceBox>

      <GlanceStats
        items={[
          { label: '키워드', value: `${score}/4` },
          { label: '글자 수', value: `${prep.chars.value.toLocaleString()}자` },
          { label: '사진', value: `${prep.photos.value}장` },
        ]}
      />

      <GlanceBox title="키워드 점검" count={prep.mainKeyword ? `${score}/4` : undefined}>
        {prep.mainKeyword ? (
          <>
            <View className="mb-2 flex-row flex-wrap gap-2">
              <View className="rounded-full bg-primary px-3 py-1">
                <Text className="text-xs font-semibold text-primary-foreground">
                  {prep.mainKeyword}
                </Text>
              </View>
              {prep.subKeywords.map((k) => (
                <View key={k} className="rounded-full bg-primary-soft px-3 py-1">
                  <Text className="text-xs text-primary-soft-foreground">{k}</Text>
                </View>
              ))}
            </View>
            <View className="gap-1.5">
              {KEYWORD_SPOTS.map((spot) => {
                const ok = prep.keyword[spot.key];
                return (
                  <View key={spot.key} className="flex-row items-center gap-2">
                    <Icon
                      as={ok ? CheckIcon : XIcon}
                      size={16}
                      className={ok ? 'text-primary' : 'text-destructive'}
                    />
                    <Text className="flex-1 text-sm text-foreground">{spot.label}</Text>
                    <Text
                      className={`text-xs ${ok ? 'text-muted-foreground' : 'font-semibold text-destructive'}`}
                    >
                      {ok ? '들어감' : '없음'}
                    </Text>
                  </View>
                );
              })}
            </View>
          </>
        ) : (
          <Text className="text-sm text-muted-foreground">
            작성 정보의 메인 키워드를 적으면 제목, 첫 문단, 소제목, 마지막 문단에 들어갔는지 봐
            드려요.
          </Text>
        )}
      </GlanceBox>

      <GlanceBox title="분량">
        <View className="gap-3">
          <GoalRow
            label="글자 수 (공백 빼고, 본문만)"
            unit="자"
            goal={prep.chars}
            more={(left) => `${left.toLocaleString()}자 더 쓰면 돼요`}
          />
          <GoalRow
            label="사진"
            unit="장"
            goal={prep.photos}
            more={(left) =>
              `${left}장 더 넣으면 돼요${prep.photoSlots ? `, 사진 자리 ${prep.photoSlots}곳이 비어 있어요` : ''}`
            }
          />
          <GoalRow
            label="해시태그"
            unit="개"
            goal={prep.hashtagGoal}
            more={(left) => `${left}개 더 붙이면 돼요`}
          />
          {prep.hashtags.length ? (
            <View className="flex-row flex-wrap gap-1.5">
              {prep.hashtags.map((tag, i) => (
                <View key={`${tag}-${i}`} className="rounded-full bg-muted px-2.5 py-1">
                  <Text className="text-xs text-foreground">{tag}</Text>
                </View>
              ))}
            </View>
          ) : null}
        </View>
      </GlanceBox>

      <GlanceBox
        title="발행 전 체크리스트"
        count={prep.checklist.length ? `${checklistDone}/${prep.checklist.length}` : undefined}
      >
        <View className="gap-2">
          {prep.checklist.map((c) => (
            <Pressable
              key={c.line}
              onPress={() => onChange(toggleCheck(body, c.line))}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: c.done }}
              className="flex-row items-center gap-2"
            >
              <Checkbox
                checked={c.done}
                onCheckedChange={() => onChange(toggleCheck(body, c.line))}
              />
              <Text
                className={`flex-1 text-sm ${c.done ? 'text-muted-foreground line-through' : 'text-foreground'}`}
              >
                {c.text}
              </Text>
            </Pressable>
          ))}
        </View>
      </GlanceBox>

      <GlanceBox title="여러 곳에 올릴 글">
        <View className="gap-3">
          <ShareBlock
            label="스레드와 X용 세 줄 요약"
            lines={prep.summary}
            empty="「쓰기」에서 세 줄 요약을 적으면 여기서 바로 복사할 수 있어요."
            copied={copied === 'summary'}
            onCopy={() => void copy('summary', prep.summary.join('\n'))}
          />
          <ShareBlock
            label="인스타 스토리 공유 멘트"
            lines={prep.storyMention ? [prep.storyMention] : []}
            empty="공유 멘트를 적으면 여기서 복사할 수 있어요."
            copied={copied === 'story'}
            onCopy={() => void copy('story', prep.storyMention)}
          />
        </View>
      </GlanceBox>

      {prep.statusIndex === BLOG_STATUSES.length - 1 ? (
        <GlanceBox title="발행 후 회고">
          {prep.retro.views || prep.retro.keywords ? (
            <View className="gap-1">
              {prep.retro.date ? (
                <Text className="text-sm text-foreground">확인 날짜: {prep.retro.date}</Text>
              ) : null}
              {prep.retro.views ? (
                <Text className="text-sm text-foreground">조회수: {prep.retro.views}</Text>
              ) : null}
              {prep.retro.keywords ? (
                <Text className="text-sm text-foreground">유입 키워드: {prep.retro.keywords}</Text>
              ) : null}
            </View>
          ) : (
            <Text className="text-sm text-muted-foreground">
              올리고 1주일 뒤에 조회수와 유입 키워드를 적어 보세요.
            </Text>
          )}
        </GlanceBox>
      ) : null}
    </View>
  );
}

/** 목표와 비교하는 줄 하나: 이름, 숫자, 막대, 한 줄 안내 */
function GoalRow({
  label,
  unit,
  goal,
  more,
}: {
  label: string;
  unit: string;
  goal: BlogGoal;
  more: (left: number) => string;
}) {
  const state = goalState(goal);
  const target = goal.max ? `${goal.min}~${goal.max}` : goal.min.toLocaleString();
  return (
    <View className="gap-1">
      <View className="flex-row items-center justify-between">
        <Text className="text-sm text-foreground">{label}</Text>
        <Text className="text-sm font-semibold text-foreground">
          {goal.value.toLocaleString()} / {target}
          {unit}
        </Text>
      </View>
      <Progress value={Math.min(100, (goal.value / goal.min) * 100)} />
      <Text className={`text-xs ${state === 'ok' ? 'text-primary' : 'text-muted-foreground'}`}>
        {state === 'low'
          ? more(goal.min - goal.value)
          : state === 'high'
            ? `목표보다 많아요. ${goal.max}${unit} 안쪽을 권해요`
            : '목표를 채웠어요'}
      </Text>
    </View>
  );
}

/** 복사할 글 묶음 하나 */
function ShareBlock({
  label,
  lines,
  empty,
  copied,
  onCopy,
}: {
  label: string;
  lines: string[];
  empty: string;
  copied: boolean;
  onCopy: () => void;
}) {
  return (
    <View className="gap-1.5">
      <View className="flex-row items-center justify-between">
        <Text className="text-sm font-semibold text-foreground">{label}</Text>
        {lines.length ? (
          <Button size="sm" variant="soft" onPress={onCopy} accessibilityLabel={`${label} 복사`}>
            <Icon
              as={copied ? CheckIcon : CopyIcon}
              size={14}
              className="text-primary-soft-foreground"
            />
            <Text className="text-xs font-medium text-primary-soft-foreground">
              {copied ? '복사했어요' : '복사'}
            </Text>
          </Button>
        ) : null}
      </View>
      {lines.length ? (
        <View className="gap-1 rounded-lg bg-muted px-3 py-2">
          {lines.map((l, i) => (
            <Text key={i} className="text-sm text-foreground">
              {l}
            </Text>
          ))}
        </View>
      ) : (
        <Text className="text-xs text-muted-foreground">{empty}</Text>
      )}
    </View>
  );
}

import { Button, cn, Progress, Text } from '@noteapp/ui';
import { useCallback, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, Share, TextInput, View } from 'react-native';

import { useIsDeveloper } from '@/lib/auth';
import { useThemeColors } from '@/lib/theme';
import { hasDecoder } from '@/modules/stt-native';

import { DenoiseToggle } from './AudioTools';
import {
  addBenchCase,
  type BenchCase,
  benchMarkdown,
  type BenchRow,
  type BenchRun,
  listBenchCases,
  removeBenchCase,
  runBench,
  saveBenchCase,
  summarize,
} from './bench';
import { canDenoise } from './denoiser';
import { isSttAvailable } from './engine';
import { isDownloaded, MODELS, type SttModel } from './models';
import { SmallButton } from './SmallButton';

// 받아쓰기 점수판(개발 메뉴 전용). 정답 글이 있는 녹음을 고른 모델로 받아써서
// 글자 오류율(CER)과 속도(RTF)를 표로 보여 줘요. 결과는 공유해서 PR에 붙여요. (담당: B)

const pct = (v: number) => `${(v * 100).toFixed(1)}%`;

export function BenchScreen() {
  const isDeveloper = useIsDeveloper();
  if (!isDeveloper) {
    return (
      <View className="flex-1 items-center justify-center bg-background p-6">
        <Text className="text-center text-base font-bold text-foreground">
          개발자 계정으로 로그인해야 볼 수 있어요.
        </Text>
      </View>
    );
  }
  if (!isSttAvailable()) {
    return (
      <View className="flex-1 items-center justify-center bg-background p-6">
        <Text className="text-center text-sm text-muted-foreground">
          받아쓰기가 든 앱 빌드(stage APK)에서 열어 주세요.
        </Text>
      </View>
    );
  }
  return <BenchBody />;
}

function BenchBody() {
  const [cases, setCases] = useState<BenchCase[]>(() => listBenchCases());
  const downloaded = useMemo(() => MODELS.filter(isDownloaded), []);
  const [picked, setPicked] = useState<Set<SttModel['id']>>(
    () => new Set(downloaded.map((m) => m.id)),
  );
  const [denoise, setDenoise] = useState(false);
  const [step, setStep] = useState<{ label: string; done: number; total: number; ratio: number }>();
  const [rows, setRows] = useState<BenchRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const run = useRef<BenchRun | null>(null);

  const refresh = useCallback(() => setCases(listBenchCases()), []);
  const ready = cases.filter((c) => c.reference.trim() !== '');
  const models = downloaded.filter((m) => picked.has(m.id));
  const running = step !== undefined;

  const add = async () => {
    setError(null);
    try {
      if (await addBenchCase()) refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const start = async () => {
    setError(null);
    setRows([]);
    const current = runBench(ready, models, { denoise }, setStep);
    run.current = current;
    try {
      setRows(await current.promise);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      run.current = null;
      setStep(undefined);
    }
  };

  const toggleModel = (id: SttModel['id']) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <ScrollView className="flex-1 bg-background" contentContainerClassName="gap-6 p-4 pb-16">
      <Text className="text-sm text-muted-foreground">
        정답 글이 있는 녹음을 넣고 모델을 골라 점수를 재요. 글자 오류율은 공백과 문장부호를 빼고
        글자끼리 비교해요. 속도(RTF)는 녹음 1초를 받아쓰는 데 걸린 초라서, 1보다 작으면 녹음보다
        빨라요.
      </Text>

      <View className="gap-3">
        <Text className="text-base font-bold text-foreground">녹음 {cases.length}개</Text>
        {cases.map((c) => (
          <CaseEditor
            key={c.id}
            item={c}
            disabled={running}
            onSaved={refresh}
            onRemove={() => {
              removeBenchCase(c.id);
              refresh();
            }}
          />
        ))}
        {hasDecoder() ? (
          <SmallButton label="녹음 파일 넣기" onPress={() => void add()} disabled={running} />
        ) : (
          <Text className="text-xs text-muted-foreground">
            파일 가져오기는 새 stage APK부터 돼요.
          </Text>
        )}
      </View>

      <View className="gap-3">
        <Text className="text-base font-bold text-foreground">모델</Text>
        {downloaded.length === 0 ? (
          <Text className="text-sm text-muted-foreground">
            받은 모델이 없어요. 받아쓰기 화면에서 먼저 받아 주세요.
          </Text>
        ) : (
          <View className="flex-row flex-wrap gap-2">
            {downloaded.map((m) => (
              <Pressable
                key={m.id}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: picked.has(m.id) }}
                disabled={running}
                onPress={() => toggleModel(m.id)}
                className={cn(
                  'rounded-full border px-3 py-1.5',
                  picked.has(m.id) ? 'border-primary bg-primary-soft' : 'border-border',
                )}
              >
                <Text className="text-sm text-foreground">{m.label}</Text>
              </Pressable>
            ))}
          </View>
        )}
        {canDenoise() ? <DenoiseToggle on={denoise} onChange={setDenoise} /> : null}
      </View>

      {running ? (
        <View className="gap-2">
          <Text className="text-sm text-foreground">
            {step.done + 1}/{step.total} · {step.label}
          </Text>
          <Progress value={((step.done + step.ratio) / Math.max(1, step.total)) * 100} />
          <SmallButton label="멈추기" onPress={() => void run.current?.cancel()} />
        </View>
      ) : (
        <Button disabled={ready.length === 0 || models.length === 0} onPress={() => void start()}>
          <Text>
            점수 재기 (녹음 {ready.length}개 × 모델 {models.length}개)
          </Text>
        </Button>
      )}
      {ready.length < cases.length ? (
        <Text className="text-xs text-muted-foreground">정답 글이 없는 녹음은 건너뛰어요.</Text>
      ) : null}
      {error ? <Text className="text-sm text-destructive">{error}</Text> : null}

      {rows.length > 0 ? <Results rows={rows} /> : null}
    </ScrollView>
  );
}

function CaseEditor({
  item,
  disabled,
  onSaved,
  onRemove,
}: {
  item: BenchCase;
  disabled: boolean;
  onSaved: () => void;
  onRemove: () => void;
}) {
  const { colors } = useThemeColors();
  const [title, setTitle] = useState(item.title);
  const [reference, setReference] = useState(item.reference);
  const dirty = title !== item.title || reference !== item.reference;

  return (
    <View className="gap-2 rounded-xl border border-border p-3">
      <View className="flex-row items-center gap-2">
        <TextInput
          value={title}
          onChangeText={setTitle}
          editable={!disabled}
          placeholder="녹음 이름 (예: 카페 회의)"
          placeholderTextColor={colors.mutedForeground}
          className="h-10 flex-1 rounded-lg border border-input bg-background px-3 text-[15px] text-foreground"
        />
        <Text className="text-xs text-muted-foreground">{item.recording.seconds}초</Text>
      </View>
      <TextInput
        value={reference}
        onChangeText={setReference}
        editable={!disabled}
        multiline
        placeholder="정답 글을 붙여 넣어요. 띄어쓰기·문장부호는 점수에 안 들어가요."
        placeholderTextColor={colors.mutedForeground}
        textAlignVertical="top"
        className="min-h-24 rounded-lg border border-input bg-background p-3 text-[15px] text-foreground"
      />
      <View className="flex-row gap-2">
        <SmallButton
          label="저장"
          primary
          disabled={disabled || !dirty}
          onPress={() => {
            saveBenchCase(item.id, { title: title.trim() || item.title, reference });
            onSaved();
          }}
        />
        <SmallButton label="지우기" disabled={disabled} onPress={onRemove} />
      </View>
    </View>
  );
}

function Results({ rows }: { rows: BenchRow[] }) {
  const [open, setOpen] = useState<string | null>(null);
  const summary = summarize(rows);

  return (
    <View className="gap-3">
      <View className="flex-row items-center justify-between">
        <Text className="text-base font-bold text-foreground">결과</Text>
        <SmallButton
          label="표 공유하기"
          onPress={() => void Share.share({ message: benchMarkdown(rows) })}
        />
      </View>

      {summary.map((s) => (
        <View
          key={s.modelId}
          className="flex-row items-center justify-between rounded-xl bg-muted p-3"
        >
          <Text className="flex-1 text-sm font-semibold text-foreground">{s.modelLabel}</Text>
          <Text className="text-sm text-foreground">
            오류율 {pct(s.cer)} · RTF {s.rtf.toFixed(2)}
          </Text>
        </View>
      ))}

      {rows.map((r) => {
        const key = `${r.modelId}:${r.caseId}`;
        return (
          <Pressable
            key={key}
            onPress={() => setOpen(open === key ? null : key)}
            accessibilityRole="button"
            className="gap-1 rounded-xl border border-border p-3"
          >
            <Text className="text-sm font-semibold text-foreground">
              {r.caseTitle} · {r.modelLabel}
            </Text>
            <Text className="text-xs text-muted-foreground">
              오류율 {pct(r.cer)} (바뀜 {r.substitutions} · 빠짐 {r.deletions} · 더함 {r.insertions}{' '}
              / {r.refChars}자) · {(r.elapsedMs / 1000).toFixed(1)}초 · RTF {r.rtf.toFixed(2)}
              {r.coldStart ? ' · 모델 열기 포함' : ''}
            </Text>
            {open === key ? <Text className="text-sm text-foreground">{r.text}</Text> : null}
          </Pressable>
        );
      })}
    </View>
  );
}

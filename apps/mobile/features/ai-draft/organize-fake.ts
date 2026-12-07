import type { DraftSchedule } from './schedule';
import type { OrganizedSchedule } from './organize';

// 로그인 전 미리보기용 가짜 일정 정리. 실제 AI와 같은 JSON 모양으로 답해요.
// 규칙으로 찾은 것에 단어 규칙으로 키워드를 붙이고, 이어지는 할 일("다녀와서 ~하기")을 하나 더 찾아요.

const WHO = /(\S+?)(?:이랑|랑|하고|와|과)\s/;
const WHEN =
  /(?:오늘|내일|모레|다음\s?주\s?\S요일|\S요일)?\s*(?:오전|오후|아침|점심|저녁|밤)?\s*\d{1,2}시(?:\s*\d{1,2}분|\s*반)?/;

function block(prompt: string, heading: string): string {
  const start = prompt.indexOf(`${heading}\n`);
  if (start === -1) return '';
  const rest = prompt.slice(start + heading.length + 1);
  const end = rest.indexOf('\n\n');
  return (end === -1 ? rest : rest.slice(0, end)).trim();
}

const sentencesOf = (memo: string) =>
  memo
    .split(/\n|(?<=[.!?。])\s+/)
    .map((s) => s.replace(/[.!?。]$/, '').trim())
    .filter(Boolean);

function organize(prompt: string): OrganizedSchedule[] {
  const memo = block(prompt, '메모 원문:');
  const hints = block(prompt, '규칙으로 먼저 찾은 것(참고만 해요, 틀릴 수 있어요):')
    .split('\n')
    .flatMap((l) => {
      try {
        return [JSON.parse(l) as DraftSchedule];
      } catch {
        return [];
      }
    });
  const sentences = sentencesOf(memo);
  const used = new Set<string>();

  const out: OrganizedSchedule[] = hints.map((h) => {
    const words = h.title.split(/\s+/);
    const sentence =
      sentences.find((s) => words.every((w) => s.includes(w))) ??
      sentences.find((s) => words.some((w) => s.includes(w))) ??
      '';
    used.add(sentence);
    const who = sentence.match(WHO)?.[1] ?? '';
    const what = words[words.length - 1];
    const where = h.kind === 'event' ? words.slice(0, -1).join(' ') : '';
    return {
      ...h,
      title: h.kind === 'event' && who ? `${who}랑 ${what}` : h.title,
      topic: '',
      keywords: {
        when: sentence.match(WHEN)?.[0].trim() ?? '',
        where,
        who,
        what: h.kind === 'event' ? what : h.title,
        how: '',
        why: '',
      },
    };
  });

  // "다녀와서 ~하기"처럼 규칙이 놓친 이어지는 할 일
  const event = out.find((s) => s.kind === 'event');
  for (const s of sentences) {
    if (used.has(s) || !/(하기|쓰기|보내기|사기|예약)$/.test(s)) continue;
    const title = s.replace(/^(다녀와서|끝나고|그 전에|그다음에?)\s*/, '');
    out.push({
      kind: 'task',
      title,
      date: event?.date ?? '',
      time: '',
      endTime: '',
      topic: '',
      keywords: {
        when: s.startsWith('다녀와서') ? '다녀와서' : '',
        where: '',
        who: '',
        what: title,
        how: '',
        why: event ? `${event.title} 뒤에 할 일` : '',
      },
    });
  }

  // 메모 하나에서 나온 일은 첫 약속 이름으로 묶어요.
  const topic = (event ?? out[0])?.keywords.where || (event ?? out[0])?.title || '';
  return out.map((s) => ({ ...s, topic: topic.slice(0, 12) }));
}

function revise(prompt: string): OrganizedSchedule[] {
  const instruction = block(prompt, '수정 요청:');
  let list: OrganizedSchedule[] = [];
  try {
    list = (JSON.parse(block(prompt, '현재 일정:')) as { schedules: OrganizedSchedule[] })
      .schedules;
  } catch {
    return [];
  }
  if (instruction.includes('짧')) {
    return list.map((s) => ({ ...s, title: s.title.split(/\s+/).slice(-2).join(' ') }));
  }
  if (instruction.includes('합쳐') && list.length > 1) {
    const [first, ...rest] = list;
    return [{ ...first, title: [first, ...rest].map((s) => s.title).join(', ') }];
  }
  if (instruction.includes('전날')) {
    const event = list.find((s) => s.kind === 'event' && s.date);
    if (!event) return list;
    const before = new Date(Date.parse(`${event.date}T00:00:00Z`) - 86_400_000)
      .toISOString()
      .slice(0, 10);
    return list.map((s) =>
      s.kind === 'task' && !s.keywords.when.includes('다녀와서')
        ? { ...s, date: before, time: '' }
        : s,
    );
  }
  return list;
}

/** 가짜 AI의 일정 정리 답 (JSON 글자) */
export function fakeOrganize(system: string, prompt: string): string {
  const schedules = system.includes('고치는') ? revise(prompt) : organize(prompt);
  return JSON.stringify({ schedules });
}

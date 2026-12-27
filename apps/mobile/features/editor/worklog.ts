import { DAY_LABELS, weekStart } from './studylog';

// 업무일지 md를 "한눈에 보기" 화면용으로 읽어요. 화면 없이 쓰는 순수 함수예요.
// md가 원본이고, 보기는 그걸 읽기만 해요. 체크를 바꿀 때만 그 줄의 [ ]와 [x]를 바꿔요.
// 제목은 이름 일부로 너그럽게 맞춰요(예: "한 일", "오늘 한 일"). 못 읽은 칸은 글 그대로 보여줘요.

/** 체크 줄 하나. line은 본문에서 몇 번째 줄인지(0부터)예요. */
export interface WorkLogCheck {
  text: string;
  done: boolean;
  line: number;
}

/** 보기 화면이 모르는 제목의 칸. 제목과 글 줄을 그대로 보여줘요. */
export interface WorkLogOther {
  title: string;
  lines: string[];
}

export interface WorkLog {
  goals: WorkLogCheck[];
  did: string[];
  missed: string[];
  missedReason: string;
  issues: string[];
  tomorrow: WorkLogCheck[];
  retro: string;
  others: WorkLogOther[];
}

type Slot = 'goals' | 'did' | 'missed' | 'issues' | 'tomorrow' | 'retro';

/** 제목으로 칸을 정해요. 순서가 중요해요: "못 한 일", "내일 할 일"이 "한 일"보다 먼저예요. */
function slotOf(title: string): Slot | null {
  if (title.includes('목표')) return 'goals';
  if (title.includes('못')) return 'missed';
  if (title.includes('내일')) return 'tomorrow';
  if (title.includes('회고')) return 'retro';
  if (title.includes('이슈') || title.includes('공유') || title.includes('메모')) return 'issues';
  if (title.includes('한 일')) return 'did';
  return null;
}

const CHECK = /^\s*[-*]\s+\[( |x|X)\]\s*(.*)$/;
const BULLET = /^\s*[-*]\s+(.*)$/;

/** "- 할 일" 이나 "- [ ] 할 일"에서 글만 꺼내요. 빈 글이면 빈 글자예요. */
function itemText(line: string): string {
  const check = line.match(CHECK);
  if (check) return (check[2] ?? '').trim();
  const bullet = line.match(BULLET);
  if (bullet) return (bullet[1] ?? '').trim();
  return line.replace(/^>\s?/, '').trim();
}

export function parseWorkLog(body: string): WorkLog {
  const log: WorkLog = {
    goals: [],
    did: [],
    missed: [],
    missedReason: '',
    issues: [],
    tomorrow: [],
    retro: '',
    others: [],
  };
  let slot: Slot | null = null;
  let other: WorkLogOther | null = null;

  body.split('\n').forEach((raw, line) => {
    const heading = raw.match(/^#{1,6}\s+(.+)$/);
    if (heading) {
      const title = (heading[1] ?? '').trim();
      slot = slotOf(title);
      other = slot ? null : { title, lines: [] };
      if (other) log.others.push(other);
      return;
    }
    const text = itemText(raw);
    // 사진 줄(![사진](file:...))은 보기 칸에 넣지 않아요. 사진은 쓰기 화면에서 봐요.
    if (!text || text.startsWith('![')) return;
    if (other) {
      other.lines.push(text);
      return;
    }
    const check = raw.match(CHECK);
    switch (slot) {
      case 'goals':
      case 'tomorrow':
        // "- 할 일"처럼 체크 칸 없이 쓴 줄도 할 일로 봐요. 누르면 "- [x] 할 일"이 돼요.
        // 글머리표 없는 줄(그냥 글)은 체크할 수 없어요(line -1).
        log[slot].push({
          text,
          done: check ? check[1] !== ' ' : false,
          line: check || BULLET.test(raw) ? line : -1,
        });
        break;
      case 'missed': {
        // 양식은 "못 한 일:", "이유:" 두 줄이에요. 그 밖의 줄은 못 한 일로 봐요.
        const reason = text.match(/^이유\s*:\s*(.*)$/);
        const what = text.match(/^못 한 일\s*:\s*(.*)$/);
        if (reason) log.missedReason = (reason[1] ?? '').trim();
        else if (what) {
          if (what[1]?.trim()) log.missed.push(what[1].trim());
        } else log.missed.push(text);
        break;
      }
      case 'retro':
        log.retro = log.retro ? `${log.retro} ${text}` : text;
        break;
      case 'did':
      case 'issues':
        log[slot].push(text);
        break;
      default:
        break;
    }
  });
  return log;
}

/** 이 줄의 체크를 바꿔요. "- 글" 줄이면 "- [x] 글"로 바꾸고, 글머리표 없는 줄은 그대로 둬요. */
export function toggleCheck(body: string, line: number): string {
  const lines = body.split('\n');
  const target = lines[line];
  if (target === undefined) return body;
  if (CHECK.test(target)) {
    lines[line] = /\[( )\]/.test(target)
      ? target.replace('[ ]', '[x]')
      : target.replace(/\[(x|X)\]/, '[ ]');
  } else if (BULLET.test(target)) {
    lines[line] = target.replace(/^(\s*[-*]\s+)/, '$1[x] ');
  } else return body;
  return lines.join('\n');
}

/** 아무것도 안 쓴 업무일지인지. 빈 양식이면 보기 대신 쓰기부터 보여줘요. */
export function isEmptyWorkLog(log: WorkLog): boolean {
  return (
    !log.goals.length &&
    !log.did.length &&
    !log.missed.length &&
    !log.issues.length &&
    !log.tomorrow.length &&
    !log.retro &&
    log.others.every((o) => !o.lines.length)
  );
}

// ---------- 이번 주 보기 ----------

/** 이번 주 하루치 */
export interface WorkWeekDay {
  label: string;
  date: Date;
  /** 그날 끝낸 목표 수와 전체 목표 수 */
  goalsDone: number;
  goalsTotal: number;
  /** 그날 한 일 수 */
  did: number;
  docId: string | null;
  /** 지금 보고 있는 일지의 날인지 */
  isBase: boolean;
}

export interface WorkWeek {
  days: WorkWeekDay[];
  writtenDays: number;
  /** 이번 주 목표 달성률(%). 목표가 하나도 없으면 null */
  goalRate: number | null;
  didCount: number;
  /** 이번 주 못 한 일. 어느 요일인지 같이 */
  missed: { label: string; text: string; reason: string }[];
  /** 이번 주 이슈와 공유할 것 (같은 글은 한 번만) */
  issues: string[];
}

/** 같은 주(월~일) 업무일지를 모아요. 그날 일지가 여러 개면 가장 최근에 고친 것만 써요. */
export function workWeek(
  docs: { id: string; day: Date; body: string; updatedAt: string }[],
  base: Date,
): WorkWeek {
  const start = weekStart(base);
  const same = (a: Date, b: Date) => a.toDateString() === b.toDateString();
  const missed: WorkWeek['missed'] = [];
  const issues = new Set<string>();

  const days = DAY_LABELS.map((label, i) => {
    const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    const doc = docs
      .filter((d) => same(d.day, date))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
    const log = doc ? parseWorkLog(doc.body) : null;
    for (const text of log?.missed ?? [])
      missed.push({ label, text, reason: log?.missedReason ?? '' });
    for (const text of log?.issues ?? []) issues.add(text);
    return {
      label,
      date,
      goalsDone: log?.goals.filter((g) => g.done).length ?? 0,
      goalsTotal: log?.goals.length ?? 0,
      did: log?.did.length ?? 0,
      docId: doc?.id ?? null,
      isBase: same(date, base),
    };
  });

  const done = days.reduce((sum, d) => sum + d.goalsDone, 0);
  const total = days.reduce((sum, d) => sum + d.goalsTotal, 0);
  return {
    days,
    writtenDays: days.filter((d) => d.docId).length,
    goalRate: total ? Math.round((done / total) * 100) : null,
    didCount: days.reduce((sum, d) => sum + d.did, 0),
    missed,
    issues: [...issues],
  };
}

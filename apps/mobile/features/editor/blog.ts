import { fieldValue } from './widgets';

// 블로그 md를 "발행 준비" 화면용으로 읽어요. 화면 없이 쓰는 순수 함수예요.
// 키워드, 글자 수, 사진 수, 해시태그 수를 규칙으로 계산해요. AI는 쓰지 않아요.
// 독자가 읽을 글(서론, 본론, 결론)과 작업 메모(발행 관리, 점검, 회고)를 제목으로 나눠요.

/** 발행 상태 단계. 양식의 "상태" 칸에 적는 말이에요. */
export const BLOG_STATUSES = ['아이디어', '초안', '작성중', '발행완료'] as const;

/** 체크 줄 하나. line은 본문에서 몇 번째 줄인지(0부터)예요. */
export interface BlogCheck {
  text: string;
  done: boolean;
  line: number;
}

/** 목표와 비교하는 숫자 하나 */
export interface BlogGoal {
  value: number;
  min: number;
  /** 넘으면 많다고 알려 줄 수. 없으면 0 */
  max: number;
}

export interface BlogPrep {
  /** 0~3. 상태 칸을 못 읽으면 0(아이디어) */
  statusIndex: number;
  status: string;
  platform: string;
  url: string;
  mainKeyword: string;
  subKeywords: string[];
  /** 메인 키워드가 들어갔는지. 키워드가 비었으면 모두 false */
  keyword: { title: boolean; firstParagraph: boolean; subheading: boolean; lastParagraph: boolean };
  /** 공백을 뺀 본문 글자 수 (서론, 본론, 결론만) */
  chars: BlogGoal;
  /** 실제 사진 수 ("사진 자리"는 빼요) */
  photos: BlogGoal;
  /** 아직 사진을 안 넣은 자리 수 */
  photoSlots: number;
  hashtags: string[];
  hashtagGoal: BlogGoal;
  checklist: BlogCheck[];
  /** 스레드, X용 세 줄 요약 */
  summary: string[];
  storyMention: string;
  retro: { date: string; views: string; keywords: string };
}

/** 양식에 원래 들어 있는 예시 해시태그. 사용자가 고치기 전이라 세지 않아요. */
const SAMPLE_TAGS = new Set(['#메인키워드', '#서브키워드1', '#서브키워드2', '#관련주제']);

const CHECK = /^\s*[-*]\s+\[( |x|X)\]\s*(.*)$/;

type Part = 'article' | 'tags' | 'checklist' | 'summary' | 'other';

/** 제목으로 어느 부분인지 정해요. */
function partOf(title: string): Part {
  if (title.includes('해시태그')) return 'tags';
  if (title.includes('체크리스트')) return 'checklist';
  if (title.includes('세 줄 요약')) return 'summary';
  if (/서론|본론|결론|마무리|체크 포인트|한눈에|꿀팁/.test(title) || /^\d+\./.test(title)) {
    return 'article';
  }
  return 'other';
}

/** "1,500자", "10~15장"에서 숫자를 꺼내요. 못 읽으면 기본값 */
function range(text: string, fallback: [number, number]): [number, number] {
  const nums = (text.replace(/,/g, '').match(/\d+/g) ?? []).map(Number);
  if (!nums.length) return fallback;
  return [nums[0] ?? fallback[0], nums[1] ?? 0];
}

export function parseBlog(title: string, body: string): BlogPrep {
  const status = fieldValue(body, '상태');
  const statusIndex = Math.max(
    0,
    BLOG_STATUSES.findIndex((s) => status.replace(/\s/g, '').includes(s)),
  );
  const mainKeyword = fieldValue(body, '메인 키워드');
  const subKeywords = fieldValue(body, '서브 키워드')
    .split(/[,，]/)
    .map((s) => s.trim())
    .filter(Boolean);

  const paragraphs: string[] = [];
  const subheadings: string[] = [];
  const hashtags: string[] = [];
  const checklist: BlogCheck[] = [];
  const summary: string[] = [];
  let photos = 0;
  let photoSlots = 0;
  let part: Part = 'other';

  body.split('\n').forEach((raw, line) => {
    const photo = raw.match(/!\[[^\]]*\]\(([^)]*)\)/);
    if (photo) {
      if (photo[1]?.includes('사진 자리')) photoSlots++;
      else photos++;
      return;
    }
    const heading = raw.match(/^#{1,6}\s+(.+)$/);
    if (heading) {
      const text = (heading[1] ?? '').trim();
      part = partOf(text);
      if (part === 'article') subheadings.push(text);
      return;
    }
    // 안내 글(> 로 시작)과 빈 줄은 글이 아니에요.
    if (raw.startsWith('>') || !raw.trim()) return;
    const check = raw.match(CHECK);
    switch (part) {
      case 'article': {
        const text = raw.replace(/^\s*([-*]|\d+\.)\s*/, '').trim();
        if (text) paragraphs.push(text);
        break;
      }
      case 'tags':
        for (const tag of raw.match(/#[^\s#]+/g) ?? []) {
          if (!SAMPLE_TAGS.has(tag)) hashtags.push(tag);
        }
        break;
      case 'checklist':
        if (check) checklist.push({ text: (check[2] ?? '').trim(), done: check[1] !== ' ', line });
        break;
      case 'summary': {
        const text = raw.replace(/^\s*\d+\.\s*/, '').trim();
        if (/^\s*\d+\./.test(raw) && text) summary.push(text);
        break;
      }
      default:
        break;
    }
  });

  // 띄어쓰기는 빼고 비교해요. "연말 회고"와 "연말회고"를 같게 봐요.
  const squash = (text: string) => text.replace(/\s/g, '');
  const has = (text: string) => !!mainKeyword && squash(text).includes(squash(mainKeyword));
  const [charMin, charMax] = range(fieldValue(body, '목표 글자 수'), [1500, 0]);
  const [photoMin, photoMax] = range(fieldValue(body, '목표 사진 수'), [10, 15]);

  return {
    statusIndex,
    status: BLOG_STATUSES[statusIndex] ?? '아이디어',
    platform: fieldValue(body, '발행 플랫폼'),
    url: fieldValue(body, '발행 URL'),
    mainKeyword,
    subKeywords,
    keyword: {
      title: has(title),
      firstParagraph: has(paragraphs[0] ?? ''),
      subheading: subheadings.some(has),
      // 마지막 문단은 마무리 인사 앞, 결론의 마지막 글이에요. 못 찾으면 본문 마지막 글
      lastParagraph: has(lastParagraph(body) ?? paragraphs[paragraphs.length - 1] ?? ''),
    },
    chars: {
      value: paragraphs.join('').replace(/\s/g, '').length,
      min: charMin,
      max: charMax,
    },
    photos: { value: photos, min: photoMin, max: photoMax },
    photoSlots,
    hashtags,
    hashtagGoal: { value: hashtags.length, min: 10, max: 15 },
    checklist,
    summary,
    storyMention: fieldValue(body, '인스타 스토리 공유 멘트'),
    retro: {
      date: fieldValue(body, '확인 날짜'),
      views: fieldValue(body, '조회수'),
      keywords: fieldValue(body, '주요 유입 키워드'),
    },
  };
}

/** "결론" 칸에서 마지막 글 한 줄. 없으면 null */
function lastParagraph(body: string): string | null {
  const start = body.search(/^##\s+.*결론.*$/m);
  if (start < 0) return null;
  const rest = body.slice(start).split('\n').slice(1);
  const end = rest.findIndex((l) => /^#{1,6}\s/.test(l));
  const lines = (end < 0 ? rest : rest.slice(0, end))
    .filter((l) => l.trim() && !l.startsWith('>'))
    .map((l) => l.replace(/^\s*([-*]|\d+\.)\s*/, '').trim())
    .filter(Boolean);
  return lines[lines.length - 1] ?? null;
}

/** 키워드 점검을 몇 개 통과했는지 */
export function keywordScore(prep: BlogPrep): number {
  return Object.values(prep.keyword).filter(Boolean).length;
}

/** 목표와 비교한 상태: 모자람, 알맞음, 많음 */
export function goalState(goal: BlogGoal): 'low' | 'ok' | 'high' {
  if (goal.value < goal.min) return 'low';
  if (goal.max && goal.value > goal.max) return 'high';
  return 'ok';
}

/** "- 상태: 초안" 같은 칸 값을 바꿔요. 칸이 없으면 본문 그대로예요. */
export function setField(body: string, label: string, value: string): string {
  return body.replace(new RegExp(`^- ${label}:[ \\t]*.*$`, 'm'), `- ${label}: ${value}`);
}

// 블로그 양식 문서를 플랫폼에 붙여 넣기 좋은 글로 바꿔요. 화면 없이 쓰는 순수 함수예요.
// 블로그용: 마크다운 기호 없이 소제목과 문단, 사진 넣을 곳 표시, 맨 끝 해시태그.
// 인스타 캡션: 짧은 글과 정보 줄, 점 세 줄 띄우고 해시태그.

export type ExportKind = 'blog' | 'instagram';

// 글쓴이가 쓰려고 둔 칸이라 내보내지 않는 칸 (발행 관리, 체크리스트, 회고, 기획 메모)
const PLANNING = new Set([
  '발행 관리',
  '표지 문구 후보',
  '고정 댓글과 스토리',
  '톤앤매너',
  '발행 전 체크리스트',
  '발행 후 회고',
  '키워드와 분량 점검',
  '링크와 지도 자리',
  '한 번에 여러 곳에',
  '참고한 자료',
  '다음 글 메모',
]);
// 글 정보 칸 중 읽는 사람에게 보일 필요 없는 이름
const META = new Set([
  '카테고리',
  '메인 키워드',
  '서브 키워드',
  '공개 설정',
  '브랜드 키워드',
  '타깃 독자',
  '핵심 가치 한 줄',
  '사진 키워드와 파일명',
]);

const HEADING = /^(#{2,3}) (.+)$/;
const FIELD = /^- ([^:]{1,20}):\s*(.*)$/;
const PHOTO = /^!\[([^\]]*)\]\(file:[0-9a-f-]{36}\)$/;
const SLOT = /^!\[[^\]]*\]\(사진 자리\)$/;
const TAG = /#[^\s#]+/g;

/**
 * 문서 본문을 내보낼 글로 바꿔요.
 * template은 양식의 기본 본문이에요. 안내 글(> ...)과 예시 해시태그는 그대로 남아 있으면 빼요.
 */
export function exportText(kind: ExportKind, title: string, body: string, template = ''): string {
  const untouched = new Set(
    template
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.startsWith('>') || l.startsWith('#')),
  );
  const out: string[] = [];
  const tags: string[] = [];
  let section = '';
  // 소제목은 아래에 내보낼 글이 있을 때만 써요.
  let pending: string[] = [];

  const push = (line: string) => {
    if (pending.length) {
      for (const h of pending) out.push('', h);
      pending = [];
    }
    out.push(line);
  };

  for (const raw of body.split('\n')) {
    const line = raw.trim();
    const heading = HEADING.exec(line);
    if (heading) {
      const text = heading[2].trim();
      if (heading[1] === '##') {
        section = text;
        pending = [];
      }
      if (PLANNING.has(section) || section === '해시태그') continue;
      if (section === '사진' && kind === 'instagram') continue;
      // 인스타에서는 짧은 글이 캡션 본문이라 칸 이름을 쓰지 않아요.
      if (kind === 'instagram' && text === '짧은 글') continue;
      if (heading[1] === '##') pending = [text];
      else pending = [...pending.slice(0, 1).filter((h) => h === section), text];
      continue;
    }
    if (PLANNING.has(section)) continue;
    if (section === '해시태그') {
      if (!untouched.has(line)) for (const t of line.match(TAG) ?? []) tags.push(t);
      continue;
    }
    if (line === '' || untouched.has(line)) continue;
    if (/^- \[[ xX]\]/.test(line) || SLOT.test(line)) continue;
    if (/^(-|\d+\.|>)$/.test(line)) continue;

    const photo = PHOTO.exec(line);
    if (photo) {
      if (kind === 'blog') push(`[사진: ${photo[1] || '사진'}]`);
      continue;
    }
    const field = FIELD.exec(line);
    if (field) {
      const [, label, value] = field;
      if (value.trim() === '' || META.has(label.trim())) continue;
      push(`${label.trim()}: ${value.trim()}`);
      continue;
    }
    push(line.startsWith('> ') ? line.slice(2) : line);
  }

  const text = out
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const tagLine = [...new Set(tags)].join(' ');
  if (kind === 'blog') {
    return [title.trim(), text, tagLine].filter(Boolean).join('\n\n');
  }
  return [text, tagLine ? `.\n.\n.\n${tagLine}` : ''].filter(Boolean).join('\n\n');
}

// ---------- 블로그 미리보기 ----------

/** 미리보기 화면의 한 덩어리. 사진은 파일 id를 같이 넘겨서 진짜 사진을 보여줘요. */
export type ReaderBlock =
  | { kind: 'heading' | 'subheading' | 'paragraph' | 'item' | 'caption'; text: string }
  | { kind: 'photo'; fileId: string; alt: string }
  | { kind: 'slot'; alt: string }
  /** 이름을 숨긴 칸(서론, 결론)이 바뀌는 자리. 앞 칸과 붙어 보이지 않게 띄워요. */
  | { kind: 'break' };

export interface ReaderPost {
  /** 작성 정보의 작성일. 없으면 빈 글자 */
  date: string;
  blocks: ReaderBlock[];
  tags: string[];
}

/**
 * 독자가 보는 소제목으로 바꿔요. 독자에게 의미 없는 칸 이름이면 null(소제목을 안 보여줘요).
 * "2. 본론 1: 속도를 늦춘 12월" -> "속도를 늦춘 12월", "1. 서론" -> null
 */
function readerHeading(text: string): string | null {
  const plain = text.replace(/^\d+\.\s*/, '').trim();
  const named = plain.match(/^(서론|본론\s*\d*|결론)\s*:?\s*(.*)$/);
  if (named) {
    const rest = (named[2] ?? '').trim();
    return rest && rest !== '소제목' ? rest : null;
  }
  if (plain === '대표 사진' || plain === '마무리 인사' || plain === '작성 정보') return null;
  return plain;
}

const ANY_PHOTO = /^!\[([^\]]*)\]\(file:([^)]+)\)$/;

/**
 * 블로그 문서를 독자가 읽는 모습으로 나눠요. 내보내기(exportText)와 같은 규칙으로
 * 작업 메모 칸, 안내 글, 빈 칸, 체크 줄을 빼요. 사진과 사진 자리는 따로 표시해요.
 */
export function readerPost(body: string, template = ''): ReaderPost {
  const untouched = new Set(
    template
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.startsWith('>') || l.startsWith('#')),
  );
  const blocks: ReaderBlock[] = [];
  const tags: string[] = [];
  let date = '';
  let section = '';
  let sub = '';
  // 소제목은 아래에 보여줄 글이 있을 때만 넣어요.
  let pending: ReaderBlock[] = [];
  // 대표 사진 칸은 블로그처럼 제목 바로 아래로 올려요.
  const cover: ReaderBlock[] = [];
  const push = (block: ReaderBlock) => {
    if (section === '대표 사진') cover.push(block);
    else blocks.push(...pending, block);
    pending = [];
  };

  for (const raw of body.split('\n')) {
    const line = raw.trim();
    const heading = HEADING.exec(line);
    if (heading) {
      const text = heading[2].trim();
      if (heading[1] === '##') section = text;
      sub = heading[1] === '###' ? text : '';
      const shown = readerHeading(text);
      const block: ReaderBlock | null = shown
        ? { kind: heading[1] === '##' ? 'heading' : 'subheading', text: shown }
        : null;
      if (heading[1] === '##') pending = block ? [block] : blocks.length ? [{ kind: 'break' }] : [];
      else pending = [...pending.filter((b) => b.kind === 'heading'), ...(block ? [block] : [])];
      continue;
    }
    if (PLANNING.has(section)) continue;
    if (section === '해시태그') {
      if (!untouched.has(line)) for (const t of line.match(TAG) ?? []) tags.push(t);
      continue;
    }
    if (line === '' || untouched.has(line) || line.startsWith('>')) continue;
    if (/^- \[[ xX]\]/.test(line) || /^(-|\d+\.)$/.test(line)) continue;

    const photo = ANY_PHOTO.exec(line);
    if (photo) {
      push({ kind: 'photo', fileId: photo[2] ?? '', alt: photo[1] || '사진' });
      continue;
    }
    if (SLOT.test(line)) {
      push({ kind: 'slot', alt: line.match(/^!\[([^\]]*)\]/)?.[1] || '사진' });
      continue;
    }
    const field = FIELD.exec(line);
    if (field) {
      const label = field[1].trim();
      const value = field[2].trim();
      if (label === '작성일') date = value;
      if (!value || META.has(label) || label === '작성일') continue;
      // 사진 설명은 바로 위 사진 아래 작은 글로 붙여요.
      if (label === '사진 설명') push({ kind: 'caption', text: value });
      else push({ kind: 'item', text: `${label}: ${value}` });
      continue;
    }
    const item = line.match(/^(?:[-*]|\d+\.)\s+(.*)$/);
    // 마무리 인사는 목록이 아니라 맺음말 문단으로 보여줘요.
    if (item)
      push({ kind: sub === '마무리 인사' ? 'paragraph' : 'item', text: (item[1] ?? '').trim() });
    else push({ kind: 'paragraph', text: line });
  }
  return { date, blocks: [...cover, ...blocks], tags: [...new Set(tags)] };
}

/** 독자가 읽을 글이 아직 없는지. 양식에 원래 있던 글(마무리 인사 같은)만 있으면 빈 글로 봐요. */
export function isEmptyPost(post: ReaderPost, template = ''): boolean {
  return post.blocks.every(
    (b) =>
      b.kind === 'slot' ||
      b.kind === 'break' ||
      ((b.kind === 'paragraph' || b.kind === 'item') && template.includes(b.text)),
  );
}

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

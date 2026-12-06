import type { Template, TemplateSection } from '@noteapp/shared';

// 쓴 문서를 "나만의 양식"으로 바꿔요. 화면 없이 쓰는 순수 함수예요.
// 칸 모양(소제목, 안내 글, 정보 줄 이름, 체크 항목, 사진 자리, 위젯 칸)은 남기고, 쓴 내용은 비워요.

const HEADING = /^#{2,3} \S/;
const FIELD = /^- ([^:]{1,20}):/;
const CHECK = /^- \[[ xX]\] (.*)$/;
const PHOTO = /^!\[([^\]]*)\]\(file:[0-9a-f-]{36}\)$/;
const SLOT = /^!\[[^\]]*\]\(사진 자리\)$/;
const FENCE = /^```(\S*)/;

/** 위젯 칸(```복습 ... ```)의 안쪽 줄을 양식 본문에서 찾아요. 없으면 빈 칸이에요. */
function fenceBodies(source: string): Map<string, string[]> {
  const found = new Map<string, string[]>();
  let open: string | null = null;
  let lines: string[] = [];
  for (const line of source.split('\n')) {
    const fence = FENCE.exec(line.trim());
    if (open === null && fence?.[1]) {
      open = fence[1];
      lines = [];
    } else if (open !== null && line.trim() === '```') {
      if (!found.has(open)) found.set(open, lines);
      open = null;
    } else if (open !== null) {
      lines.push(line);
    }
  }
  return found;
}

/** 양식에 미리 적혀 있던 정보 줄 값(예: 상태: 아이디어). 비울 때 이 값으로 되돌려요. */
function fieldDefaults(source: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const line of source.split('\n')) {
    const m = /^- ([^:]{1,20}):(.*)$/.exec(line.trim());
    if (m && !found.has(m[1].trim())) found.set(m[1].trim(), m[2].trim());
  }
  return found;
}

/** 사진 이름이 파일 이름(IMG_0001.jpg 같은)이면 그냥 "사진"으로 둬요. */
function slotName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed || /\.[a-z0-9]{2,5}$/i.test(trimmed)) return '사진';
  return trimmed;
}

/**
 * 문서 본문을 양식 본문으로 바꿔요.
 * source는 문서가 쓴 양식의 기본 본문이에요. 위젯 칸 안쪽을 처음 모양으로 되돌리는 데 써요.
 */
export function toTemplateBody(body: string, source = ''): string {
  const widgets = fenceBodies(source);
  const defaults = fieldDefaults(source);
  const out: string[] = [];
  let fence: string | null = null;

  for (const raw of body.split('\n')) {
    const line = raw.trimEnd();
    const trimmed = line.trim();

    if (fence !== null) {
      // 위젯 칸 안쪽은 양식의 처음 모양으로 바꾸고, 닫는 줄만 그대로 둬요.
      if (trimmed === '```') {
        out.push(...(widgets.get(fence) ?? []), '```');
        fence = null;
      }
      continue;
    }
    const opening = FENCE.exec(trimmed);
    if (opening?.[1]) {
      fence = opening[1];
      out.push(trimmed);
      continue;
    }

    if (trimmed === '') out.push('');
    else if (HEADING.test(trimmed) || trimmed.startsWith('>') || trimmed === '---') out.push(line);
    else if (SLOT.test(trimmed)) out.push(trimmed);
    else if (PHOTO.test(trimmed)) out.push(`![${slotName(PHOTO.exec(trimmed)![1])}](사진 자리)`);
    else if (CHECK.test(trimmed)) out.push(`- [ ] ${CHECK.exec(trimmed)![1]}`);
    else if (FIELD.test(trimmed)) {
      const label = FIELD.exec(trimmed)![1].trim();
      out.push(`- ${label}: ${defaults.get(label) ?? ''}`);
    } else if (/^[-*] /.test(trimmed) || trimmed === '-') out.push('- ');
    else if (/^\d+\. /.test(trimmed)) out.push('1. ');
    // 그 밖의 문단은 쓴 내용이라 빼요.
  }

  // 같은 빈 줄 항목이 이어지면 하나만, 빈 줄은 두 줄까지만 남겨요.
  const merged = out.filter(
    (line, i) => !(line.trim() && line === out[i - 1] && /^(- |1\. )$/.test(line)),
  );
  return merged
    .join('\n')
    .replace(/\n{4,}/g, '\n\n\n')
    .trim()
    .concat('\n');
}

/** 본문의 ## 소제목으로 양식 칸 목록을 만들어요. 원래 양식에 같은 칸이 있으면 안내 글을 가져와요. */
export function sectionsOf(body: string, source?: Template): TemplateSection[] {
  const sections: TemplateSection[] = [];
  for (const line of body.split('\n')) {
    const m = /^## (.+)$/.exec(line.trim());
    if (!m) continue;
    const title = m[1].trim();
    const known = source?.sections.find((s) => s.title === title);
    sections.push({ key: known?.key ?? `s${sections.length + 1}`, title, hint: known?.hint ?? '' });
  }
  return sections;
}

/** 쓴 문서와 원래 양식으로 나만의 양식을 만들어요. id와 이름은 부르는 쪽이 정해요. */
export function makeMyTemplate(input: {
  id: string;
  name: string;
  description: string;
  body: string;
  source?: Template;
  clear: boolean;
}): Template {
  const { id, name, description, body, source, clear } = input;
  const content = clear ? toTemplateBody(body, source?.defaultContent) : body;
  const sections = sectionsOf(content, source);
  return {
    id,
    name,
    description,
    sections: sections.length ? sections : [{ key: 's1', title: '본문', hint: '' }],
    aiInstructions: source?.aiInstructions ?? '',
    category: source?.category,
    icon: source?.icon,
    format: source?.format,
    topic: source?.topic,
    tags: source?.tags,
    defaultContent: content,
  };
}

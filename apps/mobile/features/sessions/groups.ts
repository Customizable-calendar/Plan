import {
  type Template,
  type TemplateCategory,
  type TemplateFormat,
  type TemplateTopic,
  templates,
} from '@noteapp/shared';

// 한 분류에 양식이 여러 개인 것. 고르기 시트, 세션 자료함, 왼쪽 메뉴에서 한 묶음으로 보여줘요.
// 지금은 블로그만 여러 양식이에요. 형식(줄글, 사진 위주)을 고르고, 주제가 둘 이상이면 주제를 골라요.
export const GROUPS: Partial<
  Record<TemplateCategory, { name: string; description: string; ask: string }>
> = {
  blog: {
    name: '블로그',
    description: '줄글 위주로 쓸지, 사진 위주로 쓸지 골라요.',
    ask: '어떤 형식으로 쓸까요?',
  },
};

/** 이 양식이 묶음에 들어가면 그 분류, 아니면 null. 형식이 하나뿐인 분류는 묶지 않아요. */
export function groupOf(template: Template | undefined): TemplateCategory | null {
  const category = template?.category;
  if (!category || !GROUPS[category]) return null;
  return templates.filter((t) => t.category === category).length > 1 ? category : null;
}

/** 형식 이름과 설명. 고르기 시트의 형식 칸에 보여요. */
export const FORMATS: Record<TemplateFormat, { name: string; description: string }> = {
  text: {
    name: '줄글 위주',
    description: '글이 중심이고, 사이사이 사진을 넣어요. 네이버 블로그 글처럼 써요.',
  },
  photo: {
    name: '사진 위주',
    description: '사진이 중심이고, 짧은 글과 해시태그를 붙여요. 인스타그램 피드처럼 써요.',
  },
};

/** 주제 이름. 고르기 시트의 주제 칩에 보여요. */
export const TOPICS: Record<TemplateTopic, string> = {
  general: '일반',
  food: '맛집',
  travel: '여행',
  'it-review': 'IT 리뷰',
  branding: '퍼스널 브랜딩',
};

const FORMAT_ORDER: TemplateFormat[] = ['text', 'photo'];
const TOPIC_ORDER = Object.keys(TOPICS) as TemplateTopic[];

/** 묶음 안의 형식들 (줄글, 사진 순서). 양식이 하나도 없는 형식은 빼요. */
export function formatsOf(items: Template[]): TemplateFormat[] {
  return FORMAT_ORDER.filter((f) => items.some((t) => t.format === f));
}

/** 한 형식의 양식들을 주제 순서(일반, 맛집, 여행, IT 리뷰, 퍼스널 브랜딩)로 */
export function topicsOf(items: Template[], format: TemplateFormat): Template[] {
  const rank = (t: Template) => (t.topic ? TOPIC_ORDER.indexOf(t.topic) : TOPIC_ORDER.length);
  return items.filter((t) => t.format === format).sort((a, b) => rank(a) - rank(b));
}

/**
 * 묶음 안에서 이 양식을 알려주는 짧은 이름. 예: 맛집 리뷰는 "맛집", 맛집 사진 포스트는 "맛집 사진".
 * 블로그 글(일반, 줄글)은 빈 글자예요. 자료함 블로그 폴더에서 문서 옆에 보여줘요.
 */
export function variantName(template: Template | undefined): string {
  if (!template || !groupOf(template)) return '';
  const topic = template.topic && template.topic !== 'general' ? TOPICS[template.topic] : '';
  const photo = template.format === 'photo' ? '사진' : '';
  return [topic, photo].filter(Boolean).join(' ');
}

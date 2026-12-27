/** 세션 양식. src/templates/*.json 파일 하나가 양식 하나예요. (담당: A) */
export interface TemplateSection {
  key: string;
  title: string;
  /** 사용자와 AI에게 주는 짧은 안내 */
  hint: string;
  /**
   * 이 칸을 누가 채우는지. 없으면 'ai'로 봐요.
   * - ai: AI 초안이 채워요.
   * - user: 사용자가 직접 채워요(사진, 발행 관리, 체크리스트처럼). AI에게 보내지 않고 양식의 기본 내용을 그대로 둬요.
   */
  fill?: TemplateSectionFill;
}

export type TemplateSectionFill = 'ai' | 'user';

/**
 * 이 양식에서 AI가 주로 하는 일. AI 초안 지침과 AI 시트의 추천 버튼을 정할 때 써요.
 * - extract: 뽑기. 메모와 카드에서 사실을 찾아 칸에 나눠요(업무일지, 회의록, 연구논문).
 * - organize: 정리, 다듬기. 막 쓴 글을 발행용 구조로 나누고 말투를 살려 다듬어요(줄글 블로그).
 * - caption: 짧게 쓰기. 사진에 붙일 짧은 글과 해시태그(사진 포스트).
 * - minimal: 거의 안 함. 사용자가 직접 기록하고 AI는 요약만 해요(학습일지).
 */
export type TemplateAiJob = 'extract' | 'organize' | 'caption' | 'minimal';

/** 양식 분류. 세션 목록의 칩 필터에 써요. */
export type TemplateCategory = 'work' | 'blog' | 'meeting' | 'research';

/**
 * 양식 형식. 같은 분류(예: 블로그) 안에서 글이 중심인지, 사진이 중심인지예요.
 * - text: 줄글 위주 (네이버 블로그 글처럼)
 * - photo: 사진 위주 (인스타그램 피드처럼 사진에 짧은 글)
 */
export type TemplateFormat = 'text' | 'photo';

/**
 * 양식 주제. 형식을 고른 뒤 주제를 골라요. 같은 분류 안에서 형식과 주제가 같은 양식은 하나뿐이에요.
 * general(일반), food(맛집), travel(여행), it-review(IT 리뷰), branding(퍼스널 브랜딩)
 */
export type TemplateTopic = 'general' | 'food' | 'travel' | 'it-review' | 'branding';

/**
 * 양식 아이콘 이름. 앱이 이 이름을 실제 아이콘(SF Symbols, Material)으로 바꿔요.
 * shared는 화면 라이브러리를 모르기 때문에 이름만 정해요.
 */
export type TemplateIcon = 'calendar' | 'pencil' | 'bubble' | 'flask' | 'book';

export interface Template {
  id: string;
  name: string;
  description: string;
  sections: TemplateSection[];
  /** AI 초안을 만들 때 함께 보내는 지침 */
  aiInstructions: string;
  /** AI가 주로 하는 일. 없으면 'organize'로 봐요. */
  aiJob?: TemplateAiJob;
  /** 분류. 없으면 '전체'에서만 보여요. */
  category?: TemplateCategory;
  icon?: TemplateIcon;
  /** 형식. 한 분류에 양식이 여러 개일 때(지금은 블로그) 써요. 없으면 형식을 고르지 않아요. */
  format?: TemplateFormat;
  /** 주제. format과 함께 써요. 없으면 주제를 고르지 않아요. */
  topic?: TemplateTopic;
  /** 대표 태그. 예: ['#업무일지', '#데일리'] */
  tags?: string[];
  /** 새 문서를 열 때 본문에 깔아 두는 마크다운. 없으면 sections 제목으로 만들어요. */
  defaultContent?: string;
}

import { describe, expect, it } from 'vitest';

import { fixtures, templates } from '../src';

// 타입과 예시 JSON이 서로 맞는지 확인하는 "약속" 검사예요.
describe('예시 데이터', () => {
  it('모든 카드는 실제 메모의 원문 위치를 가리킨다', () => {
    for (const card of fixtures.cards) {
      const note = fixtures.notes.find((n) => n.id === card.source.noteId);
      expect(note, `${card.id}의 메모가 없어요`).toBeDefined();
      const [start, end] = card.source.span;
      expect(note!.text.slice(start, end).length).toBeGreaterThan(0);
    }
  });

  it('사람 카드의 이름은 원문에 그대로 있다', () => {
    for (const card of fixtures.cards.filter((c) => c.type === 'person')) {
      const note = fixtures.notes.find((n) => n.id === card.source.noteId)!;
      expect(note.text).toContain(card.personName);
    }
  });

  it('수행 기록은 할 일 카드를 가리킨다', () => {
    for (const record of fixtures.executions) {
      const card = fixtures.cards.find((c) => c.id === record.cardId);
      expect(card?.type).toBe('task');
    }
  });
});

describe('세션 템플릿', () => {
  it('id가 겹치지 않고 섹션이 하나 이상 있다', () => {
    const ids = templates.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const t of templates) expect(t.sections.length).toBeGreaterThan(0);
  });

  it('분류가 있는 양식은 태그가 있고, 블로그만 양식이 여러 개다', () => {
    const categorized = templates.filter((t) => t.category);
    expect([...new Set(categorized.map((t) => t.category))].sort()).toEqual([
      'blog',
      'meeting',
      'research',
      'work',
    ]);
    for (const category of ['meeting', 'research', 'work']) {
      expect(categorized.filter((t) => t.category === category)).toHaveLength(1);
    }
    for (const t of categorized) {
      expect(t.tags?.length).toBeGreaterThan(0);
      for (const tag of t.tags ?? []) expect(tag.startsWith('#')).toBe(true);
    }
  });

  it('블로그 양식은 모두 형식과 주제가 있고, 같은 형식과 주제는 하나뿐이다', () => {
    const blog = templates.filter((t) => t.category === 'blog');
    for (const t of blog) {
      expect(t.format, `${t.id}의 형식`).toBeDefined();
      expect(t.topic, `${t.id}의 주제`).toBeDefined();
    }
    const pairs = blog.map((t) => `${t.format}/${t.topic}`);
    expect(new Set(pairs).size).toBe(pairs.length);
    // 일반 주제는 줄글(blog)과 사진(photo-post) 둘 다 있어요.
    expect(blog.find((t) => t.format === 'text' && t.topic === 'general')?.id).toBe('blog');
    expect(blog.find((t) => t.format === 'photo' && t.topic === 'general')?.id).toBe('photo-post');
  });

  it('주제마다 줄글과 사진 양식이 짝으로 있다', () => {
    const blog = templates.filter((t) => t.category === 'blog');
    const topics = new Set(blog.map((t) => t.topic));
    for (const topic of topics) {
      const formats = blog.filter((t) => t.topic === topic).map((t) => t.format);
      expect(formats.sort(), `${topic} 주제의 형식`).toEqual(['photo', 'text']);
    }
  });

  it('블로그 양식은 모두 발행 관리, 발행 전 체크리스트, 발행 후 회고 칸이 있다', () => {
    for (const t of templates.filter((t) => t.category === 'blog')) {
      for (const heading of ['## 발행 관리', '## 발행 전 체크리스트', '## 발행 후 회고']) {
        expect(t.defaultContent, `${t.id}의 ${heading}`).toContain(heading);
      }
      expect(t.defaultContent, `${t.id}의 공정위 문구 체크`).toContain('- [ ] 공정위 문구');
    }
  });

  it('블로그 양식의 그림 줄은 모두 사진 자리이고, 사진 위주 양식은 사진 자리가 있다', () => {
    for (const t of templates.filter((t) => t.category === 'blog')) {
      const images = (t.defaultContent ?? '').split('\n').filter((l) => l.startsWith('!['));
      for (const line of images) expect(line, t.id).toMatch(/^!\[[^\]]+\]\(사진 자리\)$/);
      if (t.format === 'photo') expect(images.length, t.id).toBeGreaterThan(0);
    }
  });

  it('모든 칸에 누가 채우는지(fill)가 있고, 모든 양식에 AI 할 일(aiJob)이 있다', () => {
    for (const t of templates) {
      expect(['extract', 'organize', 'caption', 'minimal'], `${t.id}의 aiJob`).toContain(t.aiJob);
      for (const s of t.sections) expect(['ai', 'user'], `${t.id}.${s.key}`).toContain(s.fill);
      // AI가 채울 칸이 하나도 없으면 AI 초안을 쓸 이유가 없어요.
      expect(t.sections.some((s) => s.fill === 'ai'), t.id).toBe(true);
    }
  });

  it('블로그 양식의 발행 관리, 체크리스트, 회고 칸은 사용자가 채운다', () => {
    for (const t of templates.filter((t) => t.category === 'blog')) {
      for (const key of ['publish', 'checklist', 'retro']) {
        expect(t.sections.find((s) => s.key === key)?.fill, `${t.id}.${key}`).toBe('user');
      }
    }
  });

  it('형식과 주제는 블로그 양식에만 있다', () => {
    for (const t of templates.filter((t) => t.category !== 'blog')) {
      expect(t.format, t.id).toBeUndefined();
      expect(t.topic, t.id).toBeUndefined();
    }
  });

  it('모든 예시 문서는 있는 양식을 쓴다', () => {
    for (const doc of fixtures.documents) {
      expect(
        templates.some((t) => t.id === doc.templateId),
        doc.id,
      ).toBe(true);
    }
  });

  it('양식이 있는 예시 세션은 있는 양식을 쓴다', () => {
    for (const session of fixtures.sessions.filter((s) => s.templateId !== null)) {
      expect(
        templates.some((t) => t.id === session.templateId),
        session.id,
      ).toBe(true);
    }
  });

  it('미완성 세션(양식 없음)은 만든 메모의 원문을 그대로 가지고 있다', () => {
    const drafts = fixtures.sessions.filter((s) => s.templateId === null);
    expect(drafts.length).toBeGreaterThan(0);
    for (const session of drafts) {
      const note = fixtures.notes.find((n) => n.id === session.source?.noteId);
      expect(note, `${session.id}의 메모가 없어요`).toBeDefined();
      expect(session.source?.text).toBe(note!.text);
    }
  });
});

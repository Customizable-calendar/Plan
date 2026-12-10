import { templates } from '@noteapp/shared';

import { pickByWords } from './free';

// 로그인 전 미리보기용 가짜 답. 실제 AI와 같은 모양으로 답해요(./free.ts).
// 양식은 단어 규칙으로 고르고, 초안은 글의 문장을 섹션에 차례로 나눠 담아요.

function body(prompt: string, heading: string): string {
  const at = prompt.indexOf(`${heading}\n`);
  return at === -1 ? '' : prompt.slice(at + heading.length + 1).trim();
}

/** 가짜 AI가 이 요청을 맡으면 답을, 아니면 null을 돌려줘요. */
export function fakeFreeWrite(system: string, prompt: string): string | null {
  const text = body(prompt, '막 쓴 글:');
  if (system.includes('문서 양식을 고르는 도우미')) {
    return JSON.stringify({ templateId: pickByWords(text, templates).id });
  }
  if (!system.includes('양식 문서로 정리하는 도우미')) return null;

  const sections = system
    .split('\n')
    .filter((l) => l.startsWith('## '))
    .map((l) => ({ title: l.slice(3).split(' — ')[0], lines: [] as string[] }));
  const sentences = text
    .split(/\n|(?<=[.!?。])\s+/)
    .map((s) => s.replace(/^[-*]\s*/, '').trim())
    .filter(Boolean);
  sentences.forEach((s, i) => sections[Math.min(i, sections.length - 1)]?.lines.push(`- ${s}`));
  return sections
    .map((s) => `## ${s.title}\n${s.lines.length ? s.lines.join('\n') : '- 없음'}`)
    .join('\n\n');
}

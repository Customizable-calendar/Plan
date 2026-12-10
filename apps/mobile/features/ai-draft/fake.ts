import type { AiProvider, AiRequest } from '@noteapp/ai-client';

import { fakeFreeWrite } from './free-fake';
import { fakeOrganize } from './organize-fake';

// 오프라인/미리보기용 가짜 AI. 실제 요청 모양을 그대로 받아 초안 생성, 다시 쓰기, 문서 리뷰를 처리해요.

function extractBlock(prompt: string, heading: string, nextHeadings: string[]): string {
  const marker = `${heading}\n`;
  const start = prompt.indexOf(marker);
  if (start === -1) return '';
  const body = prompt.slice(start + marker.length);
  let end = body.length;
  for (const next of nextHeadings) {
    const idx = body.indexOf(`\n\n${next}`);
    if (idx !== -1 && idx < end) end = idx;
  }
  return body.slice(0, end).trim();
}

function handleReview(prompt: string): string {
  const draft = extractBlock(prompt, '현재 초안:', ['참고 카드']);
  const cardLines = prompt.split('\n').filter((l) => l.startsWith('- ['));
  const findings: string[] = [];

  for (const line of cardLines) {
    const match = line.match(/^- \[([^\]]+)\] ([^(\n]+)(?:\(([^)]+)\))?/);
    if (!match) continue;
    const [, kind, rawTitle, rawDetail] = match;
    const title = rawTitle.trim();
    if (title && !draft.includes(title)) {
      findings.push(`- [${kind}] "${title}" 카드가 초안에 빠졌어요.`);
    } else if (rawDetail && !draft.includes(rawDetail.trim())) {
      findings.push(`- "${title}" 항목의 일시(${rawDetail.trim()})를 함께 적으면 더 명확해요.`);
    }
  }

  if (findings.length === 0) {
    findings.push(`- 선택한 카드 ${cardLines.length}장이 모두 초안에 반영되어 있어요.`);
    findings.push('- 공유 전에 수신자나 담당자 이름이 필요한 항목만 한 번 더 확인해 주세요.');
  }

  return `## 검토 결과\n${findings.slice(0, 5).join('\n')}`;
}

function handleRevise(prompt: string): string {
  const instruction = extractBlock(prompt, '수정 요청:', ['현재 초안:', '참고 카드']);
  const draft = extractBlock(prompt, '현재 초안:', ['참고 카드']);
  const lines = draft.split('\n');

  if (instruction.includes('짧') || instruction.includes('간결') || instruction.includes('줄')) {
    return lines
      .map((line) => {
        if (!line.startsWith('- ')) return line;
        return line.replace(/\s*\([^)]*\)/g, '').replace(/(예정입니다|진행할 예정입니다)\.?$/, '');
      })
      .join('\n');
  }

  if (
    instruction.includes('정중') ||
    instruction.includes('공유') ||
    instruction.includes('격식')
  ) {
    const body = lines
      .map((line) => {
        if (!line.startsWith('- ') || line === '- 없음') return line;
        return line.endsWith('습니다.') ? line : `${line} 진행 예정입니다.`;
      })
      .join('\n');
    return body.startsWith('안녕하세요') ? body : `안녕하세요, 주요 내용 공유드립니다.\n\n${body}`;
  }

  if (
    instruction.includes('할 일') ||
    instruction.includes('액션') ||
    instruction.includes('우선')
  ) {
    const taskLines = prompt
      .split('\n')
      .filter((l) => l.startsWith('- [할 일]'))
      .map((l) => l.replace(/^- \[할 일\] /, '- '));
    const priority = taskLines.length ? `## 우선 처리할 일\n${taskLines.join('\n')}\n\n` : '';
    return `${priority}${draft}`;
  }

  return `${draft}\n\n## 반영 메모\n- "${instruction}" 요청을 반영해 정리했어요.`;
}

export const fakeProvider: AiProvider = {
  name: 'claude',
  async complete({ system = '', prompt }: AiRequest) {
    await new Promise((r) => setTimeout(r, 450));

    // 막 쓴 글로 양식 고르기와 초안 쓰기 (./free.ts)
    const free = fakeFreeWrite(system, prompt);
    if (free !== null) return free;

    // 메모를 일정으로 정리하는 요청 (./organize.ts)
    if (system.includes('일정 정리 도우미')) {
      return fakeOrganize(system, prompt);
    }

    if (system.includes('초안을 검토하는 도우미')) {
      return handleReview(prompt);
    }

    if (system.includes('초안을 다시 쓰는 도우미')) {
      return handleRevise(prompt);
    }

    const sections = system
      .split('\n')
      .filter((l) => l.startsWith('## '))
      .map((l) => {
        const [title, hint = ''] = l.slice(3).split(' — ');
        return { title, hint, lines: [] as string[] };
      });
    if (sections.length === 0) return prompt;

    const isFormal = system.includes('문체: 정중하게');
    const isShort = system.includes('분량: 짧게') || system.includes('문체: 간결하게');
    const isDetailed = system.includes('분량: 자세히');

    for (const line of prompt.split('\n').filter((l) => l.startsWith('- ['))) {
      const label = line.match(/^- \[([^\]]+)\]/)?.[1] ?? '';
      const target = sections.find((s) => s.hint.includes(label)) ?? sections[0];
      let content = line.replace(/^- \[[^\]]+\] /, '');
      if (isShort) {
        content = content.replace(/\s*\([^)]*\)/g, '').trim();
      } else if (isDetailed) {
        content = `${content} (${label} 확인 완료)`;
      }
      if (isFormal) {
        content = `${content} 예정입니다.`;
      }
      target.lines.push(`- ${content}`);
    }

    const body = sections
      .map((s) => `## ${s.title}\n${s.lines.length ? s.lines.join('\n') : '- 없음'}`)
      .join('\n\n');

    return isFormal ? `안녕하세요, 정리된 초안을 공유드립니다.\n\n${body}` : body;
  },
};

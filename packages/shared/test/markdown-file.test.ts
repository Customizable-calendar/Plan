import { describe, expect, it } from 'vitest';

import {
  containsBinaryContent,
  DEFAULT_MARKDOWN_TEMPLATE_ID,
  isSupportedMarkdownFile,
  MAX_DOCUMENT_TITLE_LENGTH,
  parseMarkdownFile,
  sanitizeExportFilename,
  sanitizeMarkdownFilename,
  serializeMarkdownDocument,
  serializePlainTextDocument,
  uniqueExportFilename,
  uniqueMarkdownFilename,
} from '../src';

describe('sanitizeMarkdownFilename', () => {
  it('한글 제목을 안전한 .md 파일 이름으로 만든다', () => {
    expect(sanitizeMarkdownFilename('업무일지 10/24: 회의 *정리*')).toBe(
      '업무일지 10 24 회의 정리.md',
    );
  });

  it('이미 .md 확장자가 있으면 중복으로 붙이지 않는다', () => {
    expect(sanitizeMarkdownFilename('회의록.md')).toBe('회의록.md');
    expect(sanitizeMarkdownFilename('notes.MARKDOWN')).toBe('notes.md');
  });

  it('비어 있거나 금지 문자뿐이면 기본 이름을 쓴다', () => {
    expect(sanitizeMarkdownFilename('   /\\:*?   ')).toBe('문서.md');
    expect(sanitizeMarkdownFilename('...', '가져온 문서')).toBe('가져온 문서.md');
  });

  it('Windows 예약 파일 이름은 앞에 밑줄을 붙인다', () => {
    expect(sanitizeMarkdownFilename('CON')).toBe('_CON.md');
    expect(sanitizeMarkdownFilename('nul')).toBe('_nul.md');
  });
});

describe('uniqueMarkdownFilename', () => {
  it('이름이 겹치면 번호를 붙여 구분한다', () => {
    const used = new Set<string>();
    expect(uniqueMarkdownFilename('회의록', used)).toBe('회의록.md');
    expect(uniqueMarkdownFilename('회의록', used)).toBe('회의록 (2).md');
    expect(uniqueMarkdownFilename('회의록', used)).toBe('회의록 (3).md');
  });
});

describe('isSupportedMarkdownFile & containsBinaryContent', () => {
  it('지원하는 확장자와 MIME을 구분한다', () => {
    expect(isSupportedMarkdownFile('memo.md')).toBe(true);
    expect(isSupportedMarkdownFile('README.MARKDOWN')).toBe(true);
    expect(isSupportedMarkdownFile('draft.txt')).toBe(true);
    expect(isSupportedMarkdownFile('photo.png', 'image/png')).toBe(false);
    expect(isSupportedMarkdownFile('paper.pdf', 'application/pdf')).toBe(false);
    expect(isSupportedMarkdownFile('untitled', 'text/markdown')).toBe(true);
  });

  it('NUL 바이트로 바이너리 내용을 걸러낸다', () => {
    expect(containsBinaryContent('# 안녕\n본문')).toBe(false);
    expect(containsBinaryContent('PNG\x00binary')).toBe(true);
  });
});

describe('serializeMarkdownDocument & parseMarkdownFile', () => {
  it('Obsidian 호환 frontmatter로 내보내고 다시 가져오면 원래 문서가 복원된다', () => {
    const doc = {
      title: '업무일지: 10/24',
      body: '## 오늘 한 일\n- 견적서 보내기\n\n---\n\n## 메모\n- 잘 정리됨',
      templateId: 'work-log',
      createdAt: '2026-10-24T09:00:00.000Z',
      updatedAt: '2026-10-24T09:10:00.000Z',
    };

    const md = serializeMarkdownDocument(doc, { templateName: '업무일지' });
    expect(md).toContain('---');
    expect(md).toContain('title: "업무일지: 10/24"');
    expect(md).toContain('template: work-log');
    expect(md).toContain('# 업무일지: 10/24');

    const parsed = parseMarkdownFile(md, '업무일지 10 24.md', {
      knownTemplateIds: ['work-log', 'blog'],
    });
    expect(parsed.title).toBe(doc.title);
    expect(parsed.body).toBe(doc.body);
    expect(parsed.templateId).toBe('work-log');
    expect(parsed.createdAt).toBe(doc.createdAt);
    expect(parsed.updatedAt).toBe(doc.updatedAt);

    const taggedMd = serializeMarkdownDocument({ ...doc, tags: ['#업무일지', '#스프린트'] });
    const parsedTagged = parseMarkdownFile(taggedMd, '업무일지.md', {
      knownTemplateIds: ['work-log'],
    });
    expect(parsedTagged.tags).toEqual(['업무일지', '스프린트']);
  });

  it('frontmatter 없이 내보내면 순수 마크다운만 만든다', () => {
    const md = serializeMarkdownDocument(
      {
        title: '짧은 메모',
        body: '- 첫 항목\n- 둘째 항목',
        templateId: 'markdown',
        createdAt: '2026-10-24T09:00:00.000Z',
        updatedAt: '2026-10-24T09:10:00.000Z',
      },
      { includeFrontmatter: false },
    );
    expect(md).toBe('# 짧은 메모\n\n- 첫 항목\n- 둘째 항목\n');
  });

  it('BOM과 CRLF 줄바꿈, Obsidian 태그 목록을 깔끔하게 읽는다', () => {
    const raw =
      '\uFEFF---\r\ntitle: "주간 회고"\r\ndate: 2026-12-07\r\ntags:\r\n  - #회고\r\n  - 개발\r\n---\r\n\r\n## 잘한 점\r\n- 마크다운 지원 완료\r\n';
    const parsed = parseMarkdownFile(raw, 'weekly.md');
    expect(parsed.title).toBe('주간 회고');
    expect(parsed.createdAt).toBe('2026-12-07T00:00:00.000Z');
    expect(parsed.tags).toEqual(['회고', '개발']);
    expect(parsed.body).toBe('## 잘한 점\n- 마크다운 지원 완료');
    expect(parsed.templateId).toBe(DEFAULT_MARKDOWN_TEMPLATE_ID);
  });

  it('frontmatter가 없으면 본문 첫 H1을 제목으로 쓰고, H1도 없으면 파일 이름을 쓴다', () => {
    const fromHeading = parseMarkdownFile('# 기획 회의\n\n## 안건\n- 일정 조율', 'meeting.md');
    expect(fromHeading.title).toBe('기획 회의');
    expect(fromHeading.body).toBe('## 안건\n- 일정 조율');

    const fromFilename = parseMarkdownFile('## 안건\n- 일정 조율', '기획_메모.md');
    expect(fromFilename.title).toBe('기획_메모');
    expect(fromFilename.body).toBe('## 안건\n- 일정 조율');
  });

  it('인라인 배열 태그와 긴 제목 길이 제한을 처리한다', () => {
    const longTitle = '가'.repeat(250);
    const raw = `---\ntitle: "${longTitle}"\ntags: [기획, "일정 관리", #회의]\n---\n\n본문`;
    const parsed = parseMarkdownFile(raw);
    expect(parsed.title.length).toBe(MAX_DOCUMENT_TITLE_LENGTH);
    expect(parsed.tags).toEqual(['기획', '일정 관리', '회의']);
  });

  it('본문 중간의 구분선(---)은 frontmatter로 오해하지 않는다', () => {
    const raw = '첫 문단\n\n---\n\n둘째 문단';
    const parsed = parseMarkdownFile(raw, 'divider.md');
    expect(parsed.title).toBe('divider');
    expect(parsed.body).toBe(raw);
  });

  it('들여쓰기 없는 YAML 목록과 빈 frontmatter도 안전하게 읽는다', () => {
    const zeroIndent = '---\ntitle: 테스트\ntags:\n- 알파\n- 베타\n---\n본문 내용';
    const parsed = parseMarkdownFile(zeroIndent);
    expect(parsed.title).toBe('테스트');
    expect(parsed.tags).toEqual(['알파', '베타']);
    expect(parsed.body).toBe('본문 내용');

    const emptyFm = '---\n---\n# 제목만\n\n내용';
    const parsedEmpty = parseMarkdownFile(emptyFm);
    expect(parsedEmpty.title).toBe('제목만');
    expect(parsedEmpty.body).toBe('내용');
  });
});

describe('sanitizeExportFilename & uniqueExportFilename', () => {
  it('확장자별(.md, .txt, .srt)로 안전한 파일 이름과 중복 번호를 만든다', () => {
    expect(sanitizeExportFilename('회의록: 12/28.txt', 'txt')).toBe('회의록 12 28.txt');
    expect(sanitizeExportFilename('녹음 정리.srt', 'srt')).toBe('녹음 정리.srt');
    expect(sanitizeExportFilename('CON', 'txt')).toBe('_CON.txt');

    const used = new Set<string>();
    expect(uniqueExportFilename('메모', 'txt', used)).toBe('메모.txt');
    expect(uniqueExportFilename('메모', 'txt', used)).toBe('메모 (2).txt');
  });
});

describe('serializePlainTextDocument', () => {
  it('마크다운 기호를 걷어내고 제목과 읽기 편한 본문만 .txt로 만든다', () => {
    const txt = serializePlainTextDocument({
      title: '주간 회의',
      body: [
        '# 주간 회의',
        '',
        '## 안건',
        '- [ ] **일정** 확인',
        '- [x] `초안` 공유',
        '> 참고: [공식 문서](https://example.com)',
        '![현장 사진](file:1234)',
      ].join('\n'),
    });
    expect(txt).toBe(
      [
        '주간 회의',
        '',
        '안건',
        '[ ] 일정 확인',
        '[x] 초안 공유',
        '참고: 공식 문서 (https://example.com)',
        '[사진: 현장 사진]',
        '',
      ].join('\n'),
    );
  });

  it('내보낸 .txt를 다시 가져와도 제목과 본문이 유지된다', () => {
    const txt = serializePlainTextDocument({ title: '짧은 메모', body: '오늘 할 일 정리' });
    const parsed = parseMarkdownFile(txt, '짧은 메모.txt');
    expect(parsed.title).toBe('짧은 메모');
    expect(parsed.body).toBe('짧은 메모\n\n오늘 할 일 정리');
  });
});

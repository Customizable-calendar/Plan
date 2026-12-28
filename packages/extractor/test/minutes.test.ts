import { describe, expect, it } from 'vitest';

import { crc32, minutesBlocks, minutesDocx, minutesLength, toMinutesMarkdown } from '../src';

const input = {
  title: '주간 회의',
  startedAt: new Date(2026, 11, 28, 9, 30),
  durationMs: 42 * 60_000,
  lines: [
    { text: '배포 일정부터 볼게요.', startMs: 5_000, endMs: 8_000, speaker: 0 },
    { text: '이번 주 금요일이에요.', startMs: 8_000, endMs: 10_000, speaker: 0 },
    { text: '모바일 빌드는 준비됐어요.', startMs: 12_000, endMs: 15_000, speaker: 1 },
  ],
  names: { 0: '김지수' },
};

describe('회의록', () => {
  it('길이를 분·시간으로 적어요', () => {
    expect(minutesLength(20_000)).toBe('1분');
    expect(minutesLength(42 * 60_000)).toBe('42분');
    expect(minutesLength(65 * 60_000)).toBe('1시간 5분');
    expect(minutesLength(120 * 60_000)).toBe('2시간');
  });

  it('Markdown: 일시·길이·참석자와 사람별 대화', () => {
    expect(toMinutesMarkdown(input)).toBe(
      [
        '# 주간 회의',
        '',
        '- 일시: 2026-12-28 09:30',
        '- 길이: 42분',
        '- 참석: 김지수, 화자 2',
        '',
        '## 대화',
        '',
        '**[0:05] 김지수** 배포 일정부터 볼게요. 이번 주 금요일이에요.',
        '',
        '**[0:12] 화자 2** 모바일 빌드는 준비됐어요.',
        '',
      ].join('\n'),
    );
  });

  it('정리가 있으면 요약·결정 사항·할 일을 대화 앞에 둬요', () => {
    const md = toMinutesMarkdown({
      ...input,
      summary: {
        overview: '배포 일정을 맞췄어요.',
        decisions: ['금요일에 배포'],
        actions: [{ task: '릴리스 노트 쓰기', owner: '김지수', due: '목요일' }, { task: '점검' }],
      },
    });
    expect(md).toContain(
      '## 요약\n\n배포 일정을 맞췄어요.\n\n## 결정 사항\n\n- 금요일에 배포\n\n## 할 일\n\n- 릴리스 노트 쓰기 (김지수, 목요일)\n- 점검\n\n## 대화',
    );
  });

  it('화자를 안 나눴으면 참석 줄 없이 줄마다 시각만', () => {
    const lines = input.lines.map(({ speaker: _s, ...l }) => l);
    const blocks = minutesBlocks({ ...input, lines });
    expect(blocks.some((b) => b.kind === 'meta' && b.label === '참석')).toBe(false);
    expect(blocks.filter((b) => b.kind === 'turn')).toHaveLength(3);
  });
});

describe('docx', () => {
  it('CRC-32 표준 값', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });

  it('ZIP 머리와 Word 본문, 특수문자 이스케이프', () => {
    const bytes = minutesDocx(minutesBlocks({ ...input, title: 'A & B <회의>' }));
    expect(Array.from(bytes.subarray(0, 4))).toEqual([0x50, 0x4b, 0x03, 0x04]);
    const text = new TextDecoder().decode(bytes);
    expect(text).toContain('word/document.xml');
    expect(text).toContain('A &amp; B &lt;회의&gt;');
    expect(text).toContain('김지수');
    // 끝 레코드에 파일 5개
    const end = new DataView(bytes.buffer, bytes.byteOffset + bytes.length - 22);
    expect(end.getUint32(0, true)).toBe(0x06054b50);
    expect(end.getUint16(10, true)).toBe(5);
  });
});

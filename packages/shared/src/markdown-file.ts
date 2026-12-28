// 마크다운(.md) 파일 내보내기·가져오기 변환기.
// Obsidian·Joplin 호환 YAML frontmatter(---)를 읽고 쓰며, 파일 이름·줄바꿈·BOM을 정리해요.
import type { Document } from './types';

/** DB(docs_documents.title) 길이 제한과 맞춰요. */
export const MAX_DOCUMENT_TITLE_LENGTH = 200;

/** 가져올 .md 파일 크기 한도 (5MB). 일반 마크다운 문서보다 충분히 넉넉해요. */
export const MARKDOWN_MAX_BYTES = 5 * 1024 * 1024;

/** 양식 정보가 없는 일반 마크다운 문서에 붙이는 기본 양식 id. */
export const DEFAULT_MARKDOWN_TEMPLATE_ID = 'markdown';

const SUPPORTED_EXTENSIONS = new Set(['.md', '.markdown', '.mdown', '.mkd', '.txt']);
const SUPPORTED_MIMES = new Set(['text/markdown', 'text/x-markdown', 'text/plain']);
const STRIP_EXTENSION = /\.(?:markdown|mdown|mkd|md|txt|srt)$/i;
const WINDOWS_RESERVED = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const MAX_FILENAME_BASE = 80;

export type ExportFileExtension = 'md' | 'txt' | 'srt';

export interface SerializeMarkdownOptions {
  /** 맨 위에 YAML frontmatter(---)를 넣을지 여부. 기본값 true */
  includeFrontmatter?: boolean;
  /** 양식 한글 이름. Obsidian 등에서 열어 볼 때 참고용으로 넣어요. */
  templateName?: string;
}

export interface ParseMarkdownOptions {
  /** 앱에 등록된 양식 id 목록. frontmatter의 template과 맞으면 그 양식으로 연결해요. */
  knownTemplateIds?: readonly string[];
  /** 양식이 없거나 모르는 id일 때 쓸 기본값. 기본 'markdown' */
  defaultTemplateId?: string;
}

export interface ParsedMarkdownDocument {
  title: string;
  body: string;
  templateId: string;
  createdAt?: string;
  updatedAt?: string;
  tags: string[];
  frontmatter: Record<string, string | string[]>;
}

/** 줄바꿈을 LF(\n)로 통일하고 UTF-8 BOM(\uFEFF)을 떼어내요. */
export function normalizeMarkdownText(raw: string): string {
  const withoutBom = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
  return withoutBom.replace(/\r\n?/g, '\n');
}

/** NUL 바이트가 있으면 텍스트(.md)가 아니라 바이너리 파일로 봐요. */
export function containsBinaryContent(raw: string): boolean {
  return raw.includes('\0');
}

/** 파일 이름과 MIME으로 마크다운/텍스트 파일인지 판별해요. */
export function isSupportedMarkdownFile(name: string, mimeType?: string): boolean {
  const normalizedName = name.trim().toLowerCase();
  const dot = normalizedName.lastIndexOf('.');
  if (dot > 0) {
    const ext = normalizedName.slice(dot);
    return SUPPORTED_EXTENSIONS.has(ext);
  }
  // 확장자가 없는 content:// 파일은 MIME으로 한 번 더 확인해요.
  const mime = mimeType?.split(';')[0]?.trim().toLowerCase() ?? '';
  return SUPPORTED_MIMES.has(mime) || mime === '' || mime === 'application/octet-stream';
}

/**
 * Android·iOS·Windows·macOS 어디서나 안전하게 저장할 수 있는 내보내기 파일 이름을 만들어요.
 * 한글은 그대로 두고, 파일 시스템 금지 문자(/ \ : * ? " < > |)만 정리해요.
 */
export function sanitizeExportFilename(
  title: string,
  ext: ExportFileExtension,
  fallback = '문서',
): string {
  const stripPattern =
    ext === 'md' ? /\.(?:markdown|mdown|mkd|md)$/i : ext === 'txt' ? /\.txt$/i : /\.srt$/i;

  const cleaned = title
    .normalize('NFC')
    .replace(stripPattern, '')
    .replace(/[\\/:*?"<>|\x00-\x1f\x7f]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, MAX_FILENAME_BASE)
    .replace(/[.\s]+$/g, '');

  const base = cleaned || fallback;
  const safeBase = WINDOWS_RESERVED.test(base) ? `_${base}` : base;
  return `${safeBase}.${ext}`;
}

/**
 * Android·iOS·Windows·macOS 어디서나 안전하게 저장할 수 있는 .md 파일 이름을 만들어요.
 * 한글은 그대로 두고, 파일 시스템 금지 문자(/ \ : * ? " < > |)만 정리해요.
 */
export function sanitizeMarkdownFilename(title: string, fallback = '문서'): string {
  return sanitizeExportFilename(title, 'md', fallback);
}

/** 여러 문서를 한 폴더에 내보낼 때 이름이 겹치면 `문서 (2).<ext>`처럼 번호를 붙여요. */
export function uniqueExportFilename(
  title: string,
  ext: ExportFileExtension,
  usedLower: Set<string>,
  fallback = '문서',
): string {
  const candidate = sanitizeExportFilename(title, ext, fallback);
  const lower = candidate.toLowerCase();
  if (!usedLower.has(lower)) {
    usedLower.add(lower);
    return candidate;
  }
  const suffixLength = ext.length + 1;
  const stem = candidate.slice(0, -suffixLength);
  let index = 2;
  while (true) {
    const numbered = `${stem} (${index}).${ext}`;
    const key = numbered.toLowerCase();
    if (!usedLower.has(key)) {
      usedLower.add(key);
      return numbered;
    }
    index += 1;
  }
}

/** 여러 문서를 한 폴더에 내보낼 때 이름이 겹치면 `문서 (2).md`처럼 번호를 붙여요. */
export function uniqueMarkdownFilename(
  title: string,
  usedLower: Set<string>,
  fallback = '문서',
): string {
  return uniqueExportFilename(title, 'md', usedLower, fallback);
}

/** YAML 값에 특수 문자나 줄바꿈이 있으면 안전하게 큰따옴표로 감싸요. */
function formatYamlScalar(value: string): string {
  const needsQuote =
    value === '' ||
    /^\s|\s$/.test(value) ||
    /^(?:true|false|null|~|yes|no|on|off)$/i.test(value) ||
    /^[+-]?\d+(?:\.\d+)?$/.test(value) ||
    /[:#[\]{},&*!|>'"%@`\n\r\t]/.test(value) ||
    value.startsWith('- ');

  if (!needsQuote) return value;
  const escaped = value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\t/g, '\\t');
  return `"${escaped}"`;
}

/** 본문 맨 앞 줄이 제목과 같은 `# 제목`인지 확인해요(중복 제목 방지). */
function startsWithMatchingHeading(body: string, title: string): boolean {
  const firstLine = body.trimStart().split('\n')[0]?.trim() ?? '';
  const match = /^#\s+(.+?)\s*#*$/.exec(firstLine);
  return Boolean(match && match[1].trim() === title.trim());
}

/**
 * 앱 문서를 표준 .md 문자열로 변환해요.
 * includeFrontmatter가 true(기본)면 Obsidian 호환 YAML frontmatter를 맨 위에 넣어요.
 */
export function serializeMarkdownDocument(
  doc: Pick<Document, 'title' | 'body' | 'templateId' | 'createdAt' | 'updatedAt' | 'tags'>,
  options: SerializeMarkdownOptions = {},
): string {
  const { includeFrontmatter = true, templateName } = options;
  const title = doc.title.normalize('NFC').trim();
  const body = normalizeMarkdownText(doc.body).replace(/^\n+/, '').trimEnd();

  const parts: string[] = [];

  if (includeFrontmatter) {
    const fm: string[] = ['---'];
    if (title) fm.push(`title: ${formatYamlScalar(title)}`);
    if (doc.templateId) fm.push(`template: ${formatYamlScalar(doc.templateId)}`);
    if (templateName?.trim()) fm.push(`template_name: ${formatYamlScalar(templateName.trim())}`);
    if (doc.tags && doc.tags.length > 0) {
      const cleanedTags = doc.tags
        .map((tag) => tag.trim().replace(/^#+/, ''))
        .filter((tag) => tag.length > 0);
      if (cleanedTags.length > 0) {
        fm.push('tags:');
        for (const tag of cleanedTags) fm.push(`  - ${formatYamlScalar(tag)}`);
      }
    }
    if (doc.createdAt) fm.push(`created: ${formatYamlScalar(doc.createdAt)}`);
    if (doc.updatedAt) fm.push(`updated: ${formatYamlScalar(doc.updatedAt)}`);
    fm.push('---');
    parts.push(fm.join('\n'));
  }

  const contentParts: string[] = [];
  if (title && !startsWithMatchingHeading(body, title)) {
    contentParts.push(`# ${title}`);
  }
  if (body) {
    contentParts.push(body);
  }

  if (contentParts.length > 0) {
    parts.push(contentParts.join('\n\n'));
  }

  return `${parts.join('\n\n')}\n`;
}

/** 마크다운 문법 기호를 걷어내어 일반 메모장에서 읽기 편한 줄로 바꿔요. */
function plainLineFromMarkdown(line: string): string {
  // 체크박스는 완료 상태가 보이도록 유지해요.
  const unchecked = /^(\s*)[-*+]\s+\[\s\]\s+(.*)$/.exec(line);
  if (unchecked) return `${unchecked[1]}[ ] ${stripInlineMarkdown(unchecked[2])}`;

  const checked = /^(\s*)[-*+]\s+\[[xX]\]\s+(.*)$/.exec(line);
  if (checked) return `${checked[1]}[x] ${stripInlineMarkdown(checked[2])}`;

  // 제목(#, ##, ###)은 기호만 떼어내요.
  const heading = /^#{1,6}\s+(.+?)\s*#*$/.exec(line);
  if (heading) return stripInlineMarkdown(heading[1]);

  // 인용(> ) 기호를 떼어내요.
  const quote = /^>\s?(.*)$/.exec(line);
  if (quote) return stripInlineMarkdown(quote[1]);

  return stripInlineMarkdown(line);
}

/** 한 줄 안의 이미지, 링크, 강조 기호를 읽기 좋은 평문으로 정리해요. */
function stripInlineMarkdown(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, (_, alt: string) =>
      alt.trim() ? `[사진: ${alt.trim()}]` : '[사진]',
    )
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label: string, url: string) =>
      /^https?:\/\//i.test(url.trim()) ? `${label} (${url.trim()})` : label,
    )
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/~~(.+?)~~/g, '$1')
    .replace(/`([^`]+)`/g, '$1');
}

/**
 * 앱 문서를 일반 텍스트(.txt) 문자열로 변환해요.
 * YAML frontmatter 없이 제목과 읽기 쉬운 본문만 깔끔하게 내보내요.
 */
export function serializePlainTextDocument(doc: Pick<Document, 'title' | 'body'>): string {
  const title = doc.title.normalize('NFC').trim();
  let body = normalizeMarkdownText(doc.body).replace(/^\n+/, '').trimEnd();

  if (title && startsWithMatchingHeading(body, title)) {
    body = body.split('\n').slice(1).join('\n').replace(/^\n+/, '');
  }

  const plainBody = body
    ? body
        .split('\n')
        .map((line) => plainLineFromMarkdown(line))
        .join('\n')
        .trimEnd()
    : '';

  const parts = [title, plainBody].filter(Boolean);
  return parts.length > 0 ? `${parts.join('\n\n')}\n` : '';
}

/** 따옴표로 감싼 YAML 스칼라 문자열을 원래 글자로 풀어요. */
function unquoteYamlScalar(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed
      .slice(1, -1)
      .replace(/\\n/g, '\n')
      .replace(/\\r/g, '\r')
      .replace(/\\t/g, '\t')
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, '\\');
  }
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  return trimmed;
}

/** `[a, "b, c", d]` 형태의 YAML 인라인 배열을 문자열 배열로 나눠요. */
function parseYamlInlineList(raw: string): string[] {
  const inner = raw.slice(1, -1).trim();
  if (!inner) return [];
  const items: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;

  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (quote) {
      if (ch === '\\' && quote === '"' && i + 1 < inner.length) {
        current += ch + inner[i + 1];
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      current += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === ',') {
      const value = unquoteYamlScalar(current);
      if (value) items.push(value);
      current = '';
      continue;
    }
    current += ch;
  }

  const last = unquoteYamlScalar(current);
  if (last) items.push(last);
  return items;
}

/** 맨 앞의 YAML frontmatter(--- ... ---)와 본문을 분리해요. */
function splitFrontmatter(text: string): {
  frontmatter: Record<string, string | string[]>;
  body: string;
} {
  if (!/^---[ \t]*\n/.test(text)) {
    return { frontmatter: {}, body: text };
  }
  const lines = text.split('\n');
  let closeIndex = -1;
  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (line === '---' || line === '...') {
      closeIndex = i;
      break;
    }
  }
  if (closeIndex === -1) {
    return { frontmatter: {}, body: text };
  }

  const frontmatter: Record<string, string | string[]> = {};
  let currentListKey: string | null = null;

  for (let i = 1; i < closeIndex; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    // 블록 리스트 항목: `  - 항목` 또는 `- 항목` (들여쓰기 0칸도 표준 YAML이에요)
    const listItem = /^\s*-\s+(.*)$/.exec(line);
    if (listItem && currentListKey) {
      const existing = frontmatter[currentListKey];
      const nextValue = unquoteYamlScalar(listItem[1]);
      if (nextValue) {
        if (Array.isArray(existing)) existing.push(nextValue);
        else frontmatter[currentListKey] = [nextValue];
      }
      continue;
    }

    const pair = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
    if (!pair) {
      currentListKey = null;
      continue;
    }

    const key = pair[1].toLowerCase();
    const rawValue = pair[2].trim();

    if (rawValue === '') {
      frontmatter[key] = [];
      currentListKey = key;
      continue;
    }

    currentListKey = null;
    if (rawValue.startsWith('[') && rawValue.endsWith(']')) {
      frontmatter[key] = parseYamlInlineList(rawValue);
    } else {
      frontmatter[key] = unquoteYamlScalar(rawValue);
    }
  }

  const body = lines.slice(closeIndex + 1).join('\n');
  return { frontmatter, body };
}

function scalarOf(value: string | string[] | undefined): string | undefined {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed || undefined;
  }
  return undefined;
}

function parseIsoDate(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  // YYYY-MM-DD 형식은 자정 UTC로 해석해요.
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  const parsed = dateOnly
    ? new Date(`${dateOnly[1]}-${dateOnly[2]}-${dateOnly[3]}T00:00:00.000Z`)
    : new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return undefined;
  return parsed.toISOString();
}

function parseTags(raw: string | string[] | undefined): string[] {
  if (!raw) return [];
  const list = Array.isArray(raw) ? raw : raw.split(/[,\s]+/);
  const cleaned = list.map((item) => item.trim().replace(/^#+/, '')).filter(Boolean);
  return [...new Set(cleaned)];
}

/**
 * 가져온 .md 파일 내용을 문서 제목·본문·양식·시각·태그로 파싱해요.
 * 제목 우선순위: frontmatter title -> 본문 첫 `# 제목` -> 파일 이름 -> '가져온 문서'
 */
export function parseMarkdownFile(
  raw: string,
  filename?: string,
  options: ParseMarkdownOptions = {},
): ParsedMarkdownDocument {
  const normalized = normalizeMarkdownText(raw);
  const { frontmatter, body: rawBody } = splitFrontmatter(normalized);

  const fmTitle = scalarOf(frontmatter.title);
  const trimmedLeading = rawBody.replace(/^\n+/, '');
  const bodyLines = trimmedLeading.split('\n');
  const firstHeadingMatch = /^#\s+(.+?)\s*#*$/.exec(bodyLines[0]?.trim() ?? '');
  const headingTitle = firstHeadingMatch?.[1].trim() || undefined;

  const fileTitle = filename
    ? filename.normalize('NFC').trim().replace(STRIP_EXTENSION, '').trim() || undefined
    : undefined;

  const resolvedTitle = (fmTitle ?? headingTitle ?? fileTitle ?? '가져온 문서')
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_DOCUMENT_TITLE_LENGTH);

  // 본문 첫 줄 `# 제목`이 문서 제목과 같으면 편집기에서 제목이 두 번 보이지 않게 떼어내요.
  let body = trimmedLeading;
  if (headingTitle && (!fmTitle || headingTitle === fmTitle)) {
    body = bodyLines.slice(1).join('\n').replace(/^\n+/, '');
  }
  body = body.trimEnd();

  const rawTemplate =
    scalarOf(frontmatter.template) ??
    scalarOf(frontmatter.templateid) ??
    scalarOf(frontmatter.template_id);
  const defaultTemplateId = options.defaultTemplateId ?? DEFAULT_MARKDOWN_TEMPLATE_ID;
  let templateId = defaultTemplateId;
  if (rawTemplate) {
    if (options.knownTemplateIds) {
      const matched = options.knownTemplateIds.find(
        (id) => id.toLowerCase() === rawTemplate.toLowerCase(),
      );
      if (matched) templateId = matched;
    } else {
      templateId = rawTemplate;
    }
  }

  const createdAt = parseIsoDate(
    scalarOf(frontmatter.created) ??
      scalarOf(frontmatter.createdat) ??
      scalarOf(frontmatter.created_at) ??
      scalarOf(frontmatter.date),
  );
  const updatedAt = parseIsoDate(
    scalarOf(frontmatter.updated) ??
      scalarOf(frontmatter.updatedat) ??
      scalarOf(frontmatter.updated_at) ??
      scalarOf(frontmatter.lastmod),
  );

  return {
    title: resolvedTitle || '가져온 문서',
    body,
    templateId,
    createdAt,
    updatedAt,
    tags: parseTags(frontmatter.tags),
    frontmatter,
  };
}

import { documentToSrt } from '@noteapp/extractor';
import {
  containsBinaryContent,
  type Document,
  isSupportedMarkdownFile,
  MARKDOWN_MAX_BYTES,
  normalizeHashtagList,
  parseMarkdownFile,
  sanitizeExportFilename,
  sanitizeMarkdownFilename,
  serializeMarkdownDocument,
  type SerializeMarkdownOptions,
  serializePlainTextDocument,
  templates,
  uniqueExportFilename,
} from '@noteapp/shared';
import * as DocumentPicker from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Platform, Share } from 'react-native';

import { putDocument } from './documents';

// 문서 파일(.md, .txt, .srt) 내보내기·가져오기 입출력. 편집기와 세션 화면이 함께 써요.
// 앱(Android/iOS)은 expo-file-system + expo-sharing + expo-document-picker를 쓰고,
// 웹과 데스크탑(Electron)은 브라우저 다운로드(Blob)와 파일 선택 창으로 똑같이 동작해요.

export interface ExportMarkdownResult {
  filename: string;
  method: 'download' | 'share' | 'text';
}

export type BatchExportFormat = 'md' | 'txt';

export interface FolderSaveResult {
  canceled: boolean;
  filename?: string;
}

export interface BatchExportResult {
  canceled: boolean;
  count: number;
  failed: number;
}

export interface SkippedImport {
  name: string;
  reason: string;
}

export interface ImportMarkdownResult {
  canceled: boolean;
  documents: Document[];
  skipped: SkippedImport[];
}

type ExportableDoc = Pick<
  Document,
  'title' | 'body' | 'templateId' | 'createdAt' | 'updatedAt' | 'tags'
>;

/** 웹 브라우저(및 Electron)에서 텍스트 파일을 바로 내려받아요. */
function downloadTextWeb(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: `${mimeType};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** 텍스트 내용을 파일로 만들어 다운로드(웹) 또는 공유 시트(모바일)로 내보내요. */
async function exportTextFile(input: {
  title: string;
  filename: string;
  content: string;
  mimeType: string;
  uti?: string;
}): Promise<ExportMarkdownResult> {
  if (Platform.OS === 'web') {
    downloadTextWeb(input.filename, input.content, input.mimeType);
    return { filename: input.filename, method: 'download' };
  }

  const canShare = await Sharing.isAvailableAsync().catch(() => false);
  if (!canShare) {
    await Share.share({ title: input.title, message: input.content });
    return { filename: input.filename, method: 'text' };
  }

  const file = new File(Paths.cache, input.filename);
  if (file.exists) file.delete();
  file.create({ overwrite: true });
  await file.write(input.content);
  await Sharing.shareAsync(file.uri, {
    mimeType: input.mimeType,
    ...(input.uti ? { UTI: input.uti } : {}),
    dialogTitle: input.filename,
  });
  return { filename: input.filename, method: 'share' };
}

/** 사용자가 시스템 폴더 선택 창을 닫아 취소했는지 판별해요. */
function isPickerCancelError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /cancel|abort|dismiss/i.test(message);
}

/** 파일 이름 충돌 시 뒤에 붙일 시각 꼬리표 (예: 2026-12-07 11-30) */
function timeSuffix(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}-${pad(date.getMinutes())}`;
}

/**
 * 문서 하나를 .md 파일로 만들어 공유 시트(모바일) 또는 다운로드(웹)로 내보내요.
 * 공유 시트를 쓸 수 없는 환경에서는 마크다운 글 그대로 공유해요.
 */
export async function exportMarkdownAsFile(
  doc: ExportableDoc,
  options: SerializeMarkdownOptions = {},
): Promise<ExportMarkdownResult> {
  return exportTextFile({
    title: doc.title,
    filename: sanitizeMarkdownFilename(doc.title),
    content: serializeMarkdownDocument(doc, options),
    mimeType: 'text/markdown',
    uti: 'net.daringfireball.markdown',
  });
}

/** 문서 하나를 일반 텍스트(.txt) 파일로 내보내요. */
export async function exportPlainTextAsFile(
  doc: Pick<Document, 'title' | 'body'>,
): Promise<ExportMarkdownResult> {
  return exportTextFile({
    title: doc.title,
    filename: sanitizeExportFilename(doc.title, 'txt'),
    content: serializePlainTextDocument(doc),
    mimeType: 'text/plain',
    uti: 'public.plain-text',
  });
}

/**
 * 받아쓰기 시각 줄이 들어 있는 문서를 자막(.srt) 파일로 내보내요.
 * 시각 줄이 없는 일반 문서면 null을 돌려줘요.
 */
export async function exportDocumentSrtAsFile(
  doc: Pick<Document, 'title' | 'body'>,
): Promise<ExportMarkdownResult | null> {
  const srt = documentToSrt(doc.body);
  if (!srt) return null;
  return exportTextFile({
    title: doc.title,
    filename: sanitizeExportFilename(doc.title, 'srt'),
    content: srt,
    mimeType: 'application/x-subrip',
  });
}

/**
 * 사용자가 고른 기기 폴더(Android SAF / iOS 파일)에 .md 파일을 직접 저장해요.
 * Obsidian 볼트 폴더나 내 파일 폴더로 바로 내보낼 때 편해요.
 */
export async function saveMarkdownToFolder(
  doc: ExportableDoc,
  options: SerializeMarkdownOptions = {},
): Promise<FolderSaveResult> {
  const filename = sanitizeMarkdownFilename(doc.title);
  const content = serializeMarkdownDocument(doc, options);

  if (Platform.OS === 'web') {
    downloadTextWeb(filename, content, 'text/markdown');
    return { canceled: false, filename };
  }

  let dir: Directory;
  try {
    dir = await Directory.pickDirectoryAsync();
  } catch (error) {
    if (isPickerCancelError(error)) return { canceled: true };
    throw error;
  }

  const savedName = await writeTextIntoDirectory(dir, filename, content, 'text/markdown', 'md');
  return { canceled: false, filename: savedName };
}

/** 폴더에 텍스트 파일을 써요. 같은 이름이 이미 있어 실패하면 시각을 붙여 다시 저장해요. */
async function writeTextIntoDirectory(
  dir: Directory,
  filename: string,
  content: string,
  mimeType: string,
  ext: BatchExportFormat,
): Promise<string> {
  try {
    const file = dir.createFile(filename, mimeType);
    await file.write(content);
    return file.name || filename;
  } catch {
    const suffix = `.${ext}`;
    const stem = filename.endsWith(suffix) ? filename.slice(0, -suffix.length) : filename;
    const fallbackName = `${stem} ${timeSuffix()}${suffix}`;
    const file = dir.createFile(fallbackName, mimeType);
    await file.write(content);
    return file.name || fallbackName;
  }
}

/**
 * 문서 여러 개를 고른 폴더에 한 번에 .md 또는 .txt 파일로 내보내요.
 * 제목이 겹치는 문서는 뒤에 (2), (3) 번호를 자동으로 붙여요.
 */
export async function exportDocumentsToFolder(
  docs: readonly ExportableDoc[],
  options: {
    format?: BatchExportFormat;
    includeFrontmatter?: boolean;
    templateNameOf?: (templateId: string) => string | undefined;
  } = {},
): Promise<BatchExportResult> {
  if (docs.length === 0) return { canceled: false, count: 0, failed: 0 };

  const format: BatchExportFormat = options.format ?? 'md';
  const mimeType = format === 'txt' ? 'text/plain' : 'text/markdown';
  const includeFrontmatter = options.includeFrontmatter ?? true;
  const used = new Set<string>();

  const serialize = (doc: ExportableDoc) =>
    format === 'txt'
      ? serializePlainTextDocument(doc)
      : serializeMarkdownDocument(doc, {
          includeFrontmatter,
          templateName: options.templateNameOf?.(doc.templateId),
        });

  if (Platform.OS === 'web') {
    let count = 0;
    let failed = 0;
    for (const doc of docs) {
      try {
        const filename = uniqueExportFilename(doc.title, format, used);
        downloadTextWeb(filename, serialize(doc), mimeType);
        count += 1;
      } catch {
        failed += 1;
      }
    }
    return { canceled: false, count, failed };
  }

  let dir: Directory;
  try {
    dir = await Directory.pickDirectoryAsync();
  } catch (error) {
    if (isPickerCancelError(error)) return { canceled: true, count: 0, failed: 0 };
    throw error;
  }

  let count = 0;
  let failed = 0;
  for (const doc of docs) {
    try {
      const filename = uniqueExportFilename(doc.title, format, used);
      await writeTextIntoDirectory(dir, filename, serialize(doc), mimeType, format);
      count += 1;
    } catch {
      failed += 1;
    }
  }
  return { canceled: false, count, failed };
}

/** 선택한 DocumentPicker 항목에서 UTF-8 글자를 읽어요. */
async function readPickedAssetText(asset: DocumentPicker.DocumentPickerAsset): Promise<string> {
  if (Platform.OS === 'web' && asset.file) {
    return asset.file.text();
  }
  if (Platform.OS !== 'web') {
    try {
      return await new File(asset.uri).text();
    } catch {
      // 일부 content:// URI는 fetch로 한 번 더 시도해요.
    }
  }
  const response = await fetch(asset.uri);
  if (!response.ok) throw new Error('파일을 읽지 못했어요.');
  return response.text();
}

/**
 * 기기에서 .md, .txt 파일 하나 또는 여러 개를 골라 문서로 저장해요.
 * Android·iOS 파일 관리자마다 .md의 MIME이 달라서 모바일에서는 모든 파일을 열어 두고 확장자·내용으로 걸러요.
 */
export async function importMarkdownFiles(
  options: { multiple?: boolean } = {},
): Promise<ImportMarkdownResult> {
  const result = await DocumentPicker.getDocumentAsync({
    type:
      Platform.OS === 'web' ? ['.md', '.markdown', '.txt', 'text/markdown', 'text/plain'] : '*/*',
    copyToCacheDirectory: true,
    multiple: options.multiple ?? true,
  });

  if (result.canceled || !result.assets?.length) {
    return { canceled: true, documents: [], skipped: [] };
  }

  const knownTemplateIds = templates.map((t) => t.id);
  const documents: Document[] = [];
  const skipped: SkippedImport[] = [];
  const baseTime = Date.now();

  for (let i = 0; i < result.assets.length; i += 1) {
    const asset = result.assets[i];
    const name = asset.name || `문서 ${i + 1}.md`;

    if (!isSupportedMarkdownFile(name, asset.mimeType)) {
      skipped.push({ name, reason: '마크다운(.md) 또는 텍스트 파일만 가져올 수 있어요.' });
      continue;
    }
    if (typeof asset.size === 'number' && asset.size > MARKDOWN_MAX_BYTES) {
      skipped.push({ name, reason: '5MB보다 큰 파일은 가져올 수 없어요.' });
      continue;
    }

    let raw: string;
    try {
      raw = await readPickedAssetText(asset);
    } catch {
      skipped.push({ name, reason: '파일을 읽지 못했어요.' });
      continue;
    }

    if (raw.length > MARKDOWN_MAX_BYTES) {
      skipped.push({ name, reason: '5MB보다 큰 파일은 가져올 수 없어요.' });
      continue;
    }
    if (containsBinaryContent(raw)) {
      skipped.push({ name, reason: '텍스트로 읽을 수 없는 파일이에요.' });
      continue;
    }

    const parsed = parseMarkdownFile(raw, name, { knownTemplateIds });
    const importedTags = normalizeHashtagList(parsed.tags);
    const now = new Date(baseTime + i).toISOString();
    const saved = await putDocument({
      id: `doc-md-${baseTime}-${i}-${Math.random().toString(36).slice(2, 6)}`,
      templateId: parsed.templateId,
      title: parsed.title,
      body: parsed.body,
      cardIds: [],
      ...(importedTags.length > 0 ? { tags: importedTags } : {}),
      createdAt: parsed.createdAt ?? now,
      updatedAt: parsed.updatedAt ?? now,
    });
    documents.push(saved);
  }

  return { canceled: false, documents, skipped };
}

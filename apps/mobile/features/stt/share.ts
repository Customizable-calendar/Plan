import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Alert, Platform, Share } from 'react-native';

// 받아쓴 글·자막·녹음 원본을 파일로 내보내요(expo-sharing). (담당: B)
// 웹·데스크탑에서는 브라우저 다운로드로 .srt/.txt 파일을 저장하고, 파일 공유가 안 되는 환경은 글로 공유해요.

/** 웹·데스크톱: 브라우저 다운로드로 저장해요. */
function download(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * 파일 이름으로 못 쓰는 글자를 바꿔요. 기본 제목 "받아쓰기 1/2 14:30"의 / 가 폴더로 읽혀서
 * 파일을 못 만들던 문제가 있었어요. / \ : * ? " < > | 와 줄바꿈 → -, 너무 길면 줄여요(확장자는 지켜요).
 */
export function safeFileName(name: string): string {
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot) : '';
  const base = (dot > 0 ? name.slice(0, dot) : name)
    .replace(/[/\\:*?"<>|\r\n\t]+/g, '-')
    .replace(/\s+/g, ' ')
    .slice(0, 100)
    .replace(/^[-.\s]+|[-\s]+$/g, '');
  return `${base || '받아쓰기'}${ext}`;
}

/** 글을 파일(예: 회의록.srt)로 만들어 공유하거나 내려받아요. */
export async function shareTextFile(rawName: string, content: string, mimeType: string) {
  const name = safeFileName(rawName);
  if (Platform.OS === 'web' && typeof document !== 'undefined') {
    download(name, new Blob([content], { type: `${mimeType};charset=utf-8` }));
    return;
  }
  if (!(await Sharing.isAvailableAsync().catch(() => false))) {
    await Share.share({ message: content });
    return;
  }
  const file = new File(Paths.cache, name);
  if (file.exists) file.delete();
  file.create();
  file.write(content);
  await Sharing.shareAsync(file.uri, { mimeType, dialogTitle: name });
}

/** 바이트(예: 회의록.docx)를 파일로 만들어 공유하거나 내려받아요. */
export async function shareBytesFile(rawName: string, bytes: Uint8Array, mimeType: string) {
  const name = safeFileName(rawName);
  if (Platform.OS === 'web' && typeof document !== 'undefined') {
    download(name, new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mimeType }));
    return;
  }
  if (!(await Sharing.isAvailableAsync().catch(() => false)))
    throw new Error('이 기기에서는 파일을 내보낼 수 없어요.');
  const file = new File(Paths.cache, name);
  if (file.exists) file.delete();
  file.create();
  file.write(bytes);
  await Sharing.shareAsync(file.uri, { mimeType, dialogTitle: name });
}

/** 기기에 있는 파일(녹음 원본 WAV 등)을 공유해요. */
export async function shareFile(file: File, mimeType: string) {
  if (!(await Sharing.isAvailableAsync().catch(() => false)))
    throw new Error('이 기기에서는 파일을 내보낼 수 없어요.');
  await Sharing.shareAsync(file.uri, { mimeType, dialogTitle: file.name });
}

/** 내보내기가 실패하면 아무 반응 없이 끝나지 않게 알려 줘요. */
export function shareFailed(e: unknown) {
  const reason = e instanceof Error && e.message ? e.message : '알 수 없는 오류';
  Alert.alert('파일로 내보내지 못했어요', reason);
}

/** 파일 이름에 쓸 날짜: 2026-11-18 09-30 */
export function stamp(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}-${pad(date.getMinutes())}`;
}

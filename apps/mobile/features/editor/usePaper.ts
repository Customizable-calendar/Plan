import { useState } from 'react';
import { Linking, Platform } from 'react-native';

import { fileBlob, fileUrl, photoAccess, uploadPdf } from './data';
import { applyPaper, fileLine, type PaperExtract, type PaperPart } from './paper';
import { extractFromPdf, pickPdf } from './pdf';

/** PDF 파일 붙이기 상태. 찾은 내용과 상관없이 시트에 보여줘요. */
export type PdfUpload = 'uploading' | 'attached' | null;

/**
 * 연구논문 문서의 논문 PDF 다루기: 붙이기, 열기, 초록과 서론 뽑기, 고른 것 본문에 넣기.
 * updateBody는 "지금 본문을 받아 새 본문을 돌려주는 함수"로 본문을 바꿔요.
 * 올리기를 기다리는 동안 본문이 바뀌어도(찾은 내용 넣기 등) 서로 덮어쓰지 않게요.
 */
export function usePaper(updateBody: (update: (body: string) => string) => void) {
  const [sheet, setSheet] = useState<PaperExtract | 'loading' | null>(null);
  const [upload, setUpload] = useState<PdfUpload>(null);
  const [error, setError] = useState<string | null>(null);
  // 오류는 아니지만 알려 줄 것 (예: 로그인 전이라 PDF 파일은 안 붙여요)
  const [notice, setNotice] = useState<string | null>(null);

  const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

  async function extract(blob: Blob) {
    try {
      setSheet(await extractFromPdf(blob));
    } catch (e) {
      setSheet({});
      setError(`PDF 글을 읽지 못했어요. 글이 아닌 그림으로 된 PDF일 수 있어요. (${message(e)})`);
    }
  }

  /** PDF를 골라 문서 맨 위에 붙이고, 바로 초록과 서론을 찾아 보여줘요. */
  async function attach() {
    const pdf = await pickPdf();
    if (!pdf) return;
    setError(null);
    setNotice(null);
    setUpload(null);
    setSheet('loading');
    const blob = await (await fetch(pdf.uri)).blob();

    // 계정이 없으면(로그인 전, 계정 연결이 꺼진 빌드) PDF 파일은 붙이지 않고 찾은 내용만 넣어요.
    const access = await photoAccess();
    if (access !== 'ready') {
      setNotice(
        access === 'signed-out'
          ? '로그인하면 PDF 파일도 문서에 붙여 둘 수 있어요. 지금은 찾은 내용만 넣어요.'
          : '이 빌드는 계정 연결이 꺼져 있어서 PDF 파일은 붙이지 않고, 찾은 내용만 넣어요.',
      );
      await extract(blob);
      return;
    }

    // 올리기와 글 뽑기를 함께 해요. 올리기가 끝나는 대로 PDF 줄을 넣어요(찾은 내용이 없어도).
    // 올리지 못해도 뽑은 내용은 넣을 수 있어요.
    setUpload('uploading');
    const uploading = uploadPdf(blob).then(
      (fileId) => {
        updateBody((current) => `${fileLine(pdf.name, fileId)}\n\n${current}`);
        setUpload('attached');
      },
      (e: unknown) => {
        setUpload(null);
        setError(`${message(e)} 찾은 내용은 그대로 넣을 수 있어요.`);
        // 시트를 먼저 닫았어도 실패를 알 수 있게 다시 열어요.
        setSheet((current) => current ?? {});
      },
    );
    await Promise.all([uploading, extract(blob)]);
  }

  /** 파일 카드 버튼: 열기(새 창이나 PDF 보기 앱), 다시 뽑기 */
  async function onFile(fileId: string, action: 'open' | 'extract') {
    setError(null);
    // 웹 브라우저는 누른 뒤 기다렸다가 여는 새 창을 팝업으로 막아요. 그래서 누르자마자 빈 창을 먼저 열어 둬요.
    const tab = action === 'open' && Platform.OS === 'web' ? window.open('', '_blank') : null;
    try {
      if (action === 'open') {
        const url = await fileUrl(fileId);
        if (tab) tab.location.href = url;
        else await Linking.openURL(url);
        return;
      }
      setSheet('loading');
      await extract(await fileBlob(fileId));
    } catch (e) {
      tab?.close();
      setSheet({});
      setError(message(e));
    }
  }

  function apply(parts: PaperPart[]) {
    if (sheet && sheet !== 'loading') {
      const found = sheet;
      updateBody((current) => applyPaper(current, found, parts));
    }
    close();
  }

  function close() {
    setSheet(null);
    setError(null);
    setNotice(null);
  }

  return { sheet, error, notice, upload, attach, onFile, apply, close };
}

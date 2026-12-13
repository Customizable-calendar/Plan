// 막 쓰기 메모에 붙인 사진. 사진은 사진함(files)에 올리고, 메모 글 끝에 편집기와 같은 사진 줄로 붙여요.
// 예: "성수 오늘파스타\n![사진](file:<files id>)"
// 글 끝에 붙여서, 사진 줄을 떼어도 앞 글자 위치가 그대로예요(카드의 원문 위치가 안 바뀌어요).
// 메모를 세션으로 옮기면 사진 줄도 같이 가서 편집기에서 사진으로 보여요.

const PHOTO_LINE = /^!\[[^\]]*\]\(file:([0-9a-f-]{36})\)$/;

/** 사진 줄 한 줄 */
export function photoLine(fileId: string): string {
  return `![사진](file:${fileId})`;
}

/** 글 끝에 사진 줄을 붙여요. */
export function withPhotos(text: string, fileIds: string[]): string {
  const body = text.trim();
  if (fileIds.length === 0) return body;
  return [body, ...fileIds.map(photoLine)].filter(Boolean).join('\n');
}

/** 메모 글에서 사진 줄을 떼어 글과 사진 id로 나눠요. AI나 일정 찾기에는 text만 넘겨요. */
export function splitMemoPhotos(text: string): { text: string; photoIds: string[] } {
  const photoIds: string[] = [];
  const lines = text.split('\n').filter((line) => {
    const match = PHOTO_LINE.exec(line.trim());
    if (match) photoIds.push(match[1]);
    return !match;
  });
  return { text: lines.join('\n').trim(), photoIds };
}

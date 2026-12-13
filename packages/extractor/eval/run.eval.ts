import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { it } from 'vitest';

import file from '../cases/eval.json';
import { type EvalFile, formatScore, scoreAll } from './score';

// pnpm --filter @noteapp/extractor eval
// 점수를 화면에 보여주고 eval/report.txt에도 남겨요(git에는 안 올라가요). 틀려도 실패하지 않아요.
it('규칙 점수판', async () => {
  const data = file as EvalFile;
  const text = formatScore(await scoreAll(data), data);
  writeFileSync(fileURLToPath(new URL('./report.txt', import.meta.url)), `${text}\n`);
  console.log(text);
});

import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { it } from 'vitest';

import holdout from '../cases/eval-holdout.json';
import tune from '../cases/eval.json';
import { type EvalFile, formatScore, scoreAll } from './score';

// pnpm --filter @noteapp/extractor eval
// 두 예시 파일을 따로 채점해요. 틀려도 실패하지 않아요.
// - 고치는 용(eval.json): 틀린 곳을 보고 규칙을 고쳐요. 결과는 eval/report.txt
// - 확인용(eval-holdout.json): 규칙을 고칠 때 보지 않아요. 예시를 외웠는지 점수만 재요.
//   결과는 eval/report-holdout.txt
// EVAL_SET=tune 또는 EVAL_SET=holdout으로 하나만 돌릴 수 있어요.
const sets = [
  { name: 'tune', title: '고치는 용', file: tune, report: './report.txt' },
  { name: 'holdout', title: '확인용', file: holdout, report: './report-holdout.txt' },
].filter((s) => !process.env.EVAL_SET || process.env.EVAL_SET === s.name);

for (const set of sets) {
  it(`규칙 점수판 (${set.title})`, async () => {
    const data = set.file as EvalFile;
    const text = `[${set.title}] ${formatScore(await scoreAll(data), data)}`;
    writeFileSync(fileURLToPath(new URL(set.report, import.meta.url)), `${text}\n`);
    console.log(text);
  });
}

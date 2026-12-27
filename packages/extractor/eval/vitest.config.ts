import { defineConfig } from 'vitest/config';

// 점수판만 돌리는 설정이에요. pnpm test에는 들어가지 않아요.
export default defineConfig({
  test: { include: ['eval/**/*.eval.ts'] },
});

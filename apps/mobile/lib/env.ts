import { testMode } from './test-mode';

// EXPO_PUBLIC_ 로 시작하는 환경 변수만 앱에 들어가요. 비밀키는 절대 여기에 두지 않아요.
// 테스트 모드(lib/test-mode.ts)면 데이터 출처를 예시 데이터로 바꿔서 계정(진짜 DB)에 닿지 않게 해요.
export const env = {
  supabaseUrl: process.env.EXPO_PUBLIC_SUPABASE_URL ?? '',
  supabaseKey: process.env.EXPO_PUBLIC_SUPABASE_KEY ?? '',
  storageProvider: process.env.EXPO_PUBLIC_STORAGE_PROVIDER ?? 'supabase',
  dataSource: testMode ? 'fixtures' : (process.env.EXPO_PUBLIC_DATA_SOURCE ?? 'fixtures'),
  /** 쉼표로 나눈 기능 id. 여기 적은 기능만 Supabase를 써요. 예: "cards,devlog" */
  supabaseFeatures: testMode ? '' : (process.env.EXPO_PUBLIC_SUPABASE_FEATURES ?? ''),
};

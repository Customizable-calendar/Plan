// Android 전원(측면) 버튼 길게 누르기 전용 `:assist` 경량 프로세스 고속 기동 플러그인.
// MainApplication.onCreate()/onConfigurationChanged()에서 `:assist` 프로세스일 때는
// React Native(Hermes/SoLoader)와 Expo 모듈 전체 초기화를 건너뛰어
// 빅스비·제미나이처럼 지연 없이 순수 네이티브 플로팅 오버레이만 즉각 띄워요.
const { withMainApplication } = require('expo/config-plugins');

const MARKER = '// with-assist-fast-start';
const GUARD_BLOCK = [
  `    ${MARKER}`,
  '    if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.P &&',
  '      android.app.Application.getProcessName().endsWith(":assist")) {',
  '      return',
  '    }',
].join('\n');

function patchMainApplicationSource(contents) {
  if (typeof contents !== 'string' || contents.includes(MARKER)) {
    return contents;
  }

  let next = contents;
  next = next.replace(/(override fun onCreate\(\)\s*\{[\s\S]*?super\.onCreate\(\))/, `$1\n${GUARD_BLOCK}`);
  next = next.replace(
    /(override fun onConfigurationChanged\([^)]*\)\s*\{[\s\S]*?super\.onConfigurationChanged\([^)]*\))/,
    `$1\n${GUARD_BLOCK}`,
  );
  return next;
}

function withAssistFastStart(config) {
  return withMainApplication(config, (cfg) => {
    if (cfg.modResults.language !== 'kt') {
      return cfg;
    }
    cfg.modResults.contents = patchMainApplicationSource(cfg.modResults.contents);
    return cfg;
  });
}

withAssistFastStart.patchMainApplicationSource = patchMainApplicationSource;

module.exports = withAssistFastStart;

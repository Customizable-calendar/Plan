// APK에 넣을 CPU 종류(ABI)를 고르는 설정(Android). (담당: B)
// 받아쓰기 엔진(sherpa-onnx, whisper.rn)의 네이티브 라이브러리가 ABI마다 따로 들어가서,
// 4개(arm64-v8a, armeabi-v7a, x86, x86_64)를 다 넣으면 APK가 190MB를 넘어요.
// 요즘 폰은 모두 arm64-v8a라 stage 빌드는 그것만 넣어요. x86 계열은 PC 에뮬레이터용이에요.
// EXPO_ANDROID_ABIS(쉼표로 구분)가 있을 때만 바꾸고, 없으면 전부 넣어요(에뮬레이터 개발 빌드).
// 값은 eas.json 빌드 프로필의 env에 둬요. 네이티브 설정이라 바꾸면 APK를 새로 만들어야 해요.
const { withAppBuildGradle, withGradleProperties } = require('expo/config-plugins');

function abisFromEnv() {
  const raw = process.env.EXPO_ANDROID_ABIS;
  if (!raw) return [];
  return raw
    .split(',')
    .map((abi) => abi.trim())
    .filter(Boolean);
}

module.exports = function withAbiFilters(config) {
  const abis = abisFromEnv();
  if (abis.length === 0) return config;

  // 네이티브 코드(whisper.cpp 등)를 이 ABI로만 빌드해요. 빌드 시간도 줄어요.
  config = withGradleProperties(config, (cfg) => {
    cfg.modResults = cfg.modResults.filter(
      (item) => !(item.type === 'property' && item.key === 'reactNativeArchitectures'),
    );
    cfg.modResults.push({
      type: 'property',
      key: 'reactNativeArchitectures',
      value: abis.join(','),
    });
    return cfg;
  });

  // 미리 빌드돼 오는 라이브러리(onnxruntime 등)도 이 ABI만 APK에 넣어요.
  return withAppBuildGradle(config, (cfg) => {
    const marker = '// with-abi-filters';
    if (cfg.modResults.contents.includes(marker)) return cfg;
    const filters = abis.map((abi) => `"${abi}"`).join(', ');
    cfg.modResults.contents = cfg.modResults.contents.replace(
      /defaultConfig\s*\{/,
      (match) => `${match}\n        ndk { abiFilters ${filters} } ${marker}`,
    );
    return cfg;
  });
};

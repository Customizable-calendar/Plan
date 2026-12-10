// 앱 아이콘을 길게 누르면 나오는 바로가기(Android). (담당: B)
// 받아쓰기 바로 시작, 메모 쓰기, 검색 세 개예요. 누르면 noteapp:// 링크로 그 화면을 열어요(expo-router).
// 네이티브 설정이라 바꾸면 APK를 새로 만들어야 해요.
const fs = require('fs');
const path = require('path');
const {
  AndroidConfig,
  withAndroidManifest,
  withDangerousMod,
  withStringsXml,
} = require('expo/config-plugins');

const BRAND = '#271CA3';

const SHORTCUTS = [
  {
    id: 'record',
    short: '받아쓰기',
    long: '받아쓰기 바로 시작',
    uri: 'noteapp://stt?start=1',
    paths: [
      'M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z',
      'M19 10v2a7 7 0 0 1-14 0v-2',
      'M12 19v3',
    ],
  },
  {
    id: 'memo',
    short: '메모 쓰기',
    long: '메모 쓰기',
    uri: 'noteapp://cards?focus=memo',
    paths: ['M12 20h9', 'M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z'],
  },
  {
    id: 'search',
    short: '검색',
    long: '문서, 받아쓴 글 검색',
    uri: 'noteapp://search',
    paths: ['M11 3a8 8 0 1 0 0 16a8 8 0 1 0 0-16z', 'M21 21l-4.3-4.3'],
  },
];

// 보라 동그라미 위에 흰 선 아이콘(lucide 모양)
function iconXml(paths) {
  const strokes = paths
    .map(
      (d) =>
        `    <path android:pathData="${d}" android:strokeColor="#FFFFFF" android:strokeWidth="2" android:strokeLineCap="round" android:strokeLineJoin="round" android:fillColor="#00000000" />`,
    )
    .join('\n');
  return `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
  android:width="48dp" android:height="48dp" android:viewportWidth="48" android:viewportHeight="48">
  <path android:pathData="M24 0a24 24 0 1 0 0 48a24 24 0 1 0 0-48z" android:fillColor="${BRAND}" />
  <group android:translateX="12" android:translateY="12">
${strokes}
  </group>
</vector>
`;
}

const escape = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');

function shortcutsXml(pkg) {
  const items = SHORTCUTS.map(
    (s) => `  <shortcut
    android:shortcutId="${s.id}"
    android:enabled="true"
    android:icon="@drawable/shortcut_${s.id}"
    android:shortcutShortLabel="@string/shortcut_${s.id}_short"
    android:shortcutLongLabel="@string/shortcut_${s.id}_long">
    <intent
      android:action="android.intent.action.VIEW"
      android:targetPackage="${pkg}"
      android:targetClass="${pkg}.MainActivity"
      android:data="${escape(s.uri)}" />
  </shortcut>`,
  ).join('\n');
  return `<?xml version="1.0" encoding="utf-8"?>
<shortcuts xmlns:android="http://schemas.android.com/apk/res/android">
${items}
</shortcuts>
`;
}

function withShortcutFiles(config) {
  return withDangerousMod(config, [
    'android',
    async (cfg) => {
      const pkg = cfg.android?.package;
      if (!pkg) throw new Error('with-app-shortcuts: android.package가 없어요.');
      const res = path.join(cfg.modRequest.platformProjectRoot, 'app/src/main/res');
      fs.mkdirSync(path.join(res, 'xml'), { recursive: true });
      fs.mkdirSync(path.join(res, 'drawable'), { recursive: true });
      fs.writeFileSync(path.join(res, 'xml/shortcuts.xml'), shortcutsXml(pkg));
      for (const s of SHORTCUTS)
        fs.writeFileSync(path.join(res, `drawable/shortcut_${s.id}.xml`), iconXml(s.paths));
      return cfg;
    },
  ]);
}

// 바로가기 이름은 strings.xml에 둬요(shortcuts.xml은 글자를 바로 못 받아요).
function withShortcutStrings(config) {
  return withStringsXml(config, (cfg) => {
    const items = SHORTCUTS.flatMap((s) => [
      AndroidConfig.Resources.buildResourceItem({ name: `shortcut_${s.id}_short`, value: s.short }),
      AndroidConfig.Resources.buildResourceItem({ name: `shortcut_${s.id}_long`, value: s.long }),
    ]);
    cfg.modResults = AndroidConfig.Strings.setStringItem(items, cfg.modResults);
    return cfg;
  });
}

function withShortcutManifest(config) {
  return withAndroidManifest(config, (cfg) => {
    const activity = AndroidConfig.Manifest.getMainActivityOrThrow(cfg.modResults);
    activity['meta-data'] = (activity['meta-data'] ?? []).filter(
      (m) => m.$['android:name'] !== 'android.app.shortcuts',
    );
    activity['meta-data'].push({
      $: { 'android:name': 'android.app.shortcuts', 'android:resource': '@xml/shortcuts' },
    });
    return cfg;
  });
}

module.exports = function withAppShortcuts(config) {
  return withShortcutManifest(withShortcutStrings(withShortcutFiles(config)));
};

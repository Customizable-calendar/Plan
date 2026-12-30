import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  ASSIST_ACTION_OPTIONS,
  normalizeAssistAction,
  parsePendingQuickMemos,
  resolveAssistDeepLink,
} from './quickAssist.ts';

test('normalizeAssistAction과 resolveAssistDeepLink는 허용 동작을 검증하고 안전한 기본값으로 보정해요', () => {
  assert.equal(normalizeAssistAction('overlay'), 'overlay');
  assert.equal(normalizeAssistAction('record'), 'record');
  assert.equal(normalizeAssistAction('memo'), 'memo');
  assert.equal(normalizeAssistAction('unknown'), 'overlay');
  assert.equal(normalizeAssistAction(null), 'overlay');
  assert.equal(normalizeAssistAction(undefined), 'overlay');
  assert.equal(normalizeAssistAction(123), 'overlay');

  assert.equal(resolveAssistDeepLink('record'), 'noteapp://stt?start=1');
  assert.equal(resolveAssistDeepLink('memo'), 'noteapp://cards?focus=memo');
  assert.equal(resolveAssistDeepLink('overlay'), 'noteapp://cards?focus=memo');
});

test('parsePendingQuickMemos는 오버레이 빠른 메모 대기열 JSON을 안전하게 파싱하고 중복과 빈 값을 걸러요', () => {
  const raw = JSON.stringify([
    { id: 'quick-1', text: '  내일 오전 10시 기획 회의  ', createdAt: '2026-12-28T10:00:00.000Z' },
    { id: 'quick-1', text: '중복 id는 무시돼야 해요', createdAt: '2026-12-28T10:00:05.000Z' },
    { id: 'quick-2', text: '   ', createdAt: '2026-12-28T10:01:00.000Z' },
    { id: '', text: 'id 없음', createdAt: '2026-12-28T10:01:30.000Z' },
    null,
    'not-an-object',
    { id: 'quick-3', text: '장보기 우유 계란', createdAt: '2026-12-28T10:02:00.000Z' },
  ]);

  const parsed = parsePendingQuickMemos(raw);
  assert.deepEqual(parsed, [
    { id: 'quick-1', text: '내일 오전 10시 기획 회의', createdAt: '2026-12-28T10:00:00.000Z' },
    { id: 'quick-3', text: '장보기 우유 계란', createdAt: '2026-12-28T10:02:00.000Z' },
  ]);

  assert.deepEqual(parsePendingQuickMemos(''), []);
  assert.deepEqual(parsePendingQuickMemos(null), []);
  assert.deepEqual(parsePendingQuickMemos('{broken-json'), []);
  assert.deepEqual(parsePendingQuickMemos('{"not":"array"}'), []);
});

test('ASSIST_ACTION_OPTIONS UI 문구는 AGENTS.md 금지 기호를 포함하지 않아요', () => {
  assert.equal(ASSIST_ACTION_OPTIONS.length, 3);
  for (const opt of ASSIST_ACTION_OPTIONS) {
    assert(!/[·—–→•]/.test(opt.label), `unexpected symbol in label: ${opt.label}`);
    assert(!/[·—–→•]/.test(opt.description), `unexpected symbol in desc: ${opt.description}`);
  }
});

test('Android 디지털 어시스턴트 Manifest, XML 리소스, Kotlin 서비스와 Expo 모듈 브리지가 일관되게 연결돼 있어요', () => {
  const manifest = readFileSync(new URL('./android/src/main/AndroidManifest.xml', import.meta.url), 'utf8');
  const stylesXml = readFileSync(
    new URL('./android/src/main/res/values/styles.xml', import.meta.url),
    'utf8',
  );
  const voiceXml = readFileSync(
    new URL('./android/src/main/res/xml/noteapp_voice_interaction.xml', import.meta.url),
    'utf8',
  );
  const recogXml = readFileSync(
    new URL('./android/src/main/res/xml/noteapp_recognition_service.xml', import.meta.url),
    'utf8',
  );
  const serviceKt = readFileSync(
    new URL('./android/src/main/java/expo/modules/sttnative/NoteappAssistantService.kt', import.meta.url),
    'utf8',
  );
  const activityKt = readFileSync(
    new URL('./android/src/main/java/expo/modules/sttnative/QuickLaunchActivity.kt', import.meta.url),
    'utf8',
  );
  const tilesKt = readFileSync(
    new URL('./android/src/main/java/expo/modules/sttnative/QuickTiles.kt', import.meta.url),
    'utf8',
  );
  const moduleKt = readFileSync(
    new URL('./android/src/main/java/expo/modules/sttnative/SttNativeModule.kt', import.meta.url),
    'utf8',
  );
  const prefsKt = readFileSync(
    new URL('./android/src/main/java/expo/modules/sttnative/QuickAssistPrefs.kt', import.meta.url),
    'utf8',
  );
  const appJson = readFileSync(new URL('../../app.json', import.meta.url), 'utf8');
  const fastStartPlugin = readFileSync(
    new URL('../../plugins/with-assist-fast-start.js', import.meta.url),
    'utf8',
  );

  // AndroidManifest 필수 선언, :assist 전용 경량 프로세스 격리, 앱 서랍 별도 아이콘 생성 원천 차단 확인
  for (const token of [
    'android:name=".NoteappAssistantService"',
    'android:name=".NoteappAssistantSessionService"',
    'android:name=".NoteappRecognitionService"',
    'android:name=".QuickAssistSettingsActivity"',
    'android:permission="android.permission.BIND_VOICE_INTERACTION"',
    'android:permission="android.permission.BIND_RECOGNITION_SERVICE"',
    'android:resource="@xml/noteapp_voice_interaction"',
    'android:resource="@xml/noteapp_recognition_service"',
    'android.service.voice.VoiceInteractionService',
    'android.speech.RecognitionService',
    'android.intent.action.ASSIST',
    'android:process=":assist"',
    'android:taskAffinity=""',
    'android:launchMode="singleInstance"',
    'android:allowTaskReparenting="false"',
    'android:theme="@style/Theme.Noteapp.AssistOverlay"',
  ]) {
    assert(manifest.includes(token), `AndroidManifest.xml missing ${token}`);
  }

  // 앱 서랍에 '막쓰기'/'바로 녹음' 아이콘 없는 별도 앱이 생기지 않도록 LAUNCHER/MAIN intent-filter가 없어야 해요.
  assert.equal(
    manifest.includes('android.intent.category.LAUNCHER'),
    false,
    'stt-native AndroidManifest must not declare LAUNCHER activities',
  );
  assert.equal(
    manifest.includes('android.intent.action.MAIN'),
    false,
    'stt-native AndroidManifest must not declare MAIN activities',
  );
  // QuickMemoAssistActivity가 흰색 QuickTile 벡터 아이콘으로 덮어쓰지 않고 앱 기본 아이콘을 상속해요.
  const assistActivityBlock = manifest.slice(
    manifest.indexOf('android:name=".QuickMemoAssistActivity"'),
    manifest.indexOf('android:name=".QuickAssistSettingsActivity"'),
  );
  assert.equal(
    assistActivityBlock.includes('stt_tile_memo'),
    false,
    'QuickMemoAssistActivity must inherit branded app icon instead of white QS tile vector',
  );

  // 플로팅 투명 테마 확인 (화면 전환 애니메이션·프리뷰 창·불투명 배경 제거)
  for (const styleToken of [
    'name="Theme.Noteapp.AssistOverlay"',
    'name="android:windowIsTranslucent">true<',
    'name="android:windowDisablePreview">true<',
    'name="android:windowBackground">@android:color/transparent<',
    'name="android:windowAnimationStyle">@null<',
  ]) {
    assert(stylesXml.includes(styleToken), `styles.xml missing ${styleToken}`);
  }

  // XML 리소스의 정규화 클래스명이 Kotlin 구현과 1:1 일치하는지 확인
  assert(voiceXml.includes('android:sessionService="expo.modules.sttnative.NoteappAssistantSessionService"'));
  assert(voiceXml.includes('android:recognitionService="expo.modules.sttnative.NoteappRecognitionService"'));
  assert(voiceXml.includes('android:settingsActivity="expo.modules.sttnative.QuickAssistSettingsActivity"'));
  assert(voiceXml.includes('android:supportsAssist="true"'));
  assert(recogXml.includes('android:settingsActivity="expo.modules.sttnative.QuickAssistSettingsActivity"'));

  // 고속 기동 핵심 최적화: AssistStructure/스크린샷 수집 비활성화 + onPrepareShow 즉시 분기 + 크로스 프로세스 파일 잠금/브로드캐스트
  assert(serviceKt.includes('class NoteappAssistantService : VoiceInteractionService()'));
  assert(serviceKt.includes('override fun onReady()'));
  assert(serviceKt.includes('SHOW_WITH_ASSIST'));
  assert(serviceKt.includes('SHOW_WITH_SCREENSHOT'));
  assert(serviceKt.includes('override fun onPrepareShow('));
  assert(serviceKt.includes('setUiEnabled(false)'));
  assert(serviceKt.includes('class NoteappAssistantSessionService : VoiceInteractionSessionService()'));
  assert(serviceKt.includes('class NoteappAssistantSession(context: Context) : VoiceInteractionSession(context)'));
  assert(serviceKt.includes('ColorDrawable(Color.TRANSPARENT)'));
  assert(serviceKt.includes('class NoteappRecognitionService : RecognitionService()'));
  assert(activityKt.includes('class QuickAssistSettingsActivity'));
  assert(activityKt.includes('class QuickMemoAssistActivity'));
  assert(activityKt.includes('fun ensureLegacyLaunchersDisabled('));
  assert(activityKt.includes('override fun onNewIntent(intent: Intent)'));
  assert(activityKt.includes('QuickLaunchHelper.openAssistOverlayPreview(this)'));
  assert(tilesKt.includes('QuickMemoAssistActivity::class.java'));
  assert(prefsKt.includes('raf.channel.lock()'));
  assert(prefsKt.includes('ACTION_QUICK_MEMO_SAVED'));
  assert(moduleKt.includes('ensureLegacyLaunchersDisabled(context)'));
  assert(moduleKt.includes('ContextCompat.RECEIVER_NOT_EXPORTED'));
  assert(appJson.includes('./plugins/with-assist-fast-start'));
  assert(fastStartPlugin.includes('withMainApplication'));

  // Expo Native Module 브리지 함수·이벤트 일치 확인
  for (const bridgeName of [
    '"onQuickMemoSaved"',
    'Function("isDefaultAssistant")',
    'AsyncFunction("requestDefaultAssistant")',
    'Function("openAssistantSettings")',
    'Function("getAssistAction")',
    'Function("setAssistAction")',
    'Function("openAssistOverlayPreview")',
    'Function("drainPendingQuickMemos")',
  ]) {
    assert(moduleKt.includes(bridgeName), `SttNativeModule.kt missing ${bridgeName}`);
  }
});

test('with-assist-fast-start 플러그인은 :assist 프로세스에서 MainApplication 초기화를 멱등하게 건너뛰어요', async () => {
  const { createRequire } = await import('node:module');
  const require = createRequire(import.meta.url);
  const withAssistFastStart = require('../../plugins/with-assist-fast-start.js');
  const sampleMainApp = [
    'package com.customizablecalendar.noteapp',
    'class MainApplication : Application(), ReactApplication {',
    '  override fun onCreate() {',
    '    super.onCreate()',
    '    loadReactNative(this)',
    '    ApplicationLifecycleDispatcher.onApplicationCreate(this)',
    '  }',
    '  override fun onConfigurationChanged(newConfig: Configuration) {',
    '    super.onConfigurationChanged(newConfig)',
    '    ApplicationLifecycleDispatcher.onConfigurationChanged(this, newConfig)',
    '  }',
    '}',
  ].join('\n');

  const patchedOnce = withAssistFastStart.patchMainApplicationSource(sampleMainApp);
  const patchedTwice = withAssistFastStart.patchMainApplicationSource(patchedOnce);

  assert.equal(patchedOnce, patchedTwice, 'plugin patch must be idempotent');
  const guardMatches = patchedOnce.match(/endsWith\(":assist"\)/g) ?? [];
  assert.equal(guardMatches.length, 2, 'both onCreate and onConfigurationChanged must be guarded');
  assert(
    patchedOnce.indexOf('endsWith(":assist")') < patchedOnce.indexOf('loadReactNative(this)'),
    ':assist fast-return must run before loadReactNative(this)',
  );
});

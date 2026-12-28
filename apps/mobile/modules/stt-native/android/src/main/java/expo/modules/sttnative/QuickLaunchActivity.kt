package expo.modules.sttnative

import android.app.Activity
import android.app.KeyguardManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings

/**
 * 빠른 실행 전용 투명 액티비티(Android).
 * - 갤럭시 측면(전원) 버튼 두 번 누르기 → "앱 열기" 목록에 '막쓰기' / '바로 녹음'을 올릴 수 있어요.
 * - 기본 디지털 어시스턴트(ACTION_ASSIST)로 등록하면 측면 버튼 길게 누르기로도 막쓰기를 열 수 있어요.
 * 열리자마자 딥링크(noteapp://...)로 본 앱을 띄우고 바로 닫혀서 최근 앱 목록에도 남지 않아요.
 */
abstract class QuickLaunchActivity(private val link: String) : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val open = {
      val intent = Intent(Intent.ACTION_VIEW, Uri.parse(link))
        .setPackage(packageName)
        .addFlags(
          Intent.FLAG_ACTIVITY_NEW_TASK or
            Intent.FLAG_ACTIVITY_SINGLE_TOP or
            Intent.FLAG_ACTIVITY_CLEAR_TOP,
        )
      try {
        startActivity(intent)
      } catch (_: Exception) {
        packageManager.getLaunchIntentForPackage(packageName)?.let { startActivity(it) }
      }
      finish()
    }

    val km = getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && km?.isKeyguardLocked == true) {
      km.requestDismissKeyguard(
        this,
        object : KeyguardManager.KeyguardDismissCallback() {
          override fun onDismissSucceeded() = open()
          override fun onDismissCancelled() = finish()
          override fun onDismissError() = finish()
        },
      )
    } else {
      open()
    }
  }
}

/** 갤럭시 측면 버튼 두 번 누르기용 '막쓰기' 전용 진입점(기본 비활성, 설정에서 켜면 활성화). */
class QuickMemoLauncherActivity : QuickLaunchActivity("noteapp://cards?focus=memo")

/** 갤럭시 측면 버튼 두 번 누르기용 '바로 녹음' 전용 진입점(기본 비활성, 설정에서 켜면 활성화). */
class QuickRecordLauncherActivity : QuickLaunchActivity("noteapp://stt?start=1")

/** Android 기본 어시스턴트(전원·측면 버튼 길게 누르기)로 막쓰기를 여는 진입점. */
class QuickMemoAssistActivity : QuickLaunchActivity("noteapp://cards?focus=memo")

object QuickLaunchHelper {
  private fun componentFor(context: Context, target: String): ComponentName {
    val cls = when (target) {
      "record" -> QuickRecordLauncherActivity::class.java
      else -> QuickMemoLauncherActivity::class.java
    }
    return ComponentName(context, cls)
  }

  fun isEnabled(context: Context, target: String): Boolean {
    val state = context.packageManager.getComponentEnabledSetting(componentFor(context, target))
    return state == PackageManager.COMPONENT_ENABLED_STATE_ENABLED
  }

  fun setEnabled(context: Context, target: String, enabled: Boolean): Boolean {
    val nextState =
      if (enabled) PackageManager.COMPONENT_ENABLED_STATE_ENABLED
      else PackageManager.COMPONENT_ENABLED_STATE_DISABLED
    return try {
      context.packageManager.setComponentEnabledSetting(
        componentFor(context, target),
        nextState,
        PackageManager.DONT_KILL_APP,
      )
      true
    } catch (_: Exception) {
      false
    }
  }

  /**
   * 갤럭시 측면 버튼 설정 또는 Android 디지털 어시스턴트 설정을 열어요.
   * 기기 제조사마다 경로가 달라서 가능한 화면을 순서대로 시도해요.
   */
  fun openSideButtonSettings(context: Context) {
    val candidates = listOf(
      Intent().setClassName(
        "com.android.settings",
        "com.samsung.android.settings.usefulfeature.functionkey.FunctionKeySettings",
      ),
      Intent("com.samsung.android.settings.usefulfeature.functionkey.FunctionKeySettings"),
      Intent(Settings.ACTION_VOICE_INPUT_SETTINGS),
      Intent(Settings.ACTION_SETTINGS),
    )
    for (intent in candidates) {
      intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      try {
        context.startActivity(intent)
        return
      } catch (_: Exception) {
        // 다음 후보 화면을 시도해요.
      }
    }
  }
}

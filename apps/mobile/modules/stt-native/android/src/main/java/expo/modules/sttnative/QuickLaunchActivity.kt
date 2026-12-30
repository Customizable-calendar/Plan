package expo.modules.sttnative

import android.app.Activity
import android.app.KeyguardManager
import android.app.role.RoleManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.WindowManager

/**
 * 빠른 실행 전용 투명 액티비티(Android).
 * taskAffinity="" + singleInstance로 분리해 본 앱(MainActivity)을 불필요하게 전면으로 끌어오지 않아요.
 */
abstract class QuickLaunchActivity(private val link: String) : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    QuickLaunchHelper.disableTransitions(this)
    QuickLaunchHelper.openLinkAfterUnlock(this, link) { finishNoAnim() }
  }

  protected fun finishNoAnim() {
    finish()
    QuickLaunchHelper.disableCloseTransition(this)
  }
}

/**
 * 갤럭시 측면 버튼 두 번 누르기(앱 열기)용 '막쓰기' 전용 진입점(기본 비활성, 설정에서 켜면 활성화).
 * 기본 동작이 'overlay'면 본 앱 전체 화면을 띄우지 않고 플로팅 오버레이 시트만 바로 열어요.
 */
class QuickMemoLauncherActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    QuickLaunchHelper.disableTransitions(this)
    val action = QuickAssistPrefs.getAssistAction(this)
    if (action == QuickAssistPrefs.ACTION_OVERLAY) {
      QuickLaunchHelper.openAssistOverlayPreview(this)
      finish()
      QuickLaunchHelper.disableCloseTransition(this)
      return
    }
    QuickLaunchHelper.openLinkAfterUnlock(this, QuickAssistPrefs.linkForAction(action)) {
      finish()
      QuickLaunchHelper.disableCloseTransition(this)
    }
  }
}

/** 갤럭시 측면 버튼 두 번 누르기용 '바로 녹음' 전용 진입점(기본 비활성, 설정에서 켜면 활성화). */
class QuickRecordLauncherActivity : QuickLaunchActivity("noteapp://stt?start=1")

/** 디지털 어시스턴트 설정 화면(시스템 설정의 톱니바퀴)에서 noteApp 설정으로 이동해요. */
class QuickAssistSettingsActivity : QuickLaunchActivity("noteapp://settings")

/**
 * Android ACTION_ASSIST 진입점 및 설정 미리보기용 플로팅 오버레이 액티비티예요.
 * - taskAffinity="" + singleInstance + Theme.Noteapp.AssistOverlay로 본 앱(MainActivity)을
 *   전면으로 끌어오지 않고 홈 화면·다른 앱 위에 플로팅 카드만 투명하게 띄워요.
 */
class QuickMemoAssistActivity : Activity() {
  private var overlayView: QuickAssistOverlayView? = null

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    QuickLaunchHelper.disableTransitions(this)
    configureTransparentWindow()
    handleAssistIntent(intent)
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    handleAssistIntent(intent)
  }

  private fun configureTransparentWindow() {
    window.setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
    window.clearFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND)
    window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
    window.statusBarColor = Color.TRANSPARENT
    window.navigationBarColor = Color.TRANSPARENT
  }

  private fun handleAssistIntent(incoming: Intent?) {
    val forceOverlay = incoming?.getBooleanExtra(EXTRA_FORCE_OVERLAY, false) == true
    val action =
      if (forceOverlay) QuickAssistPrefs.ACTION_OVERLAY
      else QuickAssistPrefs.getAssistAction(this)

    if (action != QuickAssistPrefs.ACTION_OVERLAY) {
      QuickLaunchHelper.openLinkAfterUnlock(this, QuickAssistPrefs.linkForAction(action)) {
        dismissOverlay()
      }
      return
    }

    val existing = overlayView
    if (existing != null) {
      existing.resetAndAnimateIn()
      return
    }

    val view = QuickAssistOverlayView(
      context = this,
      onOpenLink = { uri ->
        QuickLaunchHelper.openLinkAfterUnlock(this, uri) { dismissOverlay() }
      },
      onDismiss = { dismissOverlay() },
    )
    overlayView = view
    setContentView(view)
    view.resetAndAnimateIn()
  }

  private fun dismissOverlay() {
    overlayView?.hideKeyboard()
    finish()
    QuickLaunchHelper.disableCloseTransition(this)
  }

  override fun onDestroy() {
    overlayView?.hideKeyboard()
    overlayView = null
    super.onDestroy()
  }

  companion object {
    const val EXTRA_FORCE_OVERLAY = "force_overlay"
  }
}

object QuickLaunchHelper {
  private fun componentFor(context: Context, target: String): ComponentName {
    val cls = when (target) {
      "record" -> QuickRecordLauncherActivity::class.java
      else -> QuickMemoLauncherActivity::class.java
    }
    return ComponentName(context, cls)
  }

  /** 플로팅 액티비티가 전체 화면 앱처럼 확대·축소 전환되지 않도록 시스템 전환 애니메이션을 꺼요. */
  fun disableTransitions(activity: Activity) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      activity.overrideActivityTransition(Activity.OVERRIDE_TRANSITION_OPEN, 0, 0)
      activity.overrideActivityTransition(Activity.OVERRIDE_TRANSITION_CLOSE, 0, 0)
    } else {
      @Suppress("DEPRECATION")
      activity.overridePendingTransition(0, 0)
    }
  }

  fun disableCloseTransition(activity: Activity) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      @Suppress("DEPRECATION")
      activity.overridePendingTransition(0, 0)
    }
  }

  fun openLinkAfterUnlock(activity: Activity, link: String, onDone: () -> Unit) {
    val open = {
      val intent = Intent(Intent.ACTION_VIEW, Uri.parse(link))
        .setPackage(activity.packageName)
        .addFlags(
          Intent.FLAG_ACTIVITY_NEW_TASK or
            Intent.FLAG_ACTIVITY_SINGLE_TOP or
            Intent.FLAG_ACTIVITY_CLEAR_TOP,
        )
      try {
        activity.startActivity(intent)
      } catch (_: Exception) {
        activity.packageManager.getLaunchIntentForPackage(activity.packageName)?.let {
          activity.startActivity(it)
        }
      }
      onDone()
    }

    val km = activity.getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && km?.isKeyguardLocked == true) {
      km.requestDismissKeyguard(
        activity,
        object : KeyguardManager.KeyguardDismissCallback() {
          override fun onDismissSucceeded() = open()
          override fun onDismissCancelled() = onDone()
          override fun onDismissError() = onDone()
        },
      )
    } else {
      open()
    }
  }

  /**
   * 구버전 APK에서 켜 두었을 수 있는 '막쓰기'/'바로 녹음' 보조 런처 액티비티를 강제 비활성화해
   * 앱 서랍에 noteApp 외 아이콘 없는 별도 앱이 남지 않도록 정리해요.
   */
  fun ensureLegacyLaunchersDisabled(context: Context) {
    val pm = context.packageManager
    for (target in listOf("memo", "record")) {
      try {
        val component = componentFor(context, target)
        val state = pm.getComponentEnabledSetting(component)
        if (state != PackageManager.COMPONENT_ENABLED_STATE_DISABLED) {
          pm.setComponentEnabledSetting(
            component,
            PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
            PackageManager.DONT_KILL_APP,
          )
        }
      } catch (_: Exception) {
        // 기기 정책상 변경할 수 없으면 조용히 넘어가요.
      }
    }
  }

  fun isEnabled(context: Context, target: String): Boolean {
    ensureLegacyLaunchersDisabled(context)
    return false
  }

  fun setEnabled(context: Context, target: String, enabled: Boolean): Boolean {
    // 앱 서랍에 아이콘 없는 별도 앱('막쓰기'/'바로 녹음')이 생기지 않도록 항상 비활성화만 허용해요.
    ensureLegacyLaunchersDisabled(context)
    return !enabled
  }

  /** noteApp이 현재 기기의 기본 디지털 어시스턴트(ROLE_ASSISTANT)인지 확인해요. */
  fun isDefaultAssistant(context: Context): Boolean {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      val roleManager = context.getSystemService(RoleManager::class.java)
      if (roleManager != null && roleManager.isRoleHeld(RoleManager.ROLE_ASSISTANT)) {
        return true
      }
    }
    return try {
      val assistant = Settings.Secure.getString(context.contentResolver, "assistant")
      assistant != null && assistant.contains(context.packageName)
    } catch (_: Exception) {
      false
    }
  }

  /** Android 10+ 시스템 기본 디지털 어시스턴트 선택 팝업 인텐트를 만들어요. */
  fun createRequestAssistantIntent(context: Context): Intent? {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return null
    val roleManager = context.getSystemService(RoleManager::class.java) ?: return null
    if (!roleManager.isRoleAvailable(RoleManager.ROLE_ASSISTANT)) return null
    return roleManager.createRequestRoleIntent(RoleManager.ROLE_ASSISTANT)
  }

  /** Android 기본 디지털 어시스턴트 설정 화면을 열어요. */
  fun openAssistantSettings(context: Context) {
    val candidates = listOf(
      Intent(Settings.ACTION_VOICE_INPUT_SETTINGS),
      Intent(Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS),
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

  /** 플로팅 오버레이 카드를 별도 태스크로 애니메이션 없이 바로 띄워요(본 앱 MainActivity 미실행). */
  fun openAssistOverlayPreview(context: Context) {
    val intent = Intent(context, QuickMemoAssistActivity::class.java)
      .putExtra(QuickMemoAssistActivity.EXTRA_FORCE_OVERLAY, true)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_ANIMATION)
    try {
      context.startActivity(intent)
    } catch (_: Exception) {
      // 열 수 없는 환경이면 조용히 무시해요.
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

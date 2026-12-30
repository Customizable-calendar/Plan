package expo.modules.sttnative

import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.net.Uri
import android.os.Bundle
import android.service.voice.VoiceInteractionService
import android.service.voice.VoiceInteractionSession
import android.service.voice.VoiceInteractionSessionService
import android.speech.RecognitionService
import android.speech.SpeechRecognizer
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager

/**
 * Android 기본 디지털 어시스턴트(ROLE_ASSISTANT) 진입 서비스예요.
 * - `:assist` 경량 프로세스에서 동작하고, `onReady()`에서 `SHOW_WITH_ASSIST | SHOW_WITH_SCREENSHOT`
 *   수집을 비활성화해 측면(전원) 버튼 길게 누르기 시 화면 트리 덤프·스크린샷 대기 지연 없이 즉시 열려요.
 */
class NoteappAssistantService : VoiceInteractionService() {
  override fun onReady() {
    super.onReady()
    setDisabledShowContext(
      VoiceInteractionSession.SHOW_WITH_ASSIST or
        VoiceInteractionSession.SHOW_WITH_SCREENSHOT,
    )
  }
}

/** 디지털 어시스턴트 오버레이 세션(NoteappAssistantSession)을 생성해요. */
class NoteappAssistantSessionService : VoiceInteractionSessionService() {
  override fun onNewSession(args: Bundle?): VoiceInteractionSession =
    NoteappAssistantSession(this)
}

/**
 * 홈 화면이나 다른 앱 위에서 시스템 오버레이 레이어로 뜨는 noteApp 플로팅 빠른 기록 세션이에요.
 * 설정에서 고른 기본 동작(오버레이 패널 / 바로 녹음 / 막쓰기 화면)에 따라 즉시 반응해요.
 */
class NoteappAssistantSession(context: Context) : VoiceInteractionSession(context) {
  private var overlayView: QuickAssistOverlayView? = null

  override fun onCreate() {
    super.onCreate()
    // 화면 구조(AssistStructure)·스크린샷 수집 대기를 꺼서 길게 누르기 응답 속도를 극대화해요.
    setDisabledShowContext(SHOW_WITH_ASSIST or SHOW_WITH_SCREENSHOT)
    configureFloatingWindow()
  }

  override fun onCreateContentView(): View {
    configureFloatingWindow()
    val view = QuickAssistOverlayView(
      context = context,
      onOpenLink = { uri -> launchAppLink(uri) },
      onDismiss = { hide() },
    )
    overlayView = view
    return view
  }

  override fun onPrepareShow(args: Bundle?, showFlags: Int) {
    super.onPrepareShow(args, showFlags)
    val action = QuickAssistPrefs.getAssistAction(context)
    if (action != QuickAssistPrefs.ACTION_OVERLAY) {
      // 바로 녹음/막쓰기 직행 설정이면 불필요한 오버레이 창 생성을 건너뛰어 지연을 없애요.
      setUiEnabled(false)
      return
    }
    setUiEnabled(true)
    configureFloatingWindow()
  }

  override fun onShow(args: Bundle?, showFlags: Int) {
    super.onShow(args, showFlags)
    val action = QuickAssistPrefs.getAssistAction(context)
    if (action != QuickAssistPrefs.ACTION_OVERLAY) {
      launchAppLink(QuickAssistPrefs.linkForAction(action))
      return
    }
    configureFloatingWindow()
    overlayView?.resetAndAnimateIn()
  }

  override fun onComputeInsets(outInsets: Insets) {
    super.onComputeInsets(outInsets)
    outInsets.touchableInsets = Insets.TOUCHABLE_INSETS_FRAME
  }

  override fun onHide() {
    overlayView?.hideKeyboard()
    super.onHide()
  }

  /**
   * VoiceInteractionSession 다이얼로그 창을 완전 투명 풀스크린 플로팅 레이어로 고정해
   * 홈 화면이나 실행 중인 다른 앱 위에 카드만 자연스럽게 떠 보이게 해요.
   */
  private fun configureFloatingWindow() {
    val w = window?.window ?: return
    w.setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
    w.clearFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND)
    w.addFlags(WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN)
    w.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
    w.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
    w.statusBarColor = Color.TRANSPARENT
    w.navigationBarColor = Color.TRANSPARENT
  }

  private fun launchAppLink(uri: String) {
    overlayView?.hideKeyboard()
    val intent = Intent(Intent.ACTION_VIEW, Uri.parse(uri))
      .setPackage(context.packageName)
      .addFlags(
        Intent.FLAG_ACTIVITY_NEW_TASK or
          Intent.FLAG_ACTIVITY_SINGLE_TOP or
          Intent.FLAG_ACTIVITY_CLEAR_TOP,
      )
    try {
      startAssistantActivity(intent)
    } catch (_: Exception) {
      try {
        context.startActivity(intent)
      } catch (_: Exception) {
        context.packageManager.getLaunchIntentForPackage(context.packageName)?.let { fallback ->
          fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          context.startActivity(fallback)
        }
      }
    }
    hide()
  }
}

/**
 * Android VoiceInteractionService 메타데이터 검증을 충족하는 최소 음성 인식 서비스예요.
 * 실제 음성 받아쓰기는 noteApp 온디바이스 STT 엔진(SenseVoice / Whisper)이 처리해요.
 */
class NoteappRecognitionService : RecognitionService() {
  override fun onStartListening(recognizerIntent: Intent?, listener: Callback?) {
    try {
      listener?.error(SpeechRecognizer.ERROR_RECOGNIZER_BUSY)
    } catch (_: Exception) {
      // 외부 호출이 이미 끊겼으면 조용히 무시해요.
    }
  }

  override fun onCancel(listener: Callback?) = Unit

  override fun onStopListening(listener: Callback?) = Unit
}

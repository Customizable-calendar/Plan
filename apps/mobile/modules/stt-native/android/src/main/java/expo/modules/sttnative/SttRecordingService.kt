package expo.modules.sttnative

import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.drawable.Icon
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.IBinder

/**
 * 받아쓰기(B): 녹음하는 동안 떠 있는 포그라운드 서비스(마이크 종류)예요.
 * 이게 떠 있으면 화면이 꺼지거나 앱을 나가도 Android가 앱과 마이크를 멈추지 않아요.
 * 녹음은 JS 쪽(@fugood/react-native-audio-pcm-stream)이 하고, 이 서비스는 알림을 띄워요.
 *
 * - 알림 버튼(잠시 멈춤/이어서, 끝내기, 취소)을 누르면 onAction으로 JS에 알려요. JS가 녹음을 멈추거나 끝내요.
 * - 폰 소리 녹음(ACTION_CAPTURE): 화면 공유 허락을 받은 뒤 이 서비스가 mediaProjection 종류로
 *   다시 올라가서 SystemAudioCapture를 돌려요(Android 14부터 이 순서여야 해요).
 */
class SttRecordingService : Service() {
  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    when (intent?.action) {
      ACTION_PAUSE, ACTION_RESUME, ACTION_FINISH, ACTION_CANCEL -> {
        onAction?.invoke(intent.action!!.removePrefix(ACTION_PREFIX))
        return START_NOT_STICKY
      }
      ACTION_CAPTURE -> {
        startCapture(intent.getBooleanExtra(EXTRA_WITH_MIC, true))
        return START_NOT_STICKY
      }
    }
    title = intent?.getStringExtra(EXTRA_TITLE) ?: "받아쓰는 중"
    text = intent?.getStringExtra(EXTRA_TEXT) ?: "화면이 꺼져도 녹음을 이어 가요."
    mode = MODE_RECORDING
    goForeground(ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
    if (overlayEnabled) {
      RecordingOverlay.showOrUpdate(this, title, text, mode)
    }
    return START_NOT_STICKY
  }

  private fun goForeground(type: Int) {
    val notification = buildNotification(this)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      startForeground(NOTIFICATION_ID, notification, type)
    } else {
      startForeground(NOTIFICATION_ID, notification)
    }
  }

  private fun startCapture(withMic: Boolean) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
      onCaptureError?.invoke("폰 소리 녹음은 Android 10부터 돼요.")
      return
    }
    val data = projectionData
    projectionData = null // 허락은 한 번만 쓸 수 있어요.
    if (data == null) {
      onCaptureError?.invoke("화면 공유 허락이 없어요. 다시 녹음을 시작해 주세요.")
      return
    }
    try {
      goForeground(
        ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE or
          ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION,
      )
      val manager = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
      val projection = manager.getMediaProjection(Activity.RESULT_OK, data)
        ?: throw IllegalStateException("화면 공유를 시작하지 못했어요.")
      capture?.stop()
      capture = SystemAudioCapture(
        projection,
        withMic,
        onPcm = { onPcm?.invoke(it) },
        onError = { onCaptureError?.invoke(it) },
      ).also { it.start() }
    } catch (e: Exception) {
      onCaptureError?.invoke(e.message ?: "폰 소리 녹음을 시작하지 못했어요.")
    }
  }

  override fun onDestroy() {
    RecordingOverlay.hide()
    stopCapture()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
      stopForeground(STOP_FOREGROUND_REMOVE)
    } else {
      @Suppress("DEPRECATION")
      stopForeground(true)
    }
    super.onDestroy()
  }

  companion object {
    const val EXTRA_TITLE = "title"
    const val EXTRA_TEXT = "text"
    const val EXTRA_WITH_MIC = "withMic"
    private const val ACTION_PREFIX = "expo.modules.sttnative."
    const val ACTION_PAUSE = ACTION_PREFIX + "pause"
    const val ACTION_RESUME = ACTION_PREFIX + "resume"
    const val ACTION_FINISH = ACTION_PREFIX + "finish"
    const val ACTION_CANCEL = ACTION_PREFIX + "cancel"
    const val ACTION_CAPTURE = ACTION_PREFIX + "capture"
    const val MODE_RECORDING = "recording"
    const val MODE_PAUSED = "paused"
    const val MODE_BUSY = "busy"
    private const val CHANNEL_ID = "stt-recording"
    private const val NOTIFICATION_ID = 4107

    // 알림 글과 상태. 알림을 다시 그릴 때 써요.
    @Volatile private var title = "받아쓰는 중"
    @Volatile private var text = "화면이 꺼져도 녹음을 이어 가요."
    @Volatile private var mode = MODE_RECORDING
    /** 녹음 중 다른 앱 위 플로팅 아이콘 표시 여부 (권한이 있을 때만 실제로 떠요) */
    @Volatile var overlayEnabled = true

    /** 알림 버튼을 누르면 "pause" | "resume" | "finish" | "cancel" */
    @Volatile var onAction: ((String) -> Unit)? = null
    @Volatile var onPcm: ((ByteArray) -> Unit)? = null
    @Volatile var onCaptureError: ((String) -> Unit)? = null

    /** 화면 공유 허락 결과(SttNativeModule이 받아 둬요). ACTION_CAPTURE에서 한 번 써요. */
    @Volatile var projectionData: Intent? = null

    private var capture: SystemAudioCapture? = null

    fun stopCapture() {
      capture?.stop()
      capture = null
    }

    private fun actionIntent(context: Context, action: String, code: Int): PendingIntent =
      PendingIntent.getService(
        context,
        code,
        Intent(context, SttRecordingService::class.java).setAction(action),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )

    private fun action(context: Context, icon: Int, label: String, pending: PendingIntent) =
      Notification.Action.Builder(Icon.createWithResource(context, icon), label, pending).build()

    fun buildNotification(context: Context): Notification {
      val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        val channel = NotificationChannel(CHANNEL_ID, "받아쓰기 녹음", NotificationManager.IMPORTANCE_LOW)
        channel.description = "녹음하고 받아쓰는 동안 보여요."
        manager.createNotificationChannel(channel)
      }
      // 알림을 누르면 앱으로 돌아와요.
      val launch = context.packageManager.getLaunchIntentForPackage(context.packageName)
      val pending = launch?.let {
        it.flags = Intent.FLAG_ACTIVITY_SINGLE_TOP
        PendingIntent.getActivity(
          context,
          0,
          it,
          PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
      }
      val builder =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          Notification.Builder(context, CHANNEL_ID)
        } else {
          @Suppress("DEPRECATION")
          Notification.Builder(context)
        }
      builder
        .setContentTitle(title)
        .setContentText(text)
        .setSmallIcon(context.applicationInfo.icon)
        .setOngoing(true)
        .setOnlyAlertOnce(true)
        .apply { if (pending != null) setContentIntent(pending) }
      // 녹음 중일 때만 버튼을 보여요. 끝내고 받아쓰는 중(busy)에는 기다리기만 해요.
      if (mode != MODE_BUSY) {
        if (mode == MODE_PAUSED) {
          builder.addAction(
            action(context, android.R.drawable.ic_media_play, "이어서", actionIntent(context, ACTION_RESUME, 1)),
          )
        } else {
          builder.addAction(
            action(context, android.R.drawable.ic_media_pause, "잠시 멈춤", actionIntent(context, ACTION_PAUSE, 2)),
          )
        }
        builder.addAction(
          action(context, android.R.drawable.checkbox_on_background, "끝내기", actionIntent(context, ACTION_FINISH, 3)),
        )
        builder.addAction(
          action(context, android.R.drawable.ic_menu_close_clear_cancel, "취소", actionIntent(context, ACTION_CANCEL, 4)),
        )
      }
      return builder.build()
    }

    /** 이미 떠 있으면 알림 글과 상태만 바꿔요. newMode가 null이면 상태는 그대로예요. */
    fun update(context: Context, newTitle: String, newText: String, newMode: String? = null) {
      title = newTitle
      text = newText
      if (newMode != null) mode = newMode
      val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      manager.notify(NOTIFICATION_ID, buildNotification(context))
      if (overlayEnabled && mode != MODE_BUSY) {
        RecordingOverlay.showOrUpdate(context, title, text, mode)
      } else {
        RecordingOverlay.hide()
      }
    }

    fun setOverlayEnabled(context: Context, enabled: Boolean) {
      overlayEnabled = enabled
      if (!enabled) {
        RecordingOverlay.hide()
      }
    }
  }
}

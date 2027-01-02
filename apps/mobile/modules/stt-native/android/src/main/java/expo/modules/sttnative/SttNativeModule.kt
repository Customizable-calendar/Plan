package expo.modules.sttnative

import android.app.Activity
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.media.AudioFormat
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.projection.MediaProjectionManager
import android.net.Uri
import android.os.Build
import android.util.Base64
import androidx.core.content.ContextCompat
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.BufferedOutputStream
import java.io.File
import java.io.FileOutputStream
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.ByteOrder

/**
 * 받아쓰기(B) 네이티브 도우미 (Android).
 * - startKeepAlive / updateKeepAlive / stopKeepAlive: 녹음하는 동안 포그라운드 서비스(SttRecordingService)
 * - decodeToWav: 음성·동영상 파일(m4a, mp3, aac, ogg, mp4 등)을 16kHz 모노 16비트 WAV로 바꿔요(OS 디코더)
 * - 알림 버튼: onKeepAliveAction 이벤트("pause" | "resume" | "finish" | "cancel")
 * - 폰 소리 녹음: requestSystemAudio(화면 공유 허락) → startSystemAudio → onSystemAudio 이벤트(base64 PCM)
 */
class SttNativeModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  /** 화면 공유 허락 창을 띄우고 답을 기다리는 중 */
  private var projectionPromise: Promise? = null

  /** 기본 디지털 어시스턴트 역할 선택 창을 띄우고 답을 기다리는 중 */
  private var assistantRolePromise: Promise? = null

  /** `:assist` 경량 프로세스에서 저장한 빠른 메모를 메인 프로세스로 즉시 전달받는 브로드캐스트 수신기 */
  private var quickMemoReceiver: BroadcastReceiver? = null

  override fun definition() = ModuleDefinition {
    Name("SttNative")

    Events("onKeepAliveAction", "onSystemAudio", "onSystemAudioError", "onQuickMemoSaved")

    OnCreate {
      QuickLaunchHelper.ensureLegacyLaunchersDisabled(context)
      SttRecordingService.onAction = { sendEvent("onKeepAliveAction", mapOf("action" to it)) }
      SttRecordingService.onPcm = {
        sendEvent("onSystemAudio", mapOf("data" to Base64.encodeToString(it, Base64.NO_WRAP)))
      }
      SttRecordingService.onCaptureError = { sendEvent("onSystemAudioError", mapOf("message" to it)) }
      QuickAssistPrefs.onQuickMemoEnqueued = { id, text, createdAt ->
        sendEvent("onQuickMemoSaved", mapOf("id" to id, "text" to text, "createdAt" to createdAt))
      }
      val receiver = object : BroadcastReceiver() {
        override fun onReceive(ctx: Context?, intent: Intent?) {
          if (intent?.action != QuickAssistPrefs.ACTION_QUICK_MEMO_SAVED) return
          val id = intent.getStringExtra(QuickAssistPrefs.EXTRA_MEMO_ID) ?: return
          val text = intent.getStringExtra(QuickAssistPrefs.EXTRA_MEMO_TEXT) ?: return
          val createdAt = intent.getStringExtra(QuickAssistPrefs.EXTRA_MEMO_CREATED_AT) ?: ""
          sendEvent("onQuickMemoSaved", mapOf("id" to id, "text" to text, "createdAt" to createdAt))
        }
      }
      quickMemoReceiver = receiver
      try {
        ContextCompat.registerReceiver(
          context.applicationContext,
          receiver,
          IntentFilter(QuickAssistPrefs.ACTION_QUICK_MEMO_SAVED),
          ContextCompat.RECEIVER_NOT_EXPORTED,
        )
      } catch (_: Exception) {
        quickMemoReceiver = null
      }
    }

    OnDestroy {
      SttRecordingService.onAction = null
      SttRecordingService.onPcm = null
      SttRecordingService.onCaptureError = null
      QuickAssistPrefs.onQuickMemoEnqueued = null
      quickMemoReceiver?.let { receiver ->
        try {
          context.applicationContext.unregisterReceiver(receiver)
        } catch (_: Exception) {
          // 이미 해제된 경우 조용히 넘어가요.
        }
      }
      quickMemoReceiver = null
    }

    Function("startKeepAlive") { title: String, text: String ->
      val intent = Intent(context, SttRecordingService::class.java)
        .putExtra(SttRecordingService.EXTRA_TITLE, title)
        .putExtra(SttRecordingService.EXTRA_TEXT, text)
      ContextCompat.startForegroundService(context, intent)
    }

    Function("updateKeepAlive") { title: String, text: String ->
      SttRecordingService.update(context, title, text)
    }

    /** mode: "recording" | "paused" | "busy". 녹음 중일 때만 알림에 버튼이 보여요. */
    Function("setKeepAliveMode") { title: String, text: String, mode: String ->
      SttRecordingService.update(context, title, text, mode)
    }

    Function("hasSystemAudio") { Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q }

    // "바로 녹음"으로 앱이 켜지는 동안 먼저 녹음해 둔 소리(EarlyCapture). 가져가면 그 녹음은 멈춰요.
    Function("takeEarlyAudio") {
      EarlyCapture.take()?.let { Base64.encodeToString(it, Base64.NO_WRAP) }
    }

    // 화면 공유 허락 창을 띄워요. 허락하면 true. 허락은 녹음 한 번에만 쓸 수 있어요.
    AsyncFunction("requestSystemAudio") { promise: Promise ->
      val activity = appContext.currentActivity
      if (activity == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
        promise.resolve(false)
        return@AsyncFunction
      }
      projectionPromise?.resolve(false)
      projectionPromise = promise
      val manager = activity.getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
      activity.startActivityForResult(manager.createScreenCaptureIntent(), PROJECTION_REQUEST)
    }.runOnQueue(Queues.MAIN)

    OnActivityResult { _, payload ->
      if (payload.requestCode == PROJECTION_REQUEST) {
        val granted = payload.resultCode == Activity.RESULT_OK && payload.data != null
        SttRecordingService.projectionData = if (granted) payload.data else null
        projectionPromise?.resolve(granted)
        projectionPromise = null
        return@OnActivityResult
      }
      if (payload.requestCode == ASSISTANT_ROLE_REQUEST) {
        val held = payload.resultCode == Activity.RESULT_OK || QuickLaunchHelper.isDefaultAssistant(context)
        assistantRolePromise?.resolve(held)
        assistantRolePromise = null
      }
    }

    // 녹음 알림(startKeepAlive)이 떠 있는 상태에서 불러요. 소리는 onSystemAudio로 와요.
    Function("startSystemAudio") { withMic: Boolean ->
      val intent = Intent(context, SttRecordingService::class.java)
        .setAction(SttRecordingService.ACTION_CAPTURE)
        .putExtra(SttRecordingService.EXTRA_WITH_MIC, withMic)
      ContextCompat.startForegroundService(context, intent)
    }

    Function("stopSystemAudio") {
      SttRecordingService.stopCapture()
    }

    Function("stopKeepAlive") {
      context.stopService(Intent(context, SttRecordingService::class.java))
    }

    // 녹음 중 화면 위 플로팅 아이콘(SYSTEM_ALERT_WINDOW)
    Function("canDrawOverlay") { RecordingOverlay.canDraw(context) }
    Function("requestOverlayPermission") { RecordingOverlay.requestPermission(context) }
    Function("setKeepAliveOverlay") { enabled: Boolean ->
      SttRecordingService.setOverlayEnabled(context, enabled)
    }

    // 측면(전원) 버튼 두 번 누르기용 전용 런처 아이콘 및 기기 설정 열기
    Function("isQuickLauncherEnabled") { target: String ->
      QuickLaunchHelper.isEnabled(context, target)
    }
    Function("setQuickLauncherEnabled") { target: String, enabled: Boolean ->
      QuickLaunchHelper.setEnabled(context, target, enabled)
    }
    Function("openSideButtonSettings") {
      QuickLaunchHelper.openSideButtonSettings(context)
    }

    // 전원 버튼 길게 누르기(기본 디지털 어시스턴트) 오버레이 및 빠른 메모 대기열
    Function("isDefaultAssistant") {
      QuickLaunchHelper.isDefaultAssistant(context)
    }
    AsyncFunction("requestDefaultAssistant") { promise: Promise ->
      val activity = appContext.currentActivity
      val roleIntent = QuickLaunchHelper.createRequestAssistantIntent(context)
      if (activity != null && roleIntent != null && !QuickLaunchHelper.isDefaultAssistant(context)) {
        assistantRolePromise?.resolve(false)
        assistantRolePromise = promise
        try {
          activity.startActivityForResult(roleIntent, ASSISTANT_ROLE_REQUEST)
        } catch (_: Exception) {
          assistantRolePromise = null
          QuickLaunchHelper.openAssistantSettings(context)
          promise.resolve(QuickLaunchHelper.isDefaultAssistant(context))
        }
      } else {
        QuickLaunchHelper.openAssistantSettings(context)
        promise.resolve(QuickLaunchHelper.isDefaultAssistant(context))
      }
    }.runOnQueue(Queues.MAIN)
    Function("openAssistantSettings") {
      QuickLaunchHelper.openAssistantSettings(context)
    }
    Function("getAssistAction") {
      QuickAssistPrefs.getAssistAction(context)
    }
    Function("setAssistAction") { action: String ->
      QuickAssistPrefs.setAssistAction(context, action)
    }
    Function("openAssistOverlayPreview") {
      QuickLaunchHelper.openAssistOverlayPreview(context)
    }
    Function("drainPendingQuickMemos") {
      QuickAssistPrefs.drainPendingQuickMemos(context)
    }

    // 오래 걸려서 백그라운드에서 돌아요. 돌려주는 값은 소리 길이(ms)예요.
    AsyncFunction("decodeToWav") { input: String, output: String ->
      decode(context, input, output)
    }
  }
}

private const val PROJECTION_REQUEST = 4108
private const val ASSISTANT_ROLE_REQUEST = 4109

private class DecodeException(message: String, cause: Throwable? = null) :
  CodedException("ERR_STT_DECODE", message, cause)

private const val TARGET_RATE = 16_000
private const val WAV_HEADER_BYTES = 44

private fun decode(context: Context, input: String, output: String): Double {
  val extractor = MediaExtractor()
  try {
    val uri = Uri.parse(input)
    if (uri.scheme == "content" || uri.scheme == "file") {
      extractor.setDataSource(context, uri, null)
    } else {
      extractor.setDataSource(input)
    }
    val track = (0 until extractor.trackCount).firstOrNull {
      extractor.getTrackFormat(it).getString(MediaFormat.KEY_MIME)?.startsWith("audio/") == true
    } ?: throw DecodeException("소리가 든 파일이 아니에요.")
    extractor.selectTrack(track)
    val format = extractor.getTrackFormat(track)
    val mime = format.getString(MediaFormat.KEY_MIME)!!
    val codec = try {
      MediaCodec.createDecoderByType(mime)
    } catch (e: Exception) {
      throw DecodeException("이 기기에서 못 여는 소리 형식이에요($mime).", e)
    }
    val outFile = File(Uri.parse(output).path ?: output)
    outFile.parentFile?.mkdirs()
    val writer = WavWriter(outFile)
    try {
      codec.configure(format, null, null, 0)
      codec.start()
      var rate = format.getInteger(MediaFormat.KEY_SAMPLE_RATE)
      var channels = format.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
      var floatPcm = false
      var resampler = Resampler(rate, writer)
      val info = MediaCodec.BufferInfo()
      var inputDone = false
      var outputDone = false
      while (!outputDone) {
        if (!inputDone) {
          val index = codec.dequeueInputBuffer(10_000)
          if (index >= 0) {
            val buffer = codec.getInputBuffer(index)!!
            val size = extractor.readSampleData(buffer, 0)
            if (size < 0) {
              codec.queueInputBuffer(index, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
              inputDone = true
            } else {
              codec.queueInputBuffer(index, 0, size, extractor.sampleTime, 0)
              extractor.advance()
            }
          }
        }
        val out = codec.dequeueOutputBuffer(info, 10_000)
        when {
          out == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> {
            val f = codec.outputFormat
            rate = f.getInteger(MediaFormat.KEY_SAMPLE_RATE)
            channels = f.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
            floatPcm = Build.VERSION.SDK_INT >= Build.VERSION_CODES.N &&
              f.containsKey(MediaFormat.KEY_PCM_ENCODING) &&
              f.getInteger(MediaFormat.KEY_PCM_ENCODING) == AudioFormat.ENCODING_PCM_FLOAT
            resampler = Resampler(rate, writer, resampler)
          }
          out >= 0 -> {
            val buffer = codec.getOutputBuffer(out)!!
            buffer.position(info.offset)
            buffer.limit(info.offset + info.size)
            val pcm = buffer.slice().order(ByteOrder.LITTLE_ENDIAN)
            pushMono(pcm, channels, floatPcm, resampler)
            codec.releaseOutputBuffer(out, false)
            if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) outputDone = true
          }
        }
      }
      codec.stop()
      writer.finish()
      return writer.samples * 1000.0 / TARGET_RATE
    } catch (e: Exception) {
      writer.discard()
      if (e is DecodeException) throw e
      throw DecodeException("소리 파일을 바꾸지 못했어요.", e)
    } finally {
      codec.release()
    }
  } finally {
    extractor.release()
  }
}

/** 여러 채널을 평균 내서 한 채널로 만들어 넘겨요. */
private fun pushMono(pcm: ByteBuffer, channels: Int, floatPcm: Boolean, resampler: Resampler) {
  val ch = channels.coerceAtLeast(1)
  if (floatPcm) {
    val floats = pcm.asFloatBuffer()
    while (floats.remaining() >= ch) {
      var sum = 0f
      repeat(ch) { sum += floats.get() }
      resampler.push(sum / ch)
    }
  } else {
    val shorts = pcm.asShortBuffer()
    while (shorts.remaining() >= ch) {
      var sum = 0f
      repeat(ch) { sum += shorts.get() / 32768f }
      resampler.push(sum / ch)
    }
  }
}

/**
 * 16kHz로 바꿔요(선형 보간). 원래 소리가 더 촘촘하면 먼저 이웃 샘플을 평균 내서 높은 소리를 줄여요.
 * 출력 형식이 중간에 바뀌면(prev) 시간을 이어 가요.
 */
private class Resampler(rate: Int, private val writer: WavWriter, prev: Resampler? = null) {
  private val step: Double = rate.toDouble() / TARGET_RATE
  private val smooth: Int = step.toInt().coerceIn(1, 8)
  private val window: FloatArray = FloatArray(smooth)
  private var filled: Int = 0
  private var sum: Float = 0f
  private var n: Long = 0L
  private var t: Double = 0.0
  private var last: Float = prev?.last ?: 0f

  fun push(sample: Float) {
    // 이웃 smooth개 평균(간단한 저역 통과)
    sum += sample - window[(n % smooth).toInt()]
    window[(n % smooth).toInt()] = sample
    if (filled < smooth) filled++
    val s = sum / filled
    while (t <= n) {
      val frac = (t - (n - 1)).toFloat()
      writer.write(if (n == 0L) s else last + (s - last) * frac)
      t += step
    }
    last = s
    n++
  }
}

/** WAV(16kHz 모노 16비트)로 이어 써요. 다 쓰면 머리에 길이를 적어요. */
private class WavWriter(private val file: File) {
  private val out = BufferedOutputStream(FileOutputStream(file), 64 * 1024)
  private val bytes = ByteArray(2)
  var samples = 0L
    private set

  init {
    out.write(ByteArray(WAV_HEADER_BYTES))
  }

  fun write(value: Float) {
    val v = (value.coerceIn(-1f, 1f) * 32767f).toInt()
    bytes[0] = (v and 0xff).toByte()
    bytes[1] = ((v shr 8) and 0xff).toByte()
    out.write(bytes)
    samples++
  }

  fun finish() {
    out.flush()
    out.close()
    val data = samples * 2
    val header = ByteBuffer.allocate(WAV_HEADER_BYTES).order(ByteOrder.LITTLE_ENDIAN)
    header.put("RIFF".toByteArray()).putInt((36 + data).toInt()).put("WAVE".toByteArray())
    header.put("fmt ".toByteArray()).putInt(16).putShort(1).putShort(1)
    header.putInt(TARGET_RATE).putInt(TARGET_RATE * 2).putShort(2).putShort(16)
    header.put("data".toByteArray()).putInt(data.toInt())
    RandomAccessFile(file, "rw").use {
      it.seek(0)
      it.write(header.array())
    }
  }

  fun discard() {
    try {
      out.close()
    } catch (_: Exception) {
    }
    file.delete()
  }
}

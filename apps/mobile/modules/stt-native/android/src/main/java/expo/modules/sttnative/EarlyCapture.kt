package expo.modules.sttnative

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.pm.PackageManager
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.Bundle
import android.widget.Toast
import expo.modules.core.interfaces.ReactActivityLifecycleListener
import java.io.ByteArrayOutputStream

/**
 * 받아쓰기(B): "바로 녹음"(빠른 설정 타일, 전원 버튼 오버레이, 앱 아이콘 바로가기)으로 앱을 처음 켤 때
 * 앱 화면(JS)이 뜨기까지 몇 초 걸려요. 그동안 한 말이 잘리지 않게, 앱이 켜지는 순간 여기서 먼저 녹음해 둬요.
 * 받아쓰기 화면이 녹음을 시작하면 takeEarlyAudio()로 모아 둔 소리를 가져가고 이어서 녹음해요.
 * 16kHz 모노 16비트 PCM, 최대 90초. 아무도 안 가져가면 90초 뒤 멈추고 버려요.
 */
object EarlyCapture {
  private const val RATE = 16_000
  private const val MAX_BYTES = 90 * RATE * 2

  @Volatile private var record: AudioRecord? = null
  @Volatile private var running = false
  private var thread: Thread? = null
  private val buffer = ByteArrayOutputStream()

  @SuppressLint("MissingPermission") // 아래에서 권한을 확인해요.
  fun start(activity: Activity): Boolean {
    if (running) return true
    if (activity.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
      return false // 처음이면 화면이 권한을 물어봐요.
    }
    return try {
      val min = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
      val rec = AudioRecord(
        MediaRecorder.AudioSource.VOICE_RECOGNITION,
        RATE,
        AudioFormat.CHANNEL_IN_MONO,
        AudioFormat.ENCODING_PCM_16BIT,
        maxOf(min, RATE * 2),
      )
      if (rec.state != AudioRecord.STATE_INITIALIZED) {
        rec.release()
        return false
      }
      synchronized(buffer) { buffer.reset() }
      record = rec
      running = true
      rec.startRecording()
      thread = Thread({ loop(rec) }, "stt-early-capture").also { it.start() }
      true
    } catch (_: Exception) {
      stop()
      false
    }
  }

  private fun loop(rec: AudioRecord) {
    val chunk = ByteArray(RATE / 5 * 2) // 0.2초
    while (running) {
      val n = try {
        rec.read(chunk, 0, chunk.size)
      } catch (_: Exception) {
        -1
      }
      if (n < 0) break
      if (n == 0) continue
      synchronized(buffer) {
        if (buffer.size() + n > MAX_BYTES) {
          running = false
          buffer.reset() // 너무 오래 아무도 안 가져가면 버려요.
        } else {
          buffer.write(chunk, 0, n)
        }
      }
    }
    runCatching { rec.stop() }
    runCatching { rec.release() }
    if (record === rec) record = null
  }

  private fun stop() {
    running = false
    runCatching { record?.stop() }
    runCatching { thread?.join(300) }
    thread = null
  }

  /** 녹음을 멈추고 모아 둔 소리를 돌려줘요. 없으면 null */
  fun take(): ByteArray? {
    if (!running && record == null && synchronized(buffer) { buffer.size() } == 0) return null
    stop()
    return synchronized(buffer) {
      val bytes = buffer.toByteArray()
      buffer.reset()
      if (bytes.isEmpty()) null else bytes
    }
  }

  /** noteapp://stt?start=1 로 켜졌는지 */
  fun isQuickRecord(activity: Activity): Boolean {
    val data = activity.intent?.data ?: return false
    return data.scheme == "noteapp" && data.host == "stt" && data.getQueryParameter("start") == "1"
  }
}

/** 앱 화면(MainActivity)이 만들어지는 순간 "바로 녹음" 링크면 녹음을 먼저 시작해요. */
class EarlyCaptureListener : ReactActivityLifecycleListener {
  override fun onCreate(activity: Activity, savedInstanceState: Bundle?) {
    // 화면을 돌리거나 되살릴 때(savedInstanceState)는 이미 녹음 중이라 건너뛰어요.
    if (savedInstanceState != null || !EarlyCapture.isQuickRecord(activity)) return
    if (EarlyCapture.start(activity)) {
      Toast.makeText(activity, "녹음을 시작했어요. 바로 말해도 돼요.", Toast.LENGTH_SHORT).show()
    }
  }
}

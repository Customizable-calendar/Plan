package expo.modules.sttnative

import android.annotation.SuppressLint
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioPlaybackCaptureConfiguration
import android.media.AudioRecord
import android.media.MediaRecorder
import android.media.projection.MediaProjection
import android.os.Build
import androidx.annotation.RequiresApi
import java.nio.ByteBuffer
import java.nio.ByteOrder

/**
 * 받아쓰기(B): 폰에서 나는 소리(영상, 통화 앱이 허락한 소리 등)를 녹음해요. Android 10 이상.
 * withMic이면 마이크 소리도 같이 읽어서 한 줄(16kHz 모노 16비트 PCM)로 섞어요.
 * 섞은 소리는 0.1초마다 onPcm으로 넘겨요. JS가 마이크 대신 이 소리를 받아써요.
 *
 * 다른 앱이 녹음을 막아 둔 소리(allowAudioPlaybackCapture=false, 통화 소리 등)는 OS가 안 줘요.
 */
@RequiresApi(Build.VERSION_CODES.Q)
class SystemAudioCapture(
  private val projection: MediaProjection,
  private val withMic: Boolean,
  private val onPcm: (ByteArray) -> Unit,
  private val onError: (String) -> Unit,
) {
  @Volatile private var running = false
  private var thread: Thread? = null
  private var system: AudioRecord? = null
  private var mic: AudioRecord? = null

  @SuppressLint("MissingPermission") // 마이크 권한은 JS가 녹음 전에 받아요.
  fun start() {
    val format = AudioFormat.Builder()
      .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
      .setSampleRate(RATE)
      .setChannelMask(AudioFormat.CHANNEL_IN_MONO)
      .build()
    val minBytes = AudioRecord.getMinBufferSize(
      RATE,
      AudioFormat.CHANNEL_IN_MONO,
      AudioFormat.ENCODING_PCM_16BIT,
    )
    val bufferBytes = maxOf(minBytes, FRAME * 2 * 4)

    val config = AudioPlaybackCaptureConfiguration.Builder(projection)
      .addMatchingUsage(AudioAttributes.USAGE_MEDIA)
      .addMatchingUsage(AudioAttributes.USAGE_GAME)
      .addMatchingUsage(AudioAttributes.USAGE_UNKNOWN)
      .build()
    system = AudioRecord.Builder()
      .setAudioFormat(format)
      .setBufferSizeInBytes(bufferBytes)
      .setAudioPlaybackCaptureConfig(config)
      .build()
    if (withMic) {
      mic = AudioRecord.Builder()
        .setAudioSource(MediaRecorder.AudioSource.VOICE_RECOGNITION)
        .setAudioFormat(format)
        .setBufferSizeInBytes(bufferBytes)
        .build()
    }

    running = true
    system?.startRecording()
    mic?.startRecording()
    thread = Thread({ loop() }, "stt-system-audio").also { it.start() }
  }

  private fun loop() {
    val sys = ShortArray(FRAME)
    val voice = ShortArray(FRAME)
    val out = ByteBuffer.allocate(FRAME * 2).order(ByteOrder.LITTLE_ENDIAN)
    try {
      while (running) {
        // 마이크가 있으면 마이크를 기준 시계로 써요(폰 소리는 아무것도 안 날 때 늦게 올 수 있어요).
        val n: Int
        val m: Int
        val micRecord = mic
        if (micRecord != null) {
          n = micRecord.read(voice, 0, FRAME, AudioRecord.READ_BLOCKING)
          m = system?.read(sys, 0, n.coerceAtLeast(0), AudioRecord.READ_NON_BLOCKING) ?: 0
        } else {
          n = system?.read(sys, 0, FRAME, AudioRecord.READ_BLOCKING) ?: 0
          m = n
        }
        if (n < 0) {
          onError("소리를 읽지 못했어요($n).")
          break
        }
        if (n == 0) continue
        out.clear()
        for (i in 0 until n) {
          val a = if (micRecord != null) voice[i].toInt() else 0
          val b = if (i < m) sys[i].toInt() else 0
          out.putShort((a + b).coerceIn(Short.MIN_VALUE.toInt(), Short.MAX_VALUE.toInt()).toShort())
        }
        onPcm(out.array().copyOf(n * 2))
      }
    } catch (e: Exception) {
      if (running) onError(e.message ?: "소리를 읽다가 멈췄어요.")
    }
  }

  fun stop() {
    running = false
    // 막혀 있는 read()를 풀려고 먼저 녹음을 멈춰요.
    runCatching { mic?.stop() }
    runCatching { system?.stop() }
    runCatching { thread?.join(500) }
    runCatching { mic?.release() }
    runCatching { system?.release() }
    runCatching { projection.stop() }
    mic = null
    system = null
    thread = null
  }

  companion object {
    const val RATE = 16_000
    /** 0.1초 */
    const val FRAME = RATE / 10
  }
}

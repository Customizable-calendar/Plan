package expo.modules.sttnative

import android.content.Context
import android.content.Intent
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.RandomAccessFile
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.UUID

/**
 * 전원(측면) 버튼 길게 누르기 디지털 어시스턴트 설정과 오버레이 빠른 메모 대기열을 보관해요.
 * - `:assist` 경량 프로세스와 메인 React Native 프로세스 간 캐시 불일치를 없애기 위해
 *   `filesDir` 기반 원자적 파일 + `FileChannel.lock()`과 앱 내부 브로드캐스트로 동기화해요.
 * - 구버전 SharedPreferences에 남아 있던 설정·대기 메모도 자동으로 이어받아 유실이 없어요.
 */
object QuickAssistPrefs {
  const val ACTION_OVERLAY = "overlay"
  const val ACTION_RECORD = "record"
  const val ACTION_MEMO = "memo"

  const val ACTION_QUICK_MEMO_SAVED = "expo.modules.sttnative.ACTION_QUICK_MEMO_SAVED"
  const val EXTRA_MEMO_ID = "memo_id"
  const val EXTRA_MEMO_TEXT = "memo_text"
  const val EXTRA_MEMO_CREATED_AT = "memo_created_at"

  private const val LEGACY_PREF_NAME = "noteapp_quick_assist"
  private const val KEY_ASSIST_ACTION = "assist_action"
  private const val KEY_PENDING_MEMOS = "pending_quick_memos"
  private const val ACTION_FILE_NAME = "noteapp_quick_assist_action.txt"
  private const val MEMOS_FILE_NAME = "noteapp_quick_memos.json"
  private const val MEMOS_LOCK_FILE_NAME = "noteapp_quick_memos.lock"
  private const val MAX_PENDING_MEMOS = 50

  private val VALID_ACTIONS = setOf(ACTION_OVERLAY, ACTION_RECORD, ACTION_MEMO)

  /** 동일 프로세스 내 리스너 콜백(미리보기 등 동일 프로세스 호출 호환용). */
  @Volatile
  var onQuickMemoEnqueued: ((id: String, text: String, createdAt: String) -> Unit)? = null

  private fun legacyPrefs(context: Context) =
    context.applicationContext.getSharedPreferences(LEGACY_PREF_NAME, Context.MODE_PRIVATE)

  private fun actionFile(context: Context): File =
    File(context.applicationContext.filesDir, ACTION_FILE_NAME)

  private fun memosFile(context: Context): File =
    File(context.applicationContext.filesDir, MEMOS_FILE_NAME)

  private fun memosLockFile(context: Context): File =
    File(context.applicationContext.filesDir, MEMOS_LOCK_FILE_NAME)

  private fun writeAtomically(target: File, content: String) {
    target.parentFile?.mkdirs()
    val tmp = File(target.parentFile, "${target.name}.${android.os.Process.myPid()}.tmp")
    tmp.writeText(content, Charsets.UTF_8)
    if (!tmp.renameTo(target)) {
      target.writeText(content, Charsets.UTF_8)
      tmp.delete()
    }
  }

  private fun <T> withMemoFileLock(context: Context, block: () -> T): T {
    val lockFile = memosLockFile(context)
    lockFile.parentFile?.mkdirs()
    RandomAccessFile(lockFile, "rw").use { raf ->
      raf.channel.lock().use {
        return block()
      }
    }
  }

  fun normalizeAction(raw: String?): String =
    if (raw != null && raw in VALID_ACTIONS) raw else ACTION_OVERLAY

  fun getAssistAction(context: Context): String {
    val file = actionFile(context)
    if (file.exists()) {
      val raw = try {
        file.readText(Charsets.UTF_8).trim()
      } catch (_: Exception) {
        null
      }
      if (!raw.isNullOrEmpty()) return normalizeAction(raw)
    }
    return normalizeAction(legacyPrefs(context).getString(KEY_ASSIST_ACTION, ACTION_OVERLAY))
  }

  fun setAssistAction(context: Context, action: String): Boolean {
    val normalized = normalizeAction(action)
    return try {
      writeAtomically(actionFile(context), normalized)
      legacyPrefs(context).edit().putString(KEY_ASSIST_ACTION, normalized).apply()
      true
    } catch (_: Exception) {
      false
    }
  }

  fun linkForAction(action: String): String =
    when (normalizeAction(action)) {
      ACTION_RECORD -> "noteapp://stt?start=1"
      else -> "noteapp://cards?focus=memo"
    }

  private fun isoUtcNow(): String {
    val fmt = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US)
    fmt.timeZone = TimeZone.getTimeZone("UTC")
    return fmt.format(Date())
  }

  private fun readJsonArraySafe(raw: String?): JSONArray =
    try {
      JSONArray(raw?.ifBlank { "[]" } ?: "[]")
    } catch (_: Exception) {
      JSONArray()
    }

  /**
   * 오버레이(`:assist` 프로세스)에서 입력한 빠른 메모를 파일 잠금으로 안전하게 기록하고
   * 앱 내부 브로드캐스트로 메인 React Native 프로세스에 즉시 알려 줘요.
   */
  @Synchronized
  fun enqueueQuickMemo(context: Context, rawText: String): JSONObject? {
    val trimmed = rawText.trim()
    if (trimmed.isEmpty()) return null

    val id = "quick-${System.currentTimeMillis()}-${UUID.randomUUID().toString().take(6)}"
    val createdAt = isoUtcNow()
    val item = JSONObject().apply {
      put("id", id)
      put("text", trimmed)
      put("createdAt", createdAt)
    }

    withMemoFileLock(context) {
      val file = memosFile(context)
      val existing = if (file.exists()) {
        readJsonArraySafe(
          try {
            file.readText(Charsets.UTF_8)
          } catch (_: Exception) {
            "[]"
          },
        )
      } else {
        JSONArray()
      }
      existing.put(item)

      val bounded = if (existing.length() > MAX_PENDING_MEMOS) {
        val trimmedArr = JSONArray()
        val start = existing.length() - MAX_PENDING_MEMOS
        for (i in start until existing.length()) {
          trimmedArr.put(existing.get(i))
        }
        trimmedArr
      } else {
        existing
      }

      writeAtomically(file, bounded.toString())
    }

    onQuickMemoEnqueued?.invoke(id, trimmed, createdAt)
    try {
      val broadcast = Intent(ACTION_QUICK_MEMO_SAVED)
        .setPackage(context.packageName)
        .putExtra(EXTRA_MEMO_ID, id)
        .putExtra(EXTRA_MEMO_TEXT, trimmed)
        .putExtra(EXTRA_MEMO_CREATED_AT, createdAt)
      context.applicationContext.sendBroadcast(broadcast)
    } catch (_: Exception) {
      // 메인 앱이 종료돼 있으면 다음 앱 실행 시 drainPendingQuickMemos가 자동 반영해요.
    }
    return item
  }

  /** 대기 중인 빠른 메모 JSON 배열을 반환하고 대기열을 비워요(구버전 SharedPreferences 잔여분 포함). */
  @Synchronized
  fun drainPendingQuickMemos(context: Context): String {
    return withMemoFileLock(context) {
      val merged = JSONArray()
      val seenIds = HashSet<String>()

      fun appendFrom(arr: JSONArray) {
        for (i in 0 until arr.length()) {
          val obj = arr.optJSONObject(i) ?: continue
          val id = obj.optString("id", "")
          if (id.isNotEmpty() && !seenIds.add(id)) continue
          merged.put(obj)
        }
      }

      val shared = legacyPrefs(context)
      val legacyRaw = shared.getString(KEY_PENDING_MEMOS, "[]")
      if (!legacyRaw.isNullOrBlank() && legacyRaw != "[]") {
        appendFrom(readJsonArraySafe(legacyRaw))
        shared.edit().putString(KEY_PENDING_MEMOS, "[]").commit()
      }

      val file = memosFile(context)
      if (file.exists()) {
        val fileRaw = try {
          file.readText(Charsets.UTF_8)
        } catch (_: Exception) {
          "[]"
        }
        appendFrom(readJsonArraySafe(fileRaw))
        writeAtomically(file, "[]")
      }

      merged.toString()
    }
  }
}

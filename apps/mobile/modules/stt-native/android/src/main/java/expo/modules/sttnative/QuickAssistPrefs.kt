package expo.modules.sttnative

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.UUID

/**
 * 전원(측면) 버튼 길게 누르기 디지털 어시스턴트 설정과 오버레이 빠른 메모 대기열을 보관해요.
 * 앱이 꺼진 상태에서도 홈 화면 오버레이에서 쓴 메모를 잃지 않고 기기 저장소에 안전하게 쌓아 두었다가
 * 앱이 열리거나 포그라운드로 돌아올 때 notes_notes로 자동 동기화해요.
 */
object QuickAssistPrefs {
  const val ACTION_OVERLAY = "overlay"
  const val ACTION_RECORD = "record"
  const val ACTION_MEMO = "memo"

  private const val PREF_NAME = "noteapp_quick_assist"
  private const val KEY_ASSIST_ACTION = "assist_action"
  private const val KEY_PENDING_MEMOS = "pending_quick_memos"
  private const val MAX_PENDING_MEMOS = 50

  private val VALID_ACTIONS = setOf(ACTION_OVERLAY, ACTION_RECORD, ACTION_MEMO)

  /** 앱 JS 런타임이 살아 있을 때 오버레이에서 새 메모가 저장되면 즉시 알려 줘요. */
  @Volatile
  var onQuickMemoEnqueued: ((id: String, text: String, createdAt: String) -> Unit)? = null

  private fun prefs(context: Context) =
    context.applicationContext.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE)

  fun normalizeAction(raw: String?): String =
    if (raw != null && raw in VALID_ACTIONS) raw else ACTION_OVERLAY

  fun getAssistAction(context: Context): String =
    normalizeAction(prefs(context).getString(KEY_ASSIST_ACTION, ACTION_OVERLAY))

  fun setAssistAction(context: Context, action: String): Boolean {
    val normalized = normalizeAction(action)
    return try {
      prefs(context).edit().putString(KEY_ASSIST_ACTION, normalized).apply()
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

  /**
   * 오버레이에서 입력한 빠른 메모를 대기열에 동기 기록해요.
   * 프로세스가 바로 종료되어도 유실되지 않도록 commit()을 사용해요.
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

    val existing = try {
      JSONArray(prefs(context).getString(KEY_PENDING_MEMOS, "[]") ?: "[]")
    } catch (_: Exception) {
      JSONArray()
    }
    existing.put(item)

    // 대기열이 과도하게 커지지 않도록 최신 MAX_PENDING_MEMOS건만 유지해요.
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

    prefs(context).edit().putString(KEY_PENDING_MEMOS, bounded.toString()).commit()
    onQuickMemoEnqueued?.invoke(id, trimmed, createdAt)
    return item
  }

  /** 대기 중인 빠른 메모 JSON 배열을 반환하고 대기열을 비워요(중복 저장 방지). */
  @Synchronized
  fun drainPendingQuickMemos(context: Context): String {
    val shared = prefs(context)
    val raw = shared.getString(KEY_PENDING_MEMOS, "[]") ?: "[]"
    shared.edit().putString(KEY_PENDING_MEMOS, "[]").commit()
    return try {
      JSONArray(raw).toString()
    } catch (_: Exception) {
      "[]"
    }
  }
}

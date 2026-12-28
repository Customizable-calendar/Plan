package expo.modules.sttnative

import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.TextView
import kotlin.math.abs

/**
 * 받아쓰기(B): 녹음 중 다른 앱 위에 띄우는 작은 플로팅 아이콘/컨트롤러(SYSTEM_ALERT_WINDOW).
 * - 평소엔 상태 점(녹음 빨강 / 일시정지 주황)과 경과 시간 알약만 작게 떠 있어요.
 * - 끌어서 원하는 위치로 옮길 수 있고, 한 번 누르면 멈춤/이어서·끝내기·취소·열기 버튼이 펼쳐져요.
 * - "다른 앱 위에 표시" 권한이 없으면 아무것도 띄우지 않고 알림창 버튼으로만 동작해요.
 */
object RecordingOverlay {
  private val main = Handler(Looper.getMainLooper())
  private var wm: WindowManager? = null
  private var root: LinearLayout? = null
  private var dotView: View? = null
  private var labelView: TextView? = null
  private var pauseBtn: TextView? = null
  private var expanded = false
  private var currentMode = SttRecordingService.MODE_RECORDING

  fun canDraw(context: Context): Boolean =
    Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(context)

  fun requestPermission(context: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return
    val intent = Intent(
      Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
      Uri.parse("package:${context.packageName}"),
    ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    try {
      context.startActivity(intent)
    } catch (_: Exception) {
      // 권한 화면을 열 수 없으면 조용히 무시해요.
    }
  }

  fun showOrUpdate(context: Context, title: String, text: String, mode: String) {
    val app = context.applicationContext
    main.post {
      if (!canDraw(app) || mode == SttRecordingService.MODE_BUSY) {
        hideOnMain()
        return@post
      }
      currentMode = mode
      if (root == null) {
        createOnMain(app)
      }
      updateContentOnMain(title, text, mode)
    }
  }

  fun hide() {
    main.post { hideOnMain() }
  }

  private fun dp(context: Context, value: Float): Int =
    TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value, context.resources.displayMetrics)
      .toInt()

  private fun rounded(color: Int, radiusPx: Float, strokeColor: Int? = null, strokeWidth: Int = 0) =
    GradientDrawable().apply {
      setColor(color)
      cornerRadius = radiusPx
      if (strokeColor != null && strokeWidth > 0) setStroke(strokeWidth, strokeColor)
    }

  private fun compactLabel(title: String, text: String, mode: String): String {
    val timer = Regex("\\b\\d+:\\d{2}(?::\\d{2})?\\b").find(title)?.value
      ?: Regex("\\b\\d+:\\d{2}(?::\\d{2})?\\b").find(text)?.value
    if (mode == SttRecordingService.MODE_PAUSED) {
      return if (timer != null) "멈춤 $timer" else "멈춤"
    }
    return timer ?: "녹음 중"
  }

  private fun createOnMain(context: Context) {
    val manager = context.getSystemService(Context.WINDOW_SERVICE) as? WindowManager ?: return
    val layoutType =
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
      else @Suppress("DEPRECATION") WindowManager.LayoutParams.TYPE_PHONE

    val lp = WindowManager.LayoutParams(
      WindowManager.LayoutParams.WRAP_CONTENT,
      WindowManager.LayoutParams.WRAP_CONTENT,
      layoutType,
      WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
      PixelFormat.TRANSLUCENT,
    ).apply {
      gravity = Gravity.TOP or Gravity.END
      x = dp(context, 16f)
      y = dp(context, 120f)
    }

    val container = LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.END
    }

    val pill = LinearLayout(context).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      background = rounded(
        Color.parseColor("#E61C1C24"),
        dp(context, 22f).toFloat(),
        Color.parseColor("#44FFFFFF"),
        dp(context, 1f),
      )
      setPadding(dp(context, 12f), dp(context, 9f), dp(context, 14f), dp(context, 9f))
      elevation = dp(context, 6f).toFloat()
    }

    val dotSize = dp(context, 10f)
    val dot = View(context).apply {
      layoutParams = LinearLayout.LayoutParams(dotSize, dotSize).apply {
        marginEnd = dp(context, 8f)
      }
      background = rounded(Color.parseColor("#EF4444"), dotSize / 2f)
    }

    val label = TextView(context).apply {
      setTextColor(Color.WHITE)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
      typeface = Typeface.DEFAULT_BOLD
      text = "녹음 중"
    }

    pill.addView(dot)
    pill.addView(label)

    // 알약을 눌렀을 때 펼쳐지는 작은 제어 버튼 줄
    val actions = LinearLayout(context).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      visibility = View.GONE
      background = rounded(
        Color.parseColor("#F01C1C24"),
        dp(context, 16f).toFloat(),
        Color.parseColor("#33FFFFFF"),
        dp(context, 1f),
      )
      setPadding(dp(context, 6f), dp(context, 6f), dp(context, 6f), dp(context, 6f))
      layoutParams = LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.WRAP_CONTENT,
        LinearLayout.LayoutParams.WRAP_CONTENT,
      ).apply {
        topMargin = dp(context, 6f)
      }
      elevation = dp(context, 6f).toFloat()
    }

    fun makeActionButton(textLabel: String, bgHex: String, onTap: () -> Unit): TextView =
      TextView(context).apply {
        text = textLabel
        setTextColor(Color.WHITE)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
        typeface = Typeface.DEFAULT_BOLD
        background = rounded(Color.parseColor(bgHex), dp(context, 12f).toFloat())
        setPadding(dp(context, 10f), dp(context, 6f), dp(context, 10f), dp(context, 6f))
        layoutParams = LinearLayout.LayoutParams(
          LinearLayout.LayoutParams.WRAP_CONTENT,
          LinearLayout.LayoutParams.WRAP_CONTENT,
        ).apply {
          marginStart = dp(context, 4f)
          marginEnd = dp(context, 4f)
        }
        setOnClickListener {
          expanded = false
          actions.visibility = View.GONE
          onTap()
        }
      }

    val pauseAction = makeActionButton("멈춤", "#374151") {
      val next =
        if (currentMode == SttRecordingService.MODE_PAUSED) "resume" else "pause"
      SttRecordingService.onAction?.invoke(next)
    }
    val finishAction = makeActionButton("끝내기", "#2563EB") {
      SttRecordingService.onAction?.invoke("finish")
      openApp(context)
    }
    val cancelAction = makeActionButton("취소", "#DC2626") {
      SttRecordingService.onAction?.invoke("cancel")
    }
    val openAction = makeActionButton("열기", "#374151") {
      openApp(context)
    }

    actions.addView(pauseAction)
    actions.addView(finishAction)
    actions.addView(cancelAction)
    actions.addView(openAction)

    // 끌기(이동)와 짧은 터치(버튼 펼치기)를 구분해요.
    val touchSlop = ViewConfiguration.get(context).scaledTouchSlop
    var startX = 0
    var startY = 0
    var downRawX = 0f
    var downRawY = 0f
    var dragged = false

    pill.setOnTouchListener { _, event ->
      when (event.action) {
        MotionEvent.ACTION_DOWN -> {
          startX = lp.x
          startY = lp.y
          downRawX = event.rawX
          downRawY = event.rawY
          dragged = false
          true
        }
        MotionEvent.ACTION_MOVE -> {
          val dx = (downRawX - event.rawX).toInt()
          val dy = (event.rawY - downRawY).toInt()
          if (abs(dx) > touchSlop || abs(dy) > touchSlop) dragged = true
          if (dragged) {
            lp.x = (startX + dx).coerceAtLeast(0)
            lp.y = (startY + dy).coerceAtLeast(0)
            try {
              manager.updateViewLayout(container, lp)
            } catch (_: Exception) {
            }
          }
          true
        }
        MotionEvent.ACTION_UP -> {
          if (!dragged) {
            expanded = !expanded
            actions.visibility = if (expanded) View.VISIBLE else View.GONE
          }
          true
        }
        else -> false
      }
    }

    container.addView(pill)
    container.addView(actions)

    try {
      manager.addView(container, lp)
      wm = manager
      root = container
      dotView = dot
      labelView = label
      pauseBtn = pauseAction
      expanded = false
    } catch (_: Exception) {
      // 권한이 중간에 회수됐거나 OEM이 막은 경우 조용히 넘어가요.
    }
  }

  private fun updateContentOnMain(title: String, text: String, mode: String) {
    val dot = dotView ?: return
    val dotColor =
      if (mode == SttRecordingService.MODE_PAUSED) Color.parseColor("#F59E0B")
      else Color.parseColor("#EF4444")
    val size = dot.layoutParams?.width?.toFloat() ?: 24f
    dot.background = rounded(dotColor, size / 2f)
    labelView?.text = compactLabel(title, text, mode)
    pauseBtn?.text = if (mode == SttRecordingService.MODE_PAUSED) "이어서" else "멈춤"
  }

  private fun hideOnMain() {
    val view = root ?: return
    try {
      wm?.removeView(view)
    } catch (_: Exception) {
    }
    root = null
    dotView = null
    labelView = null
    pauseBtn = null
    expanded = false
  }

  private fun openApp(context: Context) {
    val intent = Intent(Intent.ACTION_VIEW, Uri.parse("noteapp://stt"))
      .setPackage(context.packageName)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    try {
      context.startActivity(intent)
    } catch (_: Exception) {
      context.packageManager.getLaunchIntentForPackage(context.packageName)?.let {
        it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        context.startActivity(it)
      }
    }
  }
}

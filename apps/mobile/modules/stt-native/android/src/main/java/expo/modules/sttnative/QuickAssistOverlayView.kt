package expo.modules.sttnative

import android.content.Context
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.text.InputType
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.WindowInsets
import android.view.animation.DecelerateInterpolator
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast

/**
 * 전원(측면) 버튼 길게 누르기 시 홈 화면이나 다른 앱 위에 뜨는 빠른 기록 오버레이 시트예요.
 * VoiceInteractionSession(기본 디지털 어시스턴트)과 QuickMemoAssistActivity(ACTION_ASSIST / 미리보기)
 * 둘 다 이 뷰를 공유해 어디서 실행해도 똑같은 오버레이 경험을 제공해요.
 */
class QuickAssistOverlayView(
  context: Context,
  private val onOpenLink: (uri: String) -> Unit,
  private val onDismiss: () -> Unit,
) : FrameLayout(context) {

  private val sheetCard: LinearLayout
  private val memoInput: EditText
  private val baseBottomMarginPx: Int

  init {
    val isDark =
      (context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
        Configuration.UI_MODE_NIGHT_YES

    // @noteapp/ui 디자인 시스템 팔레트(라이트/다크)와 동일한 색 토큰을 써요.
    val cardBg = Color.parseColor(if (isDark) "#1B2328" else "#FFFFFF")
    val fgColor = Color.parseColor(if (isDark) "#E8EDF0" else "#15191D")
    val mutedBg = Color.parseColor(if (isDark) "#222C32" else "#F3F5F6")
    val mutedFg = Color.parseColor(if (isDark) "#9AA7B0" else "#5B6670")
    val borderColor = Color.parseColor(if (isDark) "#2A343A" else "#E3E7EA")
    val primaryBg = Color.parseColor(if (isDark) "#9482DA" else "#6247C9")
    val primaryFg = Color.parseColor(if (isDark) "#15191D" else "#FFFFFF")
    val primarySoftBg = Color.parseColor(if (isDark) "#2C2C42" else "#EEEBF9")
    val primarySoftFg = Color.parseColor(if (isDark) "#CFC7EE" else "#563EB1")

    layoutParams = LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT)
    setBackgroundColor(Color.parseColor("#55000000"))
    isClickable = true
    setOnClickListener {
      hideKeyboard()
      onDismiss()
    }

    // 사방이 둥근 플로팅 카드 형태로 홈 화면·다른 앱 위에 떠 있는 느낌을 명확히 줘요.
    val cardRadius = dp(24f).toFloat()
    val sideMargin = dp(12f)
    baseBottomMarginPx = dp(12f)
    val sheet = LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      background = rounded(cardBg, cardRadius, borderColor, dp(1f))
      setPadding(dp(20f), dp(12f), dp(20f), dp(18f))
      elevation = dp(18f).toFloat()
      isClickable = true
      layoutParams = LayoutParams(
        LayoutParams.MATCH_PARENT,
        LayoutParams.WRAP_CONTENT,
        Gravity.BOTTOM,
      ).apply {
        leftMargin = sideMargin
        rightMargin = sideMargin
        bottomMargin = baseBottomMarginPx
      }
    }

    // 상단 핸들 막대
    val handle = View(context).apply {
      background = rounded(borderColor, dp(2f).toFloat())
      layoutParams = LinearLayout.LayoutParams(dp(40f), dp(4f)).apply {
        gravity = Gravity.CENTER_HORIZONTAL
        bottomMargin = dp(14f)
      }
    }
    sheet.addView(handle)

    // 헤더 행: 제목 + 닫기
    val header = LinearLayout(context).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      layoutParams = LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.MATCH_PARENT,
        LinearLayout.LayoutParams.WRAP_CONTENT,
      )
    }

    val titleCol = LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
    }
    titleCol.addView(
      TextView(context).apply {
        text = "noteApp 빠른 기록"
        setTextColor(fgColor)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 17f)
        typeface = Typeface.DEFAULT_BOLD
      },
    )
    titleCol.addView(
      TextView(context).apply {
        text = "화면 위에 바로 메모를 남기거나 녹음을 시작해요"
        setTextColor(mutedFg)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
        layoutParams = LinearLayout.LayoutParams(
          LinearLayout.LayoutParams.WRAP_CONTENT,
          LinearLayout.LayoutParams.WRAP_CONTENT,
        ).apply {
          topMargin = dp(2f)
        }
      },
    )

    val closeBtn = TextView(context).apply {
      text = "닫기"
      setTextColor(mutedFg)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
      typeface = Typeface.DEFAULT_BOLD
      gravity = Gravity.CENTER
      background = rounded(mutedBg, dp(16f).toFloat())
      setPadding(dp(14f), dp(8f), dp(14f), dp(8f))
      setOnClickListener {
        hideKeyboard()
        onDismiss()
      }
    }

    header.addView(titleCol)
    header.addView(closeBtn)
    sheet.addView(header)

    // 빠른 메모 인라인 입력 상자 (앱을 떠나지 않고 바로 저장)
    val memoBox = LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      background = rounded(mutedBg, dp(14f).toFloat(), borderColor, dp(1f))
      setPadding(dp(14f), dp(10f), dp(14f), dp(10f))
      layoutParams = LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.MATCH_PARENT,
        LinearLayout.LayoutParams.WRAP_CONTENT,
      ).apply {
        topMargin = dp(14f)
      }
    }

    val input = EditText(context).apply {
      hint = "생각나는 대로 빠르게 적어 보세요"
      setHintTextColor(mutedFg)
      setTextColor(fgColor)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
      background = null
      minLines = 2
      maxLines = 4
      gravity = Gravity.TOP or Gravity.START
      inputType =
        InputType.TYPE_CLASS_TEXT or
          InputType.TYPE_TEXT_FLAG_MULTI_LINE or
          InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
      imeOptions = EditorInfo.IME_ACTION_DONE
      layoutParams = LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.MATCH_PARENT,
        LinearLayout.LayoutParams.WRAP_CONTENT,
      )
    }
    memoBox.addView(input)

    val memoFooter = LinearLayout(context).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL or Gravity.END
      layoutParams = LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.MATCH_PARENT,
        LinearLayout.LayoutParams.WRAP_CONTENT,
      ).apply {
        topMargin = dp(8f)
      }
    }

    val memoHint = TextView(context).apply {
      text = "저장하면 노트앱 메모에 자동 반영돼요"
      setTextColor(mutedFg)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
      layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
    }

    val saveBtn = TextView(context).apply {
      text = "바로 저장"
      setTextColor(primaryFg)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
      typeface = Typeface.DEFAULT_BOLD
      gravity = Gravity.CENTER
      background = rounded(primaryBg, dp(18f).toFloat())
      setPadding(dp(16f), dp(9f), dp(16f), dp(9f))
      setOnClickListener {
        val raw = input.text?.toString()?.trim().orEmpty()
        if (raw.isEmpty()) {
          input.requestFocus()
          showKeyboard(input)
          return@setOnClickListener
        }
        QuickAssistPrefs.enqueueQuickMemo(context, raw)
        input.setText("")
        hideKeyboard()
        Toast.makeText(context, "빠른 메모를 저장했어요", Toast.LENGTH_SHORT).show()
        onDismiss()
      }
    }

    memoFooter.addView(memoHint)
    memoFooter.addView(saveBtn)
    memoBox.addView(memoFooter)
    sheet.addView(memoBox)

    // 빠른 실행 버튼 줄: 바로 녹음 / 막쓰기 열기 / 검색
    val actionRow = LinearLayout(context).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      layoutParams = LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.MATCH_PARENT,
        LinearLayout.LayoutParams.WRAP_CONTENT,
      ).apply {
        topMargin = dp(12f)
      }
    }

    fun makeActionChip(
      label: String,
      bg: Int,
      fg: Int,
      weight: Float,
      marginEndDp: Float = 0f,
      onClick: () -> Unit,
    ): TextView =
      TextView(context).apply {
        text = label
        setTextColor(fg)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
        typeface = Typeface.DEFAULT_BOLD
        gravity = Gravity.CENTER
        background = rounded(bg, dp(14f).toFloat())
        minimumHeight = dp(48f)
        setPadding(dp(12f), dp(12f), dp(12f), dp(12f))
        layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, weight).apply {
          if (marginEndDp > 0f) marginEnd = dp(marginEndDp)
        }
        setOnClickListener { onClick() }
      }

    val recordBtn = makeActionChip("바로 녹음", primaryBg, primaryFg, 1.25f, 8f) {
      val draft = input.text?.toString()?.trim().orEmpty()
      if (draft.isNotEmpty()) {
        QuickAssistPrefs.enqueueQuickMemo(context, draft)
        input.setText("")
      }
      hideKeyboard()
      onOpenLink("noteapp://stt?start=1")
    }

    val openMemoBtn = makeActionChip("막쓰기 열기", primarySoftBg, primarySoftFg, 1.15f, 8f) {
      val draft = input.text?.toString()?.trim().orEmpty()
      if (draft.isNotEmpty()) {
        QuickAssistPrefs.enqueueQuickMemo(context, draft)
        input.setText("")
      }
      hideKeyboard()
      onOpenLink("noteapp://cards?focus=memo")
    }

    val searchBtn = makeActionChip("검색", mutedBg, fgColor, 0.72f, 0f) {
      hideKeyboard()
      onOpenLink("noteapp://search")
    }

    actionRow.addView(recordBtn)
    actionRow.addView(openMemoBtn)
    actionRow.addView(searchBtn)
    sheet.addView(actionRow)

    addView(sheet)
    sheetCard = sheet
    memoInput = input

    // 소프트 키보드(IME)와 하단 제스처 바 높이에 맞춰 플로팅 카드를 위로 밀어 올려요.
    setOnApplyWindowInsetsListener { _, insets ->
      val bottomInset =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
          insets.getInsets(WindowInsets.Type.ime() or WindowInsets.Type.navigationBars()).bottom
        } else {
          @Suppress("DEPRECATION")
          insets.systemWindowInsetBottom
        }
      val lp = sheetCard.layoutParams as? LayoutParams
      if (lp != null) {
        lp.bottomMargin = baseBottomMarginPx + bottomInset
        sheetCard.layoutParams = lp
      }
      insets
    }
  }

  fun resetAndAnimateIn() {
    memoInput.setText("")
    requestApplyInsets()
    // 첫 프레임부터 즉시 보이도록 alpha 0.92에서 짧고 경쾌하게(110ms) 올라와요.
    sheetCard.animate().cancel()
    sheetCard.translationY = dp(20f).toFloat()
    sheetCard.alpha = 0.92f
    sheetCard.animate()
      .translationY(0f)
      .alpha(1f)
      .setDuration(110L)
      .setInterpolator(DecelerateInterpolator())
      .withLayer()
      .start()
  }

  fun hideKeyboard() {
    val imm = context.getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
    imm?.hideSoftInputFromWindow(memoInput.windowToken, 0)
  }

  private fun showKeyboard(view: View) {
    val imm = context.getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
    imm?.showSoftInput(view, InputMethodManager.SHOW_IMPLICIT)
  }

  private fun dp(value: Float): Int =
    TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value, resources.displayMetrics).toInt()

  private fun rounded(
    color: Int,
    radiusPx: Float,
    strokeColor: Int? = null,
    strokeWidth: Int = 0,
  ) = GradientDrawable().apply {
    setColor(color)
    cornerRadius = radiusPx
    if (strokeColor != null && strokeWidth > 0) setStroke(strokeWidth, strokeColor)
  }
}

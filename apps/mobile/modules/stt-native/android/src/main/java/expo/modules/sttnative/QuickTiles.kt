package expo.modules.sttnative

import android.annotation.SuppressLint
import android.app.PendingIntent
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import androidx.annotation.RequiresApi

/**
 * 받아쓰기(B): 빠른 설정 타일(알림창을 내리면 나오는 버튼). Android 7 이상.
 * 잠금화면이나 다른 앱 위에서도 알림창을 내려 막쓰기 플로팅 오버레이와 바로 녹음을 열어요.
 * 사용자가 알림창 편집(연필)에서 타일을 꺼내 놓아야 보여요.
 */
@RequiresApi(Build.VERSION_CODES.N)
abstract class LinkTile(private val link: String) : TileService() {
  override fun onStartListening() {
    qsTile?.apply {
      state = Tile.STATE_INACTIVE
      updateTile()
    }
  }

  override fun onClick() {
    if (isLocked) unlockAndRun { open() } else open()
  }

  protected open fun createLaunchIntent(): Intent =
    Intent(Intent.ACTION_VIEW, Uri.parse(link))
      .setPackage(packageName)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)

  @SuppressLint("StartActivityAndCollapseDeprecated")
  private fun open() {
    val intent = createLaunchIntent()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      // Android 14부터는 PendingIntent로만 열 수 있어요.
      val pending = PendingIntent.getActivity(
        this,
        intent.component?.className?.hashCode() ?: link.hashCode(),
        intent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
      startActivityAndCollapse(pending)
    } else {
      @Suppress("DEPRECATION")
      startActivityAndCollapse(intent)
    }
  }
}

/**
 * 막쓰기 타일: 기본 동작이 'overlay'면 본 앱을 전체 화면으로 열지 않고
 * 현재 화면 위에 플로팅 빠른 기록 오버레이 카드를 띄워요.
 */
@RequiresApi(Build.VERSION_CODES.N)
class QuickMemoTile : LinkTile("noteapp://cards?focus=memo") {
  override fun createLaunchIntent(): Intent {
    if (QuickAssistPrefs.getAssistAction(this) == QuickAssistPrefs.ACTION_OVERLAY) {
      return Intent(this, QuickMemoAssistActivity::class.java)
        .putExtra(QuickMemoAssistActivity.EXTRA_FORCE_OVERLAY, true)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_ANIMATION)
    }
    return super.createLaunchIntent()
  }
}

/** 받아쓰기: 열자마자 녹음을 시작해요. */
@RequiresApi(Build.VERSION_CODES.N)
class QuickRecordTile : LinkTile("noteapp://stt?start=1")

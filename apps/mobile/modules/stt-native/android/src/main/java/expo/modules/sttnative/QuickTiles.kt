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
 * Android는 전원(잠금) 버튼 길게 누르기를 앱에 주지 않아서, 잠금화면에서도 내려서 누를 수 있는
 * 타일로 막쓰기와 받아쓰기를 바로 열어요. 잠겨 있으면 잠금을 풀고 열어요.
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

  @SuppressLint("StartActivityAndCollapseDeprecated")
  private fun open() {
    val intent = Intent(Intent.ACTION_VIEW, Uri.parse(link))
      .setPackage(packageName)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      // Android 14부터는 PendingIntent로만 열 수 있어요.
      val pending = PendingIntent.getActivity(
        this,
        link.hashCode(),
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

/** 막쓰기: 카드 탭 맨 위 메모 칸에 키보드를 띄워요(앱 아이콘 바로가기 "메모 쓰기"와 같은 링크). */
@RequiresApi(Build.VERSION_CODES.N)
class QuickMemoTile : LinkTile("noteapp://cards?focus=memo")

/** 받아쓰기: 열자마자 녹음을 시작해요. */
@RequiresApi(Build.VERSION_CODES.N)
class QuickRecordTile : LinkTile("noteapp://stt?start=1")

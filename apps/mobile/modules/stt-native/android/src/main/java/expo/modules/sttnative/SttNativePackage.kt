package expo.modules.sttnative

import android.content.Context
import expo.modules.core.interfaces.Package
import expo.modules.core.interfaces.ReactActivityLifecycleListener

/** 앱 화면 생명주기에 EarlyCaptureListener를 붙여요(Expo 자동 연결). */
class SttNativePackage : Package {
  override fun createReactActivityLifecycleListeners(
    activityContext: Context?,
  ): List<ReactActivityLifecycleListener> = listOf(EarlyCaptureListener())
}

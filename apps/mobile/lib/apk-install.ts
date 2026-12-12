import { File, Paths } from 'expo-file-system';
import { getContentUriAsync } from 'expo-file-system/legacy';
import { startActivityAsync } from 'expo-intent-launcher';
import { Linking, Platform } from 'react-native';

// 새 stage APK를 앱 안에서 받아서 바로 설치 화면을 열어요(Android). (담당: B)
// 브라우저로 넘기면 다운로드 폴더에서 파일을 찾아 눌러야 해서, 앱이 직접 받고 설치 화면까지 띄워요.
// 처음 한 번은 Android가 "이 앱에서 설치 허용"을 물어봐요. 실패하면 예전처럼 브라우저로 열어요.

const APK_MIME = 'application/vnd.android.package-archive';
const FLAG_GRANT_READ_URI_PERMISSION = 1;

/** APK를 받아 설치 화면을 열어요. onProgress는 0~1. 설치 화면을 못 열면 브라우저로 열어요. */
export async function downloadAndInstallApk(
  url: string,
  onProgress?: (ratio: number) => void,
): Promise<'installer' | 'browser'> {
  if (Platform.OS !== 'android') {
    await Linking.openURL(url);
    return 'browser';
  }
  try {
    const target = new File(Paths.cache, 'noteapp-stage.apk');
    if (target.exists) target.delete();
    const file = await File.downloadFileAsync(url, target, {
      idempotent: true,
      onProgress: ({ bytesWritten, totalBytes }) => {
        if (totalBytes > 0) onProgress?.(Math.min(1, bytesWritten / totalBytes));
      },
    });
    onProgress?.(1);
    const contentUri = await getContentUriAsync(file.uri);
    await startActivityAsync('android.intent.action.VIEW', {
      data: contentUri,
      type: APK_MIME,
      flags: FLAG_GRANT_READ_URI_PERMISSION,
    });
    return 'installer';
  } catch (e) {
    console.warn('[apk] 앱 안에서 설치 화면을 열지 못해 브라우저로 열어요.', e);
    await Linking.openURL(url);
    return 'browser';
  }
}

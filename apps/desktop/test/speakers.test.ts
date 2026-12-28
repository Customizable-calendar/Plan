import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { speakerModelPaths, unpackedPath } from '../src/speakers.js';
import { DESKTOP_MODELS } from '../src/stt.js';

describe('desktop speakers', () => {
  it('패키지 앱의 asar 경로를 풀린 폴더 경로로 바꿔요', () => {
    const win = String.raw`C:\app\resources\app.asar\node_modules\sherpa-onnx-node\index.js`;
    expect(unpackedPath(win)).toBe(win.replace('app.asar', 'app.asar.unpacked'));
    expect(unpackedPath('/opt/app/resources/app.asar/node_modules/x.js')).toBe(
      '/opt/app/resources/app.asar.unpacked/node_modules/x.js',
    );
    expect(unpackedPath('/dev/node_modules/x.js')).toBe('/dev/node_modules/x.js');
  });

  it('모델 목록의 화자 구분 파일과 같은 곳을 봐요', () => {
    const spec = DESKTOP_MODELS.find((m) => m.id === 'speakers')!;
    const paths = speakerModelPaths('/data');
    expect(paths.segmentation).toBe(path.join('/data', 'stt', spec.dir, spec.files[0]!.name));
    expect(paths.embedding).toBe(path.join('/data', 'stt', spec.dir, spec.files[1]!.name));
  });
});

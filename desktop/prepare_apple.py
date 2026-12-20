"""Apply the pinned source adapter before packaging on an Apple Silicon runner."""
import json
from pathlib import Path
import sys
from runtime_payload import runtime_payload, PRODUCT

root = Path(sys.argv[1]).resolve()
if not (root / 'native-module/index.darwin-arm64.node').is_file():
    raise RuntimeError('Missing Apple Silicon native audio module')
files = runtime_payload(lambda name: (root / name).read_text(encoding='utf-8'))
package = json.loads(files['package.json'])
config = package['build']
config.update(appId='local.interview.studio', productName=PRODUCT)
config.pop('publish', None)
config['files'].insert(0, 'desktop')
config['extraResources'].extend([{'from': n, 'to': n} for n in ['studio-asr', 'studio-ocr']])
config['mac'] = dict(category='public.app-category.productivity', icon='assets/pika.icns',
                     identity=None, notarize=False, hardenedRuntime=False, target=['dir'],
                     extendInfo={
                         'NSMicrophoneUsageDescription': '仅在主动勾选麦克风后采集本人语音。',
                         'NSAudioCaptureUsageDescription': '读取电脑播放的声音用于实时转写。',
                         'NSScreenCaptureDescription': '使用系统音频采集或所选区域截图时需要此权限。',
                     })
files['package.json'] = json.dumps(package, ensure_ascii=False, indent=2).encode()
for name, data in files.items():
    dest = root / name
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(data)

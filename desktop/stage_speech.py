"""Fetch the pinned native runtime and bilingual streaming model for a clean build."""
from pathlib import Path
import hashlib
import io
import sys
import tarfile
import time
import urllib.request

MODEL = 'https://huggingface.co/csukuangfj/sherpa-onnx-streaming-zipformer-bilingual-zh-en-2023-02-20/resolve/98590b7ed6443e77b714204da2757d75e1a642f4/'
FILES = {
    'encoder-epoch-99-avg-1.int8.onnx': '8fa764187a261844f859d7143ebaa563af5d10adfece4c18a8f414c88cba2a9b',
    'decoder-epoch-99-avg-1.onnx': '2e3b5ec371f8899ee6acd829fd753ba45772df57a91bdf37cde3136354e7db7d',
    'joiner-epoch-99-avg-1.int8.onnx': '1ed689c5ed19dbaa725d9d191bb4822b5f4855a39e1ffd28cbc1f340d25b2ee0',
    'tokens.txt': 'a8e0e4ec53810e433789b54a5c0134a7eaa2ffca595a6334d54c00da858841d3',
}
PACKAGES = {
    'node': '0e843137db4beaf61519041dbb3e319055e1c5e6f89f89f47fe69f8f3a806c8a',
    'win-x64': 'c06fd841b2b3c62b2c4f31b47a5262c4924d30872c2f4b6ba415f8cc40e44cee',
    'darwin-arm64': 'a282cf279c5e437dc66646508952131da7f98c791bdd7c73f7031dcc406c1be0',
}


def verified(url, digest):
    for attempt in range(4):
        try:
            with urllib.request.urlopen(url, timeout=150) as response:
                data = response.read()
            if hashlib.sha256(data).hexdigest() == digest:
                return data
            raise RuntimeError('Checksum mismatch for ' + url.split('/')[-1])
        except (OSError, RuntimeError):
            if attempt == 3:
                raise
            time.sleep(4 * (attempt + 1))


def stage(root, platform):
    root.mkdir(parents=True, exist_ok=True)
    for name, digest in FILES.items():
        dest = root / name
        if not dest.exists() or hashlib.sha256(dest.read_bytes()).hexdigest() != digest:
            dest.write_bytes(verified(MODEL + name, digest))
    for suffix in ['node', platform]:
        package = 'sherpa-onnx-' + suffix
        url = f'https://registry.npmjs.org/{package}/-/{package}-2.0.4.tgz'
        with tarfile.open(fileobj=io.BytesIO(verified(url, PACKAGES[suffix]))) as archive:
            dest = root / 'node_modules' / package
            dest.mkdir(parents=True, exist_ok=True)
            for entry in archive:
                name = Path(entry.name).name
                if not entry.isfile() or entry.name != 'package/' + name or name in ('', '.', '..'):
                    raise ValueError('Unexpected package entry')
                (dest / name).write_bytes(archive.extractfile(entry).read())
    for name in ['LICENSE-ASR.txt', 'NOTICE-ASR.txt', 'LICENSE-ONNX.txt']:
        (root / name).write_bytes((Path(__file__).parent.parent / 'assets' / name).read_bytes())


if __name__ == '__main__':
    stage(Path(sys.argv[1]), sys.argv[2])

"""docker save로 꺼낸 폴더에서 글자를 찾는다. 레이어는 압축을 풀어 파일마다 본다."""
import pathlib
import sys
import tarfile

folder, needle = pathlib.Path(sys.argv[1]), sys.argv[2].encode()


def in_layer(path):
    with tarfile.open(path) as layer:
        for member in layer:
            if member.isfile() and needle in layer.extractfile(member).read():
                yield member.name


for blob in sorted(folder.glob('blobs/sha256/*')):
    if tarfile.is_tarfile(blob):
        for name in in_layer(blob):
            print(f'레이어 {blob.name[:8]} 안의 파일 {name}')
    elif needle in blob.read_bytes():
        print(f'이미지 설정 파일 {blob.name[:8]}')

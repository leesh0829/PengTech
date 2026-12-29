<p align="center">
  <img src="assets/branding/app-icon-v1/icon-256.png" alt="PengTech icon" width="128" height="128" />
</p>

# PengTech Floating Viewer

PengTech Reactive 링크를 투명한 항상-위 창으로 띄우는 Electron 앱입니다.

## 저장소와 배포

- 소스 저장소: [leesh0829/PengTech](https://github.com/leesh0829/PengTech) (공개)
- 설치 파일: [PengTech Windows 배포](https://github.com/leesh0829/PengTech/releases)
- 소스 변경 시 GitHub Actions의 실제 Windows 환경에서 테스트·빌드하고 설치 파일과 업데이트 정보를 검증합니다. 소스와 설치 파일·업데이트 정보는 이 저장소 하나에서 관리합니다.

1.0.2부터 자동 업데이트도 이 저장소의 Releases를 사용합니다. 기존 1.0.1 설치 앱이 전환할 수 있도록 예전 배포 주소에는 마지막 호환 업데이트를 남겨 둡니다.

## 기능

- 기본 테스트 링크 내장: `https://reactive.fugi.tech/custom/i4t320jcxhuz`
- 투명 배경 창
- 항상 위 고정
- 기본 Click Through 켜짐
- `Ctrl+Shift+M` 메뉴 호출
- 트레이 아이콘 우클릭 메뉴
- 우클릭 메뉴에서 편집 모드 활성화
- 편집 모드에서 드래그 이동 / 모서리와 가장자리로 크기 조절
- 마지막 링크와 창 위치/크기 자동 저장

## 실행

이 앱은 Discord Desktop RPC(`127.0.0.1:6463~6472`)에 직접 연결해야 하므로 실제 사용은 **Windows에서 실행**해야 합니다.

```bash
npm install
npm start
```

## 빌드

Windows에서 아래 명령으로 설치형과 포터블 `.exe`를 같이 만들 수 있습니다.

```bash
npm install
npm run build:win
```

빌드 결과물은 `dist/` 폴더에 생성됩니다.

## 조작

- `Ctrl+Shift+M`: 현재 마우스 위치에서 제어 메뉴 열기
- 트레이 아이콘 우클릭: 동일한 제어 메뉴 열기
- `크기/위치 조정 활성화`: 편집 모드 켜기
- 편집 모드 상단 바 드래그: 창 이동
- 편집 모드 가장자리/모서리 드래그: 창 크기 조절
- `Click Through`: 창 마우스 입력을 아래 프로그램으로 통과
- `링크 변경...`: 다른 커스텀 링크 입력
- `현재 화면 설정/이미지 내보내기...`: 현재 링크/페이지의 설정 JSON, 이미지 파일, 스크린샷 내보내기
- `백업 불러오기/적용...`: `export.json`을 읽어 백업 미리보기 후 Reactive 소스 편집 페이지에 폼 설정 적용
- `권한/로그인 창 열기`: 앱 안에서 Reactive 대시보드 열기
- 하단 경고 카드: Discord RPC 연결 문제 또는 WSL 실행 상태 안내

## 백업 적용 범위

- 현재 버전은 `export.json`에서 읽은 소스 편집 폼 설정을 Reactive 대시보드의 `/sources/...` 페이지에 자동 적용합니다.
- `Include` 목록의 멤버/이미지 자체를 새로 업로드해서 재생성하는 기능은 아직 없습니다.
- 적용 전 백업 미리보기 창에서 설정과 포함 멤버 요약을 확인할 수 있습니다.

## 클릭 스루 제한

- Electron의 `setIgnoreMouseEvents()`는 창의 마우스 입력 전체를 무시하므로, 클릭 스루가 켜진 상태에서는 우클릭으로 메뉴를 직접 열 수 없습니다.
- 이 상태에서는 `Ctrl+Shift+M` 또는 트레이 아이콘 우클릭으로 동일한 메뉴를 열도록 구현했습니다.

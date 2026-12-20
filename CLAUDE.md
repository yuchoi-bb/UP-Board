# 작업 규칙 (Claude용)

개인용 포털 웹서비스. 설계는 `docs/DESIGN.md`, 배포 절차는 `README.md`.

## 진행 방식

- 구현·배포 전에 먼저 논의한다. 애매한 선택지는 만들기 전에 물어본다.
- 혼자 쓰는 서비스다. 공유 기능을 넣지 않는다.
- 실제 개인정보(예약 번호, 여권 정보 등)를 커밋하지 않는다.

## 검증

푸시 전에 반드시 돌린다:

```sh
npm --prefix functions run build
npm --prefix web run build:emulator
npm run emulators      # 다른 터미널에 띄워 둔다
npm run test:e2e
```

클라우드 세션에서는 에뮬레이터를 프록시 변수 없이 띄워야 한다. 그러지 않으면 Hosting 에뮬레이터가
로컬 Functions로 가는 요청까지 프록시로 보내서 `/api`가 전부 403이 된다:

```sh
env -u HTTPS_PROXY -u https_proxy -u GLOBAL_AGENT_HTTPS_PROXY npx firebase emulators:start --project demo-upboard
```

화면을 바꿨으면 `SHOTS_DIR=<폴더> npm run test:e2e`로 스크린샷을 찍어 직접 본다.

## 건드리면 안 되는 것

- 패스키는 도메인(rpID)에 묶인다. `RP_ID`나 호스팅 도메인을 바꾸면 등록된 지문이 전부 무효가 된다.
- Firebase 프로젝트 `up-wishlist`를 Supplies 앱과 같이 쓴다. UP-Board 몫은 Hosting 사이트 `up-board1216`,
  Firestore 데이터베이스 `up-board`, Functions 코드베이스 `up-board`로 분리돼 있다.
  `firebase.json`에 기본 데이터베이스를 넣거나 배포 범위(`npm run deploy`의 `--only`)를 넓히면
  Supplies의 규칙·데이터를 덮어쓸 수 있다.
- 로그인 사용자는 Supplies의 구글 계정(`OWNER_UID`)과 같다. UP-Board 접근 권한은 UID가 아니라
  `upboard` 클레임으로 판단한다. 규칙과 API 양쪽에서 이 클레임을 확인해야 한다.
- 실제 `OWNER_UID`는 `functions/.env.up-wishlist`(로컬)와 GitHub 저장소 Secrets(자동 배포)에만 둔다(커밋하지 않음).
- 자동 배포 워크플로(`.github/workflows/deploy.yml`)의 배포 명령은 `npm run deploy`를 그대로 쓴다. 워크플로에서 범위를 따로 넓히지 않는다.
- `auth/*`, `authCredentials`, `authChallenges`는 클라이언트에 열지 않는다. 규칙에서 전부 막혀 있어야 한다.
- 토픽의 제목·내용·링크·그림을 바꾸는 코드는 반드시 `web/src/topics.ts`의 `saveTopic`을 거친다.
  직전 상태를 `versions`에 남긴다. 예외는 그림 자동 저장(`saveScene`) 하나로, 10분에 한 번만 남긴다.
  이름 변경·복원·AI 편집은 매번 남긴다.
- 토픽 내용은 Excalidraw 그림(`scene`, JSON 문자열)이다. Firestore는 배열 안 배열을 못 담으므로 문자열로 둔다.
  문서 한도 1MiB 때문에 사진은 `topics/{id}/files/{fileId}`에 따로, 900KB 이하로 줄여서 저장한다.
- 첫 화면은 `topics/home` 문서의 캔버스다. 목록·경로에는 나오지 않는다.
- 토픽 도형은 링크 `/t/{id}`가 달린 사각형이다. 도형을 지워도 토픽은 남는다(목록 화면에서 찾을 수 있다).
- 표 붙여넣기는 Excalidraw보다 먼저 가로챈다(`Board.tsx`). 엑셀은 표와 함께 그림도 클립보드에 넣어서,
  Excalidraw에 맡기면 표가 그림으로 붙는다.
- 토픽 삭제는 `deletedAt`만 찍는다. 문서를 실제로 지우는 건 휴지통의 "영구 삭제"뿐이다.
- Arc(Supplies) 할 일에 쓰는 코드는 `web/src/arc.ts`만 거친다. 필드 이름·모양을 Arc 앱과 똑같이 지킨다
  (`isDone`, `subItems[{title, done, endDate, linkedItemId}]`). 다르면 Arc가 그 값을 버린다.
  기본 데이터베이스 규칙은 이 저장소에 없다(`e2e/supplies.rules`는 테스트용 흉내).
- 구글 API 권한(캘린더)은 `googleAccessToken`의 별도 Firebase 인스턴스로만 받는다. 기본 `auth`에 구글 로그인을 하면
  `upboard` 클레임이 사라진다.
- Gemini API 키 같은 비밀값은 Functions secret으로만 둔다. 저장소와 브라우저 번들에 넣지 않는다.

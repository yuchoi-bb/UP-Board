# UP-Board

여행 계획과 직접 만든 웹앱 링크를 "토픽"으로 모아 두는 개인용 포털.
설계와 결정 사항은 [docs/DESIGN.md](docs/DESIGN.md)에 있다.

## 구조

| 경로 | 내용 |
| --- | --- |
| `web/` | 프론트엔드 (Vite + React + Excalidraw). 토픽 캔버스, 변경 이력, 로그인 화면 |
| `functions/` | 백엔드 (Firebase Functions). 패스키 검증, 복구 코드, 세션 관리 |
| `firestore.rules` | `up-board` 데이터베이스 규칙. 패스키로 로그인한 본인만 토픽을 읽고 쓴다 |
| `e2e/` | 에뮬레이터에서 전체 흐름을 확인하는 테스트 |

## 처음 배포하기

Firebase 프로젝트 `up-wishlist`를 Supplies 앱과 같이 쓴다. 어떻게 나눠 쓰는지는 [docs/DESIGN.md](docs/DESIGN.md) 참고.

Firebase 콘솔에서 한 번만 하면 되는 준비:

1. `up-wishlist`의 요금제가 **Blaze**인지 확인한다. (Functions 배포에 필요. 개인 사용량이면 요금은 거의 나오지 않는다.)
2. **Authentication → Users**에서 Supplies 앱에 로그인할 때 쓰는 구글 계정 행의 **사용자 UID**를 복사해 둔다.

웹 앱 "UP-Board1"의 설정값은 `web/src/firebase.ts`에 들어 있다. 웹 앱을 새로 만들면 그 값을 바꾼다.

그다음 터미널에서 저장소를 받고, **저장소 폴더 안에서** 나머지 명령을 실행한다:

```sh
git clone https://github.com/yuchoi-bb/UP-Board.git
cd UP-Board
npm install && npm --prefix functions install && npm --prefix web install
npx firebase login
npx firebase hosting:sites:create up-board1216      # 이미 만들었으면 건너뛴다
echo "OWNER_UID=<복사한 UID>" > functions/.env.up-wishlist
npx firebase functions:secrets:set SETUP_CODE       # 첫 패스키 등록 때 입력할 코드. 길게 정한다
npm run deploy
```

첫 배포 때 Firestore 데이터베이스 `up-board`가 서울(`asia-northeast3`)에 자동으로 만들어진다.
Supplies가 쓰는 기본 데이터베이스와 그 규칙은 건드리지 않는다.

배포가 끝나면 **폰에서** `https://up-board1216.web.app`을 열고, 설정 코드를 입력해 지문을 등록한다.
이때 보여주는 복구 코드 10개는 다시 볼 수 없으니 반드시 저장해 둔다.

### 로그인할 때 서버 오류가 나면

- `OWNER_UID에 해당하는 계정이 없습니다`: `functions/.env.up-wishlist`의 UID가 틀렸다. 고치고 다시 배포한다.
- `로그인 토큰을 만들지 못했습니다`: Functions가 로그인 토큰에 서명할 권한이 없는 것이다. Cloud Shell에서:

  ```sh
  gcloud services enable iamcredentials.googleapis.com --project up-wishlist
  gcloud iam service-accounts add-iam-policy-binding 860927554139-compute@developer.gserviceaccount.com \
    --project up-wishlist \
    --member=serviceAccount:860927554139-compute@developer.gserviceaccount.com \
    --role=roles/iam.serviceAccountTokenCreator
  ```

  권한이 반영되기까지 몇 분 걸릴 수 있다.
- 원인을 모르는 서버 오류: `npx firebase functions:log --only upboardApi`로 로그를 본다.
- 화면이 Firebase에 연결하지 못하면: Google Cloud 콘솔의 사용자 인증 정보에서 브라우저 API 키에
  HTTP 리퍼러 제한이 걸려 있는지 보고, 걸려 있으면 `up-board1216.web.app`을 추가한다.

### GitHub Actions 자동 배포

기본 브랜치에 합쳐지면 `.github/workflows/deploy.yml`이 빌드·에뮬레이터 E2E를 돌리고, 통과하면 `npm run deploy`와
같은 범위로 배포한다. GitHub 저장소의 **Actions → 배포 → Run workflow**로 직접 돌릴 수도 있다. 컴퓨터 없이 폰으로 준비할 수 있다.

GitHub는 키 파일 없이 Workload Identity로 구글 클라우드에 로그인한다. 한 번만 준비하면 된다:

1. 폰 브라우저로 Google Cloud 콘솔(`up-wishlist`)을 열고 오른쪽 위 **Cloud Shell**을 연다. 아래를 통째로 붙여넣는다.

   ```sh
   PROJECT=up-wishlist
   PROJECT_NUMBER=860927554139
   REPO=yuchoi-bb/UP-Board
   SA=upboard-deploy@$PROJECT.iam.gserviceaccount.com
   gcloud config set project $PROJECT
   gcloud services enable iamcredentials.googleapis.com sts.googleapis.com
   gcloud iam service-accounts create upboard-deploy --display-name="UP-Board GitHub 배포"
   for ROLE in firebase.admin cloudfunctions.admin run.admin iam.serviceAccountUser \
       artifactregistry.admin secretmanager.admin serviceusage.serviceUsageConsumer; do
     gcloud projects add-iam-policy-binding $PROJECT --member="serviceAccount:$SA" \
       --role="roles/$ROLE" --condition=None --quiet > /dev/null
   done
   gcloud iam workload-identity-pools create github --location=global --display-name="GitHub"
   gcloud iam workload-identity-pools providers create-oidc github --location=global \
     --workload-identity-pool=github --display-name="GitHub" \
     --issuer-uri="https://token.actions.githubusercontent.com" \
     --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository" \
     --attribute-condition="assertion.repository=='$REPO'"
   gcloud iam service-accounts add-iam-policy-binding $SA --role=roles/iam.workloadIdentityUser \
     --member="principalSet://iam.googleapis.com/projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/github/attribute.repository/$REPO"
   ```

   이 저장소(`yuchoi-bb/UP-Board`)의 워크플로만 서비스 계정 `upboard-deploy`로 로그인할 수 있다.
2. GitHub 저장소 → **Settings → Secrets and variables → Actions → New repository secret**에서
   이름 `OWNER_UID`, 값은 Supplies 구글 계정의 UID(`functions/.env.up-wishlist`와 같은 값)로 넣는다.

배포가 실패하면 Actions 화면의 "배포" 단계 로그에 빠진 권한이 나온다. 그 역할을 위 반복문 방식으로 더 준다.

### 일정표(구글 캘린더)와 준비물(Arc)을 처음 쓸 때

"일정표"는 브라우저에서 구글 캘린더를 직접 읽는다. 처음 한 번 콘솔에서:

1. Google Cloud 콘솔(`up-wishlist`) → **API 및 서비스 → 라이브러리**에서 **Google Calendar API**를 사용 설정한다.
2. **OAuth 동의 화면 → 데이터 액세스(범위)**에 `.../auth/calendar.readonly`를 추가한다.
   앱이 "테스트" 상태면 **테스트 사용자**에 Supplies 구글 계정이 있어야 한다. (Arc의 Google Tasks와 같은 방식)
3. Firebase 콘솔 → **Authentication → 설정 → 승인된 도메인**에 `up-board1216.web.app`이 있는지 확인한다.

"준비물"은 Supplies(Arc)의 기본 데이터베이스를 같은 계정으로 읽고 쓴다. 기본 데이터베이스 규칙이
`users/{uid}/...`를 그 계정에 열어 두고 있어야 한다(Arc가 이미 그렇게 쓰고 있다). 이 저장소는 그 규칙을 배포하지 않는다.

### 도메인을 바꿀 때

패스키는 도메인에 묶인다. 커스텀 도메인으로 옮기려면 `functions/.env.up-wishlist`에 `RP_ID=새도메인`을 넣고 다시 배포한 뒤,
복구 코드로 로그인해서 패스키를 새로 등록한다.

## 로컬에서 실행

```sh
npm --prefix web run build:emulator
echo "SETUP_CODE=test-setup-code" > functions/.secret.local
npm run emulators            # http://localhost:5000
```

화면을 고치면서 볼 때는 에뮬레이터를 띄운 채로 `npm --prefix web run dev` (http://localhost:5173).

## 테스트

에뮬레이터를 띄운 상태에서:

```sh
npm run test:e2e
```

가상 지문 인증기를 붙인 브라우저로 최초 설정, 캔버스 그리기·자동 저장, 표·링크·유튜브·사진 붙여넣기,
휠 확대, 보기 모드, 이력 복원, 휴지통, 지문 로그인,
복구 코드 로그인, 패스키 교체, Firestore 규칙까지 확인한다. Playwright가 설치되어 있어야 한다.

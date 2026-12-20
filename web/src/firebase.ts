import { initializeApp, type FirebaseApp, type FirebaseOptions } from 'firebase/app';
import {
  browserPopupRedirectResolver,
  connectAuthEmulator,
  getAdditionalUserInfo,
  getAuth,
  GoogleAuthProvider,
  inMemoryPersistence,
  initializeAuth,
  signInWithPopup,
  signOut,
  type Auth,
} from 'firebase/auth';
import {
  connectFirestoreEmulator,
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore,
} from 'firebase/firestore';

const useEmulators = import.meta.env.VITE_EMULATORS === '1';

// Firebase 프로젝트 "up-wishlist"의 웹 앱 "UP-Board1" 설정.
// 웹페이지에 공개로 들어가는 식별값이며, 데이터 보호는 Firestore 보안 규칙이 맡는다.
const PRODUCTION_CONFIG: FirebaseOptions = {
  apiKey: 'AIzaSyBugGi2xSyx-SeROwXNTjqyyCCJpDjNsAk',
  authDomain: 'up-wishlist.firebaseapp.com',
  projectId: 'up-wishlist',
  storageBucket: 'up-wishlist.firebasestorage.app',
  messagingSenderId: '860927554139',
  appId: '1:860927554139:web:9dfb920c34ac64f907457e',
};

const EMULATOR_CONFIG: FirebaseOptions = {
  apiKey: 'demo',
  projectId: 'demo-upboard',
  authDomain: 'demo-upboard.firebaseapp.com',
};

export let auth: Auth;
export let db: Firestore;
/** Supplies(Arc)가 쓰는 기본 데이터베이스. UP-Board는 같은 계정의 준비물을 여기서 읽고 체크한다. */
export let suppliesDb: Firestore;

export function initFirebase(): void {
  const app = initializeApp(useEmulators ? EMULATOR_CONFIG : PRODUCTION_CONFIG);
  auth = getAuth(app);
  // 로컬 캐시를 켜 두면 오프라인에서도 마지막으로 본 토픽을 읽을 수 있다.
  // up-wishlist 프로젝트를 Supplies와 같이 쓰므로 UP-Board 전용 데이터베이스를 쓴다.
  db = initializeFirestore(
    app,
    { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) },
    'up-board',
  );
  suppliesDb = getFirestore(app);
  if (useEmulators) {
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    connectFirestoreEmulator(db, '127.0.0.1', 8080);
    connectFirestoreEmulator(suppliesDb, '127.0.0.1', 8080);
  }
}

// ---------- 구글 API 권한 ----------

let googleApp: FirebaseApp | null = null;
let googleAuth: Auth | null = null;
const heldTokens = new Map<string, { token: string; expiresAt: number }>();

/**
 * 구글 API(캘린더 등)를 부를 접근 토큰. 구글 로그인 창으로 권한을 받는다.
 *
 * 로그인 창은 따로 띄운 Firebase 인스턴스에서 연다. UP-Board 세션에 구글 로그인을 덮어쓰면
 * 패스키 로그인에만 붙는 `upboard` 클레임이 사라져 토픽을 못 읽게 되기 때문이다.
 * 토큰은 메모리에만 두고 50분 동안 다시 쓴다.
 */
export async function googleAccessToken(scope: string, fresh = false): Promise<string> {
  if (useEmulators) return 'emulator-token';
  const held = heldTokens.get(scope);
  if (!fresh && held && held.expiresAt > Date.now()) return held.token;

  googleApp ??= initializeApp(PRODUCTION_CONFIG, 'google-api');
  googleAuth ??= initializeAuth(googleApp, {
    persistence: inMemoryPersistence,
    popupRedirectResolver: browserPopupRedirectResolver,
  });
  const provider = new GoogleAuthProvider();
  provider.addScope(scope);
  const email = auth.currentUser?.email;
  provider.setCustomParameters(email ? { login_hint: email } : { prompt: 'select_account' });

  const result = await signInWithPopup(googleAuth, provider).catch((error: { code?: string }) => {
    if (error.code === 'auth/popup-closed-by-user' || error.code === 'auth/cancelled-popup-request') {
      throw new Error('구글 로그인 창을 닫았습니다.');
    }
    if (error.code === 'auth/popup-blocked') throw new Error('브라우저가 구글 로그인 창을 막았습니다. 팝업을 허용해 주세요.');
    if (error.code === 'auth/unauthorized-domain') {
      throw new Error('이 주소가 Firebase 인증의 승인된 도메인에 없습니다. 콘솔에서 추가해 주세요.');
    }
    throw error;
  });
  const token = GoogleAuthProvider.credentialFromResult(result)?.accessToken;
  const sameAccount = result.user.uid === auth.currentUser?.uid;
  // 다른 구글 계정을 고르면 그 계정이 이 프로젝트의 새 사용자로 생긴다. 방금 생긴 것이면 지운다.
  if (!sameAccount && getAdditionalUserInfo(result)?.isNewUser) await result.user.delete().catch(() => {});
  await signOut(googleAuth);
  if (!sameAccount) throw new Error('Supplies에 로그인하는 구글 계정과 같은 계정을 골라 주세요.');
  if (!token) throw new Error('구글 권한을 받지 못했습니다.');
  heldTokens.set(scope, { token, expiresAt: Date.now() + 50 * 60 * 1000 });
  return token;
}

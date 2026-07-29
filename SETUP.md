# RNFirebaseApp 설정 가이드

## 1. Firebase 콘솔 설정

### Firebase 프로젝트 생성
1. [Firebase Console](https://console.firebase.google.com/) 접속
2. 새 프로젝트 생성
3. iOS 앱 등록 → 번들 ID: `com.rnfirebaseapp`
4. `GoogleService-Info.plist` 다운로드 → `ios/` 폴더에 추가

### Authentication 설정
1. Firebase Console → Authentication → Sign-in method
2. **Apple** 활성화
   - Apple Developer 콘솔에서 Service ID 설정 필요
3. **Twitter** 활성화
   - Twitter Developer Portal 앱의 Consumer Key / Secret 입력
   - Twitter 앱 설정에서 Callback URL: `twitterkit-{CONSUMER_KEY}://`

---

## 2. iOS Xcode 설정

### Sign in with Apple Capability 추가
1. Xcode에서 `RNFirebaseApp.xcworkspace` 열기
2. Project Navigator → RNFirebaseApp target 선택
3. `Signing & Capabilities` 탭 → `+ Capability`
4. **Sign in with Apple** 추가

### Twitter URL Scheme 추가 (Info.plist)
`ios/RNFirebaseApp/Info.plist`에 추가:
```xml
<key>CFBundleURLTypes</key>
<array>
  <dict>
    <key>CFBundleURLSchemes</key>
    <array>
      <string>twitterkit-YOUR_TWITTER_CONSUMER_KEY</string>
    </array>
  </dict>
</array>
```

---

## 3. 앱 실행

```bash
# Metro 서버 시작
cd ~/myspace/RNFirebaseApp
npm start

# 다른 터미널에서 iOS 시뮬레이터 실행
npm run ios
```

> **참고**: Apple Sign-In은 실제 기기 또는 iOS 16+ 시뮬레이터에서 테스트 가능합니다.

---

## 4. Cloud Functions 배포

```bash
# Firebase CLI 설치 (최초 1회)
npm install -g firebase-tools
firebase login

# Firebase 프로젝트 연결
cd ~/myspace/RNFirebaseApp
firebase use --add

# Functions 의존성 설치
cd functions && npm install && cd ..

# 배포
firebase deploy --only functions
```

### 로컬 에뮬레이터로 테스트
```bash
firebase emulators:start
# UI: http://localhost:4000
# Functions: http://localhost:5001
# Auth: http://localhost:9099
# Storage: http://localhost:9199
```

---

## 5. Cloud Functions 앱에서 호출 예시

```js
import functions from '@react-native-firebase/functions';

// 사용자 프로필 조회
const getUserProfile = functions().httpsCallable('getUserProfile');
const result = await getUserProfile();
console.log(result.data);
```

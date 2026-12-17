# ai-office-web

피클 + 메타 뮤즈에게 말을 거는 대시보드입니다. GitHub Pages에 그대로 올리는 정적 사이트라
빌드 과정이 없습니다.

```
index.html   화면 구조
styles.css   스타일 (390px 모바일 우선)
app.js       비밀번호 로그인 · 폴링 · 말풍선 렌더링
config.js    공개 설정 1개 (비밀값 금지)
preview/     390px 렌더 확인 스크린샷 (로컬 전용 · 깃 제외)
```

## 설정

`config.js`의 값 하나만 바꾸면 됩니다.

```js
window.AI_OFFICE_CONFIG = {
  RELAY_BASE_URL: "https://<Render 서비스>.onrender.com",
};
```

- 값이 placeholder(`YOUR-RELAY...`)면 화면에 "config.js를 바꿔 주세요" 안내가 뜨고 로그인이 잠깁니다.
- **비밀값은 절대 넣지 마세요.** 이 파일은 공개 저장소에 그대로 올라갑니다.
  로그인 비밀번호(`ADMIN_PASSCODE`), `RELAY_SHARED_KEY`, `SESSION_SECRET`은 Render 환경변수에만 둡니다.

## 로그인 (비밀번호)

1. 릴레이(Render) 환경변수에 `ADMIN_PASSCODE`를 넣습니다. 16자 이상 무작위 문자열을 권장합니다.
2. 대시보드에 그 비밀번호를 입력하면 `POST /api/auth/passcode`가 24시간 세션 토큰을 돌려줍니다.
3. 토큰은 `sessionStorage`에만 저장합니다(localStorage 사용 안 함). 새로고침해도 탭이 살아 있으면
   유지되고, 탭을 닫으면 사라집니다. 비밀번호는 화면 어디에도 저장하지 않습니다.
4. 틀리면 로그인 화면에 "비밀번호가 맞지 않습니다"가 뜨고, 서버에 비밀번호가 없으면(503)
   설정 안내가, 너무 여러 번 틀리면(429) 몇 초 뒤 다시 시도하라는 안내가 뜹니다.
5. 어느 요청이든 401이면 토큰을 지우고 로그인 화면으로 돌아갑니다("세션이 만료됐어요").

Google OAuth 로그인은 쓰지 않습니다. 서버의 `/api/auth/google`은 `GOOGLE_CLIENT_ID`를 넣었을 때만
동작하는 선택 기능으로 남아 있습니다.

## 동작

- **탭 1 · 비서실 지시**: 대상(메타 뮤즈 / 피클AI)을 골라 1회 질문. 25초마다 피드를 다시 읽고,
  화면에 나타난 항목은 즉시 `ack` 처리합니다.
- **탭 2 · 에이전트 채팅방**: 28초마다 피드 동기화, 말풍선 대화.
  `💬 1회 질문` / `🤝 자동 회의` 토글로 회의를 켜면 `4턴 / 6턴 / 8턴` 알약이 나오고(기본 4턴),
  선택은 `sessionStorage`에 남습니다.
- **3인 구분**: 나 = 오른쪽 노랑(`#FEE500`), 피클AI = 왼쪽 민트, 메타 뮤즈 = 왼쪽 연보라.
  1턴 머리말(`[자동 회의 n/m]`)은 떼고 주제만 보여 주며, 2턴 이후 중계문은 노란 말풍선 대신
  가운데 한 줄 배지(`🤝 회의 2/4 · 피클AI에게 전달 중`)로 접습니다.
- **정리 · 되돌리기**: 화면에서만 접고 되돌립니다. 서버 기록은 건드리지 않습니다.

## GitHub Pages 배포

```bash
git init && git add . && git commit -m "AI office web dashboard"
git branch -M main
git remote add origin https://github.com/<아이디>/ai-office-web.git
git push -u origin main
```

저장소 Settings → Pages → Source `Deploy from a branch` → `main` / `/ (root)` → 저장.
잠시 뒤 `https://<아이디>.github.io/ai-office-web/`에서 열립니다.

## 로컬에서 보기

```bash
python3 -m http.server 8766
# http://localhost:8766
```

로그인 없이 화면만 확인하려면 `config.js`를 모의 값으로 두고 개발자도구에서
`sessionStorage.setItem('ai_office_session', JSON.stringify({token:'x', label:'비서실 관리자', expiresAt: Date.now()/1000+3600}))`
후 새로고침하면 됩니다(피드는 401이라 비어 보입니다).

## 렌더 확인

`preview/`에 390×844 스크린샷이 있습니다(로컬 전용, 깃 제외). 확인한 항목:

- 390px에서 가로 스크롤 없음 (로그인 화면 · 두 탭 모두)
- 비밀번호 로그인: 틀린 비밀번호 → 로그인 화면 유지 + 안내 문구, 맞는 비밀번호 → 앱 진입,
  토큰은 `sessionStorage`에만 저장되고 localStorage는 비어 있음
- 말풍선 3색 구분, 회의 중계 배지(2/4 · 3/4)
- `자동 회의` 토글 → 턴 알약 표시, `8턴` 선택이 `sessionStorage`에 저장되고 새로고침 후 유지
- `정리` → 말풍선 숨김, `되돌리기` → 복원
- 401 응답 시 로그인 화면 복귀 + "세션이 만료됐어요" 안내

다시 확인하려면 (개발용, Playwright 필요):

```bash
pip install playwright && playwright install chromium
python3 preview/ui_check.py
```

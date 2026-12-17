/* ==========================================================================
   config.js — 브라우저에 공개되는 설정만 둡니다.
   ⚠️ 이 파일은 GitHub Pages(공개)에 그대로 올라갑니다.
      RELAY_SHARED_KEY, SESSION_SECRET 같은 비밀값은 절대 넣지 마세요.
   ========================================================================== */
window.AI_OFFICE_CONFIG = {
  // Google Cloud > OAuth 클라이언트 ID(웹 애플리케이션)
  GOOGLE_CLIENT_ID: "YOUR_GOOGLE_CLIENT_ID.apps.googleusercontent.com",

  // Render에 올린 릴레이 주소 (끝에 / 없이)
  RELAY_BASE_URL: "https://YOUR-RELAY-SERVICE.onrender.com",
};

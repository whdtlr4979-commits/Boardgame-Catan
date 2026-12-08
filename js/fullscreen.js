// 휴대폰에서 메뉴의 '전체 화면으로'를 누르면 주소창을 숨긴다 (가로·세로 모두).
// 게임을 시작할 때 저절로 바꾸지는 않는다: 안드로이드 크롬은 전체 화면으로 들어갈 때마다(다른 앱에 다녀와도)
// 화면 아래에 '전체 화면을 종료하려면…' 안내를 몇 초 띄워 손패를 가린다.
// 전체 화면을 지원하지 않는 기기(아이폰 등)는 메뉴에 나오지 않는다.

// 손가락으로 쓰는 작은 화면만 (태블릿·PC는 그대로)
function isPhone() {
  return window.matchMedia('(pointer: coarse)').matches && Math.min(window.screen.width, window.screen.height) < 600;
}

export function canFullscreen() {
  return isPhone() && !!document.documentElement.requestFullscreen;
}

// 버튼을 누른 순간(사용자 동작)에 불러야 브라우저가 허락한다
export async function enterFullscreen() {
  if (!isPhone() || !document.documentElement.requestFullscreen || document.fullscreenElement) return;
  try {
    await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
  } catch {
    // 거절되면 그대로
  }
}

export function exitFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
}

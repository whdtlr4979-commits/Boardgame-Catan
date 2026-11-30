// 휴대폰에서 게임을 시작하면 전체 화면으로 (주소창이 사라져 보드가 커진다). 가로·세로 모두 플레이할 수 있다.
// 전체 화면을 지원하지 않는 기기(아이폰 등)는 그대로 둔다.

// 손가락으로 쓰는 작은 화면만 (태블릿·PC는 그대로)
function isPhone() {
  return window.matchMedia('(pointer: coarse)').matches && Math.min(window.screen.width, window.screen.height) < 600;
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

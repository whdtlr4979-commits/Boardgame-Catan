// 디자인 테마: 'classic'(일러스트 보드게임) 또는 'minimal'(평평한 지도)
export const THEMES = { classic: '클래식', minimal: '미니멀' };

export function currentTheme() {
  return typeof document !== 'undefined' && document.documentElement.dataset.theme === 'minimal' ? 'minimal' : 'classic';
}

export const isMinimal = () => currentTheme() === 'minimal';

export function setTheme(theme) {
  const t = theme === 'minimal' ? 'minimal' : 'classic';
  document.documentElement.dataset.theme = t;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', t === 'minimal' ? '#e6eaec' : '#5a3d26');
  return t;
}

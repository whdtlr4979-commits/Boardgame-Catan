// 전적 저장소 주소: 구글 시트에 붙인 Apps Script를 '웹 앱'으로 배포한 주소 (apps-script/README.md 참고)
// 비어 있으면 전적 기능을 숨긴다. 시험할 때는 main.js를 불러오기 전에 window.CATAN_RECORDS_URL 로 바꿀 수 있다.
export const RECORDS_URL = (typeof window !== 'undefined' && window.CATAN_RECORDS_URL) || '';

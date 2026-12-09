// 전적 저장소(구글 시트 + Apps Script 웹 앱)와 주고받기
// - 저장: POST (본문은 text/plain JSON — 브라우저가 사전 요청 없이 보낼 수 있는 '단순 요청')
// - 읽기: GET ?action=stats&name=… / ?action=leaderboard
import { RECORDS_URL } from './records-config.js';

export const recordsEnabled = () => !!RECORDS_URL;

async function call(url, init = {}, ms = 20000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal, redirect: 'follow' });
    if (!res.ok) throw new Error(`저장소 응답 오류 (${res.status})`);
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || '저장소 오류');
    return data;
  } catch (err) {
    if (err.name === 'AbortError') throw new Error('저장소가 응답하지 않습니다. 잠시 후 다시 시도해 주세요.');
    if (err instanceof TypeError) throw new Error('저장소에 연결하지 못했습니다. 인터넷 연결을 확인해 주세요.');
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export function sendRecord(game) {
  return call(RECORDS_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: 'record', game }) });
}

export async function fetchStats(name) {
  return (await call(`${RECORDS_URL}?action=stats&name=${encodeURIComponent(name)}`)).stats;
}

export async function fetchLeaderboard() {
  return (await call(`${RECORDS_URL}?action=leaderboard`)).leaderboard;
}

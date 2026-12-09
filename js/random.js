// 암호용 난수 (브라우저의 crypto.getRandomValues).
// 예측할 수 없고, 거절 샘플링으로 0..n-1이 정확히 같은 확률로 나온다.

const byte = new Uint8Array(1);
const word = new Uint32Array(1);
const pair = new Uint32Array(2);

// 0..n-1 정수. 나누어떨어지지 않는 끝부분(주사위면 252~255)은 버리고 다시 뽑는다.
export function secureInt(n) {
  if (!(n >= 1)) throw new RangeError('n은 1 이상이어야 합니다.');
  if (n <= 256) {
    const limit = 256 - (256 % n);
    do globalThis.crypto.getRandomValues(byte);
    while (byte[0] >= limit);
    return byte[0] % n;
  }
  const limit = 0x100000000 - (0x100000000 % n);
  do globalThis.crypto.getRandomValues(word);
  while (word[0] >= limit);
  return word[0] % n;
}

// Math.random()처럼 쓰는 [0, 1) 실수 (53비트). 정수가 필요하면 randInt가 secureInt를 쓴다.
export function secureRandom() {
  globalThis.crypto.getRandomValues(pair);
  return ((pair[0] >>> 5) * 67108864 + (pair[1] >>> 6)) / 9007199254740992;
}
secureRandom.int = secureInt;

// rng로 0..n-1 정수 뽑기. 암호용 난수면 거절 샘플링, 테스트용 시드 난수면 그대로 곱한다.
export function randInt(rng, n) {
  return rng.int ? rng.int(n) : Math.floor(rng() * n);
}

// 주사위 하나 (1~6)
export const rollDie = (rng) => 1 + randInt(rng, 6);

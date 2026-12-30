// Calibração do velocímetro pedida pelo Felipe em 2026-12-30:
// a velocidade do app marcava 30 km/h a menos que a do carro.
// A correção só vale andando: parado, o velocímetro continua em 0
// (somar 30 com o carro parado marcaria 30 no sinal).
export const SPEED_CORRECTION_KMH = 30;
const MOVING_KMH = 3;

export function calibratedSpeedKmh(rawKmh: number): number {
  if (!Number.isFinite(rawKmh) || rawKmh <= MOVING_KMH) return 0;
  return Math.round(rawKmh + SPEED_CORRECTION_KMH);
}

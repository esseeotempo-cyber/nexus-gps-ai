// Quilometragem total do app, guardada no aparelho.
// Correção pedida pelo Felipe em 2026-12-30: somar 25 km uma única vez
// para acertar com o hodômetro do carro (a flag impede somar de novo).
const TOTAL_KEY = "nexus-odometro-km";
const CORRECTION_KEY = "nexus-odometro-correcao-25km-v1";
export const ODOMETER_CORRECTION_KM = 25;

function readTotal(): number {
  try {
    const v = Number(localStorage.getItem(TOTAL_KEY));
    return Number.isFinite(v) && v > 0 ? v : 0;
  } catch {
    return 0;
  }
}

export function getOdometerKm(): number {
  try {
    let total = readTotal();
    if (!localStorage.getItem(CORRECTION_KEY)) {
      total += ODOMETER_CORRECTION_KM;
      localStorage.setItem(TOTAL_KEY, String(total));
      localStorage.setItem(CORRECTION_KEY, "1");
    }
    return total;
  } catch {
    return readTotal();
  }
}

export function addDriveMeters(meters: number): number {
  const total = getOdometerKm() + Math.max(0, meters) / 1000;
  try {
    localStorage.setItem(TOTAL_KEY, String(total));
  } catch {}
  return total;
}

/** Configuração manual do total (acertar com o hodômetro do carro). */
export function setOdometerKm(km: number): number {
  const total = Math.max(0, Number.isFinite(km) ? km : 0);
  try {
    localStorage.setItem(TOTAL_KEY, String(total));
    localStorage.setItem(CORRECTION_KEY, "1");
  } catch {}
  return total;
}

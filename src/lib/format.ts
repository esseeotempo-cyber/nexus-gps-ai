import type { IncidentType, PoiCategory } from "./types";

const nf1 = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });
const nf0 = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 0 });

export function roundMeters(m: number): number {
  if (m >= 1000) return Math.round(m / 100) * 100;
  if (m >= 300) return Math.round(m / 50) * 50;
  if (m >= 50) return Math.round(m / 10) * 10;
  return Math.max(5, Math.round(m / 5) * 5);
}

export function splitDistance(m: number): { value: string; unit: string } {
  const r = roundMeters(m);
  if (r >= 100000) return { value: nf0.format(r / 1000), unit: "km" };
  if (r >= 1000) return { value: nf1.format(r / 1000), unit: "km" };
  return { value: String(r), unit: "m" };
}

export function fmtDistance(m: number): string {
  const d = splitDistance(m);
  return `${d.value} ${d.unit}`;
}

export function sayDistance(m: number): string {
  const r = roundMeters(m);
  if (r < 1000) return `${r} metros`;
  if (r === 1000) return "1 quilômetro";
  return `${nf1.format(r / 1000)} quilômetros`;
}

export function fmtDuration(s: number): string {
  const min = Math.max(1, Math.round(s / 60));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h} h ${String(m).padStart(2, "0")}` : `${h} h`;
}

export function fmtTime(d: Date | string): string {
  return new Date(d).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}

export function fmtDateTime(d: Date | string): string {
  return new Date(d).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function fmtAgo(d: Date | string): string {
  const min = Math.round((Date.now() - new Date(d).getTime()) / 60000);
  if (min < 1) return "agora";
  if (min < 60) return `há ${min} min`;
  if (min < 1440) return `há ${Math.round(min / 60)} h`;
  return `há ${Math.round(min / 1440)} d`;
}

export const INCIDENT_LABELS: Record<IncidentType, string> = {
  acidente: "Acidente",
  congestionamento: "Congestionamento",
  interdicao: "Interdição",
  obra: "Obra na pista",
  perigo: "Perigo na via",
  alagamento: "Alagamento",
};

export const SEVERITY_LABELS: Record<number, string> = { 1: "Leve", 2: "Moderado", 3: "Grave" };

export const POI_LABELS: Record<PoiCategory, string> = {
  fuel: "Postos",
  restaurant: "Restaurantes",
  cafe: "Cafés",
  hotel: "Hotéis",
  pharmacy: "Farmácias",
  hospital: "Hospitais",
  parking: "Estacionamento",
  charging: "Recarga elétrica",
  repair: "Oficinas",
  supermarket: "Supermercados",
  convenience: "Lojas de conveniência",
  bakery: "Padarias",
  shopping: "Centros comerciais",
  bank: "Bancos",
  atm: "Caixas eletrônicos",
  car_wash: "Lava-rápidos",
  toilets: "Banheiros",
};

export const PLACE_CATEGORIES: Record<string, string> = {
  casa: "Casa",
  trabalho: "Trabalho",
  favorito: "Favorito",
  servico: "Serviço",
  viagem: "Viagem",
};

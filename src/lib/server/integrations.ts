import { llmConfig } from "./copilot";
import { whatsappConfig } from "./whatsapp";

export type Integration = { name: string; use: string; on: boolean; note: string };

/** Situação real de cada fonte neste servidor. Nunca expõe os valores das chaves. */
export function integrations(): Integration[] {
  const env = process.env;
  const llm = llmConfig();
  return [
    { name: "OpenStreetMap", use: "Mapa, edifícios, endereços e lugares", on: true, note: "Via OpenFreeMap e Photon." },
    { name: "OSRM e Valhalla", use: "Rotas, faixas, limites, pedágios e túneis", on: true, note: "Dois motores comparados entre si." },
    { name: "KartaView e Panoramax", use: "Fotos reais das ruas", on: true, note: "Cobertura varia por rua." },
    { name: "Mapillary", use: "Mais fotos e panoramas 360°", on: Boolean(env.MAPILLARY_TOKEN), note: "Requer MAPILLARY_TOKEN." },
    { name: "TomTom Traffic", use: "Acidentes, interdições e atrasos ao vivo", on: Boolean(env.TOMTOM_API_KEY), note: "Requer TOMTOM_API_KEY." },
    { name: "Waze for Cities", use: "Alertas do Waze, para parceiros aprovados", on: Boolean(env.WAZE_FEED_URL), note: "Requer WAZE_FEED_URL, concedida pelo programa oficial." },
    { name: "Google Maps e Waze", use: "Abrir a rota ou o Street View no app oficial", on: true, note: "Só links: os termos do Google não permitem exibir rotas dele em outro mapa." },
    { name: "Modelo de linguagem", use: "Conversa livre com o copiloto", on: Boolean(llm), note: llm ? `Usando ${llm.model}.` : "Requer AI_BASE_URL e AI_MODEL (aceita Ollama). Sem ele, o interpretador local responde." },
    { name: "WhatsApp Business", use: "Copiloto por mensagem", on: Boolean(whatsappConfig()), note: "Requer credenciais da Cloud API oficial da Meta." },
    { name: "Meta AI", use: "Integração direta com o assistente", on: false, note: "Não integrado: usamos a API oficial do WhatsApp, e o assistente é o copiloto do próprio NEXUS." },
  ];
}

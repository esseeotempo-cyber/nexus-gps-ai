import type { Metadata } from "next";
import PageShell from "@/components/PageShell";
import { getUser } from "@/lib/server/auth";

export const metadata: Metadata = { title: "Privacidade" };

const ITEMS: [string, string][] = [
  ["O que guardamos", "Nome, e-mail, senha cifrada (scrypt), preferências e o que você cadastra: lugares, viagens e alertas. Sem conta, as preferências ficam só no seu aparelho."],
  ["Localização", "O GPS só é lido quando você toca em \"minha localização\" ou inicia a navegação. A posição é usada para calcular rotas, buscar lugares e fotos, e não fica gravada em nosso banco. Há duas exceções, ambas iniciadas por você: o link de acompanhamento e a localização enviada pelo WhatsApp."],
  ["Resumo de condução", "Desligado por padrão. Se você ligar, gravamos distância, duração, freadas fortes e tempo acima do limite. O trajeto não é gravado."],
  ["Quem recebe dados", "Para funcionar, coordenadas e buscas são enviadas a Photon, OSRM, Valhalla, OpenFreeMap, Open-Meteo, KartaView e Panoramax, sem seu nome ou e-mail. Se o administrador conectar TomTom, Mapillary, um modelo de linguagem ou o WhatsApp, esses serviços também recebem o necessário para responder. A voz é processada pelo seu navegador, que pode usar o serviço do fabricante."],
  ["Alertas públicos", "O tipo, o local e a descrição de um alerta ativo aparecem para todos. Seu nome não aparece."],
  ["Seus direitos", "Em Conta você baixa todos os seus dados, encerra compartilhamentos, desconecta o WhatsApp, apaga o histórico e exclui a conta na hora."],
  ["Segurança ao volante", "As instruções são um apoio. Sinalização, condições da via e leis de trânsito sempre prevalecem. Velocidades sugeridas em curvas são estimativas feitas a partir do traçado do mapa."],
];

export default async function PrivacyPage() {
  return (
    <PageShell title="Privacidade" signedIn={Boolean(await getUser())}>
      <dl className="max-w-prose space-y-6">
        {ITEMS.map(([t, d]) => (
          <div key={t}>
            <dt className="text-xl font-bold">{t}</dt>
            <dd className="mt-1 text-lg leading-relaxed text-[#d5daf7]">{d}</dd>
          </div>
        ))}
      </dl>
    </PageShell>
  );
}

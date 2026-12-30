# Mapas offline — Região Sul

## O que esta implementação entrega

| Capacidade | Situação |
|---|---|
| Ver o mapa sem rede (PR, SC, RS) | Implementado; depende de publicar o PMTiles |
| Buscar endereços sem rede | Só a amostra de municípios e bairros de SC |
| Calcular rotas sem rede | Não existe: faltam grafo e motor de roteamento locais |

- O PMTiles é gravado direto no OPFS (sem passar inteiro pela memória), com retomada por HTTP Range e SHA-256 conferido no fim. O pacote só é registrado depois da conferência.
- O mapa local é usado sem rede, e com rede quando o centro está dentro da área do arquivo e do retângulo da Região Sul (o cabeçalho cobre além dela, sem ruas). Fora disso, com rede, volta o mapa online.
- No modo local não há relevo nem raster; as fontes vêm de `public/fonts` (faixas latinas).
- Sem pacote, continuam o mapa online e o botão “Baixar área para offline”.

## Geração

A geração não acontece no build do Next.js/Railway. Requer Docker: `bash scripts/build-south-offline-map.sh`.

Execução medida em 29/12/2026 (2 vCPUs, 2,2 GB de RAM, heap de 1,3 GB, cerca de 8 minutos):

| Item | Valor |
|---|---|
| Origem | https://download.geofabrik.de/south-america/brazil/sul/sul-261228.osm.pbf |
| Extrato | 439.540.080 bytes, MD5 `42e0144971cdbf842ded919e19ebf674` |
| `br-sul.pmtiles` | 493.160.804 bytes, 391.248 tiles |
| SHA-256 | `85f54ffe8a723a4689d1c74b81e6cc2be21f819e6a947ca2498ad1f2cc771385` |
| Planetiler | `ghcr.io/onthegomap/planetiler@sha256:b372fa22c37edbe49b34ed7dd01f864ed7d384d9a77f1e2004a361ae81dd74d9` |

O binário não é versionado e ainda não foi publicado. Uma nova geração terá outro hash.

## Publicação

1. Instale AWS CLI v2 e defina `R2_ENDPOINT`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` e `NEXUS_CDN_BASE_URL` (HTTPS, sem barra final). Nunca no repositório nem no frontend.
2. No CDN, libere CORS para a origem do app: métodos GET e HEAD, cabeçalho `Range` permitido e `Content-Range` exposto.
3. `bash scripts/publish-south-offline-map.sh` envia o arquivo, confere Range, tamanho, CORS e assinatura pela URL pública e só então publica `manifest.json` como disponível.
4. Defina `NEXUS_CATALOG_URL=${NEXUS_CDN_BASE_URL}/manifest.json` no Railway. Atenção: um catálogo salvo no banco (painel NEXUS) tem prioridade sobre essa variável.

## Teste no aparelho (pendente)

1. Instale o pacote em `/offline` por Wi-Fi e abra o mapa uma vez.
2. Feche o app, ative o modo avião e abra de novo.
3. Confira ruas e edifícios em SC, PR e RS.
4. Desative o modo avião e confira o mapa online.

`npm run test:offline` (depois de `npm run build`) simula esse fluxo em Chromium de desktop. Não substitui o teste no WebView/Capacitor: o OPFS pode ser apagado se o usuário limpar os dados do app ou desinstalar.

## Formato e atribuição

O Planetiler gera PMTiles vetorial no esquema OpenMapTiles, compatível com as camadas de transporte, água, uso do solo, edifícios e lugares utilizadas pelo estilo NEXUS. Mantenha a atribuição `© OpenStreetMap contributors` e cumpra a ODbL. Atualize o pacote quando o extrato OSM for renovado e mantenha o SHA-256 do manifesto alinhado ao binário.

## Teste no aparelho

1. Instale o pacote com conexão Wi-Fi.
2. Feche o aplicativo completamente.
3. Ative o modo avião.
4. Abra o NEXUS e confira a visualização vetorial em SC, PR e RS.
5. Confirme que edifícios e ruas aparecem onde os dados existem.
6. Desative o modo avião e teste novamente o mapa online.

OPFS é armazenamento persistente por origem e sujeito às políticas de armazenamento do navegador/SO. O usuário pode perder os arquivos ao limpar os dados do app/navegador ou desinstalar o aplicativo. Para o app Android empacotado, valide a persistência no WebView/Capacitor antes de declarar a experiência offline como homologada.

## Download pelo navegador

Os assets de release do GitHub não enviam cabeçalhos CORS. Por isso o app baixa o PMTiles pela rota `/api/offline-maps/<pacote>.pmtiles`, que repassa o arquivo em streaming (com `Range`) e aceita apenas os nomes `br-*.pmtiles` da release `offline-south-current`. O tráfego de cada download passa pelo servidor do app. Em `bytes=` só é aceito um intervalo com início (`a-` ou `a-b`); sufixos, múltiplos e malformados recebem 416. A release precisa responder os cabeçalhos em até 15 s.

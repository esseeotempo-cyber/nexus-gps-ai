# Mapas offline — Região Sul

## O que esta implementação entrega

- Um arquivo vetorial PMTiles para PR, SC e RS.
- Download do arquivo no painel `/offline`, com validação de tamanho e SHA-256.
- Persistência em Origin Private File System (OPFS), no armazenamento privado do aplicativo/navegador.
- Leitura por intervalos com `pmtiles.FileSource`: o app não carrega o arquivo regional inteiro na memória para desenhar cada bloco.
- MapLibre usa o PMTiles local como fonte vetorial quando o pacote `br-sul` está instalado. Sem pacote, continua usando as fontes online.
- O pacote é removível pelo painel offline.

## Limite funcional explícito

Este pacote contém mapa vetorial para visualização offline. Não contém grafo de roteamento, busca completa de endereços, trânsito ao vivo, clima ou imagens aéreas. O cálculo de rotas continuará dependendo de conexão até que um grafo offline e um motor de roteamento local sejam implementados. O relevo DEM também continua dependendo da fonte online.

## Requisitos para gerar os dados reais

A geração não acontece no build do Next.js/Railway. O extrato Geofabrik da Região Sul e o processamento Planetiler exigem máquina dedicada com Docker, memória RAM e espaço temporário em disco. Reserve pelo menos 16 GB de RAM e 30 GB livres; para uma máquina de produção, prefira 32 GB de RAM e SSD com folga. Os requisitos reais variam conforme a versão do extrato e do Planetiler.

1. Instale Docker, AWS CLI v2 e `sha256sum`.
2. Execute `bash scripts/build-south-offline-map.sh`. O script usa o extrato público `https://download.geofabrik.de/south-america/brazil/sul-latest.osm.pbf` e gera `.offline-data/br-sul.pmtiles` com Planetiler.
3. Configure as variáveis de ambiente:
   - `R2_ENDPOINT`: endpoint S3 do Cloudflare R2.
   - `R2_BUCKET`: bucket privado/público usado para os arquivos do catálogo.
   - `R2_ACCESS_KEY_ID` e `R2_SECRET_ACCESS_KEY`: credenciais de escrita restritas ao bucket.
   - `NEXUS_CDN_BASE_URL`: URL HTTPS pública do CDN, sem barra final.
4. Execute `bash scripts/publish-south-offline-map.sh`. Ele envia o PMTiles, calcula SHA-256 e tamanho, atualiza o manifesto local e publica `manifest.json`.
5. Configure `NEXUS_CATALOG_URL` no Railway para `${NEXUS_CDN_BASE_URL}/manifest.json`, com HTTPS. Reinicie/reimplante o serviço.
6. Abra `/offline` no aparelho, atualize o catálogo e instale “Região Sul”. Só depois da publicação do asset e do manifesto o botão de download ficará disponível.

O bucket/CDN deve permitir CORS para a origem do aplicativo. O arquivo PMTiles é baixado como um único arquivo; não publique HTML de erro ou redirecionamentos no lugar do binário. Não coloque credenciais R2 no frontend nem no repositório.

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

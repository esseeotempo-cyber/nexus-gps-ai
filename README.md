# Nexus GPS AI

Plataforma de navegação GPS com copiloto de IA, visualização 2D/3D, inteligência de rotas, ocorrências viárias e gestão de combustível.

> O planejador de rotas pode ser executado sem banco. PostgreSQL habilita contas, lugares salvos, viagens, alertas e histórico.

## Funcionalidades presentes

- Navegação GPS e planejamento de rotas com MapLibre.
- Visualização 3D do percurso com Three.js.
- Geocodificação e busca de locais/serviços.
- Muse, a copiloto do NEXUS: conversa por voz/texto e usa ferramentas reais de rota, alertas, lugares e clima. Ligada ao modelo Muse Spark pela Meta Model API (`AI_BASE_URL=https://api.meta.ai/v1`, `AI_MODEL=muse-spark-1.3`, chave em `AI_API_KEY`); sem chave, responde pelo interpretador local.
- Registro e consulta de ocorrências viárias.
- Cadastro de veículos e histórico de abastecimentos.
- Cálculo de consumo observado entre abastecimentos de tanque cheio.
- Previsão de combustível com indicação explícita quando o nível atual é desconhecido.
- Manifesto PWA, ícones e service worker inicial.
- Busca OSM de contingência pelo catálogo, para pacotes instalados no aparelho.

## Tecnologias

Next.js 16, React 19, TypeScript, MapLibre GL, Three.js, Drizzle ORM, PostgreSQL e Zod.

## Requisitos

- Node.js compatível com Next.js 16.
- npm.
- PostgreSQL para recursos de conta, lugares salvos, viagens, alertas e histórico.
- Chaves de serviços externos apenas quando a integração correspondente for habilitada.

## Configuração local

1. Copie `.env.example` para `.env.local`.
2. Para usar contas e recursos salvos, descomente e configure `DATABASE_URL` para um banco PostgreSQL de desenvolvimento. Execute `drizzle/0000_core_schema.sql` e depois `drizzle/0001_nexus_fuel_ai.sql` no banco. Sem PostgreSQL, o planejador de rotas continua disponível e os recursos de conta ficam desativados.
3. Configure opcionalmente as integrações descritas no arquivo de ambiente.
4. Instale as dependências:

```bash
npm install
```

5. Execute os comandos de verificação e desenvolvimento:

```bash
npm run typecheck
npm run lint
npm run dev
```

Para gerar a versão de produção:

```bash
npm run build
npm run start
```

## Deploy no Railway

O `railway.json` padroniza o builder Railpack, os comandos de build e start, a política de reinício e a verificação de saúde. O servidor Next escuta em `0.0.0.0` e usa a porta fornecida pelo Railway (`PORT`). Configure o healthcheck HTTP como **`/health`**; ele devolve `200` e `{ "status": "ok" }` sem consultar o PostgreSQL. O endpoint `/api/health` é um diagnóstico de dependências e não deve ser usado como liveness.

O lockfile versionado deve ser instalado com `npm ci`. Se a configuração do serviço Railway estiver definida no painel, use `npm ci --no-audit --no-fund && npm run build`, `npm run start` e `/health` para manter os mesmos comandos do `railway.toml`.

## Catálogo NEXUS e mapas offline da Região Sul

O PWA e o serviço de catálogo são peças separadas. O mapa vetorial offline de PR/SC/RS (PMTiles) está descrito em `docs/OFFLINE-MAPS-SOUTH.md`. O PWA consulta `GET /api/catalog`, que valida um `manifest.json` leve; o painel de pacotes em `/offline` baixa somente arquivos marcados como disponíveis, valida tamanho e SHA-256, e mantém os arquivos no Cache Storage do aparelho. `NEXUS_CATALOG_URL` pode apontar o endpoint para um manifesto HTTPS externo. O arquivo inicial está em `public/catalog/manifest.json`.

Os pacotes PR, SC e RS ainda aparecem como indisponíveis até o Painel NEXUS publicar assets reais. Não se devem inventar checksums nem indicar pacote como pronto sem gerar os arquivos. O pipeline de dados deve rodar fora do build do Railway: obter extratos OSM da [Geofabrik](https://download.geofabrik.de/south-america/brazil/sul.html), produzir tiles PMTiles, índice de busca e grafo compatíveis, calcular SHA-256 e tamanho dos arquivos, e publicar os assets em storage/CDN com HTTPS, CORS e suporte a requisições de leitura. O catálogo externo recebe os URLs, hashes, tamanhos, limites e versão gerada. Não versionar os binários e não baixar/processar PBF durante o build do app.

Todos os dados baixáveis devem vir de OpenStreetMap e manter a atribuição `© OpenStreetMap contributors` e os termos ODbL. Google Maps e Waze são somente links externos de abertura quando há internet. Neste estágio, o catálogo/PWA instala os assets e habilita busca local OSM; navegação por grafo sem conexão ainda depende da implementação e publicação de um motor de roteamento compatível. Planejamento online, clima e tráfego ao vivo também precisam de conexão.

## Google Maps Scraper Kit (serviço isolado)

O NEXUS inclui o [Google Maps Scraper Kit](https://github.com/Mahanaicoach/google-maps-scraper-kit) como submódulo independente em `integrations/google-maps-scraper-kit`. Ele é uma ferramenta de pesquisa de estabelecimentos e enriquecimento de contatos, não um provedor de mapas/rotas. Para inicializar o código após clonar o NEXUS, execute `git submodule update --init --recursive`. O motor Python/Chrome permanece separado do Next.js e não é iniciado automaticamente. A integração da interface e da API autenticada ainda está pendente. Consulte [docs/INTEGRACAO-GOOGLE-MAPS-SCRAPER.md](docs/INTEGRACAO-GOOGLE-MAPS-SCRAPER.md) para inicialização, arquitetura, limites de segurança, LGPD e licença AGPL-3.0 do commit fixado.

## Fuel AI

A API de veículos e abastecimentos exige autenticação. A previsão de autonomia usa consumo observado e só calcula margem de combustível quando há um valor de combustível disponível informado. O sistema não presume que o GPS consiga ler o nível do tanque. Não há integração OBD-II implementada nesta fase.

Endpoints principais:

- `GET/POST /api/vehicles`
- `GET/PATCH/DELETE /api/vehicles/:id`
- `GET/POST /api/fuel/refuelings`
- `POST /api/fuel/prediction`

Consulte `AUDITORIA-E-FASE1-FUEL-AI.md` para limitações e critérios da primeira fase.

## Segurança

- Nunca versione `.env`, `.env.local`, tokens, senhas, chaves privadas ou credenciais de banco.
- Use segredos do ambiente de implantação para produção.
- Não use dados reais de usuários em ambiente de teste.
- Faça backup do banco antes de aplicar migrations.

## Documentação do pacote

- `AUDITORIA-E-FASE1-FUEL-AI.md` — auditoria, escopo e limitações da Fuel AI.
- `CONSOLIDADO-FUEL-WORLD-PWA.md` — registro das alterações consolidadas.
- `docs/INTEGRACAO-GOOGLE-MAPS-SCRAPER.md` — inclusão isolada do scraper, arquitetura, operação, LGPD e licença.
- `drizzle/0001_nexus_fuel_ai.sql` — migration aditiva de veículos e abastecimentos.

## Licença

Nenhuma licença open source foi concedida. Todos os direitos permanecem reservados pelo titular do projeto. O submódulo Google Maps Scraper Kit é um componente independente sob AGPL-3.0, com licença e avisos preservados em seu próprio diretório.

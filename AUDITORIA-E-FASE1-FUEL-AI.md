# Nexus GPS AI — auditoria inicial e implementação da base Fuel AI

## Arquitetura identificada

O pacote recebido é uma aplicação Next.js 16 com React 19 e TypeScript. O backend utiliza Route Handlers do App Router, Drizzle ORM e PostgreSQL. A autenticação existente é baseada em sessão por cookie e `requireUser()`. O projeto também utiliza MapLibre, serviços de geocodificação Photon, roteamento OSRM/Valhalla e módulos de servidor para lugares, trânsito, copiloto e condução.

## Funcionalidades já existentes relacionadas

- Cadastro e autenticação de usuários.
- Preferências do usuário.
- Lugares favoritos e viagens.
- Busca de POIs por categoria, incluindo postos (`fuel`).
- Busca de POIs ao longo de uma geometria de rota, com amostragem dos próximos 60 km.
- Registro agregado de condução, sem traçado GPS.
- Rotas e serviços de geocodificação.
- Ocorrências comunitárias com expiração.
- Copiloto por IA configurável.

## Lacunas identificadas para Fuel AI

- Não existia cadastro de veículos.
- Não existia histórico estruturado de abastecimentos.
- Não existia cálculo de consumo real por intervalos entre tanques cheios.
- Não existia previsão de combustível para o destino.
- Não existia telemetria OBD-II.
- Não havia evidência de integração com leitura real do nível de combustível.

## Implementação incluída nesta entrega

- Tabelas Drizzle `vehicles` e `refueling_records`.
- Schemas Zod para cadastro de veículo, abastecimento e previsão.
- API autenticada para listar e cadastrar veículos.
- API autenticada para consultar e registrar abastecimentos.
- API autenticada para consultar previsão de combustível.
- Cálculo de consumo observado somente entre dois registros de tanque cheio, incluindo abastecimentos parciais intermediários.
- Migração SQL inicial em `drizzle/0001_nexus_fuel_ai.sql`.

## Limitações explícitas

- A previsão não determina combustível atual sem entrada do usuário ou telemetria compatível. `estimatedFuelLiters` é opcional e, quando ausente, o retorno informa que o nível é desconhecido.
- Não foi implementada integração OBD-II nesta etapa.
- Não foi implementada ainda a interface visual de cadastro e histórico.
- A migration SQL precisa ser aplicada no banco PostgreSQL do ambiente de implantação.
- A validação automatizada de TypeScript não foi concluída neste ambiente: o ZIP não contém `package-lock.json`, e a instalação de dependências excedeu o tempo disponível. Não declarar esta entrega como build validado.

## Como aplicar a migration

Executar o conteúdo de `drizzle/0001_nexus_fuel_ai.sql` no banco configurado em `DATABASE_URL`, depois de confirmar backup e ambiente. A migration é aditiva e não altera tabelas existentes.

## Endpoints

- `GET /api/vehicles`
- `POST /api/vehicles`
- `GET /api/vehicles/:id`
- `PATCH /api/vehicles/:id`
- `DELETE /api/vehicles/:id`
- `GET /api/fuel/refuelings?vehicleId=<uuid>`
- `POST /api/fuel/refuelings`
- `POST /api/fuel/prediction`

As operações de escrita exigem a sessão do usuário e o cabeçalho `x-nexus-app: 1`, seguindo o padrão de proteção CSRF existente.

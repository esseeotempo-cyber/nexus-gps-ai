# Nexus GPS AI

Plataforma de navegação GPS com copiloto de IA, visualização 2D/3D, inteligência de rotas, ocorrências viárias e gestão de combustível.

> Estado do pacote: base consolidada de desenvolvimento. A compilação e os testes automatizados ainda precisam ser executados em um ambiente com dependências instaladas e banco PostgreSQL configurado.

## Funcionalidades presentes

- Navegação GPS e planejamento de rotas com MapLibre.
- Visualização 3D do percurso com Three.js.
- Geocodificação e busca de locais/serviços.
- Copiloto configurável por API compatível com OpenAI.
- Registro e consulta de ocorrências viárias.
- Cadastro de veículos e histórico de abastecimentos.
- Cálculo de consumo observado entre abastecimentos de tanque cheio.
- Previsão de combustível com indicação explícita quando o nível atual é desconhecido.
- Manifesto PWA, ícones e service worker inicial.

## Tecnologias

Next.js 16, React 19, TypeScript, MapLibre GL, Three.js, Drizzle ORM, PostgreSQL e Zod.

## Requisitos

- Node.js compatível com Next.js 16.
- npm.
- PostgreSQL.
- Chaves de serviços externos apenas quando a integração correspondente for habilitada.

## Configuração local

1. Copie `.env.example` para `.env.local`.
2. Configure `DATABASE_URL` para um banco PostgreSQL de desenvolvimento.
3. Configure opcionalmente as integrações descritas no arquivo de ambiente.
4. Instale as dependências e aplique a migration:

```bash
npm install
# Execute drizzle/0001_nexus_fuel_ai.sql no banco configurado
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
- `drizzle/0001_nexus_fuel_ai.sql` — migration aditiva de veículos e abastecimentos.

## Licença

Nenhuma licença open source foi concedida. Todos os direitos permanecem reservados pelo titular do projeto.

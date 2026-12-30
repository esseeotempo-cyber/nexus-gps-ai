# Integração do Google Maps Scraper Kit

## Objetivo

Adicionar ao NEXUS uma ferramenta isolada para pesquisa operacional de estabelecimentos a partir de consultas por categoria e localidade. O kit extrai dados públicos de listagens do Google Maps e, quando disponíveis nos sites dos estabelecimentos, contatos e perfis sociais. Ele não é um motor de mapas, geocodificador ou provedor de rotas e não deve substituir MapLibre, OpenStreetMap, o catálogo offline ou o roteador do NEXUS.

## Forma de inclusão

O código original é mantido como submódulo Git em `integrations/google-maps-scraper-kit`, fixado em um commit específico do repositório upstream. Isso preserva autoria, histórico e licença e evita misturar o runtime Python/Chrome com o aplicativo Next.js/TypeScript. Atualizações do upstream devem ser revisadas e fixadas em novo commit deliberadamente.

Upstream: https://github.com/Mahanaicoach/google-maps-scraper-kit  
Commit fixado: `6e2b7cd6ef8d1500a4ff451a520e8767ee0aee04`  
Licença no commit fixado: GNU AGPL-3.0 (ver `LICENSE` dentro do submódulo).

## Inicialização para desenvolvimento

Após clonar o NEXUS:

```bash
git submodule update --init --recursive
cd integrations/google-maps-scraper-kit
python3 scripts/engine.py start
python3 scripts/engine.py status
```

O kit requer Python 3.9+ e Chrome/Chromium. A interface local do kit usa por padrão `127.0.0.1:8080`. Para uma primeira verificação, consulte `SETUP.md` e execute os testes offline do próprio upstream:

```bash
python3 -m unittest discover -s engine -p 'test_*.py'
python3 scripts/test_scrape.py
```

Não iniciar o scraper automaticamente junto com `npm run dev` ou com o processo web do NEXUS nesta etapa.

## Integração planejada com o NEXUS

A conexão funcional com a interface ainda é uma etapa posterior. O desenho recomendado é:

1. Uma tela autenticada de pesquisa no NEXUS coleta categoria, cidade/área, idioma e limites.
2. Uma API server-side do NEXUS valida sessão, autorização, limites de uso e parâmetros; nunca aceita URL arbitrária, comando shell ou proxy enviado livremente pelo cliente.
3. Um adaptador server-side conversa com o serviço Python por rede privada e converte os resultados para um formato versionado do NEXUS.
4. Resultados são apresentados como dados de pesquisa/contatos, com origem e data de coleta. Não entram automaticamente no banco de navegação, nos favoritos ou no catálogo OSM.
5. Exportação CSV/JSON deve ser explícita, auditável e sujeita a controle de acesso, retenção e exclusão.

Antes de habilitar esse fluxo, implementar autenticação entre serviços, autorização por usuário, proteção CSRF, validação de esquema, rate limit, limite de concorrência, timeout, quotas, logs sem dados pessoais desnecessários e bloqueio de acesso público direto à porta do scraper. O kit upstream limita sua API a loopback por padrão; não alterar essa proteção para expor a interface diretamente à internet. Em Railway, executar o motor como serviço separado e privado, após validar a compatibilidade operacional.

## Privacidade, conformidade e uso responsável

- O README upstream informa que a coleta automatizada de dados do Google Maps contraria os Termos de Serviço do Google. Avaliar os termos aplicáveis e o risco operacional antes de habilitar uso em produção.
- Telefones, e-mails e identificadores de pessoas podem ser dados pessoais. No Brasil, definir finalidade, base legal, minimização, retenção, segurança, canal de oposição/descadastro e controles de acesso conforme a LGPD. Não usar listas para spam, assédio, discriminação ou prospecção sem base legal.
- Executar uma consulta por vez e respeitar sinais de bloqueio/rate limit. Não adicionar rotação de proxy ou mecanismos para contornar controles de acesso.
- Não coletar dados de áreas privadas, páginas autenticadas ou sistemas que exijam contornar controles técnicos.
- Não importar dados coletados para a base de navegação sem revisão e ação explícita do usuário.

## Licenciamento

O NEXUS mantém seu aviso de direitos autorais/licença próprio. O submódulo é um programa independente sob AGPL-3.0 no commit fixado; preserve o arquivo `LICENSE`, avisos de copyright e atribuição. Não copiar partes do kit para o código proprietário do NEXUS nem distribuir uma versão combinada/derivada sem análise das obrigações AGPL, inclusive as regras para serviço de rede. O upstream declara que versões até v2.3.2 permanecem MIT, mas este submódulo aponta para o commit atual identificado acima, cujo arquivo `LICENSE` é AGPL-3.0.

## Estado desta entrega

Esta alteração adiciona e fixa o projeto upstream e documenta a arquitetura, instalação, licença e guardrails. Ela não implementa ainda a tela NEXUS, o adaptador de API, persistência de leads, deploy Railway ou execução automática. Esses itens exigem implementação e testes próprios antes de declarar a integração funcional.

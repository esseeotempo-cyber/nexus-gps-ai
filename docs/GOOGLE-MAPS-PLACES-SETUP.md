# Integração Google Maps — NEXUS GPS AI

A pesquisa usa a Google Places API (New), pelo servidor do NEXUS. A chave nunca deve ser enviada ao navegador.

## Configuração

1. No Google Cloud Console, selecione/crie um projeto com faturamento habilitado.
2. Ative **Places API (New)**.
3. Crie uma API key exclusiva para o servidor.
4. Restrinja a chave à Places API (New), aplique cotas e alertas de orçamento.
5. Cadastre no Railway, no serviço web do NEXUS, a variável `GOOGLE_MAPS_API_KEY`.
6. Faça novo deploy.

Sem essa variável, a página informa que a integração ainda não está configurada. Não coloque a chave em variáveis `NEXT_PUBLIC_*), no código-fonte ou no navegador.

## Uso

Acesse **Google Maps** no menu do NEXUS e pesquise por nome, categoria ou região, por exemplo: `restaurantes em Criciúma`. Os resultados podem incluir endereço, telefone, site, nota, quantidade de avaliações, situação e horários, conforme os campos disponíveis na Places API.

A página não grava resultados automaticamente. O link de rota abre o destino no roteador existente do NEXUS. A consulta está limitada a 10 resultados por pesquisa e 20 pesquisas por minuto por IP no backend.

## Observações

- A Places API é um serviço pago por SKU e sujeito a cotas e termos próprios. Configure alertas e limites no Google Cloud.
- Não copiar avaliações ou conteúdo do Google para armazenamento permanente sem verificar as regras aplicáveis.
- A integração não faz scraping do site Google Maps e não contorna controles de acesso.
- A disponibilidade de telefone, site, horários e avaliações varia por local.

# Publicação de mapas offline no Cloudflare R2

O workflow `.github/workflows/processar-mapas-sul.yml` é iniciado manualmente em **Actions → Processar e publicar mapas offline — Região Sul → Run workflow**.

## Secrets obrigatórios

Configure em **Settings → Secrets and variables → Actions**:

| Secret | Conteúdo |
|---|---|
| `CDN_ENDPOINT` | Endpoint S3 do R2, por exemplo `https://<ACCOUNT_ID>.r2.cloudflarestorage.com` |
| `CDN_BUCKET` | Nome do bucket |
| `CDN_ACCESS_KEY_ID` | Access Key ID de um token S3 com escrita no bucket |
| `CDN_SECRET_ACCESS_KEY` | Secret Access Key correspondente |
| `CDN_PUBLIC_BASE_URL` | Domínio público HTTPS que serve os objetos do bucket |
| `CLOUDFLARE_API_TOKEN` | Token da API Cloudflare com permissão de edição de CORS de R2 |
| `CLOUDFLARE_ACCOUNT_ID` | ID da conta Cloudflare |

O bucket precisa ter acesso público de leitura habilitado por domínio público ou domínio R2.dev. O workflow não habilita a exposição pública do bucket; ele configura CORS e valida o endereço público fornecido.

## O que é produzido

- `map.pmtiles`: mapa vetorial convertido de extrato OSM da Região Sul.
- `search.sqlite`: índice SQLite/FTS5 de nomes e categorias encontrados no extrato.
- Hash SHA-256 e tamanho em bytes de cada artefato.
- Manifesto atualizado para `br-sul`, somente depois de validar o download público e a leitura parcial.

Os objetos são publicados sob um caminho versionado `nexus/osm/<versão>/br-sul/`, evitando sobrescrever versões anteriores.

## Limitação funcional

O workflow não produz grafo de roteamento nem declara navegação offline completa. A documentação e o código atual do aplicativo ainda não demonstram um motor de roteamento offline compatível com um formato de grafo. O pacote publicado fornece tiles e índice; roteamento offline permanece indisponível até a integração e validação desse motor.

A indexação SQLite/FTS5 é gerada como artefato. A integração do leitor SQLite no cliente deve ser validada separadamente antes de afirmar que a pesquisa do aplicativo consulta diretamente esse arquivo.

## CORS e segurança

A regra aplicada permite GET/HEAD e leitura de cabeçalhos de Range. A regra usa origem `*` porque os assets são públicos; se a distribuição precisar ser restrita, substitua por uma lista explícita de origens de produção. O token Cloudflare deve ter somente as permissões necessárias. Nunca grave credenciais no repositório.

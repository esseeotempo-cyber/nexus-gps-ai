# NEXUS GPS AI — Especificação de mapas offline completos (Região Sul)

**Status:** especificação de implementação. Este documento não declara que os mapas já foram gerados ou publicados.

## 1. Objetivo

Entregar pacotes offline reais para Paraná (PR), Santa Catarina (SC), Rio Grande do Sul (RS) e um pacote agregado Região Sul. Cada pacote deve permitir visualizar o mapa sem internet, pesquisar locais e calcular rotas offline no aparelho, dentro dos limites técnicos descritos abaixo.

O Railway deve hospedar somente o aplicativo, APIs leves e o manifesto do catálogo. Os binários geográficos devem ficar em object storage/CDN HTTPS, fora do build e do filesystem efêmero do Railway.

## 2. Conteúdo obrigatório por pacote

Cada região publicada deve conter, no mínimo:

1. **Mapa vetorial:** PMTiles gerado a partir de dados OpenStreetMap, com camadas de fundo, água, uso do solo, edifícios quando disponíveis, limites administrativos, vias e pontos de interesse. Definir e documentar os níveis de zoom e o esquema de camadas.
2. **Índice de busca:** localidades, bairros, endereços quando existentes, vias, POIs e serviços. Incluir nome, aliases, categoria, coordenadas, município e identificador OSM; normalizar acentos e permitir busca parcial.
3. **Grafo de roteamento:** rede viária direcionada, sentidos, restrições de acesso, classes de via, velocidades/custos configuráveis, restrições de conversão quando suportadas e conectividade entre fronteiras regionais.
4. **Metadados:** versão imutável, região, cobertura geográfica, data/hora de geração, fonte e data do extrato OSM, versão do pipeline, tamanho exato em bytes, SHA-256 de cada arquivo, formato, URL HTTPS e atribuição OSM.
5. **Manifesto:** declarar cada recurso individualmente; nunca marcar um pacote como disponível se faltar um arquivo obrigatório ou se a publicação não tiver sido validada.

Formatos recomendados: PMTiles para tiles; índice compacto SQLite/FTS5 ou formato equivalente consultável no cliente; grafo em formato compatível com o motor de roteamento offline escolhido. A escolha do formato do grafo deve ser fechada antes de marcar roteamento offline como funcional. Não basta baixar o grafo: o aplicativo precisa de um motor que o leia e calcule rotas.

## 3. Pipeline de dados

Criar pipeline reproduzível, fora do build do Next.js:

1. Baixar extratos regionais oficiais do Geofabrik (PR, SC e RS) e registrar URL, timestamp e checksum da origem.
2. Validar integridade dos PBFs e limites de cobertura.
3. Gerar tiles PMTiles com estilo e esquema de fontes documentados.
4. Gerar índice de busca e validar amostras de municípios, bairros, vias e POIs.
5. Gerar grafo de roteamento com perfil inicial de automóvel; documentar limitações de restrições, pedágios, balsas, estradas privadas e vias não roteáveis.
6. Gerar pacote regional e, para Região Sul, fazer merge topológico dos três estados para que rotas atravessem as divisas sem descontinuidade.
7. Calcular SHA-256 e tamanho dos arquivos finais.
8. Publicar os arquivos em storage/CDN com URLs imutáveis, HTTPS, CORS para o domínio do app e suporte a Range Requests quando exigido pelo formato.
9. Fazer verificação pós-publicação: HTTP 200/206, tamanho, hash, MIME type, CORS, leitura parcial e abertura real de cada artefato.
10. Só então atualizar o manifesto e disponibilizar o pacote no catálogo.

Não baixar nem processar PBFs durante `npm install` ou `npm run build` do Railway. Não versionar binários grandes no Git. Não inventar URLs, tamanhos ou hashes.

## 4. Catálogo e contrato de publicação

Manter compatibilidade com `GET /api/catalog` e com `public/catalog/manifest.json`. Evoluir o schema com validação Zod e campos explícitos por recurso. Estrutura ilustrativa:

```json
{
  "catalogVersion": "2026.12.26",
  "updatedAt": "ISO-8601",
  "attribution": "© OpenStreetMap contributors",
  "packages": [{
    "id": "br-sc",
    "name": "Santa Catarina (Completo)",
    "version": "versão-imutável",
    "status": "available",
    "bounds": [-53.83, -29.35, -48.32, -25.95],
    "assets": {
      "mapTiles": {"url": "https://cdn.example/...", "format": "pmtiles", "sizeBytes": 0, "sha256": "..."},
      "searchIndex": {"url": "https://cdn.example/...", "format": "sqlite", "sizeBytes": 0, "sha256": "..."},
      "routingGraph": {"url": "https://cdn.example/...", "format": "formato-validado", "sizeBytes": 0, "sha256": "..."}
    },
    "source": {"provider": "Geofabrik/OpenStreetMap", "extractDate": "ISO-8601"},
    "attribution": "© OpenStreetMap contributors"
  }]
}
```

O exemplo é um contrato ilustrativo; substituir URLs, tamanhos, hashes e datas apenas pelos valores efetivamente produzidos. Definir estados `unavailable`, `processing`, `published` e `available` com transições validadas. A interface deve explicar a razão de indisponibilidade e não exibir botão de download funcional para pacote incompleto.

## 5. Painel NEXUS — funções necessárias

Implementar painel administrativo protegido por autenticação e autorização, com:

- configuração de storage/CDN por variáveis de ambiente/segredos;
- cadastro de região, versão e arquivos;
- upload multipart/resumível ou publicação por pipeline;
- validação automática de tamanho, hash, MIME, URL, CORS e Range;
- visualização de progresso e logs por etapa;
- publicação atômica: preparar versão, validar todos os arquivos e só então promover o manifesto;
- histórico de versões, rollback e despublicação;
- prevenção de sobrescrita de versão imutável;
- auditoria de quem publicou e quando;
- credenciais nunca expostas ao navegador nem registradas em logs.

Não armazenar chaves privadas no repositório. Preferir credenciais de escrita apenas no pipeline; o app público deve ter somente URLs de leitura.

## 6. Aplicativo e experiência offline

No PWA:

- mostrar tamanho real total, versão, data, cobertura e espaço necessário;
- permitir baixar, pausar/retomar quando suportado, cancelar, atualizar e remover pacotes;
- validar SHA-256 após download e antes de ativar;
- mostrar progresso por asset e erro recuperável;
- ativar pacote somente após todos os assets obrigatórios estarem íntegros;
- manter versão anterior até a nova versão estar validada, evitando deixar o usuário sem mapa;
- armazenar em Cache Storage/IndexedDB conforme tamanho e suporte do navegador, tratando limites de quota e limpeza;
- oferecer seleção automática da região pela posição, com escolha manual;
- mostrar claramente quando a navegação usa dados offline e quando depende de internet.

A busca offline deve consultar o índice local. O mapa deve ler PMTiles localmente sem tentar buscar tiles remotos. O roteamento offline só pode ser anunciado depois que o motor escolhido estiver integrado, testado e capaz de calcular uma rota usando o grafo local. A rota deve respeitar sentidos e restrições implementadas e indicar limitações conhecidas.

## 7. Região Sul e fronteiras

Gerar PR, SC e RS como pacotes independentes e um pacote Sul agregado. O agregado deve conter grafo contínuo entre estados e evitar duplicação desnecessária de dados. Definir IDs estáveis e regras de deduplicação para POIs e vias. Testar rotas cruzando PR–SC e SC–RS, além de rotas internas longas.

## 8. Testes e critérios de aceite

Nenhum pacote pode ser marcado como completo antes de passar por todos os itens aplicáveis:

- [ ] PMTiles abre e renderiza em diferentes níveis de zoom, inclusive sem rede.
- [ ] Busca local encontra municípios, bairros, vias e POIs de amostra.
- [ ] Grafo abre no motor de roteamento offline e produz rotas válidas.
- [ ] Testes de mão única, acesso restrito e conexões entre estados.
- [ ] Arquivos publicados retornam HTTP 200/206 conforme necessário.
- [ ] CORS e Range Requests validados no domínio real do PWA.
- [ ] SHA-256 e tamanho conferem com o manifesto.
- [ ] Download, cancelamento, retomada, remoção e atualização testados em Android.
- [ ] Falha parcial não ativa pacote incompleto.
- [ ] Atribuição OSM visível no app e documentação ODbL atendida.
- [ ] Teste com modo avião após instalar o pacote.
- [ ] Relatório de build, tamanhos finais, checksums e limitações anexado à versão.

## 9. Privacidade, licença e atribuição

Usar dados OpenStreetMap e cumprir ODbL 1.0, incluindo atribuição visível “© OpenStreetMap contributors” e avisos de licença apropriados. Não confundir dados OSM com tráfego ao vivo: trânsito, incidentes recentes, clima e condições dinâmicas exigem conectividade ou fonte própria atualizada.

## 10. Ordem de execução

**Fase A — infraestrutura:** decidir storage/CDN, bucket, domínio, CORS, Range e credenciais de pipeline.

**Fase B — prova de conceito SC:** gerar tiles, índice e grafo de Santa Catarina; publicar uma versão de teste; validar download e uso offline em Android.

**Fase C — motor offline:** integrar e testar o motor de roteamento compatível com o formato do grafo. Não declarar navegação offline completa antes desta fase.

**Fase D — PR e RS:** gerar e publicar pacotes estaduais independentes.

**Fase E — Região Sul:** gerar pacote agregado com continuidade topológica entre estados.

**Fase F — endurecimento:** testes de atualização/rollback, integridade, quotas, segurança, desempenho e documentação operacional.

## 11. Restrições importantes

- Railway hospeda app/API/manifesto leve; não é destino dos grandes binários.
- O pipeline de geração de dados roda em worker/CI separado.
- O catálogo não pode apontar para assets inexistentes.
- Não usar URLs de exemplo em produção.
- Não declarar roteamento offline completo enquanto não houver motor funcional.
- Tráfego ao vivo, busca remota e serviços externos continuam dependentes de internet.


## 12. Disponibilidade real dos extratos Geofabrik

A página pública do Geofabrik para o Brasil lista o extrato nacional e sub-regiões macro, incluindo **Sul**; ela não lista extratos PBF independentes para Paraná, Santa Catarina e Rio Grande do Sul. Portanto, o pipeline não deve presumir URLs estaduais Geofabrik nem inventá-las.

Estratégia de geração:
1. Obter o PBF agregado `Sul` diretamente da página oficial Geofabrik e registrar a URL efetivamente resolvida, o cabeçalho HTTP, a data de atualização publicada e o checksum de origem.
2. Usar o PBF `Sul` como fonte única coerente para o pacote agregado, evitando diferenças de timestamp entre estados.
3. Gerar PR, SC e RS a partir desse mesmo PBF com polígonos estaduais oficiais do IBGE, versionando no pipeline somente a referência, a data e os checksums dos polígonos — não os binários OSM.
4. Usar extração com estratégia de completude topológica (referências de nós/ways/relations e margem de fronteira validada); rejeitar saídas com vias truncadas, relações incompletas ou perda de conectividade junto às divisas.
5. Se os polígonos oficiais ou a extração topológica falharem, manter os pacotes estaduais como `unavailable`; não substituir silenciosamente por bounding boxes.

A página de download do Geofabrik informa a disponibilidade do PBF `sul-latest.osm.pbf` e descreve a licença ODbL 1.0. O tamanho exibido nessa página é apenas informativo e nunca deve ser copiado para o manifesto: o pipeline calcula o tamanho e o SHA-256 do arquivo efetivamente gerado e publicado.

Essa decisão evita três PBFs estaduais com datas diferentes e permite construir o pacote Sul com uma única origem temporal. Os pacotes estaduais continuam sendo produtos derivados distintos e precisam passar por validação independente.

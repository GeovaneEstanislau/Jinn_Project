# Distribuição Google News e Redes Sociais

## Estado atual verificado

O repositório já contém geração automatizada de `web/sitemap.xml`, `web/rss.xml` e `web/feed.xml` em `web/build_feed.py`. O sitemap usa a extensão `news` em registros de artigos e o feed RSS usa datas RFC 822, título, link, categorias e enclousures.

O workflow [`.github/workflows/broadcast.yml`](../.github/workflows/broadcast.yml) detecta artigos adicionados, valida layouts e claims, confirma que a URL canônica responde HTTP 200 e executa `scripts/syndicate_broadcast.py`. A função `--dry-run` não envia nem atualiza feeds. O script já possui dispatch para Mastodon e Bluesky, mas o envio real depende de credenciais.

O [`.github/workflows/deploy-pages.yml`](../.github/workflows/deploy-pages.yml) publica `web/` no GitHub Pages e envia ping WebSub após o deploy.

Não há evidência de que Google News Publisher Center, Mastodon ou Bluesky já estejam conectados a uma conta real neste repositório. Nenhuma credencial foi criada ou testada por este projeto.

## Google News

### Arquivos existentes

- `web/sitemap.xml`: sitemap com namespace `news`, nome da publicação, idioma `pt-BR`, `publication_date` e título da notícia.
- `web/rss.xml`: RSS 2.0 com link, título, `pubDate`, GUID, categoria e enclosure.
- `web/feed.xml`: feed RSS 2.0 usado pelo portal e pelo pipeline de publicação.
- `web/build_feed.py`: gera o índice, feeds, sitemap e metadados de artigo.

O sitemap inclui apenas artigos identificados pelo gerador. Páginas estáticas técnicas podem usar o sitemap sem entradas `<news:news>`, e o feed deve manter uma URL canônica válida em `https://jinn-os.dev.br/...`.

### Validação antes da submissão

```bash
python web/build_feed.py
python scripts/check_article_layout.py --all
python scripts/check_claims.py web/artigos/ARQUIVO.html --validate-sitemap
python -c "import xml.etree.ElementTree as ET; [ET.parse(p) for p in ('web/rss.xml','web/feed.xml','web/sitemap.xml')]"
```

Confirme manualmente que cada entrada:

- usa o canonical HTTPS correto;
- tem `title` de até aproximadamente 110 caracteres;
- usa uma data publicável coerente no `<news:publication_date>`;
- declara idioma coerente;
- não usa páginas com status, texto de demonstração ou evidência incompleta como notícias;
- retorna HTTP 200 depois do deploy.

### Cadastro no Publisher Center

1. Publicar o portal no domínio `jinn-os.dev.br`.
2. Abrir Google News Publisher Center e verificar o domínio pelo método disponível na conta.
3. Criar uma publicação com o nome `Jinn Engineering Observatory`.
4. Adicionar uma seção baseada em feed usando `https://jinn-os.dev.br/rss.xml` ou `https://jinn-os.dev.br/feed.xml`.
5. Usar `https://jinn-os.dev.br/sitemap.xml` como sitemap de notícias se a interface solicitar ou aceitar uma lista de URLs.
6. Definir idioma em português brasileiro e revisar se os artigos técnicos são elegíveis como conteúdo jornalístico/noticioso.
7. Solicitar revisão e aguardar a publicação. O índice do Google pode demorar e não é controlado pelo repositório.

O Publisher Center não é substituído por um arquivo local ou workflow. É necessário configurar a propriedade externa e revisar a elegibilidade da publicação.

## Bluesky

`BLUESKY_HANDLE` identifica a conta e pode ser guardado como variável pública não secreta em GitHub Actions (`vars.BLUESKY_HANDLE`). Ele não concede autorização de escrita.

Uma publicação real exige:

- `BLUESKY_APP_PASSWORD` ou outra credencial autorizada em `secrets`;
- acesso ao AT Protocol;
- `com.atproto.server.createSession`;
- `com.atproto.repo.createRecord`.

O script cria a sessão, publica o registro e informa falha explicita quando a credencial não existe. Não guarde a senha em arquivos, logs ou documentação.

## Mastodon

`MASTODON_BASE_URL` é o endereço da instância e pode ser configurado como `vars.MASTODON_BASE_URL`, por exemplo `https://mastodon.social`. Não inclui usuário, token ou senha.

Uma publicação real exige `MASTODON_ACCESS_TOKEN` em `secrets`. O endpoint esperado é:

```text
POST https://INSTANCIA/api/v1/statuses
Authorization: Bearer SEU_TOKEN
Idempotency-Key: CHAVE_DERIVADA_DA_URL
```

O header `Idempotency-Key` ajuda a evitar duplicação em retries HTTP. Ele não substitui o controle local de itens já anunciados.

## Feed, WebSub e descoberta

RSS/Atom e WebSub não exigem credenciais para serem encontrados por assinantes. O projeto mantém feed, hub PubSubHubbub e links no portal.

O deploy para Pages envia ping WebSub. O ping é separado da publicação autenticada em redes sociais.

## Dry-run, validação e idempotência

Por padrão, o workflow de broadcast usa `BROADCAST_DRY_RUN=true` em execução automática e mostra dry-run como opção no `workflow_dispatch`.

O script valida:

- título não vazio e limitado;
- resumo não vazio;
- URL canônica HTTPS em `jinn-os.dev.br`;
- URL pertencente a página elegível;
- limite UTF-8 por plataforma;
- plataforma/URL específicos no arquivo de estado de idempotência.

O estado padrão é `.jinn-broadcast-state.json` e não deve conter credenciais. Em ações repetidas, a chave SHA-256 combina plataforma e URL canônica.

No GitHub Actions o arquivo é restaurado por cache e salvo após a etapa de broadcast. O cache é best-effort: falha de restore/save não altera o gate editorial e não deve ser tratada como uma credencial. Mastodon também envia `Idempotency-Key` derivada da URL canônica como proteção direta contra retries HTTP.

## Outros canais

- **WebSub:** ping de publicação via deploy ou pipeline RSS.
- **Dev.to/Hashnode:** importar ou publicar um artigo com canonical apontando para o portal Jinn.
- **GitHub Discussions/Releases:** usar a URL canônica, notas de release e o mesmo título/resumo já validados.
- **Discord/Telegram:** continuar usando seus webhooks/tokens existentes em secrets; são independentes das variáveis públicas.
- **X/Reddit/Hacker News:** publicar manualmente ou por integradores futuros, reutilizando o mesmo formatador e validação sem novo scraping.

Novos canais devem usar `validate_syndication_payload`, `syndication_idempotency_key`, o estado local de anúncios e um dispatcher separado que falhe explicitamente sem credenciais.

# Conexões LATAM a partir de JPA

Aplicação para Cloudflare Pages que consulta a API Sabre Flight Shop e encontra itinerários de ida comercializados pela LATAM com saída de João Pessoa (JPA). A interface está em português do Brasil.

## Funcionalidades

- Mantém **JPA** fixo como aeroporto de origem.
- Permite informar o código IATA de destino e selecionar a data de partida em um calendário.
- Usa a data local do navegador, bloqueia datas passadas e sugere amanhã como data inicial.
- Consulta um adulto, somente ida.
- Usa a API **Sabre Flight Shop v1** com filtro pela companhia comercializadora (padrão `LA`).
- Exibe trechos, aeroportos de conexão, números de voo, companhias operadoras, duração e preço retornado.
- Agrupa combinações de voos repetidas e mantém a menor tarifa retornada para cada combinação.
- Mantém as credenciais OAuth do Sabre nas Pages Functions do Cloudflare; elas nunca são enviadas ao navegador.

Esta é uma ferramenta de busca, não um sistema de reservas. Os resultados dependem do PCC, das permissões, das fontes de conteúdo habilitadas na conta Sabre e da data solicitada. A ausência de resultados não comprova que não exista voo programado. Confirme preço e disponibilidade antes de reservar.

## Implementação das APIs Sabre

A aplicação chama:

- OAuth: `POST /v2/auth/token`, com autenticação HTTP Basic e `grant_type=client_credentials`.
- Busca de voos: `POST /v1/offers/flightShop`, com token Bearer.

A visão geral e a especificação OpenAPI do Flight Shop indicam o endpoint OAuth Token Create v2 para essa API. A especificação também oferece suporte a `airlines.marketingAirlinesFilter.airlineCodes`. Esta implementação segue esse contrato específico do Flight Shop nos dois ambientes Sabre. Caso sua conta de produção tenha sido configurada para outro fluxo OAuth, confirme a versão de token exigida com a equipe responsável pela sua conta Sabre antes de publicar.

O filtro considera a **companhia comercializadora**, e não apenas a operadora. Assim, voos em codeshare comercializados pela LATAM também podem aparecer. A companhia operadora é identificada em cada trecho.

Documentação:

- [Sabre Flight Shop API v1](https://developer.sabre.com/rest-api/flightshop-api/v1)
- [Guia do Sabre Flight Shop API](https://developer.sabre.com/rest-api/flightshop-api/v1/help-documentation/user-guide.html)

## Publicar no Cloudflare Pages

### Opção A — conectar ao Git (recomendado)

1. Envie esta pasta para um repositório GitHub ou GitLab.
2. No Cloudflare, abra **Workers & Pages → Create → Pages → Connect to Git** e selecione o repositório.
3. Deixe o comando de build vazio (ou use `exit 0`) e defina a pasta de saída como `public`.
4. Adicione as variáveis de ambiente abaixo em **Settings → Variables and Secrets**. Cadastre o segredo do Sabre como variável secreta criptografada.
5. Publique. O Cloudflare Pages executará automaticamente as funções em `functions/api/*` junto com o site estático.

### Variáveis obrigatórias

| Variável | Exemplo | Descrição |
|---|---|---|
| `SABRE_CLIENT_ID` | seu client ID | Identificador OAuth do Sabre |
| `SABRE_CLIENT_SECRET` | valor secreto | Segredo OAuth do Sabre; armazene como secret |
| `SABRE_ENV` | `cert` ou `prod` | Ambiente Sabre; o padrão é `cert` |

### Variáveis opcionais

| Variável | Exemplo | Descrição |
|---|---|---|
| `SABRE_PCC` | `ABCD` | PCC enviado nas opções de processamento do Flight Shop, quando necessário |
| `LATAM_MARKETING_CODES` | `LA` | Códigos de companhias comercializadoras aceitos; o padrão é `LA` |
| `TURNSTILE_SITE_KEY` | chave pública | Ativa o Cloudflare Turnstile no formulário de busca |
| `TURNSTILE_SECRET_KEY` | valor secreto | Valida o token Turnstile na Pages Function; armazene como secret |

Para uma publicação pública, configure o Turnstile e considere habilitar limites de requisição no Cloudflare para proteger sua franquia de consultas Sabre. Sem o Turnstile, qualquer pessoa com acesso ao endereço Pages poderá chamar o endpoint de busca.

### Opção B — publicar pelo terminal

Requer Node.js 20+ e uma conta Cloudflare autorizada no Wrangler. Na pasta do projeto:

```bash
npm install
npx wrangler login
npm run check
npm run deploy
```

O comando publica o diretório `public` no projeto Pages `latam-jpa-connections` e inclui a pasta `functions` como Pages Functions. Na primeira publicação, se o projeto ainda não existir, crie-o no painel Cloudflare Pages ou execute `npx wrangler pages project create latam-jpa-connections` antes de `npm run deploy`.

## Testar a interface sem credenciais Sabre

Abra `preview.html` diretamente em um navegador, no computador ou celular. É uma demonstração interativa independente: informe qualquer código de destino de três letras, escolha uma data no calendário e envie a busca para ver dois exemplos de itinerários com conexão, incluindo um trecho em codeshare.

Os números dos voos, horários, datas e preços da demonstração são fictícios. A prévia **não** consulta o Sabre e não representa disponibilidade real.

## Executar os testes do backend

Com Node.js 20 ou superior, execute na pasta do projeto (não é necessário instalar pacotes para estes testes):

```bash
node --test tests/search.test.js
```

Os testes simulam os endpoints OAuth e Flight Shop do Sabre e verificam que JPA permanece como origem, que o filtro LATAM é enviado, que tarifas duplicadas são agrupadas, que a companhia operadora de codeshare é preservada e que códigos de destino inválidos são rejeitados.

## Executar localmente

Requisitos: Node.js 20 ou superior.

```bash
npm install
npx wrangler pages dev public
```

Copie `.dev.vars.example` para `.dev.vars` na raiz do projeto e preencha os valores (não envie esse arquivo ao Git):

```dotenv
SABRE_CLIENT_ID=seu-client-id
SABRE_CLIENT_SECRET=seu-client-secret
SABRE_ENV=cert
SABRE_PCC=ABCD
LATAM_MARKETING_CODES=LA
```

Depois, abra o endereço local informado pelo Wrangler.

## Observações de configuração

- O destino aceita um código IATA de três letras (por exemplo: `GRU`, `GIG`, `MIA`). O código é enviado como `airportCode`; prefira um código de aeroporto para resultados mais previsíveis.
- O filtro LATAM padrão é `LA`. Caso o conteúdo Sabre da sua conta deva incluir outros códigos comerciais do grupo LATAM, ajuste `LATAM_MARKETING_CODES` com uma lista separada por vírgulas após validar os códigos com sua equipe de conteúdo/distribuição.
- O Sabre permite até 1.000 ofertas por resposta do Flight Shop; a solicitação usa esse limite documentado. A API ainda pode retornar menos ofertas, conforme as fontes de conteúdo habilitadas e os critérios da busca.


## Identidade visual LATAM

A interface aplica uma adaptação do guia visual LATAM (janeiro de 2023): índigo como cor predominante, coral para chamadas de ação e destaques, branco como base e tipografia Trebuchet MS como alternativa quando LATAM Sans não estiver disponível. O projeto não incorpora nem redistribui arquivos proprietários de fonte ou logotipo. A aplicação continua identificada como ferramenta independente e não oficial.

Referência: [LATAM Airlines Brand Guide — Visual Identity](https://brand.marketinglatam.net/cms/wp-content/uploads/2022/10/Brand-Guide-Latam-Airlines-Enero-2023.pdf).
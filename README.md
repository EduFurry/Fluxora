# Fluxora

Aplicação web para substituir planilhas na coleta e na organização de dados.

Cada área de trabalho define as próprias **entidades** (Clientes, Produtos, Vendas…), os **campos** delas e os **formulários** de preenchimento. Tudo isso fica guardado como configuração: o sistema não cria uma tabela no banco para cada entidade.

> Projeto em desenvolvimento (MVP). O foco atual é a **manipulação de dados**: entrada pelos usuários, edição, exclusão e integridade dos registros.

## Funcionalidades

### Já implementado

- **Login** com sessão no banco, cookie HttpOnly e token assinado. Tentativas erradas são limitadas por conta e por IP. Não há cadastro público: a equipe de TI cria os usuários.
- **Áreas de trabalho.** Funcionam como pastas do OneDrive empresarial: cada uma tem um dono e nasce particular.
- **Configurações da área.** O dono muda o nome, a descrição e a cor da pasta. O menu de três pontinhos da pasta leva direto a elas e ao compartilhamento.
- **Compartilhamento.** O dono compartilha com pessoas específicas:
  - a **área inteira**, para ver ou editar;
  - uma **entidade**, só para ver;
  - um **formulário**, para ver e alterar os registros por ele. As entidades que o formulário usa ficam visíveis, sem edição, em um só nível.
- **Edição de entidades.** Os campos podem ser renomeados, adicionados ou ocultados.
- **Construtor de formulários.** Os campos são arrastados para linhas de uma grade de 12 colunas, com larguras de 1/4, 1/3, 1/2, 2/3, 3/4 ou inteira, e podem ter rótulo próprio.
- **Registros.** O formulário fica em cima e a tabela paginada embaixo. Clicar numa linha abre o registro para edição. A tabela usa os rótulos e a ordem do formulário.
- **Ordem e colunas da tabela.** Clicar no nome de uma coluna ordena todos os registros carregados, não só a página. Colunas podem ser ocultadas. As escolhas valem enquanto a aba estiver aberta.
- **Fluxos entre entidades.** Cada registro de uma entidade vira uma linha em outra, uma para uma. Exemplo: toda venda do varejo e do atacado aparece em Conferência, onde o financeiro marca se foi conferida. O dono escolhe:
  - **quando criar a linha:** ao cadastrar, quando o registro atender a uma regra ou só quando alguém enviar;
  - **quais colunas ela traz:** elas acompanham a origem e só mudam por lá;
  - **o que acontece se o registro mudar:** por exemplo, se o valor mudar, a situação volta para "Não conferida".
- **Integridade dos dados:**
  - **Identidade do campo:** cada campo tem uma chave UUID imutável. Renomear não afeta os dados.
  - **Excluir um campo** apenas o oculta. Os valores são preservados.
  - **Referências** entre registros são feitas pelo ID.
  - **Bloqueios:** o sistema não exclui um registro, nem uma entidade, enquanto outra entidade apontar para ele. Também não troca o tipo de um campo que já tem valores.
  - **Garantias do banco:** chaves estrangeiras `RESTRICT` e transações com trava contra edições simultâneas.

### Planejado

- **Integrações com APIs externas.** Fluxos configuráveis que buscam ou enviam dados para outros sistemas. Exemplo: ler pedidos da API do **WooCommerce** e, com um mapa de valores e etapas de processamento, gravá-los como registros de uma entidade.
- **Dashboards** montados a partir dos dados das entidades.
- **WhatsApp** integrado aos fluxos de dados, usando a biblioteca [Baileys](https://github.com/WhiskeySockets/Baileys).
- **Arquivos com tags**, guardados e organizados para facilitar a pesquisa.
- **Trava e chamado nos fluxos.** Um registro já conferido deixa de ser editável e só muda por um chamado, com o motivo.
- **Recursos de CRM e colaboração.**
- **Restauração de campos ocultos.**

## Tecnologias

| Camada | Tecnologia |
|---|---|
| Aplicação | Next.js 16 (App Router, Server Actions), React 19, TypeScript |
| Interface | Tailwind CSS v4, shadcn/ui (Base UI), Lucide, sonner, dnd-kit |
| Banco | MariaDB em Docker, Prisma 7 com `@prisma/adapter-mariadb` |
| Segurança | Argon2 (senhas), jose (token de sessão), zod (validação) |

## Como rodar localmente

Pré-requisitos: Node.js, Docker e um certificado HTTPS local. O script `dev` usa HTTPS; o certificado pode ser gerado com o [mkcert](https://github.com/FiloSottile/mkcert).

1. **Variáveis de ambiente.** Crie um `.env` na raiz. Ele é usado pelo Docker Compose e pelo Prisma e **nunca** deve ir para o Git.

   ```env
   DB_NAME=fluxora
   DB_ROOT_PASSWORD=
   DB_HOST=127.0.0.1
   DB_PORT=3307
   SESSION_SECRET=
   COOKIE_NAME=
   SESSION_DURATION=
   ARGON_SECRET=
   ```

2. **Banco de dados.** A porta fica publicada só em `127.0.0.1`.

   ```bash
   docker compose up -d db
   ```

3. **Dependências e schema.**

   ```bash
   npm install
   npx prisma db push
   npx prisma generate
   ```

4. **Servidor de desenvolvimento.** Ele sobe na porta 5500.

   ```bash
   npm run dev
   ```

5. **Primeiro usuário.**

   ```bash
   npm run usuario -- criar "Seu Nome" voce@empresa.com
   ```

### Scripts

| Comando | O que faz |
|---|---|
| `npm run dev` | Servidor de desenvolvimento (HTTPS, porta 5500) |
| `npm run build` | Gera o cliente do Prisma, compila para produção, com webpack, e aplica as migrações |
| `npm run migrar` | Aplica no banco do `.env` as migrações pendentes de `migration/` |
| `npm run start` | Servidor de produção |
| `npm run format` | Formata o código com Prettier |
| `npm run usuario` | Cadastro de usuários pela TI (veja abaixo) |

### Usuários

Não há tela de cadastro. A equipe de TI usa o script, que pede a senha sem mostrá-la (ou gera uma):

```bash
npm run usuario -- criar "Nome Completo" email@empresa.com
npm run usuario -- senha email@empresa.com       # troca a senha e encerra as sessões
npm run usuario -- desativar email@empresa.com   # retira o acesso e encerra as sessões; os dados ficam
npm run usuario -- reativar email@empresa.com
npm run usuario -- listar
```

Com `--sql`, ele escreve os comandos em vez de acessar o banco. É assim que se usa em produção.

## Publicar na Hostinger, com DNS na Cloudflare

Vale para os planos web e cloud. O hPanel instala, compila e publica o app sozinho, em `domains/<domínio>/hbuilds/current/nodejs`, fora da pasta pública. Não copie o projeto para `public_html` nem escreva o `.htaccess` à mão: a Hostinger gera esse arquivo e o refaz nos deploys.

### 1. Banco

1. No hPanel, crie o banco e o usuário dele. Na senha, use só letras e números: `$` e `#` têm outro sentido em arquivos `.env`.
2. No computador, gere a estrutura e importe o arquivo no banco, pelo hPanel ou pelo phpMyAdmin:

   ```bash
   npx prisma migrate diff --from-empty --to-schema prisma/schema.prisma --script -o fluxora.sql
   ```

3. O usuário do banco precisa de acesso total (*Full access*) nos deploys com migração nova. Nos outros, basta leitura e escrita (*Read and write*): o app não altera a estrutura.

### 2. Aplicação

1. Crie um site do tipo **Node.js** importando este repositório, com **Node.js 24**. O hPanel detecta o Next.js, o build (`npm run build`) e a saída (`.next`). O build usa webpack porque a Hostinger recusa conexões locais (`ECONNREFUSED 127.0.0.1`), e o Turbopack precisa delas para processar o CSS.
2. Preencha as variáveis, que vêm do `.env.example`:

   | Variável | Valor |
   |---|---|
   | `DB_HOST`, `DB_PORT` | `127.0.0.1` (não `localhost`) e `3306` |
   | `DB_NAME`, `DB_USER`, `DB_PASSWORD` | os criados no hPanel |
   | `SESSION_SECRET`, `ARGON_SECRET` | um valor novo para cada: `openssl rand -base64 48` |
   | `COOKIE_NAME`, `SESSION_DURATION` | ex.: `fluxora_sessao` e `604800000` (7 dias) |

   Guarde o `ARGON_SECRET` num cofre de senhas. Sem ele, nenhuma senha cadastrada volta a funcionar.
3. Desligue as prévias de pull request (*Turn off pull request previews*). Elas compilam o código de quem abre o pull request na sua conta, e a Hostinger não informa se isso inclui pessoas de fora.

### 3. Primeiro usuário

Crie no computador um `.env.producao` só com o `ARGON_SECRET` da produção (o Git ignora o arquivo) e rode:

```bash
npm run usuario -- criar "Nome Completo" email@empresa.com --sql --env .env.producao
```

Cole o resultado na aba **SQL** do phpMyAdmin. As outras operações funcionam do mesmo jeito. Não leve os usuários do banco local para a produção.

### 4. Cloudflare

1. **DNS:** aponte o domínio (`A`) para o IP da hospedagem e o `www` (`CNAME`) para o domínio.
2. **Certificado:** crie um em *SSL/TLS → Origin Server* e importe no hPanel, em *Security → SSL → Import SSL* (remova antes o que já estiver instalado). Deixe a validade em 15 anos: a Hostinger não renova certificados importados. O gratuito da Hostinger precisa do domínio apontado para ela para se renovar e, com o proxy ligado, ele aponta para a Cloudflare.
3. **Proxy:** ligue a nuvem laranja nos dois registros e escolha o modo **Full (strict)**. Nunca use *Flexible*: o trecho até a Hostinger ficaria sem criptografia.
4. **HTTPS e `www`:** ligue *Always Use HTTPS* e redirecione o `www` para o domínio (*Rules → Redirect Rules*). Cada endereço rodaria um processo separado do app.
5. **Limite de requisições:** em *Security → WAF → Rate limiting rules*, bloqueie quem passar de 10 requisições em 10 segundos no caminho `/api/usuario`. O app já limita as tentativas; esta regra barra o excesso antes de chegar nele.
6. **Desligue** a *Email Address Obfuscation*, na Cloudflare, e a CDN da Hostinger. A primeira altera o HTML das telas que mostram e-mails. Com a segunda, todos parecem vir dos mesmos IPs, e o limite de tentativas passaria a valer para todos juntos.

### 5. Conferir

- O log do build mostra o commit enviado e `Next.js … (webpack)`. Se mostrar `(Turbopack)`, a versão publicada é antiga.
- `https://<domínio>/.env` e `https://<domínio>/package.json` não abrem.
- Depois de entrar, `SELECT ip FROM sessao ORDER BY criado_em DESC LIMIT 1` mostra o **seu** IP. Se vier nulo ou de outra pessoa, o limite por IP não está funcionando (o limite por conta continua).
- Se o login responder "Não foi possível entrar agora", confira as variáveis `DB_*`. O motivo fica nos *Runtime Logs*.
- O backup automático está ligado no hPanel: no Fluxora, exclusões são definitivas.

### Atualizações

Um `git push` na branch conectada, no repositório ligado à Hostinger, publica a versão nova. O fim do build aplica no banco os arquivos novos de `migration/`. Se algum falhar, o build falha.

Toda mudança no `schema.prisma` precisa de um arquivo novo na pasta:

1. Gere a diferença:

   ```bash
   git show <commit publicado>:prisma/schema.prisma > anterior.prisma
   npx prisma migrate diff --from-schema anterior.prisma --to-schema prisma/schema.prisma --script
   ```

2. Salve em `migration/NNN-nome.sql`, com o próximo número. Nunca altere um arquivo já publicado.
3. Deixe-o repetível (`IF NOT EXISTS`, `IF EXISTS`): o banco não desfaz um `CREATE` nem um `ALTER` se o arquivo parar no meio. Leia o SQL: um `DROP` apaga dados.
4. Termine com o registro: ``INSERT IGNORE INTO `migracao` (`nome`) VALUES ('NNN-nome.sql');``

Se o log do build mostrar `Migração não concluída`:

- **`denied to user`:** mude o acesso do usuário do banco para *Full access* e publique de novo.
- **`não foi possível conectar`:** o build não alcança o banco. Importe os arquivos novos pelo phpMyAdmin, defina a variável `MIGRACAO=manual` no hPanel e publique de novo. Com ela, o build não aplica nem confere nada: toda migração passa a ser importada à mão, antes do deploy.

A pasta também pode ter cópias do banco e o `contas.sql`, com e-mails e senhas (hash). O Git só aceita dela os arquivos numerados.

## Estrutura

```
migration/           # SQL aplicado no banco pelo build, em ordem
prisma/
  schema.prisma      # fonte da verdade do banco
  migracoes/         # scripts que transformam dados existentes
scripts/
  migrar.mjs         # aplica as migrações de migration/
  usuario.mjs        # cadastro de usuários pela TI
src/
  app/
    actions/         # Server Actions (entidades, formulários, registros)
    api/             # rotas HTTP (login)
    dashboard/       # telas autenticadas
    login/
  components/        # componentes de interface
  lib/
    schemas/         # validações zod
    acesso.ts        # permissões por área, entidade e formulário
    calculos.ts      # colunas calculadas: as contas de um registro
    fluxos.ts        # o que muda em outras entidades: linhas dos fluxos e totais
    integridade.ts   # transações, travas e checagem de referências
    limite-login.ts  # limite de tentativas de login
    notificacoes.ts  # avisos do que acontece nas entidades e nos fluxos
    session.ts       # sessão e cookie
    somas.ts         # colunas calculadas: somas de outra entidade
```

## Modelo de dados

- **Definição dos dados:**
  - `entidade`;
  - `campo_entidade`, em que a `chave` UUID identifica o campo e a `configuracao` guarda formato, opções e cálculo.
- **Apresentação:**
  - `formulario`;
  - `campo_formulario`, que guarda rótulo, linha, ordem e largura.
- **Dados:**
  - `registro`, com os valores em JSON indexados pela chave do campo;
  - `registro_relacionamento`, com os vínculos entre registros pelo ID;
  - `registro_indice`, com a cópia indexável dos valores de campos únicos ou indexados.
- **Fluxos entre entidades:**
  - `fluxo`, com as duas entidades e a configuração;
  - `fluxo_registro`, que liga cada registro da origem à linha dele no destino.
- **Notificações:**
  - `regra_notificacao`, com o que avisa em cada entidade;
  - `notificacao`, com o que aconteceu e até quando guardar;
  - `leitura_notificacao`, com quem já viu.
- **Acesso:**
  - `espaco_trabalho`;
  - `membro_espaco`;
  - `compartilhamento_entidade`;
  - `compartilhamento_formulario`;
  - `sessao`;
  - `tentativa_login`.
- **Controle:**
  - `migracao`, com os arquivos de `migration/` já aplicados.

### Migrações de dados

As mudanças que só alteram a estrutura usam `npx prisma db push` no banco local e um arquivo em `migration/` na produção (veja "Atualizações").

As que transformam dados existentes têm um script em `prisma/migracoes/`, que deve rodar **antes** do `db push`. Os scripts simulam por padrão e só gravam com `--aplicar`, numa transação única com conferência:

```bash
node prisma/migracoes/001-chaves-uuid.mjs            # simulação
node prisma/migracoes/001-chaves-uuid.mjs --aplicar  # grava
```

O script `003-sim-nao-para-opcao.mjs` troca os campos Sim/Não por listas de opções. Rode-o antes de publicar a versão que traz as listas, se houver algum campo desse tipo:

```sql
SELECT COUNT(*) FROM campo_entidade WHERE tipo = 'booleano';
```

Para usar outro banco, informe o arquivo de variáveis com `--env <arquivo>`.

## Licença

[MIT](LICENSE)

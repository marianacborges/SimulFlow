# Planilha de usuários: a mesma conta e os mesmos dados em todos os aparelhos

As **contas** e os **dados do projeto** (OPs, FAs, obras, itens, materiais, laudos, histórico…) ficam numa
planilha Google, separada da planilha da Presença. Assim a mesma conta entra em qualquer aparelho, e o que
for alterado num aparelho aparece nos outros.

- A planilha guarda login, nome e a conta em código. O cadastro não tem e-mail.
- A senha fica só como hash: nunca aparece legível.
- Usuários são criados e alterados só pelo SimulFlow (Usuários e permissões); a planilha recebe tudo sozinha.

## 1. Criar a planilha e o script

1. Em <https://sheets.google.com>, crie uma planilha em branco, por exemplo "SimulFlow — Usuários".
2. Abra **Extensões › Apps Script**.
3. No `Código.gs`, apague tudo e cole o conteúdo de `apps-script/contas/Contas.gs` e, logo abaixo, o de
   `apps-script/contas/Dados.gs`. Também pode colar o arquivo combinado com os dois.
4. Opcional: em **Configurações do projeto**, mostre o `appsscript.json` e cole `apps-script/contas/appsscript.json`.
5. Salve. Escolha a função `menuPrepararContas` e clique em **Executar**.
   - Aceite a autorização: Avançado › Acessar › Permitir.
   - Isso cria as abas **Usuários** e **Acessos**, protegidas.
6. **Implantar › Nova implantação › App da Web**, com **Executar como: Eu** e **Quem pode acessar:
   Qualquer pessoa**. Copie a URL que termina em `/exec`.
7. Recarregue a planilha e use **SimulFlow Contas › 2. Gerar token de acesso…** com o perfil **admin**.
   Copie o token, que começa com `sfc_`.

## 2. Conectar o seu aparelho (host)

Em **Usuários e permissões › Planilha de usuários › Conectar**, cole a URL e o token admin. As contas
deste aparelho sobem para a planilha, e a lista de acessos aparece.

## 3. Token de leitura, embutido no site

Com ele, qualquer aparelho entra com usuário e senha, sem configurar nada.

1. Na planilha, use **SimulFlow Contas › 2. Gerar token de acesso…** com o perfil **leitura**
   (ou, no SimulFlow, **Usuários e permissões › Planilha de usuários › Novo acesso › Leitura**).
2. Coloque a URL `/exec` e esse token em `config/app.json`:

   ```json
   "planilhaUsuarios": { "url": "https://script.google.com/macros/s/…/exec", "token": "sfc_…" }
   ```

Com o site publicado, um aparelho novo:
- já abre na tela **Entrar**, porque as contas chegam da planilha na abertura;
- se a planilha não responder a tempo, mostra **Primeiro acesso**. Nesse caso, **Já tenho conta** pede só
  usuário e senha;
- busca as contas mais novas a cada login.

O que o token de leitura pode fazer:

| Ação | Token de leitura (site) | Token admin (host) |
| --- | --- | --- |
| Ler as contas e entrar | sim | sim |
| Trocar a **própria** senha (provando a senha atual) | sim | sim |
| Criar, editar ou desativar contas | não | sim |
| Criar e revogar acessos | não | sim |

A troca da própria senha, seja a obrigatória depois da senha provisória ou a de **Alterar minha senha**, vai
para a planilha. Para isso, a planilha guarda na coluna **Verificador** um código da senha (SHA-256 de
`login:senha`), que nunca sai pela API. O verificador é gravado quando o host define uma senha provisória
ou entra no próprio aparelho. Se uma conta antiga ainda não tiver verificador, o host define uma senha
provisória nova.

## 4. Dados do projeto em todos os aparelhos

A planilha tem também as abas **Dados** (um registro por linha, em código) e **Sessões**. Elas são
criadas sozinhas na primeira vez que o código novo roda.

- **Quem salva:** o aparelho do host, com o token admin, e qualquer pessoa que entre com usuário e senha.
  Ao entrar, o aparelho abre uma **sessão** de 30 dias (renovada com o uso), provando a senha com o
  verificador. Ao sair, a sessão é encerrada.
- **Como funciona:** o aparelho continua trabalhando com a cópia do navegador, rápido e também sem internet.
  - Cada alteração vai para a planilha em segundos, só o registro alterado.
  - A cada 15 segundos, e ao voltar para a janela, o aparelho traz o que os outros mudaram.
  - Sem internet, as alterações ficam numa fila e são enviadas quando a conexão volta.
  - Se dois aparelhos mudarem o mesmo registro, vale a última gravação.
- **Primeira vez de cada aparelho:**
  - Planilha vazia: os dados do aparelho vão para a planilha.
  - Aparelho só com a demonstração, ou sem dados: passa a mostrar os dados da planilha.
  - Aparelho do host com dados diferentes dos da planilha: o sistema pergunta qual versão vale.
    "Enviar os deste aparelho" substitui os dados para todos.
- **Indicador:** no rodapé da barra lateral aparece um destes avisos:
  - **Dados salvos na planilha**;
  - **Salvando na planilha…**;
  - **Sem conexão · N a enviar**;
  - **Dados só neste aparelho**: ninguém entrou ainda, ou a planilha não está configurada.
- **Conta antiga sem verificador:** a conta não abre sessão, e o aviso pede uma senha provisória nova ao host.
  Se for a conta do host, basta sair e entrar de novo no aparelho conectado com o token admin.

As contas não passam pela aba Dados: continuam na aba Usuários.

## Segurança

O token de leitura fica visível no código público do site. Com ele, qualquer pessoa consegue ler a lista
de usuários (login e nome) e os hashes das senhas (PBKDF2, 120 000 iterações), mas não consegue gravar nada
nem ler os dados do projeto. Os dados só são lidos e gravados com uma sessão aberta com usuário e senha, ou com
o token admin do host. Quem tem uma conta ativa pode ler e gravar os dados pela planilha. As permissões por
aba valem nas telas do SimulFlow. Desativar a conta corta o acesso na hora.
Use senhas fortes. Se precisar trocar o token, revogue-o em **Usuários e permissões › Planilha de
usuários**, gere outro e atualize o `config/app.json`. Os tokens ficam na aba Acessos só como hash.

## Testar sem conta Google

```bash
node tools/simulflow.js emular-planilha 8791 --contas
```

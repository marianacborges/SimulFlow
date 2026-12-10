# Sincronização dos dados (Supabase)

Com a sincronização ligada, uma alteração feita num aparelho aparece nos outros em poucos segundos:
OPs, FAs, obras, itens, estoque, ensaios, notificações e histórico. As **contas** (usuário e senha)
continuam na planilha de usuários ([usuarios.md](usuarios.md)), e a **Presença** continua na
planilha da Presença ([presenca.md](presenca.md)).

## Como funciona

1. **Local primeiro.** O SimulFlow sempre lê e grava no próprio aparelho. Por isso abre na hora e
   funciona sem internet. A nuvem é uma cópia que se mantém em dia.
2. **Uma linha por equipe.** No Supabase, a tabela `sf_equipes` guarda todos os dados da equipe num
   campo JSON, com um **número de versão** que sobe a cada gravação.
3. **Gravação com versão.** O aparelho só grava se a versão na nuvem ainda for a que ele viu. Se outro
   aparelho gravou antes, ele busca a versão nova, **junta as duas** e tenta de novo.
4. **Junção registro a registro** (`js/data/sync-merge.js`), comparando com a última versão em comum:
   - registro novo em qualquer aparelho entra;
   - o mesmo registro editado nos dois aparelhos: vale a alteração mais recente;
   - registro apagado num lado e editado no outro: a edição vence;
   - FAs criadas ao mesmo tempo com o mesmo número: a mais antiga fica com o número, a outra
     recebe o próximo número livre;
   - quando o host substitui todos os dados (*Restaurar dados de exemplo*, *Limpar dados* ou
     *Importar JSON*), os dados dele substituem os da nuvem, sem junção.
5. **Quando sincroniza:** logo depois de cada alteração, ao receber o aviso em tempo real do
   Supabase, ao voltar para a tela, quando a internet volta e numa consulta leve a cada 20 segundos.

O indicador no rodapé da barra lateral mostra a situação: *Sincronizado*, *Sincronizando…*,
*Alterações a enviar*, *Sem internet · salvo no aparelho* ou *Erro na sincronização*. Um clique nele
sincroniza na hora.

**Primeira vez num aparelho:** os dados do aparelho são **juntados** aos da nuvem (nada é
descartado). Uma cópia de como estavam fica guardada no navegador (`simulflow.nuvem.copia-antes`).

## Configuração (`config/app.json › nuvem`)

| Campo | O que é |
| --- | --- |
| `url` | Endereço do projeto Supabase |
| `chave` | Chave pública (anon) do projeto |
| `equipe` | Código da equipe (`sfe_…`) |
| `intervaloSegundos` | Intervalo da consulta de segurança (padrão 20) |

Sem o bloco `nuvem`, o SimulFlow volta a guardar os dados só no aparelho.

## Segurança

- A tabela não pode ser lida nem gravada direto: o RLS está ligado e não há permissões para a chave
  pública. Só as funções `sf_ler`, `sf_versao` e `sf_gravar` acessam os dados, e todas exigem o
  código da equipe. O banco guarda só o hash SHA-256 do código.
- **Limite do protótipo:** o código da equipe está no `config/app.json`, que é público. Quem ler o
  código do site consegue ler e gravar os dados. Para uso real, troque por login no servidor
  (Supabase Auth) e regras de acesso por usuário.

## Banco de dados

O SQL completo está em [`supabase/schema.sql`](../supabase/schema.sql). Para criar outra equipe,
rode no SQL Editor do Supabase (trocando o código) e coloque o mesmo código em `config/app.json`:

```sql
insert into public.sf_equipes (codigo_hash, nome) values (public.sf_hash('sfe_SEU_CODIGO'), 'SimulFlow');
```

## Testes

`testes/sincronia.test.js` testa a junção e dois aparelhos sincronizando com uma nuvem falsa em
memória: alterações nos dois aparelhos sem internet, volta da internet e FAs com o mesmo número.

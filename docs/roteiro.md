# Materiais e processos do item (por peça)

Caminho: **Projetos/Obras › Projeto › Novo item** (ou editar o item) › **Processos** e **Materiais**.

- **Materiais (por peça):** até 15 por item.
  - O nome é livre, com sugestões do Almoxarifado.
  - Se o material não estiver cadastrado lá, fica sinalizado: no formulário, na lista de itens e na
    tabela de materiais.
  - Cada material diz em que processo é gasto. Sem processo, ele sai do estoque quando a peça fica
    pronta.
- **Processos (etapas da peça):** vêm primeiro no formulário. São as etapas da aba Produção por onde
  cada peça passa (ex.: Soldagem, Montagem, Pintura).
  - Cada processo tem a etapa, uma descrição **opcional** (sem ela, vale o nome da etapa), quantidade
    **opcional** (ex.: 15 lastros) e se exige inspeção.
- **Peças:** com processos, a quantidade prevista do item é o número de peças (ex.: 8). A unidade dá
  o nome da peça (ex.: "estaca" → "Estaca nº 1", "Estaca nº 2"…).

**Exemplo:** item EST-01, 8 estacas.

| Material (por estaca) | Quantidade | Gasto em |
| --- | --- | --- |
| Ponteira | 1 | Soldar ponteira |
| Arame de solda | 0,5 kg | Soldar ponteira |
| Lastro | 15 | Encher lastros |
| Tinta | 0,25 | (peça pronta) |

| Processo | Etapa | Quantidade | Inspeção |
| --- | --- | --- | --- |
| Soldar ponteira | Soldagem | — | não |
| Encher lastros | Lastro | 15 lastros | não |
| Soldar olhal | Soldagem | — | sim |

Ao registrar **"Soldar ponteira" na Estaca nº 3**, o estoque de ponteiras passa de 8 para 7 e o
arame diminui 0,5 kg.

## Página do roteiro

Cada item tem a sua página: **Projetos/Obras › projeto › clique no código do item** (ou no botão
**Roteiro**). A busca do topo também abre essa página ao clicar num item. Ela mostra:
- os cartões: peças prontas, processos concluídos, aguardando inspeção e materiais sem cadastro;
- o **último registro de cada peça**: o processo, a situação (ex.: Concluído), quem registrou, quando e
  o próximo processo que falta;
- a grade peças × processos, onde dá para registrar direto;
- a tabela de materiais;
- o quadro opcional de **Observações**, para explicar como a obra está seguindo, combinados e
  pendências. Ele grava quem escreveu e quando, e pode ser preenchido por quem edita itens ou
  registra na Produção.

## Onde fica cada parte

| Aba | O que faz |
| --- | --- |
| **Projetos/Obras** | Cadastro dos materiais e processos no item. A lista de itens mostra quantos processos e materiais o item tem, avisa material não cadastrado e abre a página do roteiro (código do item ou botão **Roteiro**). |
| **Produção › Fabricação** | O operador escolhe o item e toca na célula (peça × processo) para registrar. Se o processo tem quantidade, dá para informar outra (ex.: 14 lastros), e os materiais do processo saem na mesma proporção. |
| **Qualidade › Inspeções de OPs** | Lista os processos aguardando inspeção, para aprovar ou reprovar. |
| **Almoxarifado** | Coluna "A consumir (itens)" e o cartão "Faltam para os itens". |

## Regras

- **Ordem livre:** os processos podem ser registrados em qualquer ordem.
- **Material cadastrado:** sai do estoque ao concluir o processo dele. Se o estoque não cobre, o
  registro é recusado. Se o estoque fica abaixo do mínimo, o Almoxarifado e o PCP recebem um aviso.
- **Material não cadastrado:** a quantidade fica registrada, sinalizada, sem mexer em estoque. Se
  depois ele for cadastrado no Almoxarifado com o mesmo nome, passa a ser baixado normalmente.
- **Inspeção (por processo):** o processo que exige inspeção fica *aguardando inspeção* até a
  Qualidade aprovar. Se for reprovado, precisa ser refeito, e o novo registro gasta material de novo.
- **Avanço do item:** é o número de peças prontas, ou seja, peças com todos os processos concluídos.
  O botão de avanço manual dá lugar ao botão **Roteiro**. Itens sem processos também têm o botão **Roteiro**, ao lado de **Avanço**.
- **Quem fez:** ao concluir um processo, escolhe-se quem fez: um usuário do sistema ou um colaborador da
  Presença (presentes hoje e os demais cadastrados). Vem marcado quem está logado. A página mostra
  "feito por" essa pessoa e o detalhe guarda também quem registrou no sistema.
- **Etapa "Concluído":** toda obra tem essa etapa fixa, sempre a última do quadro da Produção. Quando o
  item fica 100% pronto (todas as peças prontas, ou o avanço manual no total), ele vai sozinho para
  "Concluído". Se um registro for desfeito, volta para a etapa em que estava. Ela não pode ser usada
  como processo, nem renomeada ou mudada de lugar.
- **Desfazer:** um registro feito por engano pode ser desfeito, com justificativa, e os materiais
  voltam ao estoque. Não dá para tirar do item um processo que já tem registros.
- **Quem pode:**
  - os materiais e processos são cadastrados por quem edita os itens (Projetos/Obras);
  - os registros são feitos pela Produção ou pelo supervisor da etapa;
  - a inspeção é feita pela Qualidade.

Código: `js/data/acoes/roteiro.js`, `js/data/regras.js`, `js/componentes/item-acoes.js` (formulário)
e `js/componentes/roteiro.js` (grade). Testes: `testes/roteiro.test.js`.

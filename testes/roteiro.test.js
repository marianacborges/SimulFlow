// Roteiro do item: processos e materiais por peça. Concluir um processo numa peça baixa os materiais dele no
// Almoxarifado (material não cadastrado fica só sinalizado), desfazer devolve, inspeção aprova ou reprova e o
// avanço do item passa a ser o número de peças prontas.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { definirConfig } from '../js/core/config.js';
import { criarStore } from '../js/data/store.js';
import { criarAdaptadorMemoria } from '../js/data/adapters/local.js';
import { criarAcoes } from '../js/data/acoes/index.js';
import { resumoRoteiro, materiaisDoItem, situacaoProcesso } from '../js/data/regras.js';

const lerJSON = f => JSON.parse(fs.readFileSync(new URL('../config/' + f, import.meta.url), 'utf8'));
definirConfig({ app: lerJSON('app.json'), abas: lerJSON('abas.json'), campos: lerJSON('campos.json') });

const permissoes = (producao, qualidade = 'ver') => ({ projetos: 'ver', producao, qualidade, almoxarifado: 'ver', pcp: 'ver', programacao: 'ver' });
const usuarios = [
  { id: 'host', login: 'host', nome: 'Host', host: true, ativo: true },
  { id: 'op', login: 'operador', nome: 'Operador', area: 'Produção', ativo: true, permissoes: permissoes('editar'), funcoes: [] },
  { id: 'qa', login: 'qualidade', nome: 'Inspetora', area: 'Qualidade', ativo: true, permissoes: permissoes('ver', 'editar'), funcoes: [] },
];

function cenario() {
  const store = criarStore(criarAdaptadorMemoria({
    usuarios,
    obras: [{ id: 'o', nome: 'Estaca Torpedo', parentId: null, arquivado: false }],
    etapas: [{ id: 'e-solda', obraId: 'o', nome: 'Soldagem', area: 'Produção', arquivado: false, ordem: 0 }, { id: 'e-lastro', obraId: 'o', nome: 'Lastro', area: 'Produção', arquivado: false, ordem: 1 }],
    materiais: [
      { id: 'm-ponteira', codigo: 'PNT', nome: 'Ponteira', unidade: 'un', estoque: 8, minimo: 2 },
      { id: 'm-arame', codigo: 'ARM', nome: 'Arame de solda', unidade: 'kg', estoque: 10, minimo: 1 },
      { id: 'm-lastro', codigo: 'LST', nome: 'Lastro', unidade: 'un', estoque: 200, minimo: 0 },
      { id: 'm-tinta', codigo: 'TNT', nome: 'Tinta', unidade: 'l', estoque: 5, minimo: 0 },
    ],
    config: { contadores: { fa: 0 } },
  }));
  store.carregar();
  let atual = usuarios[0];
  const acoes = criarAcoes(store, () => atual);
  return { store, acoes, como: id => { atual = usuarios.find(u => u.id === id); } };
}

const roteiroEstaca = {
  processos: [
    { id: 'p-ponteira', nome: 'Soldar ponteira', etapaId: 'e-solda', quantidade: '', exigeInspecao: 'nao' },
    { id: 'p-olhal', nome: 'Soldar olhal', etapaId: 'e-solda', quantidade: '', exigeInspecao: 'sim' },
    { id: 'p-lastro', nome: 'Encher lastros', etapaId: 'e-lastro', quantidade: 15, unidade: 'lastros', exigeInspecao: 'nao' },
  ],
  materiais: [
    { nome: 'Ponteira', qtdPorPeca: 1, processoId: 'p-ponteira' },
    { nome: 'arame de solda', qtdPorPeca: 0.5, processoId: 'p-ponteira' },
    { nome: 'Lastro', qtdPorPeca: 15, processoId: 'p-lastro' },
    { nome: 'Olhal forjado', qtdPorPeca: 1, unidade: 'un', processoId: 'p-olhal' },
    { nome: 'Tinta', qtdPorPeca: 0.25 },
  ],
};

function itemEstaca(acoes, extra = {}) {
  return acoes.itens.salvarItem({ obraId: 'o', codigo: 'EST-01', descricao: 'Estaca torpedo', previsto: 8, unidade: 'estaca', prazo: '2026-12-31', ...roteiroEstaca, ...extra });
}

test('Novo item com processos e materiais: material não cadastrado fica sinalizado', () => {
  const { store, acoes } = cenario();
  const item = itemEstaca(acoes);
  assert.equal(item.processos.length, 3);
  assert.equal(item.materiais.find(m => m.nome === 'arame de solda').materialId, 'm-arame', 'acha pelo nome, sem diferenciar maiúsculas');
  assert.equal(item.materiais.find(m => m.nome === 'Olhal forjado').materialId, null, 'não cadastrado no Almoxarifado');
  const lista = materiaisDoItem(item, [], store.todos('materiais'));
  assert.equal(lista.find(l => l.linha.nome === 'Ponteira').necessario, 8);
  assert.equal(lista.find(l => l.linha.nome === 'Olhal forjado').material, null);
  assert.throws(() => acoes.itens.salvarItem({ ...roteiroEstaca, obraId: 'o', codigo: 'X', previsto: 2.5, prazo: '2026-12-31' }), /número inteiro/);
  const muitos = Array.from({ length: 16 }, (_, i) => ({ nome: 'M' + i, qtdPorPeca: 1 }));
  assert.throws(() => acoes.itens.salvarItem({ obraId: 'o', codigo: 'Y', previsto: 1, prazo: '2026-12-31', processos: roteiroEstaca.processos, materiais: muitos }), /No máximo 15 materiais/);
});

test('concluir "Soldar ponteira" na estaca nº 3 baixa 1 ponteira e o arame (8 → 7); desfazer devolve', () => {
  const { store, acoes, como } = cenario();
  const item = itemEstaca(acoes);
  como('op');
  const ex = acoes.roteiro.concluirProcesso({ itemId: item.id, processoId: 'p-ponteira', peca: 3 });
  assert.equal(store.obter('materiais', 'm-ponteira').estoque, 7);
  assert.equal(store.obter('materiais', 'm-arame').estoque, 9.5);
  assert.equal(ex.status, 'concluída');
  assert.throws(() => acoes.roteiro.concluirProcesso({ itemId: item.id, processoId: 'p-ponteira', peca: 3 }), /já foi registrado na Estaca nº 3/);
  assert.throws(() => acoes.itens.atualizarAvanco({ id: item.id, realizado: 1, turno: 'manhã' }), /vem do roteiro/);
  acoes.roteiro.desfazerProcesso({ id: ex.id, nota: 'Lançado na estaca errada' });
  assert.equal(store.obter('materiais', 'm-ponteira').estoque, 8);
  assert.equal(situacaoProcesso(store.todos('execucoes'), item.id, 'p-ponteira', 3), 'pendente');
});

test('processo quantificado: 14 lastros em vez de 15 baixa 14; olhal não cadastrado não mexe no estoque', () => {
  const { store, acoes, como } = cenario();
  const item = itemEstaca(acoes);
  como('op');
  acoes.roteiro.concluirProcesso({ itemId: item.id, processoId: 'p-lastro', peca: 1, quantidade: 14 });
  assert.equal(store.obter('materiais', 'm-lastro').estoque, 186);
  const olhal = acoes.roteiro.concluirProcesso({ itemId: item.id, processoId: 'p-olhal', peca: 1 });
  assert.equal(olhal.status, 'aguardando inspeção');
  assert.deepEqual(olhal.consumo.map(c => [c.nome, c.semCadastro]), [['Olhal forjado', true]]);
});

test('peça pronta: materiais sem processo saem no fim; avanço do item = peças prontas; inspeção reprovada é refeita', () => {
  const { store, acoes, como } = cenario();
  const item = itemEstaca(acoes);
  como('op');
  acoes.roteiro.concluirProcesso({ itemId: item.id, processoId: 'p-ponteira', peca: 2 });
  acoes.roteiro.concluirProcesso({ itemId: item.id, processoId: 'p-lastro', peca: 2 });
  const olhal = acoes.roteiro.concluirProcesso({ itemId: item.id, processoId: 'p-olhal', peca: 2 });
  assert.equal(store.obter('materiais', 'm-tinta').estoque, 5, 'peça ainda não pronta (olhal aguardando inspeção)');
  assert.equal(store.obter('itens', item.id).realizado, 0);
  assert.throws(() => acoes.roteiro.inspecionarProcesso({ id: olhal.id, resultado: 'aprovada' }), /Somente a Qualidade/);
  como('qa');
  acoes.roteiro.inspecionarProcesso({ id: olhal.id, resultado: 'reprovada', nota: 'Porosidade na solda' });
  como('op');
  const refeito = acoes.roteiro.concluirProcesso({ itemId: item.id, processoId: 'p-olhal', peca: 2 });
  como('qa');
  acoes.roteiro.inspecionarProcesso({ id: refeito.id, resultado: 'aprovada' });
  assert.equal(store.obter('materiais', 'm-tinta').estoque, 4.75, 'tinta (sem processo) saiu quando a peça ficou pronta');
  assert.equal(store.obter('itens', item.id).realizado, 1, 'avanço do item = 1 peça pronta');
  const r = resumoRoteiro(store.obter('itens', item.id), store.todos('execucoes'));
  assert.equal(r.pecasProntas, 1); assert.equal(r.total, 24);
  // estoque insuficiente bloqueia
  como('host');
  acoes.itens.salvarItem({ id: item.id, obraId: 'o', codigo: 'EST-01', previsto: 9, prazo: '2026-12-31', ...roteiroEstaca, processos: store.obter('itens', item.id).processos, materiais: store.obter('itens', item.id).materiais });
  como('op');
  for (let p = 3; p <= 9; p++) acoes.roteiro.concluirProcesso({ itemId: item.id, processoId: 'p-ponteira', peca: p });
  assert.equal(store.obter('materiais', 'm-ponteira').estoque, 0);
  assert.throws(() => acoes.roteiro.concluirProcesso({ itemId: item.id, processoId: 'p-ponteira', peca: 1 }), /Estoque insuficiente de Ponteira/);
  assert.ok(store.todos('eventos').some(e => e.tipo === 'estoque' && e.descricao.includes('Ponteira')));
});

test('não remove processo que já tem registros; só a Produção registra', () => {
  const { store, acoes, como } = cenario();
  const item = itemEstaca(acoes);
  como('qa');
  assert.throws(() => acoes.roteiro.concluirProcesso({ itemId: item.id, processoId: 'p-ponteira', peca: 1 }), /Somente a Produção/);
  como('op');
  acoes.roteiro.concluirProcesso({ itemId: item.id, processoId: 'p-ponteira', peca: 1 });
  como('host');
  const it = store.obter('itens', item.id);
  assert.throws(() => acoes.itens.salvarItem({ id: it.id, obraId: 'o', codigo: it.codigo, previsto: 8, prazo: it.prazo, processos: it.processos.filter(p => p.id !== 'p-ponteira'), materiais: it.materiais.filter(m => m.processoId !== 'p-ponteira') }), /já tem registros/);
});

test('observações do roteiro: Produção ou quem edita itens escreve; vazio apaga; Qualidade não', () => {
  const { store, acoes, como } = cenario();
  const item = itemEstaca(acoes);
  como('op');
  acoes.roteiro.salvarObservacoes({ itemId: item.id, texto: '  Estacas 1 a 3 liberadas para pintura.  ' });
  const obs = store.obter('itens', item.id).observacoesRoteiro;
  assert.equal(obs.texto, 'Estacas 1 a 3 liberadas para pintura.');
  assert.equal(obs.por, 'Operador');
  como('qa');
  assert.throws(() => acoes.roteiro.salvarObservacoes({ itemId: item.id, texto: 'x' }), /Somente quem edita itens/);
  como('host');
  acoes.roteiro.salvarObservacoes({ itemId: item.id, texto: '' });
  assert.equal(store.obter('itens', item.id).observacoesRoteiro, null);
});

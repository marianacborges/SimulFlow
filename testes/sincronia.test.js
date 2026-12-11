// Testes da sincronização com a nuvem: junção de 3 vias (sync-merge.js) e o motor (sincronia.js)
// com dois aparelhos e uma nuvem falsa em memória, que imita as funções sf_ler/sf_versao/sf_gravar do Supabase.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { juntar, renumerarFAs, iguais, dadosDaNuvem } from '../js/data/sync-merge.js';
import { iniciarSincronia, soDadosDeExemplo } from '../js/core/sincronia.js';
import { criarStore } from '../js/data/store.js';
import { criarAdaptadorMemoria } from '../js/data/adapters/local.js';

const vazio = () => dadosDaNuvem({ config: { contadores: { fa: 0 } } });
const com = (parcial) => ({ ...vazio(), ...JSON.parse(JSON.stringify(parcial)) });

test('cada lado mexeu em coisas diferentes: nada se perde', () => {
  const base = com({ ops: [{ id: 'a', status: 'Em andamento' }, { id: 'b', status: 'Em andamento' }], config: { tema: 'claro', contadores: { fa: 0 } } });
  const local = com({ ops: [{ id: 'a', status: 'Concluída', atualizadoEm: '2026-12-07T10:00:00Z' }, { id: 'b', status: 'Em andamento' }, { id: 'c', status: 'Em andamento' }], config: base.config });
  const nuvem = com({ ops: [{ id: 'a', status: 'Em andamento' }], config: { tema: 'escuro', contadores: { fa: 0 } } });
  const r = juntar(base, local, nuvem);
  assert.deepEqual(r.ops.map(o => `${o.id}:${o.status}`).sort(), ['a:Concluída', 'c:Em andamento']); // b apagado na nuvem, c novo no aparelho
  assert.equal(r.config.tema, 'escuro');
});

test('editado nos dois lados: vale a alteração mais recente; edição vence exclusão', () => {
  const base = com({ fas: [{ id: 'f', titulo: 'A' }, { id: 'g', titulo: 'G' }] });
  const local = com({ fas: [{ id: 'f', titulo: 'local', atualizadoEm: '2026-12-07T10:00:00Z' }] }); // g apagado aqui
  const nuvem = com({ fas: [{ id: 'f', titulo: 'nuvem', atualizadoEm: '2026-12-07T11:00:00Z' }, { id: 'g', titulo: 'G editado', atualizadoEm: '2026-12-07T09:00:00Z' }] });
  const r = juntar(base, local, nuvem);
  assert.equal(r.fas.find(f => f.id === 'f').titulo, 'nuvem');
  assert.equal(r.fas.find(f => f.id === 'g').titulo, 'G editado');
});

test('sem base (primeira vez no aparelho): entra tudo dos dois lados', () => {
  const local = com({ ops: [{ id: 'demo-1', produzido: 0 }, { id: 'so-aqui' }] });
  const nuvem = com({ ops: [{ id: 'demo-1', produzido: 40, atualizadoEm: '2026-12-07T10:00:00Z' }, { id: 'so-la' }] });
  const r = juntar(null, local, nuvem);
  assert.deepEqual(r.ops.map(o => o.id).sort(), ['demo-1', 'so-aqui', 'so-la']);
  assert.equal(r.ops.find(o => o.id === 'demo-1').produzido, 40);
});

test('host substituiu os dados (nova geração): vence o lado que substituiu, sem juntar', () => {
  const base = com({ ops: [{ id: 'a' }], config: { geracao: 'g1', contadores: { fa: 0 } } });
  const local = com({ ops: [{ id: 'novo' }], config: { geracao: 'g2', contadores: { fa: 0 } } });
  const nuvem = com({ ops: [{ id: 'a' }, { id: 'b' }], config: { geracao: 'g1', contadores: { fa: 0 } } });
  assert.deepEqual(juntar(base, local, nuvem).ops.map(o => o.id), ['novo']);
  assert.deepEqual(juntar(base, nuvem, local).ops.map(o => o.id), ['novo']);
});

test('FAs criadas ao mesmo tempo com o mesmo número são renumeradas; contador fica no maior', () => {
  const base = com({ fas: [{ id: 'f1', numero: 'FA-001' }], config: { contadores: { fa: 1 } } });
  const local = com({ fas: [{ id: 'f1', numero: 'FA-001' }, { id: 'fl', numero: 'FA-002', criadoEm: '2026-12-07T10:00:00Z' }], config: { contadores: { fa: 2 } } });
  const nuvem = com({ fas: [{ id: 'f1', numero: 'FA-001' }, { id: 'fn', numero: 'FA-002', criadoEm: '2026-12-07T09:00:00Z' }], config: { contadores: { fa: 2 } },
    eventos: [] });
  local.eventos = [{ id: 'e1', faId: 'fl', ref: 'FA-002' }];
  const r = juntar(base, local, nuvem);
  assert.equal(r.fas.find(f => f.id === 'fn').numero, 'FA-002');
  assert.equal(r.fas.find(f => f.id === 'fl').numero, 'FA-003');
  assert.equal(r.eventos.find(e => e.id === 'e1').ref, 'FA-003');
  assert.equal(r.config.contadores.fa, 3);
  assert.deepEqual(renumerarFAs(r), []);
});

test('comparação não depende da ordem das chaves', () => {
  assert.ok(iguais({ a: 1, b: { c: 2, d: 3 } }, { b: { d: 3, c: 2 }, a: 1 }));
  assert.ok(!iguais({ a: 1 }, { a: 2 }));
});

// ---------------- motor, com nuvem falsa ----------------

function nuvemFalsa() {
  const s = { versao: 0, dados: null, gravacoes: 0, ouvintes: new Set(), fora: false };
  const copia = v => JSON.parse(JSON.stringify(v));
  const rede = () => { if (s.fora) throw Object.assign(new Error('Sem conexão com a nuvem'), { tipo: 'rede' }); };
  return {
    estado: s,
    cliente: () => ({
      async ler() { rede(); return { versao: s.versao, dados: s.dados ? copia(s.dados) : null }; },
      async versao() { rede(); return s.versao; },
      async gravar(dados, versao) {
        rede();
        if (versao !== s.versao) return { ok: false, conflito: true, versao: s.versao };
        s.dados = copia(dados); s.versao++; s.gravacoes++;
        for (const fn of s.ouvintes) queueMicrotask(() => fn({ versao: s.versao }));
        return { ok: true, versao: s.versao };
      },
      ouvir(fn) { s.ouvintes.add(fn); return () => s.ouvintes.delete(fn); },
    }),
  };
}

function armazenamento() {
  const m = new Map();
  return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) };
}

function aparelho(nuvem, inicial) {
  const store = criarStore(criarAdaptadorMemoria(inicial));
  store.carregar();
  const sinc = iniciarSincronia(store, nuvem.cliente(), { armazenamento: armazenamento(), janela: null, esperaMs: 5, intervaloSegundos: 3600, equipe: 'teste' });
  return { store, sinc };
}

const esperar = ms => new Promise(r => setTimeout(r, ms));
const host = { id: 'u1', login: 'host', host: true, ativo: true };
const inicial = { usuarios: [host], ops: [{ id: 'op1', numero: 'OP-1', produzido: 0, planejado: 10, status: 'Em andamento' }], config: { contadores: { fa: 0 } } };

test('dois aparelhos: o primeiro envia, o segundo recebe e as alterações aparecem nos dois', async () => {
  const n = nuvemFalsa();
  const A = aparelho(n, inicial);
  await A.sinc.sincronizar();
  assert.equal(n.estado.versao, 1);
  assert.equal(A.sinc.estado().situacao, 'em-dia');
  assert.ok(!('usuarios' in n.estado.dados), 'as contas não vão para a nuvem');

  const B = aparelho(n, { usuarios: [host] });
  await B.sinc.sincronizar();
  assert.equal(B.store.obter('ops', 'op1').numero, 'OP-1');

  // Alteração no A chega ao B pelo aviso em tempo real.
  A.store.transacao(() => A.store.atualizar('ops', 'op1', { produzido: 5 }));
  await esperar(60);
  assert.equal(B.store.obter('ops', 'op1').produzido, 5);
  A.sinc.parar(); B.sinc.parar();
});

test('alterações feitas ao mesmo tempo nos dois aparelhos são juntadas, sem perder nenhuma', async () => {
  const n = nuvemFalsa();
  const A = aparelho(n, inicial);
  await A.sinc.sincronizar();
  const B = aparelho(n, { usuarios: [host] });
  await B.sinc.sincronizar();
  n.estado.fora = true; // os dois sem internet
  A.store.transacao(() => A.store.inserir('fas', { id: 'fa-a', numero: 'FA-001', titulo: 'do A' }));
  B.store.transacao(() => { B.store.inserir('fas', { id: 'fa-b', numero: 'FA-001', titulo: 'do B' }); B.store.atualizar('ops', 'op1', { status: 'Parada' }); });
  await esperar(30);
  assert.equal(A.sinc.estado().situacao, 'offline');
  n.estado.fora = false; // a internet volta
  await A.sinc.sincronizar();
  await B.sinc.sincronizar();
  await esperar(60);
  for (const X of [A, B]) {
    assert.deepEqual(X.store.todos('fas').map(f => f.titulo).sort(), ['do A', 'do B']);
    assert.deepEqual(X.store.todos('fas').map(f => f.numero).sort(), ['FA-001', 'FA-002']);
    assert.equal(X.store.obter('ops', 'op1').status, 'Parada');
    assert.equal(X.store.todos('usuarios').length, 1, 'contas locais preservadas');
  }
  assert.ok(iguais(dadosDaNuvem(A.store.estadoBruto()), dadosDaNuvem(B.store.estadoBruto())));
  A.sinc.parar(); B.sinc.parar();
});

test('navegador novo só com dados de exemplo: a nuvem vale inteira e o que foi excluído lá não volta', () => {
  const local = com({ obras: [{ id: 'o-antiga', nome: 'Obra de exemplo', demo: true }], fas: [{ id: 'fa-1', numero: 'FA-001', demo: true }] });
  const nuvem = com({ obras: [{ id: 'o-real', nome: 'Obra real' }], fas: [{ id: 'fa-9', numero: 'FA-009' }] });
  assert.equal(soDadosDeExemplo(local), true);
  const r = juntar(local, local, nuvem); // é o que o motor faz quando o aparelho só tem exemplo
  assert.deepEqual(r.obras.map(o => o.id), ['o-real']);
  assert.deepEqual(r.fas.map(f => f.numero), ['FA-009']);
  // com qualquer dado real no aparelho, ele não é tratado como "só exemplo" (e nada dele se perde)
  assert.equal(soDadosDeExemplo(com({ obras: [{ id: 'x', nome: 'Minha obra' }] })), false);
});

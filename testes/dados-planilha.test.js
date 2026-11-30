// Dados do projeto compartilhados pela planilha de usuários (js/core/dados-planilha.js) contra o Apps Script
// real (apps-script/contas/*.gs) rodando no Google falso: tablet do host, computador do professor, fila sem internet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { carregarAppsScript } from '../apps-script/testes/google-falso.js';
import { criarSincronia, indexar, soDemonstracao, resumo } from '../js/core/dados-planilha.js';
import { criarStore } from '../js/data/store.js';
import { criarAdaptadorMemoria } from '../js/data/adapters/local.js';
import { dadosDemonstracao } from '../js/data/demo.js';

const verificador = (login, senha) => createHash('sha256').update(login + ':' + senha).digest('hex');
const conta = (login, extra = {}) => ({ id: 'u-' + login, login, nome: login, host: false, ativo: true, area: 'PCP', credencial: { salt: 's', hash: 'h', iteracoes: 120000 }, criadoEm: '2026-11-30T10:00:00Z', ...extra });

function memoria() {
  const m = new Map();
  return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), _m: m };
}
const esperar = async (n = 5) => { for (let i = 0; i < n; i++) await new Promise(r => setTimeout(r, 0)); };

function planilha() {
  const g = carregarAppsScript({ agora: '2026-11-30T09:00:00-03:00', arquivos: ['contas/Contas.gs', 'contas/Dados.gs'] });
  const admin = g.ctx.criarAcessoContas('PC Mariana', 'admin').token;
  const leitura = g.ctx.criarAcessoContas('Site', 'leitura').token;
  g.api('contas.salvar', { usuarios: [conta('mariana', { host: true, verificador: verificador('mariana', 'senhaforte123') }), conta('professor', { verificador: verificador('professor', 'aula2026') })] }, admin);
  const sessao = (login, senha) => g.api('sessao.abrir', { login, prova: verificador(login, senha) }, leitura);
  return { g, admin, sessao };
}

/** Um aparelho: store em memória + sincronia com a sessão de quem entrou. */
function aparelho(p, login, senha, dados, { decidir } = {}) {
  const s = p.sessao(login, senha);
  assert.equal(s.ok, true, s.erro);
  const net = { fora: false, chamadas: [] };
  const chamar = async (acao, d = {}) => {
    net.chamadas.push(acao);
    if (net.fora) { const e = new Error('Sem conexão'); e.status = 'rede'; throw e; }
    const j = p.g.api(acao, JSON.parse(JSON.stringify(d)), s.sessao);
    if (!j.ok) { const e = new Error(j.erro); e.status = j.status; throw e; }
    return j;
  };
  const store = criarStore(criarAdaptadorMemoria(dados));
  store.carregar();
  const longos = [];
  const sinc = criarSincronia(store, {
    chamar, decidir, armazenamento: memoria(),
    conexao: () => ({ url: 'https://exemplo/exec', token: s.sessao, login, host: s.host, tipo: 'sessao' }),
    agendar: (fn, ms) => (ms <= 300 ? setTimeout(fn, 0) : longos.push(fn)), cancelar: () => {},
  });
  return { store, sinc, net, longos };
}

const comDadosReais = () => {
  const d = dadosDemonstracao('2026-11-30');
  d.usuarios = [conta('mariana', { host: true })];
  d.ops.push({ id: 'op-real', numero: 'OP-REAL-1', obraId: d.obras[0].id, criadoEm: '2026-11-30T10:00:00Z' });
  return d;
};
const op = (store, id) => store.todos('ops').find(o => o.id === id);
const editar = (store, fn) => store.transacao(() => fn(store));

test('resumo e índice: contas ficam de fora; demonstração é reconhecida', () => {
  const d = dadosDemonstracao('2026-11-30');
  d.usuarios = [conta('x')];
  assert.ok(![...indexar(d).keys()].some(k => k.startsWith('usuarios')));
  assert.equal(soDemonstracao(d), true);
  assert.equal(soDemonstracao(comDadosReais()), false);
  assert.notEqual(resumo('{"a":1}'), resumo('{"a":2}'));
});

test('tablet do host envia os dados; o computador do professor (só demonstração) recebe os do tablet sem perguntar', async () => {
  const p = planilha();
  const tablet = aparelho(p, 'mariana', 'senhaforte123', comDadosReais());
  assert.equal(await tablet.sinc.iniciar(), 'enviado');
  const linhas = p.g.planilha.getSheetByName('Dados')._linhas();
  assert.ok(linhas.some(l => l[1] === 'op-real'));
  assert.ok(!linhas.some(l => l[0] === 'usuarios'), 'contas não vão para a aba Dados');
  let perguntou = false;
  const pc = aparelho(p, 'professor', 'aula2026', { ...dadosDemonstracao('2026-11-30'), usuarios: [conta('professor')] }, { decidir: async () => { perguntou = true; return 'aparelho'; } });
  assert.equal(await pc.sinc.iniciar(), 'planilha');
  assert.equal(perguntou, false);
  assert.equal(op(pc.store, 'op-real').numero, 'OP-REAL-1');
  assert.deepEqual(pc.store.todos('usuarios').map(u => u.login), ['professor'], 'contas do aparelho são mantidas');
  assert.equal(pc.sinc.estado().situacao, 'ok');
});

test('alteração num aparelho aparece no outro, nos dois sentidos; exclusão também', async () => {
  const p = planilha();
  const tablet = aparelho(p, 'mariana', 'senhaforte123', comDadosReais());
  await tablet.sinc.iniciar();
  const pc = aparelho(p, 'professor', 'aula2026', null);
  await pc.sinc.iniciar();
  editar(tablet.store, s => s.atualizar('ops', 'op-real', { numero: 'OP-REAL-2' }));
  await esperar();
  assert.equal(tablet.sinc.pendentes(), 0);
  assert.equal(await pc.sinc.consultar(), true);
  assert.equal(op(pc.store, 'op-real').numero, 'OP-REAL-2');
  editar(pc.store, s => s.inserir('ops', { id: 'op-prof', numero: 'OP-PROF' }));
  await esperar();
  await tablet.sinc.consultar();
  assert.equal(op(tablet.store, 'op-prof').numero, 'OP-PROF');
  // exclusão (importar/limpar dados remove registros)
  const sem = { ...JSON.parse(JSON.stringify(tablet.store.exportar().dados)), ops: tablet.store.todos('ops').filter(o => o.id !== 'op-prof') };
  tablet.store.substituir(sem);
  await esperar();
  await pc.sinc.consultar();
  assert.equal(op(pc.store, 'op-prof'), undefined);
  assert.ok(pc.store.todos('auditoria').length > 0, 'histórico também é compartilhado');
});

test('sem internet: as alterações ficam na fila e vão quando a conexão volta', async () => {
  const p = planilha();
  const tablet = aparelho(p, 'mariana', 'senhaforte123', comDadosReais());
  await tablet.sinc.iniciar();
  tablet.net.fora = true;
  editar(tablet.store, s => s.atualizar('ops', 'op-real', { numero: 'OFFLINE' }));
  await esperar();
  assert.equal(tablet.sinc.pendentes(), 1);
  assert.equal(tablet.sinc.estado().situacao, 'offline');
  tablet.net.fora = false;
  await tablet.sinc.enviar();
  assert.equal(tablet.sinc.pendentes(), 0);
  const pc = aparelho(p, 'professor', 'aula2026', null);
  await pc.sinc.iniciar();
  assert.equal(op(pc.store, 'op-real').numero, 'OFFLINE');
});

test('segundo aparelho do host com dados diferentes: pergunta; "aparelho" substitui e os outros recarregam', async () => {
  const p = planilha();
  const pcHost = aparelho(p, 'mariana', 'senhaforte123', comDadosReais());
  await pcHost.sinc.iniciar();
  const prof = aparelho(p, 'professor', 'aula2026', null);
  await prof.sinc.iniciar();
  const outro = comDadosReais();
  outro.ops.find(o => o.id === 'op-real').numero = 'DO-TABLET';
  let pergunta = null;
  const tablet = aparelho(p, 'mariana', 'senhaforte123', outro, { decidir: async x => { pergunta = x; return 'aparelho'; } });
  assert.equal(await tablet.sinc.iniciar(), 'enviado');
  assert.ok(pergunta?.local && pergunta?.remoto);
  assert.equal(await prof.sinc.consultar(), true);
  assert.equal(op(prof.store, 'op-real').numero, 'DO-TABLET');
  // "planilha": guarda a cópia do aparelho e usa a da planilha
  const outro2 = comDadosReais();
  outro2.ops.find(o => o.id === 'op-real').numero = 'DESCARTAR';
  const celular = aparelho(p, 'mariana', 'senhaforte123', outro2, { decidir: async () => 'planilha' });
  assert.equal(await celular.sinc.iniciar(), 'planilha');
  assert.equal(op(celular.store, 'op-real').numero, 'DO-TABLET');
});

test('não-host com dados próprios: usa os da planilha (sem perguntar) e guarda a cópia anterior', async () => {
  const p = planilha();
  const tablet = aparelho(p, 'mariana', 'senhaforte123', comDadosReais());
  await tablet.sinc.iniciar();
  const dadosProf = comDadosReais();
  dadosProf.ops.find(o => o.id === 'op-real').numero = 'DO-PROFESSOR';
  let perguntou = false;
  const prof = aparelho(p, 'professor', 'aula2026', dadosProf, { decidir: async () => { perguntou = true; return 'aparelho'; } });
  assert.equal(await prof.sinc.iniciar(), 'planilha');
  assert.equal(perguntou, false);
  assert.equal(op(prof.store, 'op-real').numero, 'OP-REAL-1');
});

// Dados do projeto na planilha de usuários (apps-script/contas/Dados.gs): sessões e aba Dados.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { carregarAppsScript } from './google-falso.js';

const verificador = (login, senha) => createHash('sha256').update(login.toLowerCase() + ':' + senha).digest('hex');
const conta = (login, extra = {}) => ({ id: 'u-' + login, login, nome: 'Nome ' + login, host: false, ativo: true, area: 'PCP', credencial: { salt: 's', hash: 'h', iteracoes: 120000 }, criadoEm: '2026-11-30T10:00:00Z', ...extra });

function ambiente() {
  const g = carregarAppsScript({ agora: '2026-11-30T09:00:00-03:00', arquivos: ['contas/Contas.gs', 'contas/Dados.gs'] });
  const admin = g.ctx.criarAcessoContas('PC Mariana', 'admin').token;
  const leitura = g.ctx.criarAcessoContas('Site', 'leitura').token;
  g.api('contas.salvar', { usuarios: [
    conta('mariana', { host: true, verificador: verificador('mariana', 'senhaforte123') }),
    conta('professor', { verificador: verificador('professor', 'aula2026') }),
    conta('antigo'),
  ] }, admin);
  const sessao = (login, senha) => g.api('sessao.abrir', { login, prova: verificador(login, senha) }, leitura);
  return { ...g, admin, leitura, sessao };
}

describe('dados do projeto na planilha de usuários', () => {
  test('prepara as abas Dados e Sessões, protegidas', () => {
    const t = ambiente();
    for (const n of ['Usuários', 'Acessos', 'Dados', 'Sessões']) assert.ok(t.planilha.getSheetByName(n), n);
    assert.equal(t.planilha.getSheetByName('Dados').getProtections().length, 1);
  });

  test('sessão: só com a senha certa; conta sem verificador pede ao host; token de leitura não lê dados', () => {
    const t = ambiente();
    assert.equal(t.api('dados.tudo', {}, t.leitura).status, 403);
    assert.equal(t.sessao('professor', 'errada').status, 403);
    assert.match(t.sessao('antigo', 'qualquer').erro, /Peça ao host/);
    assert.equal(t.sessao('ninguem', 'x').status, 404);
    const s = t.sessao('PROFESSOR', 'aula2026');
    assert.equal(s.ok, true, s.erro);
    assert.match(s.sessao, /^sfs_/);
    assert.equal(s.host, false);
    assert.ok(!JSON.stringify(t.planilha.getSheetByName('Sessões')._linhas()).includes(s.sessao), 'token só em hash');
    assert.equal(t.api('dados.tudo', {}, s.sessao).ok, true);
    assert.equal(t.api('contas.salvar', { usuarios: [] }, s.sessao).status, 403, 'sessão não grava contas');
  });

  test('o que um aparelho grava aparece no outro (só as mudanças), exclusão e versões', () => {
    const t = ambiente();
    const tablet = t.sessao('mariana', 'senhaforte123').sessao;
    const pc = t.sessao('professor', 'aula2026').sessao;
    const sub = t.api('dados.substituir', { estado: { ops: [{ id: 'op1', numero: 'OP-1' }], obras: [{ id: 'ob1', nome: 'Obra A' }], config: { contadores: { fa: 3 } }, usuarios: [{ id: 'x' }] } }, tablet);
    assert.equal(sub.ok, true, sub.erro);
    const tudo = t.api('dados.tudo', {}, pc);
    assert.deepEqual(tudo.estado.ops, [{ id: 'op1', numero: 'OP-1' }]);
    assert.equal(tudo.estado.config.contadores.fa, 3);
    assert.equal(tudo.estado.usuarios, undefined, 'contas não vão para a aba Dados');
    const g = t.api('dados.gravar', { geracao: tudo.geracao, mudancas: [{ colecao: 'ops', id: 'op2', registro: { id: 'op2', numero: 'OP-2' } }, { colecao: 'obras', id: 'ob1', registro: null }] }, tablet);
    assert.equal(g.ok, true, g.erro);
    const m = t.api('dados.mudancas', { desde: tudo.versao, geracao: tudo.geracao }, pc);
    assert.deepEqual(m.mudancas.map(x => [x.colecao, x.id, x.registro?.numero ?? null]), [['obras', 'ob1', null], ['ops', 'op2', 'OP-2']]);
    assert.equal(t.api('dados.mudancas', { desde: m.versao, geracao: tudo.geracao }, pc).mudancas.length, 0);
    assert.equal(t.planilha.getSheetByName('Dados')._linhas().find(l => l[1] === 'op2')[5], 'mariana', 'coluna Por');
    assert.match(t.api('dados.gravar', { mudancas: [{ colecao: 'usuarios', id: 'u', registro: {} }] }, tablet).erro, /Coleção desconhecida/);
  });

  test('substituir: só o host quando já há dados; quem tem geração antiga recarrega', () => {
    const t = ambiente();
    const prof = t.sessao('professor', 'aula2026').sessao;
    assert.equal(t.api('dados.substituir', { estado: { ops: [{ id: 'a' }] } }, prof).ok, true, 'primeira carga: qualquer um');
    const g1 = t.api('dados.tudo', {}, prof).geracao;
    assert.equal(t.api('dados.substituir', { estado: { ops: [{ id: 'b' }] } }, prof).status, 403);
    const host = t.sessao('mariana', 'senhaforte123').sessao;
    assert.equal(t.api('dados.substituir', { estado: { ops: [{ id: 'b' }] } }, host).ok, true);
    assert.equal(t.api('dados.mudancas', { desde: 0, geracao: g1 }, prof).recarregar, true);
    assert.equal(t.api('dados.gravar', { geracao: g1, mudancas: [] }, prof).status, 409);
    assert.deepEqual(t.api('dados.tudo', {}, prof).estado.ops, [{ id: 'b' }]);
    assert.equal(t.api('dados.tudo', {}, t.admin).ok, true, 'token admin do host também acessa');
  });

  test('conta desativada perde a sessão; sessão fechada deixa de valer; validade de 30 dias de uso', () => {
    const t = ambiente();
    const s = t.sessao('professor', 'aula2026').sessao;
    t.api('contas.salvar', { usuarios: [conta('professor', { ativo: false, atualizadoEm: '2026-11-30T12:00:00Z' })] }, t.admin);
    assert.equal(t.api('dados.tudo', {}, s).status, 401);
    const h = t.sessao('mariana', 'senhaforte123').sessao;
    assert.equal(t.api('sessao.fechar', {}, h).ok, true);
    assert.equal(t.api('dados.tudo', {}, h).status, 401);
    const h2 = t.sessao('mariana', 'senhaforte123').sessao;
    t.relogio.definir('2027-01-15T09:00:00-03:00');
    assert.match(t.api('dados.tudo', {}, h2).erro, /expirada/);
  });
});

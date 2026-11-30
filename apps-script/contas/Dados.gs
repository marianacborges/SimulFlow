/**
 * SimulFlow — DADOS DO PROJETO na planilha de usuários (OPs, FAs, obras, itens, materiais, laudos, histórico…).
 * Assim, o que for alterado num aparelho aparece em todos.
 *
 * Aba "Dados": uma linha por registro, com o JSON do registro e um número de versão crescente.
 *   Os aparelhos leem tudo uma vez (dados.tudo) e depois só o que mudou (dados.mudancas, desde a versão que já têm).
 *   Exclusão = linha com o JSON vazio. "dados.substituir" troca a "geração": quem tem uma geração antiga recarrega tudo.
 *   As contas NÃO ficam aqui: continuam na aba Usuários.
 *
 * Aba "Sessões": quem entra no SimulFlow com usuário e senha abre uma sessão (sessao.abrir), provando a senha
 *   com o verificador da conta (SHA-256 de "login:senha"). A sessão gera um token "sfs_" (guardado só como hash),
 *   válido por 30 dias de uso, que lê e grava os dados. Conta desativada perde o acesso na hora.
 */
var DADOS = {
  ABA_DADOS: 'Dados',
  ABA_SESSOES: 'Sessões',
  DIAS_SESSAO: 30,
  LIMITE_CELULA: 49000, // o Google Planilhas aceita até 50.000 caracteres por célula
  COLECOES: [
    'obras', 'pedidos', 'etapas', 'atribuicoes', 'ciclos', 'itens', 'ops', 'fas',
    'materiais', 'eventos', 'auditoria', 'tiposEnsaio', 'ensaios', 'extras', 'efetivo', 'config',
  ],
};
var CAB_DADOS = ['Coleção', 'ID', 'Registro (JSON)', 'Versão', 'Atualizado em', 'Por'];
var CAB_SESSOES = ['Login', 'Hash da sessão', 'Criada em', 'Expira em', 'Último uso'];

// ---------------- sessões ----------------

function lerSessoes() {
  return lerLinhas(abaContas(DADOS.ABA_SESSOES), CAB_SESSOES.length).filter(function (x) { return texto(x.v[1]); }).map(function (x) {
    return { linha: x.linha, login: texto(x.v[0]).toLowerCase(), hash: texto(x.v[1]), criadaEm: texto(x.v[2]), expira: texto(x.v[3]), ultimoUso: texto(x.v[4]) };
  });
}

function contaDoLogin(login) {
  var x = lerContas().filter(function (c) { return c.login === login; })[0];
  if (!x) return null;
  var conta = null;
  try { conta = JSON.parse(x.json); } catch (e) { /* JSON inválido */ }
  return conta ? { conta: conta, verificador: x.verificador } : null;
}

/** Abre uma sessão para quem provou a senha: { login, prova } → { sessao: 'sfs_…', expira, host }. */
function abrirSessao(corpo) {
  var login = texto(corpo.login).toLowerCase();
  var c = contaDoLogin(login);
  if (!c) throw ErroContas('Conta não encontrada na planilha de usuários', 404);
  if (c.conta.ativo === false) throw ErroContas('Conta desativada', 403);
  if (!c.verificador) throw ErroContas('Esta conta ainda não pode salvar dados na planilha. Peça ao host uma senha provisória nova (se você é o host: saia e entre de novo no aparelho conectado com o token admin).', 409);
  if (texto(corpo.prova) !== c.verificador) throw ErroContas('A senha não confere com a da planilha de usuários', 403);
  var agora = new Date(agoraAtual());
  var aba = abaContas(DADOS.ABA_SESSOES);
  // Limpa as sessões vencidas antes de criar a nova.
  lerSessoes().forEach(function (s) { if (s.expira && s.expira < agora.toISOString()) gravarLinhaContas(aba, s.linha, ['', '', '', '', '']); });
  var token = 'sfs_' + Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  var expira = new Date(agora.getTime() + DADOS.DIAS_SESSAO * 86400000).toISOString();
  acrescentar(aba, [[login, sha256Hex(token), agora.toISOString(), expira, agora.toISOString()]]);
  return { sessao: token, expira: expira, login: login, host: !!c.conta.host };
}

/** Acesso de uma sessão (token "sfs_"): perfil "sessao", com o login e se a conta é host. */
function autenticarSessao(token) {
  var hash = sha256Hex(token);
  var s = lerSessoes().filter(function (x) { return x.hash === hash; })[0];
  var agora = new Date(agoraAtual());
  if (!s || (s.expira && s.expira < agora.toISOString())) throw ErroContas('Sessão da planilha expirada. Saia e entre de novo para continuar salvando os dados na planilha.', 401);
  var c = contaDoLogin(s.login);
  if (!c || c.conta.ativo === false) throw ErroContas('Conta desativada ou removida da planilha de usuários', 401);
  // Uso renova a validade (no máximo uma gravação a cada 10 minutos).
  if (!s.ultimoUso || (agora - new Date(s.ultimoUso)) > 10 * 60000) {
    var expira = new Date(agora.getTime() + DADOS.DIAS_SESSAO * 86400000).toISOString();
    gravarLinhaContas(abaContas(DADOS.ABA_SESSOES), s.linha, [s.login, s.hash, s.criadaEm, expira, agora.toISOString()]);
  }
  return { perfil: 'sessao', nome: s.login, login: s.login, host: !!c.conta.host, linha: -s.linha };
}

function fecharSessao(token) {
  var hash = sha256Hex(token);
  var s = lerSessoes().filter(function (x) { return x.hash === hash; })[0];
  if (s) gravarLinhaContas(abaContas(DADOS.ABA_SESSOES), s.linha, ['', '', '', '', '']);
  return { fechada: !!s };
}

// ---------------- aba Dados ----------------

function geracaoDados() {
  return PropertiesService.getScriptProperties().getProperty('DADOS_GERACAO') || '1';
}

function repoDados() {
  var aba = abaContas(DADOS.ABA_DADOS);
  var indice = null; // [{ linha, colecao, id, versao }]

  function lerIndice() {
    if (indice) return indice;
    var ultima = aba.getLastRow();
    indice = [];
    if (ultima < 2) return indice;
    var chaves = aba.getRange(2, 1, ultima - 1, 2).getValues();
    var versoes = aba.getRange(2, 4, ultima - 1, 1).getValues();
    for (var i = 0; i < chaves.length; i++) {
      var col = texto(chaves[i][0]);
      if (col) indice.push({ linha: i + 2, colecao: col, id: texto(chaves[i][1]), versao: Number(versoes[i][0]) || 0 });
    }
    return indice;
  }

  /** JSON das linhas pedidas (lê a coluna inteira de uma vez quando são muitas). */
  function jsonDas(itens) {
    if (!itens.length) return [];
    if (itens.length > 40) {
      var col = aba.getRange(2, 3, aba.getLastRow() - 1, 1).getValues();
      return itens.map(function (x) { return String(col[x.linha - 2][0] || ''); });
    }
    return itens.map(function (x) { return String(aba.getRange(x.linha, 3).getValue() || ''); });
  }

  function versaoAtual() {
    return lerIndice().reduce(function (m, x) { return Math.max(m, x.versao); }, 0);
  }

  return {
    versaoAtual: versaoAtual,
    vazio: function () { return !lerIndice().some(function (x) { return x.colecao !== 'config'; }); },

    /** Estado completo (sem as exclusões). */
    tudo: function () {
      var itens = lerIndice();
      var jsons = jsonDas(itens);
      var estado = {};
      itens.forEach(function (x, i) {
        if (!jsons[i]) return;
        var reg = JSON.parse(jsons[i]);
        if (x.colecao === 'config') estado.config = reg;
        else (estado[x.colecao] = estado[x.colecao] || []).push(reg);
      });
      return estado;
    },

    /** Registros com versão maior que `desde` (registro null = excluído). */
    mudancas: function (desde) {
      var itens = lerIndice().filter(function (x) { return x.versao > desde; });
      var jsons = jsonDas(itens);
      return itens.map(function (x, i) { return { colecao: x.colecao, id: x.id, registro: jsons[i] ? JSON.parse(jsons[i]) : null }; });
    },

    /** Grava um lote de mudanças com uma única versão nova. */
    gravar: function (mudancas, por) {
      var versao = versaoAtual() + 1;
      var quando = new Date(agoraAtual()).toISOString();
      var porChave = {};
      lerIndice().forEach(function (x) { porChave[x.colecao + '\u0001' + x.id] = x; });
      var novas = [];
      mudancas.forEach(function (m) {
        var linha = [m.colecao, m.id, m.json, versao, quando, por || ''];
        var existente = porChave[m.colecao + '\u0001' + m.id];
        if (existente) { gravarLinhaContas(aba, existente.linha, linha); existente.versao = versao; }
        else if (m.json) { novas.push(linha); porChave[m.colecao + '\u0001' + m.id] = { versao: versao }; }
      });
      acrescentar(aba, novas);
      indice = null;
      return versao;
    },

    /** Apaga tudo e grava o estado novo (nova geração). */
    substituir: function (linhas, por) {
      var ultima = aba.getLastRow();
      if (ultima >= 2) {
        aba.getRange(2, 1, ultima - 1, CAB_DADOS.length).setValues(
          Array.apply(null, Array(ultima - 1)).map(function () { return ['', '', '', '', '', '']; }));
      }
      var quando = new Date(agoraAtual()).toISOString();
      var lote = linhas.filter(function (m) { return m.json; }).map(function (m) { return [m.colecao, m.id, m.json, 1, quando, por || '']; });
      if (lote.length) {
        var r = aba.getRange(2, 1, lote.length, CAB_DADOS.length);
        r.setNumberFormat('@');
        r.setValues(lote.map(function (l) { return l.map(String); }));
      }
      var geracao = Utilities.getUuid().slice(0, 8);
      PropertiesService.getScriptProperties().setProperty('DADOS_GERACAO', geracao);
      indice = null;
      return { versao: lote.length ? 1 : 0, geracao: geracao };
    },
  };
}

// ---------------- validação ----------------

function validarMudancas(lista) {
  if (!Array.isArray(lista)) throw ErroContas('Lista de mudanças inválida');
  return lista.map(function (m) {
    var colecao = String(m && m.colecao || '');
    var id = String(m && m.id || '');
    if (DADOS.COLECOES.indexOf(colecao) < 0) throw ErroContas('Coleção desconhecida: ' + colecao);
    if (!id || id.length > 120) throw ErroContas('Identificador de registro inválido');
    var json = m.registro === null || m.registro === undefined ? '' : JSON.stringify(m.registro);
    if (json.length > DADOS.LIMITE_CELULA) throw ErroContas('Registro grande demais para a planilha (' + colecao + ' ' + id + ')');
    return { colecao: colecao, id: id, json: json };
  });
}

/** Converte um estado completo { colecao: [registros], config: {} } em linhas para a aba Dados. */
function linhasDoEstado(estado) {
  if (!estado || typeof estado !== 'object') throw ErroContas('Estado inválido');
  var mudancas = [];
  DADOS.COLECOES.forEach(function (c) {
    if (c === 'config') { if (estado.config) mudancas.push({ colecao: 'config', id: 'config', registro: estado.config }); return; }
    (Array.isArray(estado[c]) ? estado[c] : []).forEach(function (r) { mudancas.push({ colecao: c, id: r && r.id, registro: r }); });
  });
  return validarMudancas(mudancas);
}

// ---------------- ações ----------------

var PERFIS_DADOS = ['sessao', 'aparelho', 'admin'];

var ACOES_DADOS = {
  'sessao.abrir': { perfis: ['leitura', 'aparelho', 'admin'], executar: function (corpo) { return abrirSessao(corpo); } },
  'sessao.fechar': { perfis: ['sessao'], executar: function (corpo) { return fecharSessao(corpo.token); } },
  'dados.tudo': { perfis: PERFIS_DADOS, executar: function () {
    var d = repoDados();
    return { estado: d.tudo(), versao: d.versaoAtual(), geracao: geracaoDados() };
  } },
  'dados.mudancas': { perfis: PERFIS_DADOS, executar: function (corpo) {
    var d = repoDados();
    var geracao = geracaoDados();
    if (corpo.geracao && corpo.geracao !== geracao) return { recarregar: true, versao: d.versaoAtual(), geracao: geracao };
    return { mudancas: d.mudancas(Number(corpo.desde) || 0), versao: d.versaoAtual(), geracao: geracao };
  } },
  'dados.gravar': { perfis: PERFIS_DADOS, executar: function (corpo, acesso) {
    var d = repoDados();
    var geracao = geracaoDados();
    if (corpo.geracao && corpo.geracao !== geracao) throw ErroContas('Os dados da planilha foram substituídos em outro aparelho. Recarregue a página.', 409);
    var mudancas = validarMudancas(corpo.mudancas || []);
    if (!mudancas.length) return { versao: d.versaoAtual(), geracao: geracao };
    return { versao: d.gravar(mudancas, acesso.nome), geracao: geracao };
  } },
  'dados.substituir': { perfis: PERFIS_DADOS, executar: function (corpo, acesso) {
    var d = repoDados();
    // Substituir dados que já existem: só o host (sessão de conta host ou token admin). A primeira carga, qualquer um.
    var podeSubstituir = acesso.perfil === 'admin' || (acesso.perfil === 'sessao' && acesso.host);
    if (!podeSubstituir && !d.vazio()) throw ErroContas('Só o host pode substituir os dados da planilha', 403);
    var r = d.substituir(linhasDoEstado(corpo.estado), acesso.nome);
    return { versao: r.versao, geracao: r.geracao };
  } },
};

// DADOS DO PROJETO compartilhados pela planilha de usuários (abas Dados e Sessões: apps-script/contas/Dados.gs).
// O store continua trabalhando sobre a cópia do navegador (rápido e funciona sem internet); este módulo:
//  - envia o que mudou neste aparelho (só os registros alterados), por uma fila que sobrevive a recarregar
//    a página e a ficar sem internet;
//  - a cada 15 s (e ao voltar para a janela ou para a internet) traz o que outros aparelhos mudaram;
//  - vale a última gravação de cada registro; o que ainda está na fila deste aparelho não é sobrescrito.
// As contas (usuarios) não passam por aqui: continuam na aba Usuários (js/core/contas.js).
//
// Acesso: o aparelho do host usa o token admin (Usuários e permissões › Planilha de usuários); os outros abrem
// uma SESSÃO ao entrar com usuário e senha (o verificador da senha prova quem é) e usam o token da sessão.
import { chamar } from './conexao.js';
import { conexaoContas, conexaoContasLocal, adminContas, podeContas, verificador } from './contas.js';

const K_SESSAO = 'simulflow.dados.sessao';
const K_META = 'simulflow.dados.meta';
const K_BASE = 'simulflow.dados.base';
const K_FILA = 'simulflow.dados.fila';
const K_ANTERIOR = 'simulflow.dados.copia-anterior';
const SEP = '\u0001';
const ESPERAS = [2000, 5000, 15000, 30000, 60000];

export const COLECOES_DADOS = [
  'obras', 'pedidos', 'etapas', 'atribuicoes', 'ciclos', 'itens', 'ops', 'fas',
  'materiais', 'eventos', 'auditoria', 'tiposEnsaio', 'ensaios', 'extras', 'efetivo',
];

const chave = (colecao, id) => colecao + SEP + id;
const separar = k => { const i = k.indexOf(SEP); return [k.slice(0, i), k.slice(i + 1)]; };

/** Resumo curto de um JSON (FNV-1a de 32 bits): guarda "o que a planilha já tem" sem duplicar os dados. */
export function resumo(texto) {
  let h = 0x811c9dc5;
  for (let i = 0; i < texto.length; i++) { h ^= texto.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36) + ':' + texto.length.toString(36);
}

/** Dados do projeto do store: { colecao: [registros], config }. */
export function estadoDoStore(store) {
  const e = { config: store.config };
  for (const c of COLECOES_DADOS) e[c] = store.todos(c);
  return e;
}

/** Mapa chave → JSON de todos os registros (config como um registro só; contas ficam de fora). */
export function indexar(estado) {
  const m = new Map();
  if (!estado) return m;
  if (estado.config) m.set(chave('config', 'config'), JSON.stringify(estado.config));
  for (const c of COLECOES_DADOS) for (const r of Array.isArray(estado[c]) ? estado[c] : []) if (r && r.id) m.set(chave(c, r.id), JSON.stringify(r));
  return m;
}

/** Só dados de demonstração (ou nada) neste aparelho: pode ser trocado pelos da planilha sem perguntar. */
export function soDemonstracao(estado) {
  const negocio = COLECOES_DADOS.filter(c => !['auditoria', 'tiposEnsaio'].includes(c));
  return negocio.flatMap(c => estado[c] || []).every(r => r?.demo === true);
}

const temDados = estado => COLECOES_DADOS.some(c => (estado?.[c] || []).length);

// ---------------- conexão (token admin do host ou sessão aberta no login) ----------------

function lerJSON(k, padrao, armazenamento = globalThis.localStorage) {
  try { const v = armazenamento.getItem(k); return v ? JSON.parse(v) : padrao; } catch { return padrao; }
}

function gravarJSON(k, v, armazenamento = globalThis.localStorage) {
  try { armazenamento.setItem(k, JSON.stringify(v)); } catch { throw new Error('Armazenamento do navegador cheio: não foi possível guardar a fila de envio para a planilha.'); }
}

/** Conexão para os dados: token admin deste aparelho (host) ou a sessão aberta ao entrar. null se não houver. */
export function conexaoDados() {
  const local = conexaoContasLocal();
  if (adminContas(local)) return { url: local.url, token: local.token, login: '', host: true, tipo: 'admin' };
  const base = conexaoContas();
  const s = lerJSON(K_SESSAO, null);
  return base?.url && s?.token && s.url === base.url ? { url: s.url, token: s.token, login: s.login, host: !!s.host, tipo: 'sessao' } : null;
}

/** Ao entrar com usuário e senha: abre (ou mantém) a sessão de dados deste login. */
export async function abrirSessaoDados(login, senha) {
  if (adminContas(conexaoContasLocal())) return conexaoDados();
  const con = conexaoContas();
  if (!podeContas(con)) return null;
  const atual = conexaoDados();
  if (atual && atual.login === String(login || '').trim().toLowerCase()) return atual;
  const r = await chamar('sessao.abrir', { login, prova: await verificador(login, senha) }, con);
  gravarJSON(K_SESSAO, { url: con.url, token: r.sessao, login: r.login, host: !!r.host, expira: r.expira });
  return conexaoDados();
}

/** Ao sair: encerra a sessão na planilha (se der) e esquece o token neste aparelho. */
export function fecharSessaoDados() {
  const c = conexaoDados();
  try { localStorage.removeItem(K_SESSAO); } catch { /* sem acesso */ }
  if (c?.tipo === 'sessao') chamar('sessao.fechar', {}, c).catch(() => {});
}

/** Cópia dos dados que estavam neste aparelho antes de trocar pelos da planilha (para baixar se precisar). */
export function copiaAnterior() { return lerJSON(K_ANTERIOR, null); }

// ---------------- sincronização ----------------

/**
 * opcoes:
 *  - chamar(acao, dados) → Promise (padrão: API da planilha com conexaoDados())
 *  - decidir({ local, remoto }) → Promise<'planilha'|'aparelho'>: o host escolhe quando os dois têm dados diferentes
 *  - armazenamento, intervaloMs, agendar/cancelar: trocáveis nos testes
 */
export function criarSincronia(store, {
  chamar: chamarApi = (acao, dados) => chamar(acao, dados, conexaoDados()),
  conexao = conexaoDados,
  decidir = async () => 'planilha',
  armazenamento = globalThis.localStorage,
  intervaloMs = 15000,
  agendar = (fn, ms) => setTimeout(fn, ms),
  cancelar = t => clearTimeout(t),
} = {}) {
  const ler = (k, p) => lerJSON(k, p, armazenamento);
  const gravar = (k, v) => gravarJSON(k, v, armazenamento);

  let meta = ler(K_META, null); // { url, versao, geracao }
  let base = new Map(Object.entries(ler(K_BASE, {}))); // chave → resumo do que a planilha já tem
  let fila = ler(K_FILA, []); // [{ colecao, id, registro|null }]
  let estado = { situacao: 'desligado', pendentes: fila.length, mensagem: '' };
  const ouvintes = new Set();
  let ativo = false, iniciando = null, enviando = false, consultando = false, tentativa = 0;
  let timerEnvio = null, timerConsulta = null, timerDiff = null, desassinar = null, desligarEventos = null;

  function salvar() {
    gravar(K_META, meta);
    gravar(K_BASE, Object.fromEntries(base));
    gravar(K_FILA, fila);
  }

  function situacao(s, mensagem = '') {
    estado = { situacao: s, pendentes: fila.length, mensagem };
    for (const fn of ouvintes) { try { fn(estado); } catch (e) { console.error(e); } }
  }

  function enfileirar(mudancas) {
    if (!mudancas.length) return;
    const pos = new Map(fila.map((m, i) => [chave(m.colecao, m.id), i]));
    for (const m of mudancas) {
      const k = chave(m.colecao, m.id);
      if (pos.has(k)) fila[pos.get(k)] = m; else { pos.set(k, fila.length); fila.push(m); }
    }
  }

  /** O que mudou no store e a planilha ainda não tem (nem está na fila). */
  function diferencas() {
    const atual = indexar(estadoDoStore(store));
    const naFila = new Map(fila.map(m => [chave(m.colecao, m.id), m.registro === null ? null : JSON.stringify(m.registro)]));
    const out = [];
    for (const [k, json] of atual) {
      if (naFila.has(k) ? naFila.get(k) === json : base.get(k) === resumo(json)) continue;
      const [colecao, id] = separar(k);
      out.push({ colecao, id, registro: JSON.parse(json) });
    }
    for (const k of new Set([...base.keys(), ...naFila.keys()])) {
      if (atual.has(k) || (naFila.has(k) && naFila.get(k) === null)) continue;
      if (!naFila.has(k) && !base.has(k)) continue;
      const [colecao, id] = separar(k);
      if (colecao === 'config') continue;
      out.push({ colecao, id, registro: null });
    }
    return out;
  }

  function aoMudarStore() {
    if (!ativo) return;
    cancelar(timerDiff);
    timerDiff = agendar(() => {
      const mudancas = diferencas();
      if (!mudancas.length) return;
      enfileirar(mudancas);
      salvar();
      situacao('sincronizando');
      enviar();
    }, 300);
  }

  function marcarEnviado(m) {
    const k = chave(m.colecao, m.id);
    if (m.registro === null) base.delete(k); else base.set(k, resumo(JSON.stringify(m.registro)));
  }

  async function enviar() {
    if (!ativo || iniciando) return;
    if (enviando || !fila.length) { if (!fila.length && estado.situacao === 'sincronizando') situacao('ok'); return; }
    enviando = true;
    cancelar(timerEnvio); timerEnvio = null;
    const lote = fila.slice(0, 200);
    situacao('sincronizando');
    try {
      const r = await chamarApi('dados.gravar', { geracao: meta?.geracao, mudancas: lote });
      const enviados = new Map(lote.map(m => [chave(m.colecao, m.id), JSON.stringify(m.registro)]));
      fila = fila.filter(m => enviados.get(chave(m.colecao, m.id)) !== JSON.stringify(m.registro));
      lote.forEach(marcarEnviado);
      tentativa = 0;
      salvar();
      enviando = false;
      if (fila.length) return enviar();
      situacao('ok');
      return r;
    } catch (e) {
      enviando = false;
      if (e.status === 409) { await recarregarTudo(); return; }
      if (falhaDeAcesso(e)) return;
      situacao('offline', 'Sem conexão com a planilha: as alterações ficam guardadas neste aparelho e serão enviadas.');
      const espera = ESPERAS[Math.min(tentativa++, ESPERAS.length - 1)];
      timerEnvio = agendar(() => enviar(), espera);
    }
  }

  function falhaDeAcesso(e) {
    if (e.status !== 401 && e.status !== 403) return false;
    situacao('erro', e.message);
    return true;
  }

  /** Coloca os dados da planilha no store (com o que ainda está na fila por cima). */
  function adotar(remoto, r) {
    const idx = indexar(remoto);
    base = new Map([...idx].map(([k, json]) => [k, resumo(json)]));
    meta = { url: conexao()?.url || '', versao: r.versao || 0, geracao: r.geracao || '' };
    const novo = JSON.parse(JSON.stringify(remoto));
    for (const m of fila) {
      if (m.colecao === 'config') { if (m.registro) novo.config = m.registro; continue; }
      const lista = novo[m.colecao] || (novo[m.colecao] = []);
      const i = lista.findIndex(x => x.id === m.id);
      if (m.registro === null) { if (i >= 0) lista.splice(i, 1); } else if (i >= 0) lista[i] = m.registro; else lista.push(m.registro);
    }
    salvar();
    store.substituirDados(novo);
  }

  async function substituirPlanilha(local) {
    const r = await chamarApi('dados.substituir', { estado: local });
    const idx = indexar(local);
    base = new Map([...idx].map(([k, json]) => [k, resumo(json)]));
    fila = [];
    meta = { url: conexao()?.url || '', versao: r.versao || 0, geracao: r.geracao || '' };
    salvar();
  }

  async function recarregarTudo() {
    const r = await chamarApi('dados.tudo', {});
    adotar(r.estado || {}, r);
    situacao(fila.length ? 'sincronizando' : 'ok', 'Os dados da planilha foram substituídos em outro aparelho e foram recarregados.');
    if (fila.length) enviar();
  }

  /** Primeira vez deste aparelho nesta planilha: junta os dados daqui com os de lá. */
  async function primeiraSincronia() {
    const r = await chamarApi('dados.tudo', {});
    const remoto = r.estado || {};
    const local = estadoDoStore(store);
    fila = [];
    if (!temDados(remoto)) {
      await substituirPlanilha(local);
      return 'enviado';
    }
    const iguais = (() => { const a = indexar(local), b = indexar(remoto); return a.size === b.size && [...a].every(([k, v]) => b.get(k) === v); })();
    if (iguais || !temDados(local) || soDemonstracao(local)) { adotar(remoto, r); return 'planilha'; }
    const escolha = conexao()?.host ? await decidir({ local, remoto }) : 'planilha';
    if (escolha === 'aparelho') { await substituirPlanilha(local); return 'enviado'; }
    try { gravar(K_ANTERIOR, { salvoEm: new Date().toISOString(), dados: local }); } catch { /* sem espaço: segue */ }
    adotar(remoto, r);
    return 'planilha';
  }

  /** Busca o que mudou em outros aparelhos. Devolve true se algo foi aplicado. */
  async function consultar() {
    if (!ativo || consultando || iniciando) return false;
    consultando = true;
    try {
      const r = await chamarApi('dados.mudancas', { desde: meta.versao, geracao: meta.geracao });
      if (r.recarregar) { await recarregarTudo(); return true; }
      const naFila = new Set(fila.map(m => chave(m.colecao, m.id)));
      const aplicar = [];
      for (const m of r.mudancas || []) {
        marcarEnviado(m);
        if (!naFila.has(chave(m.colecao, m.id))) aplicar.push(m);
      }
      meta.versao = Math.max(meta.versao, r.versao || 0);
      salvar();
      if (estado.situacao === 'offline' || estado.situacao === 'erro') situacao(fila.length ? 'sincronizando' : 'ok');
      if (fila.length && !enviando) enviar();
      return aplicar.length ? store.aplicarExternos(aplicar) > 0 : false;
    } catch (e) {
      if (!falhaDeAcesso(e) && estado.situacao !== 'erro') situacao('offline', 'Sem conexão com a planilha: mostrando a última cópia deste aparelho.');
      return false;
    } finally {
      consultando = false;
    }
  }

  function agendarConsulta() {
    cancelar(timerConsulta);
    if (!ativo) return;
    timerConsulta = agendar(async () => { await consultar(); agendarConsulta(); }, intervaloMs);
  }

  function ligarEventos() {
    const aoVoltar = () => { if (globalThis.document?.visibilityState === 'visible') consultar(); };
    const aoReconectar = () => { enviar(); consultar(); };
    globalThis.document?.addEventListener?.('visibilitychange', aoVoltar);
    globalThis.addEventListener?.('online', aoReconectar);
    return () => {
      globalThis.document?.removeEventListener?.('visibilitychange', aoVoltar);
      globalThis.removeEventListener?.('online', aoReconectar);
    };
  }

  const api = {
    /** Liga a sincronização (depois do login). Sem conexão para os dados, não faz nada. */
    async iniciar() {
      const con = conexao();
      if (!con) { situacao('desligado'); return 'desligado'; }
      if (ativo) return 'ativo';
      ativo = true;
      if (!desassinar) desassinar = store.assinar(aoMudarStore);
      if (!desligarEventos) desligarEventos = ligarEventos();
      situacao('sincronizando');
      iniciando = (async () => {
        if (!meta || meta.url !== con.url) {
          base = new Map(); meta = { url: con.url, versao: 0, geracao: '' };
          return primeiraSincronia();
        }
        return 'retomado';
      })();
      try {
        const r = await iniciando;
        iniciando = null;
        // O que mudou aqui enquanto estava desligado (ou sem internet) entra na fila.
        enfileirar(diferencas());
        salvar();
        if (fila.length) enviar(); else situacao('ok');
        if (r === 'retomado') await consultar();
        agendarConsulta();
        return r;
      } catch (e) {
        iniciando = null;
        if (!falhaDeAcesso(e)) {
          situacao('offline', 'Sem conexão com a planilha: as alterações ficam guardadas neste aparelho e serão enviadas.');
          // Primeira vez sem internet: tenta de novo depois, sem misturar os dados.
          if (!meta?.geracao && !meta?.versao) { meta = null; ativo = false; timerConsulta = agendar(() => api.iniciar(), ESPERAS[2]); return 'offline'; }
          agendarConsulta();
        }
        return 'falha';
      }
    },

    /** Desliga (ao sair). A fila fica guardada e é enviada no próximo login. */
    parar() {
      ativo = false;
      cancelar(timerConsulta); cancelar(timerEnvio); cancelar(timerDiff);
      desassinar?.(); desassinar = null;
      desligarEventos?.(); desligarEventos = null;
      situacao('desligado');
    },

    estado: () => estado,
    aoMudarEstado(fn) { ouvintes.add(fn); fn(estado); return () => ouvintes.delete(fn); },
    consultar,
    enviar,
    pendentes: () => fila.length,
  };
  return api;
}

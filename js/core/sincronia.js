// Motor de sincronização com a nuvem (Supabase), "local primeiro": o app sempre lê e grava no aparelho;
// a nuvem é uma cópia que se mantém em dia. Cada gravação na nuvem só passa se a versão lá ainda for a
// que este aparelho viu; se outro aparelho gravou antes, junta as duas versões (sync-merge.js) e tenta de novo.
// Quando sincroniza: logo depois de uma alteração, ao receber o aviso em tempo real, ao voltar para a tela,
// quando a internet volta e numa consulta leve de tempos em tempos (rede de segurança).
import { dadosDaNuvem, iguais, juntar, COLECOES_NUVEM } from '../data/sync-merge.js';

/** O aparelho só tem os dados de exemplo (primeira vez neste navegador): nada dele deve ir para a nuvem. */
export function soDadosDeExemplo(dados) {
  return COLECOES_NUVEM.filter(c => c !== 'auditoria').every(c => (dados?.[c] || []).every(r => r?.demo === true));
}
import { uid } from './util.js';

const CHAVE_BASE = 'simulflow.nuvem.base';
const CHAVE_APARELHO = 'simulflow.nuvem.aparelho';
const CHAVE_COPIA = 'simulflow.nuvem.copia-antes';

function lerJSON(arm, chave) {
  try { return JSON.parse(arm.getItem(chave) || 'null'); } catch { return null; }
}
function gravarJSON(arm, chave, v) {
  try { arm.setItem(chave, JSON.stringify(v)); return true; } catch { return false; }
}

export function idDoAparelho(arm = globalThis.localStorage) {
  let id = null;
  try { id = arm.getItem(CHAVE_APARELHO); } catch { /* sem acesso */ }
  if (!id) { id = uid('ap-'); try { arm.setItem(CHAVE_APARELHO, id); } catch { /* sem acesso */ } }
  return id;
}

/**
 * Liga a sincronização do store com a nuvem.
 * opcoes: { equipe (identifica a equipe na base guardada), intervaloSegundos, esperaMs, armazenamento, janela, aoMudar(estado) }
 * Devolve { sincronizar(), estado(), parar() }.
 */
export function iniciarSincronia(store, nuvem, opcoes = {}) {
  const arm = opcoes.armazenamento || globalThis.localStorage;
  const janela = opcoes.janela === undefined ? globalThis.window : opcoes.janela;
  const equipe = opcoes.equipe || 'equipe';
  const esperaMs = opcoes.esperaMs ?? 800;
  const intervalo = Math.max(5, Number(opcoes.intervaloSegundos) || 20) * 1000;
  const aoMudar = opcoes.aoMudar || (() => {});
  const aparelho = idDoAparelho(arm);
  let situacao = { situacao: 'sincronizando', mensagem: '', ultimaEm: null, versao: null, tempoReal: false };
  let aplicando = false, rodando = null, deNovo = false, timer = null, parado = false;

  const mudar = parcial => { situacao = { ...situacao, ...parcial }; try { aoMudar({ ...situacao }); } catch (e) { console.error(e); } };

  // Base = última versão em comum com a nuvem (dados + número da versão), guardada no aparelho.
  const lerBase = () => { const b = lerJSON(arm, CHAVE_BASE); return b && b.equipe === equipe ? b : null; };
  const salvarBase = (versao, dados) => {
    if (!gravarJSON(arm, CHAVE_BASE, { equipe, versao, dados })) {
      // Sem espaço para a cópia da base: guarda só a versão (a próxima junção trata como primeira vez).
      gravarJSON(arm, CHAVE_BASE, { equipe, versao, dados: null });
    }
    mudar({ versao });
  };
  const locais = () => dadosDaNuvem(store.estadoBruto());

  function aplicar(dados) {
    aplicando = true;
    try { store.substituir({ ...dados, usuarios: store.todos('usuarios') }); } finally { aplicando = false; }
  }

  async function ciclo() {
    mudar({ situacao: 'sincronizando', mensagem: '' });
    for (let tentativa = 0; tentativa < 6; tentativa++) {
      const base = lerBase();
      const local = locais();
      // Caminho rápido: só este aparelho mudou desde a última vez → grava direto, com a versão que viu.
      if (base?.dados && !iguais(local, base.dados)) {
        const r = await nuvem.gravar(local, base.versao, aparelho);
        if (r.ok) { salvarBase(r.versao, local); return; }
      }
      const remoto = await nuvem.ler();
      if (base?.dados && remoto.versao === base.versao && iguais(local, base.dados)) { mudar({ versao: remoto.versao }); return; }
      if (!remoto.dados) {
        // Nuvem ainda vazia: este aparelho é o primeiro e envia os seus dados.
        const r = await nuvem.gravar(local, remoto.versao, aparelho);
        if (r.ok) { salvarBase(r.versao, local); return; }
        continue;
      }
      if (!base?.dados) gravarJSON(arm, CHAVE_COPIA, { em: new Date().toISOString(), dados: local });
      // Sem base e só com dados de exemplo: a nuvem vale inteira (o que foi excluído lá não volta deste aparelho).
      const baseUsada = base?.dados || (soDadosDeExemplo(local) ? local : null);
      const juntos = juntar(baseUsada, local, remoto.dados);
      // Alguém mexeu no aparelho enquanto a nuvem respondia: recomeça com os dados atuais.
      if (!iguais(locais(), local)) continue;
      if (!iguais(juntos, local)) aplicar(juntos);
      if (iguais(juntos, remoto.dados)) { salvarBase(remoto.versao, remoto.dados); return; }
      const r = await nuvem.gravar(juntos, remoto.versao, aparelho);
      if (r.ok) { salvarBase(r.versao, juntos); return; }
    }
    throw Object.assign(new Error('Muitos aparelhos gravando ao mesmo tempo; tentando de novo em instantes'), { tipo: 'conflito' });
  }

  async function executar() {
    let voltas = 0;
    do {
      deNovo = false;
      try {
        await ciclo();
        const pendente = (() => { const b = lerBase(); return !b?.dados || !iguais(locais(), b.dados); })();
        // Mudou algo durante o envio (ou os dados aplicados ganharam valores padrão): mais uma volta.
        if (pendente && ++voltas < 4) deNovo = true;
        mudar({ situacao: pendente ? 'pendente' : 'em-dia', mensagem: '', ultimaEm: new Date().toISOString() });
      } catch (e) {
        const offline = e?.tipo === 'rede' || (globalThis.navigator && globalThis.navigator.onLine === false);
        mudar({ situacao: offline ? 'offline' : 'erro', mensagem: e?.message || String(e) });
        return;
      }
    } while (deNovo && !parado);
  }

  function sincronizar() {
    if (parado) return Promise.resolve();
    if (rodando) { deNovo = true; return rodando; }
    rodando = executar().finally(() => { rodando = null; });
    return rodando;
  }

  const agendar = () => { clearTimeout(timer); timer = setTimeout(sincronizar, esperaMs); };
  const desligarStore = store.assinar(() => {
    if (aplicando || parado) return;
    const b = lerBase();
    if (b?.dados && iguais(locais(), b.dados)) return; // mudou só o que não vai para a nuvem (ex.: contas)
    mudar({ situacao: 'pendente' });
    agendar();
  });

  const desligarTempoReal = nuvem.ouvir
    ? nuvem.ouvir(msg => { const b = lerBase(); if (!b || Number(msg?.versao) > b.versao) sincronizar(); }, ok => mudar({ tempoReal: ok }))
    : () => {};

  // Rede de segurança: consulta leve da versão (o aviso em tempo real pode se perder).
  const periodico = setInterval(async () => {
    if (rodando || parado) return;
    if (janela?.document?.visibilityState === 'hidden') return;
    try {
      const v = await nuvem.versao();
      const b = lerBase();
      if (!b || v !== b.versao || !b.dados || !iguais(locais(), b.dados)) sincronizar();
      else if (situacao.situacao !== 'em-dia') mudar({ situacao: 'em-dia', mensagem: '', ultimaEm: new Date().toISOString() });
    } catch (e) {
      mudar({ situacao: e?.tipo === 'rede' ? 'offline' : 'erro', mensagem: e?.message || String(e) });
    }
  }, intervalo);
  const aoVoltar = () => { if (janela?.document?.visibilityState !== 'hidden') sincronizar(); };
  janela?.addEventListener?.('online', sincronizar);
  janela?.document?.addEventListener?.('visibilitychange', aoVoltar);

  return {
    sincronizar,
    estado: () => ({ ...situacao }),
    parar() {
      parado = true;
      clearTimeout(timer); clearInterval(periodico);
      desligarStore(); desligarTempoReal();
      janela?.removeEventListener?.('online', sincronizar);
      janela?.document?.removeEventListener?.('visibilitychange', aoVoltar);
    },
  };
}

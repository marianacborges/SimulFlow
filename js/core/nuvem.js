// Ligação com o Supabase (sem biblioteca): funções RPC pela API REST e aviso em tempo real pelo
// Realtime (WebSocket). A tabela não é acessível direto: só as funções sf_ler, sf_versao e sf_gravar,
// que exigem o código da equipe (config/app.json › nuvem).
import { config } from './config.js';

export function configNuvem() {
  const n = config.app?.nuvem;
  return n?.url && n?.chave && n?.equipe ? n : null;
}

function erro(mensagem, tipo) {
  const e = new Error(mensagem);
  e.tipo = tipo;
  return e;
}

/** SHA-256 em hexadecimal (o tópico do tempo real vem do hash do código, como no banco). */
export async function sha256Hex(texto) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(texto)));
  return [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, '0')).join('');
}

export function criarNuvem({ url, chave, equipe }, { fetch: f = globalThis.fetch, WebSocket: WS = globalThis.WebSocket } = {}) {
  const base = String(url).replace(/\/+$/, '');

  async function rpc(nome, corpo, limiteMs = 20000) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), limiteMs);
    let resp;
    try {
      resp = await f(`${base}/rest/v1/rpc/${nome}`, {
        method: 'POST', signal: ctrl.signal,
        headers: { 'Content-Type': 'application/json', apikey: chave, Authorization: `Bearer ${chave}` },
        body: JSON.stringify(corpo),
      });
    } catch (e) {
      throw erro(e?.name === 'AbortError' ? 'A nuvem demorou demais para responder' : 'Sem conexão com a nuvem', 'rede');
    } finally {
      clearTimeout(t);
    }
    const texto = await resp.text().catch(() => '');
    let j = null;
    try { j = texto ? JSON.parse(texto) : null; } catch { /* resposta não JSON */ }
    if (!resp.ok) throw erro(j?.message || `Erro na nuvem (HTTP ${resp.status})`, resp.status === 401 || resp.status === 403 ? 'acesso' : 'servidor');
    return j;
  }

  return {
    /** { versao, dados, atualizadoEm, atualizadoPor } ou erro se a equipe não existir. */
    async ler() {
      const r = await rpc('sf_ler', { p_codigo: equipe });
      const linha = Array.isArray(r) ? r[0] : r;
      if (!linha) throw erro('Equipe não encontrada na nuvem. Confira o código da equipe.', 'equipe');
      return { versao: Number(linha.versao) || 0, dados: linha.dados && Object.keys(linha.dados).length ? linha.dados : null, atualizadoEm: linha.atualizado_em, atualizadoPor: linha.atualizado_por };
    },
    async versao() {
      const r = await rpc('sf_versao', { p_codigo: equipe }, 10000);
      if (r === null || r === undefined) throw erro('Equipe não encontrada na nuvem. Confira o código da equipe.', 'equipe');
      return Number(r) || 0;
    },
    /** { ok: true, versao } ou { ok: false, conflito: true, versao } quando outro aparelho gravou antes. */
    async gravar(dados, versao, aparelho) {
      const r = await rpc('sf_gravar', { p_codigo: equipe, p_dados: dados, p_versao: versao, p_aparelho: aparelho }, 30000);
      return { ok: !!r?.ok, conflito: !!r?.conflito, versao: Number(r?.versao) || 0 };
    },
    /**
     * Fica ouvindo o aviso "versao" do tempo real. Reconecta sozinho. Devolve uma função que desliga.
     * Sem WebSocket (ou se o Realtime falhar), a sincronização segue pelas consultas periódicas.
     */
    ouvir(aoReceber, aoMudarConexao = () => {}) {
      if (!WS) return () => {};
      let ws = null, vivo = true, ref = 0, batida = null, espera = 2000, religar = null;
      const topico = sha256Hex(equipe).then(h => 'realtime:sf-' + h.slice(0, 24));
      const enviar = m => { try { ws?.readyState === 1 && ws.send(JSON.stringify(m)); } catch { /* conexão caiu */ } };
      const conectar = async () => {
        if (!vivo) return;
        const t = await topico;
        const wsUrl = base.replace(/^http/, 'ws') + `/realtime/v1/websocket?apikey=${encodeURIComponent(chave)}&vsn=1.0.0`;
        try { ws = new WS(wsUrl); } catch { agendar(); return; }
        ws.onopen = () => {
          espera = 2000;
          const r = String(++ref);
          enviar({ topic: t, event: 'phx_join', payload: { config: { broadcast: { self: false, ack: false }, presence: { key: '' }, postgres_changes: [], private: false }, access_token: chave }, ref: r, join_ref: r });
          clearInterval(batida);
          batida = setInterval(() => enviar({ topic: 'phoenix', event: 'heartbeat', payload: {}, ref: String(++ref) }), 25000);
        };
        ws.onmessage = ev => {
          let m;
          try { m = JSON.parse(ev.data); } catch { return; }
          if (m.topic !== t) return;
          if (m.event === 'phx_reply' && m.payload?.status === 'ok') aoMudarConexao(true);
          const p = m.payload;
          if (m.event === 'broadcast' && p?.event === 'versao') aoReceber(p.payload || {});
        };
        ws.onclose = () => { clearInterval(batida); aoMudarConexao(false); agendar(); };
        ws.onerror = () => { try { ws.close(); } catch { /* já fechado */ } };
      };
      const agendar = () => {
        if (!vivo) return;
        clearTimeout(religar);
        religar = setTimeout(conectar, espera);
        espera = Math.min(espera * 2, 60000);
      };
      conectar();
      return () => { vivo = false; clearInterval(batida); clearTimeout(religar); try { ws?.close(); } catch { /* já fechado */ } };
    },
  };
}

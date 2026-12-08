// Junção de 3 vias dos dados do SimulFlow (sem DOM e sem rede): base = última versão em comum,
// local = este aparelho agora, nuvem = o que está no Supabase agora. Comparando cada lado com a base,
// sabemos quem mudou o quê e juntamos registro a registro, sem que uma alteração apague a outra.
import { COLECOES } from './store.js';

/** Coleções que vão para a nuvem. As contas (usuarios) continuam na planilha de usuários. */
export const COLECOES_NUVEM = COLECOES.filter(c => c !== 'usuarios');

/** JSON com as chaves em ordem fixa, para comparar dois registros sem depender da ordem das chaves. */
export function estavel(v) {
  if (Array.isArray(v)) return '[' + v.map(estavel).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => JSON.stringify(k) + ':' + estavel(v[k])).join(',') + '}';
  return JSON.stringify(v ?? null);
}

export const iguais = (a, b) => estavel(a) === estavel(b);

const quando = r => String(r?.atualizadoEm || r?.criadoEm || r?.em || '');

/** Só a parte dos dados que vai para a nuvem (sem as contas). */
export function dadosDaNuvem(estado) {
  const d = { config: JSON.parse(JSON.stringify(estado?.config || {})) };
  for (const c of COLECOES_NUVEM) d[c] = JSON.parse(JSON.stringify(Array.isArray(estado?.[c]) ? estado[c] : []));
  return d;
}

function juntarLista(base = [], local = [], nuvem = []) {
  const B = new Map(base.filter(r => r?.id).map(r => [r.id, r]));
  const L = new Map(local.filter(r => r?.id).map(r => [r.id, r]));
  const nuvemPorId = new Map(nuvem.filter(r => r?.id).map(r => [r.id, r]));
  const resultado = [];
  const vistos = new Set();
  const decidir = id => {
    const b = B.get(id), l = L.get(id), n = nuvemPorId.get(id);
    if (l && n) {
      if (iguais(l, n) || iguais(n, b)) return l;
      if (iguais(l, b)) return n;
      return quando(l) > quando(n) ? l : n; // os dois editaram: vale a alteração mais recente
    }
    const unico = l || n;
    if (!b) return unico; // registro novo de um dos lados
    return iguais(unico, b) ? null : unico; // apagado de um lado: some, a não ser que o outro tenha editado
  };
  for (const r of nuvem) {
    if (!r?.id || vistos.has(r.id)) continue;
    vistos.add(r.id);
    const v = decidir(r.id);
    if (v) resultado.push(v);
  }
  for (const r of local) {
    if (!r?.id || vistos.has(r.id)) continue;
    vistos.add(r.id);
    const v = decidir(r.id);
    if (v) resultado.push(v);
  }
  return resultado;
}

function juntarConfig(base = {}, local = {}, nuvem = {}) {
  const r = {};
  for (const k of new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(nuvem)])) {
    if (k === 'contadores') continue;
    const b = base[k], l = local[k], n = nuvem[k];
    const v = iguais(l, b) ? n : iguais(n, b) ? l : n; // os dois mudaram a mesma opção: fica a da nuvem
    if (v !== undefined) r[k] = v;
  }
  // Contadores só sobem: fica o maior de cada um.
  const cont = {};
  for (const fonte of [base.contadores, local.contadores, nuvem.contadores]) {
    for (const [k, v] of Object.entries(fonte || {})) cont[k] = Math.max(cont[k] || 0, Number(v) || 0);
  }
  r.contadores = cont;
  return r;
}

/**
 * FAs criadas ao mesmo tempo em dois aparelhos podem ter recebido o mesmo número (FA-013).
 * A mais antiga fica com o número; as outras recebem os próximos números livres.
 */
export function renumerarFAs(dados) {
  const fas = dados.fas || [];
  const num = s => { const m = /^FA-(\d+)$/.exec(String(s || '')); return m ? Number(m[1]) : 0; };
  let maior = Math.max(Number(dados.config?.contadores?.fa) || 0, ...fas.map(f => num(f.numero)), 0);
  const ordem = fas.slice().sort((a, b) => String(a.criadoEm || '').localeCompare(String(b.criadoEm || '')) || String(a.id).localeCompare(String(b.id)));
  const usados = new Set();
  const trocas = [];
  for (const f of ordem) {
    if (!f.numero || !usados.has(f.numero)) { usados.add(f.numero); continue; }
    const antigo = f.numero;
    maior++;
    f.numero = 'FA-' + String(maior).padStart(3, '0');
    usados.add(f.numero);
    trocas.push({ id: f.id, de: antigo, para: f.numero });
  }
  if (trocas.length) {
    for (const ev of dados.eventos || []) {
      const t = trocas.find(x => x.id === ev.faId);
      if (t && ev.ref === t.de) ev.ref = t.para;
    }
  }
  dados.config = { ...(dados.config || {}), contadores: { ...(dados.config?.contadores || {}), fa: maior } };
  return trocas;
}

/**
 * Junta base, local e nuvem. Sem base (primeira vez neste aparelho), entra tudo dos dois lados
 * (registro editado nos dois: vale o mais recente; opção mudada nos dois: vale a da nuvem).
 * "geracao" muda quando o host substitui todos os dados (demonstração, limpar, importar backup):
 * nesse caso não há junção, vence o lado que substituiu (se os dois substituíram, a nuvem).
 */
export function juntar(base, local, nuvem) {
  if (!nuvem) return dadosDaNuvem(local);
  base = base || { config: {} };
  const gB = base.config?.geracao, gL = local.config?.geracao, gN = nuvem.config?.geracao;
  if (gN !== gB) return dadosDaNuvem(nuvem);
  if (gL !== gB) return dadosDaNuvem(local);
  const r = { config: juntarConfig(base.config, local.config, nuvem.config) };
  for (const c of COLECOES_NUVEM) r[c] = juntarLista(base[c], local[c], nuvem[c]);
  // Partes que esta versão do site não conhece (de uma versão mais nova): ficam como estão na nuvem.
  for (const k of Object.keys(nuvem)) if (!(k in r)) r[k] = nuvem[k];
  const copia = JSON.parse(JSON.stringify(r)); // renumerarFAs altera os registros: nunca os dos lados de entrada
  renumerarFAs(copia);
  return copia;
}

// Ficha da atividade (FA): resumo detalhado de tudo o que aconteceu na atividade — operações das peças ligadas,
// apontamentos (quem fez e quando), materiais consumidos, inspeções e assinatura. Aparece na página da FA (PCP)
// e pode ser impressa ou salva em PDF.
import { html, badge, botao, toast, esc } from '../core/ui.js';
import { dataHora, data, numero } from '../core/util.js';
import { pecasDoItem, rotuloPeca, execucaoAtual, statusExibidoFA } from '../data/regras.js';

const SITUACAO = { 'concluída': 'Concluída', 'aguardando inspeção': 'Aguardando inspeção', reprovada: 'Reprovada: refazer', estornada: 'Desfeita', pendente: 'Pendente' };
const TOM = { 'concluída': 'green', 'aguardando inspeção': 'amber', reprovada: 'red', estornada: 'neutral', pendente: 'neutral' };
const feitoPor = ex => ex?.executor?.nome || ex?.ator || '';
const qtd = (n, un) => `${numero(n, 3)} ${un || ''}`.trim();
const nomeItem = i => `${i.codigo}${i.serie ? ' · ' + i.serie : ''}`;

/** Junta os dados da ficha a partir do que está gravado (nada é digitado à parte). */
export function dadosFichaFA(store, fa) {
  const itens = (fa.itemIds || []).map(id => store.obter('itens', id)).filter(Boolean);
  const execucoes = store.filtrar('execucoes', e => itens.some(i => i.id === e.itemId));
  const etapa = id => store.obter('etapas', id)?.nome || '—';
  // Operações: cada processo de cada peça, na ordem do roteiro (10, 20, 30…).
  const operacoes = [];
  for (const item of itens) {
    (item.processos || []).forEach((proc, k) => {
      for (let p = 1; p <= pecasDoItem(item); p++) {
        const ex = execucaoAtual(execucoes, item.id, proc.id, p);
        operacoes.push({ op: (k + 1) * 10, item, peca: p, proc, centro: etapa(proc.etapaId), ex, situacao: ex?.status || 'pendente' });
      }
    });
  }
  // Apontamentos: o histórico da FA e cada registro feito nas peças, em ordem de data.
  const apontamentos = [];
  for (const a of store.filtrar('auditoria', a => a.entidadeId === fa.id)) {
    const atividade = a.acao === 'Status da FA' ? `FA: ${a.antes?.status || '—'} → ${a.depois?.status || '—'}` : a.acao === 'FA cadastrada' ? 'FA aberta' : a.acao;
    apontamentos.push({ em: a.em, atividade, quem: a.ator, nota: a.nota || '' });
  }
  for (const ex of execucoes) {
    const item = itens.find(i => i.id === ex.itemId);
    const onde = `${nomeItem(item)} · ${rotuloPeca(item, ex.peca)}`;
    apontamentos.push({ em: ex.criadoEm, atividade: `${ex.processo}: concluído (${onde})`, quem: feitoPor(ex) + (ex.executor && ex.executor.nome !== ex.ator ? ` · registrado por ${ex.ator}` : ''), nota: ex.nota || '' });
    if (ex.inspecao) apontamentos.push({ em: ex.inspecao.em, atividade: `Inspeção de ${ex.processo}: ${ex.inspecao.resultado} (${onde})`, quem: ex.inspecao.por, nota: ex.inspecao.nota || '' });
    if (ex.estorno) apontamentos.push({ em: ex.estorno.em, atividade: `Registro de ${ex.processo} desfeito (${onde})`, quem: ex.estorno.por, nota: ex.estorno.nota || '' });
  }
  apontamentos.sort((a, b) => String(a.em || '').localeCompare(String(b.em || '')));
  // Materiais baixados pelos registros válidos.
  const materiais = [];
  for (const ex of execucoes.filter(e => e.status !== 'estornada')) {
    const item = itens.find(i => i.id === ex.itemId);
    for (const c of ex.consumo || []) materiais.push({ nome: c.nome, codigo: c.codigo || '', quantidade: qtd(c.quantidade, c.unidade), onde: `${nomeItem(item)} · ${rotuloPeca(item, ex.peca)}`, quando: c.daPeca ? 'Peça pronta' : ex.processo, semCadastro: !!c.semCadastro });
  }
  // Inspeções: processos que exigem inspeção e a inspeção do item (Qualidade).
  const inspecoes = [];
  for (const o of operacoes.filter(o => o.proc.exigeInspecao)) {
    inspecoes.push({ analise: o.proc.nome, onde: `${nomeItem(o.item)} · ${rotuloPeca(o.item, o.peca)}`,
      resultado: o.ex?.inspecao?.resultado || (o.ex ? 'Aguardando inspeção' : 'Processo não feito'), em: o.ex?.inspecao?.em || '', por: o.ex?.inspecao?.por || '', nota: o.ex?.inspecao?.nota || '' });
  }
  for (const i of itens.filter(i => i.laudo)) {
    inspecoes.push({ analise: 'Inspeção do item', onde: nomeItem(i), resultado: i.laudo.status, em: i.laudo.em || '', por: i.laudo.por || '', nota: i.laudo.nota || '' });
  }
  const pedidos = [...new Set(itens.map(i => store.obter('pedidos', i.pedidoId)?.numero).filter(Boolean))];
  const abertura = apontamentos.find(a => a.atividade === 'FA aberta')?.em || fa.criadoEm;
  return { fa, itens, operacoes, apontamentos, materiais, inspecoes, pedidos, abertura, obra: store.obter('obras', fa.obraId)?.nome || '—' };
}

/** Seções da ficha na página da FA. */
export function secaoFichaFA(ctx, fa) {
  const d = dadosFichaFA(ctx.store, fa);
  const tabela = (cab, linhas, vazioTexto) => linhas.length
    ? html`<div class="table-scroll"><table><thead><tr>${cab.map(c => html`<th>${c}</th>`)}</tr></thead><tbody>${linhas}</tbody></table></div>`
    : html`<p class="muted small">${vazioTexto}</p>`;
  return html`<section class="section panel ficha-fa" id="ficha-fa">
    <div class="title-row"><div><h2>Ficha da atividade</h2><p class="muted small">Resumo de tudo o que foi feito nesta FA, montado a partir dos registros do sistema.</p></div>
      ${botao('Imprimir / PDF', { acao: 'fa-ficha-pdf', dados: { id: fa.id }, v: 'outline', icone: 'download' })}</div>
    <h3>Operações</h3>
    ${tabela(['Op.', 'Operação', 'Centro de trabalho', 'Peça', 'Situação', 'Feito por', 'Data/hora'], d.operacoes.map(o => html`<tr>
      <td>${o.op}</td><td><strong>${o.proc.nome}</strong>${o.proc.quantidade ? html`<span class="subline">${qtd(o.proc.quantidade, o.proc.unidade)} por peça</span>` : ''}${o.proc.exigeInspecao ? html`<span class="subline">exige inspeção</span>` : ''}</td>
      <td>${o.centro}</td><td>${nomeItem(o.item)}<span class="subline">${rotuloPeca(o.item, o.peca)}</span></td>
      <td>${badge(SITUACAO[o.situacao] || o.situacao, TOM[o.situacao])}</td><td>${o.ex ? feitoPor(o.ex) : '—'}</td><td>${o.ex ? dataHora(o.ex.criadoEm) : '—'}</td></tr>`),
      'Os itens desta FA não têm processos cadastrados no roteiro.')}
    <h3>Registro de apontamentos</h3>
    ${tabela(['Data/hora', 'Atividade', 'Por', 'Observação'], d.apontamentos.map(a => html`<tr><td>${dataHora(a.em)}</td><td>${a.atividade}</td><td>${a.quem}</td><td>${a.nota || '—'}</td></tr>`), 'Nenhum apontamento ainda.')}
    <h3>Materiais consumidos</h3>
    ${tabela(['Material', 'Quantidade', 'Peça', 'Baixado em'], d.materiais.map(m => html`<tr><td><strong>${m.nome}</strong>${m.codigo ? html`<span class="subline">${m.codigo}</span>` : ''}${m.semCadastro ? html`<span class="subline">não cadastrado no Almoxarifado</span>` : ''}</td><td>${m.quantidade}</td><td>${m.onde}</td><td>${m.quando}</td></tr>`), 'Nenhum material baixado até agora.')}
    <h3>Inspeção</h3>
    ${tabela(['Análise', 'Peça / item', 'Resultado', 'Data', 'Aprovação', 'Observação'], d.inspecoes.map(i => html`<tr><td>${i.analise}</td><td>${i.onde}</td><td>${i.resultado}</td><td>${i.em ? dataHora(i.em) : '—'}</td><td>${i.por || '—'}</td><td>${i.nota || '—'}</td></tr>`), 'Nenhuma inspeção prevista para os itens desta FA.')}
  </section>`;
}

/** Abre a ficha num documento próprio para imprimir ou salvar em PDF. */
export function imprimirFichaFA(ctx, fa) {
  const d = dadosFichaFA(ctx.store, fa);
  const w = window.open('', '_blank');
  if (!w) { toast('Permita janelas pop-up para gerar o PDF', 'erro'); return; }
  const t = (cab, linhas, vazioTexto) => linhas.length
    ? `<table><thead><tr>${cab.map(c => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${linhas.map(l => `<tr>${l.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`
    : `<p class="muted">${esc(vazioTexto)}</p>`;
  const campo = (rotulo, valor) => `<div><small>${esc(rotulo)}</small><b>${esc(valor || '—')}</b></div>`;
  const conclusao = d.apontamentos.filter(a => /→ Concluída/.test(a.atividade)).pop()?.em || fa.concluidaEm;
  w.document.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(fa.numero)} - ficha da atividade</title><style>
    body{font-family:Arial,Helvetica,sans-serif;font-size:11px;color:#1d2b42;margin:22px}
    header{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:3px solid #1f3a64;padding-bottom:8px}
    header .marca{font-size:16px;font-weight:700;color:#2563c9}header h1{font-size:18px;margin:0;letter-spacing:1px}header .num{font-size:14px;font-weight:700}
    h2{font-size:12px;margin:16px 0 0;padding:5px 8px;background:#1f3a64;color:#fff;text-transform:uppercase;letter-spacing:.5px}
    .grade{display:grid;grid-template-columns:repeat(4,1fr);border:1px solid #c9d2e0;border-top:0}.grade div{padding:6px 8px;border-top:1px solid #c9d2e0;border-right:1px solid #c9d2e0}
    .grade small{display:block;color:#667;font-size:9px;text-transform:uppercase}.grade b{font-size:11px}
    table{width:100%;border-collapse:collapse}th,td{border:1px solid #c9d2e0;padding:5px 6px;text-align:left;vertical-align:top}th{background:#e8edf5;font-size:10px}
    tr{page-break-inside:avoid}.texto{border:1px solid #c9d2e0;border-top:0;padding:8px;white-space:pre-wrap}.muted{color:#778;border:1px solid #c9d2e0;border-top:0;margin:0;padding:8px}
    .assin{display:grid;grid-template-columns:1fr 1fr 1fr;gap:28px;margin-top:40px}.assin div{border-top:1px solid #1d2b42;padding-top:4px;text-align:center;font-size:10px}
    footer{margin-top:22px;font-size:9px;color:#667;border-top:1px solid #c9d2e0;padding-top:6px}@page{margin:12mm}</style></head><body>
    <header><div><div class="marca">SimulFlow</div><h1>FICHA DE ATIVIDADE (FA)</h1></div><div class="num">${esc(fa.numero)}</div></header>
    <h2>Identificação</h2><div class="grade">
      ${campo('FA', `${fa.numero} · ${fa.titulo}`)}${campo('Status', statusExibidoFA(fa))}${campo('Obra', d.obra)}${campo('Pedido', d.pedidos.join(', '))}
      ${campo('Itens / peças', d.itens.map(nomeItem).join(', '))}${campo('Setores', `${fa.setorOrigem} → ${fa.setorDestino}`)}${campo('Responsável', fa.responsavelNome)}${campo('Prazo', data(fa.prazo))}
      ${campo('Abertura', d.abertura ? dataHora(d.abertura) : '')}${campo('Conclusão', conclusao ? dataHora(conclusao) : 'Em aberto')}${campo('Operações', `${d.operacoes.filter(o => o.ex).length} de ${d.operacoes.length} registradas`)}${campo('Materiais baixados', String(d.materiais.length))}</div>
    <h2>Informações complementares</h2><div class="texto">${esc(fa.descricao || 'Sem descrição.')}${d.itens.filter(i => i.observacoesRoteiro?.texto).map(i => `\n\nObservações do roteiro (${esc(nomeItem(i))}): ${esc(i.observacoesRoteiro.texto)}`).join('')}</div>
    <h2>Operações</h2>${t(['Op.', 'Operação', 'Centro de trabalho', 'Peça', 'Situação', 'Feito por', 'Data/hora'], d.operacoes.map(o => [o.op, o.proc.nome + (o.proc.exigeInspecao ? ' (exige inspeção)' : ''), o.centro, `${nomeItem(o.item)} · ${rotuloPeca(o.item, o.peca)}`, SITUACAO[o.situacao] || o.situacao, o.ex ? feitoPor(o.ex) : '—', o.ex ? dataHora(o.ex.criadoEm) : '—']), 'Os itens desta FA não têm processos cadastrados no roteiro.')}
    <h2>Registro de apontamentos</h2>${t(['Data/hora', 'Atividade', 'Por', 'Observação'], d.apontamentos.map(a => [dataHora(a.em), a.atividade, a.quem, a.nota || '—']), 'Nenhum apontamento ainda.')}
    <h2>Materiais consumidos</h2>${t(['Material', 'Código', 'Quantidade', 'Peça', 'Baixado em'], d.materiais.map(m => [m.nome + (m.semCadastro ? ' (não cadastrado)' : ''), m.codigo || '—', m.quantidade, m.onde, m.quando]), 'Nenhum material baixado até agora.')}
    <h2>Inspeção</h2>${t(['Análise', 'Peça / item', 'Resultado', 'Data', 'Aprovação', 'Observação'], d.inspecoes.map(i => [i.analise, i.onde, i.resultado, i.em ? dataHora(i.em) : '—', i.por || '—', i.nota || '—']), 'Nenhuma inspeção prevista para os itens desta FA.')}
    <div class="assin"><div>${esc(fa.responsavelNome)}<br>Responsável pela FA</div><div>Produção</div><div>Qualidade</div></div>
    <footer>Assinatura digital: gerado por ${esc(ctx.usuario?.nome || '')} em ${esc(new Date().toLocaleString('pt-BR'))} a partir dos registros do SimulFlow. Os dados refletem o momento da geração.</footer>
    <script>window.onload=function(){setTimeout(function(){window.print()},250)}<\/script></body></html>`);
  w.document.close();
}


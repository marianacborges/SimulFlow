// Roteiro do item (por peça): grade peças × processos para o operador registrar o que foi feito
// (Produção › Fabricação), os materiais do item com a situação no Almoxarifado e a inspeção (Qualidade).
// Os processos e materiais são cadastrados no formulário do item (Projetos/Obras › Novo item).
import { html, raw, ic, botao, badge, campo, seletor, modal, toast, vazio, progresso, cabecalho, stat } from '../core/ui.js';
import { numero, dataHora, data } from '../core/util.js';
import { pecasDoItem, rotuloPeca, execucaoAtual, resumoRoteiro, materiaisDoItem, resolverMaterial, statusExibidoFA } from '../data/regras.js';
import { conexao, chamar } from '../core/conexao.js';

const ICONE = { 'concluída': 'check', 'aguardando inspeção': 'clock', reprovada: 'x', pendente: '' };
const ROTULO = { 'concluída': 'Concluído', 'aguardando inspeção': 'Aguardando inspeção', reprovada: 'Reprovado: refazer', pendente: 'Pendente' };
const TOM = { 'concluída': 'green', 'aguardando inspeção': 'amber', reprovada: 'red', pendente: 'neutral' };

const qtd = (n, un) => `${numero(n, 3)} ${un || ''}`.trim();
/** Quem fez o processo (escolhido ao concluir); registros antigos: quem registrou. */
const feitoPor = ex => ex?.executor?.nome || ex?.ator || '';

// Colaboradores da Presença para o campo "Quem fez" (planilha do dia, guardada por 2 minutos).
const presencaCache = { em: 0, presentes: [], outros: [] };
async function colaboradoresPresenca() {
  if (!conexao()) return presencaCache;
  if (Date.now() - presencaCache.em < 120000) return presencaCache;
  const r = await chamar('hoje', {});
  const p = r?.planilha || {};
  const unicos = lista => { const vistos = new Set(); return (lista || []).filter(c => c?.nome && !vistos.has(c.matricula || c.nome) && vistos.add(c.matricula || c.nome)); };
  presencaCache.presentes = unicos([...(p.presentes || []), ...(p.aposFechamento || [])]);
  presencaCache.outros = unicos(p.ausentes).filter(c => !presencaCache.presentes.some(x => (x.matricula || x.nome) === (c.matricula || c.nome)));
  presencaCache.em = Date.now();
  return presencaCache;
}
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const opcaoColaborador = c => `<option value="${esc('p:' + (c.matricula || '') + '|' + c.nome)}">${esc(c.nome)}${c.funcao ? ' · ' + esc(c.funcao) : ''}${c.matricula ? ' (' + esc(c.matricula) + ')' : ''}</option>`;

/** Campo "Quem fez": usuários do sistema e, se a Presença estiver conectada, os colaboradores do dia. */
function campoQuemFez(ctx) {
  const usuarios = ctx.store.filtrar('usuarios', x => x.ativo !== false).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  const eu = ctx.usuario;
  const opcoes = `<optgroup label="Usuários do sistema">${usuarios.map(x => `<option value="u:${esc(x.id)}"${x.id === eu.id ? ' selected' : ''}>${esc(x.nome)}${x.id === eu.id ? ' (você)' : ''}</option>`).join('')}</optgroup>`
    + (conexao() ? '<optgroup label="Presença de hoje" data-presenca><option disabled>Carregando a planilha do dia…</option></optgroup>' : '');
  return campo('Quem fez', html`<select name="executor" aria-label="Quem fez o processo">${raw(opcoes)}</select>`, { full: true, ajuda: conexao() ? 'Escolha um usuário do sistema ou alguém da Presença de hoje.' : 'Escolha um usuário do sistema. Com a Presença conectada, aparecem também os colaboradores do dia.' });
}
function preencherPresenca(form) {
  const grupo = form.querySelector('optgroup[data-presenca]');
  if (!grupo) return;
  colaboradoresPresenca().then(c => {
    if (!grupo.isConnected) return;
    grupo.innerHTML = c.presentes.length ? c.presentes.map(opcaoColaborador).join('') : '<option disabled>Ninguém passou o crachá hoje</option>';
    grupo.label = 'Presentes hoje (Presença)';
    if (c.outros.length) grupo.insertAdjacentHTML('afterend', `<optgroup label="Outros colaboradores (Presença)">${c.outros.map(opcaoColaborador).join('')}</optgroup>`);
  }).catch(() => { if (grupo.isConnected) grupo.innerHTML = '<option disabled>Não foi possível carregar a Presença</option>'; });
}

/** Materiais do item que não estão cadastrados no Almoxarifado (para sinalizar). */
export function materiaisSemCadastro(item, materiais) {
  return (item?.materiais || []).filter(l => !resolverMaterial(l, materiais));
}

/** Grade e materiais do roteiro de um item. pagina: true dentro da página do roteiro (sem o título da seção). */
export function secaoRoteiroItem(ctx, item, { pagina = false } = {}) {
  const { store } = ctx;
  const execucoes = store.filtrar('execucoes', e => e.itemId === item.id);
  const n = pecasDoItem(item);
  const r = resumoRoteiro(item, execucoes);
  const etapa = id => store.obter('etapas', id);
  const linhas = [];
  for (let p = 1; p <= n; p++) {
    linhas.push(html`<tr><th scope="row">${rotuloPeca(item, p)}</th>${item.processos.map(proc => {
      const ex = execucaoAtual(execucoes, item.id, proc.id, p);
      const st = ex?.status || 'pendente';
      const titulo = `${proc.nome} · ${rotuloPeca(item, p)}: ${ROTULO[st]}${ex ? ` (${feitoPor(ex)}, ${dataHora(ex.criadoEm)})` : ''}`;
      return html`<td><button type="button" class="celula ${TOM[st]}" data-acao="roteiro-celula" data-item="${item.id}" data-proc="${proc.id}" data-peca="${p}" title="${titulo}" aria-label="${titulo}">${ICONE[st] ? ic(ICONE[st], 16) : ''}</button></td>`;
    })}</tr>`);
  }
  const grade = html`<div class="table-wrap roteiro-grade"><div class="table-scroll"><table><thead><tr><th>Peça</th>${item.processos.map(proc => html`<th title="${proc.nome}">${proc.nome}<span class="subline">${[etapa(proc.etapaId)?.nome !== proc.nome ? etapa(proc.etapaId)?.nome : '', proc.quantidade ? qtd(proc.quantidade, proc.unidade) : '', proc.exigeInspecao ? 'inspeção' : ''].filter(Boolean).join(' · ')}</span></th>`)}</tr></thead>
    <tbody>${linhas}</tbody></table></div>
    <div class="table-footer"><span class="legenda">${['pendente', 'concluída', 'aguardando inspeção', 'reprovada'].map(s => html`<span><i class="celula mini ${TOM[s]}">${ICONE[s] ? ic(ICONE[s], 11) : ''}</i>${ROTULO[s]}</span>`)}</span>
      <span>Toque numa célula para registrar</span></div></div>`;
  // Situação de cada peça: o último processo registrado (quem e quando) e o próximo que falta.
  const situacao = [];
  for (let p = 1; p <= n; p++) {
    const atuais = item.processos.map(proc => ({ proc, ex: execucaoAtual(execucoes, item.id, proc.id, p) }));
    const feitos = atuais.filter(a => a.ex).sort((a, b) => String(b.ex.criadoEm || '').localeCompare(String(a.ex.criadoEm || '')));
    if (!feitos.length) continue;
    const proximo = atuais.find(a => !a.ex || a.ex.status === 'reprovada');
    situacao.push({ p, ultimo: feitos[0], proximo });
  }
  situacao.sort((a, b) => String(b.ultimo.ex.criadoEm || '').localeCompare(String(a.ultimo.ex.criadoEm || '')));
  const LIMITE_SITUACAO = 10;
  const tabelaSituacao = situacao.length ? html`<div class="table-wrap situacao-pecas"><div class="table-head"><h3>Último registro de cada peça</h3></div><div class="table-scroll"><table><thead><tr><th>Peça</th><th>Último processo</th><th>Situação</th><th>Por</th><th>Quando</th><th>Próximo</th></tr></thead><tbody>
    ${situacao.slice(0, LIMITE_SITUACAO).map(s => { const ex = s.ultimo.ex;
      return html`<tr><td><strong>${rotuloPeca(item, s.p)}</strong></td><td>${s.ultimo.proc.nome}</td><td>${badge(ROTULO[ex.status] || ex.status, TOM[ex.status])}</td><td>${feitoPor(ex)}</td><td>${dataHora(ex.criadoEm)}</td>
        <td>${s.proximo ? s.proximo.proc.nome : badge('Peça pronta', 'green')}</td></tr>`; })}
    </tbody></table></div>${situacao.length > LIMITE_SITUACAO ? html`<div class="table-footer"><span>Mostrando as ${LIMITE_SITUACAO} peças com registro mais recente de ${situacao.length}.</span></div>` : ''}</div>` : '';
  // FAs ligadas ao item, com acesso direto (PCP › FAs).
  const fas = store.filtrar('fas', f => (f.itemIds || []).includes(item.id)).sort((a, b) => String(b.criadoEm || '').localeCompare(String(a.criadoEm || '')));
  const verPCP = ctx.pode?.('pcp');
  const faixaFAs = html`<div class="fas-item"><span class="field-label">FAs do item</span>${fas.length ? fas.map(f => { const st = statusExibidoFA(f);
    const texto = html`<strong>${f.numero}</strong> · ${f.titulo}`;
    return html`<span class="fa-chip">${verPCP ? html`<a class="link" href="#/pcp/fa/${f.id}" title="Abrir a ${f.numero}">${texto}</a>` : texto} ${badge(st)}</span>`; })
    : html`<span class="muted small">Nenhuma FA ligada a este item.</span>`}</div>`;
  const materiais = materiaisDoItem(item, execucoes, store.todos('materiais'));
  const tabelaMat = materiais.length ? html`<div class="table-wrap"><div class="table-head"><h3>Materiais do item</h3></div><div class="table-scroll"><table><thead><tr><th>Material</th><th>Gasto em</th><th>Necessário</th><th>Consumido</th><th>A consumir</th><th>Em estoque</th><th>Situação</th></tr></thead><tbody>
    ${materiais.map(l => { const m = l.material; const un = m?.unidade || l.linha.unidade; const proc = item.processos.find(p => p.id === l.linha.processoId);
      const falta = m ? Math.max(0, l.aConsumir - m.estoque) : 0;
      return html`<tr><td><strong>${l.linha.nome}</strong>${m ? html`<span class="subline">${m.codigo}</span>` : ''}</td><td>${proc?.nome || 'Peça pronta'}</td><td>${qtd(l.necessario, un)}</td><td>${qtd(l.consumido, un)}</td><td>${qtd(l.aConsumir, un)}</td>
        <td>${m ? qtd(m.estoque, m.unidade) : '—'}</td>
        <td>${!m ? badge('Não cadastrado no Almoxarifado', 'amber') : falta > 0 ? badge(`Faltam ${qtd(falta, un)}`, 'red') : badge('Estoque suficiente', 'green')}</td></tr>`; })}
    </tbody></table></div></div>` : '';
  return html`<section class="section roteiro" id="roteiro-${item.id}">
    ${pagina ? html`<div class="section-title"><h2>Processos por peça</h2></div>` : html`<div class="section-title"><h2>${item.codigo}${item.serie ? ' · ' + item.serie : ''}${item.descricao ? ' · ' + item.descricao : ''} <span class="count-pill">${r.pecasProntas}/${n} prontas</span></h2>
      <div class="toolbar"><a class="btn outline sm" href="#/projetos/item/${item.id}">${ic('file')}<span>Página do roteiro</span></a></div></div>`}
    <div class="roteiro-resumo">${progresso(r.pct, `${r.concluidas} de ${r.total} processos concluídos`)}</div>
    ${faixaFAs}
    ${tabelaSituacao}${grade}${tabelaMat}</section>`;
}

/** Processos aguardando inspeção (para a aba Qualidade). */
export function aguardandoInspecao(ctx) {
  const { store } = ctx;
  const lista = store.filtrar('execucoes', e => e.status === 'aguardando inspeção').sort((a, b) => String(a.criadoEm).localeCompare(String(b.criadoEm)));
  return html`<section class="section"><div class="section-title"><h2>Processos aguardando inspeção <span class="count-pill">${lista.length}</span></h2></div>
    <div class="table-wrap">${lista.length ? html`<div class="table-scroll"><table><thead><tr><th>Item</th><th>Peça</th><th>Processo</th><th>Registrado por</th><th></th></tr></thead><tbody>
    ${lista.map(e => { const i = store.obter('itens', e.itemId);
      return html`<tr><td><strong>${i?.codigo || '—'}</strong><span class="subline">${store.obter('obras', i?.obraId)?.nome || ''}</span></td><td>${rotuloPeca(i, e.peca)}</td><td>${e.processo}</td><td>${feitoPor(e)}<span class="subline">${dataHora(e.criadoEm)}</span></td>
        <td>${botao('Inspecionar', { acao: 'roteiro-celula', dados: { item: e.itemId, proc: e.processoId, peca: e.peca }, v: 'outline', tam: 'sm', icone: 'shield' })}</td></tr>`; })}
    </tbody></table></div>` : vazio('Nenhum processo aguardando inspeção.')}</div></section>`;
}

function previaConsumo(store, item, proc, fator) {
  const linhas = (item.materiais || []).filter(l => l.processoId === proc.id).map(l => {
    const m = resolverMaterial(l, store.todos('materiais'));
    const gasto = Math.round(Number(l.qtdPorPeca) * fator * 1000) / 1000;
    return m ? html`<li>${qtd(gasto, m.unidade)} de <strong>${m.nome}</strong> <span class="${gasto > m.estoque ? 'red' : 'muted'}">(em estoque: ${qtd(m.estoque, m.unidade)})</span></li>`
      : html`<li>${qtd(gasto, l.unidade)} de <strong>${l.nome}</strong> <span class="amber">(não cadastrado no Almoxarifado: só fica registrado)</span></li>`;
  });
  return linhas.length ? html`<p class="field-label" style="margin:4px 0">Baixa no Almoxarifado</p><ul class="lista-consumo">${linhas}</ul>` : html`<p class="muted small">Este processo não gasta materiais do item.</p>`;
}

function detalhes(item, ex) {
  const consumo = (ex.consumo || []).map(c => `${qtd(c.quantidade, c.unidade)} de ${c.nome}${c.semCadastro ? ' (não cadastrado)' : ''}`).join(' · ') || 'nenhum material';
  return html`<div class="detail-grid"><div><small>Situação</small><strong>${badge(ROTULO[ex.status] || ex.status, TOM[ex.status])}</strong></div>
    ${ex.quantidade ? html`<div><small>Quantidade</small><strong>${numero(ex.quantidade, 3)}</strong></div>` : ''}<div><small>Feito por</small><strong>${feitoPor(ex)}</strong><span class="subline">${dataHora(ex.criadoEm)}${ex.executor && ex.executor.nome !== ex.ator ? ' · registrado por ' + ex.ator : ''}</span></div>
    <div><small>Materiais baixados</small><strong>${consumo}</strong></div>
    ${ex.inspecao ? html`<div><small>Inspeção</small><strong>${ex.inspecao.resultado} por ${ex.inspecao.por}</strong><span class="subline">${dataHora(ex.inspecao.em)}${ex.inspecao.nota ? ' · ' + ex.inspecao.nota : ''}</span></div>` : ''}</div>
    ${ex.nota ? html`<p class="muted small">${ex.nota}</p>` : ''}`;
}

/** Clique numa célula: registrar (pendente/reprovado), inspecionar ou desfazer. */
function abrirCelula(ctx, itemId, processoId, peca) {
  const { store, regra, acoes } = ctx;
  const item = store.obter('itens', itemId);
  const proc = item?.processos?.find(p => p.id === processoId);
  if (!proc) return;
  const etapa = store.obter('etapas', proc.etapaId || item.etapaId);
  const ex = execucaoAtual(store.todos('execucoes'), item.id, proc.id, peca);
  const titulo = `${proc.nome} · ${rotuloPeca(item, peca)}`;
  const podeExecutar = regra('executarOperacao', etapa);
  const podeInspecionar = regra('inspecionarOperacao');
  if (!ex || ex.status === 'reprovada') {
    if (!podeExecutar) { toast('Somente a Produção (ou o supervisor da etapa) registra processos', 'erro'); return; }
    modal({
      titulo, rotuloOk: 'Concluir processo',
      descricao: ex ? `Reprovado na inspeção${ex.inspecao?.nota ? ': ' + ex.inspecao.nota : ''}. Registre de novo quando for refeito.` : `Item ${item.codigo}${etapa ? ' · etapa ' + etapa.nome : ''}`,
      corpo: html`<div class="form-grid">
        ${proc.quantidade ? campo(`Quantidade feita (${proc.unidade || 'un'})`, html`<input name="quantidade" type="number" min="0" step="any" required value="${proc.quantidade}">`, { obrig: true, ajuda: `Previsto: ${qtd(proc.quantidade, proc.unidade)} por peça. Ajuste se foi outra quantidade; os materiais saem na mesma proporção.` }) : ''}
        <div class="full" data-previa>${previaConsumo(store, item, proc, 1)}</div>
        ${campoQuemFez(ctx)}
        ${proc.exigeInspecao ? html`<p class="full muted small">${ic('shield')} Depois de registrar, fica aguardando a inspeção da Qualidade.</p>` : ''}
        ${campo('Observação', html`<textarea name="nota" placeholder="Opcional"></textarea>`, { full: true })}</div>`,
      aoMontar: form => {
        preencherPresenca(form);
        const q = form.querySelector('[name=quantidade]');
        q?.addEventListener('input', () => { form.querySelector('[data-previa]').innerHTML = String(previaConsumo(store, item, proc, (Number(q.value) || 0) / proc.quantidade)); });
      },
      onOk: d => { const ex = acoes.roteiro.concluirProcesso({ itemId: item.id, processoId: proc.id, peca, quantidade: d.quantidade, nota: d.nota, executor: d.executor }); toast(`${titulo}: registrado (feito por ${feitoPor(ex)})`); },
    });
    return;
  }
  const opcoes = [];
  if (ex.status === 'aguardando inspeção' && podeInspecionar) opcoes.push({ v: 'aprovada', t: 'Aprovar na inspeção' }, { v: 'reprovada', t: 'Reprovar na inspeção (precisa refazer)' });
  if (podeExecutar) opcoes.push({ v: 'desfazer', t: 'Desfazer este registro (devolve os materiais ao estoque)' });
  if (!opcoes.length) { modal({ titulo, corpo: detalhes(item, ex), somenteLeitura: true }); return; }
  modal({
    titulo, rotuloOk: 'Confirmar',
    corpo: html`${detalhes(item, ex)}<div class="form-grid" style="margin-top:12px">
      ${campo('O que fazer?', seletor('acao', opcoes, opcoes[0].v), { full: true })}
      ${campo('Observação', html`<textarea name="nota" placeholder="Obrigatória para reprovar ou desfazer"></textarea>`, { full: true })}</div>`,
    onOk: d => {
      if (d.acao === 'desfazer') { acoes.roteiro.desfazerProcesso({ id: ex.id, nota: d.nota }); toast('Registro desfeito; materiais devolvidos ao estoque'); }
      else { acoes.roteiro.inspecionarProcesso({ id: ex.id, resultado: d.acao, nota: d.nota }); toast(d.acao === 'aprovada' ? 'Inspeção aprovada' : 'Inspeção reprovada: o processo volta para ser refeito'); }
    },
  });
}

/** Ações de clique do roteiro (para delegar nas abas). */
export function cliquesRoteiro(ctx) {
  return {
    'roteiro-celula': d => abrirCelula(ctx, d.item, d.proc, Number(d.peca)),
    'roteiro-obs-salvar': (d, el) => {
      const texto = el.closest('.observacoes-roteiro')?.querySelector('[data-obs-roteiro]')?.value ?? '';
      ctx.acoes.roteiro.salvarObservacoes({ itemId: d.item, texto });
      delete rascunhos[d.item];
      toast(texto.trim() ? 'Observações salvas' : 'Observações apagadas');
    },
  };
}

// Rascunho das observações enquanto a pessoa escreve (a página pode ser redesenhada pela sincronização).
const rascunhos = {};
if (typeof document !== 'undefined') {
  document.addEventListener('input', e => { const t = e.target; if (t?.matches?.('[data-obs-roteiro]')) rascunhos[t.dataset.item] = t.value; });
}

/** Página do roteiro do item: resumo, grade peças × processos, materiais e o quadro de observações. */
export function paginaRoteiro(ctx, item) {
  const { store, regra } = ctx;
  if (!item) return html`${cabecalho('Item não encontrado', '')}<a class="btn outline" href="#/projetos">Voltar</a>`;
  const obra = store.obter('obras', item.obraId);
  const sub = store.obter('obras', item.subprojetoId);
  const pedido = store.obter('pedidos', item.pedidoId);
  const execucoes = store.filtrar('execucoes', e => e.itemId === item.id);
  const r = resumoRoteiro(item, execucoes);
  const semCadastro = materiaisSemCadastro(item, store.todos('materiais'));
  const aguardando = execucoes.filter(e => e.status === 'aguardando inspeção').length;
  const etapa = store.obter('etapas', item.etapaId);
  const podeEscrever = !item.arquivado && (regra('editarItens') || regra('executarOperacao', etapa));
  const obs = item.observacoesRoteiro;
  const temProcessos = (item.processos || []).length > 0;
  return html`<p class="muted small"><a class="link" href="#/projetos">Projetos/Obras</a> / <a class="link" href="#/projetos/obra/${obra?.id}">${obra?.nome || 'Projeto'}</a>${sub ? html` / <a class="link" href="#/projetos/obra/${sub.id}">${sub.nome}</a>` : ''} / ${item.codigo}</p>
    ${cabecalho(`Roteiro · ${item.codigo}${item.serie ? ' · ' + item.serie : ''}${item.descricao ? ' · ' + item.descricao : ''}`, [pedido ? `Pedido ${pedido.numero}` : '', item.prazo ? `prazo ${data(item.prazo)}` : '', item.opNumero || ''].filter(Boolean).join(' · '), html`
      ${botao('Editar item', { acao: 'item-editar', dados: { id: item.id }, v: 'outline', icone: 'edit', desab: item.arquivado || !regra('editarItens') })}
      ${botao('Histórico', { acao: 'item-historico', dados: { id: item.id }, v: 'outline', icone: 'history' })}`)}
    ${temProcessos ? html`<div class="stats">${stat({ rotulo: 'Peças prontas', valor: `${r.pecasProntas}/${r.pecas}`, icone: 'check', cor: 'green', rodape: 'Todos os processos concluídos' })}
      ${stat({ rotulo: 'Processos concluídos', valor: `${numero(r.pct, 0)}%`, icone: 'wrench', rodape: `${r.concluidas} de ${r.total}` })}
      ${stat({ rotulo: 'Aguardando inspeção', valor: aguardando, icone: 'shield', cor: 'amber', rodape: 'Qualidade' })}
      ${stat({ rotulo: 'Materiais sem cadastro', valor: semCadastro.length, icone: 'alert', cor: semCadastro.length ? 'red' : 'blue', rodape: 'Não estão no Almoxarifado' })}</div>
      ${secaoRoteiroItem(ctx, item, { pagina: true })}`
      : html`<section class="section"><div class="table-wrap">${vazio('Este item ainda não tem processos. Use "Editar item" e preencha os Processos (as etapas por onde a peça passa) e os Materiais no fim do formulário.')}</div></section>`}
    <section class="section panel observacoes-roteiro"><div class="title-row"><h2>Observações</h2>${obs ? html`<span class="muted small">Atualizado por ${obs.por} em ${dataHora(obs.em)}</span>` : ''}</div>
      <p class="muted small" style="margin:4px 0 10px">Opcional: como a obra está seguindo, combinados com o cliente, pendências, cuidados na fabricação.</p>
      ${podeEscrever ? html`<textarea data-obs-roteiro data-item="${item.id}" rows="6" maxlength="5000" placeholder="Ex.: Estacas 1 a 3 liberadas para pintura. Aguardando chegada das ponteiras para as estacas 6 a 8.">${rascunhos[item.id] ?? obs?.texto ?? ''}</textarea>
        <div class="toolbar" style="margin-top:10px">${botao('Salvar observações', { acao: 'roteiro-obs-salvar', dados: { item: item.id }, icone: 'check' })}</div>`
        : html`<p class="obs-texto">${obs?.texto || 'Nenhuma observação.'}</p>`}
    </section>`;
}

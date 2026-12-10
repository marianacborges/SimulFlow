// Ações de item reutilizadas em Projetos/Obras, Produção, Programação, Qualidade e Almoxarifado.
import { html, raw, ic, campo, seletor, modal, botao, badge, toast, confirmar } from '../core/ui.js';
import { config } from '../core/config.js';
import { formCamposExtras, opcoesUsuarios, abrirHistorico, rotuloCiclo } from './comuns.js';
import { percentual, itemAtrasado, observacaoObrigatoria, temRoteiro, resolverMaterial, LIMITE_MATERIAIS_ITEM } from '../data/regras.js';
import { numero, uid, normalizar } from '../core/util.js';

export function badgeLaudo(item) {
  const s = item.laudo?.status;
  return badge(s || 'Aguardando inspeção', s === 'Aprovado' ? 'green' : s === 'Reprovado' ? 'red' : 'amber');
}

function obrasDaRaiz(store, raizId) {
  return [raizId, ...store.filtrar('obras', o => o.parentId === raizId && !o.arquivado).map(o => o.id)];
}

// ---------- Roteiro do item: materiais (por peça) e processos ----------

const OPCOES_INSPECAO = [{ v: 'nao', t: 'Não exige inspeção' }, { v: 'sim', t: 'Exige inspeção' }];

function linhaProcesso(etapas, p = {}) {
  const id = p.id || uid('pr-');
  return html`<div class="roteiro-linha proc-linha" data-proc="${id}"><input type="hidden" name="proc_id[]" value="${id}">
    ${seletor('proc_etapa[]', [{ v: '', t: 'Etapa…' }, ...etapas.filter(e => !e.final).map(e => ({ v: e.id, t: e.nome }))], p.etapaId || '', 'aria-label="Etapa do processo" data-etapa')}
    <input name="proc_nome[]" placeholder="Descrição (opcional)" aria-label="Descrição do processo (opcional: sem ela, vale o nome da etapa)" value="${p.nome || ''}">
    <input name="proc_qtd[]" type="number" min="0" step="any" placeholder="Qtd. (opcional)" aria-label="Quantidade por peça (opcional)" value="${p.quantidade ?? ''}">
    <input name="proc_un[]" placeholder="Unidade" aria-label="Unidade" value="${p.unidade || ''}">
    ${seletor('proc_insp[]', OPCOES_INSPECAO, p.exigeInspecao ? 'sim' : 'nao', 'aria-label="Inspeção"')}
    <button type="button" class="btn ghost icon" data-remover-linha title="Remover processo" aria-label="Remover processo">${ic('x')}</button></div>`;
}

function opcoesProcesso(processos, atual) {
  return [{ v: '', t: 'Sai com a peça pronta' }, ...processos.map(p => ({ v: p.id, t: 'Usado em: ' + (p.nome || 'processo sem nome') }))]
    .map(o => `<option value="${o.v}"${o.v === (atual || '') ? ' selected' : ''}>${String(o.t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))}</option>`).join('');
}

function situacaoMaterial(nome, materiais) {
  if (!String(nome || '').trim()) return '';
  const m = resolverMaterial({ nome }, materiais);
  return m ? html`<span class="mat-situacao ok">No Almoxarifado: ${numero(m.estoque, 3)} ${m.unidade} em estoque</span>` : html`<span class="mat-situacao alerta">${ic('alert', 12)} Não cadastrado no Almoxarifado</span>`;
}

function linhaMaterialItem(processos, materiais, m = {}) {
  return html`<div class="roteiro-linha mat-linha"><input type="hidden" name="mat_id[]" value="${m.id || ''}">
    <div class="mat-nome"><input name="mat_nome[]" placeholder="Material" aria-label="Material" autocomplete="off" role="combobox" aria-autocomplete="list" aria-expanded="false" value="${m.nome || ''}">${situacaoMaterial(m.nome, materiais)}</div>
    <input name="mat_qtd[]" type="number" min="0" step="any" placeholder="Qtd. por peça" aria-label="Quantidade por peça" value="${m.qtdPorPeca ?? ''}">
    <input name="mat_un[]" placeholder="Unidade" aria-label="Unidade" value="${m.unidade || ''}">
    <select name="mat_proc[]" aria-label="Processo em que o material é gasto" data-mat-proc>${raw(opcoesProcesso(processos, m.processoId))}</select>
    <button type="button" class="btn ghost icon" data-remover-linha title="Remover material" aria-label="Remover material">${ic('x')}</button></div>`;
}

function secaoRoteiroForm(item, etapas, materiais) {
  const processos = item?.processos || [];
  const linhasMat = item?.materiais?.length ? item.materiais : [{}];
  const etapasDoItem = processos.length ? processos : [{}];
  return html`<div class="full roteiro-form" style="grid-column:1/-1">
    <div class="roteiro-form-titulo"><h3>Processos (etapas da peça)</h3><span class="help">As etapas por onde cada peça passa, na ordem (ex.: Soldagem, Montagem, Pintura). A descrição e a quantidade são opcionais (ex.: 15 lastros). Com processos, a quantidade prevista do item é o número de peças e o avanço é calculado pelas peças prontas.</span></div>
    <div data-processos>${etapasDoItem.map(p => linhaProcesso(etapas, p))}</div>
    <button type="button" class="btn outline sm" data-mais-processo>${ic('plus')}<span>Adicionar processo</span></button>
    <div class="roteiro-form-titulo"><h3>Materiais (por peça)</h3><span class="help">Opcional, até ${LIMITE_MATERIAIS_ITEM}. Digite e escolha da lista do Almoxarifado; o que não estiver lá fica sinalizado. Diga em que processo o material é gasto.</span></div>
    <div data-materiais>${linhasMat.map(m => linhaMaterialItem(processos, materiais, m))}</div>
    <button type="button" class="btn outline sm" data-mais-material>${ic('plus')}<span>Adicionar material</span></button></div>`;
}

function ligarRoteiroForm(form, materiais, etapasAtuais) {
  const caixaMat = form.querySelector('[data-materiais]');
  const caixaProc = form.querySelector('[data-processos]');
  const botaoMat = form.querySelector('[data-mais-material]');
  const processos = () => [...caixaProc.querySelectorAll('.proc-linha')].map(l => {
    const sel = l.querySelector('[name="proc_etapa[]"]');
    return { id: l.dataset.proc, nome: l.querySelector('[name="proc_nome[]"]').value.trim() || (sel?.value ? sel.selectedOptions[0]?.textContent.trim() : '') };
  }).filter(p => p.nome);
  const atualizarProcessos = () => caixaMat.querySelectorAll('[data-mat-proc]').forEach(sel => { sel.innerHTML = opcoesProcesso(processos(), sel.value); });
  const limitar = () => { botaoMat.disabled = caixaMat.querySelectorAll('.mat-linha').length >= LIMITE_MATERIAIS_ITEM; };
  botaoMat.addEventListener('click', () => { if (caixaMat.querySelectorAll('.mat-linha').length < LIMITE_MATERIAIS_ITEM) caixaMat.insertAdjacentHTML('beforeend', String(linhaMaterialItem(processos(), materiais))); limitar(); });
  form.querySelector('[data-mais-processo]').addEventListener('click', () => { caixaProc.insertAdjacentHTML('beforeend', String(linhaProcesso(etapasAtuais()))); atualizarProcessos(); });
  form.addEventListener('click', e => {
    const b = e.target.closest('[data-remover-linha]');
    if (!b) return;
    b.closest('.roteiro-linha').remove();
    atualizarProcessos(); limitar();
  });
  // Sugestões do Almoxarifado enquanto digita (nome ou código, sem acento); sem resultado: "Adicionar material".
  const marcarSituacao = input => {
    const caixa = input.closest('.mat-nome');
    caixa.querySelector('.mat-situacao')?.remove();
    caixa.insertAdjacentHTML('beforeend', String(situacaoMaterial(input.value, materiais)));
  };
  const fecharSugestoes = input => { input.closest('.mat-nome')?.querySelector('.sugestoes')?.remove(); input.setAttribute('aria-expanded', 'false'); };
  const escolher = (input, m) => {
    if (m) {
      input.value = m.nome;
      const un = input.closest('.mat-linha').querySelector('[name="mat_un[]"]');
      if (un && !un.value.trim()) un.value = m.unidade;
    }
    fecharSugestoes(input);
    marcarSituacao(input);
    input.closest('.mat-linha').querySelector('[name="mat_qtd[]"]')?.focus();
  };
  const mostrarSugestoes = input => {
    fecharSugestoes(input);
    const termo = normalizar(input.value).trim();
    if (!termo) return;
    const achados = materiais.filter(m => normalizar(m.nome).includes(termo) || normalizar(m.codigo).includes(termo)).slice(0, 8);
    if (achados.length === 1 && normalizar(achados[0].nome) === termo) return;
    const lista = document.createElement('div');
    lista.className = 'sugestoes';
    lista.setAttribute('role', 'listbox');
    lista.innerHTML = achados.length
      ? achados.map((m, k) => String(html`<button type="button" role="option" class="sugestao" data-sugestao="${k}"><strong>${m.nome}</strong><span>${m.codigo} · ${numero(m.estoque, 3)} ${m.unidade} em estoque</span></button>`)).join('')
      : String(html`<button type="button" role="option" class="sugestao nova" data-sugestao="nova">${ic('plus', 14)}<strong>Adicionar material “${input.value.trim()}”</strong><span>Não está no Almoxarifado: entra como material não cadastrado</span></button>`);
    lista.addEventListener('mousedown', e => e.preventDefault());
    lista.addEventListener('click', e => { const b = e.target.closest('[data-sugestao]'); if (b) escolher(input, b.dataset.sugestao === 'nova' ? null : achados[Number(b.dataset.sugestao)]); });
    input.closest('.mat-nome').appendChild(lista);
    input.setAttribute('aria-expanded', 'true');
  };
  form.addEventListener('input', e => {
    if (e.target.name === 'proc_nome[]' || e.target.name === 'proc_etapa[]') atualizarProcessos();
    if (e.target.name === 'mat_nome[]') { marcarSituacao(e.target); mostrarSugestoes(e.target); }
  });
  form.addEventListener('keydown', e => {
    if (e.target.name !== 'mat_nome[]') return;
    const lista = e.target.closest('.mat-nome').querySelector('.sugestoes');
    if (!lista) return;
    const botoes = [...lista.querySelectorAll('.sugestao')];
    const atual = botoes.findIndex(b => b.classList.contains('ativa'));
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const prox = (atual + (e.key === 'ArrowDown' ? 1 : -1) + botoes.length) % botoes.length;
      botoes.forEach((b, k) => b.classList.toggle('ativa', k === prox));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      (botoes[atual] || botoes[0])?.click();
    } else if (e.key === 'Escape') {
      e.preventDefault(); e.stopPropagation();
      fecharSugestoes(e.target);
    }
  }, true);
  form.addEventListener('focusout', e => { if (e.target.name === 'mat_nome[]') setTimeout(() => fecharSugestoes(e.target), 120); });
  limitar();
  return { trocarEtapas: etapas => caixaProc.querySelectorAll('[data-etapa]').forEach(sel => { const v = sel.value; sel.innerHTML = [{ v: '', t: 'Etapa…' }, ...etapas.filter(x => !x.final).map(x => ({ v: x.id, t: x.nome }))].map(o => `<option value="${o.v}"${o.v === v ? ' selected' : ''}>${o.t}</option>`).join(''); }) };
}

function roteiroDoForm(d) {
  const lista = k => d[k] || [];
  const processos = lista('proc_id').map((id, i) => ({ id, nome: lista('proc_nome')[i], etapaId: lista('proc_etapa')[i], quantidade: lista('proc_qtd')[i], unidade: lista('proc_un')[i], exigeInspecao: lista('proc_insp')[i] }));
  const materiais = lista('mat_id').map((id, i) => ({ id, nome: lista('mat_nome')[i], qtdPorPeca: lista('mat_qtd')[i], unidade: lista('mat_un')[i], processoId: lista('mat_proc')[i] }));
  return { processos, materiais };
}

/** Formulário de cadastro/edição do item. fixos: { obraId, pedidoId, cicloId } */
export function formItem(ctx, item = null, fixos = {}) {
  const { store, acoes } = ctx;
  const obraId = item?.obraId || fixos.obraId;
  const raizes = store.filtrar('obras', o => !o.parentId && !o.arquivado);
  const obraAtual = obraId || raizes[0]?.id || '';
  const materiaisAlmox = store.todos('materiais').slice().sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  const opcoesDaObra = id => {
    const obras = obrasDaRaiz(store, id);
    return {
      subs: store.filtrar('obras', o => o.parentId === id && !o.arquivado),
      pedidos: store.filtrar('pedidos', p => obras.includes(p.obraId) && !p.arquivado),
      ciclos: store.filtrar('ciclos', c => c.obraId === id && c.status !== 'encerrado'),
      etapas: store.filtrar('etapas', e => obras.includes(e.obraId) && !e.arquivado).sort((a, b) => a.ordem - b.ordem),
    };
  };
  const corpoDependente = id => {
    const o = opcoesDaObra(id);
    return html`
      ${campo('Pedido (prazo de entrega)', seletor('pedidoId', [{ v: '', t: 'Sem pedido' }, ...o.pedidos.map(p => ({ v: p.id, t: `${p.numero} · entrega ${p.dataEntrega.split('-').reverse().join('/')}` }))], item?.pedidoId ?? fixos.pedidoId ?? ''))}
      ${campo('Sub-projeto', seletor('subprojetoId', [{ v: '', t: 'Sem sub-projeto' }, ...o.subs.map(s => ({ v: s.id, t: s.nome }))], item?.subprojetoId ?? ''))}
      ${campo('Ciclo da programação', seletor('cicloId', [{ v: '', t: 'Sem ciclo' }, ...o.ciclos.map(c => ({ v: c.id, t: rotuloCiclo(c) }))], item?.cicloId ?? fixos.cicloId ?? ''))}
      ${campo('Etapa (Produção)', seletor('etapaId', [{ v: '', t: 'Sem etapa' }, ...o.etapas.map(e => ({ v: e.id, t: e.nome + (e.obraId !== id ? ' (sub-projeto)' : '') }))], item?.etapaId ?? ''))}`;
  };
  modal({
    titulo: item ? `Editar item ${item.codigo}` : 'Novo item', largo: true,
    descricao: 'Item numerado individualmente, com prazo, status e avanço próprios. No fim, os processos (etapas da peça) e os materiais.',
    corpo: html`<div class="form-grid">
      ${campo('Projeto/Obra', seletor('obraId', raizes.map(o => ({ v: o.id, t: o.nome })), obraAtual, item || fixos.obraId ? 'disabled' : 'data-obra'), { obrig: true })}
      ${campo('Número do item', html`<input name="codigo" required value="${item?.codigo || ''}" placeholder="T-24">`, { obrig: true })}
      <div class="form-grid full" data-dependente style="grid-column:1/-1">${corpoDependente(obraAtual)}</div>
      ${campo('Descrição / modelo', html`<input name="descricao" value="${item?.descricao || ''}">`)}
      ${campo('Número de série', html`<input name="serie" value="${item?.serie || ''}">`)}
      ${campo('Quantidade prevista', html`<input name="previsto" type="number" min="0.001" step="any" required value="${item?.previsto ?? 1}">`, { obrig: true, ajuda: 'Para acompanhar só em %, use 100 e unidade "%".' })}
      ${campo('Unidade', html`<input name="unidade" value="${item?.unidade || 'peça'}" list="unidades-item"><datalist id="unidades-item"><option value="peça"><option value="%"><option value="kg"><option value="m"><option value="un"></datalist>`)}
      ${campo('Prazo do item', html`<input name="prazo" type="date" value="${item?.prazo || ''}">`, { ajuda: 'Vazio = data de entrega do pedido.' })}
      ${campo('OP vinculada', seletor('opNumero', [{ v: '', t: 'Sem vínculo' }, ...store.todos('ops').map(o => ({ v: o.numero, t: `${o.numero} · ${o.produto}` }))], item?.opNumero || ''))}
      ${campo('Responsável', seletor('responsavelId', opcoesUsuarios(store, { vazio: 'Sem responsável' }), item?.responsavelId || ''))}
      ${formCamposExtras('item', item?.campos)}
      ${secaoRoteiroForm(item, opcoesDaObra(obraAtual).etapas, materiaisAlmox)}
    </div>`,
    aoMontar: form => {
      const sel = form.querySelector('[data-obra]');
      const roteiro = ligarRoteiroForm(form, materiaisAlmox, () => opcoesDaObra(sel?.value || obraAtual).etapas);
      sel?.addEventListener('change', () => { form.querySelector('[data-dependente]').innerHTML = String(corpoDependente(sel.value)); roteiro.trocarEtapas(opcoesDaObra(sel.value).etapas); });
    },
    onOk: d => {
      const { processos, materiais } = roteiroDoForm(d);
      for (const k of ['proc_id', 'proc_nome', 'proc_etapa', 'proc_qtd', 'proc_un', 'proc_insp', 'mat_id', 'mat_nome', 'mat_qtd', 'mat_un', 'mat_proc']) delete d[k];
      acoes.itens.salvarItem({ ...d, processos, materiais, id: item?.id, obraId: item?.obraId || fixos.obraId || d.obraId });
      toast(item ? 'Item atualizado' : 'Item cadastrado');
    },
  });
}

export function modalAvanco(ctx, item) {
  const { store, acoes } = ctx;
  const politica = store.config.politicas.quantidade;
  const atrasado = itemAtrasado(item, store.obter('ciclos', item.cicloId), store.todos('extras'));
  modal({
    titulo: `Atualizar avanço · ${item.codigo}`,
    descricao: `${numero(item.realizado, 3)} de ${numero(item.previsto, 3)} ${item.unidade} realizados (${numero(percentual(item, store.todos('extras')))}%)`,
    corpo: html`<div class="form-grid">
      ${campo(`Quantidade realizada total (${item.unidade})`, html`<input name="realizado" type="number" min="0" max="${item.previsto}" step="any" required value="${item.realizado}">`, { obrig: true, ajuda: item.laudo?.status === 'Aprovado' ? '' : 'Concluir (100%) exige laudo aprovado da Qualidade.' })}
      ${campo('Turno', seletor('turno', config.app.turnos, config.app.turnos[0]), { obrig: true })}
      <label class="toggle full" style="grid-column:1/-1"><input type="checkbox" name="semObservacao"> Não vou deixar observação</label>
      ${campo('Observação', html`<textarea name="nota" data-obs></textarea>`, { full: true, ajuda: politica === 'sempre' ? 'Observação obrigatória.' : politica === 'condicional' ? 'Obrigatória em redução ou item atrasado' + (atrasado ? ' (item atrasado).' : '.') : 'Opcional.' })}
    </div>`,
    aoMontar: form => {
      const chk = form.querySelector('[name=semObservacao]');
      const obs = form.querySelector('[data-obs]');
      const atualizar = () => {
        obs.disabled = chk.checked;
        const novo = Number(form.querySelector('[name=realizado]').value);
        obs.required = !chk.checked && observacaoObrigatoria(politica, novo, item.realizado, atrasado);
      };
      form.addEventListener('input', atualizar);
      chk.addEventListener('change', atualizar);
      atualizar();
    },
    onOk: d => { acoes.itens.atualizarAvanco({ id: item.id, ...d }); toast('Avanço registrado'); },
  });
}

export function modalLaudo(ctx, item) {
  modal({
    titulo: `Inspeção · ${item.codigo}`, descricao: `${item.descricao || ''} ${item.opNumero ? '· ' + item.opNumero : '· Sem OP vinculada'}`,
    corpo: html`${campo('Resultado da inspeção', seletor('status', [{ v: '', t: 'Selecione o resultado', desab: true }, 'Aprovado', 'Reprovado'], item.laudo?.status || '', 'required'), { obrig: true })}
      ${campo('Observação da inspeção', html`<textarea name="nota" required>${item.laudo?.nota || ''}</textarea>`, { obrig: true })}`,
    rotuloOk: 'Salvar inspeção',
    onOk: d => { ctx.acoes.itens.registrarLaudo({ id: item.id, ...d }); toast('Inspeção registrada'); },
  });
}

export function modalConsumo(ctx, item) {
  const mats = ctx.store.todos('materiais');
  modal({
    titulo: `Consumir material · ${item.codigo}`, descricao: 'A quantidade é baixada do estoque do Almoxarifado.',
    corpo: html`${campo('Material', seletor('materialId', [{ v: '', t: 'Selecione o material' }, ...mats.map(m => ({ v: m.id, t: `${m.codigo} · ${m.nome} · ${numero(m.estoque, 3)} ${m.unidade}` }))], '', 'required'), { obrig: true })}
      <p class="muted small" data-info></p>
      ${campo('Quantidade', html`<input name="quantidade" type="number" min="0.001" step="any" required>`, { obrig: true })}`,
    rotuloOk: 'Registrar consumo',
    aoMontar: form => {
      const sel = form.querySelector('[name=materialId]');
      sel.addEventListener('change', () => {
        const m = mats.find(x => x.id === sel.value);
        form.querySelector('[data-info]').textContent = m ? `Disponível: ${numero(m.estoque, 3)} ${m.unidade} · Mínimo: ${numero(m.minimo, 3)} ${m.unidade}` : '';
        form.querySelector('[name=quantidade]').max = m ? m.estoque : '';
      });
    },
    onOk: d => { ctx.acoes.itens.consumirMaterial({ id: item.id, ...d }); toast('Consumo registrado e estoque atualizado'); },
  });
}

export function modalMoverEtapa(ctx, item) {
  const { store } = ctx;
  const obras = obrasDaRaiz(store, item.obraId);
  const etapas = store.filtrar('etapas', e => obras.includes(e.obraId) && !e.arquivado).sort((a, b) => a.ordem - b.ordem);
  modal({
    titulo: `Mover ${item.codigo} de etapa`,
    corpo: campo('Etapa de destino', seletor('etapaId', [{ v: '', t: 'Sem etapa' }, ...etapas.map(e => ({ v: e.id, t: e.nome }))], item.etapaId || '')),
    rotuloOk: 'Mover',
    onOk: d => { ctx.acoes.itens.moverParaEtapa({ id: item.id, etapaId: d.etapaId }); toast('Item movido'); },
  });
}

/** Botões de ação de um item (respeitam as permissões). opcoes: lista de ações a mostrar. */
export function botoesItem(ctx, item, opcoes = ['avanco', 'laudo', 'historico']) {
  const { store, regra, pode } = ctx;
  const etapa = store.obter('etapas', item.etapaId);
  const ativo = !item.arquivado;
  const b = {
    editar: () => botao('', { acao: 'item-editar', dados: { id: item.id }, v: 'ghost', tam: 'icon', icone: 'edit', titulo: `Editar ${item.codigo}`, desab: !ativo || !regra('editarItens') }),
    avanco: () => temRoteiro(item)
      ? html`<a class="btn outline sm" href="#/projetos/item/${item.id}" title="Abrir o roteiro do item (avanço pelos processos)">${ic('wrench')}<span>Roteiro</span></a>`
      : html`<a class="btn outline sm" href="#/projetos/item/${item.id}" title="Abrir o roteiro do item (cadastre os processos em Editar item)">${ic('wrench')}<span>Roteiro</span></a>${botao('Avanço', { acao: 'item-avanco', dados: { id: item.id }, v: 'outline', tam: 'sm', icone: 'play', desab: !ativo || !regra('atualizarItem', etapa), titulo: 'Atualizar avanço' })}`,
    mover: () => botao('', { acao: 'item-mover', dados: { id: item.id }, v: 'ghost', tam: 'icon', icone: 'move', titulo: 'Mover de etapa', desab: !ativo || !regra('moverItem') }),
    laudo: () => pode('qualidade') ? botao('Inspeção', { acao: 'item-laudo', dados: { id: item.id }, v: 'outline', tam: 'sm', icone: 'shield', desab: !ativo || !regra('laudo') }) : '',
    consumo: () => (pode('almoxarifado') || pode('producao')) ? botao('Consumir', { acao: 'item-consumo', dados: { id: item.id }, v: 'outline', tam: 'sm', icone: 'package', desab: !ativo || !regra('consumir'), titulo: 'Consumir material' }) : '',
    historico: () => botao('', { acao: 'item-historico', dados: { id: item.id }, v: 'ghost', tam: 'icon', icone: 'history', titulo: `Histórico ${item.codigo}` }),
    arquivar: () => botao('', { acao: 'item-arquivar', dados: { id: item.id }, v: 'ghost', tam: 'icon', icone: item.arquivado ? 'restore' : 'archive', titulo: item.arquivado ? `Desarquivar ${item.codigo}` : `Arquivar ${item.codigo}`, desab: !(regra('editarItens') || regra('arquivarProgramacao')) }),
  };
  return html`<div class="row-actions">${opcoes.map(o => b[o]?.() || '')}</div>`;
}

/** Handlers para os botões acima (mesclar no `cliques` de delegar). */
export function cliquesItem(ctx) {
  const item = id => ctx.store.obter('itens', id);
  return {
    'item-editar': d => formItem(ctx, item(d.id)),
    'item-avanco': d => modalAvanco(ctx, item(d.id)),
    'item-laudo': d => modalLaudo(ctx, item(d.id)),
    'item-consumo': d => modalConsumo(ctx, item(d.id)),
    'item-mover': d => modalMoverEtapa(ctx, item(d.id)),
    'item-historico': d => { const i = item(d.id); abrirHistorico(ctx.store, i.codigo, a => a.entidadeId === i.id || ctx.store.obter('extras', a.entidadeId)?.itemId === i.id); },
    'item-arquivar': async d => {
      const i = item(d.id);
      const arquivar = !i.arquivado;
      if (await confirmar(`${arquivar ? 'Arquivar' : 'Desarquivar'} ${i.codigo}?`, 'Nenhum dado ou histórico será apagado.')) {
        ctx.acoes.obras.arquivar({ entidade: 'item', id: i.id, arquivar });
        toast(arquivar ? 'Item arquivado' : 'Item desarquivado');
      }
    },
  };
}

export function consumoResumo(item) {
  if (!item.consumo?.length) return '';
  return html`<span class="subline">Materiais: ${item.consumo.map(c => `${c.codigo}: ${numero(c.quantidade, 3)} ${c.unidade}`).join(' · ')}</span>`;
}

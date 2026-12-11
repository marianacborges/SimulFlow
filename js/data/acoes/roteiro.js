// Roteiro do item: processos (com quantidade opcional e "exige inspeção") e materiais por peça (até 15,
// nome livre: se não estiver cadastrado no Almoxarifado, fica sinalizado). Concluir um processo numa peça
// baixa do estoque os materiais daquele processo; materiais sem processo saem quando a peça fica pronta.
// O avanço do item (quantidade realizada) passa a ser o número de peças prontas.
import { exigir, exigirTexto, exigirNumero, auditar, notificar, autorizar } from './base.js';
import { acompanharEtapaFinal } from './etapas.js';
import { regrasAcesso } from '../../core/permissoes.js';
import { uid } from '../../core/util.js';
import { LIMITE_MATERIAIS_ITEM, execucaoAtual, pecaPronta, pecasDoItem, resolverMaterial, rotuloPeca, temRoteiro, resumoRoteiro } from '../regras.js';

const arred = n => Math.round(n * 1000) / 1000;
const sim = v => v === true || v === 'true' || v === 'sim' || v === 'on';

/**
 * Valida e normaliza processos e materiais vindos do formulário do item (usado por salvarItem, dentro da transação).
 * etapasValidas: ids das etapas da obra. Devolve { processos, materiais }.
 */
export function normalizarRoteiro(store, item, dados, etapasValidas) {
  const processos = [];
  for (const p of dados.processos || []) {
    const etapaId = p?.etapaId || null;
    // Sem descrição, o processo leva o nome da etapa (ex.: "Soldagem").
    const nome = String(p?.nome || '').trim() || (etapaId ? String(store.obter('etapas', etapaId)?.nome || '').trim() : '');
    if (!nome) continue;
    const id = String(p.id || '').trim() || uid('pr-');
    exigir(!processos.some(x => x.id === id), 'Processo repetido');
    if (etapaId) exigir(etapasValidas.includes(etapaId), 'A etapa do processo deve ser desta obra');
    if (etapaId) exigir(!store.obter('etapas', etapaId)?.final, 'A etapa Concluído não pode ser um processo');
    const q = p.quantidade === '' || p.quantidade === null || p.quantidade === undefined ? null : exigirNumero(p.quantidade, `a quantidade de ${nome}`, { min: 0.001 });
    processos.push({ id, nome, etapaId, quantidade: q, unidade: String(p.unidade || '').trim(), exigeInspecao: sim(p.exigeInspecao) });
  }
  const materiais = [];
  for (const m of dados.materiais || []) {
    if (!String(m?.nome || '').trim()) continue;
    exigir(materiais.length < LIMITE_MATERIAIS_ITEM, `No máximo ${LIMITE_MATERIAIS_ITEM} materiais por item`);
    const processoId = m.processoId || null;
    if (processoId) exigir(processos.some(p => p.id === processoId), `O processo do material ${m.nome} não está na lista de processos`);
    const linha = { id: String(m.id || '').trim() || uid('ma-'), nome: String(m.nome).trim(), qtdPorPeca: exigirNumero(m.qtdPorPeca, `a quantidade por peça de ${m.nome}`, { min: 0.001 }), unidade: String(m.unidade || '').trim(), processoId };
    const cadastrado = resolverMaterial(linha, store.todos('materiais'));
    linha.materialId = cadastrado?.id || null;
    if (cadastrado && !linha.unidade) linha.unidade = cadastrado.unidade;
    materiais.push(linha);
  }
  if (item) {
    // Processo removido do roteiro não pode ter registros nas peças.
    for (const antigo of item.processos || []) {
      if (processos.some(p => p.id === antigo.id)) continue;
      exigir(!store.achar('execucoes', e => e.itemId === item.id && e.processoId === antigo.id && e.status !== 'estornada'),
        `O processo "${antigo.nome}" já tem registros nas peças. Desfaça os registros antes de removê-lo.`);
    }
  }
  return { processos, materiais };
}

/** Recalcula a quantidade realizada do item (peças prontas). */
export function atualizarRealizado(store, item) {
  if (!temRoteiro(item)) return;
  const r = resumoRoteiro(item, store.filtrar('execucoes', e => e.itemId === item.id));
  // realizado = peças prontas; processosFeitos/processosTotal = o avanço mostrado (processos concluídos).
  if (r.pecasProntas !== item.realizado || r.concluidas !== item.processosFeitos || r.total !== item.processosTotal) {
    store.atualizar('itens', item.id, { realizado: r.pecasProntas, processosFeitos: r.concluidas, processosTotal: r.total });
  }
  acompanharEtapaFinal(store, item.id);
}

/** Ao abrir o sistema: recalcula o avanço dos itens com roteiro (registros vindos de outros aparelhos). */
export function recalcularRoteiros(store) {
  const desatualizados = store.filtrar('itens', i => {
    if (!temRoteiro(i)) return false;
    const r = resumoRoteiro(i, store.filtrar('execucoes', e => e.itemId === i.id));
    return r.pecasProntas !== i.realizado || r.concluidas !== i.processosFeitos || r.total !== i.processosTotal;
  });
  if (desatualizados.length) store.transacao(() => desatualizados.forEach(i => atualizarRealizado(store, store.obter('itens', i.id))));
  return desatualizados.length;
}

/** Baixa um material (cadastrado: tira do estoque; não cadastrado: só registra, sinalizado). */
function baixar(store, u, item, linha, quantidade, extra = {}) {
  const mat = resolverMaterial(linha, store.todos('materiais'));
  const gasto = arred(quantidade);
  if (!mat) return { linhaId: linha.id, materialId: null, nome: linha.nome, quantidade: gasto, unidade: linha.unidade, semCadastro: true, ...extra };
  exigir(gasto <= mat.estoque, `Estoque insuficiente de ${mat.nome}: precisa de ${gasto} ${mat.unidade}, há ${mat.estoque} ${mat.unidade}`);
  const restante = arred(mat.estoque - gasto);
  store.atualizar('materiais', mat.id, { estoque: restante });
  if (restante < mat.minimo) {
    notificar(store, u, { ref: item.opNumero || item.codigo, tipo: 'estoque', descricao: `Estoque de ${mat.nome} abaixo do mínimo (${restante} ${mat.unidade}). Consumido no item ${item.codigo}.`, origem: 'Produção', destinatarios: ['Almoxarifado', 'PCP'], prioridade: 'Alta', obraId: item.obraId, itemId: item.id });
  }
  return { linhaId: linha.id, materialId: mat.id, codigo: mat.codigo, nome: mat.nome, quantidade: gasto, unidade: mat.unidade, ...extra };
}

/** Peça acabou de ficar pronta: baixa os materiais sem processo (uma vez por peça). */
function baixarMateriaisDaPeca(store, u, item, peca) {
  const execucoes = store.filtrar('execucoes', e => e.itemId === item.id);
  if (!pecaPronta(item, execucoes, peca)) return [];
  const jaBaixados = new Set(execucoes.filter(e => Number(e.peca) === peca && e.status !== 'estornada').flatMap(e => (e.consumo || []).filter(c => c.daPeca).map(c => c.linhaId)));
  return (item.materiais || []).filter(l => !l.processoId && !jaBaixados.has(l.id)).map(l => baixar(store, u, item, l, Number(l.qtdPorPeca), { daPeca: true }));
}

function contexto(store, itemId, processoId) {
  const item = store.obter('itens', itemId);
  const proc = item?.processos?.find(p => p.id === processoId);
  const etapa = store.obter('etapas', proc?.etapaId || item?.etapaId);
  return { item, proc, etapa };
}

/**
 * Operador conclui um processo numa peça. Se o processo tem quantidade (ex.: 15 lastros) e foi feito outro
 * valor (14), os materiais do processo saem na mesma proporção. Com "exige inspeção", aguarda a Qualidade.
 */
/** Quem fez o processo: um usuário do sistema ("u:<id>") ou um colaborador da Presença ("p:<matrícula>|<nome>"). */
function executorDe(store, u, valor) {
  const v = String(valor || '').trim();
  if (!v || v === 'u:' + u.id) return { origem: 'usuario', id: u.id, nome: u.nome };
  if (v.startsWith('u:')) {
    const pessoa = store.obter('usuarios', v.slice(2));
    exigir(pessoa?.ativo, 'Quem fez: usuário não encontrado ou inativo');
    return { origem: 'usuario', id: pessoa.id, nome: pessoa.nome };
  }
  if (v.startsWith('p:')) {
    const [matricula, ...resto] = v.slice(2).split('|');
    const nome = exigirTexto(resto.join('|'), 'o nome de quem fez');
    return { origem: 'presenca', matricula: String(matricula || '').trim(), nome };
  }
  throw new Error('Quem fez: escolha um nome da lista');
}

export function concluirProcesso(store, u, { itemId, processoId, peca, quantidade, nota = '', executor = '' }) {
  const { item, proc, etapa } = contexto(store, itemId, processoId);
  autorizar(store, u, regrasAcesso.executarOperacao(u, etapa), 'processo do roteiro', { entidade: 'item', entidadeId: itemId, obraId: item?.obraId },
    'Somente a Produção (ou o supervisor da etapa) pode registrar processos');
  return store.transacao(() => {
    exigir(item && !item.arquivado, 'Item não encontrado');
    exigir(proc, 'Processo não encontrado no roteiro do item');
    const p = exigirNumero(peca, 'a peça', { min: 1, max: pecasDoItem(item), inteiro: true });
    const atual = execucaoAtual(store.todos('execucoes'), item.id, proc.id, p);
    exigir(!atual || atual.status === 'reprovada', `${proc.nome} já foi registrado na ${rotuloPeca(item, p)}`);
    const quem = executorDe(store, u, executor);
    let feito = null, fator = 1;
    if (proc.quantidade) {
      feito = exigirNumero(quantidade === '' || quantidade === undefined || quantidade === null ? proc.quantidade : quantidade, 'a quantidade feita', { min: 0.001 });
      fator = feito / proc.quantidade;
    }
    const consumo = (item.materiais || []).filter(l => l.processoId === proc.id).map(l => baixar(store, u, item, l, Number(l.qtdPorPeca) * fator));
    const status = proc.exigeInspecao ? 'aguardando inspeção' : 'concluída';
    const reg = store.inserir('execucoes', {
      itemId: item.id, obraId: item.obraId, processoId: proc.id, processo: proc.nome, peca: p, quantidade: feito, status, consumo,
      nota: String(nota || '').trim(), atorId: u.id, ator: u.nome, executor: quem, inspecao: null, estorno: null, refazendo: atual?.id || null,
    });
    if (status === 'concluída') {
      const daPeca = baixarMateriaisDaPeca(store, u, item, p);
      if (daPeca.length) store.atualizar('execucoes', reg.id, { consumo: [...consumo, ...daPeca] });
    } else {
      notificar(store, u, { ref: `${item.codigo} · ${rotuloPeca(item, p)}`, tipo: 'inspeção', descricao: `${proc.nome} concluído na ${rotuloPeca(item, p)} do item ${item.codigo}. Aguardando inspeção da Qualidade.`, origem: 'Produção', destinatarios: ['Qualidade'], obraId: item.obraId, itemId: item.id });
    }
    atualizarRealizado(store, store.obter('itens', item.id));
    auditar(store, u, { acao: 'Processo concluído', entidade: 'item', entidadeId: item.id, obraId: item.obraId, depois: { processo: proc.nome, peca: p, quantidade: feito, status, feitoPor: quem.nome, consumo: store.obter('execucoes', reg.id).consumo }, nota: String(nota || '').trim() });
    return store.obter('execucoes', reg.id);
  });
}

/** Desfaz um registro feito por engano: devolve ao estoque os materiais cadastrados que ele baixou. */
export function desfazerProcesso(store, u, { id, nota }) {
  const ex = store.obter('execucoes', id);
  const { item, etapa } = contexto(store, ex?.itemId, ex?.processoId);
  autorizar(store, u, regrasAcesso.executarOperacao(u, etapa), 'desfazer processo', { entidade: 'item', entidadeId: ex?.itemId, obraId: item?.obraId });
  return store.transacao(() => {
    exigir(ex && ex.status !== 'estornada', 'Registro não encontrado');
    const obs = exigirTexto(nota, 'o motivo para desfazer');
    for (const c of ex.consumo || []) {
      const mat = c.materialId ? store.obter('materiais', c.materialId) : null;
      if (mat) store.atualizar('materiais', mat.id, { estoque: arred(mat.estoque + Number(c.quantidade || 0)) });
    }
    store.atualizar('execucoes', id, { status: 'estornada', estorno: { por: u.nome, atorId: u.id, em: new Date().toISOString(), nota: obs } });
    if (item) atualizarRealizado(store, item);
    auditar(store, u, { acao: 'Processo desfeito (materiais devolvidos)', entidade: 'item', entidadeId: ex.itemId, obraId: item?.obraId, antes: { processo: ex.processo, peca: ex.peca, status: ex.status }, depois: { status: 'estornada', devolvido: ex.consumo }, nota: obs });
  });
}

/** Qualidade aprova ou reprova um processo que exige inspeção. Reprovado precisa ser refeito (novo registro). */
export function inspecionarProcesso(store, u, { id, resultado, nota = '' }) {
  const ex = store.obter('execucoes', id);
  autorizar(store, u, regrasAcesso.inspecionarOperacao(u), 'inspeção de processo', { entidade: 'item', entidadeId: ex?.itemId, obraId: ex?.obraId },
    'Somente a Qualidade pode inspecionar processos');
  return store.transacao(() => {
    exigir(ex && ex.status === 'aguardando inspeção', 'Este processo não está aguardando inspeção');
    exigir(['aprovada', 'reprovada'].includes(resultado), 'Informe o resultado da inspeção');
    const obs = String(nota || '').trim();
    if (resultado === 'reprovada') exigir(obs, 'Informe o motivo da reprovação');
    const item = store.obter('itens', ex.itemId);
    const status = resultado === 'aprovada' ? 'concluída' : 'reprovada';
    store.atualizar('execucoes', id, { status, inspecao: { resultado, por: u.nome, atorId: u.id, em: new Date().toISOString(), nota: obs } });
    if (status === 'concluída' && item) {
      const daPeca = baixarMateriaisDaPeca(store, u, item, Number(ex.peca));
      if (daPeca.length) store.atualizar('execucoes', id, { consumo: [...(ex.consumo || []), ...daPeca] });
    }
    notificar(store, u, { ref: `${item?.codigo} · ${rotuloPeca(item, ex.peca)}`, tipo: 'inspeção', descricao: `Inspeção ${resultado} de ${ex.processo} na ${rotuloPeca(item, ex.peca)} do item ${item?.codigo}.${obs ? ' ' + obs : ''}`, origem: 'Qualidade', destinatarios: ['Produção', 'PCP'], prioridade: resultado === 'reprovada' ? 'Alta' : 'Normal', obraId: ex.obraId, itemId: ex.itemId });
    if (item) atualizarRealizado(store, item);
    auditar(store, u, { acao: `Inspeção de processo ${resultado}`, entidade: 'item', entidadeId: ex.itemId, obraId: ex.obraId, antes: { processo: ex.processo, peca: ex.peca, status: ex.status }, depois: { status }, nota: obs });
  });
}

/** Observações do roteiro (quadro opcional: como a obra está seguindo, combinados, pendências). */
export function salvarObservacoes(store, u, { itemId, texto }) {
  const item = store.obter('itens', itemId);
  const etapa = store.obter('etapas', item?.etapaId);
  autorizar(store, u, regrasAcesso.editarItens(u) || regrasAcesso.executarOperacao(u, etapa), 'observações do roteiro', { entidade: 'item', entidadeId: itemId, obraId: item?.obraId },
    'Somente quem edita itens ou registra na Produção pode escrever as observações');
  return store.transacao(() => {
    exigir(item && !item.arquivado, 'Item não encontrado');
    const t = String(texto ?? '').trim();
    exigir(t.length <= 5000, 'Observações muito longas (máximo de 5.000 caracteres)');
    const antes = item.observacoesRoteiro || null;
    const depois = t ? { texto: t, por: u.nome, atorId: u.id, em: new Date().toISOString() } : null;
    store.atualizar('itens', item.id, { observacoesRoteiro: depois });
    auditar(store, u, { acao: 'Observações do roteiro', entidade: 'item', entidadeId: item.id, obraId: item.obraId, antes: antes ? { texto: antes.texto } : null, depois: depois ? { texto: t } : null });
  });
}

/* ===================================================================
   SUGERIR SOLUCAO - Tambaqui de Banda

   O gerador refaz setores inteiros. Aqui e o contrario: UM problema (um
   erro vermelho, ou a diaria de um cargo num dia) e o menor numero de
   mudancas que resolve ele.

   Pega so o pedaco envolvido - o bloco de setores da pessoa (o mesmo que
   o gerador junta por cobertura) e as semanas em volta do problema - e
   roda o MESMO modelo do gerador, com um custo a mais por dia mudado.
   Fora do pedaco nada se mexe, nem o que foi marcado a mao, nem o que
   tem cadeado.

   Mostra ate 3 opcoes, cada uma conferida pelo validador de verdade: o
   que muda, o que resolve, o que piora e quantas diarias. Nada e gravado
   ate o gestor clicar em "Aplicar esta".

   Pedido do Wagner em 21/12/2026, depois dos domingos de 24/01: quatro
   pessoas folgaram 27/12 e voltam a folgar juntas, e quem decide qual
   saida usar e ele - o sistema so tem de mostrar as saidas.
   =================================================================== */

// Um dia mudado custa isto no objetivo do gerador - mais que uma diaria
// (1000) e que os outros pesos de preferencia. Assim a sugestao faz so o
// que o problema pede. Testado em 21/12/2026 na diaria de garcom de
// 08/01: com 200 ela remexia 21 dias (consertando de carona o Salao
// inteiro); com 5000, 5; com 20000, 1 mudanca so. Regra que cede (domingo,
// cobrir folga...) custa 30000+, entao ainda vale mais mexer em dois dias
// que quebrar uma regra.
const SUG_PESO_MUDANCA = 20000;
const SUG_SEGUNDOS = 15;
const SUG_OPCOES = 3;
let SUGESTAO = null;

function sugerirParaErro(i) {
  const p = ((gradeDiag && gradeDiag.problemas) || [])[i];
  if (!p || !p.pessoa_id) return;
  const pessoa = equipeDaJanela().find(x => x.id === p.pessoa_id);
  if (!pessoa) { toast('Nao achei essa pessoa na equipe desta escala.', 'aviso'); return; }
  abrirSugestao({
    tipo: 'erro', regra: p.regra, pessoa_id: p.pessoa_id, pessoa: p.pessoa,
    data: p.data, texto: p.texto, cargo_id: pessoa.cargo_id,
  });
}

function sugerirParaDiaria(i) {
  const x = ((gradeDiag && gradeDiag.diarias) || [])[i];
  if (!x) return;
  abrirSugestao({
    tipo: 'diaria', data: x.data, cargo_id: x.cargo_id, cargo: x.cargo,
    rotulo: x.rotulo, faltam: x.faltam,
  });
}

// Semanas que a sugestao pode mexer: a do problema, a de antes e a de
// depois. No domingo (regra 5) o erro aponta o PRIMEIRO dos 4 domingos e
// a troca pode cair em qualquer um deles, ou no seguinte - entao vai do
// domingo apontado ate 5 semanas depois.
function janelaDaSugestao(alvo) {
  const ini = inicioDaEscala(), fim = ultimoDia();
  const dom = Regras.maisDias(alvo.data, -Regras.diaSemana(alvo.data));
  let de = Regras.maisDias(dom, -7), ate = Regras.maisDias(dom, 13);
  if (alvo.tipo === 'erro' && String(alvo.regra) === '5') {
    de = dom; ate = Regras.maisDias(dom, 34);
  }
  if (de < ini) de = ini;
  if (ate > fim) ate = fim;
  return { de, ate };
}

function abrirSugestao(alvo) {
  if (SUGESTAO) SUGESTAO.cancelado = true;          // uma de cada vez
  if (!gradeVersao) return;
  const jan = janelaDaSugestao(alvo);
  if (jan.de > jan.ate) {
    toast('Esse problema esta todo fora desta escala: nao ha o que mexer aqui.', 'aviso');
    return;
  }
  const e = {
    alvo, jan, versao: gradeVersao.id, opcoes: [], passo: 'Montando o pedaco da escala...',
    setores: '', trava: null, impossivel: null, nada: false, erro: null,
    terminou: false, cancelado: false, aplicando: false,
  };
  SUGESTAO = e;
  pintarSugestao();
  buscarSugestoes(e).catch(err => {
    e.erro = err.message || String(err);
  }).finally(() => {
    e.terminou = true; e.passo = null;
    try { Gerador.fecharWorker(); } catch (x) { /* ja fechado */ }
    pintarSugestao();
  });
}

const sugAchou = (s) => s && !/infeasible/i.test(s.Status || '')
  && /optimal|feasible|time limit/i.test(s.Status || '')
  && Object.keys(s.Columns || {}).length > 0;

async function buscarSugestoes(e) {
  const { alvo, jan } = e;
  const setorAlvo = (cargoDe(alvo.cargo_id) || {}).setor_id;

  // o bloco: o setor do problema e os que a cobertura amarra nele
  const ctx0 = contextoGerador('refazer', null, jan.de, true, null);
  const bloco = agruparSetores(setoresDaUnidade(), ctx0)
    .find(b => b.ids.indexOf(setorAlvo) >= 0);
  if (!bloco) { e.erro = 'nao achei o setor desse cargo.'; return; }
  e.setores = bloco.nome;

  // "refazer" a partir do comeco do pedaco, sem mexer no que foi marcado
  // a mao (o cadeado o contextoGerador ja respeita sempre)
  const ctx = contextoGerador('refazer', new Set(bloco.ids), jan.de, true, null);
  const trabalha = new Set((ctx.turnos || []).filter(t => t.trabalha).map(t => t.codigo));
  Object.keys(GRADE).forEach(k => {
    const iso = k.slice(k.lastIndexOf('|') + 1);
    if (iso > jan.ate) { ctx.fixos[k] = GRADE[k]; return; }   // depois do pedaco
    const c = GRADE[k];
    // FG, AT, BH...: so se poe a mao, a sugestao nao inventa
    if (c !== 'F' && !trabalha.has(c)) ctx.fixos[k] = c;
  });

  const m = Gerador.montar(ctx, bloco.ids);
  if (!m.ativos.length) { e.erro = 'ninguem para mexer nesse setor.'; return; }

  // ---- custo por dia mudado ----
  // Dia que hoje e folga: muda se ganhar qualquer turno (soma dos x).
  // Dia que hoje e o turno T: muda se x_T virar 0 - custo (1 - x_T); a
  // constante nao conta no objetivo, entao entra so o -peso * x_T.
  const bins = new Set(m.topo.bin || []);
  const celulas = [];
  const extraObj = [];
  m.ativos.forEach(a => m.datas.forEach((iso, d) => {
    if (iso < jan.de || iso > jan.ate || m.fixo(a.p.id, iso)) return;
    const k = a.p.id + '|' + iso;
    const cur = GRADE[k];
    if (cur === undefined) return;                 // em branco: preencher e livre
    if (cur === 'F') {
      const vs = [...new Set(a.turnos.map(t => m.vx(a.idx, d, t.codigo)))].filter(n => bins.has(n));
      if (!vs.length) return;
      vs.forEach(n => extraObj.push(' + ' + SUG_PESO_MUDANCA + ' ' + n));
      celulas.push({ k, folga: true, vs });
    } else {
      const n = m.vx(a.idx, d, cur);
      if (!bins.has(n)) return;                     // turno que ela nao pode mais: muda de qualquer jeito
      extraObj.push(' - ' + SUG_PESO_MUDANCA + ' ' + n);
      celulas.push({ k, folga: false, n });
    }
  }));
  const corte = m.lp.indexOf('\nSubject To');
  const lpObj = m.lp.slice(0, corte) + extraObj.join('') + m.lp.slice(corte);

  // ---- diaria: a opcao tem de tirar pelo menos uma ----
  const extras = [];
  if (alvo.tipo === 'diaria') {
    const ss = (m.diarias || []).filter(x => x.data === alvo.data && x.cargo_id === alvo.cargo_id
      && String(x.rotulo || '') === String(alvo.rotulo || ''));
    if (!ss.length) { e.erro = 'essa exigencia nao aparece no modelo deste setor.'; return; }
    extras.push({ termos: ss.map(x => [1, x.nome]), sinal: '<=',
                  rhs: Math.max(0, Number(alvo.faltam || 1) - 1), marca: 'alvo' });
  }
  const m2 = Object.assign({}, m, { lp: lpObj, estrut: m.estrut.concat(extras) });

  // Quando nada fecha com todas as regras de pe, as regras que o gerador
  // ja deixa ceder (Gerador.CEDE) passam a poder ceder aqui tambem,
  // pagando caro - MENOS as da pessoa do problema, que e o que se quer
  // consertar. Caso real (24/01/2027): Elinara e Kamilla folgaram 27/12 e
  // tem de folgar juntas no 24, mas a Elinara cobre a folga da Kamilla;
  // Francisco e Victor, o mesmo na supervisao. Cada um sozinho fecha, os
  // pares nao - entao a saida e alguem ceder, e a tela mostra quem.
  const idxAlvo = alvo.tipo === 'erro'
    ? (m.ativos.find(a => a.p.id === alvo.pessoa_id) || {}).idx : undefined;
  const protege = (lista) => lista.map(r => (idxAlvo !== undefined
      && String(r.marca || '').split('#')[1] === String(idxAlvo))
    ? Object.assign({}, r, { marca: 'da-pessoa-' + r.marca }) : r);
  // 0 = todas as regras de pe; 1 = cede, menos a pessoa; 2 = cede tudo
  let modo = 0;
  const lpCom = (mais) => {
    const base = Object.assign({}, m2, { estrut: m.estrut.concat(extras, mais || []) });
    if (modo === 0) return Gerador.lpFrouxo(base, {}).lp;
    if (modo === 1) return Gerador.lpFrouxo(Object.assign({}, base, { estrut: protege(base.estrut) })).lp;
    return Gerador.lpFrouxo(base).lp;
  };
  const lerOpcao = (s) => {
    const r = Gerador.lerSolucao(s, m2);
    const mud = {};
    Object.keys(r.dias).forEach(k => {
      const iso = k.slice(k.lastIndexOf('|') + 1);
      if (iso < jan.de || iso > jan.ate) return;
      if (r.dias[k] !== GRADE[k]) mud[k] = r.dias[k];
    });
    return Object.keys(mud).length ? mud : null;
  };
  const assinatura = (mud) => Object.keys(mud).sort().map(k => k + '=' + mud[k]).join(';');
  const vistas = new Set();
  const guardar = (mud, semMexer) => {
    const sig = assinatura(mud);
    if (vistas.has(sig)) return false;
    vistas.add(sig);
    const op = avaliarOpcao(mud, alvo);
    op.semMexer = semMexer || null;
    e.opcoes.push(op);
    pintarSugestao();
    return true;
  };

  // ---- 1a opcao: a de menos mudancas ----
  e.passo = `Procurando a melhor opcao (ate ${SUG_SEGUNDOS} segundos)...`;
  pintarSugestao();
  let s = await Gerador.resolver(lpCom(), SUG_SEGUNDOS);
  if (e.cancelado) return;
  while (!sugAchou(s) && modo < 2) {
    if (!/infeasible/i.test(s.Status || '')) { e.erro = 'o resolvedor parou: ' + s.Status; return; }
    // Diaria: cobrir quebrando regra nao serve - a diaria e mais barata
    if (alvo.tipo === 'diaria') { e.impossivel = 'diaria'; return; }
    modo++;
    e.trava = true;
    e.passo = 'Com todas as regras de pe nao fecha. Procurando o que teria de ceder...';
    pintarSugestao();
    s = await Gerador.resolver(lpCom(), SUG_SEGUNDOS);
    if (e.cancelado) return;
  }
  if (!sugAchou(s)) { e.impossivel = 'combinacao'; return; }
  const mud1 = lerOpcao(s);
  if (!mud1) { e.nada = true; return; }
  guardar(mud1);

  // ---- as outras: "e se nao mexer em fulano?" ----
  // A primeira costuma resolver passando o aperto para alguem (no caso
  // do Francisco, o Victor). A pergunta que o gestor faz em seguida e
  // essa, entao e ela que vira a 2a e a 3a opcao - e se nao houver
  // saida sem aquela pessoa, a tela diz isso, que tambem e resposta.
  const pidDe = (k) => k.slice(0, k.lastIndexOf('|'));
  const quantas = {};
  Object.keys(mud1).forEach(k => { const pid = pidDe(k); quantas[pid] = (quantas[pid] || 0) + 1; });
  const outros = Object.keys(quantas).filter(pid => pid !== alvo.pessoa_id)
    .sort((a, b) => quantas[b] - quantas[a]);
  const eq = equipeDaJanela();
  const nomeDe = (pid) => nomeExibido((eq.find(x => x.id === pid) || {}).nome || '?');
  e.semSaida = [];
  for (const pid of outros) {
    if (e.opcoes.length >= SUG_OPCOES || e.cancelado) break;
    const linha = linhaParada(celulas.filter(c => pidDe(c.k) === pid));
    if (!linha) continue;
    e.passo = `Procurando outra opcao, sem mexer em ${nomeDe(pid)}...`;
    pintarSugestao();
    const s2 = await Gerador.resolver(lpCom([linha]), SUG_SEGUNDOS);
    if (e.cancelado) return;
    const mud = sugAchou(s2) ? lerOpcao(s2) : null;
    if (!mud) { e.semSaida.push(nomeDe(pid)); continue; }
    guardar(mud, nomeDe(pid));
  }

  // ---- sobrou vaga: qualquer outra diferente das ja mostradas ----
  while (e.opcoes.length < SUG_OPCOES && !e.cancelado) {
    const cortes = e.opcoes.map(o => linhaDeCorte(celulas, o.mud)).filter(Boolean);
    if (!cortes.length) break;
    e.passo = 'Procurando mais uma opcao diferente...';
    pintarSugestao();
    const s3 = await Gerador.resolver(lpCom(cortes), SUG_SEGUNDOS);
    if (e.cancelado) return;
    const mud = sugAchou(s3) ? lerOpcao(s3) : null;
    if (!mud || !guardar(mud)) break;
  }
}

// A pessoa fica como esta no pedaco: soma das mudancas dela <= 0.
function linhaParada(celulas) {
  if (!celulas.length) return null;
  const termos = [];
  let nTurno = 0;
  celulas.forEach(c => {
    if (c.folga) c.vs.forEach(v => termos.push([1, v]));
    else { termos.push([-1, c.n]); nTurno++; }
  });
  return { termos, sinal: '<=', rhs: -nTurno, marca: 'sem-mexer' };
}

// Soma das "mudancas" das celulas que esta opcao mudou <= quantas - 1.
// Folga hoje: mudanca = soma dos x. Turno T hoje: mudanca = 1 - x_T.
function linhaDeCorte(celulas, mud) {
  const termos = [];
  let n = 0, nTurno = 0;
  celulas.forEach(c => {
    if (!(c.k in mud)) return;
    n++;
    if (c.folga) c.vs.forEach(v => termos.push([1, v]));
    else { termos.push([-1, c.n]); nTurno++; }
  });
  if (!n) return null;
  return { termos, sinal: '<=', rhs: n - 1 - nTurno, marca: 'outra-opcao' };
}

// Confere a opcao com o validador de verdade e compara com a grade de hoje.
function avaliarOpcao(mud, alvo) {
  const d0 = gradeDiag || diagnosticar(GRADE);
  const dn = diagnosticar(Object.assign({}, GRADE, mud));
  const chave = p => [p.pessoa_id, p.regra, p.data, p.texto].join('|');
  const erros0 = d0.problemas.filter(p => p.nivel === 'erro');
  const errosN = dn.problemas.filter(p => p.nivel === 'erro');
  const k0 = new Set(erros0.map(chave)), kN = new Set(errosN.map(chave));
  const resolvidos = erros0.filter(p => !kN.has(chave(p)));
  const novos = errosN.filter(p => !k0.has(chave(p)));

  const porDia = (d) => {
    const o = {};
    d.diarias.forEach(x => {
      const k = x.data + '|' + x.cargo_id + '|' + (x.rotulo || '');
      o[k] = { x, n: (o[k] ? o[k].n : 0) + x.faltam };
    });
    return o;
  };
  const a0 = porDia(d0), aN = porDia(dn);
  const difDiarias = [...new Set(Object.keys(a0).concat(Object.keys(aN)))].map(k => {
    const n0 = a0[k] ? a0[k].n : 0, nN = aN[k] ? aN[k].n : 0;
    return { x: (aN[k] || a0[k]).x, dif: nN - n0 };
  }).filter(o => o.dif).sort((a, b) => a.x.data.localeCompare(b.x.data));
  const tot = (d) => d.diarias.reduce((s, x) => s + x.faltam, 0);

  const nAlvo = alvo.tipo === 'diaria'
    ? ((aN[alvo.data + '|' + alvo.cargo_id + '|' + (alvo.rotulo || '')] || {}).n || 0) : 0;
  const resolve = alvo.tipo === 'erro'
    ? !errosN.some(p => p.pessoa_id === alvo.pessoa_id && String(p.regra) === String(alvo.regra))
    : ((aN[alvo.data + '|' + alvo.cargo_id + '|' + (alvo.rotulo || '')] || {}).n || 0) < alvo.faltam;

  const eq = equipeDaJanela();
  const mudancas = Object.keys(mud).map(k => {
    const corte = k.lastIndexOf('|');
    const pid = k.slice(0, corte), iso = k.slice(corte + 1);
    const p = eq.find(x => x.id === pid);
    return { k, pid, iso, nome: p ? nomeExibido(p.nome) : '?', de: GRADE[k], para: mud[k],
             setor: p ? (cargoDe(p.cargo_id) || {}).setor_id : null };
  }).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR') || a.iso.localeCompare(b.iso));
  const aprovados = [...new Set(mudancas.map(x => x.setor).filter(st => st && aprovacaoDe(st)))]
    .map(st => (setoresDaUnidade().find(s => s.id === st) || {}).nome).filter(Boolean);

  return {
    mud, mudancas, resolve, cobre: alvo.tipo === 'diaria' ? alvo.faltam - nAlvo : 0, resolvidos, novos, difDiarias, aprovados,
    diarias0: tot(d0), diariasN: tot(dn),
    avisos0: d0.problemas.length - erros0.length,
    avisosN: dn.problemas.length - errosN.length,
  };
}

// ---------------------------------------------------------------------
// tela
// ---------------------------------------------------------------------
function sugCodigo(cod) {
  if (cod === undefined || cod === null) return '<span class="sub">em branco</span>';
  const t = turnoDe(cod);
  const cor = t ? (t.cor || CORES_AUSENCIA[cod] || '#78857f') : '#78857f';
  return `<span class="cod" style="background:${esc(cor)}" title="${esc(t ? t.nome : cod)}">${esc(cod)}</span>`;
}

function sugDia(iso) { return DIAS[Regras.diaSemana(iso)] + ' ' + dataBR(iso).slice(0, 5); }

function pintarSugestao() {
  const e = SUGESTAO;
  if (!e || e.cancelado) return;
  const fundo = document.getElementById('fundo');
  // fechou a janela no meio: para de procurar e nao reabre
  if (e.mostrada && fundo && !fundo.classList.contains('aberto')) { e.cancelado = true; return; }
  e.mostrada = true;

  const a = e.alvo;
  const oQue = a.tipo === 'erro'
    ? `<strong>${esc(a.pessoa || '')}</strong>: ${esc(a.texto || '')}`
    : `Diaria de <strong>${esc(a.cargo || '')}</strong>${a.rotulo ? ' (' + esc(a.rotulo) + ')' : ''}
       em ${sugDia(a.data)}: falta${a.faltam > 1 ? 'm' : ''} ${a.faltam}.`;

  const opcoes = e.opcoes.map((o, i) => {
    const efeitos = [];
    if (!o.resolve) efeitos.push(`<div class="sug-ruim">Esta opcao <strong>nao resolve</strong> o problema escolhido.</div>`);
    const outros = o.resolvidos.filter(p => !(a.tipo === 'erro' && p.pessoa_id === a.pessoa_id
      && String(p.regra) === String(a.regra)));
    if (o.resolve) efeitos.push(`<div class="sug-bom">${a.tipo === 'diaria' && a.faltam > 1
      ? `Cobre ${o.cobre} das ${a.faltam} diarias desse dia.` : 'Resolve o problema escolhido.'}</div>`);
    if (outros.length) efeitos.push(`<div class="sug-bom">Resolve tambem: ${outros.map(p =>
      esc((p.pessoa || '') + ': ' + p.texto)).join('; ')}</div>`);
    efeitos.push(o.novos.length
      ? `<div class="sug-ruim">Problema novo: ${o.novos.map(p =>
          esc((p.pessoa || '') + ': ' + p.texto)).join('; ')}</div>`
      : '<div class="sub">Nenhum problema novo.</div>');
    const dd = o.difDiarias.map(x => `${x.dif > 0 ? '+' : ''}${x.dif} ${esc(x.x.cargo)}${
      x.x.rotulo ? ' ' + esc(x.x.rotulo) : ''} ${sugDia(x.x.data)}`);
    efeitos.push(`<div>Diarias: ${o.diarias0} &rarr; <strong>${o.diariasN}</strong>${
      dd.length ? ' (' + dd.join(', ') + ')' : ''}</div>`);
    if (o.avisosN !== o.avisos0) {
      efeitos.push(`<div class="sub">Avisos (descanso, hora extra): ${o.avisos0} &rarr; ${o.avisosN}</div>`);
    }
    if (o.aprovados.length) efeitos.push(`<div class="sug-ruim">Mexe em setor aprovado: ${
      esc(o.aprovados.join(', '))}.</div>`);
    return `<div class="sug-opcao">
      <div class="sug-tit">Opcao ${i + 1} &middot; ${o.mudancas.length} mudanca${o.mudancas.length > 1 ? 's' : ''}${
        o.semMexer ? ' &middot; sem mexer em ' + esc(o.semMexer) : ''}</div>
      <ul class="sug-mud">${o.mudancas.map(x => `<li><strong>${esc(x.nome)}</strong>
        &middot; ${sugDia(x.iso)}: ${sugCodigo(x.de)} &rarr; ${sugCodigo(x.para)}</li>`).join('')}</ul>
      ${efeitos.join('')}
      <div style="margin-top:8px"><button class="btn-pri" ${e.aplicando ? 'disabled' : ''}
        onclick="aplicarSugestao(${i})">Aplicar esta</button></div>
    </div>`;
  }).join('');

  let fim = '';
  if (e.terminou && (e.semSaida || []).length) {
    fim += `<div class="vazio aviso" style="text-align:left;margin-top:10px">Sem mexer em
      <strong>${esc(e.semSaida.join(', '))}</strong> nao existe saida nesse pedaco.</div>`;
  }
  if (e.terminou) {
    if (e.erro) fim += `<div class="vazio aviso" style="text-align:left">Nao consegui procurar: ${esc(e.erro)}</div>`;
    else if (e.impossivel === 'diaria') fim += `<div class="vazio aviso" style="text-align:left">
      Nao ha como cobrir essa diaria com a equipe sem quebrar uma regra (folgas da semana,
      descanso, dias seguidos...). Fica a diaria.</div>`;
    else if (e.impossivel) fim += `<div class="vazio aviso" style="text-align:left">
      Nao achei saida nesse pedaco, nem deixando regra ceder. O aperto vem de dias que eu
      nao posso mexer (marcados a mao, com cadeado, ou de fora destas semanas).</div>`;
    else if (e.nada) fim += `<div class="vazio" style="text-align:left">Nesse pedaco nao ha o que mudar:
      o problema vem de dias que eu nao posso mexer (marcados a mao, com cadeado, ou de fora
      destas semanas).</div>`;
    else if (!e.opcoes.length) fim += '<div class="vazio aviso">Nenhuma opcao encontrada.</div>';
  }

  modal('Sugestao de solucao', `
    <div class="sug-alvo">${oQue}</div>
    <div class="sub" style="margin:6px 0 10px">Olho ${e.setores ? '<strong>' + esc(e.setores) + '</strong>' : 'o setor'}
      de ${dataBR(e.jan.de)} a ${dataBR(e.jan.ate)}. Nao mexo no que foi marcado a mao nem nos
      dias com cadeado. Nada e gravado ate voce clicar em <em>Aplicar esta</em>.</div>
    ${e.trava ? `<div class="vazio aviso" style="text-align:left">Do jeito que esta, nao existe
      troca que cumpra <strong>todas</strong> as regras nesse pedaco. As opcoes abaixo mostram o
      minimo que teria de ceder: veja <em>Problema novo</em> e <em>Diarias</em> em cada uma.</div>` : ''}
    ${a.tipo === 'erro' && a.data < e.jan.de ? `<div class="sub" style="margin-bottom:6px">Parte desse
      problema esta antes de ${dataBR(e.jan.de)}, na escala anterior, que daqui eu nao mexo.</div>` : ''}
    ${opcoes}
    ${e.passo ? `<div class="sub" style="margin-top:10px">${esc(e.passo)}</div>` : ''}
    ${fim}
  `, `<button class="btn-sec" onclick="fecharSugestao()">${e.terminou ? 'Fechar' : 'Parar e fechar'}</button>`);
}

function fecharSugestao() {
  if (SUGESTAO) SUGESTAO.cancelado = true;
  SUGESTAO = null;
  fecharModal();
}

async function aplicarSugestao(i) {
  const e = SUGESTAO;
  const op = e && e.opcoes[i];
  if (!op || e.aplicando) return;
  if (!gradeVersao || e.versao !== gradeVersao.id
      || op.mudancas.some(x => GRADE[x.k] !== x.de)) {
    toast('A grade mudou depois da sugestao. Peca a sugestao de novo.', 'aviso');
    return;
  }
  if (op.aprovados.length && !confirm('Esta opcao mexe em setor aprovado ('
      + op.aprovados.join(', ') + '). Aplicar mesmo assim?')) return;
  e.aplicando = true; pintarSugestao();
  try {
    if (!(await garantirSessao())) return;
    if (!(await guardarCopia('antes de aplicar uma sugestao'))) return;
    const agora = new Date().toISOString();
    const linhas = op.mudancas.map(x => ({
      versao_id: gradeVersao.id, funcionario_id: x.pid, data: x.iso, codigo: x.para,
      // quem aplicou foi o gestor: vale como marcado a mao
      origem: 'manual', atualizado_em: agora,
    }));
    const { error } = await sb.from('escala_dias')
      .upsert(comQuem(linhas), { onConflict: 'versao_id,funcionario_id,data' });
    if (error) { toast('Nao gravou: ' + error.message, 'erro'); return; }
    registrar('Sugestao aplicada', descreverMudancas(op.mudancas));
    SUGESTAO = null;
    fecharModal();
    toast(`${linhas.length} dia(s) mudado(s). A copia de antes ficou em Copias.`, 'ok');
    recarregarGrade();
  } finally {
    if (SUGESTAO === e) { e.aplicando = false; pintarSugestao(); }
  }
}

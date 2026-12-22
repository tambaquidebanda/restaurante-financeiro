// ===================================================================
// ESCALA - ETAPA 3: SAIDAS
// -------------------------------------------------------------------
// Mural da semana (A4 paisagem, para pregar na parede), folha do mes,
// planilha e WhatsApp.
//
// O PDF sai pela impressao do proprio navegador ("Salvar como PDF"),
// nao por biblioteca. Motivo: o texto sai vetorial e nitido, a
// paginacao e a do navegador (que ja sabe quebrar tabela) e nao entra
// mais nenhum CDN na pagina. O que manda no papel e o bloco
// "@media print" do escala.html.
// ===================================================================

let MURAL = null;   // { tipo: 'semana' | 'mes', domingo, setorId }

// --- o domingo da semana que contem esta data --------------------
function domingoDe(iso) { return Regras.maisDias(iso, -Regras.diaSemana(iso)); }

// --- os domingos que abrem alguma semana do mes mostrado ----------
function domingosDoMes() {
  const out = [];
  let d = domingoDe(primeiroDia());
  const fim = ultimoDia();
  while (d <= fim) { out.push(d); d = Regras.maisDias(d, 7); }
  return out;
}

// --- item 10: a cobertura que vale para esta pessoa neste dia ------
// Devolve o texto curto que vai embaixo do codigo na folha impressa:
// "cobre Copeiro Louca" ou "cobre a ZENILDA".
function coberturaDoDia(pid, iso) {
  // trabalhando em outra unidade hoje: diz onde e no lugar de quem
  const tFora = turnoDe(codigoDoDia(pid, iso));
  if (tFora && tFora.outra_unidade_id) {
    const cf = (typeof QUEM_COBRE === 'undefined' ? [] : QUEM_COBRE).find(x =>
      x.ativo !== false && x.funcionario_id === pid && x.unidade_id === tFora.outra_unidade_id
      && x.data_inicio <= iso && x.data_fim >= iso);
    const cb = cf && cf.coberto_id && EQUIPE.find(p => p.id === cf.coberto_id);
    return cb ? 'cobre ' + nomeExibido(cb.nome) : null;
  }
  const c = (typeof QUEM_COBRE === 'undefined' ? [] : QUEM_COBRE).find(x =>
    x.ativo !== false && x.funcionario_id === pid
    && x.unidade_id === (EQUIPE.find(p => p.id === pid) || {}).unidade_id
    && x.data_inicio <= iso && x.data_fim >= iso
    && (!x.dias_semana || !x.dias_semana.length
        || x.dias_semana.indexOf(Regras.diaSemana(iso)) >= 0));
  if (!c) {
    // sem cobertura lancada a mao: ve se o validador poe ela em outro
    // posto hoje pelo "quem mais pode cobrir", para a folha impressa
    // dizer a mesma coisa que a tela
    const po = (gradeDiag && gradeDiag.posto || {})[pid + '|' + iso];
    const eu = EQUIPE.find(p => p.id === pid);
    if (!po || po.hist || !eu || po.cargo_id === eu.cargo_id) return null;
    const g = CARGOS.find(x => x.id === po.cargo_id);
    const nome = g ? g.nome : 'outro cargo';
    return (po.sai ? 'cobre ' : 'responde tambem por ') + nome;
  }
  if (c.turno && c.turno !== codigoDoDia(pid, iso)) return null;
  const coberto = c.coberto_id && EQUIPE.find(p => p.id === c.coberto_id);
  // "nas folgas" na mesma unidade: so e cobertura no dia em que a outra folga
  if (c.nas_folgas && coberto) {
    const tc = turnoDe(codigoDoDia(coberto.id, iso));
    if ((tc && tc.trabalha) || Regras.afastadoEm(coberto, iso)) return null;
  }
  if (coberto) return 'cobre ' + nomeExibido(coberto.nome);
  const cargo = CARGOS.find(x => x.id === c.cargo_id);
  return 'cobre ' + (cargo ? cargo.nome : 'outro cargo');
}

// --- o codigo do dia, venha da escala do mes ou da semana importada
function codigoDoDia(pid, iso) {
  const k = pid + '|' + iso;
  // ferias e afastamento com data vencem o que estiver gravado
  const p = (EQUIPE || []).find(x => x.id === pid);
  const afast = Regras.afastadoEm(p, iso);
  if (afast) return afast;
  if (k in GRADE) return GRADE[k];
  if (k in IMPORTADOS) return IMPORTADOS[k];
  if (k in PREFIXO) return PREFIXO[k];
  return null;
}

// Dia em que a casa fecha mais cedo: cada um entra no horario de
// sempre, mas todos saem na hora do dia. A folha tem de mostrar a hora
// de verdade, senao o garcom le "10:00-22:00" em 24 de dezembro.
// data -> hora de saida, 'HH:MM'
function fechaCedoEm(iso) {
  const e = (typeof ESPECIAIS !== 'undefined' ? ESPECIAIS : [])
    .find(x => x.data === iso && x.unidade_id === unidadeAtual
            && (x.tipo === 'fecha_cedo' || (!x.turno_codigo && x.hora_fim)));
  return e && e.hora_fim ? String(e.hora_fim).slice(0, 5) : null;
}

// Nesse mesmo dia todo mundo ENTRA na hora do turno do dia, o Salao
// tambem (15/12/2026: garcons e cumins 08:00 em 24 e 31/12). A turma
// continua gravada; so a hora muda. Devolve 'HH:MM' de entrada.
function entradaNoDia(t, iso) {
  const ini = hhmm((t || {}).hora_inicio);
  const cedo = iso ? fechaCedoEm(iso) : null;
  if (!cedo || !ini || ini >= cedo) return ini;
  const e = (typeof ESPECIAIS !== 'undefined' ? ESPECIAIS : [])
    .find(x => x.data === iso && x.unidade_id === unidadeAtual && x.turno_codigo);
  const b = e ? turnoDe(e.turno_codigo) : null;
  const ib = b && b.hora_inicio ? hhmm(b.hora_inicio) : null;
  return ib && ib < ini ? ib : ini;
}

// --- "10:00-22:00": curto, porque a coluna do dia tem ~29mm ------
function faixaDoTurno(t, iso) {
  if (!t || !t.trabalha) return '';
  const ini = entradaNoDia(t, iso);
  const cedo = iso ? fechaCedoEm(iso) : null;
  if (cedo && ini < cedo) return `${ini}-${cedo}`;
  return `${ini}-${hhmm(t.hora_fim)}`;
}

// --- "int. 1h" --------------------------------------------------
function intervaloDoTurno(t) {
  const m = Number((t || {}).intervalo_min || 0);
  if (!m || !t.trabalha) return '';
  return 'int. ' + (m % 60 === 0 ? `${m / 60}h` : `${m}min`);
}

// --- forma longa, so para a legenda do rodape -------------------
function horarioDoTurno(t) {
  if (!t || !t.trabalha) return '';
  const i = intervaloDoTurno(t);
  return `${hhmm(t.hora_inicio)} as ${hhmm(t.hora_fim)}${i ? ' (' + i.slice(5) + ' de intervalo)' : ''}`;
}

// ===================================================================
// abrir e fechar
// ===================================================================
function abrirMural(tipo, dom0) {
  if (!gradeVersao) { toast('Nao existe escala neste periodo.', 'erro'); return; }
  const hoje = new Date().toISOString().slice(0, 10);
  const doms = domingosDoMes();
  // comeca na semana de hoje, se ela estiver no mes; senao na primeira
  const dom = doms.includes(domingoDe(hoje)) ? domingoDe(hoje) : doms[0];
  MURAL = { tipo: tipo || 'semana', domingo: (dom0 && doms.includes(dom0)) ? dom0 : dom, setorId: '' };
  document.body.classList.add('imprimindo');
  pintarMural();
}

function fecharMural() {
  MURAL = null;
  document.body.classList.remove('imprimindo');
  const el = document.getElementById('mural');
  if (el) el.remove();
}

function mudouMural() {
  if (!MURAL) return;
  MURAL.tipo = document.getElementById('m-tipo').value;
  MURAL.setorId = document.getElementById('m-setor').value;
  const sem = document.getElementById('m-semana');
  if (sem) MURAL.domingo = sem.value;
  pintarMural();
}

function andarSemana(n) {
  if (!MURAL) return;
  const doms = domingosDoMes();
  const i = doms.indexOf(MURAL.domingo) + n;
  if (i < 0 || i >= doms.length) return;
  MURAL.domingo = doms[i];
  pintarMural();
}

function imprimirMural() { window.print(); }

// ===================================================================
// desenho
// ===================================================================
function pintarMural() {
  if (!MURAL) return;
  let el = document.getElementById('mural');
  if (!el) {
    el = document.createElement('div');
    el.id = 'mural';
    document.body.appendChild(el);
  }

  const doms = domingosDoMes();
  const i = doms.indexOf(MURAL.domingo);
  const uni = (UNIDADES.find(u => u.id === unidadeAtual) || {}).nome || '';

  el.innerHTML = `
    <div class="mural-barra">
      <div class="mural-ctrl">
        <select id="m-tipo" onchange="mudouMural()">
          <option value="semana" ${MURAL.tipo === 'semana' ? 'selected' : ''}>Semana (mural)</option>
          <option value="mes" ${MURAL.tipo === 'mes' ? 'selected' : ''}>Periodo inteiro</option>
          <option value="conferencia" ${MURAL.tipo === 'conferencia' ? 'selected' : ''}>Conferencia do periodo (folgas e domingos)</option>
          <option value="pessoa" ${MURAL.tipo === 'pessoa' ? 'selected' : ''}>Por pessoa (WhatsApp)</option>
          <option value="quem" ${MURAL.tipo === 'quem' ? 'selected' : ''}>Quem trabalha (com diarias)</option>
          <option value="diarias" ${MURAL.tipo === 'diarias' ? 'selected' : ''}>Diarias a chamar</option>
        </select>
        ${MURAL.tipo !== 'mes' && MURAL.tipo !== 'conferencia' ? `
          <button class="btn-mini" onclick="andarSemana(-1)" ${i <= 0 ? 'disabled' : ''}>&lsaquo;</button>
          <select id="m-semana" onchange="mudouMural()">
            ${doms.map(d => `<option value="${d}" ${d === MURAL.domingo ? 'selected' : ''}>
              ${dataBR(d)} a ${dataBR(Regras.maisDias(d, 6))}</option>`).join('')}
          </select>
          <button class="btn-mini" onclick="andarSemana(1)" ${i >= doms.length - 1 ? 'disabled' : ''}>&rsaquo;</button>
        ` : ''}
        <select id="m-setor" onchange="mudouMural()">
          <option value="">Todos os setores</option>
          ${setoresDaUnidade().map(s => `<option value="${esc(s.id)}"
            ${s.id === MURAL.setorId ? 'selected' : ''}>${esc(s.nome)}</option>`).join('')}
        </select>
      </div>
      <div class="mural-ctrl">
        <button class="btn-mini" onclick="baixarXlsx()">Planilha (.xlsx)</button>
        <button class="btn-mini" onclick="baixarCsv()">CSV</button>
        ${MURAL.tipo !== 'pessoa'
          ? '<button class="btn-pri" onclick="imprimirMural()">Imprimir / salvar PDF</button>' : ''}
        <button class="btn-sec" onclick="fecharMural()">Fechar</button>
      </div>
    </div>
    <div class="mural-papel">${
      MURAL.tipo === 'mes' ? folhasMes(uni)
        : MURAL.tipo === 'conferencia' ? folhasConferencia(uni)
        : MURAL.tipo === 'pessoa' ? folhasPessoa()
        : MURAL.tipo === 'diarias' ? folhasDiarias(uni)
        : MURAL.tipo === 'quem' ? folhasQuem(uni)
        : folhasSemana(uni)
    }</div>`;
  if (MURAL.tipo === 'semana') arrumarPaginas(el);
}

// ===================================================================
// ENCAIXE DOS SETORES NAS PAGINAS (folha da semana)
// -------------------------------------------------------------------
// Na ordem dos setores, a Supervisao deixava meia pagina em branco e o
// Atendimento ia sozinho para outra. Aqui cada setor e medido na tela e
// as paginas sao montadas assim: abre a pagina com o proximo setor da
// ordem, poe os que vem logo depois enquanto couberem e completa o
// espaco que sobra com a combinacao de setores mais adiante que mais
// enche a folha. Quem decide o que vai junto e a ordem da tela Setores. Nada e fixo: se a equipe muda de
// tamanho, o encaixe muda junto. O setor continua inteiro.
// ===================================================================
const PAGINA_MM = 192;   // A4 deitado, margem de 7mm, com uma folga
const ENTRE_MM = 4;      // espaco entre dois setores na mesma pagina

function arrumarPaginas(el) {
  const papel = el.querySelector('.mural-papel');
  const secs = papel ? [...papel.querySelectorAll(':scope > section.fsem')] : [];
  if (secs.length < 2) return;
  const mm = px => px * 25.4 / 96;
  // mede com a folha na largura do papel (A4 deitado menos as margens),
  // sem a moldura da tela: na tela ela e mais estreita, o texto quebra
  // mais e o setor parecia maior do que sai impresso
  papel.classList.add('medindo');
  const alt = secs.map(s => mm(s.getBoundingClientRect().height));
  papel.classList.remove('medindo');
  if (alt.some(h => !(h > 0))) return;          // mural escondido: deixa como esta
  const falta = secs.map((_, i) => i);
  const paginas = [];
  while (falta.length) {
    const abre = falta.shift();
    let resta = PAGINA_MM - alt[abre];
    // primeiro, os setores que vem logo em seguida na ordem, enquanto
    // couberem: a ordem dos setores (tela Setores) e quem manda o que
    // abre a primeira pagina
    const seguidos = [];
    while (falta.length && alt[falta[0]] + ENTRE_MM <= resta) {
      resta -= alt[falta[0]] + ENTRE_MM;
      seguidos.push(falta.shift());
    }
    // a combinacao dos proximos setores que mais enche o resto da pagina
    // (sao poucos setores: da para testar todas)
    const cand = falta.filter(i => alt[i] + ENTRE_MM <= resta).slice(0, 14);
    let melhor = [], soma = 0;
    for (let m = 1; m < (1 << cand.length); m++) {
      let t = 0; const pega = [];
      for (let b = 0; b < cand.length; b++) if (m & (1 << b)) { t += alt[cand[b]] + ENTRE_MM; pega.push(cand[b]); }
      if (t <= resta && t > soma + 0.01) { soma = t; melhor = pega; }
    }
    melhor.forEach(i => falta.splice(falta.indexOf(i), 1));
    paginas.push([abre].concat(seguidos, melhor.sort((a, b) => a - b)));
  }
  const marca = document.createComment('folhas');
  papel.insertBefore(marca, secs[0]);
  paginas.forEach((pg, n) => pg.forEach((i, k) => {
    secs[i].classList.toggle('nova-pagina', n > 0 && k === 0);
    papel.insertBefore(secs[i], marca);
  }));
  marca.remove();
}

// ===================================================================
// DIARIAS
// -------------------------------------------------------------------
// Tudo que a cobertura minima pediu e ninguem do quadro fechou vira
// diaria - inclusive nos cargos que nao tem ninguem cadastrado, como
// a louca. Nao existe linha "a contratar": quando alguem for
// contratado, a diaria daquele turno simplesmente some.
// ===================================================================

// como escrever o turno de uma exigencia
function turnoDaExigencia(turnos) {
  const ts = (turnos || []).map(c => turnoDe(c)).filter(Boolean);
  if (!ts.length) return { sigla: '-', faixa: 'qualquer turno' };
  if (ts.length === 1) return { sigla: ts[0].codigo, faixa: faixaDoTurno(ts[0]) };
  return { sigla: ts.map(t => t.codigo).join('/'),
           faixa: ts.map(t => faixaDoTurno(t)).join(' ou ') };
}

// as diarias de um setor num periodo, agrupadas por cargo + exigencia
//   -> [{ cargo, rotulo, sigla, faixa, porDia: {iso: n}, total }]
function diariasDoSetor(setorId, dias) {
  const dentro = new Set(dias);
  const linhas = {};
  ((gradeDiag && gradeDiag.diarias) || []).forEach(x => {
    if (!dentro.has(x.data)) return;
    const c = cargoDe(x.cargo_id);
    if (!c || c.setor_id !== setorId) return;
    const k = x.cargo_id + '|' + x.rotulo;
    if (!linhas[k]) {
      const t = turnoDaExigencia(x.turnos);
      linhas[k] = { cargo: x.cargo, cargo_id: x.cargo_id, rotulo: x.rotulo, sigla: t.sigla,
                    faixa: t.faixa, porDia: {}, total: 0 };
    }
    linhas[k].porDia[x.data] = (linhas[k].porDia[x.data] || 0) + x.faltam;
    linhas[k].total += x.faltam;
  });
  return Object.keys(linhas).sort().map(k => linhas[k]);
}

// --- as vagas de diarista de um cargo, uma linha cada --------------
// No papel a diaria vale mais como VAGA do que como numero: "Diaria 1"
// e "Diaria 2" sao duas pessoas a chamar, com o horario escrito do
// lado. Se a mesma vaga aparece em varios dias da semana, e uma linha
// so, marcada nos dias em que ela falta.
function vagasDoCargo(cargoId, dias) {
  const dentro = new Set(dias || []);
  const exig = {};
  ((gradeDiag && gradeDiag.diarias) || []).forEach(x => {
    if (!dentro.has(x.data) || x.cargo_id !== cargoId) return;
    if (!exig[x.rotulo]) {
      const t = turnoDaExigencia(x.turnos);
      exig[x.rotulo] = { rotulo: x.rotulo, sigla: t.sigla, faixa: t.faixa, porDia: {} };
    }
    exig[x.rotulo].porDia[x.data] = (exig[x.rotulo].porDia[x.data] || 0) + x.faltam;
  });
  const out = [];
  Object.keys(exig).sort().forEach(k => {
    const e = exig[k];
    const pico = Math.max(0, ...Object.keys(e.porDia).map(iso => e.porDia[iso]));
    for (let i = 0; i < pico; i++) {
      const quais = Object.keys(e.porDia).filter(iso => e.porDia[iso] > i);
      out.push({ rotulo: e.rotulo, sigla: e.sigla, faixa: e.faixa,
                 n: i + 1, dias: new Set(quais) });
    }
  });
  return out;
}

// --- quem entra na folha, agrupado por setor e cargo --------------
function blocosDoMural(dias) {
  const ult = dias && dias.length ? dias[dias.length - 1] : null;
  const pessoas = equipeDaJanela().map(p => pessoaNosDias(p, ult))
    .filter(naEscala);
  return setoresDaUnidade()
    .filter(st => !MURAL.setorId || st.id === MURAL.setorId)
    .map(st => {
      const cargos = cargosDaUnidade().filter(c => c.setor_id === st.id);
      const linhas = [];
      let diarias = 0;
      cargos.forEach(c => {
        const gente = pessoas.filter(p => p.cargo_id === c.id)
          .sort((a, b) => (a.nome || '').localeCompare(b.nome || '', 'pt-BR'));
        // cargo sem ninguem cadastrado tambem sai, se tiver vaga aberta
        const vagas = dias ? vagasDoCargo(c.id, dias) : [];
        // quem vem de outra unidade cobrir este cargo nesses dias
        const visitas = dias ? visitasDoCargo(c.id, dias) : [];
        if (!gente.length && !vagas.length && !visitas.length) return;
        const n = vagas.reduce((a, v) => a + v.dias.size, 0);
        diarias += n;
        linhas.push({ cargo: c.nome, diarias: n });
        gente.forEach(p => linhas.push({ pessoa: p }));
        visitas.forEach(v => linhas.push({ visita: v }));
        vagas.forEach(v => linhas.push({ vaga: v }));
      });
      return { st, linhas, diarias };
    })
    .filter(b => b.linhas.length);
}

function cabecalhoFolha(uni, setor, periodo) {
  return `<div class="folha-topo">
    <div>
      <div class="folha-setor">${esc(setor)}</div>
      <div class="folha-uni">${esc(uni)}</div>
    </div>
    <div class="folha-periodo">${esc(periodo)}</div>
  </div>`;
}

// O nome do setor mora dentro do <thead>: o navegador repete o thead no
// alto de cada pagina, entao o setor que nao cabe numa folha so continua
// na seguinte com o nome e os dias em cima.
function topoNaTabela(uni, setor, periodo, ncols) {
  return `<tr class="ltopo"><th colspan="${ncols}">${cabecalhoFolha(uni, setor, periodo)}</th></tr>`;
}

// Cada cargo vira blocos que o papel nao parte: o nome do cargo com as
// 3 primeiras pessoas, e as 3 ultimas. Assim nunca sobram 1 ou 2 pessoas
// do cargo sozinhas numa folha e o resto na outra; cargo de ate 6
// pessoas vai inteiro. linhas: [{ cargo: bool, html }]
function corpoPorCargo(linhas) {
  const grupos = [];
  linhas.filter(l => l.html).forEach(l => {
    if (l.cargo || !grupos.length) grupos.push([]);
    grupos[grupos.length - 1].push(l.html);
  });
  const tb = (rs, junto) => rs.length
    ? `<tbody${junto ? ' class="junto"' : ''}>${rs.join('')}</tbody>` : '';
  return grupos.map(g => {
    const temCab = g.length && g[0].indexOf('class="lc') >= 0;
    const ini = temCab ? 4 : 3;              // cabecalho + 3 pessoas
    if (g.length <= ini + 3) return tb(g, true);
    return tb(g.slice(0, ini), true) + tb(g.slice(ini, g.length - 3), false)
      + tb(g.slice(g.length - 3), true);
  }).join('');
}

function legendaFolha(codigos) {
  const ts = [...new Set(codigos)].map(c => turnoDe(c)).filter(Boolean)
    .sort((a, b) => (a.ordem || 0) - (b.ordem || 0));
  if (!ts.length) return '';
  return `<div class="folha-legenda">${ts.map(t =>
    `<span><b>${esc(t.codigo)}</b> ${esc(t.nome)}${
      t.trabalha ? ' &middot; ' + esc(horarioDoTurno(t)) : ''}</span>`).join('')}</div>`;
}

// ===================================================================
// folha da semana: 7 colunas, com o horario escrito por extenso
// ===================================================================
function folhasSemana(uni) {
  const dias = [];
  for (let k = 0; k < 7; k++) dias.push(Regras.maisDias(MURAL.domingo, k));
  const fer = {};
  FERIADOS.filter(f => f.unidade_id === unidadeAtual)
    .forEach(f => { fer[f.data] = f; });

  const blocos = blocosDoMural(dias);
  if (!blocos.length) return '<div class="folha"><p>Nenhum setor com gente cadastrada.</p></div>';

  return blocos.map(({ st, linhas }) => {
    const usados = [];
    const thead = dias.map(iso => {
      const f = fer[iso];
      return `<th class="d ${Regras.diaSemana(iso) === 0 ? 'dom' : ''} ${f ? 'fer' : ''}">
        <div class="ds">${DIAS[Regras.diaSemana(iso)]}</div>
        <div class="nd">${iso.slice(8)}/${iso.slice(5, 7)}</div>
        ${f ? `<div class="fn">${esc(f.nome || 'feriado')}</div>` : ''}</th>`;
    }).join('');

    const corpo = corpoPorCargo(linhas.map(l => ({ cargo: !!l.cargo, html: (() => {
      if (l.cargo) return `<tr class="lc"><td colspan="8">${esc(l.cargo)}${
        l.diarias ? ` &middot; ${l.diarias} diaria${l.diarias > 1 ? 's' : ''} na semana` : ''}</td></tr>`;
      if (l.visita) {
        const v = l.visita;
        return `<tr><th class="n">${esc(nomeExibido(v.pessoa.nome))}<span class="sub2">de ${esc(v.casa)}</span></th>
          ${dias.map(iso => {
            const cod = v.porDia[iso];
            const t = cod ? turnoDe(cod) : null;
            if (!cod) return '<td class="c vazio">&middot;</td>';
            usados.push(cod);
            return `<td class="c cobrindo"><span class="sigla">${esc(cod)}</span>
              <span class="h">${esc(faixaDoTurno(t, iso))}</span>
              <span class="h cob">vem de ${esc(v.casa)}</span></td>`;
          }).join('')}</tr>`;
      }
      if (l.vaga) {
        const v = l.vaga;
        return `<tr class="ldl"><th class="n">Diaria ${v.n}<span class="sub2">${esc(v.rotulo)}</span></th>
          ${dias.map(iso => v.dias.has(iso)
            ? `<td class="c diaria"><span class="sigla">${esc(v.sigla)}</span>
               <span class="h">${esc(v.faixa)}</span></td>`
            : '<td class="c vazio">&middot;</td>').join('')}</tr>`;
      }
      const p = l.pessoa;
      const cels = dias.map(iso => {
        const cod = codigoDoDia(p.id, iso);
        if (cod) usados.push(cod);
        const t = cod ? turnoDe(cod) : null;
        if (!cod) return `<td class="c vazio">&middot;</td>`;
        if (!t || !t.trabalha) {
          return `<td class="c folga"><span class="sigla">${esc(cod)}</span>
            <span class="h">${esc(t ? t.nome : '')}</span></td>`;
        }
        const iv = intervaloDoTurno(t);
        const cob = coberturaDoDia(p.id, iso);
        return `<td class="c ${cob ? 'cobrindo' : ''}"><span class="sigla">${esc(cod)}</span>
          <span class="h">${esc(faixaDoTurno(t, iso))}</span>
          ${iv ? `<span class="h i">${esc(iv)}</span>` : ''}
          ${cob ? `<span class="h cob">${esc(cob)}</span>` : ''}</td>`;
      }).join('');
      return `<tr><th class="n">${esc(nomeExibido(p.nome))}</th>${cels}</tr>`;
    })() })));

    return `<section class="folha fsem">
      <table class="tsem"><thead>
        ${topoNaTabela(uni, st.nome, `Semana de ${dataBR(dias[0])} a ${dataBR(dias[6])}`, 8)}
        <tr><th class="n">Nome</th>${thead}</tr></thead>
        ${corpo}</table>
      ${legendaFolha(usados)}
    </section>`;
  }).join('');
}

// ===================================================================
// folha do mes: so a letra do turno. Mes com mais de 16 dias sai em
// duas folhas, senao nao cabe no A4 deitado.
// ===================================================================
function folhasMes(uni) {
  const todos = diasDoMes();
  const metades = todos.length > 16
    ? [todos.slice(0, Math.ceil(todos.length / 2)), todos.slice(Math.ceil(todos.length / 2))]
    : [todos];
  const fer = {};
  FERIADOS.filter(f => f.unidade_id === unidadeAtual)
    .forEach(f => { fer[f.data] = f; });

  const blocos = blocosDoMural(todos);
  if (!blocos.length) return '<div class="folha"><p>Nenhum setor com gente cadastrada.</p></div>';

  const folhas = [];
  blocos.forEach(({ st, linhas }) => {
    metades.forEach((dias, k) => {
      const usados = [];
      const thead = dias.map(iso => {
        const f = fer[iso];
        return `<th class="d ${Regras.diaSemana(iso) === 0 ? 'dom' : ''} ${f ? 'fer' : ''}">
          <div class="ds">${DIAS[Regras.diaSemana(iso)]}</div>
          <div class="nd">${iso.slice(8)}</div></th>`;
      }).join('');

      const corpo = corpoPorCargo(linhas.map(l => ({ cargo: !!l.cargo, html: (() => {
        if (l.cargo) return `<tr class="lc"><td colspan="${dias.length + 1}">${esc(l.cargo)}${
          l.diarias ? ` &middot; ${l.diarias} diaria${l.diarias > 1 ? 's' : ''} no periodo` : ''}</td></tr>`;
        if (l.visita) {
          const v = l.visita;
          if (!dias.some(iso => v.porDia[iso])) return '';
          return `<tr><th class="n">${esc(nomeExibido(v.pessoa.nome))}<span class="sub2">de ${esc(v.casa)}</span></th>
            ${dias.map(iso => {
              const cod = v.porDia[iso];
              if (cod) usados.push(cod);
              return `<td class="c ${cod ? 'cobrindo' : 'vazio'} ${Regras.diaSemana(iso) === 0 ? 'dom' : ''}">${
                cod ? `<span class="sigla">${esc(cod)}</span>` : '&middot;'}</td>`;
            }).join('')}</tr>`;
        }
        if (l.vaga) {
          const v = l.vaga;
          // vaga que nao cai nesta metade do periodo nao ocupa linha
          if (!dias.some(iso => v.dias.has(iso))) return '';
          return `<tr class="ldl"><th class="n">Diaria ${v.n}<span class="sub2">${
            esc(v.rotulo)} &middot; ${esc(v.sigla)}</span></th>
            ${dias.map(iso => `<td class="c ${v.dias.has(iso) ? 'diaria' : 'vazio'} ${
              Regras.diaSemana(iso) === 0 ? 'dom' : ''}">${
              v.dias.has(iso) ? `<span class="sigla">${esc(v.sigla)}</span>` : '&middot;'}</td>`).join('')}
          </tr>`;
        }
        const p = l.pessoa;
        const cels = dias.map(iso => {
          const cod = codigoDoDia(p.id, iso);
          if (cod) usados.push(cod);
          const t = cod ? turnoDe(cod) : null;
          const cls = !cod ? 'vazio' : (t && t.trabalha ? '' : 'folga');
          return `<td class="c ${cls} ${Regras.diaSemana(iso) === 0 ? 'dom' : ''}">${
            cod ? `<span class="sigla">${esc(cod)}</span>` : '&middot;'}</td>`;
        }).join('');
        return `<tr><th class="n">${esc(nomeExibido(p.nome))}</th>${cels}</tr>`;
      })() })));

      const titulo = metades.length > 1
        ? `${dataBR(dias[0])} a ${dataBR(dias[dias.length - 1])}`
        : rotuloPeriodoCurto();
      folhas.push(`<section class="folha">
        <table class="tmes"><thead>
          ${topoNaTabela(uni, st.nome, titulo, dias.length + 1)}
          <tr><th class="n">Nome</th>${thead}</tr></thead>
          ${corpo}</table>
        ${k === metades.length - 1 ? legendaFolha(usados) : ''}
      </section>`);
    });
  });
  return folhas.join('');
}

// ===================================================================
// CONFERENCIA DO PERIODO (22/12/2026)
// -------------------------------------------------------------------
// O periodo inteiro numa folha so, uma linha por pessoa, para conferir
// folgas e domingos de olho. Cada semana tem uma cor (o fundo da
// semana e a folga, mais forte, na mesma cor), o domingo abre a semana
// com a coluna escura e o domingo de folga sai em preto. Feriado vem em
// vermelho. No fim da linha: quantas folgas em cada semana e quantos
// domingos de folga sobre os domingos em que ela estava na casa (o de
// ferias ou afastamento nao conta). So o quadro da casa: diaria e quem vem
// de outra unidade nao tem folga para conferir aqui.
// ===================================================================
// o que conta como folga na conferencia: dia sem trabalho que nao e
// ferias, afastamento, atestado nem falta
const NAO_E_FOLGA = new Set(['FE', 'AF', 'AT', 'FT', 'SC']);
const CORES_SEMANA = 4;       // s1..s4 no CSS, e repete

function folhasConferencia(uni) {
  const todos = diasDoMes();
  if (!todos.length) return '<div class="folha"><p>Nenhum periodo aberto.</p></div>';
  const fer = {};
  FERIADOS.filter(f => f.unidade_id === unidadeAtual).forEach(f => { fer[f.data] = f; });

  // as semanas do periodo, cada uma com seu numero de cor
  const semanas = [];
  todos.forEach(iso => {
    const dom = domingoDe(iso);
    if (!semanas.length || semanas[semanas.length - 1].dom !== dom) {
      semanas.push({ dom, dias: [], cor: (semanas.length % CORES_SEMANA) + 1 });
    }
    semanas[semanas.length - 1].dias.push(iso);
  });
  const corDoDia = {};
  semanas.forEach(s => s.dias.forEach(iso => { corDoDia[iso] = s.cor; }));
  const ncols = todos.length + 3;

  const ehFolga = (cod) => {
    const t = cod ? turnoDe(cod) : null;
    return !!t && !t.trabalha && !NAO_E_FOLGA.has(cod);
  };
  const classeDia = (iso, k) => [
    'c', 's' + corDoDia[iso],
    Regras.diaSemana(iso) === 0 ? 'dom' : '',
    k === 0 || Regras.diaSemana(iso) === 0 ? 'abre' : '',
    fer[iso] ? 'fer' : ''].filter(Boolean).join(' ');

  const cabSemanas = semanas.map(s => `<th class="sem s${s.cor}" colspan="${s.dias.length}">
      Semana ${semanas.indexOf(s) + 1} &middot; ${s.dias[0].slice(8)} a ${dataBR(s.dias[s.dias.length - 1]).slice(0, 5)}</th>`).join('');
  const cabDias = todos.map((iso, k) => {
    const f = fer[iso];
    return `<th class="d ${classeDia(iso, k)}" ${f ? `title="${esc(f.nome || 'feriado')}"` : ''}>
      <div class="ds">${DIAS[Regras.diaSemana(iso)]}</div>
      <div class="nd">${iso.slice(8)}</div></th>`;
  }).join('');

  const blocos = blocosDoMural(todos);
  const folhas = blocos.map(({ st, linhas }) => {
    const usados = [];
    const html = [];
    let cab = null;
    linhas.forEach(l => {
      if (l.cargo) { cab = l.cargo; return; }
      if (!l.pessoa) return;               // diaria e visita ficam de fora
      if (cab !== null) {
        html.push({ cargo: true, html: `<tr class="lc"><td colspan="${ncols}">${esc(cab)}</td></tr>` });
        cab = null;
      }
      const p = l.pessoa;
      // conta so o que a pessoa podia folgar: semana toda de ferias ou
      // afastamento sai "-", e o domingo de ferias nao entra no "de N"
      const folgasSem = semanas.map(() => 0);
      const contaSem = semanas.map(() => 0);
      let domFolga = 0, domConta = 0;
      const cels = todos.map((iso, k) => {
        const cod = codigoDoDia(p.id, iso);
        if (cod) usados.push(cod);
        const t = cod ? turnoDe(cod) : null;
        const folga = ehFolga(cod);
        const sem = semanas.findIndex(s => s.dias.includes(iso));
        const conta = !!cod && !NAO_E_FOLGA.has(cod);
        if (conta) contaSem[sem]++;
        if (conta && Regras.diaSemana(iso) === 0) domConta++;
        if (folga) {
          folgasSem[sem]++;
          if (Regras.diaSemana(iso) === 0) domFolga++;
        }
        const tipo = !cod ? 'vazio' : folga ? 'folga' : (t && t.trabalha ? 'trab' : 'fora');
        return `<td class="${classeDia(iso, k)} ${tipo}">${cod ? esc(cod) : '&middot;'}</td>`;
      }).join('');
      const resumo = semanas.map((s, i) =>
        `<span class="fs s${s.cor}">${contaSem[i] ? folgasSem[i] : '-'}</span>`).join('');
      html.push({ cargo: false, html: `<tr><th class="n">${esc(nomeExibido(p.nome))}</th>${cels}
        <td class="rs">${resumo}</td>
        <td class="rd ${domFolga || !domConta ? '' : 'zero'}">${
          domConta ? domFolga + ' de ' + domConta : '-'}</td></tr>` });
    });
    if (!html.length) return '';
    return `<section class="folha fconf">
      <table class="tconf">
        <colgroup><col class="cn">${todos.map(() => '<col>').join('')}<col class="crs"><col class="crd"></colgroup>
        <thead>
        ${topoNaTabela(uni, st.nome, 'Conferencia de ' + rotuloPeriodoCurto(), ncols)}
        <tr class="lsem"><th class="n" rowspan="2">Nome</th>${cabSemanas}
          <th class="rs" rowspan="2">Folgas por semana</th>
          <th class="rd" rowspan="2">Domingos de folga</th></tr>
        <tr>${cabDias}</tr></thead>
        ${corpoPorCargo(html)}</table>
      <div class="folha-legenda conf-legenda">
        <span><i class="amostra s1"></i><i class="amostra s2"></i><i class="amostra s3"></i><i class="amostra s4"></i> cada semana tem uma cor</span>
        <span><i class="amostra s1 forte"></i> folga (mais forte, na cor da semana)</span>
        <span><i class="amostra preto"></i> domingo de folga</span>
        <span><i class="amostra feriado"></i> feriado</span>
        <span>Ferias, afastamento, atestado e falta nao contam como folga.</span>
      </div>
      ${legendaFolha(usados)}
    </section>`;
  }).filter(Boolean);
  return folhas.length ? folhas.join('')
    : '<div class="folha"><p>Nenhum setor com gente cadastrada.</p></div>';
}

// ===================================================================
// folha por pessoa: o que vai pelo WhatsApp
// ===================================================================
// ===================================================================
// RESUMO DE DIARIAS - quantas chamar, por setor, dia e turno
// ===================================================================
function tabelaDeDiarias(dias, titulo) {
  const setores = setoresDaUnidade()
    .filter(st => !MURAL.setorId || st.id === MURAL.setorId)
    .map(st => ({ st, linhas: diariasDoSetor(st.id, dias) }))
    .filter(b => b.linhas.length);

  const totalDia = {};
  let total = 0, totalR = 0, semValor = 0;
  const valorDe = (x) => valorDiariaDe(cargoDe(x.cargo_id));
  setores.forEach(b => b.linhas.forEach(x => {
    const v = valorDe(x);
    if (v === null) semValor += x.total; else totalR += v * x.total;
    dias.forEach(iso => {
      const n = x.porDia[iso] || 0;
      if (n) { totalDia[iso] = (totalDia[iso] || 0) + n; total += n; }
    });
  }));

  if (!total) {
    return `<h3 class="res-tit">${esc(titulo)}</h3>
      <p class="res-nada">Nenhuma diaria neste periodo: o quadro fecha a cobertura toda.</p>`;
  }

  const cab = dias.map(iso => `<th class="d ${Regras.diaSemana(iso) === 0 ? 'dom' : ''}">
    <div class="ds">${DIAS[Regras.diaSemana(iso)]}</div>
    <div class="nd">${iso.slice(8)}${dias.length <= 7 ? '/' + iso.slice(5, 7) : ''}</div></th>`).join('');

  const corpo = setores.map(({ st, linhas }) => {
    const soma = linhas.reduce((a, x) => a + x.total, 0);
    return `<tr class="lc"><td colspan="${dias.length + 3}">${esc(st.nome)} &middot; ${soma}</td></tr>`
      + linhas.map(x => `<tr>
        <th class="n">${esc(x.cargo)}<span class="sub2">${esc(x.rotulo)} &middot;
          ${esc(x.sigla)} ${esc(x.faixa)}</span></th>
        ${dias.map(iso => {
          const n = x.porDia[iso] || 0;
          return `<td class="c ${n ? 'diaria' : 'vazio'}">${n || '&middot;'}</td>`;
        }).join('')}
        <td class="c tot">${x.total}</td>
        <td class="c tot">${valorDe(x) === null ? '<span class="sub2">sem valor</span>' : esc(reais(valorDe(x) * x.total))}</td>
      </tr>`).join('');
  }).join('');

  return `<h3 class="res-tit">${esc(titulo)} &middot; ${total} diaria${total > 1 ? 's' : ''}</h3>
    <table class="tres"><thead><tr><th class="n">Cargo / exigencia</th>${cab}<th class="d">Total</th><th class="d">Valor</th></tr></thead>
      <tbody>${corpo}
        <tr class="lt"><th class="n">Total do dia</th>
          ${dias.map(iso => `<td class="c">${totalDia[iso] || '&middot;'}</td>`).join('')}
          <td class="c tot">${total}</td>
          <td class="c tot">${esc(reais(totalR))}</td></tr>
      </tbody></table>
    ${semValor ? `<p class="res-nota">${semValor} diaria${semValor > 1 ? 's' : ''} de cargo sem valor cadastrado
      ficaram fora do valor. Cadastre em Cargos &rsaquo; Valor da diaria.</p>` : ''}`;
}

function folhasDiarias(uni) {
  const semana = [];
  for (let k = 0; k < 7; k++) semana.push(Regras.maisDias(MURAL.domingo, k));
  const mes = diasDoMes();
  const alvo = MURAL.setorId
    ? (setoresDaUnidade().find(s => s.id === MURAL.setorId) || {}).nome || ''
    : 'Todos os setores';

  return `<section class="folha">
    ${cabecalhoFolha(uni, 'Diarias a chamar', rotuloPeriodoCurto())}
    <p class="res-nota">${esc(alvo)}. Cada diaria e um turno da cobertura minima que
      o quadro nao fechou. Contratando alguem para aquele turno, a diaria some sozinha.</p>
    ${tabelaDeDiarias(semana, `Semana de ${dataBR(semana[0])} a ${dataBR(semana[6])}`)}
  </section>
  <section class="folha">
    ${cabecalhoFolha(uni, 'Diarias a chamar', rotuloPeriodoCurto())}
    ${tabelaDeDiarias(mes, 'Periodo inteiro')}
  </section>`;
}

// ===================================================================
// QUEM TRABALHA - a tela "Quem trabalha" no papel, com as diarias e o
// valor de cada uma (17/12/2026, a partir do modelo do Francisco).
// Uma coluna por dia; em cada cargo, os nomes por turno com a hora de
// entrada e de saida, e a diaria no turno em que ela falta. No fim, as
// diarias e o valor de cada dia e o total da semana.
// ===================================================================
function folhasQuem(uni) {
  const d = gradeDiag;
  if (!d) return '<div class="folha"><p>A escala ainda esta carregando.</p></div>';
  const dias = [];
  for (let k = 0; k < 7; k++) dias.push(Regras.maisDias(MURAL.domingo, k));
  const fora = (iso) => iso < primeiroDia() || iso > ultimoDia();
  const fer = {};
  FERIADOS.filter(f => f.unidade_id === unidadeAtual).forEach(f => { fer[f.data] = f; });

  const nDia = {}, rDia = {};
  dias.forEach(iso => { nDia[iso] = 0; rDia[iso] = 0; });
  const semValor = new Set();

  const ordemCargo = (a, b) => ((a.ordem ?? 99) - (b.ordem ?? 99))
    || (a.nome || '').localeCompare(b.nome || '', 'pt-BR');

  const setores = setoresDaUnidade()
    .filter(st => !MURAL.setorId || st.id === MURAL.setorId)
    .map(st => {
      const gente = gentedoSetor(st, dias);
      const cargos = cargosDaUnidade().filter(c => c.setor_id === st.id).sort(ordemCargo);
      const blocos = cargos.map(c => {
        const minha = gente.filter(p => p.cargo_id === c.id);
        const pedido = (COBERTURA || []).some(x => x.cargo_id === c.id && x.minimo > 0);
        if (!minha.length && !pedido) return '';
        const valor = valorDiariaDe(c);
        let nCargo = 0, alguem = false;
        const cels = dias.map(iso => {
          if (fora(iso)) return '<td class="qd fora"></td>';
          const r = turnosDoCargoNoDia(d, c, iso);
          const corpo = r.codigos.map(cod => {
            const t = turnoDe(cod);
            const gs = r.grupos[cod] || [];
            const nd = r.faltaDoCod[cod] || 0;
            if (gs.length) alguem = true;
            const nomes = gs.map(({ p, tag }) => `<div class="qn">${esc(nomeExibido(p.nome))}${
              tag ? ` <small>${esc(tag)}</small>` : ''}</div>`).join('');
            const vagas = Array.from({ length: nd }, () =>
              `<div class="qdi">Diaria${valor !== null ? ` <b>${esc(reais(valor))}</b>` : ''}</div>`).join('');
            return `<div class="qt"><div class="qh">${esc(t ? t.nome : cod)}${
              t ? ` <span>${esc(entradaNoDia(t, iso))}-${esc(saidaNoDia(t, iso))}</span>` : ''}</div>${nomes}${vagas}</div>`;
          }).join('');
          const soltas = r.faltaSolta.map(x => Array.from({ length: x.n }, () =>
            `<div class="qdi">Diaria &middot; ${esc(x.rotulo)}${valor !== null ? ` <b>${esc(reais(valor))}</b>` : ''}</div>`).join('')).join('');
          const n = Object.keys(r.faltaDoCod).reduce((a, k) => a + r.faltaDoCod[k], 0)
            + r.faltaSolta.reduce((a, x) => a + x.n, 0);
          nCargo += n; nDia[iso] += n;
          if (n) { if (valor === null) semValor.add(c.nome); else rDia[iso] += n * valor; }
          return `<td class="qd">${corpo + soltas || '<div class="qvz">&ndash;</div>'}</td>`;
        }).join('');
        if (!alguem && !nCargo) return '';
        const tag = nCargo
          ? `<span class="qct">${nCargo} diaria${nCargo > 1 ? 's' : ''}${
              valor !== null ? ' &middot; ' + esc(reais(nCargo * valor)) : ' &middot; sem valor'}</span>` : '';
        return `<tbody class="qcargo">
          <tr class="qc"><td colspan="7">${esc(c.nome)}${tag}</td></tr>
          <tr>${cels}</tr></tbody>`;
      }).filter(Boolean);
      if (!blocos.length) return '';
      // o nome do setor vai junto do primeiro cargo, para nao ficar sozinho no pe da folha
      blocos[0] = blocos[0].replace('<tbody class="qcargo">',
        `<tbody class="qcargo"><tr class="qs"><td colspan="7">${esc(st.nome)}</td></tr>`);
      return blocos.join('');
    }).join('');

  const totN = dias.reduce((a, iso) => a + nDia[iso], 0);
  const totR = dias.reduce((a, iso) => a + rDia[iso], 0);
  const cab = dias.map(iso => {
    const f = fer[iso];
    return `<th class="${Regras.diaSemana(iso) === 0 ? 'dom' : ''} ${f ? 'fer' : ''} ${fora(iso) ? 'fora' : ''}">
      <span class="nd">${iso.slice(8)}/${iso.slice(5, 7)}</span> <span class="ds">${DIAS[Regras.diaSemana(iso)]}</span>
      ${f ? `<div class="fn">${esc(f.nome || 'feriado')}</div>` : ''}</th>`;
  }).join('');
  const alvo = MURAL.setorId
    ? (setoresDaUnidade().find(x => x.id === MURAL.setorId) || {}).nome || '' : 'Quem trabalha';

  return `<section class="folha fquem">
    <table class="tquem"><thead>
      ${topoNaTabela(uni, alvo, `Semana de ${dataBR(dias[0])} a ${dataBR(dias[6])}`, 7)}
      <tr class="qdias">${cab}</tr></thead>
      ${setores || '<tbody><tr><td colspan="7">Ninguem escalado nesta semana.</td></tr></tbody>'}
      <tbody class="qfim">
        <tr class="qtot"><td colspan="7">Diarias da semana</td></tr>
        <tr class="qnum">${dias.map(iso => `<td>${fora(iso) ? '' : `<b>${nDia[iso]}</b> diaria${nDia[iso] === 1 ? '' : 's'}`}</td>`).join('')}</tr>
        <tr class="qval">${dias.map(iso => `<td>${fora(iso) || !nDia[iso] ? '' : esc(reais(rDia[iso]))}</td>`).join('')}</tr>
      </tbody>
    </table>
    <div class="qresumo">
      <span>Total da semana: <b>${totN} diaria${totN === 1 ? '' : 's'}</b></span>
      <span class="qgrande">${esc(reais(totR))}</span>
    </div>
    ${semValor.size ? `<p class="qobs">Sem valor cadastrado (fora do total): ${esc([...semValor].join(', '))}.
      Cadastre em Cargos &rsaquo; Valor da diaria.</p>` : ''}
  </section>`;
}

function soDigitos(t) { return String(t || '').replace(/\D+/g, ''); }

// o numero do WhatsApp: 55 + DDD + numero. Sem telefone na ficha, o
// link abre o WhatsApp sem destinatario e a pessoa escolhe na agenda.
function zapDe(p) {
  const n = soDigitos(p.telefone);
  if (!n) return '';
  return n.startsWith('55') ? n : '55' + n;
}

function textoDaSemana(p, dom) {
  const uni = (UNIDADES.find(u => u.id === unidadeAtual) || {}).nome || '';
  const linhas = [`*Escala - ${uni}*`,
                  `*${nomeExibido(p.nome)}*`,
                  `Semana de ${dataBR(dom)} a ${dataBR(Regras.maisDias(dom, 6))}`, ''];
  for (let k = 0; k < 7; k++) {
    const iso = Regras.maisDias(dom, k);
    const cod = codigoDoDia(p.id, iso);
    const t = cod ? turnoDe(cod) : null;
    const dia = `${DIAS[Regras.diaSemana(iso)]} ${iso.slice(8)}/${iso.slice(5, 7)}`;
    if (!cod) linhas.push(`${dia} - (sem escala)`);
    else if (!t || !t.trabalha) linhas.push(`${dia} - ${(t ? t.nome : cod).toUpperCase()}`);
    else linhas.push(`${dia} - ${horarioDoTurno(t)}`);
  }
  return linhas.join('\n');
}

function abrirZap(pid) {
  const p = equipeDaJanela().find(x => x.id === pid);
  if (!p) return;
  const num = zapDe(p);
  const url = 'https://wa.me/' + num + '?text=' + encodeURIComponent(textoDaSemana(p, MURAL.domingo));
  window.open(url, '_blank', 'noopener');
}

function folhasPessoa() {
  const dom = MURAL.domingo;
  const blocos = blocosDoMural();
  if (!blocos.length) return '<div class="folha"><p>Nenhum setor com gente cadastrada.</p></div>';
  return blocos.map(({ st, linhas }) => `<section class="folha sem-imprimir">
    <div class="folha-topo"><div><div class="folha-setor">${esc(st.nome)}</div>
      <div class="folha-uni">Semana de ${dataBR(dom)} a ${dataBR(Regras.maisDias(dom, 6))}</div></div></div>
    <div class="zap-lista">${linhas.filter(l => l.pessoa).map(({ pessoa: p }) => `
      <div class="zap-item">
        <div>
          <div class="zap-nome">${esc(nomeExibido(p.nome))}</div>
          <div class="zap-tel">${esc(p.telefone || 'sem telefone na ficha')}</div>
        </div>
        <pre class="zap-txt">${esc(textoDaSemana(p, dom))}</pre>
        <button class="btn-sec" onclick="abrirZap('${esc(p.id)}')">WhatsApp</button>
      </div>`).join('')}</div>
  </section>`).join('');
}

// ===================================================================
// planilha do mes
// ===================================================================
function linhasDaPlanilha() {
  const dias = diasDoMes();
  const cab = ['Setor', 'Cargo', 'Nome', 'Escala', 'Grupo de dias',
    ...dias.map(iso => `${iso.slice(8)} ${DIAS[Regras.diaSemana(iso)]}`), 'Dias de trabalho'];
  const linhas = [cab];
  blocosDoMural().forEach(({ st, linhas: ls }) => {
    let cargo = '';
    ls.forEach(l => {
      if (l.cargo) { cargo = l.cargo; return; }
      if (!l.pessoa) return;              // vaga de diarista nao entra na planilha
      const p = l.pessoa;
      const cods = dias.map(iso => codigoDoDia(p.id, iso) || '');
      const trab = cods.filter(c => { const t = turnoDe(c); return t && t.trabalha; }).length;
      linhas.push([st.nome, cargo, nomeExibido(p.nome), p.tipo_escala || '',
        p.grupo_dias || '', ...cods, trab]);
    });
  });
  return linhas;
}

function nomeDoArquivo(ext) {
  const uni = ((UNIDADES.find(u => u.id === unidadeAtual) || {}).nome || 'escala')
    .normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '-');
  return `escala-${uni}-${primeiroDia()}-a-${ultimoDia()}.${ext}`;
}

function baixarArquivo(nome, conteudo, tipo) {
  const url = URL.createObjectURL(new Blob([conteudo], { type: tipo }));
  const a = document.createElement('a');
  a.href = url; a.download = nome;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function baixarCsv() {
  // ; como separador e BOM no comeco: e assim que o Excel em portugues abre certo
  const corpo = linhasDaPlanilha()
    .map(l => l.map(c => `"${String(c ?? '').replace(/"/g, '""')}"`).join(';'))
    .join('\r\n');
  baixarArquivo(nomeDoArquivo('csv'), '﻿' + corpo, 'text/csv;charset=utf-8');
  toast('CSV baixado.', 'ok');
}

function baixarXlsx() {
  if (typeof XLSX === 'undefined') {
    toast('A biblioteca da planilha nao carregou. Use o CSV.', 'erro'); return;
  }
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(linhasDaPlanilha());
  ws['!freeze'] = { xSplit: 3, ySplit: 1 };
  XLSX.utils.book_append_sheet(wb, ws, 'Escala');

  const leg = [['Codigo', 'Turno', 'Entrada', 'Saida', 'Intervalo (min)', 'Trabalha?']];
  TURNOS.filter(t => t.unidade_id === unidadeAtual)
    .forEach(t => leg.push([t.codigo, t.nome, hhmm(t.hora_inicio), hhmm(t.hora_fim),
      t.intervalo_min || '', t.trabalha ? 'sim' : 'nao']));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(leg), 'Legenda');

  XLSX.writeFile(wb, nomeDoArquivo('xlsx'));
  toast('Planilha baixada.', 'ok');
}

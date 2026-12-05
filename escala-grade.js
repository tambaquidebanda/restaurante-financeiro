/* ===================================================================
   GRADE DO MES - Tambaqui de Banda

   Linhas = pessoas (agrupadas por setor e cargo), colunas = dias.
   Toda alteracao salva na hora em escala_dias e roda o validador de
   escala-regras.js, o mesmo que o gerador vai usar.

   Depende do escala.js: sb, esc, toast, modal, fecharModal, pintar,
   unidadeAtual, EQUIPE, CARGOS, SETORES, TURNOS, COBERTURA, FERIADOS,
   cargoDe, setorDe, turnoDe, ehAdmin, garantirSessao, dataBR, DIAS.
   =================================================================== */

let gradeAno = null, gradeMes = null;     // mes aberto
let gradeVersao = null;                   // linha de escala_versoes
let GRADE = {};                           // 'pessoaId|AAAA-MM-DD' -> codigo
let PREFIXO = {};                         // dias do mes anterior, so leitura
let gradeDiag = null;                     // resultado do validador
let pincel = null;                        // codigo que o clique pinta
let gradeCarregando = false;
let gradeErro = null;
let painel = 'problemas';                 // problemas | diarias

const CORES_AUSENCIA = {
  F: '#9aa5a1', FE: '#5b8def', AT: '#b45309', FT: '#b42318', FC: '#7a5bb5', BH: '#0e8a86',
};

// -------------------------------------------------------------------
// mes aberto
// -------------------------------------------------------------------
function mesPadrao() {
  // A escala nova comeca no domingo 13/12/2026. Antes disso, abre
  // dezembro; depois, o mes corrente.
  const h = new Date();
  return { ano: h.getFullYear(), mes: h.getMonth() + 1 };
}

function primeiroDia() { return `${gradeAno}-${String(gradeMes).padStart(2, '0')}-01`; }
function ultimoDia() {
  const u = new Date(Date.UTC(gradeAno, gradeMes, 0)).getUTCDate();
  return `${gradeAno}-${String(gradeMes).padStart(2, '0')}-${String(u).padStart(2, '0')}`;
}
function diasDoMes() { return Regras.listaDeDatas(primeiroDia(), ultimoDia()); }

const MES_NOME = ['', 'janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho',
                  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

// -------------------------------------------------------------------
// carga
// -------------------------------------------------------------------
async function carregarGrade(ano, mes) {
  if (ano) { gradeAno = ano; gradeMes = mes; }
  if (!gradeAno) { const p = mesPadrao(); gradeAno = p.ano; gradeMes = p.mes; }

  gradeCarregando = true; gradeErro = null; pintar();
  try {
    const { data: vs, error: e1 } = await sb.from('escala_versoes').select('*')
      .eq('unidade_id', unidadeAtual).eq('ano', gradeAno).eq('mes', gradeMes)
      .neq('status', 'arquivada').limit(1);
    if (e1) throw e1;
    gradeVersao = (vs && vs[0]) || null;

    GRADE = {};
    if (gradeVersao) {
      const { data: ds, error: e2 } = await sb.from('escala_dias')
        .select('funcionario_id,data,codigo').eq('versao_id', gradeVersao.id);
      if (e2) throw e2;
      (ds || []).forEach(d => { GRADE[d.funcionario_id + '|' + d.data] = d.codigo; });
    }

    // Os 7 dias antes do mes, para as regras 4, 6 e 7 valerem na virada.
    PREFIXO = {};
    const antes = Regras.maisDias(primeiroDia(), -7);
    const ant = new Date(Date.UTC(gradeAno, gradeMes - 1, 0));
    const { data: vsA } = await sb.from('escala_versoes').select('id')
      .eq('unidade_id', unidadeAtual).eq('ano', ant.getUTCFullYear())
      .eq('mes', ant.getUTCMonth() + 1).neq('status', 'arquivada').limit(1);
    if (vsA && vsA[0]) {
      const { data: ds } = await sb.from('escala_dias')
        .select('funcionario_id,data,codigo').eq('versao_id', vsA[0].id)
        .gte('data', antes).lt('data', primeiroDia());
      (ds || []).forEach(d => { PREFIXO[d.funcionario_id + '|' + d.data] = d.codigo; });
    }
  } catch (e) {
    gradeErro = e.message || String(e);
  }
  gradeCarregando = false;
  revalidar();
  pintar();
}

function revalidar() {
  if (!gradeAno) return;
  gradeDiag = Regras.validar({
    pessoas: equipeDaUnidade(),
    turnos: TURNOS.filter(t => t.unidade_id === unidadeAtual),
    cargos: cargosDaUnidade(),
    cobertura: COBERTURA.filter(c => cargosDaUnidade().some(g => g.id === c.cargo_id)),
    feriados: FERIADOS.filter(f => f.unidade_id === unidadeAtual),
    dias: GRADE, prefixo: PREFIXO,
    inicio: primeiroDia(), fim: ultimoDia(),
  });
}

async function criarVersao() {
  if (!(await garantirSessao())) return;
  const { data, error } = await sb.from('escala_versoes')
    .insert({ unidade_id: unidadeAtual, ano: gradeAno, mes: gradeMes,
              status: 'rascunho', criado_por: user?.id })
    .select().single();
  if (error) { toast('Nao criou: ' + error.message, 'erro'); return; }
  gradeVersao = data;
  toast('Rascunho criado.', 'ok');
  pintar();
}

// -------------------------------------------------------------------
// turnos que esta pessoa pode receber
// -------------------------------------------------------------------
function turnosDaPessoa(p) {
  const todos = TURNOS.filter(t => t.unidade_id === unidadeAtual);
  const ausencias = todos.filter(t => !t.trabalha);
  let trab = todos.filter(t => t.trabalha);

  if (p.turno_fixo) {
    trab = trab.filter(t => t.codigo === p.turno_fixo);
  } else {
    const lista = p.turnos_permitidos;
    trab = trab.filter(t => {
      if (lista && lista.length) return lista.includes(t.codigo);
      if (t.especial) return false;                    // C, D, L: so quem foi nomeada
      return !t.tipo_escala || t.tipo_escala === (p.tipo_escala || '5x2');
    });
  }
  return { trab, ausencias };
}

// -------------------------------------------------------------------
// escrever numa celula
// -------------------------------------------------------------------
async function porCodigo(pid, iso, cod) {
  if (!ehAdmin) return;
  if (!gradeVersao) { toast('Crie o rascunho do mes primeiro.', 'erro'); return; }
  const k = pid + '|' + iso;
  const antes = GRADE[k];
  if (antes === cod) return;

  if (cod) GRADE[k] = cod; else delete GRADE[k];
  revalidar(); pintar();                               // responde na hora

  if (!(await garantirSessao())) return;
  let error;
  if (cod) {
    ({ error } = await sb.from('escala_dias').upsert(
      { versao_id: gradeVersao.id, funcionario_id: pid, data: iso, codigo: cod,
        origem: 'manual', atualizado_em: new Date().toISOString() },
      { onConflict: 'versao_id,funcionario_id,data' }));
  } else {
    ({ error } = await sb.from('escala_dias').delete()
      .eq('versao_id', gradeVersao.id).eq('funcionario_id', pid).eq('data', iso));
  }
  if (error) {
    if (antes) GRADE[k] = antes; else delete GRADE[k];  // desfaz
    revalidar(); pintar();
    toast('Nao salvou: ' + error.message, 'erro');
  }
}

function clicarCelula(pid, iso) {
  if (!ehAdmin) return;
  if (pincel === 'apagar') return porCodigo(pid, iso, null);
  if (pincel) return porCodigo(pid, iso, pincel);
  abrirDia(pid, iso);
}

function abrirDia(pid, iso) {
  const p = equipeDaUnidade().find(x => x.id === pid);
  if (!p) return;
  const { trab, ausencias } = turnosDaPessoa(p);
  const atual = GRADE[pid + '|' + iso] || '';
  const botao = (t) => `<button class="btn-cod ${atual === t.codigo ? 'on' : ''}"
      style="--c:${esc(t.cor || CORES_AUSENCIA[t.codigo] || '#78857f')}"
      onclick="porCodigo('${pid}','${iso}','${esc(t.codigo)}'); fecharModal();">
      <strong>${esc(t.codigo)}</strong><span>${esc(t.nome)}${
        t.hora_inicio ? `<br>${hhmm(t.hora_inicio)}-${hhmm(t.hora_fim)}` : ''}</span></button>`;

  const probs = (gradeDiag?.porPessoa[pid] || []).filter(x => x.data === iso);

  modal(`${esc(nomeExibido(p.nome))} &middot; ${DIAS[Regras.diaSemana(iso)]} ${dataBR(iso)}`, `
    ${probs.length ? `<div class="vazio aviso" style="text-align:left">
      ${probs.map(x => `<div>${esc(x.texto)}</div>`).join('')}</div>` : ''}
    <div class="campo largo"><label>Trabalho</label>
      <div class="cods">${trab.map(botao).join('') || '<span class="sub">Nenhum turno liberado para ela.</span>'}</div></div>
    <div class="campo largo"><label>Ausencia</label>
      <div class="cods">${ausencias.map(botao).join('')}</div></div>
  `, `
    <button class="btn-mini btn-perigo" onclick="porCodigo('${pid}','${iso}',null); fecharModal();">Deixar em branco</button>
    <button class="btn-sec" onclick="fecharModal()">Fechar</button>
  `);
}

// -------------------------------------------------------------------
// a tela
// -------------------------------------------------------------------
function telaGrade() {
  if (gradeCarregando) return '<div class="vazio">Carregando a grade...</div>';
  if (!gradeAno) { const p = mesPadrao(); gradeAno = p.ano; gradeMes = p.mes; }

  const cabecalho = `
    <div class="linha-tit">
      <h2 class="disp">Escala de ${MES_NOME[gradeMes]} de ${gradeAno}</h2>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
        <button class="btn-mini" onclick="irMes(-1)">&lsaquo; mes anterior</button>
        <button class="btn-mini" onclick="irMes(1)">proximo mes &rsaquo;</button>
      </div>
    </div>`;

  if (gradeErro) {
    return cabecalho + `<div class="vazio aviso"><strong>Nao consegui carregar:</strong> ${esc(gradeErro)}</div>`;
  }
  if (!gradeVersao) {
    return cabecalho + `<div class="vazio" style="text-align:left">
      <strong>Nao existe escala para ${MES_NOME[gradeMes]} de ${gradeAno} nesta unidade.</strong><br><br>
      O rascunho comeca vazio e voce preenche dia a dia. Nada fica publicado
      enquanto estiver como rascunho.<br><br>
      ${ehAdmin ? '<button class="btn-pri" onclick="criarVersao()">Criar o rascunho deste mes</button>'
                : 'Peca ao administrador para criar.'}</div>`;
  }

  const datas = diasDoMes();
  const pessoas = equipeDaUnidade()
    .filter(f => f.status !== 'desligado' && f.tipo_contrato !== 'diarista');
  if (!pessoas.length) return cabecalho + '<div class="vazio">Nenhuma pessoa nesta unidade.</div>';

  const d = gradeDiag || { porPessoa: {}, porDia: {}, erros: [], avisos: [], diarias: [], feriados: {} };
  const feriado = (iso) => d.feriados[iso];

  // ---- cabecalho dos dias ----
  const thDias = datas.map(iso => {
    const ds = Regras.diaSemana(iso);
    const fe = feriado(iso);
    return `<th class="dia ${ds === 0 ? 'domingo' : ''} ${fe ? 'feriado' : ''}"
                title="${DIAS[ds]} ${dataBR(iso)}${fe ? ' - ' + esc(fe.nome || 'feriado') : ''}">
      <div class="ds">${DIAS[ds]}</div><div class="nd">${iso.slice(8)}</div></th>`;
  }).join('');

  // ---- uma pessoa ----
  const linha = (p) => {
    const probs = d.porPessoa[p.id] || [];
    const diasRuins = new Set(probs.filter(x => x.nivel === 'erro').map(x => x.data));
    const cels = datas.map(iso => {
      const cod = GRADE[p.id + '|' + iso];
      const t = cod ? turnoDe(cod) : null;
      const cor = t ? (t.cor || CORES_AUSENCIA[cod] || '#78857f') : null;
      const ds = Regras.diaSemana(iso);
      return `<td class="cel ${ds === 0 ? 'domingo' : ''} ${diasRuins.has(iso) ? 'ruim' : ''} ${feriado(iso) ? 'feriado' : ''}"
                  ${ehAdmin ? `onclick="clicarCelula('${p.id}','${iso}')"` : ''}>
        ${cod ? `<span class="cod" style="background:${esc(cor)}">${esc(cod)}</span>`
              : '<span class="vazia">&middot;</span>'}</td>`;
    }).join('');
    const nErros = probs.filter(x => x.nivel === 'erro').length;
    return `<tr>
      <th class="nome-fixo ${nErros ? 'ruim' : ''}">
        ${esc(nomeExibido(p.nome))}
        <div class="sub2">${esc(p.tipo_escala || '')}${p.turma ? ' ' + esc(p.turma) : ''}${
          nErros ? ` &middot; <strong>${nErros} problema(s)</strong>` : ''}</div>
      </th>${cels}</tr>`;
  };

  // ---- contadores de cobertura de um cargo ----
  const linhasCobertura = (cargoId) => {
    const rots = [...new Set(COBERTURA.filter(c => c.cargo_id === cargoId).map(c => c.rotulo))];
    return rots.map(rot => {
      const cels = datas.map(iso => {
        const x = d.porDia[iso]?.[cargoId]?.[rot];
        if (!x) return '<td class="cel conta">—</td>';
        return `<td class="cel conta ${x.falta ? 'falta' : 'cheia'}"
                    title="${rot}: minimo ${x.minimo}, tem ${x.tem}">${x.tem}/${x.minimo}</td>`;
      }).join('');
      return `<tr class="linha-conta"><th class="nome-fixo conta">${esc(rot)}</th>${cels}</tr>`;
    }).join('');
  };

  // ---- agrupa por setor e cargo ----
  const grupos = setoresDaUnidade().map(st => ({
    st, cargos: cargosDaUnidade().filter(c => c.setor_id === st.id),
  })).concat([{ st: null, cargos: cargosDaUnidade().filter(c => !c.setor_id || !setorDe(c.setor_id)) }])
    .filter(g => g.cargos.length);

  const corpo = grupos.map(({ st, cargos }) => {
    const blocos = cargos.map(c => {
      const gente = pessoas.filter(f => f.cargo_id === c.id)
        .sort((a, b) => (a.nome || '').localeCompare(b.nome || '', 'pt-BR'));
      if (!gente.length && !COBERTURA.some(x => x.cargo_id === c.id)) return '';
      return `<tr class="linha-cargo"><th class="nome-fixo">${esc(c.nome)}</th>
                <td colspan="${datas.length}"></td></tr>`
        + gente.map(linha).join('')
        + linhasCobertura(c.id);
    }).join('');
    if (!blocos) return '';
    return `<tr class="linha-setor2"><th class="nome-fixo">${esc(st ? st.nome : 'Sem setor')}</th>
              <td colspan="${datas.length}"></td></tr>` + blocos;
  }).join('');

  // ---- pincel ----
  const todosTurnos = TURNOS.filter(t => t.unidade_id === unidadeAtual);
  const pinceis = todosTurnos.map(t => `<button class="btn-pinc ${pincel === t.codigo ? 'on' : ''}"
      style="--c:${esc(t.cor || CORES_AUSENCIA[t.codigo] || '#78857f')}"
      title="${esc(t.nome)}${t.hora_inicio ? ' ' + hhmm(t.hora_inicio) + '-' + hhmm(t.hora_fim) : ''}"
      onclick="trocarPincel('${esc(t.codigo)}')">${esc(t.codigo)}</button>`).join('');

  return cabecalho + `
    <div class="placar">
      <div class="bloco ${d.erros.length ? 'alerta' : ''}"><div class="n">${d.erros.length}</div><div class="r">problemas</div></div>
      <div class="bloco"><div class="n">${d.avisos.length}</div><div class="r">avisos</div></div>
      <div class="bloco ${d.diarias.length ? 'alerta' : ''}"><div class="n">${d.diarias.reduce((a, x) => a + x.faltam, 0)}</div><div class="r">diarias no mes</div></div>
      <div class="bloco"><div class="n">${Object.keys(GRADE).length}</div><div class="r">dias preenchidos</div></div>
      <div class="bloco"><div class="n">${pessoas.length * datas.length - Object.keys(GRADE).length}</div><div class="r">dias em branco</div></div>
    </div>

    ${ehAdmin ? `<div class="filtros">
      <span class="sub">Pincel:</span>
      <button class="btn-pinc ${pincel === null ? 'on' : ''}" onclick="trocarPincel(null)">escolher</button>
      ${pinceis}
      <button class="btn-pinc ${pincel === 'apagar' ? 'on' : ''}" onclick="trocarPincel('apagar')">apagar</button>
      <span class="sub">${pincel === null ? 'clique na celula para abrir as opcoes do dia'
        : pincel === 'apagar' ? 'clicando, a celula fica em branco'
        : `clicando, a celula vira <strong>${esc(pincel)}</strong>`}</span>
    </div>` : ''}

    <div class="tbox grade"><table>
      <thead><tr><th class="nome-fixo">&nbsp;</th>${thDias}</tr></thead>
      <tbody>${corpo}</tbody>
    </table></div>

    <div class="chaveiro" style="margin-top:4px">
      <button class="${painel === 'problemas' ? 'on' : ''}" onclick="painel='problemas';pintar()">Problemas (${d.erros.length})</button>
      <button class="${painel === 'diarias' ? 'on' : ''}" onclick="painel='diarias';pintar()">Diarias (${d.diarias.length})</button>
    </div>
    ${painel === 'problemas' ? painelProblemas(d) : painelDiarias(d)}
  `;
}

function painelProblemas(d) {
  if (!d.problemas.length) return '<div class="vazio">Nenhum problema. A escala respeita todas as regras.</div>';
  const porRegra = {};
  d.problemas.forEach(p => { (porRegra[p.regra] = porRegra[p.regra] || []).push(p); });
  const TITULO = {
    0: 'Dias em branco', 2: 'Regra 2 - 5x2: 5 dias e 2 folgas por semana',
    3: 'Regra 3 - 4x3: 4 dias e 3 folgas (2 seguidas + 1 separada)',
    4: 'Regra 4 - no maximo 6 dias seguidos', 5: 'Regra 5 - 1 domingo de folga por mes',
    6: 'Regra 6 - 11h de descanso entre jornadas', 7: 'Regra 7 - 35h em volta de folga unica',
    9: 'Regra 9 - de ferias ou afastado nao entra', 10: 'Regra 10 - turno permitido para a pessoa',
  };
  return Object.keys(porRegra).sort((a, b) => a - b).map(r => {
    const lista = porRegra[r];
    const erro = lista.some(x => x.nivel === 'erro');
    return `<div class="tbox" style="margin-top:10px">
      <div style="padding:10px 14px;border-bottom:1px solid var(--borda);font-weight:700;
                  color:${erro ? 'var(--erro)' : 'var(--av-txt)'}">
        ${esc(TITULO[r] || 'Regra ' + r)} &middot; ${lista.length}</div>
      <table><tbody>${lista.slice(0, 60).map(x => `<tr>
        <td style="width:200px"><strong>${esc(x.pessoa || '')}</strong></td>
        <td>${esc(x.texto)}</td></tr>`).join('')}
        ${lista.length > 60 ? `<tr><td colspan="2" class="sub">e mais ${lista.length - 60}...</td></tr>` : ''}
      </tbody></table></div>`;
  }).join('');
}

function painelDiarias(d) {
  if (!d.diarias.length) return '<div class="vazio">Nenhuma diaria necessaria neste mes.</div>';
  const porCargo = {};
  d.diarias.forEach(x => {
    const k = x.cargo + ' | ' + x.rotulo;
    porCargo[k] = (porCargo[k] || 0) + x.faltam;
  });
  return `<div class="sub" style="margin-top:10px">Isto nao e erro: sao os postos que o quadro
      contratado nao cobre e que entram como <strong>diaria</strong>.</div>
    <div class="tbox" style="margin-top:8px"><table>
      <thead><tr><th>Cargo</th><th>Exigencia</th><th class="num">Diarias no mes</th></tr></thead>
      <tbody>${Object.keys(porCargo).sort().map(k => {
        const [c, r] = k.split(' | ');
        return `<tr><td><strong>${esc(c)}</strong></td><td>${esc(r)}</td>
                    <td class="num falta">${porCargo[k]}</td></tr>`;
      }).join('')}
      <tr><td colspan="2"><strong>Total</strong></td>
          <td class="num falta"><strong>${d.diarias.reduce((a, x) => a + x.faltam, 0)}</strong></td></tr>
      </tbody></table></div>`;
}

function trocarPincel(c) { pincel = c; pintar(); }

function irMes(n) {
  let m = gradeMes + n, a = gradeAno;
  if (m < 1) { m = 12; a--; }
  if (m > 12) { m = 1; a++; }
  carregarGrade(a, m);
}

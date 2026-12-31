// ===================================================================
// FOLGA COMPENSATORIA DO FERIADO (22/12/2026)
// -------------------------------------------------------------------
// Quem trabalha no feriado ganha 1 folga compensatoria (codigo FC) em
// ate 30 dias, marcada com 7 dias de antecedencia. A casa sempre
// compensa com folga, nunca paga em dobro.
//
//   1. a conta: quem tem dia de TRABALHO na escala do feriado deve 1 FC.
//      Quem estava de folga ou faltou (FT) nao ganha. A FC que aparece
//      depois do feriado, dentro do prazo, paga a divida mais antiga.
//   2. o aviso: a FC que falta vira problema (regra 18) na grade - erro
//      quando o prazo vence nesta escala ou logo no comeco da proxima.
//   3. o encaixe: troca um dia de TRABALHO por FC na escala que ja
//      existe. A semana fica 4 dias + FC + 2 folgas, que o validador
//      aceita (FC conta como dia cumprido). NAO precisa gerar de novo:
//      testa cada dia possivel com o validador e fica com o que nao cria
//      erro e gera menos diaria. O gerador faz o mesmo no fim, sozinho.
//   4. a conferencia: no dia do feriado ou depois, a lista de quem estava
//      escalado com "foi" marcado; quem nao foi vira FT e a divida some.
//      O feriado fica conferido (escala_feriados.conferido_em).
//
// A ORDEM (pedido do Wagner, 22/12/2026): primeiro conferir quem foi,
// depois encaixar. Antes da conferencia a divida fica "aguardando" -
// nao vira erro e o encaixe (botao e gerador) nao mexe nela. Assim nao
// sobra FC de quem faltou. Os 7 dias de antecedencia contam da data
// do encaixe, entao conferir logo no dia deixa mais dias para escolher.
//
// O feriado e a FC podem estar em escalas diferentes (Natal em dezembro,
// FC em janeiro): os dias de fora da janela aberta vem de FORA_DA_JANELA.
// ===================================================================

const FC_PRAZO = 30;            // dias depois do feriado
const FC_ANTECEDENCIA = 7;      // marcada com 7 dias de antecedencia
const FC_REGRA = 18;
let FORA_DA_JANELA = {};        // 'pid|iso' -> codigo, de outras escalas

// so feriado de verdade: ponto facultativo nao gera compensatoria
function feriadosQueContam() {
  return (FERIADOS || []).filter(f => f.unidade_id === unidadeAtual && f.tipo !== 'facultativo')
    .sort((a, b) => a.data.localeCompare(b.data));
}
function prazoFC(f) { return Regras.maisDias(f.data, FC_PRAZO); }
const conferido = (f) => !!(f && f.conferido_em);
// o dia da conferencia no relogio de Manaus (o banco guarda em UTC)
function diaConferido(f) {
  const d = new Date(f.conferido_em);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// os feriados cuja compensatoria toca a janela aberta
function feriadosDaJanela() {
  if (!gradeIni) return [];
  return feriadosQueContam().filter(f => f.data <= ultimoDia() && prazoFC(f) >= primeiroDia());
}

// --- carga: o feriado e as FC que moram em outras escalas ----------
async function carregarCompensa() {
  FORA_DA_JANELA = {};
  const fers = feriadosDaJanela();
  if (!fers.length) return;
  const de = fers[0].data;
  const ate = fers.map(prazoFC).sort().pop();
  const vs = (listaVersoes || []).filter(v => v.data_fim >= de && v.data_inicio <= ate
    && (!gradeVersao || v.id !== gradeVersao.id));
  try {
    for (const v of vs) {
      const datas = fers.map(f => f.data).filter(d => d >= v.data_inicio && d <= v.data_fim);
      const linhas = [];
      if (datas.length) {
        linhas.push(...(await sel('escala_dias', 'funcionario_id,data,codigo',
          q => q.eq('versao_id', v.id).in('data', datas).order('funcionario_id').order('data'))));
      }
      linhas.push(...(await sel('escala_dias', 'funcionario_id,data,codigo',
        q => q.eq('versao_id', v.id).eq('codigo', 'FC').gte('data', de).lte('data', ate)
              .order('funcionario_id').order('data'))));
      linhas.forEach(d => {
        if (d.data >= primeiroDia() && d.data <= ultimoDia()) return;   // a grade manda
        FORA_DA_JANELA[d.funcionario_id + '|' + d.data] = d.codigo;
      });
    }
  } catch (e) {
    // sem os dias de fora a conta fica so com a janela aberta: nao
    // derruba a grade por isso
    console.warn('compensatoria:', e.message || e);
  }
}

// o codigo de um dia, dentro ou fora da janela aberta
function codigoFC(grade, p, iso) {
  const k = p.id + '|' + iso;
  if (gradeIni && iso >= primeiroDia() && iso <= ultimoDia()) {
    const af = Regras.afastadoEm(p, iso);
    if (af) return af;
    if (k in grade) return grade[k];
    if (k in IMPORTADOS) return IMPORTADOS[k];
    return null;
  }
  if (k in FORA_DA_JANELA) return FORA_DA_JANELA[k];
  if (k in PREFIXO) return PREFIXO[k];
  return null;
}
const trabalhaNoCodigo = (cod) => { const t = cod ? turnoDe(cod) : null; return !!(t && t.trabalha); };

// --- 1. a conta ----------------------------------------------------
// -> [{ p, f, prazo, fc, estado: 'marcada' | 'aguardando' | 'pendente' | 'vencida' }]
//    aguardando = o feriado ainda nao foi conferido
function dividasFC(grade) {
  const fers = feriadosDaJanela();
  if (!fers.length) return [];
  const hoje = hojeISO();
  const out = [];
  equipeDaJanela().filter(naEscala).forEach(p => {
    const dev = fers.filter(f => trabalhaNoCodigo(codigoFC(grade, p, f.data)))
      .map(f => ({ p, f, prazo: prazoFC(f), fc: null }));
    if (!dev.length) return;
    // cada FC paga a divida mais antiga que ela alcanca
    Regras.listaDeDatas(Regras.maisDias(dev[0].f.data, 1), dev[dev.length - 1].prazo)
      .filter(iso => codigoFC(grade, p, iso) === 'FC')
      .forEach(iso => {
        const d = dev.find(x => !x.fc && x.f.data < iso && iso <= x.prazo);
        if (d) d.fc = iso;
      });
    dev.forEach(d => {
      d.estado = d.fc ? 'marcada' : d.prazo < hoje ? 'vencida'
        : !conferido(d.f) ? 'aguardando' : 'pendente';
      out.push(d);
    });
  });
  return out;
}

// --- 2. o aviso ----------------------------------------------------
// Erro quando o prazo vence nesta escala, ou na primeira semana da
// proxima (o 01/01 vence em 31/01, um dia depois da escala de janeiro).
function nivelFC(d) {
  if (d.estado === 'vencida') return 'erro';
  return d.prazo <= Regras.maisDias(ultimoDia(), 6) ? 'erro' : 'aviso';
}
function textoFC(d) {
  const base = `trabalhou no feriado ${d.f.nome || ''} (${dataBR(d.f.data)}) e ainda nao tem a folga `
    + `compensatoria (FC). Prazo: ${dataBR(d.prazo)}.`;
  if (d.estado === 'vencida') return base + ' O prazo ja passou.';
  if (d.prazo > ultimoDia() && nivelFC(d) === 'erro') {
    return base + ' Vence logo no comeco da proxima escala: marque nesta.';
  }
  return base;
}
// junta os problemas da FC ao resultado do validador (diagnosticar e
// a conferencia do gerador chamam isto)
// Antes da conferencia nao e problema: o feriado que ainda nao chegou
// fica de fora, e o que ja passou vira so aviso ("confira quem foi").
function juntarCompensa(diag, grade) {
  if (!diag || !gradeIni) return diag;
  const hoje = hojeISO();
  dividasFC(grade).filter(d => d.estado !== 'marcada')
    .filter(d => d.estado !== 'aguardando' || d.f.data <= hoje).forEach(d => {
    const pb = d.estado === 'aguardando'
      ? { regra: FC_REGRA, nivel: 'aviso', pessoa_id: d.p.id, pessoa: d.p.nome, data: d.f.data,
          fc_conferir: d.f.data,
          texto: `trabalhou no feriado ${d.f.nome || ''} (${dataBR(d.f.data)}). Confira quem foi `
            + `para encaixar a folga compensatoria (FC). Prazo: ${dataBR(d.prazo)}.` }
      : { regra: FC_REGRA, nivel: nivelFC(d), pessoa_id: d.p.id, pessoa: d.p.nome,
          data: d.prazo, texto: textoFC(d) };
    diag.problemas.push(pb);
    (pb.nivel === 'erro' ? diag.erros : diag.avisos).push(pb);
    if (diag.porPessoa) (diag.porPessoa[d.p.id] = diag.porPessoa[d.p.id] || []).push(pb);
  });
  return diag;
}

// --- 3. o encaixe --------------------------------------------------
// Para cada divida, prova cada dia de trabalho possivel (dentro do
// prazo, com 7 dias de antecedencia, fora de domingo, feriado e dia
// especial) com o validador, e fica com o que nao cria erro e gera
// menos diaria. Uma por vez, em cima da anterior: duas FC do mesmo
// cargo nunca caem juntas num dia apertado.
//   opts.pode(k)      o dia pode ser mexido?
//   opts.andamento(t) mostra em que pe esta
// -> { grade, feitos: [{ d, iso, k, de }], falhou: [{ d, motivo }] }
const pausaFC = () => new Promise(r => setTimeout(r, 0));

function custoFC(diag) {
  let erros = 0, avisos = 0;
  diag.problemas.forEach(pb => {
    if (pb.regra === FC_REGRA) return;
    if (pb.nivel === 'erro') erros++; else avisos++;
  });
  // empilha: furo a mais no mesmo turno do mesmo dia (2o furo conta 1,
  // 3o em diante 2), como o PESO.empilha do gerador. Sem isto a FC da
  // Elaine caiu em 20/01/2027, num jantar que ja tinha 3 diarias, e a
  // cozinha ficou sem ninguem da casa: o total de diarias era o mesmo
  // em qualquer dia, entao para o encaixe tanto fazia.
  const empilha = diag.diarias.reduce((a, x) => a + Math.max(0, x.faltam - 1) + Math.max(0, x.faltam - 2), 0);
  return { erros, avisos, empilha, diarias: diag.diarias.reduce((a, x) => a + x.faltam, 0) };
}

async function procurarEncaixe(dividas, base, opts) {
  const o = opts || {};
  const g = Object.assign({}, base);
  const feitos = [], falhou = [];
  const limite = Regras.maisDias(hojeISO(), FC_ANTECEDENCIA);
  const fer = new Set((FERIADOS || []).filter(f => f.unidade_id === unidadeAtual).map(f => f.data));
  const esp = new Set((typeof ESPECIAIS !== 'undefined' ? ESPECIAIS : [])
    .filter(e => e.unidade_id === unidadeAtual).map(e => e.data));
  const fcNoDia = {};
  Object.keys(g).forEach(k => { if (g[k] === 'FC') { const iso = k.slice(k.lastIndexOf('|') + 1); fcNoDia[iso] = (fcNoDia[iso] || 0) + 1; } });
  let atual = custoFC(diagnosticar(g));

  // a de prazo mais curto escolhe primeiro
  const fila = dividas.slice().sort((a, b) => a.prazo.localeCompare(b.prazo)
    || (a.p.nome || '').localeCompare(b.p.nome || '', 'pt-BR'));
  for (let n = 0; n < fila.length; n++) {
    const d = fila[n];
    if (o.andamento) o.andamento(`Procurando o dia da FC ${n + 1} de ${fila.length}...`);
    const ini = [Regras.maisDias(d.f.data, 1), limite, inicioDaEscala()].sort().pop();
    const fim = [d.prazo, ultimoDia()].sort()[0];
    if (ini > fim) {
      falhou.push({ d, motivo: d.prazo < limite ? 'o prazo acaba antes dos 7 dias de antecedencia'
        : d.prazo < primeiroDia() || d.prazo < inicioDaEscala() ? 'o prazo ficou numa escala anterior'
        : 'o prazo cai em outra escala' });
      continue;
    }
    const cands = Regras.listaDeDatas(ini, fim).filter(iso => {
      if (Regras.diaSemana(iso) === 0 || fer.has(iso) || esp.has(iso)) return false;
      const k = d.p.id + '|' + iso;
      if (TRAVADOS.has(k) || (o.pode && !o.pode(k))) return false;
      if (Regras.afastadoEm(d.p, iso)) return false;
      return trabalhaNoCodigo(g[k]);
    });
    let melhor = null;
    for (let i = 0; i < cands.length; i++) {
      const iso = cands[i], k = d.p.id + '|' + iso, era = g[k];
      g[k] = 'FC';
      const c = custoFC(diagnosticar(g));
      g[k] = era;
      if (c.erros > atual.erros) continue;            // nunca cria erro
      const nota = c.diarias * 1000 + c.empilha * 200 + c.avisos * 10 + (fcNoDia[iso] || 0);
      if (!melhor || nota < melhor.nota) melhor = { iso, k, era, c, nota };
      if (i % 4 === 3) await pausaFC();
    }
    if (!melhor) {
      falhou.push({ d, motivo: cands.length ? 'qualquer dia criaria um erro na escala'
        : 'ela nao tem dia de trabalho livre dentro do prazo' });
      continue;
    }
    g[melhor.k] = 'FC';
    fcNoDia[melhor.iso] = (fcNoDia[melhor.iso] || 0) + 1;
    atual = melhor.c;
    feitos.push({ d, iso: melhor.iso, k: melhor.k, de: melhor.era });
    await pausaFC();
  }
  return { grade: g, feitos, falhou };
}

// as dividas que ja podem ser encaixadas: so de feriado conferido
function pendentesDaJanela(grade) {
  return dividasFC(grade).filter(d => d.estado === 'pendente' || d.estado === 'vencida');
}

// --- botao do painel: encaixar na escala aberta, sem gerar de novo --
let ENCAIXE_FC = null;

async function abrirEncaixeFC(pid, feriado) {
  if (!podeSugerir()) return;
  const pend = pendentesDaJanela(GRADE)
    .filter(d => (!pid || d.p.id === pid) && (!feriado || d.f.data === feriado));
  if (!pend.length) {
    const esperando = dividasFC(GRADE).some(d => d.estado === 'aguardando' && (!pid || d.p.id === pid));
    toast(esperando ? 'Confira primeiro quem foi no feriado; depois encaixe a folga compensatoria.'
      : 'Nenhuma folga compensatoria pendente nesta escala.', esperando ? 'aviso' : 'ok');
    return;
  }
  const meu = ENCAIXE_FC = { versao: gradeVersao.id, rodando: true, r: null };
  modal('Encaixar folgas compensatorias',
    `<div id="fc-andamento" class="vazio">Procurando o melhor dia para cada FC, sem gravar nada...</div>`,
    `<button class="btn-sec" onclick="ENCAIXE_FC=null;fecharModal()">Cancelar</button>`);
  const antes = custoFC(diagnosticar(GRADE));
  const r = await procurarEncaixe(pend, GRADE, {
    // o que foi marcado a mao fica como esta
    pode: k => !MANUAIS.has(k),
    andamento: t => { const el = document.getElementById('fc-andamento'); if (el && ENCAIXE_FC === meu) el.textContent = t; },
  });
  if (ENCAIXE_FC !== meu) return;
  meu.r = r; meu.rodando = false; meu.antes = antes;
  meu.depois = custoFC(diagnosticar(r.grade));
  pintarEncaixeFC();
}

function pintarEncaixeFC() {
  const e = ENCAIXE_FC;
  if (!e || !e.r) return;
  const { feitos, falhou } = e.r;
  const linha = (x) => `<tr><td><strong>${esc(nomeExibido(x.d.p.nome))}</strong></td>
    <td>${esc(x.d.f.nome || '')} ${dataBR(x.d.f.data).slice(0, 5)}</td>
    <td><strong>FC</strong> na ${DIAS[Regras.diaSemana(x.iso)].toLowerCase()} ${dataBR(x.iso).slice(0, 5)}
      <span class="sub">(era ${esc(x.de)})</span></td></tr>`;
  const difD = e.depois.diarias - e.antes.diarias;
  modal('Encaixar folgas compensatorias', `
    <div class="sub">Cada FC entra no lugar de um dia de trabalho, dentro do prazo de 30 dias e com
      7 dias de antecedencia. A semana fica 4 dias + FC + 2 folgas. Nada foi gravado ainda.</div>
    ${feitos.length ? `<div class="tbox" style="margin-top:10px"><table>
      <thead><tr><th>Quem</th><th>Feriado</th><th>Folga compensatoria</th></tr></thead>
      <tbody>${feitos.slice().sort((a, b) => a.iso.localeCompare(b.iso)).map(linha).join('')}</tbody></table></div>
      <div class="vazio" style="text-align:left;margin-top:10px">
        Diarias no periodo: ${e.antes.diarias} &rarr; <strong>${e.depois.diarias}</strong>
        ${difD > 0 ? `<span class="sug-ruim">(+${difD})</span>` : '<span class="sug-bom">(nenhuma a mais)</span>'}
        &middot; erros fora a FC: ${e.antes.erros} &rarr; ${e.depois.erros}</div>`
      : '<div class="vazio">Nao achei dia para nenhuma.</div>'}
    ${falhou.length ? `<div class="tbox" style="margin-top:10px">
      <div style="padding:8px 14px;font-weight:700;color:var(--av-txt)">Ficaram de fora &middot; ${falhou.length}</div>
      <table><tbody>${falhou.map(x => `<tr><td><strong>${esc(nomeExibido(x.d.p.nome))}</strong></td>
        <td>${esc(x.d.f.nome || '')} ${dataBR(x.d.f.data).slice(0, 5)}, prazo ${dataBR(x.d.prazo).slice(0, 5)}</td>
        <td>${esc(x.motivo)}</td></tr>`).join('')}</tbody></table></div>` : ''}`,
    `<button class="btn-sec" onclick="ENCAIXE_FC=null;fecharModal()">Fechar</button>
     ${feitos.length ? `<button class="btn-pri" id="fc-aplicar" onclick="aplicarEncaixeFC()">Aplicar ${feitos.length} FC</button>` : ''}`);
}

async function aplicarEncaixeFC() {
  const e = ENCAIXE_FC;
  if (!e || !e.r || e.aplicando) return;
  if (!gradeVersao || e.versao !== gradeVersao.id || e.r.feitos.some(x => GRADE[x.k] !== x.de)) {
    toast('A grade mudou enquanto eu procurava. Peca o encaixe de novo.', 'aviso');
    return;
  }
  e.aplicando = true;
  const b = document.getElementById('fc-aplicar');
  if (b) { b.disabled = true; b.textContent = 'Gravando...'; }
  try {
    if (!(await garantirSessao())) return;
    if (!(await guardarCopia('antes de encaixar folgas compensatorias'))) return;
    const agora = new Date().toISOString();
    const linhas = e.r.feitos.map(x => ({
      versao_id: gradeVersao.id, funcionario_id: x.d.p.id, data: x.iso, codigo: 'FC',
      // marcada pelo gestor: o "nao mexer no que marquei a mao" protege
      origem: 'manual', atualizado_em: agora,
    }));
    const { error } = await sb.from('escala_dias')
      .upsert(comQuem(linhas), { onConflict: 'versao_id,funcionario_id,data' });
    if (error) { toast('Nao gravou: ' + error.message, 'erro'); return; }
    registrar('Folgas compensatorias encaixadas', e.r.feitos
      .map(x => `${nomeExibido(x.d.p.nome)} ${dataBR(x.iso).slice(0, 5)}`).join(', '));
    ENCAIXE_FC = null;
    fecharModal();
    toast(`${linhas.length} folga(s) compensatoria(s) marcada(s). A copia de antes ficou em Copias.`, 'ok');
    recarregarGrade();
  } finally {
    e.aplicando = false;
    if (b && ENCAIXE_FC === e) { b.disabled = false; b.textContent = `Aplicar ${e.r.feitos.length} FC`; }
  }
}

// --- no fim do gerador: encaixa nos dias que ele acabou de montar ---
async function encaixarNoGerador(mostrar) {
  if (!GERANDO || !feriadosDaJanela().length) return null;
  const previa = Object.assign({}, GRADE, GERANDO.dias);
  const pend = pendentesDaJanela(previa);
  if (!pend.length) return null;
  const r = await procurarEncaixe(pend, previa, {
    pode: k => GERANDO.dias[k] !== undefined,      // so o que ele decidiu agora
    andamento: mostrar,
  });
  r.feitos.forEach(x => { GERANDO.dias[x.k] = 'FC'; });
  return r;
}

// --- 4. conferir quem foi no feriado -------------------------------
function escaladosNoFeriado(f) {
  return equipeDaJanela().filter(naEscala).map(p => ({ p, cod: codigoFC(GRADE, p, f.data) }))
    .filter(x => trabalhaNoCodigo(x.cod) || x.cod === 'FT')
    .sort((a, b) => (a.p.nome || '').localeCompare(b.p.nome || '', 'pt-BR'));
}

function abrirConferenciaFeriado(iso) {
  const f = feriadosQueContam().find(x => x.data === iso);
  if (!f) return;
  const gente = escaladosNoFeriado(f);
  const nomeCargo = (p) => ((cargoDe(p.cargo_id) || {}).nome || '');
  const fcDe = {};
  dividasFC(GRADE).filter(d => d.f.data === iso && d.fc).forEach(d => { fcDe[d.p.id] = d.fc; });
  modal(`Quem foi no feriado: ${esc(f.nome || '')} ${dataBR(f.data)}`, `
    <div class="sub">Todo mundo que a escala colocou para trabalhar, ja marcado como <strong>foi</strong>.
      Desmarque quem nao foi: o dia vira <strong>FT (falta)</strong> e ele nao ganha folga compensatoria.
      Ao gravar, o feriado fica <strong>conferido</strong> e as FCs de quem foi podem ser encaixadas.</div>
    ${conferido(f) ? `<div class="sub" style="margin-top:6px">Ja conferido em ${dataBR(diaConferido(f))}.
      Gravar de novo so acrescenta as faltas que voce desmarcar agora.</div>` : ''}
    <div class="tbox" style="margin-top:10px"><table>
      <thead><tr><th style="width:1%">Foi</th><th>Nome</th><th>Cargo</th><th>Escala</th></tr></thead>
      <tbody>${gente.map(x => x.cod === 'FT'
        ? `<tr><td></td><td><strong>${esc(nomeExibido(x.p.nome))}</strong></td><td>${esc(nomeCargo(x.p))}</td>
            <td><strong>FT</strong> <span class="sub">ja marcado como falta; para desfazer, troque o dia na grade</span></td></tr>`
        : `<tr><td><input type="checkbox" class="cf-foi" data-pid="${esc(x.p.id)}" data-cod="${esc(x.cod)}"
              data-nome="${esc(nomeExibido(x.p.nome))}" data-fc="${esc(fcDe[x.p.id] || '')}" checked></td>
            <td><strong>${esc(nomeExibido(x.p.nome))}</strong></td><td>${esc(nomeCargo(x.p))}</td>
            <td>${esc(x.cod)}${fcDe[x.p.id] ? ` <span class="sub">&middot; FC em ${dataBR(fcDe[x.p.id]).slice(0, 5)}</span>` : ''}</td></tr>`).join('')}</tbody></table></div>`,
    `<button class="btn-sec" onclick="fecharModal()">Cancelar</button>
     <button class="btn-pri" id="cf-gravar" onclick="gravarConferenciaFeriado('${iso}')">Gravar</button>`);
}

async function gravarConferenciaFeriado(iso) {
  const f = feriadosQueContam().find(x => x.data === iso);
  if (!f) return;
  const marcas = [...document.querySelectorAll('.cf-foi')].filter(c => !c.checked);
  const faltou = marcas.map(c => c.dataset.pid);
  const v = (listaVersoes || []).find(x => x.data_inicio <= iso && x.data_fim >= iso);
  if (faltou.length && !v) { toast('Nao achei a escala desse dia.', 'erro'); return; }
  // quem faltou e ja tinha FC encaixada: a FC sobra e tem de voltar a
  // ser dia de trabalho (nao sei de cabeca qual turno era)
  const sobra = marcas.filter(c => c.dataset.fc)
    .map(c => `${c.dataset.nome} (FC em ${dataBR(c.dataset.fc).slice(0, 5)})`);
  const msg = (faltou.length
      ? `${faltou.length} pessoa(s) vao ficar com FT (falta) em ${dataBR(iso)}.`
      : `Todo mundo foi em ${dataBR(iso)}.`)
    + ' O feriado fica conferido e as folgas compensatorias podem ser encaixadas.'
    + (sobra.length ? `\n\nAtencao: ${sobra.join(', ')} ja tinha folga compensatoria. `
      + 'Depois de gravar, volte esse dia para trabalho na grade.' : '')
    + '\n\nGravar?';
  if (!confirm(msg)) return;
  const b = document.getElementById('cf-gravar');
  const solta = () => { if (b) { b.disabled = false; b.textContent = 'Gravar'; } };
  if (b) { b.disabled = true; b.textContent = 'Gravando...'; }
  if (!(await garantirSessao())) { solta(); return; }
  const agora = new Date().toISOString();
  // a falta primeiro: se o feriado ficasse conferido sem ela, o encaixe
  // daria FC para quem nao foi
  if (faltou.length) {
    const { error } = await sb.from('escala_dias').upsert(comQuem(faltou.map(pid => ({
      versao_id: v.id, funcionario_id: pid, data: iso, codigo: 'FT', origem: 'manual', atualizado_em: agora,
    }))), { onConflict: 'versao_id,funcionario_id,data' });
    if (error) { toast('Nao gravou as faltas: ' + error.message, 'erro'); solta(); return; }
  }
  const r = await sb.from('escala_feriados')
    .update({ conferido_em: agora, conferido_por: (typeof user !== 'undefined' && user && user.id) || null })
    .eq('id', f.id).select().single();
  if (r.error) {
    toast(/conferido/.test(r.error.message)
      ? 'Falta rodar o SQL da conferencia do feriado (campo conferido_em).'
      : 'Nao marcou o feriado como conferido: ' + r.error.message, 'erro');
    solta();
    if (faltou.length) recarregarGrade();
    return;
  }
  FERIADOS = FERIADOS.map(x => x.id === f.id ? r.data : x);
  registrar('Feriado conferido', `${dataBR(iso)} ${f.nome || ''}: `
    + (faltou.length ? 'faltaram ' + faltou.map(pid => nomeDaPessoa(pid)).join(', ') : 'todos foram'),
    { versao: v.id });
  fecharModal();
  toast(faltou.length ? `${faltou.length} falta(s) gravada(s). ${f.nome || 'Feriado'} conferido.`
    : `${f.nome || 'Feriado'} conferido: todo mundo foi.`, 'ok');
  recarregarGrade();
}

// --- o painel da grade ----------------------------------------------
function contaFCPendentes() {
  if (!gradeIni) return 0;
  return pendentesDaJanela(GRADE).length;
}
// o rotulo do botao do painel
function rotuloCompensa() {
  const n = contaFCPendentes();
  if (n) return `${n} a marcar`;
  const hoje = hojeISO();
  const ds = dividasFC(GRADE);
  if (ds.some(d => d.estado === 'aguardando' && d.f.data <= hoje)) return 'conferir feriado';
  if (ds.some(d => d.estado === 'aguardando')) return 'aguardando o feriado';
  return 'em dia';
}

function painelCompensa() {
  const todas = dividasFC(GRADE);
  const fers = feriadosDaJanela();
  if (!fers.length) return '<div class="vazio">Nenhum feriado com folga compensatoria nesta escala.</div>';
  const hoje = hojeISO();
  const pend = todas.filter(d => d.estado === 'pendente' || d.estado === 'vencida').length;
  const ESTADO = {
    marcada: d => `<span class="tag t-ok">FC em ${dataBR(d.fc).slice(0, 5)}</span>`,
    aguardando: () => '<span class="tag t-off">aguardando conferencia</span>',
    pendente: d => `<span class="tag ${nivelFC(d) === 'erro' ? 't-erro' : 't-av'}">falta marcar</span>`,
    vencida: () => '<span class="tag t-erro">prazo vencido</span>',
  };
  return `<div class="sub" style="margin-top:10px">Quem trabalha no feriado ganha 1 folga compensatoria
      (<strong>FC</strong>) em ate ${FC_PRAZO} dias, marcada com ${FC_ANTECEDENCIA} dias de antecedencia.
      <strong>1.</strong> No dia do feriado ou depois, clique em <strong>Conferir quem foi</strong>
      (quem faltou vira FT e nao ganha FC). <strong>2.</strong> Depois encaixe as FCs: o sistema troca um
      dia de trabalho por FC <strong>nesta escala, sem gerar de novo</strong>, no dia que nao cria erro e
      gera menos diaria. Mostra antes de gravar. Quanto antes conferir, mais dias sobram para escolher.</div>
    ${pend && podeSugerir() ? `<div style="margin-top:8px"><button class="btn-pri" onclick="abrirEncaixeFC()">
      Encaixar as ${pend} folga(s) compensatoria(s) que faltam</button></div>` : ''}
    ${fers.map(f => {
      const ds = todas.filter(d => d.f.data === f.data)
        .sort((a, b) => (a.p.nome || '').localeCompare(b.p.nome || '', 'pt-BR'));
      const faltas = conferido(f) ? escaladosNoFeriado(f).filter(x => x.cod === 'FT') : [];
      const passou = f.data <= hoje;
      const pendF = ds.filter(d => d.estado === 'pendente' || d.estado === 'vencida').length;
      const acao = !podeSugerir() ? (conferido(f)
          ? `<span class="tag t-ok">conferido em ${dataBR(diaConferido(f)).slice(0, 5)}</span>`
          : '<span class="tag t-off">aguardando conferencia</span>')
        : conferido(f)
        ? `<span class="tag t-ok">conferido em ${dataBR(diaConferido(f)).slice(0, 5)}</span>
           <button class="btn-mini" onclick="abrirConferenciaFeriado('${f.data}')">conferir de novo</button>
           ${pendF ? `<button class="btn-mini" onclick="abrirEncaixeFC(null,'${f.data}')">encaixar as ${pendF} deste feriado</button>` : ''}`
        : passou
        ? `<button class="btn-pri" onclick="abrirConferenciaFeriado('${f.data}')">Conferir quem foi</button>`
        : `<span class="sub">a conferencia de quem foi abre no dia ${dataBR(f.data).slice(0, 5)}</span>`;
      return `<div class="tbox" style="margin-top:10px">
        <div style="padding:10px 14px;border-bottom:1px solid var(--borda);display:flex;gap:10px;
                    align-items:center;flex-wrap:wrap">
          <strong>${esc(f.nome || 'Feriado')} &middot; ${DIAS[Regras.diaSemana(f.data)]} ${dataBR(f.data)}</strong>
          <span class="sub">${ds.length} trabalhando${faltas.length ? ` &middot; ${faltas.length} faltaram` : ''}
            &middot; prazo da FC ${dataBR(prazoFC(f))}</span>
          <span style="flex:1"></span>
          ${acao}
        </div>
        ${ds.length || faltas.length ? `<table><tbody>${ds.map(d => `<tr>
          <td style="width:220px"><strong>${esc(nomeExibido(d.p.nome))}</strong></td>
          <td>${esc((cargoDe(d.p.cargo_id) || {}).nome || '')}</td>
          <td>${ESTADO[d.estado](d)}</td>
          <td style="width:1%;white-space:nowrap">${(d.estado === 'pendente' || d.estado === 'vencida') && podeSugerir()
            ? `<button class="btn-mini" onclick="abrirEncaixeFC('${d.p.id}')">encaixar</button>` : ''}</td>
        </tr>`).join('')}${faltas.map(x => `<tr>
          <td style="width:220px"><strong>${esc(nomeExibido(x.p.nome))}</strong></td>
          <td>${esc((cargoDe(x.p.cargo_id) || {}).nome || '')}</td>
          <td><span class="tag t-off">faltou (FT)</span></td><td></td></tr>`).join('')}</tbody></table>`
        : '<div class="vazio">Ninguem trabalha neste feriado.</div>'}
      </div>`;
    }).join('')}`;
}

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
//   4. a conferencia: depois do feriado, a lista de quem estava escalado
//      com "foi" marcado; quem nao foi vira FT e a divida some.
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
// -> [{ p, f, prazo, fc, estado: 'marcada' | 'pendente' | 'vencida' }]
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
      d.estado = d.fc ? 'marcada' : d.prazo < hoje ? 'vencida' : 'pendente';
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
function juntarCompensa(diag, grade) {
  if (!diag || !gradeIni) return diag;
  dividasFC(grade).filter(d => d.estado !== 'marcada').forEach(d => {
    const pb = { regra: FC_REGRA, nivel: nivelFC(d), pessoa_id: d.p.id, pessoa: d.p.nome,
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
  return { erros, avisos, diarias: diag.diarias.reduce((a, x) => a + x.faltam, 0) };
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
      const nota = c.diarias * 1000 + c.avisos * 10 + (fcNoDia[iso] || 0);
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

// as dividas que ainda podem ser encaixadas nesta janela
function pendentesDaJanela(grade) {
  return dividasFC(grade).filter(d => d.estado !== 'marcada');
}

// --- botao do painel: encaixar na escala aberta, sem gerar de novo --
let ENCAIXE_FC = null;

async function abrirEncaixeFC(pid) {
  if (!podeSugerir()) return;
  const pend = pendentesDaJanela(GRADE).filter(d => !pid || d.p.id === pid);
  if (!pend.length) { toast('Nenhuma folga compensatoria pendente nesta escala.', 'ok'); return; }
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
      .upsert(linhas, { onConflict: 'versao_id,funcionario_id,data' });
    if (error) { toast('Nao gravou: ' + error.message, 'erro'); return; }
    ENCAIXE_FC = null;
    fecharModal();
    toast(`${linhas.length} folga(s) compensatoria(s) marcada(s). A copia de antes ficou em Copias.`, 'ok');
    carregarGrade();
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
  modal(`Quem foi no feriado: ${esc(f.nome || '')} ${dataBR(f.data)}`, `
    <div class="sub">Todo mundo que a escala colocou para trabalhar, ja marcado como <strong>foi</strong>.
      Desmarque quem nao foi: o dia vira <strong>FT (falta)</strong> e a folga compensatoria dele some.</div>
    <div class="tbox" style="margin-top:10px"><table>
      <thead><tr><th style="width:1%">Foi</th><th>Nome</th><th>Cargo</th><th>Escala</th></tr></thead>
      <tbody>${gente.map(x => x.cod === 'FT'
        ? `<tr><td></td><td><strong>${esc(nomeExibido(x.p.nome))}</strong></td><td>${esc(nomeCargo(x.p))}</td>
            <td><strong>FT</strong> <span class="sub">ja marcado como falta; para desfazer, troque o dia na grade</span></td></tr>`
        : `<tr><td><input type="checkbox" class="cf-foi" data-pid="${esc(x.p.id)}" data-cod="${esc(x.cod)}" checked></td>
            <td><strong>${esc(nomeExibido(x.p.nome))}</strong></td><td>${esc(nomeCargo(x.p))}</td>
            <td>${esc(x.cod)}</td></tr>`).join('')}</tbody></table></div>`,
    `<button class="btn-sec" onclick="fecharModal()">Cancelar</button>
     <button class="btn-pri" id="cf-gravar" onclick="gravarConferenciaFeriado('${iso}')">Gravar</button>`);
}

async function gravarConferenciaFeriado(iso) {
  const faltou = [...document.querySelectorAll('.cf-foi')].filter(c => !c.checked).map(c => c.dataset.pid);
  if (!faltou.length) { fecharModal(); toast('Conferido: todo mundo foi.', 'ok'); return; }
  const v = (listaVersoes || []).find(x => x.data_inicio <= iso && x.data_fim >= iso);
  if (!v) { toast('Nao achei a escala desse dia.', 'erro'); return; }
  if (!confirm(`${faltou.length} pessoa(s) vao ficar com FT (falta) em ${dataBR(iso)}. Gravar?`)) return;
  const b = document.getElementById('cf-gravar');
  if (b) { b.disabled = true; b.textContent = 'Gravando...'; }
  if (!(await garantirSessao())) { if (b) { b.disabled = false; b.textContent = 'Gravar'; } return; }
  const agora = new Date().toISOString();
  const { error } = await sb.from('escala_dias').upsert(faltou.map(pid => ({
    versao_id: v.id, funcionario_id: pid, data: iso, codigo: 'FT', origem: 'manual', atualizado_em: agora,
  })), { onConflict: 'versao_id,funcionario_id,data' });
  if (error) {
    toast('Nao gravou: ' + error.message, 'erro');
    if (b) { b.disabled = false; b.textContent = 'Gravar'; }
    return;
  }
  fecharModal();
  toast(`${faltou.length} falta(s) gravada(s) em ${dataBR(iso)}.`, 'ok');
  carregarGrade();
}

// --- o painel da grade ----------------------------------------------
function contaFCPendentes() {
  if (!gradeIni) return 0;
  return dividasFC(GRADE).filter(d => d.estado !== 'marcada').length;
}

function painelCompensa() {
  const todas = dividasFC(GRADE);
  const fers = feriadosDaJanela();
  if (!fers.length) return '<div class="vazio">Nenhum feriado com folga compensatoria nesta escala.</div>';
  const hoje = hojeISO();
  const pend = todas.filter(d => d.estado !== 'marcada').length;
  const ESTADO = {
    marcada: d => `<span class="tag t-ok">FC em ${dataBR(d.fc).slice(0, 5)}</span>`,
    pendente: d => `<span class="tag ${nivelFC(d) === 'erro' ? 't-erro' : 't-av'}">falta marcar</span>`,
    vencida: () => '<span class="tag t-erro">prazo vencido</span>',
  };
  return `<div class="sub" style="margin-top:10px">Quem trabalha no feriado ganha 1 folga compensatoria
      (<strong>FC</strong>) em ate ${FC_PRAZO} dias, marcada com ${FC_ANTECEDENCIA} dias de antecedencia.
      O botao abaixo encaixa as que faltam <strong>nesta escala, sem gerar de novo</strong>: troca um dia
      de trabalho por FC no dia que nao cria erro e gera menos diaria. Mostra antes de gravar.</div>
    ${pend && podeSugerir() ? `<div style="margin-top:8px"><button class="btn-pri" onclick="abrirEncaixeFC()">
      Encaixar as ${pend} folga(s) compensatoria(s) que faltam</button></div>` : ''}
    ${fers.map(f => {
      const ds = todas.filter(d => d.f.data === f.data)
        .sort((a, b) => (a.p.nome || '').localeCompare(b.p.nome || '', 'pt-BR'));
      const passou = f.data <= hoje;
      return `<div class="tbox" style="margin-top:10px">
        <div style="padding:10px 14px;border-bottom:1px solid var(--borda);display:flex;gap:10px;
                    align-items:center;flex-wrap:wrap">
          <strong>${esc(f.nome || 'Feriado')} &middot; ${DIAS[Regras.diaSemana(f.data)]} ${dataBR(f.data)}</strong>
          <span class="sub">${ds.length} trabalhando &middot; prazo da FC ${dataBR(prazoFC(f))}</span>
          <span style="flex:1"></span>
          ${podeSugerir() ? (passou
            ? `<button class="btn-mini" onclick="abrirConferenciaFeriado('${f.data}')">Conferir quem foi</button>`
            : `<span class="sub">a conferencia de quem foi abre no dia ${dataBR(f.data).slice(0, 5)}</span>`) : ''}
        </div>
        ${ds.length ? `<table><tbody>${ds.map(d => `<tr>
          <td style="width:220px"><strong>${esc(nomeExibido(d.p.nome))}</strong></td>
          <td>${esc((cargoDe(d.p.cargo_id) || {}).nome || '')}</td>
          <td>${ESTADO[d.estado](d)}</td>
          <td style="width:1%;white-space:nowrap">${d.estado !== 'marcada' && podeSugerir()
            ? `<button class="btn-mini" onclick="abrirEncaixeFC('${d.p.id}')">encaixar</button>` : ''}</td>
        </tr>`).join('')}</tbody></table>`
        : '<div class="vazio">Ninguem trabalha neste feriado.</div>'}
      </div>`;
    }).join('')}`;
}

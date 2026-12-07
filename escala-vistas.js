// ===================================================================
// ESCALA - VISTAS DA GRADE
// -------------------------------------------------------------------
// A mesma escala de tres jeitos:
//
//   mes    - a grade densa de sempre (fica em escala-grade.js)
//   semana - 7 colunas, com o nome do turno e o horario escritos
//   dia    - calendario do mes com quantos trabalham, e embaixo a
//            lista de quem trabalha no dia escolhido, por setor e
//            turno, com arrastar para mudar de dia
//
// Editar e sempre o mesmo caminho das funcoes de escala-grade.js
// (porCodigo / abrirDia), para nao existirem duas formas de gravar.
// ===================================================================

let vistaGrade = 'mes';      // 'mes' | 'semana' | 'dia'
let semanaVista = null;      // domingo da semana mostrada
let diaVista = null;         // dia escolhido na vista por dia

// --- garante que semana e dia escolhidos estao dentro do mes ------
function ajustarVista() {
  const doms = semanasDoMes();
  if (!semanaVista || !doms.includes(semanaVista)) {
    const hoje = new Date().toISOString().slice(0, 10);
    semanaVista = doms.includes(domingoDe(hoje)) ? domingoDe(hoje) : doms[0];
  }
  const dias = diasDoMes();
  if (!diaVista || !dias.includes(diaVista)) {
    const hoje = new Date().toISOString().slice(0, 10);
    diaVista = dias.includes(hoje) ? hoje : inicioDaEscala();
    if (!dias.includes(diaVista)) diaVista = dias[0];
  }
}

function trocarVista(v) { vistaGrade = v; ajustarVista(); pintar(); }
function andarVistaSemana(n) {
  const doms = semanasDoMes();
  const i = doms.indexOf(semanaVista) + n;
  if (i >= 0 && i < doms.length) { semanaVista = doms[i]; pintar(); }
}
function escolherDia(iso) { diaVista = iso; pintar(); }

// --- cor de fundo a partir da cor do turno ------------------------
// clareia sem apagar: o cartao fica colorido e o texto escuro por cima
function tomClaro(hex, quanto) {
  const h = String(hex || '').replace('#', '');
  if (h.length !== 6) return '#eef1ef';
  const n = parseInt(h, 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  const q = quanto === undefined ? 0.72 : quanto;
  const m = (x) => Math.round(x + (255 - x) * q);
  return `rgb(${m(r)},${m(g)},${m(b)})`;
}

// escurece, para a sigla e o horario lerem bem em cima do cartao
function tomEscuro(hex) {
  const h = String(hex || '').replace('#', '');
  if (h.length !== 6) return '#3a4542';
  const n = parseInt(h, 16);
  const m = (x) => Math.round(x * 0.62);
  return `rgb(${m((n >> 16) & 255)},${m((n >> 8) & 255)},${m(n & 255)})`;
}

function corDoTurno(t, cod) {
  return (t && t.cor) || CORES_AUSENCIA[cod] || '#78857f';
}

// iniciais para a bolinha do nome
function iniciais(nome) {
  const ps = String(nome || '').trim().split(/\s+/).filter(x => x.length > 2);
  if (!ps.length) return String(nome || '?').slice(0, 1).toUpperCase();
  if (ps.length === 1) return ps[0].slice(0, 1).toUpperCase();
  return (ps[0].slice(0, 1) + ps[ps.length - 1].slice(0, 1)).toUpperCase();
}

// As semanas do mes que tem alguma coisa escrita. Dezembro/2026 comeca
// numa terca, entao a "semana" de 29/11 a 05/12 nao tem nada: nao
// adianta mostrar uma folha inteira em branco.
function semanasDoMes() {
  const pessoas = equipeDaUnidade()
    .filter(f => f.status !== 'desligado' && f.tipo_contrato !== 'diarista');
  const todas = domingosDoMes();
  const cheias = todas.filter(dom => {
    for (let k = 0; k < 7; k++) {
      const iso = Regras.maisDias(dom, k);
      if (iso < primeiroDia() || iso > ultimoDia()) continue;
      if (pessoas.some(p => codigoDoDia(p.id, iso))) return true;
    }
    return false;
  });
  return cheias.length ? cheias : todas;
}

// ===================================================================
// O BLOCO DE UMA SEMANA
// -------------------------------------------------------------------
// E a mesma peca nas duas vistas: na vista Mes vem um bloco atras do
// outro (Semana 1, Semana 2...), na vista Semana vem um so, com as
// setas para andar.
// ===================================================================
function blocoSemana(d, dom, comSetas) {
  const doms = semanasDoMes();
  const i = doms.indexOf(dom);
  const dias = [];
  for (let k = 0; k < 7; k++) dias.push(Regras.maisDias(dom, k));

  const pessoas = equipeDaUnidade()
    .filter(f => f.status !== 'desligado' && f.tipo_contrato !== 'diarista');

  const foraDoMes = (iso) => iso < primeiroDia() || iso > ultimoDia();

  const thDias = dias.map(iso => {
    const fe = d.feriados[iso];
    return `<th class="vs-dia ${fe ? 'fer' : ''} ${foraDoMes(iso) ? 'fora' : ''}">
      <div class="nd">${iso.slice(8)}/${iso.slice(5, 7)}</div>
      <div class="ds">${DIAS[Regras.diaSemana(iso)]}</div>
      ${fe ? `<div class="fn">${esc(fe.nome || 'Feriado')}</div>` : ''}</th>`;
  }).join('');

  const linha = (p) => {
    const probs = (d.porPessoa[p.id] || []).filter(x => x.nivel === 'erro');
    const ruins = new Set(probs.map(x => x.data));
    const cels = dias.map(iso => {
      const travado = ehFixo(iso) || foraDoMes(iso);
      const cod = codigoDoDia(p.id, iso);
      const t = cod ? turnoDe(cod) : null;
      const cor = cod ? corDoTurno(t, cod) : null;
      const trabalha = t && t.trabalha;
      const dentro = cod
        ? `<span class="vs-cod">${esc(cod)}</span>
           <span class="vs-nome">${esc(t ? t.nome : cod)}</span>
           ${trabalha ? `<span class="vs-h">${hhmm(t.hora_inicio)}</span>
                         <span class="vs-h">${hhmm(t.hora_fim)}</span>` : ''}`
        : '<span class="vs-vazia">&nbsp;</span>';
      const estilo = cod
        ? `style="background:${esc(tomClaro(cor))};color:${esc(tomEscuro(cor))}"`
        : '';
      return `<td class="vs-cel ${cod ? (trabalha ? 'trab' : 'ausente') : 'vazia'}
                   ${ruins.has(iso) ? 'ruim' : ''} ${travado ? 'fixo' : ''}
                   ${foraDoMes(iso) ? 'fora' : ''}"
                  ${estilo}
                  ${ehAdmin && !travado ? `onclick="clicarCelula('${p.id}','${iso}')"` : ''}
                  title="${foraDoMes(iso) ? 'outro mes' : ehFixo(iso) ? 'escala anterior, nao se edita' : ''}"
                  >${dentro}</td>`;
    }).join('');
    return `<tr><th class="vs-pessoa ${probs.length ? 'ruim' : ''}">
      <span class="vs-linha">
        <span class="vs-av">${esc(iniciais(nomeExibido(p.nome)))}</span>
        <span class="vs-txt">
          <span class="vs-n">${esc(nomeExibido(p.nome))}</span>
          <span class="vs-f">${esc((cargoDe(p.cargo_id) || {}).nome || '')}</span>
        </span>
      </span>
    </th>${cels}</tr>`;
  };

  const blocos = setoresDaUnidade().map(st => {
    const cargos = cargosDaUnidade().filter(c => c.setor_id === st.id);
    const gente = pessoas.filter(p => cargos.some(c => c.id === p.cargo_id))
      .sort((a, b) => {
        const ca = (cargoDe(a.cargo_id) || {}).nome || '', cb = (cargoDe(b.cargo_id) || {}).nome || '';
        return ca.localeCompare(cb, 'pt-BR') || (a.nome || '').localeCompare(b.nome || '', 'pt-BR');
      });
    if (!gente.length) return '';
    return `<tr class="vs-setor"><th colspan="8">${esc(st.nome)}</th></tr>`
      + gente.map(linha).join('');
  }).join('');

  return `
    <section class="vsem-caixa">
      <div class="vsem-topo">
        <strong class="vsem-tit">Semana ${i + 1}</strong>
        <span class="vsem-nav">
          ${comSetas ? `<button class="btn-mini" onclick="andarVistaSemana(-1)" ${i <= 0 ? 'disabled' : ''}
            title="semana anterior">&lsaquo;</button>` : ''}
          <span class="vsem-dt">${dataBR(dias[0]).slice(0, 5)} a ${dataBR(dias[6]).slice(0, 5)}</span>
          ${comSetas ? `<button class="btn-mini" onclick="andarVistaSemana(1)" ${i >= doms.length - 1 ? 'disabled' : ''}
            title="proxima semana">&rsaquo;</button>` : ''}
        </span>
        <button class="btn-sec" onclick="abrirMural('semana','${dom}')">Baixar / Imprimir</button>
      </div>
      <div class="vsem-rol"><table class="vsem">
        <thead><tr><th class="vs-pessoa">Pessoa / funcao</th>${thDias}</tr></thead>
        <tbody>${blocos || '<tr><td colspan="8">Nenhuma pessoa nesta unidade.</td></tr>'}</tbody>
      </table></div>
    </section>`;
}

// o mes inteiro: uma semana embaixo da outra
function vistaMes(d) {
  return semanasDoMes().map(dom => blocoSemana(d, dom, false)).join('');
}

// uma semana so, com as setas
function vistaSemana(d) {
  ajustarVista();
  return blocoSemana(d, semanaVista, true);
}

// ===================================================================
// VISTA POR DIA
// ===================================================================
function trabalhaNoDia(pid, iso) {
  const t = turnoDe(codigoDoDia(pid, iso));
  return !!(t && t.trabalha);
}

function vistaPorDia(d) {
  ajustarVista();
  const dias = diasDoMes();
  const pessoas = equipeDaUnidade()
    .filter(f => f.status !== 'desligado' && f.tipo_contrato !== 'diarista');

  // ---- o calendario do mes, com quantos trabalham em cada dia ----
  const porDia = {};
  dias.forEach(iso => { porDia[iso] = pessoas.filter(p => trabalhaNoDia(p.id, iso)).length; });
  const max = Math.max(1, ...Object.values(porDia));

  const celulas = [];
  for (let k = 0; k < Regras.diaSemana(dias[0]); k++) celulas.push('<div class="vd-vazio"></div>');
  dias.forEach(iso => {
    const n = porDia[iso];
    const fe = d.feriados[iso];
    celulas.push(`<div class="vd-dia ${iso === diaVista ? 'on' : ''} ${fe ? 'fer' : ''} ${ehFixo(iso) ? 'fixo' : ''}"
        onclick="escolherDia('${iso}')"
        ondragover="arrastarSobre(event)" ondragleave="arrastarSai(event)"
        ondrop="soltarNoDia(event,'${iso}')">
      <div class="vd-topo"><span class="vd-n">${iso.slice(8)}</span>
        <span class="vd-ds">${DIAS[Regras.diaSemana(iso)]}</span></div>
      <div class="vd-barra"><span style="width:${Math.round(100 * n / max)}%"></span></div>
      <div class="vd-qtd">${n} pessoa(s)</div>
      ${fe ? `<div class="vd-fer">${esc(fe.nome || 'Feriado')}</div>` : ''}
    </div>`);
  });

  // ---- a lista do dia escolhido ----
  const iso = diaVista;
  const fixo = ehFixo(iso);
  const blocos = setoresDaUnidade().map(st => {
    const cargos = cargosDaUnidade().filter(c => c.setor_id === st.id);
    const partes = cargos.map(c => {
      const gente = pessoas.filter(p => p.cargo_id === c.id);
      if (!gente.length) return '';
      const dentro = gente.filter(p => trabalhaNoDia(p.id, iso));
      const fora = gente.filter(p => !trabalhaNoDia(p.id, iso));
      const exig = (COBERTURA || []).filter(x => x.cargo_id === c.id
        && x.dia_semana === Regras.diaSemana(iso));
      const conta = exig.map(x => {
        const info = d.porDia[iso]?.[c.id]?.[x.rotulo];
        const tem = info ? info.tem : 0;
        return `<span class="vd-tag ${tem < x.minimo ? 'falta' : ''}">${esc(x.rotulo)} ${tem}/${x.minimo}</span>`;
      }).join('');

      const chip = (p) => {
        const cod = codigoDoDia(p.id, iso);
        const t = turnoDe(cod);
        const cor = corDoTurno(t, cod);
        return `<span class="vd-chip" style="--c:${esc(cor)}"
            ${ehAdmin && !fixo ? `draggable="true" ondragstart="arrastarPessoa(event,'${p.id}','${iso}')"` : ''}>
          <span class="vd-sig" style="background:${esc(cor)}">${esc(cod || '?')}</span>
          <span class="vd-cnome" onclick="abrirDia('${p.id}','${iso}')">${esc(nomeExibido(p.nome))}</span>
          <span class="vd-hora">${t && t.trabalha ? hhmm(t.hora_inicio) + '-' + hhmm(t.hora_fim) : ''}</span>
          ${ehAdmin && !fixo ? `<button class="vd-x" title="tirar deste dia"
            onclick="tirarDoDia('${p.id}','${iso}')">&times;</button>` : ''}
        </span>`;
      };

      return `<div class="vd-cargo">
        <div class="vd-cab"><strong>${esc(c.nome)}</strong>${conta}
          ${ehAdmin && !fixo && fora.length ? `<button class="btn-mini"
            onclick="abrirAdicionar('${c.id}','${iso}')">+ incluir</button>` : ''}</div>
        <div class="vd-chips">${dentro.map(chip).join('')
          || '<span class="sub">ninguem neste dia</span>'}</div>
      </div>`;
    }).join('');
    return partes ? `<section class="vd-setor"><h3>${esc(st.nome)}</h3>${partes}</section>` : '';
  }).join('');

  const cabDias = DIAS.map(n => `<div class="vd-cds">${n}</div>`).join('');

  return `
    <div class="vd-cal cabs">${cabDias}</div>
    <div class="vd-cal">${celulas.join('')}</div>
    <div class="vs-barra">
      <strong>${DIAS[Regras.diaSemana(iso)]}, ${dataBR(iso)}</strong>
      <span class="sub">${porDia[iso]} pessoa(s) trabalhando${
        fixo ? ' &middot; veio da escala anterior, nao se edita' : ''}</span>
    </div>
    ${ehAdmin && !fixo ? `<div class="sub">Arraste um nome para outro dia do calendario
      para mudar o dia de trabalho dele. O dia de origem vira folga.</div>` : ''}
    ${blocos || '<div class="vazio">Nenhuma pessoa nesta unidade.</div>'}`;
}

// ===================================================================
// incluir, tirar e arrastar
// ===================================================================

// o codigo de folga desta unidade (quase sempre 'F')
function codigoDeFolga() {
  const t = TURNOS.filter(x => x.unidade_id === unidadeAtual && !x.trabalha)
    .sort((a, b) => (a.ordem || 0) - (b.ordem || 0))[0];
  return t ? t.codigo : 'F';
}

function tirarDoDia(pid, iso) {
  porCodigo(pid, iso, codigoDeFolga());
}

function abrirAdicionar(cargoId, iso) {
  const c = cargoDe(cargoId);
  const fora = equipeDaUnidade()
    .filter(p => p.cargo_id === cargoId && p.status !== 'desligado'
      && p.tipo_contrato !== 'diarista' && !trabalhaNoDia(p.id, iso));
  if (!fora.length) { toast('Todo mundo deste cargo ja esta no dia.', 'erro'); return; }

  modal(`Incluir em ${esc((c || {}).nome || '')} &middot; ${dataBR(iso)}`, `
    <div class="campo largo"><label>Quem esta de fora deste dia</label>
      <div class="vd-add">${fora.map(p => {
        const cod = codigoDoDia(p.id, iso);
        const t = turnoDe(cod);
        return `<button class="btn-sec" onclick="abrirDia('${p.id}','${iso}')">
          ${esc(nomeExibido(p.nome))}
          <span class="sub">hoje: ${esc(t ? t.nome : (cod || 'em branco'))}</span></button>`;
      }).join('')}</div>
      <div class="sub" style="margin-top:8px">Clicando no nome voce escolhe o turno
        que ela vai fazer neste dia.</div>
    </div>
  `, '<button class="btn-sec" onclick="fecharModal()">Fechar</button>');
}

// ---- arrastar ----------------------------------------------------
let ARRASTA = null;    // { pid, de }

function arrastarPessoa(ev, pid, iso) {
  ARRASTA = { pid, de: iso };
  try { ev.dataTransfer.setData('text/plain', pid); } catch (e) { /* Safari */ }
  ev.dataTransfer.effectAllowed = 'move';
}

function arrastarSobre(ev) {
  if (!ARRASTA) return;
  ev.preventDefault();
  ev.dataTransfer.dropEffect = 'move';
  ev.currentTarget.classList.add('alvo');
}

function arrastarSai(ev) { ev.currentTarget.classList.remove('alvo'); }

async function soltarNoDia(ev, iso) {
  ev.preventDefault();
  ev.currentTarget.classList.remove('alvo');
  const a = ARRASTA; ARRASTA = null;
  if (!a || a.de === iso) return;
  if (!ehAdmin) return;
  if (ehFixo(iso) || ehFixo(a.de)) {
    toast('Dia da escala anterior nao se edita.', 'erro'); return;
  }
  const cod = codigoDoDia(a.pid, a.de);
  if (!cod) return;
  if (trabalhaNoDia(a.pid, iso)) {
    toast('Ela ja trabalha nesse dia.', 'erro'); return;
  }
  // primeiro o destino, depois a origem: se o destino falhar, nada se perde
  await porCodigo(a.pid, iso, cod);
  await porCodigo(a.pid, a.de, codigoDeFolga());
  diaVista = iso;
  pintar();
}

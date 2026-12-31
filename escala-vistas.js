// ===================================================================
// ESCALA - VISTAS DA GRADE
// -------------------------------------------------------------------
// A mesma escala, sempre uma semana por vez:
//
//   semana - uma linha por pessoa, 7 colunas, com o nome do turno e
//            o horario escritos em cada dia
//   nomes  - por setor: cada coluna e um dia, e dentro dela vem a
//            lista de quem trabalha, separada por turno
//   grade  - a grade apertada de siglas, com os contadores de
//            cobertura por cargo e por dia (fica em escala-grade.js)
//
// Em todas elas, quem entra cedo fica perto de quem entra cedo.
// Editar e sempre o mesmo caminho das funcoes de escala-grade.js
// (porCodigo / abrirDia), para nao existirem duas formas de gravar.
// ===================================================================

// 'semana' | 'nomes' | 'grade' - volta na que estava ao recarregar
let vistaGrade = (() => {
  let v = null;
  try { v = localStorage.getItem('escala-vista'); } catch (e) { /* navegador travado */ }
  return ['semana', 'nomes', 'grade'].indexOf(v) >= 0 ? v : 'semana';
})();
let semanaVista = null;      // domingo da semana mostrada

// --- garante que a semana escolhida esta dentro do mes ------------
function ajustarVista() {
  const doms = semanasDoMes();
  if (!semanaVista || !doms.includes(semanaVista)) {
    const hoje = new Date().toISOString().slice(0, 10);
    semanaVista = doms.includes(domingoDe(hoje)) ? domingoDe(hoje) : doms[0];
  }
}

function trocarVista(v) {
  vistaGrade = v;
  try { localStorage.setItem('escala-vista', v); } catch (e) { /* navegador travado */ }
  ajustarVista(); pintar();
}
function andarVistaSemana(n) {
  const doms = semanasDoMes();
  const i = doms.indexOf(semanaVista) + n;
  if (i >= 0 && i < doms.length) { semanaVista = doms[i]; pintar(); }
}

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
  const pessoas = equipeDaJanela()
    .filter(naEscala);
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
// ORDEM DAS PESSOAS: quem entra cedo perto de quem entra cedo
// -------------------------------------------------------------------
// ===================================================================
function horaDoCadastro(p) {
  // A hora de entrada do turno de sempre da pessoa, tirada do CADASTRO e
  // nao da escala: antes a ordem saia do turno que ela mais fazia na
  // semana, e cada troca na grade mudava o nome de lugar (16/12/2026).
  // Turno de entrada; sem ele, o mais cedo dos turnos permitidos.
  const cods = [p.turno_padrao].concat(p.turnos_permitidos || []).filter(Boolean);
  const hs = cods.map(c => turnoDe(c)).filter(t => t && t.trabalha)
    .map(t => hhmm(t.hora_inicio) || '99:99');
  if (!hs.length) return '99:99';
  return p.turno_padrao ? hs[0] : hs.sort()[0];
}

// a equipe de um setor, ja na ordem: manha junto, noite junto
// ---- um lugar e uma cor fixos para cada cargo ----------------------
// Conferir fica mais facil com os auxiliares todos juntos, entao a
// lista da semana agrupa por cargo antes de ordenar pela hora de
// entrada - a mesma ordem da folha impressa. O lugar e a cor saem da
// ORDEM do cargo dentro do setor, nao de quem esta na equipe: ninguem
// troca de cor quando entra ou sai gente.
const CORES_CARGO = ['#2f6f9f', '#2e8b57', '#b06d1f', '#7a5ab0',
                     '#b03a4a', '#17817e', '#8a6d3b', '#4a6f2f'];

function lugarDoCargo(cargoId) {
  const c = cargoDe(cargoId);
  if (!c) return -1;
  // a ordem da tela de cargos, sempre: a lista em memoria ja voltou do
  // banco em ordem alfabetica (abrir uma ficha recarregava assim)
  return cargosDaUnidade().filter(x => x.setor_id === c.setor_id)
    .sort((a, b) => ((a.ordem ?? 99) - (b.ordem ?? 99))
      || (a.nome || '').localeCompare(b.nome || '', 'pt-BR'))
    .findIndex(x => x.id === c.id);
}

function corDoCargo(cargoId) {
  const i = lugarDoCargo(cargoId);
  return i < 0 ? null : CORES_CARGO[i % CORES_CARGO.length];
}

// Ordem fixa: cargo (na ordem da tela de cargos), turno de sempre,
// nome. No setor que rodizia o turno (Salao: garcom e cumim caem na
// Turma A num dia e na B no outro) nao ha turno de sempre - e cargo e
// nome. Nada aqui depende do que esta na grade, entao mexer na escala
// nao tira ninguem do lugar.
function gentedoSetor(st, dias) {
  const cargos = cargosDaUnidade().filter(c => c.setor_id === st.id);
  const semTurno = !!st.rodizio_turno;
  const ult = dias && dias.length ? dias[dias.length - 1] : null;
  return equipeDaJanela().map(p => pessoaNosDias(p, ult))
    .filter(naEscala)
    .filter(p => cargos.some(c => c.id === p.cargo_id))
    .map(p => ({ p, h: semTurno ? '' : horaDoCadastro(p),
                 o: lugarDoCargo(p.cargo_id),
                 c: (cargoDe(p.cargo_id) || {}).nome || '' }))
    .sort((a, b) => (a.o - b.o)
      || a.c.localeCompare(b.c, 'pt-BR')
      || a.h.localeCompare(b.h)
      || (a.p.nome || '').localeCompare(b.p.nome || '', 'pt-BR'))
    .map(x => x.p);
}

// hora de saida que a tela mostra: em dia que fecha mais cedo (24 e
// 31/12) todos saem na hora do dia, e nao na do turno - o garcom da
// Turma A lia 10:00-22:00 em 24/12. Mesma conta da folha impressa.
function saidaNoDia(t, iso) {
  const cedo = (typeof fechaCedoEm === 'function' && iso) ? fechaCedoEm(iso) : null;
  if (cedo && t && t.hora_inicio && hhmm(t.hora_inicio) < cedo) return cedo;
  return hhmm((t || {}).hora_fim);
}

// ===================================================================
// VISTA SEMANA - uma linha por pessoa
// ===================================================================
function blocoSemana(d, dom, comSetas) {
  const doms = semanasDoMes();
  const i = doms.indexOf(dom);
  const dias = [];
  for (let k = 0; k < 7; k++) dias.push(Regras.maisDias(dom, k));

  // a semana inteira antes da mudanca de cargo: ela no cargo anterior
  const pessoas = equipeDaJanela().map(p => pessoaNosDias(p, dias[6]))
    .filter(naEscala);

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
      // onde ela esta de verdade hoje: cobertura a mao, troca ou acumulo
      const po = (d.posto || {})[p.id + '|' + iso];
      const meuSetor = (cargoDe(p.cargo_id) || {}).setor_id;
      const onde = (trabalha && po && !po.hist && po.cargo_id !== p.cargo_id)
        ? (po.sai ? '' : '+ ') + nomeDoCargo(po.cargo_id, meuSetor) : '';
      const dentro = cod
        ? `<span class="vs-cod">${esc(cod)}</span>
           <span class="vs-nome">${esc(t ? t.nome : cod)}</span>
           ${trabalha ? `<span class="vs-h">${entradaNoDia(t, iso)}</span>
                         <span class="vs-h">${saidaNoDia(t, iso)}</span>` : ''}
           ${onde ? `<span class="vs-cobre">${esc(onde)}</span>` : ''}`
        : '<span class="vs-vazia">&nbsp;</span>';
      const estilo = cod
        ? `style="background:${esc(tomClaro(cor))};color:${esc(tomEscuro(cor))}"`
        : '';
      return `<td class="vs-cel ${cod ? (trabalha ? 'trab' : 'ausente') : 'vazia'}
                   ${ruins.has(iso) ? 'ruim' : ''} ${travado ? 'fixo' : ''}
                   ${foraDoMes(iso) ? 'fora' : ''}"
                  ${estilo}
                  ${ehAdmin && !travado ? `onclick="clicarCelula('${p.id}','${iso}')"` : ''}
                  title="${foraDoMes(iso) ? 'outro mes' : ehFixo(iso) ? 'escala anterior, nao se edita'
                    : esc(textoQuemMudou(p.id + '|' + iso))}"
                  >${dentro}</td>`;
    }).join('');
    const cg = corDoCargo(p.cargo_id);
    return `<tr><th class="vs-pessoa ${cg ? 'cg' : ''} ${probs.length ? 'ruim' : ''}"
                ${cg ? `style="--cg:${esc(cg)}"` : ''}>
      <span class="vs-linha">
        <span class="vs-av">${esc(iniciais(nomeExibido(p.nome)))}</span>
        <span class="vs-txt">
          <span class="vs-n">${esc(nomeExibido(p.nome))}</span>
          <span class="vs-f">${esc((cargoDe(p.cargo_id) || {}).nome || '')}</span>
        </span>
      </span>
    </th>${cels}</tr>`;
  };

  // quem vem de outra unidade cobrir um cargo deste setor: so le, a
  // escala dela e feita na unidade dela
  const linhaVisita = (v) => {
    const cels = dias.map(iso => {
      const cod = v.porDia[iso];
      const t = cod ? turnoDe(cod) : null;
      if (!cod) return `<td class="vs-cel vazia fixo"><span class="vs-vazia">&nbsp;</span></td>`;
      const cor = corDoTurno(t, cod);
      return `<td class="vs-cel trab fixo" style="background:${esc(tomClaro(cor))};color:${esc(tomEscuro(cor))}"
                  title="vem de ${esc(v.casa)}: a escala dela e feita la">
        <span class="vs-cod">${esc(cod)}</span>
        <span class="vs-nome">${esc(t ? t.nome : cod)}</span>
        ${t && t.trabalha ? `<span class="vs-h">${entradaNoDia(t, iso)}</span>
                             <span class="vs-h">${saidaNoDia(t, iso)}</span>` : ''}
        <span class="vs-cobre">vem de ${esc(v.casa)}</span></td>`;
    }).join('');
    const cg = corDoCargo(v.cargo_id);
    return `<tr><th class="vs-pessoa ${cg ? 'cg' : ''}" ${cg ? `style="--cg:${esc(cg)}"` : ''}>
      <span class="vs-linha">
        <span class="vs-av">${esc(iniciais(nomeExibido(v.pessoa.nome)))}</span>
        <span class="vs-txt">
          <span class="vs-n">${esc(nomeExibido(v.pessoa.nome))}</span>
          <span class="vs-f">${esc((cargoDe(v.cargo_id) || {}).nome || '')} &middot; de ${esc(v.casa)}</span>
        </span>
      </span>
    </th>${cels}</tr>`;
  };

  const blocos = setoresDaUnidade().map(st => {
    const gente = gentedoSetor(st, dias);
    const visitas = cargosDaUnidade().filter(c => c.setor_id === st.id)
      .flatMap(c => visitasDoCargo(c.id, dias));
    if (!gente.length && !visitas.length) return '';
    return `<tr class="vs-setor"><th colspan="8">${esc(st.nome)}</th></tr>`
      + gente.map(linha).join('') + visitas.map(linhaVisita).join('');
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
      ${avisoAfastados()}
      <div class="vsem-rol"><table class="vsem">
        <thead><tr><th class="vs-pessoa">Pessoa / funcao</th>${thDias}</tr></thead>
        <tbody>${blocos || '<tr><td colspan="8">Nenhuma pessoa nesta unidade.</td></tr>'}</tbody>
      </table></div>
    </section>`;
}

// uma semana so, com as setas
function vistaSemana(d) {
  ajustarVista();
  return blocoSemana(d, semanaVista, true);
}

// ===================================================================
// VISTA NOMES - por setor e por cargo, cada coluna e um dia
// -------------------------------------------------------------------
// Dentro do dia as pessoas vem separadas por turno, na ordem da hora
// de entrada: o pessoal da manha junto, o da noite junto. O que falta
// para fechar a cobertura do cargo aparece como diaria.
// ===================================================================
// Nome de um cargo para a etiqueta de cobertura. Vai pela lista toda,
// nao so a da unidade aberta: uma cobertura pode atravessar unidades
// (o Victor sai da Supervisao do Centro e vai para o Despacho do
// Delivery). Quando o setor e outro, mostra "Setor / Cargo".
function nomeDoCargo(id, setorDeOrigem) {
  const c = cargoDe(id);
  if (!c) return '';
  const st = (SETORES || []).find(x => x.id === c.setor_id);
  if (!st || st.id === setorDeOrigem) return c.nome;
  return st.nome + ' / ' + c.nome;
}

// Quem REALMENTE esta neste cargo neste dia, ja contando as coberturas.
// Devolve {p, tag}: a tag diz de onde a pessoa veio, ou que ela esta
// respondendo por outro posto sem sair daqui.
function genteNoCargo(d, cargo, iso) {
  const posto = (d && d.posto) || {};
  const fora = [];
  (equipeDaJanela() || []).forEach(p => {
    const po = posto[p.id + '|' + iso];
    if (p.cargo_id === cargo.id) {
      // saiu daqui para cobrir outro posto hoje
      if (po && po.sai && po.cargo_id !== cargo.id) return;
      // acumula: fica aqui e ainda responde por outro posto
      const extra = (po && !po.sai && po.cargo_id !== cargo.id)
        ? '+ ' + nomeDoCargo(po.cargo_id, cargo.setor_id) : '';
      fora.push({ p, tag: extra });
      return;
    }
    // veio de outro cargo cobrir aqui
    if (po && po.cargo_id === cargo.id) {
      // dia do cargo anterior (mudanca de cargo): esta no cargo dela, sem marca
      fora.push({ p, tag: po.hist ? '' : 'de ' + nomeDoCargo(p.cargo_id, cargo.setor_id) });
    }
  });
  return fora;
}

// ===================================================================
// Quem trabalha num cargo num dia, por turno, e as diarias que faltam
// em cada turno. Serve a tela "Quem trabalha" e a folha impressa dela,
// para as duas mostrarem a mesma coisa.
//   -> { grupos: {cod: [{p, tag, visita}]}, faltaDoCod: {cod: n},
//        faltaSolta: [{rotulo, n}], codigos: [cod...], quantos }
// ===================================================================
// valor da diaria do cargo, ou null se nao cadastrado
function valorDiariaDe(c) {
  const v = c && c.valor_diaria;
  return (v === null || v === undefined || v === '') ? null : Number(v);
}

function turnosDoCargoNoDia(d, c, iso) {
  // agrupa quem trabalha por turno, na ordem da hora de entrada
  const grupos = {};
  genteNoCargo(d, c, iso).forEach(x => {
    const cod = codigoDoDia(x.p.id, iso);
    const t = turnoDe(cod);
    if (!t || !t.trabalha) return;
    (grupos[cod] = grupos[cod] || []).push(x);
  });
  // quem vem de outra unidade cobrir este cargo hoje: ja entrava na
  // conta da diaria, mas o nome nao aparecia. So le - a escala dela
  // e feita na unidade dela.
  (VISITAS || []).forEach(v => {
    if (v.cargo_id !== c.id || v.data !== iso || !v.pessoa || !v.turno) return;
    const t = turnoDe(v.turno);
    if (!t || !t.trabalha) return;
    (grupos[v.turno] = grupos[v.turno] || []).push({ p: v.pessoa,
      tag: 'de ' + nomeUnidade(v.pessoa.unidade_id), visita: true });
  });
  // O que falta para fechar a cobertura deste cargo neste dia.
  // A diaria fica junto do turno dela: so assim da para ler a
  // coluna de cima para baixo e ver quem entra as 8 e quem entra
  // as 15. Exigencia que nao aponta turno nenhum nao da para
  // encaixar e continua embaixo, como era antes.
  const conta = (d.porDia[iso] || {})[c.id] || {};
  const faltaDoCod = {};        // codigo do turno -> quantas diarias
  const faltaSolta = [];        // exigencia sem turno definido
  Object.keys(conta).filter(r => conta[r].falta > 0).forEach(r => {
    // dia de horario especial: a diaria entra no turno do dia
    const ts = (conta[r].turnoDoDia !== undefined ? [conta[r].turnoDoDia] : (conta[r].turnos || []))
      .filter(x => turnoDe(x));
    if (!ts.length) { faltaSolta.push({ rotulo: r, n: conta[r].falta }); return; }
    // se a exigencia aceita mais de um turno, a diaria vai para o
    // que ja tem gente - e o turno que de fato esta funcionando
    const alvo = ts.find(x => grupos[x]) || ts[0];
    faltaDoCod[alvo] = (faltaDoCod[alvo] || 0) + conta[r].falta;
  });

  // turno sem ninguem mas com diaria tambem aparece: o cargo esta
  // aberto naquele horario e so o diarista cobre
  const codigos = [...new Set(Object.keys(grupos).concat(Object.keys(faltaDoCod)))]
    .sort((a, b) => {
      const ta = turnoDe(a) || {}, tb = turnoDe(b) || {};
      return String(ta.hora_inicio || '').localeCompare(String(tb.hora_inicio || ''))
        || a.localeCompare(b);
    });
  const quantos = codigos.reduce((n, x) => n + (grupos[x] || []).length, 0);
  return { grupos, faltaDoCod, faltaSolta, codigos, quantos };
}

function vistaNomes(d) {
  ajustarVista();
  const doms = semanasDoMes();
  const i = doms.indexOf(semanaVista);
  const dias = [];
  for (let k = 0; k < 7; k++) dias.push(Regras.maisDias(semanaVista, k));
  const foraDoMes = (iso) => iso < primeiroDia() || iso > ultimoDia();

  // uma faixa de 7 colunas para um cargo
  const faixaDoCargo = (c, gente) => {
    const colunas = dias.map(iso => {
      const travado = ehFixo(iso) || foraDoMes(iso);
      const fe = d.feriados[iso];

      const { grupos, faltaDoCod, faltaSolta, codigos, quantos } = turnosDoCargoNoDia(d, c, iso);
      const conta = (d.porDia[iso] || {})[c.id] || {};

      const corpo = codigos.map(cod => {
        const t = turnoDe(cod);
        const cor = corDoTurno(t, cod);
        const nomes = (grupos[cod] || []).map(({ p, tag, visita }) => `<span class="vn-nome"
            style="background:${esc(tomClaro(cor, 0.8))};color:${esc(tomEscuro(cor))}"
            ${visita ? `title="${esc(tag.replace(/^de /, 'vem de '))}: a escala dela e feita la"`
              : textoQuemMudou(p.id + '|' + iso) ? `title="${esc(textoQuemMudou(p.id + '|' + iso))}"` : ''}
            ${ehAdmin && !travado && !visita ? `draggable="true"
              ondragstart="arrastarPessoa(event,'${p.id}','${iso}')"
              onclick="abrirDia('${p.id}','${iso}')"` : ''}
            >${esc(nomeExibido(p.nome))}${tag
              ? ` <small class="vn-de">${esc(tag)}</small>` : ''}</span>`).join('');
        const vagas = Array.from({ length: faltaDoCod[cod] || 0 },
          (_, k) => `<span class="vn-diaria">Diaria ${k + 1}${
            valorDiariaDe(c) !== null ? ` &middot; ${esc(reais(valorDiariaDe(c)))}` : ''}</span>`).join('');
        return `<div class="vn-turno">
          <div class="vn-cab"><span class="vn-pt" style="background:${esc(cor)}"></span>
            ${esc(t ? t.nome : cod)}
            ${t ? `<span class="vn-h">${entradaNoDia(t, iso)} - ${saidaNoDia(t, iso)}</span>` : ''}</div>
          ${nomes}${vagas}</div>`;
      }).join('');

      const faltas = faltaSolta.map(x =>
        `<div class="vn-falta">${esc(x.rotulo)}: ${x.n} diaria${x.n > 1 ? 's' : ''}</div>`).join('')
        + blocoDispensa(c, iso, conta, travado);

      return `<div class="vn-dia ${fe ? 'fer' : ''} ${foraDoMes(iso) ? 'fora' : ''}"
          ${ehAdmin && !travado ? `ondragover="arrastarSobre(event)"
            ondragleave="arrastarSai(event)" ondrop="soltarNoDia(event,'${iso}')"` : ''}>
        <div class="vn-topo">
          <span class="vn-d"><strong>${iso.slice(8)}</strong> ${DIAS[Regras.diaSemana(iso)]}</span>
          <span class="vn-q">${quantos}</span>
        </div>
        ${fe ? `<div class="vn-fer">${esc(fe.nome || 'Feriado')}</div>` : ''}
        ${corpo || '<div class="vn-ninguem">ninguem</div>'}
        ${faltas}
        ${ehAdmin && !travado ? `<button class="vn-add"
          onclick="abrirIncluir('${c.id}','${iso}')">+ incluir</button>` : ''}
      </div>`;
    }).join('');

    const noMes = dias.filter(iso => !foraDoMes(iso));
    const diariasDaSemana = noMes.reduce((n, iso) => {
      const conta = (d.porDia[iso] || {})[c.id] || {};
      return n + Object.keys(conta).reduce((m, r) => m + (conta[r].falta || 0), 0);
    }, 0);

    return `<div class="vn-cargo">
      <h4>${esc(c.nome)}
        <span class="vn-tam">${gente.length ? gente.length + ' na equipe'
          : 'ninguem cadastrado neste cargo'}</span>
        ${diariasDaSemana ? `<span class="vn-dtag">${diariasDaSemana} diaria${
          diariasDaSemana > 1 ? 's' : ''} nesta semana${valorDiariaDe(c) !== null
            ? ' &middot; ' + esc(reais(diariasDaSemana * valorDiariaDe(c))) : ''}</span>` : ''}</h4>
      <div class="vn-grade">${colunas}</div>
    </div>`;
  };

  const setores = setoresDaUnidade().map(st => {
    // o setor pode nao ter ninguem cadastrado e mesmo assim precisar de
    // gente todo dia: o Despacho era assim, e sumia da tela inteira
    const gente = gentedoSetor(st, dias);
    // na ordem da tela de cargos, igual a vista Semana e a folha impressa
    const cargos = cargosDaUnidade().filter(c => c.setor_id === st.id)
      .sort((a, b) => ((a.ordem ?? 99) - (b.ordem ?? 99))
        || (a.nome || '').localeCompare(b.nome || '', 'pt-BR'));
    const faixas = cargos.map(c => {
      const minha = gente.filter(p => p.cargo_id === c.id);
      // cargo sem ninguem cadastrado tambem aparece, se tiver cobertura
      // pedida: e justamente onde a escala so fecha com diarista
      const pedido = (COBERTURA || []).some(x => x.cargo_id === c.id && x.minimo > 0);
      return (minha.length || pedido) ? faixaDoCargo(c, minha) : '';
    }).join('');
    return faixas ? `<section class="vn-setor"><h3>${esc(st.nome)}</h3>${faixas}</section>` : '';
  }).join('');

  return `
    <section class="vsem-caixa">
      <div class="vsem-topo">
        <strong class="vsem-tit">Semana ${i + 1}</strong>
        <span class="vsem-nav">
          <button class="btn-mini" onclick="andarVistaSemana(-1)" ${i <= 0 ? 'disabled' : ''}
            title="semana anterior">&lsaquo;</button>
          <span class="vsem-dt">${dataBR(dias[0]).slice(0, 5)} a ${dataBR(dias[6]).slice(0, 5)}</span>
          <button class="btn-mini" onclick="andarVistaSemana(1)" ${i >= doms.length - 1 ? 'disabled' : ''}
            title="proxima semana">&rsaquo;</button>
        </span>
        <button class="btn-sec" onclick="abrirMural('quem','${semanaVista}')">Baixar / Imprimir</button>
      </div>
      ${ehAdmin ? `<div class="sub">Clique num nome para trocar o turno dele.
        Arraste para outro dia e ele passa a trabalhar la - o dia de origem vira folga.
        O que estiver em vermelho e o que falta para fechar a cobertura daquele cargo:
        e ai que entra a diaria.</div>` : ''}
      ${avisoAfastados()}
      ${setores || '<div class="vazio">Nenhuma pessoa nesta unidade.</div>'}
    </section>`;
}

// ===================================================================
// incluir, tirar e arrastar
// ===================================================================
function trabalhaNoDia(pid, iso) {
  const t = turnoDe(codigoDoDia(pid, iso));
  return !!(t && t.trabalha);
}


// o codigo de folga desta unidade (quase sempre 'F')
function codigoDeFolga() {
  const t = TURNOS.filter(x => x.unidade_id === unidadeAtual && !x.trabalha)
    .sort((a, b) => (a.ordem || 0) - (b.ordem || 0))[0];
  return t ? t.codigo : 'F';
}

function abrirIncluir(cargoId, iso) {
  const c = cargoDe(cargoId);
  const fora = equipeDaJanela()
    .filter(p => p.cargo_id === cargoId && naEscala(p) && !trabalhaNoDia(p.id, iso))
    .sort((a, b) => (a.nome || '').localeCompare(b.nome || '', 'pt-BR'));
  if (!fora.length) { toast('Todo mundo deste cargo ja esta no dia.', 'erro'); return; }

  modal(`Incluir em ${esc((c || {}).nome || '')} &middot; ${dataBR(iso)}`, `
    <div class="campo largo"><label>Quem esta de fora deste dia</label>
      <div class="vd-add">${fora.map(p => {
        const cod = codigoDoDia(p.id, iso);
        const t = turnoDe(cod);
        return `<button class="btn-sec" onclick="abrirDia('${p.id}','${iso}')">
          ${esc(nomeExibido(p.nome))}
          <span class="sub">${esc((cargoDe(p.cargo_id) || {}).nome || '')} &middot;
            hoje: ${esc(t ? t.nome : (cod || 'em branco'))}</span></button>`;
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
  // as duas pontas conferidas juntas: uma sozinha pode quebrar regra
  // que a outra conserta (o dia novo sem a folga que vai para o velho)
  if (!confirmarMudanca({ [a.pid + '|' + iso]: cod, [a.pid + '|' + a.de]: codigoDeFolga() })) return;
  // primeiro o destino, depois a origem: se o destino falhar, nada se perde
  await porCodigo(a.pid, iso, cod, { semAviso: true });
  await porCodigo(a.pid, a.de, codigoDeFolga(), { semAviso: true });
  pintar();
}

// ===================================================================
// DISPENSAR A DIARIA
// -------------------------------------------------------------------
// A diaria e uma conta: quem esta escalado menos o minimo do cargo.
// Tem dia em que o encarregado olha e sabe que a casa se vira sem
// chamar ninguem - movimento fraco, alguem que esticou, dia de festa
// em que a cozinha sai mais cedo.
//
// A dispensa e PONTUAL: vale para AQUELE dia, aquele cargo e aquele
// rotulo, e para mais nada. Nao vira regra do dia da semana nem segue
// para a escala do mes que vem. Fica gravado quem dispensou e por que,
// porque a tela nao e de uma pessoa so.
// ===================================================================
function blocoDispensa(cargo, iso, conta, travado) {
  const rots = Object.keys(conta || {});
  const comFalta = rots.filter(r => (conta[r].falta || 0) > 0);
  const jaDispensadas = rots.filter(r => (conta[r].dispensadas || 0) > 0);
  let out = '';
  jaDispensadas.forEach(r => {
    const d = conta[r].dispensa || {};
    out += `<div class="vn-dispensada">
      <span class="vn-risco">${esc(r)}: ${conta[r].dispensadas} diaria${
        conta[r].dispensadas > 1 ? 's' : ''}</span>
      <span class="vn-semdiaria">nao precisou</span>
      ${d.motivo ? `<small>${esc(d.motivo)}</small>` : ''}
      ${ehAdmin && !travado ? `<button class="btn-mini"
        onclick="desfazerDispensa('${d.id}')">voltar a cobrar</button>` : ''}</div>`;
  });
  if (comFalta.length && ehAdmin && !travado) {
    out += `<button class="btn-mini vn-bt-disp"
      onclick="abrirDispensa('${cargo.id}','${iso}')">nao precisa de diarista</button>`;
  }
  return out;
}

// quais rotulos deste cargo neste dia ainda estao cobrando diaria
function faltasDoDia(cargoId, iso) {
  const conta = ((gradeDiag && gradeDiag.porDia && gradeDiag.porDia[iso]) || {})[cargoId] || {};
  return Object.keys(conta)
    .filter(r => (conta[r].falta || 0) > 0)
    .map(r => ({ rotulo: r, falta: conta[r].falta, tem: conta[r].tem, minimo: conta[r].minimo }));
}

function abrirDispensa(cargoId, iso) {
  const c = cargoDe(cargoId);
  const lista = faltasDoDia(cargoId, iso);
  if (!lista.length) { toast('Este dia ja esta fechado, nao falta ninguem.', 'erro'); return; }
  modal(`${c ? c.nome : 'Cargo'} em ${dataBR(iso)}`, `
    <div class="campos">
      <div class="campo largo"><small class="dica">
        Marque o que a casa consegue virar sem chamar diarista.
        Vale <strong>so para este dia</strong>: nao muda a cobertura do cargo
        e nao vale para o proximo ${esc(DIAS[Regras.diaSemana(iso)] || 'dia')}.
      </small></div>
      ${lista.map((x, i) => `<div class="campo largo"><label class="check">
        <input type="checkbox" class="disp-item" value="${esc(x.rotulo)}"
          data-falta="${x.falta}" checked>
        <span><strong>${esc(x.rotulo)}</strong> &mdash; tem ${x.tem}, o minimo e
          ${x.minimo}: ${x.falta} diaria${x.falta > 1 ? 's' : ''}</span></label></div>`).join('')}
      <div class="campo largo"><label>Por que nao precisa (fica no registro)</label>
        <input id="disp-motivo" placeholder="ex.: movimento fraco, a cozinha ajuda no salao"></div>
    </div>`,
    `<button class="btn-sec" onclick="fecharModal()">Cancelar</button>
     <button class="btn-pri" onclick="salvarDispensa('${cargoId}','${iso}')">Dispensar</button>`);
}

async function salvarDispensa(cargoId, iso) {
  const marcados = [...document.querySelectorAll('.disp-item')].filter(i => i.checked);
  if (!marcados.length) { toast('Marque pelo menos um.', 'erro'); return; }
  if (!gradeVersao) { toast('Abra uma escala primeiro.', 'erro'); return; }
  const motivo = (document.getElementById('disp-motivo')?.value || '').trim() || null;
  const linhas = marcados.map(i => ({
    versao_id: gradeVersao.id,
    data: iso,
    cargo_id: cargoId,
    rotulo: i.value,
    quantidade: Number(i.dataset.falta) || 1,
    motivo,
    criado_por: user?.id || null,
  }));
  const { data, error } = await sb.from('escala_diarias_dispensadas')
    .upsert(linhas, { onConflict: 'versao_id,data,cargo_id,rotulo' }).select();
  if (error) { toast('Nao deu para gravar: ' + error.message, 'erro'); return; }
  registrar('Diaria dispensada', `${nomeDoId(cargoId)} - ${dataBR(iso)}: `
    + linhas.map(l => l.rotulo).join(', ') + (motivo ? ' - ' + motivo : ''));
  DISPENSAS = DISPENSAS.filter(x => !linhas.some(l =>
    l.data === x.data && l.cargo_id === x.cargo_id && String(l.rotulo) === String(x.rotulo)));
  DISPENSAS = DISPENSAS.concat(data || []);
  fecharModal();
  revalidar();
  pintar();
  toast('Diaria dispensada neste dia.');
}

async function desfazerDispensa(id) {
  const { error } = await sb.from('escala_diarias_dispensadas').delete().eq('id', id);
  if (error) { toast('Nao deu para desfazer: ' + error.message, 'erro'); return; }
  const dv = DISPENSAS.find(x => x.id === id);
  if (dv) registrar('Diaria voltou a ser cobrada', `${nomeDoId(dv.cargo_id)} - ${dataBR(dv.data)}: ${dv.rotulo}`);
  DISPENSAS = DISPENSAS.filter(x => x.id !== id);
  revalidar();
  pintar();
  toast('Voltou a cobrar a diaria.');
}
